const fs = require("fs");
const path = require("path");
const net = require("net");
const crypto = require("crypto");
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  ipcMain,
  nativeImage,
  safeStorage,
  shell,
} = require("electron");
const {
  CoreRunner,
  buildSingBoxConfig,
  buildXrayConfig,
  fetchSubscription,
  isWindowsAdmin,
  relaunchAsAdmin,
  resolveSingBoxBinary,
  resolveXrayBinary,
  runDiagnostics,
  setWindowsProxy,
  pingAllServers,
  getFreePort,
  waitForPort,
  testTunnel,
} = require("./vpn");
const {
  runtimeState,
  parseEvilcoreDeepLink,
  cleanList,
  isValidIpOrCidr,
  guessProfileName,
  sanitizeProfile,
  activeProfile,
  syncActiveProfile,
  profileSnapshot,
  ensureProfile,
  loadSavedState,
  persistState: persistStateToDisk,
} = require("./state");
const { createTrafficController } = require("./traffic");
const { createUninstallWindow, registerUninstallIpc } = require("./uninstall");
const { presetCatalog, presetDomains, sanitizePresetIds } = require("./presets");

let mainWindow = null;
let tray = null;
let isQuitting = false;
let quitCleanupDone = false;
let pendingDeepLink = null;
let connectInProgress = false;
const runner = new CoreRunner();

const UNINSTALL_MODE = process.argv.includes("--uninstall");

const persistState = () => persistStateToDisk(app.getPath("userData"), safeStorage);

const gotLock = app.requestSingleInstanceLock();
const externalInstanceRunning = UNINSTALL_MODE && !gotLock;
if (!gotLock && !UNINSTALL_MODE) {
  app.quit();
} else if (!UNINSTALL_MODE) {
  app.on("second-instance", (_, argv) => {
    const link = parseEvilcoreDeepLink(argv);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      if (link) {
        mainWindow.webContents.send("app:deeplink", link);
      }
    } else if (link) {
      pendingDeepLink = link;
    }
  });
}

function broadcastStatus() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("vpn:status", {
      connected: runtimeState.connected,
      connecting: runtimeState.connecting,
      connectedAt: runtimeState.connectedAt,
      activeServer: runtimeState.activeServer,
      bypassRu: runtimeState.bypassRu,
      systemProxy: runtimeState.systemProxy,
      tunMode: runtimeState.tunMode,
    });
  }
  updateTrayMenu();
}

function pushLog(line) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("vpn:log", line);
  }
}

const traffic = createTrafficController({
  sendTraffic: (payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("vpn:traffic", payload);
    }
  },
  pushLog,
});

async function waitForCoreReady(port) {
  const ok = await waitForPort(port, 6000);
  return ok && runner.running;
}

async function disconnectVpn() {
  traffic.stopTraffic();
  runner.stop();
  try {
    await setWindowsProxy(false);
  } catch {
    // ignore
  }
  runtimeState.connected = false;
  runtimeState.connecting = false;
  runtimeState.connectedAt = null;
  runtimeState.activeServer = null;
  pushLog("[EvilCore] Соединение отключено.");
  broadcastStatus();
}

function createTray() {
  const iconPath = path.join(__dirname, "..", "assets", "icon.png");
  const img = fs.existsSync(iconPath)
    ? nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 })
    : nativeImage.createEmpty();
  tray = new Tray(img);
  tray.setToolTip("EvilCore VPN");
  tray.on("double-click", () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
  updateTrayMenu();
}

function updateTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    {
      label: runtimeState.connected ? "● Подключено" : "○ Отключено",
      enabled: false,
    },
    { type: "separator" },
    {
      label: "Открыть EvilCore",
      click: () => {
        if (mainWindow) {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    {
      label: "Отключить VPN",
      enabled: runtimeState.connected,
      click: () => disconnectVpn(),
    },
    { type: "separator" },
    {
      label: "Выход",
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function createWindow() {
  const iconPath = path.join(__dirname, "..", "assets", "icon.png");
  mainWindow = new BrowserWindow({
    width: 900,
    height: 620,
    minWidth: 800,
    minHeight: 540,
    frame: false,
    backgroundColor: "#09090b",
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
  mainWindow.webContents.on("did-finish-load", () => {
    const initialLink = pendingDeepLink || parseEvilcoreDeepLink(process.argv);
    pendingDeepLink = null;
    if (initialLink) {
      mainWindow.webContents.send("app:deeplink", initialLink);
    }
  });
  mainWindow.on("close", (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

function resolveTrustedServer(input) {
  if (!input || typeof input !== "object") return null;
  if (typeof input.id === "string" && input.id) {
    const known = runtimeState.servers.find((s) => s.id === input.id);
    if (known) return known;
  }
  return input.outbound && typeof input.outbound === "object" ? input : null;
}

app.whenReady().then(() => {
  if (UNINSTALL_MODE) {
    registerUninstallIpc({ runner, externalInstanceRunning });
    mainWindow = createUninstallWindow();
    mainWindow.on("closed", () => {
      mainWindow = null;
    });
    return;
  }

  if (app.isPackaged) {
    app.setAsDefaultProtocolClient("evilcore");
  } else {
    app.setAsDefaultProtocolClient("evilcore", process.execPath, [path.resolve(app.getAppPath())]);
  }

  loadSavedState(app.getPath("userData"), safeStorage);
  createWindow();
  createTray();

  ipcMain.handle("win:minimize", () => mainWindow?.minimize());
  ipcMain.handle("win:hide", () => mainWindow?.hide());
  ipcMain.handle("win:close", () => {
    isQuitting = true;
    app.quit();
  });

  ipcMain.handle("app:get-state", async () => ({
    ...runtimeState,
    hasBinary: Boolean(resolveXrayBinary(app.isPackaged)),
    hasTunBinary: Boolean(resolveSingBoxBinary(app.isPackaged)),
    isAdmin: await isWindowsAdmin(),
  }));

  ipcMain.handle("app:info", () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: `${process.platform} ${process.arch}`,
  }));

  ipcMain.handle("bypass:presets", () => {
    let icons = {};
    try {
      const manifestPath = path.join(__dirname, "..", "assets", "presets", "icons.json");
      const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      for (const [id, file] of Object.entries(raw)) {
        if (typeof file === "string" && /^[a-z0-9._-]+$/i.test(file)) icons[id] = file;
      }
    } catch {
      // icons are optional: the UI falls back to letter badges
    }
    return presetCatalog().map((preset) => ({
      ...preset,
      icon: icons[preset.id] ? `presets/${icons[preset.id]}` : null,
    }));
  });

  ipcMain.handle("app:open-external", (_, rawUrl) => {
    let parsed;
    try {
      parsed = new URL(String(rawUrl || ""));
    } catch {
      throw new Error("Некорректный URL");
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("Разрешены только HTTP и HTTPS ссылки");
    }
    return shell.openExternal(parsed.toString());
  });

  ipcMain.handle("app:relaunch-admin", async () => {
    await disconnectVpn();
    const args = app.isPackaged ? [] : [path.resolve(app.getAppPath())];
    await relaunchAsAdmin(process.execPath, args);
    isQuitting = true;
    quitCleanupDone = true;
    app.quit();
    return true;
  });

  async function loadSubscription(url, profileId) {
    const clean = String(url || "").trim();
    if (!clean) throw new Error("Ссылка подписки не задана");
    const res = await fetchSubscription(clean);
    let profile =
      (profileId && runtimeState.profiles.find((p) => p.id === profileId)) ||
      activeProfile();
    if (!profile) {
      profile = sanitizeProfile({}, runtimeState.profiles.length);
      runtimeState.profiles.push(profile);
    }
    if (!profile.name || /^Профиль \d+$/.test(profile.name)) {
      const title = String(res.profileTitle || "").trim();
      profile.name = (title || guessProfileName(clean)).slice(0, 60);
    }
    profile.url = clean;
    profile.servers = res.servers;
    profile.userInfo = res.userInfo;
    profile.updatedAt = Date.now();
    runtimeState.activeProfileId = profile.id;
    syncActiveProfile();
    persistState();
    pushLog(`[EvilCore] Подписка «${profile.name}» обновлена: ${res.servers.length} серв.`);
    return {
      ...res,
      ...profileSnapshot(),
      encrypted: safeStorage.isEncryptionAvailable(),
    };
  }

  ipcMain.handle("sub:save", (_, url) => {
    const clean = String(url || "").trim();
    const profile = ensureProfile();
    if (profile.url !== clean) {
      profile.url = clean;
      profile.servers = [];
      profile.userInfo = null;
      profile.updatedAt = null;
      runtimeState.selectedServerId = null;
    }
    if (!profile.name || /^Профиль \d+$/.test(profile.name)) {
      profile.name = guessProfileName(clean);
    }
    syncActiveProfile();
    persistState();
    return {
      ...profileSnapshot(),
      encrypted: safeStorage.isEncryptionAvailable(),
    };
  });

  ipcMain.handle("profile:add", (_, payload = {}) => {
    const profile = sanitizeProfile(
      { name: payload.name, url: payload.url },
      runtimeState.profiles.length
    );
    runtimeState.profiles.push(profile);
    runtimeState.activeProfileId = profile.id;
    runtimeState.selectedServerId = null;
    syncActiveProfile();
    persistState();
    return profileSnapshot();
  });

  ipcMain.handle("profile:select", (_, id) => {
    const profile = runtimeState.profiles.find((p) => p.id === id);
    if (!profile) throw new Error("Профиль не найден");
    runtimeState.activeProfileId = profile.id;
    runtimeState.selectedServerId = null;
    syncActiveProfile();
    persistState();
    return profileSnapshot();
  });

  ipcMain.handle("profile:rename", (_, payload = {}) => {
    const profile = runtimeState.profiles.find((p) => p.id === payload.id);
    if (!profile) throw new Error("Профиль не найден");
    const name = String(payload.name || "").trim().slice(0, 60);
    profile.name = name || guessProfileName(profile.url);
    persistState();
    return profileSnapshot();
  });

  ipcMain.handle("profile:remove", (_, id) => {
    const index = runtimeState.profiles.findIndex((p) => p.id === id);
    if (index < 0) throw new Error("Профиль не найден");
    runtimeState.profiles.splice(index, 1);
    if (!runtimeState.profiles.length) {
      runtimeState.profiles.push(sanitizeProfile({}, 0));
    }
    if (runtimeState.activeProfileId === id) {
      const next = runtimeState.profiles[Math.min(index, runtimeState.profiles.length - 1)];
      runtimeState.activeProfileId = next?.id || null;
      runtimeState.selectedServerId = null;
    }
    syncActiveProfile();
    persistState();
    return profileSnapshot();
  });

  ipcMain.handle("app:set-selected-server", (_, id) => {
    runtimeState.selectedServerId = typeof id === "string" && id ? id : null;
    persistState();
    return runtimeState.selectedServerId;
  });

  ipcMain.handle("vpn:test-tunnel", async (_, server) => {
    const target = resolveTrustedServer(server) || runtimeState.activeServer || null;
    if (!target?.outbound) {
      return { ok: false, message: "Узел не выбран.", stages: [] };
    }
    const result = await testTunnel(target.outbound, {
      xrayPath: resolveXrayBinary(app.isPackaged),
    });
    pushLog(
      `[EvilCore] Тест туннеля «${target.name || target.host}»: ${
        result.ok ? "OK" : "ошибка"
      } — ${result.message}`
    );
    return result;
  });

  ipcMain.handle("sub:fetch", (_, url) => loadSubscription(url));
  ipcMain.handle("sub:refresh", () => loadSubscription(runtimeState.subUrl));

  ipcMain.handle("sub:set-hide", (_, hidden) => {
    runtimeState.hideSubUrl = Boolean(hidden);
    persistState();
    return runtimeState.hideSubUrl;
  });

  ipcMain.handle("sub:set-autoupdate", (_, enabled) => {
    runtimeState.autoUpdateSub = Boolean(enabled);
    persistState();
    return runtimeState.autoUpdateSub;
  });

  ipcMain.handle("vpn:test", async (_, server) => {
    const target = resolveTrustedServer(server);
    if (!target?.outbound) {
      return { ok: false, message: "Узел не выбран.", stages: [] };
    }
    return runDiagnostics(target, { ipv6: runtimeState.ipv6 });
  });

  ipcMain.handle("vpn:set-autotest", (_, enabled) => {
    runtimeState.autoTest = Boolean(enabled);
    persistState();
    return runtimeState.autoTest;
  });

  ipcMain.handle("vpn:save-bypass", (_, payload = {}) => {
    runtimeState.bypassPresets = sanitizePresetIds(payload.presets);
    runtimeState.bypassDomains = cleanList(payload.domains);
    const ipEntries = cleanList(payload.ips);
    runtimeState.bypassIps = ipEntries.filter(isValidIpOrCidr);
    runtimeState.bypassApps = cleanList(payload.apps);
    persistState();
    return {
      bypassPresets: runtimeState.bypassPresets,
      bypassDomains: runtimeState.bypassDomains,
      bypassIps: runtimeState.bypassIps,
      bypassApps: runtimeState.bypassApps,
      ignoredIps: ipEntries.length - runtimeState.bypassIps.length,
    };
  });

  ipcMain.handle("vpn:save-network", (_, payload = {}) => {
    const primary = String(payload.dnsPrimary || "").trim();
    const secondary = String(payload.dnsSecondary || "").trim();
    if (!net.isIP(primary)) {
      return { ok: false, message: "Основной DNS должен быть корректным IP-адресом." };
    }
    if (secondary && !net.isIP(secondary)) {
      return { ok: false, message: "Резервный DNS должен быть корректным IP-адресом или пустым." };
    }
    runtimeState.dnsPrimary = primary;
    runtimeState.dnsSecondary = secondary;
    runtimeState.ipv6 = Boolean(payload.ipv6);
    persistState();
    return {
      ok: true,
      dnsPrimary: runtimeState.dnsPrimary,
      dnsSecondary: runtimeState.dnsSecondary,
      ipv6: runtimeState.ipv6,
    };
  });

  ipcMain.handle("vpn:ping-all", (_, servers) => {
    const list = Array.isArray(servers) ? servers : runtimeState.servers;
    return pingAllServers(list, 10);
  });

  ipcMain.handle("vpn:set-routing", (_, bypassRu) => {
    runtimeState.bypassRu = Boolean(bypassRu);
    persistState();
    return runtimeState.bypassRu;
  });

  ipcMain.handle("vpn:set-sysproxy", async (_, enabled) => {
    runtimeState.systemProxy = Boolean(enabled);
    persistState();
    if (runtimeState.connected && !runtimeState.tunMode) {
      await setWindowsProxy(runtimeState.systemProxy, "127.0.0.1", runtimeState.httpPort);
    }
    return runtimeState.systemProxy;
  });

  ipcMain.handle("vpn:set-tun", (_, enabled) => {
    runtimeState.tunMode = Boolean(enabled);
    persistState();
    return runtimeState.tunMode;
  });

  ipcMain.handle("app:set-autostart", (_, enabled) => {
    runtimeState.autoStart = Boolean(enabled);
    persistState();
    app.setLoginItemSettings({ openAtLogin: runtimeState.autoStart });
    return runtimeState.autoStart;
  });

  ipcMain.handle("vpn:connect", async (_, rawServer) => {
    if (connectInProgress) {
      throw new Error("Подключение уже выполняется, подождите.");
    }
    const server = resolveTrustedServer(rawServer);
    if (!server?.outbound) {
      throw new Error("Не выбран сервер для подключения");
    }

    const bypassDomains = [
      ...presetDomains(runtimeState.bypassPresets),
      ...runtimeState.bypassDomains,
    ];

    connectInProgress = true;
    runtimeState.connecting = true;
    broadcastStatus();

    try {
      if (runtimeState.tunMode) {
        const sbPath = resolveSingBoxBinary(app.isPackaged);
        if (!sbPath) {
          throw new Error("Не найден bin/sing-box.exe для TUN-режима.");
        }
        const adminOk = await isWindowsAdmin();
        if (!adminOk) {
          throw new Error(
            "Для TUN-режима нужны права администратора. Нажмите «Перезапустить от администратора»."
          );
        }

        const clashPort = await getFreePort();
        const clashSecret = crypto.randomBytes(16).toString("hex");
        const cfg = buildSingBoxConfig(server.outbound, {
          bypassRu: runtimeState.bypassRu,
          mixedPort: runtimeState.socksPort,
          bypassDomains,
          bypassIps: runtimeState.bypassIps,
          bypassApps: runtimeState.bypassApps,
          dnsPrimary: runtimeState.dnsPrimary,
          dnsSecondary: runtimeState.dnsSecondary,
          ipv6: runtimeState.ipv6,
          clashPort,
          clashSecret,
        });

        const cfgPath = path.join(app.getPath("userData"), "singbox-runtime.json");
        fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), "utf8");
        await setWindowsProxy(false).catch(() => {});

        pushLog(`[EvilCore] Запуск TUN-ядра (sing-box) для ${server.name}...`);
        runner.start(
          sbPath,
          ["run", "-c", cfgPath],
          path.dirname(sbPath),
          (line) => pushLog(`[sing-box] ${line}`),
          (code) => {
            if (runtimeState.connected || runtimeState.connecting) {
              pushLog(`[EvilCore] Ядро sing-box завершилось (код ${code}).`);
              disconnectVpn();
            }
          }
        );

        const ready = await waitForCoreReady(runtimeState.socksPort);
        if (!ready) {
          runner.stop();
          throw new Error("sing-box не открыл локальный порт. Проверьте журнал.");
        }
        traffic.startSingBoxTraffic(clashPort, clashSecret);
      } else {
        const binPath = resolveXrayBinary(app.isPackaged);
        if (!binPath) {
          throw new Error("Не найден bin/xray.exe.");
        }
        const apiPort = await getFreePort();
        const cfg = buildXrayConfig(server.outbound, {
          bypassRu: runtimeState.bypassRu,
          socksPort: runtimeState.socksPort,
          httpPort: runtimeState.httpPort,
          bypassDomains,
          bypassIps: runtimeState.bypassIps,
          dnsPrimary: runtimeState.dnsPrimary,
          dnsSecondary: runtimeState.dnsSecondary,
          ipv6: runtimeState.ipv6,
          apiPort,
        });
        const cfgPath = path.join(app.getPath("userData"), "xray-runtime.json");
        fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), "utf8");

        pushLog(`[EvilCore] Запуск Xray для ${server.name}...`);
        runner.start(
          binPath,
          ["run", "-c", cfgPath],
          path.dirname(binPath),
          (line) => pushLog(`[xray] ${line}`),
          (code) => {
            if (runtimeState.connected || runtimeState.connecting) {
              pushLog(`[EvilCore] Ядро Xray завершилось (код ${code}).`);
              disconnectVpn();
            }
          }
        );

        const ready = await waitForCoreReady(runtimeState.httpPort);
        if (!ready) {
          runner.stop();
          throw new Error("Xray не открыл локальный порт. Проверьте журнал.");
        }

        if (runtimeState.systemProxy) {
          try {
            await setWindowsProxy(true, "127.0.0.1", runtimeState.httpPort);
          } catch (err) {
            runner.stop();
            throw err;
          }
          pushLog(`[EvilCore] Системный прокси включён (127.0.0.1:${runtimeState.httpPort}).`);
        }
        traffic.startXrayTraffic(binPath, apiPort);
      }

      runtimeState.connected = true;
      runtimeState.connectedAt = Date.now();
      runtimeState.activeServer = server;
      runtimeState.selectedServerId = server.id;
      persistState();
      broadcastStatus();
      return true;
    } catch (err) {
      if (!runner.running) {
        traffic.stopTraffic();
        runtimeState.connected = false;
        runtimeState.connectedAt = null;
        runtimeState.activeServer = null;
      }
      throw err;
    } finally {
      connectInProgress = false;
      runtimeState.connecting = false;
      broadcastStatus();
    }
  });

  ipcMain.handle("vpn:disconnect", async () => {
    await disconnectVpn();
    return true;
  });
});

app.on("before-quit", (event) => {
  isQuitting = true;
  if (quitCleanupDone || UNINSTALL_MODE) return;
  event.preventDefault();
  disconnectVpn()
    .catch(() => {})
    .finally(() => {
      quitCleanupDone = true;
      app.quit();
    });
});
