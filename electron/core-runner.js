const http = require("http");
const { spawn, execFile } = require("child_process");

class CoreRunner {
  constructor() {
    this.proc = null;
  }

  get running() {
    return Boolean(this.proc && !this.proc.killed);
  }

  start(binaryPath, args, cwd, onLog, onExit) {
    this.stop();
    const child = spawn(binaryPath, args, {
      cwd,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.proc = child;
    const emit = (chunk) => {
      for (const line of chunk.toString("utf8").split(/\r?\n/)) {
        if (line.trim()) onLog(line.trim());
      }
    };
    child.stdout.on("data", emit);
    child.stderr.on("data", emit);
    // A process started earlier can exit after a new one was started (server
    // switch); only the current process may report exit and reset state.
    child.on("exit", (code) => {
      if (this.proc !== child) return;
      this.proc = null;
      onExit(code);
    });
    child.on("error", (err) => {
      if (this.proc !== child) return;
      this.proc = null;
      onLog(`[EvilCore] Не удалось запустить ядро: ${err.message}`);
      onExit(-1);
    });
  }

  stop() {
    const child = this.proc;
    this.proc = null;
    if (child) {
      try {
        child.kill();
      } catch {
        // ignore
      }
    }
  }
}

// Absolute traffic counters for the "proxy" outbound (Xray Stats API).
function queryXrayStats(xrayPath, apiPort, timeoutMs = 3000) {
  return new Promise((resolve) => {
    execFile(
      xrayPath,
      [
        "api",
        "statsquery",
        `--server=127.0.0.1:${apiPort}`,
        "-pattern",
        "outbound>>>proxy>>>traffic>>>",
      ],
      { windowsHide: true, timeout: timeoutMs },
      (err, stdout) => {
        if (err) return resolve(null);
        try {
          const parsed = JSON.parse(stdout);
          const stats = Array.isArray(parsed.stat) ? parsed.stat : [];
          const counters = { up: 0, down: 0 };
          for (const item of stats) {
            const value = Number(item.value) || 0;
            const name = String(item.name || "");
            if (name.endsWith("uplink")) counters.up = value;
            else if (name.endsWith("downlink")) counters.down = value;
          }
          resolve(counters);
        } catch {
          resolve(null);
        }
      }
    );
  });
}

// Streams sing-box Clash API /traffic samples (one JSON object per line).
function openSingBoxTraffic(port, secret, onSample, onError) {
  let closed = false;
  const req = http.get(
    {
      host: "127.0.0.1",
      port,
      path: "/traffic",
      headers: secret ? { Authorization: `Bearer ${secret}` } : {},
    },
    (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        if (!closed) onError?.(new Error(`Clash API вернул HTTP ${res.statusCode}`));
        return;
      }
      let buffer = "";
      res.on("data", (chunk) => {
        buffer += chunk.toString("utf8");
        let index;
        while ((index = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, index).trim();
          buffer = buffer.slice(index + 1);
          if (!line) continue;
          try {
            onSample(JSON.parse(line));
          } catch {
            // ignore malformed sample
          }
        }
        if (buffer.length > 65536) buffer = "";
      });
      res.on("error", (err) => {
        if (!closed) onError?.(err);
      });
    }
  );
  req.on("error", (err) => {
    if (!closed) onError?.(err);
  });
  return () => {
    closed = true;
    try {
      req.destroy();
    } catch {
      // ignore
    }
  };
}

module.exports = {
  CoreRunner,
  queryXrayStats,
  openSingBoxTraffic,
};
