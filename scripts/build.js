// Builds the app payload and the custom Electron installer.
//
//   npm run build              full build -> dist/EvilCore-Setup-<version>.exe
//   npm run build -- --skip-app reuse dist/win-unpacked (installer-only rebuild)

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.join(__dirname, "..");
const distDir = path.join(root, "dist");
const unpackedDir = path.join(distDir, "win-unpacked");
const installerDir = path.join(root, "installer");
const payloadDir = path.join(installerDir, "payload");
const vendorDir = path.join(installerDir, "vendor");
const sevenZip = path.join(
  root,
  "node_modules",
  "builder-util",
  "node_modules",
  "7zip-bin",
  "win",
  "x64",
  "7za.exe"
);

const skipApp = process.argv.includes("--skip-app");

const rootPkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const electronVersion = JSON.parse(
  fs.readFileSync(path.join(root, "node_modules", "electron", "package.json"), "utf8")
).version;

function log(message) {
  console.log(`\n[build] ${message}`);
}

function run(cmd, args, cwd) {
  const res = spawnSync(cmd, args, {
    stdio: "inherit",
    cwd: cwd || root,
    shell: process.platform === "win32",
  });
  if (res.status !== 0) {
    console.error(`[build] command failed: ${cmd} ${args.join(" ")}`);
    process.exit(res.status || 1);
  }
}

function dirSize(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else {
        try {
          total += fs.statSync(full).size;
        } catch {
          // ignore
        }
      }
    }
  }
  return total;
}

// 1. Close only app instances running from dist/win-unpacked (file locks).
if (process.platform === "win32") {
  const ps = [
    "$t = $env:EVILCORE_TARGET",
    `Get-CimInstance Win32_Process -Filter "Name='EvilCore.exe'"`,
    "| Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($t, [StringComparison]::OrdinalIgnoreCase) }",
    "| ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }",
  ].join(" ");
  spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], {
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env, EVILCORE_TARGET: unpackedDir },
  });
}

// 2. Build the application payload (unpacked).
if (!skipApp) {
  log("Building application (win dir)…");
  for (const stale of fs.readdirSync(distDir).filter((f) => /^EvilCore-.*-x64\.exe$|\.blockmap$/.test(f))) {
    try {
      fs.rmSync(path.join(distDir, stale), { force: true });
    } catch {
      // ignore
    }
  }
  run("npx", ["electron-builder", "--win", "dir"]);
}

if (!fs.existsSync(path.join(unpackedDir, "EvilCore.exe"))) {
  console.error("[build] dist/win-unpacked/EvilCore.exe not found. Run without --skip-app.");
  process.exit(1);
}

// 3. Prepare installer resources.
log("Preparing installer resources…");
fs.mkdirSync(vendorDir, { recursive: true });
if (!fs.existsSync(sevenZip)) {
  console.error(`[build] 7za.exe not found at ${sevenZip}`);
  process.exit(1);
}
fs.copyFileSync(sevenZip, path.join(vendorDir, "7za.exe"));

fs.mkdirSync(path.join(installerDir, "assets"), { recursive: true });
for (const icon of ["icon.ico", "icon.png"]) {
  fs.copyFileSync(
    path.join(root, "assets", icon),
    path.join(installerDir, "assets", icon)
  );
}

// 4. Archive the application payload.
log("Creating payload archive…");
fs.rmSync(payloadDir, { recursive: true, force: true });
fs.mkdirSync(payloadDir, { recursive: true });
const archivePath = path.join(payloadDir, "app.7z");
const zipRes = spawnSync(sevenZip, ["a", "-t7z", "-mx=7", "-mmt=on", archivePath, "*"], {
  cwd: unpackedDir,
  stdio: "inherit",
  windowsHide: true,
});
if (zipRes.status !== 0) {
  console.error("[build] failed to create payload archive");
  process.exit(zipRes.status || 1);
}

const meta = {
  version: rootPkg.version,
  installSize: dirSize(unpackedDir),
  createdAt: new Date().toISOString(),
};
fs.writeFileSync(path.join(payloadDir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);

// 5. Keep installer metadata in sync with the app.
const installerPkgPath = path.join(installerDir, "package.json");
const installerPkg = JSON.parse(fs.readFileSync(installerPkgPath, "utf8"));
installerPkg.version = rootPkg.version;
installerPkg.build.electronVersion = electronVersion;
fs.writeFileSync(installerPkgPath, `${JSON.stringify(installerPkg, null, 2)}\n`);

// 6. Build the custom installer (single portable exe).
log("Building custom installer…");
const setupOutputDir = path.join(root, "dist-setup");
fs.rmSync(setupOutputDir, { recursive: true, force: true });
run("npx", ["electron-builder", "--projectDir", "installer", "--win", "portable"]);

// 7. Move the installer into dist/ and report.
const builtArtifact = path.join(setupOutputDir, `EvilCore-Setup-${rootPkg.version}.exe`);
if (!fs.existsSync(builtArtifact)) {
  console.error(`[build] expected installer not found: ${builtArtifact}`);
  process.exit(1);
}
const artifact = path.join(distDir, `EvilCore-Setup-${rootPkg.version}.exe`);
copyWithRetry(builtArtifact, artifact);
try {
  fs.rmSync(setupOutputDir, { recursive: true, force: true });
} catch {
  // leftover dist-setup is harmless
}

function copyWithRetry(from, to) {
  for (let attempt = 1; attempt <= 15; attempt++) {
    try {
      fs.copyFileSync(from, to);
      return;
    } catch (err) {
      if (attempt === 15) throw err;
      console.log(`[build] copy busy (${err.code}), retry ${attempt}/15…`);
      spawnSync("powershell.exe", ["-NoProfile", "-Command", "Start-Sleep -Milliseconds 800"], {
        stdio: "ignore",
        windowsHide: true,
      });
    }
  }
}

const size = (fs.statSync(artifact).size / (1024 * 1024)).toFixed(1);
console.log(`\n[build] Done: ${artifact} (${size} MB)\n`);
