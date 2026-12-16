const net = require("net");

function splitList(value) {
  const raw = Array.isArray(value) ? value : String(value || "").split(/[\r\n,;]+/);
  const out = [];
  for (const item of raw) {
    const clean = String(item || "").trim();
    if (clean && !out.includes(clean)) out.push(clean);
  }
  return out;
}

function toXrayDomain(entry) {
  const value = String(entry || "").trim();
  if (!value) return "";
  // geosite/ext require geosite.dat / ext files which are not bundled.
  if (/^(geosite|ext|ext-domain):/i.test(value)) return "";
  if (/^(full|regexp|keyword):/i.test(value)) return value;
  if (/^domain:/i.test(value)) {
    const rest = value.replace(/^domain:\s*/i, "").replace(/^\./, "");
    return rest ? `domain:${rest}` : "";
  }
  return `domain:${value.replace(/^\./, "")}`;
}

function toSingBoxDomain(entry) {
  const value = String(entry || "").trim();
  if (!value) return null;
  if (/^full:/i.test(value)) return { type: "exact", value: value.replace(/^full:/i, "") };
  if (/^domain:/i.test(value)) return { type: "suffix", value: value.replace(/^domain:/i, "") };
  if (/^(geosite|regexp|keyword|ext|ext-domain):/i.test(value)) return null;
  return { type: "suffix", value };
}

function normalizeSuffix(value) {
  const clean = String(value || "").replace(/^\./, "").trim();
  return clean ? `.${clean}` : "";
}

function buildDnsServers(primary, secondary) {
  const list = [];
  for (const candidate of [primary, secondary]) {
    const value = String(candidate || "").trim();
    if (net.isIP(value) && !list.includes(value)) list.push(value);
  }
  if (!list.length) list.push("1.1.1.1");
  return list;
}

