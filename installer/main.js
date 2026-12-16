const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { app, BrowserWindow, dialog, ipcMain } = require("electron");

let win = null;
let installing = false;
let lastInstallDir = "";

const APP_NAME = "EvilCore";

function resPath(...parts) {
  return app.isPackaged
    ? path.join(process.resourcesPath, ...parts)
    : path.join(__dirname, ...parts);
}

const payloadPath = () => resPath("payload", "app.7z");
const metaPath = () => resPath("payload", "meta.json");
const sevenZipPath = () => resPath("vendor", "7za.exe");

function readMeta() {
  try {
    return JSON.parse(fs.readFileSync(metaPath(), "utf8"));
  } catch {
    return { version: app.getVersion(), installSize: 0 };
  }
}

function defaultInstallDir() {
  const base = process.env.LOCALAPPDATA || path.join(app.getPath("home"), "AppData", "Local");
  return path.join(base, "Programs", APP_NAME);
}

function formatSize(bytes) {
  if (!bytes) return "—";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} ГБ`;
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} МБ`;
}

function sendProgress(percent, stage) {
  if (win && !win.isDestroyed()) {
    win.webContents.send("setup:progress", { percent, stage });
  }
}

function run(file, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      windowsHide: true,
      cwd: opts.cwd,
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString();
      if (opts.onStdout) opts.onStdout(chunk.toString());
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
      if (opts.onStderr) opts.onStderr(chunk.toString());
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

async function powershell(script) {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  return run("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy",
    "Bypass",
    "-EncodedCommand",
    encoded,
  ]);
}

async function reg(args) {
  return run("reg.exe", args).catch(() => ({ code: 1 }));
}

function validateDir(dir) {
  const value = String(dir || "").trim();
  if (!value) throw new Error("Укажите папку установки.");
  if (!path.isAbsolute(value)) throw new Error("Путь должен быть абсолютным.");
  const resolved = path.resolve(value);
  if (/^[a-zA-Z]:\\?$/.test(resolved)) {
    throw new Error("Нельзя устанавливать приложение в корень диска.");
  }
  if (resolved.length < 10) throw new Error("Слишком короткий путь установки.");
  return resolved;
}

async function createShortcuts(dir, exePath, desktopShortcut) {
  const exePs = psQuote(exePath);
  const dirPs = psQuote(dir);
  const iconPs = psQuote(`${exePath},0`);

  const createLink = (linkExpr, args) => `
    New-Lnk ${linkExpr} ${exePs} ${psQuote(args)} ${iconPs} ${dirPs}
  `;

  const script = `
    $ErrorActionPreference = 'Stop'
    $ws = New-Object -ComObject WScript.Shell
    function New-Lnk([string]$path, [string]$target, [string]$arguments, [string]$icon, [string]$workdir) {
      $s = $ws.CreateShortcut($path)
      $s.TargetPath = $target
      if ($arguments) { $s.Arguments = $arguments }
      $s.IconLocation = $icon
      $s.WorkingDirectory = $workdir
      $s.Save()
    }
    function Get-ShellFolder([string]$name, [string]$fallback) {
      try {
        $shell = New-Object -ComObject Shell.Application
        $path = $shell.NameSpace($name).Self.Path
        if ($path) { return $path }
      } catch { }
      return $fallback
    }
    $desktop = Get-ShellFolder 'shell:Desktop' (Join-Path $env:USERPROFILE 'Desktop')
    $programs = Get-ShellFolder 'shell:Programs' (Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs')
    foreach ($dir in @($desktop, $programs)) {
      if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    }
    ${desktopShortcut ? createLink(`(Join-Path $desktop 'EvilCore.lnk')`, "") : ""}
    ${createLink(`(Join-Path $programs 'EvilCore.lnk')`, "")}
    ${createLink(`(Join-Path $programs 'Удалить EvilCore.lnk')`, "--uninstall")}
  `;

  const res = await powershell(script);
  if (res.code !== 0) {
    throw new Error(`Не удалось создать ярлыки: ${res.stderr.trim() || "ошибка PowerShell"}`);
  }
}

