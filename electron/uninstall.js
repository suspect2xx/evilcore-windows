const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { BrowserWindow, app, ipcMain } = require("electron");
const { psQuote, runPowerShell, runReg, setWindowsProxy } = require("./win32");

function canonicalPath(target) {
  try {
    return fs.realpathSync.native(target);
  } catch {
    return target;
  }
}

async function scheduleUninstall(runner, removeData) {
  runner.stop();
  await setWindowsProxy(false).catch(() => {});

  const exeDir = canonicalPath(path.dirname(app.getPath("exe")));
  const userData = canonicalPath(app.getPath("userData"));

  await runPowerShell(`
    $shell = New-Object -ComObject Shell.Application
    $desktop = $shell.NameSpace('shell:Desktop').Self.Path
    $programs = $shell.NameSpace('shell:Programs').Self.Path
    $links = @(
      (Join-Path $desktop 'EvilCore.lnk'),
      (Join-Path $programs 'EvilCore.lnk'),
      (Join-Path $programs 'Удалить EvilCore.lnk')
    )
    foreach ($p in $links) {
      if (Test-Path -LiteralPath $p) {
        try { [IO.File]::Delete($p) } catch { }
      }
    }
  `);

  await runReg(["delete", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EvilCore", "/f"]);
  await runReg(["delete", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run", "/v", "EvilCore", "/f"]);
  await runReg(["delete", "HKCU\\Software\\Classes\\evilcore", "/f"]);

  const dirs = [exeDir];
  if (removeData) dirs.push(userData);
  const cleanupScript = `
    Start-Sleep -Seconds 4
    $dirs = @(${dirs.map(psQuote).join(", ")})
    foreach ($d in $dirs) {
      for ($i = 0; $i -lt 20; $i++) {
        if (-not (Test-Path -LiteralPath $d)) { break }
        try { Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction Stop } catch { }
        Start-Sleep -Milliseconds 500
      }
    }
  `;
  const encodedCleanup = Buffer.from(cleanupScript, "utf16le").toString("base64");
  const cleanupCommand = `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encodedCleanup}`;

  const launcher = `
    $cmd = ${psQuote(cleanupCommand)}
    $res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd }
    if ($res.ReturnValue -ne 0) { exit 1 }
  `;
  const launched = await runPowerShell(launcher);

  if (launched.code !== 0) {
    spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodedCleanup], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      cwd: os.tmpdir(),
    }).unref();
  }
}

function createUninstallWindow() {
  const iconPath = path.join(__dirname, "..", "assets", "icon.png");
  const win = new BrowserWindow({
    width: 560,
    height: 430,
    resizable: false,
    maximizable: false,
    frame: false,
    backgroundColor: "#09090b",
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, "uninstall-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadFile(path.join(__dirname, "..", "renderer", "uninstall.html"));
  return win;
}

function registerUninstallIpc({ runner, externalInstanceRunning }) {
  ipcMain.handle("uninstall:info", () => ({
    dir: path.dirname(app.getPath("exe")),
    version: app.getVersion(),
  }));

  ipcMain.handle("uninstall:run", async (_, payload = {}) => {
    try {
      if (externalInstanceRunning) {
        return {
          ok: false,
          message:
            "EvilCore сейчас запущен. Закройте приложение (включая значок в трее) и повторите попытку.",
        };
      }
      await scheduleUninstall(runner, Boolean(payload.removeData));
      setTimeout(() => app.quit(), 700);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err?.message || String(err) };
    }
  });

  ipcMain.handle("uninstall:close", () => app.quit());
}

module.exports = {
  createUninstallWindow,
  registerUninstallIpc,
};
