const fs = require("fs");
const path = require("path");
const net = require("net");
const crypto = require("crypto");
const { sanitizePresetIds } = require("./presets");
const { splitList } = require("./configs");

let runtimeState = {
  connected: false,
  connecting: false,
  connectedAt: null,
  activeServer: null,
  subUrl: "",
  subUpdatedAt: null,
  hideSubUrl: false,
  autoUpdateSub: true,
  autoTest: true,
  servers: [],
  userInfo: null,
  profiles: [],
  activeProfileId: null,
  selectedServerId: null,
  bypassRu: true,
  bypassPresets: [],
  bypassDomains: [],
  bypassIps: [],
  bypassApps: [],
  dnsPrimary: "1.1.1.1",
  dnsSecondary: "8.8.8.8",
  ipv6: false,
  systemProxy: true,
  tunMode: false,
  autoStart: false,
  socksPort: 10808,
  httpPort: 10809,
};

const PERSISTED_KEYS = [
  "profiles",
  "activeProfileId",
  "selectedServerId",
  "hideSubUrl",
  "autoUpdateSub",
  "autoTest",
  "bypassRu",
  "bypassPresets",
  "bypassDomains",
  "bypassIps",
  "bypassApps",
  "dnsPrimary",
  "dnsSecondary",
  "ipv6",
  "systemProxy",
  "tunMode",
  "autoStart",
];

function parseEvilcoreDeepLink(argv) {
  for (const arg of argv || []) {
    if (typeof arg !== "string" || !arg.startsWith("evilcore://")) continue;
    try {
      const u = new URL(arg);
      if (u.hostname === "add" || u.pathname.startsWith("/add")) {
        const rawTarget =
          u.searchParams.get("url") ||
          decodeURIComponent(u.pathname.replace(/^\/?(add\/)?/, ""));
        if (rawTarget && (rawTarget.startsWith("http://") || rawTarget.startsWith("https://"))) {
          return rawTarget.trim();
        }
      }
    } catch {
      const m = arg.match(/^evilcore:\/\/add\/(.+)$/i);
      if (m) {
        try {
          const decoded = decodeURIComponent(m[1]).trim();
          if (decoded.startsWith("http://") || decoded.startsWith("https://")) return decoded;
        } catch {
          // ignore
        }
      }
    }
  }
  return null;
}

function isValidIpOrCidr(entry) {
  const value = String(entry || "").trim();
  if (!value) return false;
  const [address, prefix] = value.split("/");
  const family = net.isIP(address.trim());
  if (!family) return false;
  if (prefix !== undefined) {
    const bits = Number(prefix);
    const max = family === 6 ? 128 : 32;
    if (!Number.isInteger(bits) || bits < 0 || bits > max) return false;
  }
  return true;
}

function sanitizeDns(value, fallback) {
  const clean = String(value ?? "").trim();
  if (!clean) return fallback;
  return net.isIP(clean) ? clean : fallback;
}

function newProfileId() {
  return crypto.randomUUID();
}

function guessProfileName(url, index = runtimeState.profiles.length) {
  try {
    const host = new URL(url).hostname;
    if (host) return host.slice(0, 60);
  } catch {
    // ignore malformed URL
  }
  return `Профиль ${index + 1}`;
}

function sanitizeProfile(raw, index = 0) {
  const src = raw && typeof raw === "object" ? raw : {};
  const url = typeof src.url === "string" ? src.url.trim() : "";
  const servers = Array.isArray(src.servers)
    ? src.servers.filter((srv) => srv && typeof srv === "object")
    : [];
  const updated = Number(src.updatedAt);
  let name = typeof src.name === "string" ? src.name.trim().slice(0, 60) : "";
  if (!name) name = url ? guessProfileName(url, index) : `Профиль ${index + 1}`;
  return {
    id: typeof src.id === "string" && src.id ? src.id : newProfileId(),
    name,
    url,
    updatedAt: Number.isFinite(updated) && updated > 0 ? updated : null,
    servers,
    userInfo: src.userInfo && typeof src.userInfo === "object" ? src.userInfo : null,
  };
}

function sanitizeProfiles(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const profile = sanitizeProfile(raw, out.length);
    if (seen.has(profile.id)) profile.id = newProfileId();
    seen.add(profile.id);
    out.push(profile);
  }
  return out;
}

function activeProfile() {
  return runtimeState.profiles.find((p) => p.id === runtimeState.activeProfileId) || null;
}

function syncActiveProfile() {
  if (runtimeState.profiles.length && !activeProfile()) {
    runtimeState.activeProfileId = runtimeState.profiles[0].id;
  }
  if (!runtimeState.profiles.length) {
    runtimeState.activeProfileId = null;
  }
  const profile = activeProfile();
  runtimeState.subUrl = profile ? profile.url : "";
  runtimeState.servers = profile ? profile.servers : [];
  runtimeState.userInfo = profile ? profile.userInfo : null;
  runtimeState.subUpdatedAt = profile ? profile.updatedAt : null;
}

