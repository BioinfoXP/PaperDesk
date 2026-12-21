const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("pdfDock", {
  restore: () => ipcRenderer.send("paperdesk:pdf-dock-restore"),
  close: () => ipcRenderer.send("paperdesk:pdf-dock-close"),
  onInit: (cb) => {
    const fn = (_, data) => cb(data);
    ipcRenderer.on("paperdesk:pdf-dock-init", fn);
    return () => ipcRenderer.removeListener("paperdesk:pdf-dock-init", fn);
  },
});