async function registerInstall(dir, exePath, opts) {
  const meta = readMeta();
  const runKey = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";

  const values = [
    ["DisplayName", APP_NAME],
    ["DisplayVersion", String(meta.version || app.getVersion())],
    ["Publisher", "evilcorevpn"],
    ["InstallLocation", dir],
    ["DisplayIcon", exePath],
    ["UninstallString", `"${exePath}" --uninstall`],
  ];

  const script = `
    $key = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EvilCore'
    New-Item -Path $key -Force | Out-Null
    ${values
      .map(
        ([name, data]) =>
          `Set-ItemProperty -Path $key -Name ${psQuote(name)} -Value ${psQuote(data)}`
      )
      .join("\n    ")}
    Set-ItemProperty -Path $key -Name 'NoModify' -Value 1 -Type DWord
    Set-ItemProperty -Path $key -Name 'NoRepair' -Value 1 -Type DWord
    $size = ${Math.max(0, Math.round(Number(meta.installSize || 0) / 1024))}
    if ($size -gt 0) { Set-ItemProperty -Path $key -Name 'EstimatedSize' -Value $size -Type DWord }
  `;

  const res = await powershell(script);
  if (res.code !== 0) throw new Error("Не удалось записать данные в реестр.");

  if (opts.autoStart) {
    await reg(["add", runKey, "/v", APP_NAME, "/t", "REG_SZ", "/d", `"${exePath}"`, "/f"]);
  } else {
    await reg(["delete", runKey, "/v", APP_NAME, "/f"]);
  }
}

function killRunningApp(exePath) {
  // Only stop instances running from the same install folder; an unrelated
  // EvilCore install (e.g. a test build) must stay untouched.
  const script = `
    $target = ${psQuote(exePath)}
    Get-CimInstance Win32_Process -Filter "Name='EvilCore.exe'" |
      Where-Object { $_.ExecutablePath -and $_.ExecutablePath -ieq $target } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  `;
  return powershell(script).catch(() => null);
}

async function performInstall(payload) {
  if (process.platform !== "win32") {
    throw new Error("Установка поддерживается только в Windows.");
  }
  if (!fs.existsSync(payloadPath())) {
    throw new Error("Повреждён установщик: не найден архив приложения.");
  }
  if (!fs.existsSync(sevenZipPath())) {
    throw new Error("Повреждён установщик: не найден распаковщик.");
  }

  const dir = validateDir(payload.dir);
  const exePath = path.join(dir, `${APP_NAME}.exe`);
  const dirExists = fs.existsSync(dir);
  const hadPreviousVersion = dirExists && fs.existsSync(exePath);

  if (dirExists) {
    const entries = fs.readdirSync(dir);
    if (entries.length > 0 && !hadPreviousVersion) {
      throw new Error("Выбранная папка не пуста. Выберите другую папку.");
    }
  }

  sendProgress(1, hadPreviousVersion ? "Подготовка обновления…" : "Подготовка установки…");
  await killRunningApp(exePath);
  await new Promise((r) => setTimeout(r, 400));

  fs.mkdirSync(dir, { recursive: true });

  sendProgress(3, "Распаковка файлов…");
  let lastPercent = 3;
  let progressBuffer = "";
  const extract = await run(sevenZipPath(), [
    "x",
    payloadPath(),
    `-o${dir}`,
    "-y",
    "-bsp1",
    "-bso0",
    "-bse0",
  ], {
    onStdout: (chunk) => {
      progressBuffer += chunk;
      const matches = [...progressBuffer.matchAll(/(\d{1,3})%/g)];
      if (matches.length) {
        const value = Number(matches[matches.length - 1][1]);
        const mapped = Math.max(3, Math.min(86, Math.round(3 + value * 0.83)));
        if (mapped > lastPercent) {
          lastPercent = mapped;
          sendProgress(mapped, `Распаковка файлов… ${value}%`);
        }
        progressBuffer = progressBuffer.slice(-80);
      }
    },
  });

  if (extract.code !== 0 || !fs.existsSync(exePath)) {
    if (!dirExists) fs.rmSync(dir, { recursive: true, force: true });
    const detail = extract.stderr.trim().split(/\r?\n/).pop() || "";
    throw new Error(`Не удалось распаковать приложение${detail ? `: ${detail}` : "."}`);
  }

  sendProgress(88, "Создание ярлыков…");
  await createShortcuts(dir, exePath, payload.desktopShortcut !== false);

  sendProgress(94, "Регистрация в системе…");
  await registerInstall(dir, exePath, { autoStart: Boolean(payload.autoStart) });

  sendProgress(100, "Готово");
  lastInstallDir = dir;

  if (payload.launchAfter) {
    spawn(exePath, [], { detached: true, stdio: "ignore" }).unref();
  }

  return { dir, updated: hadPreviousVersion };
}