function profileSnapshot() {
  syncActiveProfile();
  return {
    profiles: runtimeState.profiles,
    activeProfileId: runtimeState.activeProfileId,
    selectedServerId: runtimeState.selectedServerId,
    activeServer: runtimeState.activeServer || null,
    subUrl: runtimeState.subUrl,
    subUpdatedAt: runtimeState.subUpdatedAt,
    servers: runtimeState.servers,
    userInfo: runtimeState.userInfo,
  };
}

function ensureProfile() {
  let profile = activeProfile();
  if (!profile) {
    profile = sanitizeProfile({}, runtimeState.profiles.length);
    runtimeState.profiles.push(profile);
    runtimeState.activeProfileId = profile.id;
  }
  return profile;
}

function settingsPath(userDataDir) {
  return path.join(userDataDir, "evilcore-state.json");
}

function readStateFile(userDataDir, safeStorage) {
  const raw = fs.readFileSync(settingsPath(userDataDir), "utf8");
  const parsed = JSON.parse(raw);
  if (parsed && parsed.v === 2) {
    if (parsed.enc === "safeStorage") {
      if (!safeStorage?.isEncryptionAvailable()) throw new Error("encryption-unavailable");
      return JSON.parse(safeStorage.decryptString(Buffer.from(parsed.data, "base64")));
    }
    return parsed.data && typeof parsed.data === "object" ? parsed.data : {};
  }
  return parsed && typeof parsed === "object" ? parsed : {};
}

function persistState(userDataDir, safeStorage) {
  try {
    const payload = {};
    for (const key of PERSISTED_KEYS) payload[key] = runtimeState[key];
    const text = JSON.stringify(payload);
    let raw;
    if (safeStorage?.isEncryptionAvailable()) {
      raw = JSON.stringify({
        v: 2,
        enc: "safeStorage",
        data: safeStorage.encryptString(text).toString("base64"),
      });
    } else {
      raw = JSON.stringify({ v: 2, enc: "none", data: payload }, null, 2);
    }
    fs.writeFileSync(settingsPath(userDataDir), raw, "utf8");
  } catch {
    // ignore
  }
}

function loadSavedState(userDataDir, safeStorage) {
  let parsed;
  try {
    parsed = readStateFile(userDataDir, safeStorage);
  } catch {
    return;
  }

  runtimeState.profiles = sanitizeProfiles(parsed.profiles);
  if (!runtimeState.profiles.length) {
    const legacyUrl = typeof parsed.subUrl === "string" ? parsed.subUrl : "";
    const legacyServers = Array.isArray(parsed.servers) ? parsed.servers : [];
    if (legacyUrl || legacyServers.length) {
      runtimeState.profiles.push(
        sanitizeProfile(
          {
            name: "Основной",
            url: legacyUrl,
            updatedAt: parsed.subUpdatedAt,
            servers: legacyServers,
            userInfo: parsed.userInfo,
          },
          0
        )
      );
    }
  }
  runtimeState.activeProfileId = runtimeState.profiles.some(
    (profile) => profile.id === parsed.activeProfileId
  )
    ? parsed.activeProfileId
    : runtimeState.profiles[0]?.id || null;
  runtimeState.selectedServerId =
    typeof parsed.selectedServerId === "string" && parsed.selectedServerId
      ? parsed.selectedServerId
      : null;
  syncActiveProfile();
  runtimeState.hideSubUrl = Boolean(parsed.hideSubUrl);
  runtimeState.autoUpdateSub =
    parsed.autoUpdateSub !== undefined ? Boolean(parsed.autoUpdateSub) : true;
  runtimeState.autoTest = parsed.autoTest !== undefined ? Boolean(parsed.autoTest) : true;
  runtimeState.bypassRu = parsed.bypassRu !== undefined ? Boolean(parsed.bypassRu) : true;
  runtimeState.bypassPresets = sanitizePresetIds(parsed.bypassPresets);
  runtimeState.bypassDomains = splitList(parsed.bypassDomains);
  runtimeState.bypassIps = splitList(parsed.bypassIps).filter(isValidIpOrCidr);
  runtimeState.bypassApps = splitList(parsed.bypassApps);
  runtimeState.dnsPrimary = sanitizeDns(parsed.dnsPrimary, "1.1.1.1");
  runtimeState.dnsSecondary = sanitizeDns(parsed.dnsSecondary, "8.8.8.8");
  if (parsed.dnsSecondary === "") runtimeState.dnsSecondary = "";
  runtimeState.ipv6 = Boolean(parsed.ipv6);
  runtimeState.systemProxy = parsed.systemProxy !== undefined ? Boolean(parsed.systemProxy) : true;
  runtimeState.tunMode = Boolean(parsed.tunMode);
  runtimeState.autoStart = Boolean(parsed.autoStart);

  persistState(userDataDir, safeStorage);
}

module.exports = {
  runtimeState,
  parseEvilcoreDeepLink,
  cleanList: splitList,
  isValidIpOrCidr,
  sanitizeDns,
  guessProfileName,
  sanitizeProfile,
  sanitizeProfiles,
  activeProfile,
  syncActiveProfile,
  profileSnapshot,
  ensureProfile,
  loadSavedState,
  persistState,
};
