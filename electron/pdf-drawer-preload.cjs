const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("pdfDrawer", {
  list: () => ipcRenderer.invoke("paperdesk:pdf-drawer-list"),
  jump: (page) => ipcRenderer.invoke("paperdesk:pdf-drawer-jump", page),
  remove: (annId) => ipcRenderer.invoke("paperdesk:pdf-drawer-delete", annId),
  copy: (text) => ipcRenderer.invoke("paperdesk:pdf-drawer-copy", text),
  refresh: () => ipcRenderer.invoke("paperdesk:pdf-drawer-refresh"),
  close: () => ipcRenderer.send("paperdesk:pdf-drawer-close"),
  onUpdate: (cb) => {
    const fn = (_, payload) => cb(payload);
    ipcRenderer.on("paperdesk:pdf-drawer-update", fn);
    return () => ipcRenderer.removeListener("paperdesk:pdf-drawer-update", fn);
  },
});
