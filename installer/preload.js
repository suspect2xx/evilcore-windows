const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("evilcoreSetup", {
  getInfo: () => ipcRenderer.invoke("setup:info"),
  browse: () => ipcRenderer.invoke("setup:browse"),
  install: (payload) => ipcRenderer.invoke("setup:install", payload),
  launch: () => ipcRenderer.invoke("setup:launch"),
  minimize: () => ipcRenderer.invoke("win:minimize"),
  close: () => ipcRenderer.invoke("win:close"),
  onProgress: (cb) => {
    const handler = (_, data) => cb(data);
    ipcRenderer.on("setup:progress", handler);
    return () => ipcRenderer.removeListener("setup:progress", handler);
  },
});
