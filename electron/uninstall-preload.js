const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("evilcoreUninstall", {
  info: () => ipcRenderer.invoke("uninstall:info"),
  run: (payload) => ipcRenderer.invoke("uninstall:run", payload),
  close: () => ipcRenderer.invoke("uninstall:close"),
});
