const fs = require("fs");
const path = require("path");
const net = require("net");
const os = require("os");
const dns = require("dns");
const tls = require("tls");
const { spawn } = require("child_process");

function elapsedMs(startNs) {
  return Math.max(1, Number((process.hrtime.bigint() - startNs) / 1000000n));
}

function tcpPing(host, port, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const cleanHost = String(host || "").trim();
    const cleanPort = Number(port || 443);
    if (!cleanHost || !Number.isFinite(cleanPort) || cleanPort <= 0) {
      return resolve(null);
    }

    const tryConnect = (useIpv4) => {
      const startNs = process.hrtime.bigint();
      const socket = new net.Socket();
      let done = false;

      const finish = (ms) => {
        if (done) return;
        done = true;
        socket.destroy();
        resolve(ms);
      };

      socket.setTimeout(timeoutMs);
      socket.once("connect", () => {
        finish(elapsedMs(startNs));
      });
      socket.once("timeout", () => finish(null));
      socket.once("error", () => {
        if (useIpv4 && !done) {
          done = true;
          socket.destroy();
          tryConnect(false);
          return;
        }
        finish(null);
      });

      if (useIpv4) {
        socket.connect({ port: cleanPort, host: cleanHost, family: 4 });
      } else {
        socket.connect({ port: cleanPort, host: cleanHost });
      }
    };

    tryConnect(true);
  });
}

async function pingAllServers(servers, concurrency = 10) {
  const list = Array.isArray(servers) ? servers : [];
  const results = new Array(list.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, list.length));

  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < list.length) {
      const idx = cursor++;
      const srv = list[idx];
      results[idx] = {
        id: srv.id,
        ping: await tcpPing(srv.host, Number(srv.port || 443)),
      };
    }
  });

  await Promise.all(workers);
  return results;
}

function tcpProbe(host, port, timeoutMs = 6000) {
  return new Promise((resolve) => {
    const start = process.hrtime.bigint();
    const socket = new net.Socket();
    let done = false;
    const finish = (ok, extra = {}) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve({ ok, ms: elapsedMs(start), ...extra });
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false, { code: "ETIMEDOUT" }));
    socket.once("error", (err) => finish(false, { code: err.code || "ECONNERROR", message: err.message }));
    try {
      socket.connect({ host, port });
    } catch (err) {
      finish(false, { code: err.code || "ECONNERROR", message: err.message });
    }
  });
}

function tlsProbe(address, port, servername, { rejectUnauthorized = true, timeoutMs = 8000 } = {}) {
  return new Promise((resolve) => {
    const start = process.hrtime.bigint();
    let done = false;
    let socket;
    const finish = (ok, extra = {}) => {
      if (done) return;
      done = true;
      try {
        socket?.destroy();
      } catch {
        // ignore
      }
      resolve({ ok, ms: elapsedMs(start), ...extra });
    };
    try {
      socket = tls.connect(
        {
          host: address,
          port,
          servername,
          rejectUnauthorized,
          ALPNProtocols: ["http/1.1"],
          timeout: timeoutMs,
        },
        () => {
          const cipher = socket.getCipher();
          finish(true, {
            protocol: socket.getProtocol ? socket.getProtocol() : "",
            cipher: cipher ? cipher.name : "",
          });
        }
      );
    } catch (err) {
      return finish(false, { code: err.code || "ETLS", message: err.message });
    }
    socket.setTimeout(timeoutMs);
    socket.once("timeout", () => finish(false, { code: "ETIMEDOUT" }));
    socket.once("error", (err) => finish(false, { code: err.code || "ETLS", message: err.message }));
  });
}

function describeTcpError(probe) {
  switch (probe.code) {
    case "ETIMEDOUT":
      return "таймаут — сервер не ответил за отведённое время";
    case "ECONNREFUSED":
      return "порт закрыт — сервис на этом порту не слушает";
    case "EHOSTUNREACH":
    case "ENETUNREACH":
      return "хост/сеть недоступны с этого компьютера";
    case "ECONNRESET":
      return "соединение сброшено сервером";
    case "EACCES":
      return "доступ запрещён (проверьте фаервол/антивирус)";
    default:
      return probe.message || `ошибка ${probe.code || "соединения"}`;
  }
}

function describeTlsError(probe) {
  const code = String(probe.code || "");
  if (code === "ETIMEDOUT") return "таймаут TLS-рукопожатия";
  if (code === "ECONNRESET") return "сервер сбросил TLS-соединение";
  if (code === "EPROTO" || /wrong version|packet length/i.test(probe.message || "")) {
    return "сервер не отвечает как TLS — проверьте порт и тип транспорта";
  }
  if (/CERT_|SELF_SIGNED/i.test(code)) return `проблема с сертификатом (${code})`;
  return probe.message || `ошибка TLS ${code}`;
}

