const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, execFile } = require("child_process");

function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function runPowerShell(script) {
  return new Promise((resolve) => {
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      { windowsHide: true, cwd: os.tmpdir() }
    );
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (d) => (stdout += d.toString()));
    child.stderr?.on("data", (d) => (stderr += d.toString()));
    child.on("error", () => resolve({ code: 1, stdout, stderr }));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

function runReg(args, { throwOnError = false } = {}) {
  return new Promise((resolve, reject) => {
    execFile("reg.exe", args, { windowsHide: true }, (err) => {
      if (err) {
        if (throwOnError) reject(err);
        else resolve(false);
      } else {
        resolve(true);
      }
    });
  });
}

function notifyWinInetProxyChange() {
  return new Promise((resolve) => {
    const ps = `
      $sig = '[DllImport("wininet.dll", SetLastError=true)] public static extern bool InternetSetOption(IntPtr hInternet, int dwOption, IntPtr lpBuffer, int dwBufferLength);'
      $t = Add-Type -MemberDefinition $sig -Name WinInet -Namespace Native -PassThru
      $t::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0) | Out-Null
      $t::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0) | Out-Null
    `;
    execFile("powershell.exe", ["-NoProfile", "-Command", ps], { windowsHide: true }, () => resolve());
  });
}

async function setWindowsProxy(enable, host = "127.0.0.1", port = 10809) {
  if (process.platform !== "win32") return;
  const key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
  if (enable) {
    await runReg(["add", key, "/v", "ProxyEnable", "/t", "REG_DWORD", "/d", "1", "/f"], { throwOnError: true });
    await runReg(["add", key, "/v", "ProxyServer", "/t", "REG_SZ", "/d", `${host}:${port}`, "/f"], { throwOnError: true });
    await runReg(
      [
        "add",
        key,
        "/v",
        "ProxyOverride",
        "/t",
        "REG_SZ",
        "/d",
        "localhost;127.*;10.*;172.16.*;192.168.*;<local>",
        "/f",
      ],
      { throwOnError: true }
    );
  } else {
    await runReg(["add", key, "/v", "ProxyEnable", "/t", "REG_DWORD", "/d", "0", "/f"], { throwOnError: true });
  }
  await notifyWinInetProxyChange();
}

function resolveCoreBinary(name, isPackaged) {
  const exeName = process.platform === "win32" ? `${name}.exe` : name;
  const candidates = isPackaged
    ? [path.join(process.resourcesPath, "bin", exeName)]
    : [path.join(__dirname, "..", "bin", exeName)];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function resolveXrayBinary(isPackaged) {
  return resolveCoreBinary("xray", isPackaged);
}

function resolveSingBoxBinary(isPackaged) {
  return resolveCoreBinary("sing-box", isPackaged);
}

function isWindowsAdmin() {
  if (process.platform !== "win32") return Promise.resolve(true);
  return new Promise((resolve) => {
    execFile("net", ["session"], { windowsHide: true }, (err) => {
      resolve(!err);
    });
  });
}

function relaunchAsAdmin(exePath, args = []) {
  return new Promise((resolve, reject) => {
    const argList = args.length
      ? `-ArgumentList @(${args.map((a) => psQuote(a)).join(",")})`
      : "";
    const ps = `Start-Process -FilePath ${psQuote(exePath)} ${argList} -Verb RunAs`;
    execFile("powershell.exe", ["-NoProfile", "-Command", ps], { windowsHide: true }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

module.exports = {
  psQuote,
  runPowerShell,
  runReg,
  setWindowsProxy,
  resolveCoreBinary,
  resolveXrayBinary,
  resolveSingBoxBinary,
  isWindowsAdmin,
  relaunchAsAdmin,
};