function buildXrayConfig(
  outbound,
  {
    bypassRu = true,
    socksPort = 10808,
    httpPort = 10809,
    bypassDomains = [],
    bypassIps = [],
    dnsPrimary = "1.1.1.1",
    dnsSecondary = "8.8.8.8",
    ipv6 = false,
    apiPort = 0,
  } = {}
) {
  const rules = [];
  const domainRules = [];

  if (bypassRu) {
    domainRules.push("domain:ru", "domain:su", "domain:xn--p1ai", "domain:vk.com", "domain:yandex.net");
  }
  for (const entry of splitList(bypassDomains)) {
    const mapped = toXrayDomain(entry);
    if (mapped) domainRules.push(mapped);
  }
  if (domainRules.length) {
    rules.push({ type: "field", domain: [...new Set(domainRules)], outboundTag: "direct" });
  }

  const ipRules = ["127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "::1/128", "fc00::/7"];
  for (const entry of splitList(bypassIps)) ipRules.push(entry);
  rules.push({ type: "field", ip: [...new Set(ipRules)], outboundTag: "direct" });

  rules.push({
    type: "field",
    network: "tcp,udp",
    outboundTag: "proxy",
  });

  const config = {
    log: { loglevel: "warning" },
    dns: {
      servers: buildDnsServers(dnsPrimary, dnsSecondary),
      queryStrategy: ipv6 ? "UseIP" : "UseIPv4",
    },
    inbounds: [
      {
        tag: "socks",
        listen: "127.0.0.1",
        port: socksPort,
        protocol: "socks",
        settings: { auth: "noauth", udp: true },
        sniffing: { enabled: true, destOverride: ["http", "tls", "quic"], routeOnly: true },
      },
      {
        tag: "http",
        listen: "127.0.0.1",
        port: httpPort,
        protocol: "http",
        settings: {},
        sniffing: { enabled: true, destOverride: ["http", "tls", "quic"], routeOnly: true },
      },
    ],
    outbounds: [
      { ...outbound, tag: "proxy" },
      { protocol: "freedom", tag: "direct" },
    ],
    routing: {
      domainStrategy: "AsIs",
      rules,
    },
  };

  // Stats API is served on its own loopback port, only when requested.
  if (apiPort) {
    config.stats = {};
    config.api = {
      tag: "api",
      listen: `127.0.0.1:${apiPort}`,
      services: ["StatsService"],
    };
    config.policy = {
      system: {
        statsInboundUplink: true,
        statsInboundDownlink: true,
        statsOutboundUplink: true,
        statsOutboundDownlink: true,
      },
    };
  }

  return config;
}

function buildSingBoxConfig(
  outbound,
  {
    bypassRu = true,
    mixedPort = 10808,
    bypassDomains = [],
    bypassIps = [],
    bypassApps = [],
    dnsPrimary = "1.1.1.1",
    dnsSecondary = "8.8.8.8",
    ipv6 = false,
    clashPort = 0,
    clashSecret = "",
  } = {}
) {
  const vnext = outbound?.settings?.vnext?.[0] || {};
  const user = vnext?.users?.[0] || {};
  const ss = outbound?.streamSettings || {};
  const netType = ss.network || "tcp";

  if (netType === "xhttp") {
    throw new Error("Транспорт XHTTP не поддерживается в TUN-режиме (выберите узел TCP или gRPC).");
  }

  const sbOutbound = {
    type: "vless",
    tag: "proxy",
    server: vnext.address,
    server_port: Number(vnext.port || 443),
    uuid: user.id,
  };
  if (user.flow) sbOutbound.flow = user.flow;

  if (ss.security === "reality" && ss.realitySettings) {
    const rs = ss.realitySettings;
    sbOutbound.tls = {
      enabled: true,
      server_name: rs.serverName || vnext.address,
      utls: { enabled: true, fingerprint: rs.fingerprint || "firefox" },
      reality: {
        enabled: true,
        public_key: rs.publicKey || "",
        short_id: rs.shortId || "",
      },
    };
  } else if (ss.security === "tls") {
    const ts = ss.tlsSettings || {};
    sbOutbound.tls = {
      enabled: true,
      server_name: ts.serverName || vnext.address,
      utls: { enabled: true, fingerprint: ts.fingerprint || "firefox" },
    };
  }

  if (netType === "grpc") {
    sbOutbound.transport = {
      type: "grpc",
      service_name: ss.grpcSettings?.serviceName || "",
    };
  } else if (netType === "ws") {
    sbOutbound.transport = {
      type: "ws",
      path: ss.wsSettings?.path || "/",
      headers: ss.wsSettings?.headers || undefined,
    };
  }

  const dnsRules = [];
  const routeRules = [
    { action: "sniff" },
    { protocol: "dns", action: "hijack-dns" },
    { ip_is_private: true, outbound: "direct" },
  ];

  if (bypassRu) {
    dnsRules.push({ domain_suffix: [".ru", ".su", ".xn--p1ai"], server: "dns-local" });
  }

  // Custom bypass domains -> exact / suffix matches + local DNS
  const domainSuffix = [];
  const domainExact = [];
  for (const entry of splitList(bypassDomains)) {
    const mapped = toSingBoxDomain(entry);
    if (!mapped) continue;
    if (mapped.type === "exact") domainExact.push(mapped.value);
    else {
      const suffix = normalizeSuffix(mapped.value);
      if (suffix) domainSuffix.push(suffix);
    }
  }
  if (domainSuffix.length) {
    dnsRules.push({ domain_suffix: [...new Set(domainSuffix)], server: "dns-local" });
  }

  // Bypass applications (process names, TUN mode only)
  const apps = splitList(bypassApps);
  if (apps.length) {
    routeRules.push({ process_name: apps, outbound: "direct" });
  }

  const routeSuffix = bypassRu ? [".ru", ".su", ".xn--p1ai", ".vk.com", ".yandex.net"] : [];
  routeSuffix.push(...domainSuffix);
  if (routeSuffix.length) {
    routeRules.push({ domain_suffix: [...new Set(routeSuffix)], outbound: "direct" });
  }
  if (domainExact.length) {
    routeRules.push({ domain: [...new Set(domainExact)], outbound: "direct" });
  }
  const bypassIpList = splitList(bypassIps);
  if (bypassIpList.length) {
    routeRules.push({ ip_cidr: bypassIpList, outbound: "direct" });
  }

  const dnsServers = buildDnsServers(dnsPrimary, dnsSecondary).map((server, index) => ({
    tag: index === 0 ? "dns-remote" : `dns-remote-${index + 1}`,
    type: "udp",
    server,
    detour: "proxy",
  }));
  dnsServers.push({ tag: "dns-local", type: "local" });

  const tunAddress = ["172.19.0.1/30"];
  if (ipv6) tunAddress.push("fdfe:dcba:9876::1/126");

  return {
    log: { level: "warn", timestamp: false },
    dns: {
      servers: dnsServers,
      rules: dnsRules,
      final: "dns-remote",
      strategy: ipv6 ? "prefer_ipv6" : "prefer_ipv4",
    },
    inbounds: [
      {
        type: "tun",
        tag: "tun-in",
        address: tunAddress,
        auto_route: true,
        strict_route: true,
        stack: "system",
      },
      {
        type: "mixed",
        tag: "mixed-in",
        listen: "127.0.0.1",
        listen_port: mixedPort,
      },
    ],
    outbounds: [sbOutbound, { type: "direct", tag: "direct" }],
    route: {
      auto_detect_interface: true,
      default_domain_resolver: "dns-local",
      rules: routeRules,
      final: "proxy",
    },
    ...(clashPort
      ? {
          experimental: {
            clash_api: {
              external_controller: `127.0.0.1:${clashPort}`,
              secret: clashSecret || "",
            },
          },
        }
      : {}),
  };
}

module.exports = {
  splitList,
  buildXrayConfig,
  buildSingBoxConfig,
};