async function runDiagnostics(server, { ipv6 = false } = {}) {
  const stages = [];
  const fail = (message) => ({ ok: false, message, stages, latency: null });

  const host = String(server?.host || "").trim();
  const port = Number(server?.port || 443);
  if (!host) return fail("Узел не выбран: нет адреса сервера.");

  const security = server.security || server.outbound?.streamSettings?.security || "none";

  // 1. DNS
  const dnsStart = process.hrtime.bigint();
  let addresses = [];
  try {
    addresses = await dns.promises.lookup(host, { all: true, verbatim: false });
  } catch {
    addresses = [];
  }
  if (!addresses.length) {
    stages.push({
      id: "dns",
      label: "DNS",
      ok: false,
      ms: elapsedMs(dnsStart),
      message: `не удалось разрешить «${host}»`,
    });
    return fail(`DNS: домен «${host}» не найден. Проверьте адрес узла или DNS-сервер в настройках.`);
  }
  const preferred = ipv6
    ? addresses.find((a) => a.family === 6) || addresses[0]
    : addresses.find((a) => a.family === 4) || addresses[0];
  stages.push({
    id: "dns",
    label: "DNS",
    ok: true,
    ms: elapsedMs(dnsStart),
    message: `${host} → ${preferred.address}`,
  });

  // 2. TCP
  const tcp = await tcpProbe(preferred.address, port);
  if (!tcp.ok) {
    stages.push({
      id: "tcp",
      label: "TCP",
      ok: false,
      ms: tcp.ms,
      message: describeTcpError(tcp),
    });
    return fail(`TCP: не удалось подключиться к ${host}:${port} — ${describeTcpError(tcp)}.`);
  }
  stages.push({ id: "tcp", label: "TCP", ok: true, ms: tcp.ms, message: `${preferred.address}:${port}` });

  // 3. TLS
  if (security === "tls" || security === "reality") {
    const sni =
      server.outbound?.streamSettings?.realitySettings?.serverName ||
      server.outbound?.streamSettings?.tlsSettings?.serverName ||
      host;
    const tlsRes = await tlsProbe(preferred.address, port, sni, {
      rejectUnauthorized: security === "tls",
    });
    if (!tlsRes.ok) {
      const reason = describeTlsError(tlsRes);
      if (security === "reality") {
        // Reality может отвечать нестандартно на «чужой» ClientHello.
        stages.push({
          id: "tls",
          label: "TLS",
          ok: false,
          warning: true,
          ms: tlsRes.ms,
          message: `${reason} · подключение не блокируется`,
        });
      } else {
        stages.push({
          id: "tls",
          label: "TLS",
          ok: false,
          ms: tlsRes.ms,
          message: reason,
        });
        return fail(`TLS: ${reason}.`);
      }
    } else {
      stages.push({
        id: "tls",
        label: "TLS",
        ok: true,
        ms: tlsRes.ms,
        message: `${tlsRes.protocol || "TLS"} · SNI ${sni}`,
      });
    }
  } else {
    stages.push({ id: "tls", label: "TLS", ok: true, skipped: true, ms: 0, message: "не требуется" });
  }

  // 4. Итог
  const tlsWarning = stages.some((s) => s.id === "tls" && s.warning);
  return {
    ok: true,
    message: tlsWarning
      ? "TCP доступен · TLS не подтверждён (Reality), подключение не блокируется"
      : "Узел доступен · TCP и TLS отвечают",
    stages,
    latency: stages.find((s) => s.id === "tcp")?.ms || null,
  };
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function waitForPort(port, timeoutMs = 6000) {
  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const attempt = () => {
      if (settled) return;
      const socket = net.connect({ host: "127.0.0.1", port });
      let handled = false;
      const retry = () => {
        if (handled) return;
        handled = true;
        socket.destroy();
        if (settled) return;
        if (Date.now() >= deadline) done(false);
        else setTimeout(attempt, 120);
      };
      socket.setTimeout(400);
      socket.once("connect", () => {
        handled = true;
        socket.destroy();
        done(true);
      });
      socket.once("timeout", retry);
      socket.once("error", retry);
    };
    attempt();
  });
}

