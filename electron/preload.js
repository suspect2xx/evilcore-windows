const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("evilcore", {
  winMinimize: () => ipcRenderer.invoke("win:minimize"),
  winHide: () => ipcRenderer.invoke("win:hide"),
  winClose: () => ipcRenderer.invoke("win:close"),

  getState: () => ipcRenderer.invoke("app:get-state"),
  getAppInfo: () => ipcRenderer.invoke("app:info"),
  saveSubUrl: (url) => ipcRenderer.invoke("sub:save", url),
  fetchSub: (url) => ipcRenderer.invoke("sub:fetch", url),
  refreshSub: () => ipcRenderer.invoke("sub:refresh"),
  setHideSubUrl: (hidden) => ipcRenderer.invoke("sub:set-hide", hidden),
  setAutoUpdateSub: (enabled) => ipcRenderer.invoke("sub:set-autoupdate", enabled),
  pingServers: (servers) => ipcRenderer.invoke("vpn:ping-all", servers),
  testServer: (server) => ipcRenderer.invoke("vpn:test", server),
  testTunnel: (server) => ipcRenderer.invoke("vpn:test-tunnel", server),
  setSelectedServer: (id) => ipcRenderer.invoke("app:set-selected-server", id),
  connect: (payload) => ipcRenderer.invoke("vpn:connect", payload),
  disconnect: () => ipcRenderer.invoke("vpn:disconnect"),
  setRoutingMode: (bypassRu) => ipcRenderer.invoke("vpn:set-routing", bypassRu),
  setSystemProxyEnabled: (enabled) => ipcRenderer.invoke("vpn:set-sysproxy", enabled),
  setTunMode: (enabled) => ipcRenderer.invoke("vpn:set-tun", enabled),
  setAutoTest: (enabled) => ipcRenderer.invoke("vpn:set-autotest", enabled),
  saveBypass: (payload) => ipcRenderer.invoke("vpn:save-bypass", payload),
  getBypassPresets: () => ipcRenderer.invoke("bypass:presets"),
  profileAdd: (payload) => ipcRenderer.invoke("profile:add", payload),
  profileSelect: (id) => ipcRenderer.invoke("profile:select", id),
  profileRename: (payload) => ipcRenderer.invoke("profile:rename", payload),
  profileRemove: (id) => ipcRenderer.invoke("profile:remove", id),
  saveNetwork: (payload) => ipcRenderer.invoke("vpn:save-network", payload),
  relaunchAdmin: () => ipcRenderer.invoke("app:relaunch-admin"),
  setAutoStart: (enabled) => ipcRenderer.invoke("app:set-autostart", enabled),
  openExternal: (url) => ipcRenderer.invoke("app:open-external", url),

  onStatus: (cb) => {
    const handler = (_, data) => cb(data);
    ipcRenderer.on("vpn:status", handler);
    return () => ipcRenderer.removeListener("vpn:status", handler);
  },
  onLog: (cb) => {
    const handler = (_, line) => cb(line);
    ipcRenderer.on("vpn:log", handler);
    return () => ipcRenderer.removeListener("vpn:log", handler);
  },
  onTraffic: (cb) => {
    const handler = (_, data) => cb(data);
    ipcRenderer.on("vpn:traffic", handler);
    return () => ipcRenderer.removeListener("vpn:traffic", handler);
  },
  onDeepLink: (cb) => {
    const handler = (_, url) => cb(url);
    ipcRenderer.on("app:deeplink", handler);
    return () => ipcRenderer.removeListener("app:deeplink", handler);
  },
});
