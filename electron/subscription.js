const crypto = require("crypto");
const http = require("http");
const https = require("https");

const MAX_REDIRECTS = 5;
const MAX_SUBSCRIPTION_BYTES = 10 * 1024 * 1024; // 10 MB

function httpGetText(rawUrl, timeoutMs = 15000, redirectsLeft = MAX_REDIRECTS, maxBytes = MAX_SUBSCRIPTION_BYTES) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return reject(new Error("Некорректный URL подписки"));
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return reject(new Error("Поддерживаются только HTTP и HTTPS ссылки подписки"));
    }

    const lib = parsed.protocol === "https:" ? https : http;
    const req = lib.get(
      parsed.toString(),
      {
        headers: {
          "User-Agent": "EvilCore-Desktop/1.1 (xray)",
          Accept: "application/json, text/plain, */*",
        },
        timeout: timeoutMs,
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) {
            return reject(new Error("Слишком много перенаправлений при загрузке подписки"));
          }
          let nextUrl;
          try {
            nextUrl = new URL(res.headers.location, parsed).toString();
          } catch {
            return reject(new Error("Некорректный URL перенаправления"));
          }
          return resolve(httpGetText(nextUrl, timeoutMs, redirectsLeft - 1, maxBytes));
        }
        if (res.statusCode >= 400) {
          res.resume();
          return reject(new Error(`Сервер вернул HTTP ${res.statusCode}`));
        }
        const chunks = [];
        let totalBytes = 0;
        res.on("data", (c) => {
          totalBytes += c.length;
          if (totalBytes > maxBytes) {
            req.destroy();
            return reject(new Error("Ответ сервера подписки слишком большой"));
          }
          chunks.push(c);
        });
        res.on("end", () => {
          resolve({
            body: Buffer.concat(chunks).toString("utf8"),
            headers: res.headers,
          });
        });
      }
    );
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("Таймаут запроса к серверу подписки"));
    });
    req.on("error", (err) => reject(err));
  });
}

function parseUserInfoHeader(headerVal) {
  if (!headerVal || typeof headerVal !== "string") return null;
  const info = {};
  for (const part of headerVal.split(";")) {
    const [k, v] = part.trim().split("=");
    if (k && v && /^\d+$/.test(v.trim())) {
      info[k.trim().toLowerCase()] = Number(v.trim());
    }
  }
  return Object.keys(info).length ? info : null;
}

function makeServerId(seed) {
  return crypto.createHash("sha256").update(String(seed)).digest("hex").slice(0, 16);
}

function parseVlessUri(uri) {
  const url = new URL(uri);
  if (url.protocol !== "vless:") return null;
  const uuid = decodeURIComponent(url.username);
  const host = url.hostname;
  const port = Number(url.port || 443);
  const params = url.searchParams;
  const name = decodeURIComponent((url.hash || "").replace(/^#/, "")) || `${host}:${port}`;

  const network = params.get("type") || "tcp";
  const security = params.get("security") || "none";
  const fp = params.get("fp") || "firefox";
  const sni = params.get("sni") || host;
  const pbk = params.get("pbk") || "";
  const sid = params.get("sid") || "";
  const spx = params.get("spx") || "/";
  const flow = params.get("flow") || "";

  const user = { id: uuid, encryption: params.get("encryption") || "none" };
  if (flow) user.flow = flow;

  const streamSettings = { network, security };
  if (security === "reality") {
    streamSettings.realitySettings = {
      fingerprint: fp,
      publicKey: pbk,
      serverName: sni,
      shortId: sid,
      spiderX: spx,
    };
  } else if (security === "tls") {
    streamSettings.tlsSettings = {
      serverName: sni,
      fingerprint: fp,
    };
  }

  if (network === "grpc") {
    streamSettings.grpcSettings = {
      serviceName: params.get("serviceName") || "",
      multiMode: params.get("mode") === "multi",
    };
  } else if (network === "xhttp") {
    streamSettings.xhttpSettings = {
      host: params.get("host") || "",
      path: params.get("path") || "/",
      mode: params.get("mode") || "auto",
    };
  } else if (network === "ws") {
    streamSettings.wsSettings = {
      path: params.get("path") || "/",
      headers: params.get("host") ? { Host: params.get("host") } : undefined,
    };
  }

  return {
    id: makeServerId(uri),
    name,
    host,
    port,
    network,
    security,
    outbound: {
      protocol: "vless",
      settings: { vnext: [{ address: host, port, users: [user] }] },
      streamSettings,
      tag: "proxy",
    },
  };
}

function extractServersFromPayload(body) {
  const trimmed = String(body || "").trim();
  const servers = [];

  // 1. Try JSON (Xray JSON config or array)
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      const configs = Array.isArray(parsed) ? parsed : [parsed];
      for (const cfg of configs) {
        const outbounds = Array.isArray(cfg?.outbounds) ? cfg.outbounds : [];
        const baseName = cfg?.remarks || cfg?.meta?.serverDescription || "";
        for (const ob of outbounds) {
          if (ob?.protocol !== "vless") continue;
          const vnext = ob?.settings?.vnext?.[0];
          if (!vnext?.address) continue;
          const netType = ob?.streamSettings?.network || "tcp";
          const secType = ob?.streamSettings?.security || "none";
          const label =
            ob.tag && !ob.tag.startsWith("h1-auto-")
              ? ob.tag
              : `${baseName ? baseName + " · " : ""}${vnext.address} (${netType.toUpperCase()})`;
          const outbound = { ...ob, tag: "proxy" };
          servers.push({
            id: makeServerId(JSON.stringify({ label, outbound, index: servers.length })),
            name: label,
            host: vnext.address,
            port: Number(vnext.port || 443),
            network: netType,
            security: secType,
            outbound,
          });
        }
      }
      if (servers.length > 0) return servers;
    } catch {
      // Fallback to URI parsing
    }
  }

  // 2. Try plain or base64-encoded vless:// lines
  let decoded = trimmed;
  if (!trimmed.includes("vless://")) {
    try {
      const b64 = Buffer.from(trimmed.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
      if (b64.includes("vless://")) decoded = b64;
    } catch {
      // ignore
    }
  }

  for (const line of decoded.split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean.startsWith("vless://")) continue;
    try {
      const srv = parseVlessUri(clean);
      if (srv) servers.push(srv);
    } catch {
      // skip malformed URI
    }
  }

  return servers;
}

async function fetchSubscription(subUrl) {
  const { body, headers } = await httpGetText(subUrl);
  const servers = extractServersFromPayload(body);
  if (servers.length === 0) {
    throw new Error("В подписке не найдено ни одного VLESS-сервера");
  }
  return {
    servers,
    userInfo: parseUserInfoHeader(headers["subscription-userinfo"]),
    profileTitle: headers["profile-title"] || "",
  };
}

module.exports = {
  httpGetText,
  parseUserInfoHeader,
  parseVlessUri,
  extractServersFromPayload,
  fetchSubscription,
};
