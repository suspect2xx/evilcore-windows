const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

const {
  parseVlessUri,
  extractServersFromPayload,
  parseUserInfoHeader,
  httpGetText,
} = require("../electron/subscription");
const { buildXrayConfig, buildSingBoxConfig, splitList } = require("../electron/configs");
const {
  parseEvilcoreDeepLink,
  isValidIpOrCidr,
  sanitizeDns,
} = require("../electron/state");
const { presetCatalog, sanitizePresetIds, presetDomains } = require("../electron/presets");

test("parseVlessUri parses reality URI and produces collision-free IDs", () => {
  const uriA =
    "vless://11111111-1111-1111-1111-111111111111@very-long-subdomain.example.com:443?type=tcp&security=reality&fp=chrome&sni=google.com&pbk=KEY1&sid=abc#Node%20Alpha";
  const uriB =
    "vless://22222222-2222-2222-2222-222222222222@very-long-subdomain.example.com:443?type=tcp&security=reality&fp=chrome&sni=google.com&pbk=KEY2&sid=def#Node%20Beta";

  const a = parseVlessUri(uriA);
  const b = parseVlessUri(uriB);

  assert.equal(a.host, "very-long-subdomain.example.com");
  assert.equal(a.port, 443);
  assert.equal(a.name, "Node Alpha");
  assert.equal(a.outbound.streamSettings.realitySettings.publicKey, "KEY1");
  assert.notEqual(a.id, b.id);
});

test("extractServersFromPayload decodes base64 vless lines and Xray JSON", () => {
  const raw = [
    "vless://11111111-1111-1111-1111-111111111111@1.2.3.4:443?security=tls#S1",
    "vless://22222222-2222-2222-2222-222222222222@5.6.7.8:8443?type=grpc&serviceName=grpc#S2",
  ].join("\n");
  const b64 = Buffer.from(raw, "utf8").toString("base64");

  const fromB64 = extractServersFromPayload(b64);
  assert.equal(fromB64.length, 2);
  assert.equal(fromB64[1].network, "grpc");

  const jsonPayload = JSON.stringify({
    remarks: "Cluster",
    outbounds: [
      {
        protocol: "vless",
        tag: "node-1",
        settings: { vnext: [{ address: "9.9.9.9", port: 443, users: [{ id: "u1" }] }] },
        streamSettings: { network: "tcp", security: "reality" },
      },
    ],
  });
  const fromJson = extractServersFromPayload(jsonPayload);
  assert.equal(fromJson.length, 1);
  assert.equal(fromJson[0].name, "node-1");
});

test("parseUserInfoHeader extracts numeric fields", () => {
  const info = parseUserInfoHeader("upload=100; download=200; total=1000; expire=1800000000");
  assert.deepEqual(info, { upload: 100, download: 200, total: 1000, expire: 1800000000 });
  assert.equal(parseUserInfoHeader("invalid"), null);
});

test("buildXrayConfig and buildSingBoxConfig generate valid routing rules", () => {
  const srv = parseVlessUri(
    "vless://11111111-1111-1111-1111-111111111111@1.2.3.4:443?type=tcp&security=reality&pbk=PK#Test"
  );

  const xray = buildXrayConfig(srv.outbound, {
    bypassRu: true,
    bypassDomains: ["example.org", "full:exact.io", "geosite:ru"],
    bypassIps: ["1.1.1.1/32"],
    apiPort: 12345,
  });
  assert.equal(xray.api.listen, "127.0.0.1:12345");
  assert.ok(xray.routing.rules[0].domain.includes("domain:example.org"));
  assert.ok(xray.routing.rules[0].domain.includes("full:exact.io"));
  assert.ok(!xray.routing.rules[0].domain.some((d) => d.startsWith("geosite:")));

  const sb = buildSingBoxConfig(srv.outbound, {
    bypassRu: true,
    bypassDomains: ["example.org", "full:exact.io"],
    bypassApps: ["steam.exe"],
    clashPort: 23456,
    clashSecret: "sec",
  });
  assert.equal(sb.experimental.clash_api.external_controller, "127.0.0.1:23456");
  assert.ok(sb.route.rules.some((r) => Array.isArray(r.process_name) && r.process_name.includes("steam.exe")));
});

test("buildSingBoxConfig rejects xhttp transport", () => {
  const srv = parseVlessUri(
    "vless://11111111-1111-1111-1111-111111111111@1.2.3.4:443?type=xhttp&security=reality#XHTTP"
  );
  assert.throws(() => buildSingBoxConfig(srv.outbound), /XHTTP/);
});

test("state helpers validate deep links, IPs, DNS, and presets", () => {
  assert.equal(
    parseEvilcoreDeepLink(["evilcore://add/?url=https%3A%2F%2Fsub.example.com%2Fabc"]),
    "https://sub.example.com/abc"
  );
  assert.equal(parseEvilcoreDeepLink(["evilcore://add/?url=file:///c:/windows/win.ini"]), null);

  assert.equal(isValidIpOrCidr("192.168.1.0/24"), true);
  assert.equal(isValidIpOrCidr("2001:db8::/32"), true);
  assert.equal(isValidIpOrCidr("999.1.1.1"), false);
  assert.equal(isValidIpOrCidr("1.2.3.4/33"), false);

  assert.equal(sanitizeDns("8.8.4.4", "1.1.1.1"), "8.8.4.4");
  assert.equal(sanitizeDns("not-an-ip", "1.1.1.1"), "1.1.1.1");

  assert.deepEqual(splitList("a, b;\nc\na"), ["a", "b", "c"]);

  const catalog = presetCatalog();
  assert.ok(catalog.length > 0);
  assert.deepEqual(sanitizePresetIds(["sberbank", "unknown", "sberbank"]), ["sberbank"]);
  assert.ok(presetDomains(["sberbank"]).includes("sberbank.ru"));
});

test("httpGetText enforces redirect limits and size limits", async () => {
  const server = http.createServer((req, res) => {
    if (req.url === "/loop") {
      res.writeHead(302, { Location: "/loop" });
      res.end();
      return;
    }
    if (req.url === "/huge") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("x".repeat(2048));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("ok");
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const okRes = await httpGetText(`http://127.0.0.1:${port}/ok`);
    assert.equal(okRes.body, "ok");

    await assert.rejects(() => httpGetText(`http://127.0.0.1:${port}/loop`, 5000, 2), /перенаправлений/);
    await assert.rejects(() => httpGetText(`http://127.0.0.1:${port}/huge`, 5000, 2, 1024), /слишком большой/);
    await assert.rejects(() => httpGetText("file:///etc/passwd"), /HTTP и HTTPS/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
