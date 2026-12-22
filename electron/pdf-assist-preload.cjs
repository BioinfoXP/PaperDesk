const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("pdfPopup", {
  init: () => ipcRenderer.invoke("paperdesk:pdf-assist-init"),
  translate: (payload) => ipcRenderer.invoke("paperdesk:pdf-assist-translate", payload),
  cancelTranslate: () => ipcRenderer.invoke("paperdesk:pdf-assist-cancel"),
  highlight: (payload) => ipcRenderer.invoke("paperdesk:pdf-assist-highlight", payload),
  saveNote: (payload) => ipcRenderer.invoke("paperdesk:pdf-assist-save-note", payload),
  copyText: (text) => ipcRenderer.invoke("paperdesk:pdf-assist-copy", text),
  resize: (size) => ipcRenderer.send("paperdesk:pdf-assist-resize", size),
  close: () => ipcRenderer.send("paperdesk:pdf-assist-close"),
  onEvent: (cb) => {
    const listener = (_, event) => cb(event);
    ipcRenderer.on("paperdesk:pdf-assist-event", listener);
    return () => ipcRenderer.removeListener("paperdesk:pdf-assist-event", listener);
  },
});
