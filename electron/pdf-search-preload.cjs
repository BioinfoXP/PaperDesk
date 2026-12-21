const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("pdfSearch", { send: (value) => ipcRenderer.send("paperdesk:pdf-find", value), onResult: (fn) => ipcRenderer.on("paperdesk:pdf-found", (_, r) => fn(r)), onFocus: (fn) => ipcRenderer.on("paperdesk:pdf-find-focus", fn) });