async function readPreviousInstall() {
  const script = `
    [Console]::OutputEncoding = [Text.Encoding]::UTF8
    $key = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EvilCore'
    if (Test-Path $key) {
      $p = Get-ItemProperty $key
      @{ dir = $p.InstallLocation; version = $p.DisplayVersion } | ConvertTo-Json -Compress
    }
  `;
  const res = await powershell(script);
  if (res.code !== 0) return null;
  const text = res.stdout.trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    if (parsed && parsed.dir) return parsed;
  } catch {
    // ignore malformed output
  }
  return null;
}

function createWindow() {
  const iconPath = path.join(__dirname, "assets", "icon.png");
  win = new BrowserWindow({
    width: 760,
    height: 610,
    resizable: false,
    maximizable: false,
    frame: false,
    backgroundColor: "#09090b",
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  win.on("close", (event) => {
    if (installing) event.preventDefault();
  });
  win.on("closed", () => {
    win = null;
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });
}

app.whenReady().then(() => {
  createWindow();

  ipcMain.handle("setup:info", async () => {
    const meta = readMeta();
    const previous = await readPreviousInstall();
    const dir = previous?.dir || defaultInstallDir();
    return {
      version: meta.version || app.getVersion(),
      defaultDir: dir,
      installed: fs.existsSync(path.join(dir, `${APP_NAME}.exe`)),
      previousVersion: previous?.version || null,
      installSize: meta.installSize || 0,
      sizeText: formatSize(meta.installSize || 0),
    };
  });

  ipcMain.handle("setup:browse", async () => {
    const current = validateDirSafe(defaultInstallDir());
    const result = await dialog.showOpenDialog(win, {
      title: "Выберите папку установки",
      defaultPath: current,
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || !result.filePaths.length) return null;
    return result.filePaths[0];
  });

  ipcMain.handle("setup:install", async (_, payload = {}) => {
    if (installing) throw new Error("Установка уже выполняется.");
    installing = true;
    try {
      const res = await performInstall(payload);
      return { ok: true, ...res };
    } catch (err) {
      sendProgress(0, "Ошибка установки");
      throw new Error(err?.message || String(err));
    } finally {
      installing = false;
    }
  });

  ipcMain.handle("setup:launch", async () => {
    if (!lastInstallDir) return { ok: false, message: "Приложение ещё не установлено." };
    const exePath = path.join(lastInstallDir, `${APP_NAME}.exe`);
    if (!fs.existsSync(exePath)) return { ok: false, message: "EvilCore.exe не найден." };
    spawn(exePath, [], { detached: true, stdio: "ignore" }).unref();
    return { ok: true };
  });

  ipcMain.handle("win:minimize", () => win?.minimize());
  ipcMain.handle("win:close", () => {
    if (!installing) app.quit();
  });
});

function validateDirSafe(dir) {
  try {
    return validateDir(dir);
  } catch {
    return os.homedir();
  }
}

app.on("window-all-closed", () => app.quit());