function tlsThroughHttpProxy(proxyPort, targetHost, targetPort, targetPath, timeoutMs = 10000) {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve({ ...result, ms: elapsedMs(started) });
    };

    const socket = net.connect({ host: "127.0.0.1", port: proxyPort });
    const fail = (reason) => {
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      finish({ ok: false, reason });
    };

    socket.setTimeout(timeoutMs);
    socket.once("timeout", () => fail("таймаут соединения с локальным ядром"));
    socket.once("error", (err) => fail(err.code || err.message));
    socket.once("connect", () => {
      socket.write(
        `CONNECT ${targetHost}:${targetPort} HTTP/1.1\r\nHost: ${targetHost}:${targetPort}\r\n\r\n`
      );
    });

    let head = Buffer.alloc(0);
    const onHead = (chunk) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) {
        if (head.length > 16384) fail("прокси вернул слишком длинный ответ");
        return;
      }
      socket.removeListener("data", onHead);
      const statusLine = head.subarray(0, end).toString("latin1").split("\r\n")[0];
      const code = Number((statusLine.match(/\s(\d{3})\s?/) || [])[1]);
      if (code !== 200) return fail(`CONNECT отклонён${statusLine ? ` (${statusLine})` : ""}`);

      const tlsSocket = tls.connect({
        socket,
        servername: targetHost,
        rejectUnauthorized: true,
      });
      let response = "";
      tlsSocket.setTimeout(timeoutMs);
      tlsSocket.once("secureConnect", () => {
        tlsSocket.write(
          `GET ${targetPath} HTTP/1.1\r\nHost: ${targetHost}\r\n` +
            "User-Agent: EvilCore/1.0 tunnel-check\r\nAccept: */*\r\nConnection: close\r\n\r\n"
        );
      });
      tlsSocket.on("data", (chunk) => {
        if (response.length < 65536) response += chunk.toString("latin1");
      });
      tlsSocket.once("timeout", () => {
        try {
          tlsSocket.destroy();
        } catch {
          // ignore
        }
        finish({ ok: false, reason: "таймаут ответа через туннель" });
      });
      tlsSocket.once("error", (err) => finish({ ok: false, reason: err.code || err.message }));
      tlsSocket.once("close", () => {
        const match = response.match(/^HTTP\/1\.[01]\s+(\d{3})/);
        const status = match ? Number(match[1]) : 0;
        finish({ ok: status >= 200 && status < 500, status, reason: status ? "" : "пустой ответ" });
      });
    };
    socket.on("data", onHead);
  });
}

const TUNNEL_PROBES = [
  { host: "www.gstatic.com", port: 443, path: "/generate_204" },
  { host: "cp.cloudflare.com", port: 443, path: "/generate_204" },
];

async function testTunnel(outbound, { xrayPath, timeoutMs = 10000 } = {}) {
  if (!xrayPath) {
    return { ok: false, message: "Не найден bin/xray.exe для проверки туннеля.", stages: [] };
  }
  if (!outbound) {
    return { ok: false, message: "Узел не выбран.", stages: [] };
  }

  const httpPort = await getFreePort();
  const config = {
    log: { loglevel: "warning" },
    inbounds: [
      {
        tag: "test-http",
        listen: "127.0.0.1",
        port: httpPort,
        protocol: "http",
        settings: {},
      },
    ],
    outbounds: [{ ...outbound, tag: "proxy" }, { protocol: "freedom", tag: "direct" }],
    routing: { rules: [{ type: "field", network: "tcp,udp", outboundTag: "proxy" }] },
  };
  const configPath = path.join(os.tmpdir(), `evilcore-tunnel-${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2), "utf8");

  const child = spawn(xrayPath, ["run", "-c", configPath], {
    cwd: path.dirname(xrayPath),
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let spawnError = null;
  child.on("error", (err) => {
    spawnError = err;
  });
  let logTail = "";
  const collect = (chunk) => {
    logTail = `${logTail}${chunk.toString("utf8")}`.slice(-1200);
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);

  try {
    const ready = await waitForPort(httpPort, 5000);
    if (!ready) {
      return {
        ok: false,
        message: spawnError
          ? `Не удалось запустить Xray: ${spawnError.message}`
          : "Локальное ядро не открыло порт для проверки.",
        log: logTail.trim(),
        stages: [],
      };
    }

    const failures = [];
    for (const probe of TUNNEL_PROBES) {
      const result = await tlsThroughHttpProxy(
        httpPort,
        probe.host,
        probe.port,
        probe.path,
        timeoutMs
      );
      if (result.ok) {
        return {
          ok: true,
          latency: result.ms,
          status: result.status,
          target: `${probe.host}:${probe.port}`,
          message: `Туннель работает · ${probe.host} ответил ${result.status} за ${result.ms} мс`,
          stages: [],
        };
      }
      failures.push(`${probe.host}: ${result.reason}`);
    }
    return {
      ok: false,
      message: "Узел не пропускает трафик: запросы через туннель не прошли.",
      detail: failures.join(" · "),
      log: logTail.trim(),
      stages: [],
    };
  } finally {
    try {
      child.kill();
    } catch {
      // ignore
    }
    try {
      fs.rmSync(configPath, { force: true });
    } catch {
      // ignore
    }
  }
}

module.exports = {
  tcpPing,
  pingAllServers,
  runDiagnostics,
  getFreePort,
  waitForPort,
  testTunnel,
};
