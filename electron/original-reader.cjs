const fs = require("node:fs"),
  path = require("node:path"),
  { pathToFileURL } = require("node:url"),
  { randomUUID, createHash } = require("node:crypto");
const { verifiedOriginal } = require("./document-files.cjs");
let electronScreen = null;
try { electronScreen = require("electron").screen; } catch {}

const VALID_COLORS = new Set(["yellow", "green", "blue", "red"]);
const normMatch = (s) =>
  String(s || "")
    .replace(/([A-Za-z])-\s*\r?\n\s*([A-Za-z])/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

class OriginalReader {
  constructor({
    root,
    store,
    ai = null,
    worker = null,
    clipboard = null,
    BrowserWindow,
    Menu,
    ipcMain,
    globalShortcut = null,
    owner,
    onDocChanged = () => {},
  }) {
    Object.assign(this, {
      root,
      store,
      ai,
      worker,
      clipboard,
      BrowserWindow,
      Menu,
      globalShortcut,
      owner,
      onDocChanged,
    });
    this.hotkeyOwnerId = null;
    this.windows = /* @__PURE__ */ new Map();
    this.finders = /* @__PURE__ */ new Map();
    this.popups = /* @__PURE__ */ new Map();
    this.popupExpanded = /* @__PURE__ */ new Map();
    this.drawers = /* @__PURE__ */ new Map();
    this.docks = /* @__PURE__ */ new Map();
    this.dockStates = /* @__PURE__ */ new Map();
    this.bakeTimers = /* @__PURE__ */ new Map();
    this.toasts = /* @__PURE__ */ new Map();
    this.currentPages = /* @__PURE__ */ new Map();
    this.translateJobs = /* @__PURE__ */ new Map();
    this.verifiedCache = /* @__PURE__ */ new Map();

    const resolveDock = (event) => {
      const entry = [...this.docks.entries()].find(
        ([, w]) =>
          !w.isDestroyed() &&
          w.webContents === event.sender &&
          event.senderFrame === w.webContents.mainFrame,
      );
      return entry ? { id: entry[0], dock: entry[1] } : null;
    };

    ipcMain.on("paperdesk:pdf-dock-restore", (event) => {
      const hit = resolveDock(event);
      if (!hit) return;
      this.restoreFromDock(hit.id);
    });

    ipcMain.on("paperdesk:pdf-dock-close", (event) => {
      const hit = resolveDock(event);
      if (!hit) return;
      this.closeDocument(hit.id);
    });

    ipcMain.on("paperdesk:pdf-find", (event, value) => {
      const entry = [...this.finders.entries()].find(
        ([, w]) =>
          !w.isDestroyed() &&
          w.webContents === event.sender &&
          event.senderFrame === w.webContents.mainFrame,
      );
      if (!entry || !value || typeof value !== "object") return;
      const [id, finder] = entry,
        reader = this.windows.get(id);
      if (!reader || reader.isDestroyed()) return;
      if (value.close) {
        reader.webContents.stopFindInPage("clearSelection");
        finder.destroy();
        reader.focus();
        return;
      }
      if (typeof value.query !== "string" || value.query.length > 200) return;
      if (!value.query) {
        reader.webContents.stopFindInPage("clearSelection");
        return;
      }
      reader.webContents.findInPage(value.query, {
        forward: value.forward !== false,
        findNext: !value.next,
      });
    });

    const resolvePopup = (event) => {
      const entry = [...this.popups.entries()].find(
        ([, w]) =>
          !w.isDestroyed() &&
          w.webContents === event.sender &&
          event.senderFrame === w.webContents.mainFrame,
      );
      if (!entry) throw Error("无效的弹窗来源");
      return { id: entry[0], popup: entry[1] };
    };

    ipcMain.on("paperdesk:pdf-assist-close", (event) => {
      const entry = [...this.popups.entries()].find(
        ([, w]) =>
          !w.isDestroyed() &&
          w.webContents === event.sender &&
          event.senderFrame === w.webContents.mainFrame,
      );
      if (!entry) return;
      const [id, popup] = entry;
      this.cancelTranslate(id);
      popup.destroy();
      const reader = this.windows.get(id);
      if (reader && !reader.isDestroyed()) reader.focus();
    });

    ipcMain.on("paperdesk:pdf-assist-resize", (event, size) => {
      const entry = [...this.popups.entries()].find(
        ([, w]) =>
          !w.isDestroyed() &&
          w.webContents === event.sender &&
          event.senderFrame === w.webContents.mainFrame,
      );
      if (!entry || !size || typeof size !== "object") return;
      const [id, popup] = entry;
      const reader = this.windows.get(id);
      const w = Math.max(260, Math.min(460, Math.round(Number(size.width) || 310)));
      const maxH = reader && !reader.isDestroyed() ? Math.max(140, Math.min(380, reader.getBounds().height - 64)) : 380;
      const h = Math.max(46, Math.min(maxH, Math.round(Number(size.height) || 48)));
      if (w >= 360 || h >= 120) this.popupExpanded.set(id, true);
      else this.popupExpanded.set(id, false);
      const pb = popup.getBounds();
      let x = pb.x,
        y = pb.y;
      if (reader && !reader.isDestroyed()) {
        const rb = reader.getBounds();
        if (x + w > rb.x + rb.width - 12) x = Math.max(rb.x + 12, rb.x + rb.width - w - 12);
        if (y + h > rb.y + rb.height - 12) y = Math.max(rb.y + 44, rb.y + rb.height - h - 12);
      }
      popup.setBounds({ x, y, width: w, height: h });
    });

    ipcMain.handle("paperdesk:pdf-assist-init", async (event) => {
      const { id } = resolvePopup(event);
      return {
        modelLabel: this.activeModelLabel(),
        theme: await this.currentTheme(),
      };
    });

    ipcMain.handle("paperdesk:pdf-assist-copy", (event, text) => {
      resolvePopup(event);
      if (typeof text !== "string" || text.length > 500000)
        throw Error("复制内容无效");
      this.clipboard?.writeText(text);
      return true;
    });

    ipcMain.handle("paperdesk:pdf-assist-cancel", (event) => {
      const { id } = resolvePopup(event);
      this.cancelTranslate(id);
      return true;
    });

    ipcMain.handle("paperdesk:pdf-assist-translate", async (event, payload) => {
      const { id, popup } = resolvePopup(event);
      return this.startTranslate(id, popup, payload);
    });

    ipcMain.handle("paperdesk:pdf-assist-highlight", async (event, payload) => {
      const { id } = resolvePopup(event);
      return this.addHighlightAndRefresh(id, payload);
    });

    ipcMain.handle("paperdesk:pdf-assist-save-note", async (event, payload) => {
      const { id } = resolvePopup(event);
      const ok = this.appendToNote(id, payload || {});
      this.showToast(id, "✓ 已存入文章笔记");
      return ok;
    });

    const resolveDrawer = (event) => {
      const entry = [...this.drawers.entries()].find(
        ([, w]) =>
          !w.isDestroyed() &&
          w.webContents === event.sender &&
          event.senderFrame === w.webContents.mainFrame,
      );
      if (!entry) throw Error("无效的标注抽屉来源");
      return { id: entry[0], drawer: entry[1] };
    };
    ipcMain.on("paperdesk:pdf-drawer-close", (event) => {
      const entry = [...this.drawers.entries()].find(
        ([, w]) =>
          !w.isDestroyed() &&
          w.webContents === event.sender &&
          event.senderFrame === w.webContents.mainFrame,
      );
      if (entry) entry[1].destroy();
    });
    ipcMain.handle("paperdesk:pdf-drawer-list", async (event) => {
      const { id } = resolveDrawer(event);
      return {
        annotations: this.annotations(id),
        theme: await this.currentTheme(),
      };
    });
    ipcMain.handle("paperdesk:pdf-drawer-jump", async (event, page) => {
      const { id } = resolveDrawer(event);
      const p = Math.max(1, Math.floor(Number(page) || 1));
      this.rememberPage(id, p);
      await this.jumpReaderPage(id, p);
      return true;
    });
    ipcMain.handle("paperdesk:pdf-drawer-delete", async (event, annId) => {
      const { id } = resolveDrawer(event);
      const list = this.deleteAnnotation(id, annId);
      this.scheduleBakeAnnotated(id);
      this.syncDrawer(id);
      this.showToast(id, "已删除荧光笔标注");
      return list;
    });
    ipcMain.handle("paperdesk:pdf-drawer-copy", (event, text) => {
      resolveDrawer(event);
      if (typeof text !== "string" || text.length > 500000)
        throw Error("复制内容无效");
      this.clipboard?.writeText(text);
      return true;
    });
    ipcMain.handle("paperdesk:pdf-drawer-refresh", async (event) => {
      const { id } = resolveDrawer(event);
      await this.reloadReaderPdf(id);
      return true;
    });
  }

  rememberPage(id, page) {
    const p = Math.max(1, Math.floor(Number(page) || 1));
    this.currentPages.set(id, p);
    try {
      this.store.setLastPdfPage?.(id, p);
    } catch {}
  }

  syncDrawer(id) {
    const drawer = this.drawers.get(id);
    if (drawer && !drawer.isDestroyed()) {
      drawer.webContents.send("paperdesk:pdf-drawer-update", {
        annotations: this.annotations(id),
      });
    }
  }

  async toggleDrawer(id) {
    const reader = this.windows.get(id);
    if (!reader || reader.isDestroyed()) return null;
    const existing = this.drawers.get(id);
    if (existing && !existing.isDestroyed()) {
      existing.destroy();
      return null;
    }
    const theme = await this.currentTheme();
    const rb = reader.getBounds();
    const width = 340;
    const height = Math.max(360, rb.height - 64);
    const drawer = new this.BrowserWindow({
      parent: reader,
      width,
      height,
      x: rb.x + rb.width - width - 8,
      y: rb.y + 52,
      frame: false,
      resizable: true,
      show: false,
      skipTaskbar: true,
      hasShadow: true,
      backgroundColor: theme === "dark" ? "#1c1c1e" : "#fafafc",
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: path.join(__dirname, "pdf-drawer-preload.cjs"),
      },
    });
    this.drawers.set(id, drawer);
    const syncPos = () => {
      if (!drawer.isDestroyed() && !reader.isDestroyed()) {
        if (reader.isMinimized() || !reader.isVisible()) return;
        const b = reader.getBounds();
        const db = drawer.getBounds();
        drawer.setBounds({
          x: b.x + b.width - db.width - 8,
          y: b.y + 52,
          width: db.width,
          height: Math.max(320, b.height - 64),
        });
      }
    };
    reader.on("move", syncPos);
    reader.on("resize", syncPos);
    drawer.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    drawer.webContents.on("will-navigate", (e) => e.preventDefault());
    drawer.on("closed", () => {
      this.drawers.delete(id);
      reader.removeListener("move", syncPos);
      reader.removeListener("resize", syncPos);
    });
    await drawer.loadFile(path.join(__dirname, "pdf-drawer.html"));
    drawer.show();
    return drawer;
  }

  broadcastTheme(theme) {
    const resolved = theme === "dark" ? "dark" : "light";
    for (const dock of this.docks.values()) {
      if (dock && !dock.isDestroyed()) {
        try { dock.webContents.send("paperdesk:pdf-dock-init", { theme: resolved }); } catch {}
      }
    }
    for (const drawer of this.drawers.values()) {
      if (drawer && !drawer.isDestroyed()) {
        try { drawer.webContents.send("paperdesk:pdf-drawer-update", { theme: resolved }); } catch {}
      }
    }
    for (const popup of this.popups.values()) {
      if (popup && !popup.isDestroyed()) {
        try { popup.webContents.send("paperdesk:pdf-assist-event", { type: "theme", theme: resolved }); } catch {}
      }
    }
  }

  async currentTheme() {
    try {
      const mainWin = this.owner?.();
      if (mainWin && !mainWin.isDestroyed()) {
        return await mainWin.webContents.executeJavaScript(
          'document.documentElement.dataset.theme || "light"',
        );
      }
    } catch {}
    return "light";
  }

  activeModelLabel() {
    if (!this.ai) return "未配置 AI 模型";
    const c = this.ai.config();
    if (c.provider === "deepseek") {
      return c.hasDeepseekKey
        ? `DeepSeek · ${c.model || "deepseek-flash"}`
        : "DeepSeek（未填 Key）";
    }
    if (c.provider === "chatgpt") {
      return c.model ? `ChatGPT · ${c.model}` : "ChatGPT";
    }
    return c.model ? c.model : "未配置模型";
  }

  readPages(id) {
    try {
      const p = path.join(this.root, "library", id, "extracted.json");
      return JSON.parse(fs.readFileSync(p, "utf8")).pages || [];
    } catch {
      return [];
    }
  }

  detectPage(id, quote) {
    const clean = normMatch(quote);
    if (clean.length < 12) return this.currentPages.get(id) || 1;
    const pages = this.readPages(id);
    const probes = [clean.slice(0, 80), clean.slice(0, 40), clean.slice(-60)].filter(
      (x) => x.length >= 12,
    );
    for (const probe of probes) {
      for (const page of pages) {
        if (normMatch(page.text).includes(probe)) return page.page;
      }
    }
    return this.currentPages.get(id) || 1;
  }

  annotations(id) {
    const doc = this.store.get(id);
    return Array.isArray(doc.annotations) ? doc.annotations : [];
  }

  saveAnnotation(id, payload = {}) {
    const doc = this.store.get(id);
    const quote = String(payload.quote || "").trim().slice(0, 8000);
    if (!quote) throw Error("标注原文不能为空");
    const color = VALID_COLORS.has(payload.color) ? payload.color : "yellow";
    const page =
      Number.isInteger(Number(payload.page)) && Number(payload.page) >= 1
        ? Math.min(doc.pageCount || 9999, Number(payload.page))
        : this.detectPage(id, quote);
    const list = Array.isArray(doc.annotations) ? [...doc.annotations] : [];
    const now = new Date().toISOString();
    const existingIdx = payload.id
      ? list.findIndex((a) => a.id === payload.id)
      : -1;
    const entry = {
      id: existingIdx >= 0 ? list[existingIdx].id : randomUUID(),
      quote,
      translation: String(payload.translation || "").trim().slice(0, 12000),
      comment: String(payload.comment || "").trim().slice(0, 8000),
      color,
      page,
      createdAt: existingIdx >= 0 ? list[existingIdx].createdAt || now : now,
      updatedAt: now,
    };
    if (existingIdx >= 0) list[existingIdx] = entry;
    else list.unshift(entry);
    doc.annotations = list;
    this.store.put(doc);
    this.rememberPage(id, page);
    this.syncDrawer(id);
    this.onDocChanged(id);
    return list;
  }

  deleteAnnotation(id, annotationId) {
    const doc = this.store.get(id);
    const list = (Array.isArray(doc.annotations) ? doc.annotations : []).filter(
      (a) => a.id !== annotationId,
    );
    doc.annotations = list;
    this.store.put(doc);
    this.syncDrawer(id);
    this.onDocChanged(id);
    return list;
  }

  appendToNote(id, { quote = "", translation = "", comment = "", page = null } = {}) {
    const doc = this.store.get(id);
    const parts = [];
    if (page) parts.push(`【PDF 原文第 ${page} 页】`);
    if (quote.trim()) parts.push(`> ${quote.trim()}`);
    if (translation.trim()) parts.push(`译文/解读：${translation.trim()}`);
    if (comment.trim()) parts.push(`批注：${comment.trim()}`);
    if (!parts.length) throw Error("没有可写入的内容");
    doc.note = [doc.note?.trim(), parts.join("\n")].filter(Boolean).join("\n\n");
    this.store.put(doc);
    this.onDocChanged(id);
    return true;
  }

  annotatedPath(id, sig = "") {
    const suffix = sig ? `-${String(sig).slice(0, 12)}` : "";
    return path.join(this.root, "library", id, `annotated${suffix}.pdf`);
  }

  annotatedSigPath(id) {
    return path.join(this.root, "library", id, "annotated.sig");
  }

  cleanupOldAnnotated(id, keepBase = "") {
    const dir = path.join(this.root, "library", id);
    try {
      for (const name of fs.readdirSync(dir)) {
        if (!/^annotated(?:-[a-f0-9]+)?(?:\.tmp)?\.pdf$/i.test(name)) continue;
        if (keepBase && name === keepBase) continue;
        try {
          fs.rmSync(path.join(dir, name), { force: true });
        } catch {}
      }
    } catch {}
  }

  async fastVerifiedOriginal(doc) {
    const file = path.join(this.root, "library", doc.id, "original.pdf");
    try {
      const st = fs.statSync(file);
      const cached = this.verifiedCache.get(doc.id);
      if (
        cached &&
        cached.hash === doc.hash &&
        cached.size === st.size &&
        cached.mtimeMs === st.mtimeMs
      ) {
        return file;
      }
      const verified = await verifiedOriginal(this.root, doc);
      const st2 = fs.statSync(verified);
      this.verifiedCache.set(doc.id, {
        hash: doc.hash,
        size: st2.size,
        mtimeMs: st2.mtimeMs,
      });
      return verified;
    } catch {
      this.verifiedCache.delete(doc.id);
      return verifiedOriginal(this.root, doc);
    }
  }

  async renderAnnotatedPdf(id) {
    const doc = this.store.get(id);
    const src = await this.fastVerifiedOriginal(doc);
    const list = this.annotations(id);
    const sigFile = this.annotatedSigPath(id);
    if (!list.length || !this.worker) {
      this.cleanupOldAnnotated(id, "");
      try { fs.rmSync(sigFile, { force: true }); } catch {}
      return { file: src, annotated: false };
    }
    const payload = list.map((a) => ({
      quote: a.quote,
      page: a.page || 1,
      color: a.color || "yellow",
      comment: a.comment || "",
    }));
    const st = fs.statSync(src);
    const sig = createHash("sha256")
      .update(JSON.stringify([st.size, st.mtimeMs, payload]))
      .digest("hex");
    // Versioned filename avoids Windows file-lock collisions when Chromium PDF viewer holds the previous file open!
    const out = this.annotatedPath(id, sig);
    try {
      if (fs.existsSync(out) && fs.statSync(out).size > 0) {
        return { file: out, annotated: true };
      }
    } catch {}
    await this.worker({
      op: "highlight",
      path: src,
      out,
      annotations: payload,
    });
    try { fs.writeFileSync(sigFile, sig, "utf8"); } catch {}
    this.cleanupOldAnnotated(id, path.basename(out));
    return { file: out, annotated: true };
  }

  scheduleBakeAnnotated(id) {
    const prev = this.bakeTimers.get(id);
    if (prev) clearTimeout(prev);
    const t = setTimeout(() => {
      this.bakeTimers.delete(id);
      this.renderAnnotatedPdf(id).catch(() => {});
    }, 350);
    this.bakeTimers.set(id, t);
  }

  async showToast(id, text) {
    const reader = this.windows.get(id);
    if (!reader || reader.isDestroyed() || !reader.isVisible() || reader.isMinimized()) return;
    const prev = this.toasts.get(id);
    if (prev) {
      clearTimeout(prev.timer);
      if (prev.win && !prev.win.isDestroyed()) prev.win.destroy();
      this.toasts.delete(id);
    }
    try {
      const rb = reader.getBounds();
      const width = Math.min(360, Math.max(200, text.length * 13 + 44));
      const height = 36;
      const x = rb.x + Math.round((rb.width - width) / 2);
      const y = rb.y + 62;
      const toast = new this.BrowserWindow({
        parent: reader,
        width,
        height,
        x,
        y,
        frame: false,
        transparent: true,
        resizable: false,
        movable: false,
        focusable: false,
        skipTaskbar: true,
        show: false,
        hasShadow: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      toast.setIgnoreMouseEvents(true);
      const safe = String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
      const html = `<!doctype html><html><body style="margin:0;padding:0;overflow:hidden;background:transparent;display:flex;align-items:center;justify-content:center;height:100vh;font:12.5px/1 -apple-system,BlinkMacSystemFont,'Microsoft YaHei UI',sans-serif"><div style="background:rgba(28,28,30,0.88);color:#fff;padding:8px 16px;border-radius:999px;box-shadow:0 4px 14px rgba(0,0,0,0.22);white-space:nowrap">${safe}</div></body></html>`;
      await toast.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
      if (toast.isDestroyed() || reader.isDestroyed() || !reader.isVisible()) return;
      toast.showInactive();
      const timer = setTimeout(() => {
        if (!toast.isDestroyed()) toast.destroy();
        if (this.toasts.get(id)?.win === toast) this.toasts.delete(id);
      }, 1700);
      this.toasts.set(id, { win: toast, timer });
    } catch {}
  }

  async jumpReaderPage(id, page) {
    const reader = this.windows.get(id);
    if (!reader || reader.isDestroyed()) return;
    const p = Math.max(1, Math.floor(Number(page) || 1));
    this.currentPages.set(id, p);
    const curUrl = reader.webContents.getURL();
    const base = curUrl.split("#")[0];
    if (base && /\.pdf(?:\?.*)?$/i.test(base)) {
      await reader.loadURL(`${base}#page=${p}`);
      return;
    }
    await this.reloadReaderPdf(id, p);
  }

  async reloadReaderPdf(id, page) {
    const reader = this.windows.get(id);
    if (!reader || reader.isDestroyed()) return;
    const { file, annotated } = await this.renderAnnotatedPdf(id);
    const p = page || this.currentPages.get(id) || 1;
    this.currentPages.set(id, p);
    const url = pathToFileURL(file).href;
    // Cache-bust query ensures Chromium PDF plugin immediately re-renders new highlights.
    const targetUrl = annotated ? `${url}?v=${Date.now()}#page=${p}` : `${url}#page=${p}`;
    await reader.loadURL(targetUrl);
  }

  async addHighlightAndRefresh(id, payload) {
    const list = this.saveAnnotation(id, payload);
    const page = list[0]?.page || payload?.page || this.currentPages.get(id) || 1;
    this.currentPages.set(id, page);
    this.syncDrawer(id);
    // Bake annotated.pdf quietly in background WITHOUT reloading/reopening the PDF viewer!
    this.scheduleBakeAnnotated(id);
    const colorName = { yellow: "黄色", green: "绿色", blue: "蓝色", red: "粉色" }[payload?.color] || "黄色";
    this.showToast(id, `✓ 已添加${colorName}荧光笔（第 ${page} 页 · 共 ${list.length} 条）`);
    return list;
  }

  async undoLastHighlight(id) {
    const list = this.annotations(id);
    if (!list.length) return;
    this.deleteAnnotation(id, list[0].id);
    this.syncDrawer(id);
    this.scheduleBakeAnnotated(id);
    this.showToast(id, "已撤销上一条荧光笔标注");
  }

  async clearAllHighlights(id) {
    const doc = this.store.get(id);
    if (!doc.annotations?.length) return;
    doc.annotations = [];
    this.store.put(doc);
    this.onDocChanged(id);
    this.syncDrawer(id);
    this.scheduleBakeAnnotated(id);
    this.showToast(id, "已清除本篇全部荧光笔标注");
  }

  cancelTranslate(id) {
    const job = this.translateJobs.get(id);
    if (job) {
      job.abort();
      this.translateJobs.delete(id);
    }
  }

  async startTranslate(id, popup, { text = "", mode = "literal", page = null } = {}) {
    if (!this.ai) throw Error("AI 服务尚未就绪");
    const quote = String(text || "").trim().slice(0, 12000);
    if (!quote) throw Error("请先选中需要翻译的文字");
    this.cancelTranslate(id);
    const controller = new AbortController();
    this.translateJobs.set(id, controller);
    const requestId = randomUUID();
    const doc = this.store.get(id);
    const targetPage = Number(page) || this.detectPage(id, quote);
    const prompt = `论文标题：${doc.title}\n选段位置：PDF 第 ${targetPage} 页\n请将下方科研论文选段准确、流畅地翻译为简体中文，保留关键英文专业术语、基因/蛋白名、统计符号与图号。只输出译文，不要寒暄或多余解释。\n\n<选中原文>\n${quote}\n</选中原文>`;
    const send = (ev) => {
      if (popup && !popup.isDestroyed())
        popup.webContents.send("paperdesk:pdf-assist-event", ev);
    };
    (async () => {
      try {
        const result = await this.ai.request(
          prompt,
          null,
          controller.signal,
          (delta) => send({ type: "translateDelta", requestId, delta }),
          {
            taskType: "light",
            reasoningEffort: "none",
            timeoutMs: 180000,
            onReasoning: () =>
              send({ type: "translateDelta", requestId, delta: "", reasoning: true }),
          },
        );
        if (!controller.signal.aborted) {
          send({
            type: "translateDone",
            requestId,
            text: result,
            model: this.ai.config().model || "",
          });
        }
      } catch (e) {
        send({
          type: "translateError",
          requestId,
          cancelled: controller.signal.aborted || e.name === "AbortError",
          error: e.message || "AI 翻译失败",
        });
      } finally {
        if (this.translateJobs.get(id) === controller)
          this.translateJobs.delete(id);
      }
    })();
    return { requestId };
  }

  async showPopup(id, { text = "", x = null, y = null, autoTranslate = false } = {}) {
    const reader = this.windows.get(id);
    if (!reader || reader.isDestroyed()) return null;
    const rb = reader.getBounds();
    const width = autoTranslate ? 420 : 310;
    const height = autoTranslate ? 210 : 48;
    const rawX = x !== null ? rb.x + x - Math.round(width / 2) : rb.x + Math.round((rb.width - width) / 2);
    const rawY = y !== null ? rb.y + y + 16 : rb.y + 88;
    const px = Math.max(rb.x + 12, Math.min(rawX, rb.x + rb.width - width - 12));
    const py = Math.max(rb.y + 44, Math.min(rawY, rb.y + rb.height - height - 16));
    const page = this.detectPage(id, text);
    const theme = await this.currentTheme();
    const payload = {
      type: "selection",
      text,
      page,
      autoTranslate,
      theme,
      modelLabel: this.activeModelLabel(),
    };

    let popup = this.popups.get(id);
    this.popupExpanded.set(id, !!autoTranslate);
    if (popup && !popup.isDestroyed()) {
      this.cancelTranslate(id);
      popup.setBounds({ x: px, y: py, width, height });
      popup.show();
      popup.focus();
      popup.webContents.send("paperdesk:pdf-assist-event", payload);
      return popup;
    }

    popup = new this.BrowserWindow({
      parent: reader,
      width,
      height,
      x: px,
      y: py,
      frame: false,
      resizable: false,
      show: false,
      skipTaskbar: true,
      hasShadow: true,
      backgroundColor: theme === "dark" ? "#17201d" : "#ffffff",
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: path.join(__dirname, "pdf-assist-preload.cjs"),
      },
    });
    this.popups.set(id, popup);
    popup.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    popup.webContents.on("will-navigate", (e) => e.preventDefault());
    // Dismiss compact action pill on blur, but keep expanded translation results open until user closes or presses Esc.
    popup.on("blur", () => {
      if (!this.translateJobs.has(id) && !this.popupExpanded.get(id) && !popup.isDestroyed()) {
        popup.destroy();
      }
    });
    popup.on("closed", () => {
      this.cancelTranslate(id);
      this.popups.delete(id);
      this.popupExpanded.delete(id);
    });
    await popup.loadFile(path.join(__dirname, "pdf-assist.html"));
    popup.show();
    popup.focus();
    popup.webContents.send("paperdesk:pdf-assist-event", payload);
    return popup;
  }

  unbindHotkeys(expectedId = null) {
    if (expectedId && this.hotkeyOwnerId !== expectedId) return;
    this.hotkeyOwnerId = null;
    if (!this.globalShortcut) return;
    for (const acc of [
      "CommandOrControl+T",
      "CommandOrControl+H",
      "CommandOrControl+F",
      "CommandOrControl+Shift+A",
      "CommandOrControl+Shift+R",
    ]) {
      try {
        this.globalShortcut.unregister(acc);
      } catch {}
    }
  }

  bindHotkeys(id, reader, actions) {
    if (!this.globalShortcut || !reader || reader.isDestroyed()) return;
    this.unbindHotkeys();
    this.hotkeyOwnerId = id;
    const reg = (acc, fn) => {
      try {
        this.globalShortcut.register(acc, () => {
          if (reader.isDestroyed() || !reader.isFocused()) return;
          fn();
        });
      } catch {}
    };
    reg("CommandOrControl+T", () => actions.onTranslate().catch(() => {}));
    reg("CommandOrControl+H", () => actions.onHighlight().catch(() => {}));
    reg("CommandOrControl+F", () => actions.onFind().catch(() => {}));
    reg("CommandOrControl+Shift+A", () => actions.onDrawer().catch(() => {}));
    if (actions.onRefresh) reg("CommandOrControl+Shift+R", () => actions.onRefresh().catch(() => {}));
  }

  async grabSelection(reader) {
    const readClip = async () => {
      try {
        const val = await Promise.resolve(this.clipboard?.readText?.());
        return typeof val === "string" ? val : "";
      } catch {
        return "";
      }
    };
    const prev = await readClip();
    const sentinel = `__PD_SEL_${Date.now()}_${Math.random().toString(36).slice(2)}__`;
    let usedSentinel = false;
    try {
      if (this.clipboard?.writeText) {
        this.clipboard.writeText(sentinel);
        usedSentinel = true;
      }
      reader.webContents.copy();
      // Poll briefly (up to 320ms) for Chromium's OOPIF PDF plugin to flush the copied selection
      for (let i = 0; i < 8; i++) {
        await new Promise((r) => setTimeout(r, 40));
        const cur = await readClip();
        if (cur && cur !== sentinel) {
          return cur;
        }
      }
    } catch {}
    const next = await readClip();
    if (usedSentinel && next === sentinel) {
      // Nothing was copied — restore the user's previous clipboard cleanly
      try {
        this.clipboard.writeText(prev);
      } catch {}
      return "";
    }
    return next && next.trim() ? next : "";
  }

  async find(id) {
    const reader = this.windows.get(id);
    if (!reader || reader.isDestroyed()) return;
    let finder = this.finders.get(id);
    if (finder && !finder.isDestroyed()) {
      finder.show();
      finder.focus();
      finder.webContents.send("paperdesk:pdf-find-focus");
      return;
    }
    finder = new this.BrowserWindow({
      parent: reader,
      width: 420,
      height: 105,
      resizable: false,
      frame: false,
      show: false,
      skipTaskbar: true,
      backgroundColor: "#f8faf7",
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: path.join(__dirname, "pdf-search-preload.cjs"),
      },
    });
    this.finders.set(id, finder);
    const position = () => {
      if (!finder.isDestroyed() && !reader.isDestroyed()) {
        if (reader.isMinimized() || !reader.isVisible()) return;
        const b = reader.getBounds();
        finder.setPosition(b.x + b.width - 450, b.y + 100);
      }
    };
    position();
    reader.on("move", position);
    reader.on("resize", position);
    finder.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    finder.webContents.on("will-navigate", (e) => e.preventDefault());
    finder.on("closed", () => {
      this.finders.delete(id);
      reader.removeListener("move", position);
      reader.removeListener("resize", position);
    });
    await finder.loadFile(path.join(__dirname, "pdf-search.html"));
    finder.show();
    finder.focus();
  }

  repositionDocks() {
    const mainWin = this.owner?.();
    const dockEntries = [...this.docks.entries()].filter(([, d]) => d && !d.isDestroyed());
    if (!dockEntries.length) return;
    let baseX = 16;
    let baseBottom = 720;
    if (mainWin && !mainWin.isDestroyed()) {
      const mb = mainWin.getBounds();
      let left = mb.x + 14;
      let bottom = mb.y + mb.height - 14;
      try {
        const wa = electronScreen?.getDisplayMatching(mb)?.workArea;
        if (wa) {
          left = Math.max(wa.x + 12, Math.min(left, wa.x + wa.width - 336));
          bottom = Math.min(wa.y + wa.height - 12, bottom);
        }
      } catch {}
      baseX = left;
      baseBottom = bottom;
    }
    const width = 326;
    const height = 42;
    let autoIdx = 0;
    dockEntries.forEach(([docId, dock]) => {
      const custom = this.dockStates.get(docId)?.customPos;
      if (custom && Number.isFinite(custom.x) && Number.isFinite(custom.y)) {
        try {
          const wa = electronScreen?.getDisplayMatching({ x: custom.x, y: custom.y, width, height })?.workArea;
          const cx = wa ? Math.max(wa.x + 4, Math.min(custom.x, wa.x + wa.width - width - 4)) : custom.x;
          const cy = wa ? Math.max(wa.y + 4, Math.min(custom.y, wa.y + wa.height - height - 4)) : custom.y;
          dock.setBounds({ x: cx, y: cy, width, height });
        } catch {}
        return;
      }
      const y = Math.max(12, baseBottom - height - autoIdx * (height + 8));
      autoIdx++;
      try {
        dock.setBounds({ x: baseX, y, width, height });
      } catch {}
    });
  }

  async dockToCorner(id, reader, docTitle) {
    if (!reader || reader.isDestroyed()) return;
    const prev = this.dockStates.get(id) || {};
    const wasMaximized = !!prev.wasMaximized;
    const popup = this.popups.get(id);
    if (popup && !popup.isDestroyed()) popup.destroy();
    const finder = this.finders.get(id);
    if (finder && !finder.isDestroyed()) finder.hide();
    const drawer = this.drawers.get(id);
    let restoreDrawer = false;
    if (drawer && !drawer.isDestroyed() && drawer.isVisible()) {
      restoreDrawer = true;
      drawer.hide();
    }
    this.dockStates.set(id, { ...prev, wasMaximized, restoreDrawer, docked: true });
    // Hide the reader immediately so it doesn't sit in the Windows taskbar — lives in memory for instant 0ms restore!
    reader.hide();

    let dock = this.docks.get(id);
    if (dock && !dock.isDestroyed()) {
      this.repositionDocks();
      dock.showInactive();
      return;
    }
    const mainWin = this.owner?.();
    const theme = await this.currentTheme();
    const mb = mainWin && !mainWin.isDestroyed() ? mainWin.getBounds() : { x: 0, y: 0, width: 1200, height: 800 };
    const idx = [...this.docks.values()].filter((w) => w && !w.isDestroyed()).length;
    const width = 326;
    const height = 42;
    const savedGlobalPos = this.store?.prefs?.().pdfDockPos;
    const savedPos = prev.customPos || (savedGlobalPos && Number.isFinite(savedGlobalPos.x) && Number.isFinite(savedGlobalPos.y) ? savedGlobalPos : null);
    let initX = savedPos ? savedPos.x : mb.x + 14;
    let initY = savedPos
      ? savedPos.y
      : Math.max(12, mb.y + mb.height - 14 - height - idx * (height + 8));
    try {
      const wa = electronScreen?.getDisplayMatching({ x: initX, y: initY, width, height })?.workArea;
      if (wa) {
        initX = Math.max(wa.x + 4, Math.min(initX, wa.x + wa.width - width - 4));
        initY = Math.max(wa.y + 4, Math.min(initY, wa.y + wa.height - height - 4));
      }
    } catch {}
    dock = new this.BrowserWindow({
      parent: mainWin && !mainWin.isDestroyed() ? mainWin : undefined,
      width,
      height,
      x: initX,
      y: initY,
      frame: false,
      transparent: true,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      show: false,
      hasShadow: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: path.join(__dirname, "pdf-dock-preload.cjs"),
      },
    });
    this.docks.set(id, dock);
    // Remember custom dragged position across minimizes and app restarts!
    dock.on("moved", () => {
      if (dock.isDestroyed()) return;
      const b = dock.getBounds();
      const pos = { x: b.x, y: b.y };
      const st = this.dockStates.get(id) || {};
      this.dockStates.set(id, { ...st, customPos: pos });
      try { this.store?.pref?.("pdfDockPos", pos); } catch {}
    });
    const onOwnerMove = () => this.repositionDocks();
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.on("move", onOwnerMove);
      mainWin.on("resize", onOwnerMove);
      mainWin.on("maximize", onOwnerMove);
      mainWin.on("unmaximize", onOwnerMove);
    }
    dock.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    dock.webContents.on("will-navigate", (e) => e.preventDefault());
    dock.on("closed", () => {
      this.docks.delete(id);
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.removeListener("move", onOwnerMove);
        mainWin.removeListener("resize", onOwnerMove);
        mainWin.removeListener("maximize", onOwnerMove);
        mainWin.removeListener("unmaximize", onOwnerMove);
      }
      this.repositionDocks();
    });
    await dock.loadFile(path.join(__dirname, "pdf-dock.html"));
    if (dock.isDestroyed() || !this.dockStates.get(id)?.docked) return;
    dock.webContents.send("paperdesk:pdf-dock-init", {
      theme,
      title: docTitle || "PDF 原文",
      fullTitle: docTitle || "PDF 原文",
    });
    this.repositionDocks();
    dock.showInactive();
  }

  restoreFromDock(id) {
    const dock = this.docks.get(id);
    if (dock && !dock.isDestroyed()) dock.destroy();
    this.docks.delete(id);
    const state = this.dockStates.get(id) || {};
    this.dockStates.set(id, { ...state, docked: false });
    const reader = this.windows.get(id);
    if (!reader || reader.isDestroyed()) return;
    if (reader.isMinimized()) reader.restore();
    reader.show();
    if (state.wasMaximized) reader.maximize();
    reader.focus();
    if (state.restoreDrawer) {
      const drawer = this.drawers.get(id);
      if (drawer && !drawer.isDestroyed()) {
        const b = reader.getBounds();
        const db = drawer.getBounds();
        drawer.setBounds({
          x: b.x + b.width - db.width - 8,
          y: b.y + 52,
          width: db.width,
          height: Math.max(320, b.height - 64),
        });
        drawer.showInactive();
      }
    }
  }

  async open(id, page = null) {
    const doc = this.store.get(id),
      origFile = await this.fastVerifiedOriginal(doc);
    if (page !== null && (!Number.isInteger(page) || page < 1 || page > doc.pageCount))
      throw Error("页码超出原文范围");
    const savedPage = this.store.getLastPdfPage ? this.store.getLastPdfPage(id) : 1;
    const initialPage = page || this.currentPages.get(id) || Math.min(doc.pageCount || 1, savedPage) || 1;
    this.rememberPage(id, initialPage);
    const { file, annotated } = await this.renderAnnotatedPdf(id);
    const origUrl = pathToFileURL(origFile).href;
    const docDirUrl = pathToFileURL(path.join(this.root, "library", id) + path.sep).href;
    const activeUrl = pathToFileURL(file).href;
    const targetPage = initialPage;
    const targetUrl = `${activeUrl}#page=${targetPage}`;

    const existing = this.windows.get(id);
    if (existing && !existing.isDestroyed()) {
      if (this.docks.has(id) || this.dockStates.get(id)?.docked) {
        this.restoreFromDock(id);
      } else {
        if (existing.isMinimized()) existing.restore();
        existing.show();
        existing.focus();
      }
      const curBase = existing.webContents.getURL().split("#")[0].split("?")[0];
      if (page !== null || (annotated && curBase !== activeUrl)) {
        await existing.loadURL(targetUrl);
      }
      return { opened: true, reused: true };
    }
    let pdfW = 1040, pdfH = 820, pdfMinW = 640, pdfMinH = 440;
    try {
      const wa = electronScreen?.getPrimaryDisplay()?.workAreaSize;
      if (wa) {
        pdfMinW = Math.min(720, Math.max(560, Math.round(wa.width * 0.55)));
        pdfMinH = Math.min(540, Math.max(400, Math.round(wa.height * 0.55)));
        pdfW = Math.min(1040, Math.max(pdfMinW, Math.round(wa.width * 0.78)));
        pdfH = Math.min(820, Math.max(pdfMinH, Math.round(wa.height * 0.82)));
      }
    } catch {}
    const title = "PDF 原文 · " + doc.title + " · PaperDesk",
      window = new this.BrowserWindow({
        width: pdfW,
        height: pdfH,
        minWidth: pdfMinW,
        minHeight: pdfMinH,
        center: true,
        fullscreen: false,
        title,
        minimizable: true,
        maximizable: true,
        skipTaskbar: false,
        backgroundColor: "#2b2d30",
        autoHideMenuBar: true,
        icon: (() => {
          const unpacked = process.resourcesPath ? path.join(process.resourcesPath, "assets", "icon.ico") : "";
          if (unpacked && fs.existsSync(unpacked)) return unpacked;
          const png = path.join(__dirname, "..", "assets", "icon.png");
          if (fs.existsSync(png)) return png;
          return path.join(__dirname, "..", "assets", "icon.ico");
        })(),
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          plugins: true,
          partition: "pdf-original",
        },
      });
    let lastShortcutAt = 0;
    const triggerTranslate = async () => {
      const now = Date.now();
      if (now - lastShortcutAt < 260) return;
      lastShortcutAt = now;
      const txt = await this.grabSelection(window);
      if (txt.trim()) await this.showPopup(id, { text: txt, autoTranslate: true });
    };
    const triggerHighlight = async () => {
      const now = Date.now();
      if (now - lastShortcutAt < 260) return;
      lastShortcutAt = now;
      const txt = await this.grabSelection(window);
      if (txt.trim()) await this.addHighlightAndRefresh(id, { quote: txt, color: "yellow" });
    };
    this.windows.set(id, window);
    window.setAutoHideMenuBar(false);
    window.setMenu(
      this.Menu.buildFromTemplate([
        {
          label: "原文",
          submenu: [
            {
              label: "查找文字…",
              accelerator: "CmdOrCtrl+F",
              click: () => this.find(id).catch(() => {}),
            },
            { label: "关闭原文", role: "close" },
          ],
        },
        {
          label: "查看",
          submenu: [
            { label: "复制所选文字", role: "copy" },
            { label: "全选", role: "selectAll" },
            { type: "separator" },
            { label: "全屏", role: "togglefullscreen" },
          ],
        },
        {
          label: "翻译与荧光笔",
          submenu: [
            {
              label: "AI 翻译所选文字",
              accelerator: "CmdOrCtrl+T",
              click: () => triggerTranslate().catch(() => {}),
            },
            {
              label: "黄色荧光笔高亮所选文字",
              accelerator: "CmdOrCtrl+H",
              click: () => triggerHighlight().catch(() => {}),
            },
            { type: "separator" },
            {
              label: "标注与译文抽屉",
              accelerator: "CmdOrCtrl+Shift+A",
              click: () => this.toggleDrawer(id).catch(() => {}),
            },
            {
              label: "刷新页面高亮显示",
              accelerator: "CmdOrCtrl+Shift+R",
              click: () => this.reloadReaderPdf(id).catch(() => {}),
            },
            {
              label: "撤销上一条荧光笔",
              click: () => this.undoLastHighlight(id).catch(() => {}),
            },
            {
              label: "清除本篇全部荧光笔",
              click: () => this.clearAllHighlights(id).catch(() => {}),
            },
          ],
        },
      ]),
    );
    window.webContents.on("context-menu", (_, params) => {
      const sel = String(params.selectionText || "").trim();
      if (sel) {
        // Instantly open compact floating pill right next to the selected text!
        this.showPopup(id, { text: sel, x: params.x, y: params.y, autoTranslate: false }).catch(() => {});
        return;
      }
      const annCount = this.annotations(id).length;
      const items = [
        { label: "查找文字…", click: () => this.find(id).catch(() => {}) },
        {
          label: `管理本篇荧光笔标注 (${annCount})`,
          click: () => this.toggleDrawer(id).catch(() => {}),
        },
        ...(annCount > 0 ? [{ label: "刷新页面高亮显示", click: () => this.reloadReaderPdf(id).catch(() => {}) }] : []),
        { label: "全选", role: "selectAll" },
      ];
      if (annCount > 0) {
        items.push(
          { type: "separator" },
          { label: "撤销上一条荧光笔", click: () => this.undoLastHighlight(id).catch(() => {}) },
          { label: "清除本篇全部荧光笔", click: () => this.clearAllHighlights(id).catch(() => {}) },
        );
      }
      this.Menu.buildFromTemplate(items).popup({ window });
    });
    window.webContents.on("found-in-page", (_, r) => {
      const finder = this.finders.get(id);
      if (finder && !finder.isDestroyed())
        finder.webContents.send("paperdesk:pdf-found", {
          matches: r.matches,
          activeMatchOrdinal: r.activeMatchOrdinal,
        });
    });
    window.webContents.on("before-input-event", (e, input) => {
      if (input.type !== "keyDown" || !(input.control || input.meta)) return;
      const key = input.key.toLowerCase();
      if (key === "f" && !input.shift) {
        e.preventDefault();
        this.find(id).catch(() => {});
      } else if (key === "t" && !input.shift) {
        e.preventDefault();
        triggerTranslate().catch(() => {});
      } else if (key === "h" && !input.shift) {
        e.preventDefault();
        triggerHighlight().catch(() => {});
      }
    });
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event, target) => {
      const base = target.split("#")[0].split("?")[0];
      const allowedAnn =
        base.startsWith(docDirUrl) &&
        /^annotated(?:-[a-f0-9]+)?\.pdf$/i.test(base.slice(docDirUrl.length));
      if (base !== origUrl && !allowedAnn) event.preventDefault();
    });
    window.webContents.on("page-title-updated", (event) => {
      event.preventDefault();
      window.setTitle(title);
    });
    window.webContents.on("did-navigate-in-page", (_, url) => {
      const m = String(url || "").match(/#page=(\d+)/i);
      if (m) this.rememberPage(id, Number(m[1]));
    });
    const hotkeyActions = {
      onTranslate: triggerTranslate,
      onHighlight: triggerHighlight,
      onFind: () => this.find(id),
      onDrawer: () => this.toggleDrawer(id),
      onRefresh: () => this.reloadReaderPdf(id),
    };
    window.on("focus", () => this.bindHotkeys(id, window, hotkeyActions));
    window.on("blur", () => this.unbindHotkeys(id));
    window.on("maximize", () => {
      const cur = this.dockStates.get(id) || {};
      this.dockStates.set(id, { ...cur, wasMaximized: true });
    });
    window.on("unmaximize", () => {
      const cur = this.dockStates.get(id) || {};
      if (!cur.docked) this.dockStates.set(id, { ...cur, wasMaximized: false });
    });
    window.on("minimize", () => {
      this.unbindHotkeys(id);
      this.dockToCorner(id, window, doc.title).catch(() => {});
    });
    window.on("closed", () => {
      this.unbindHotkeys(id);
      this.cancelTranslate(id);
      const bt = this.bakeTimers.get(id);
      if (bt) { clearTimeout(bt); this.bakeTimers.delete(id); }
      const tt = this.toasts.get(id);
      if (tt) { clearTimeout(tt.timer); if (tt.win && !tt.win.isDestroyed()) tt.win.destroy(); this.toasts.delete(id); }
      const dock = this.docks.get(id);
      if (dock && !dock.isDestroyed()) dock.destroy();
      this.docks.delete(id);
      this.dockStates.delete(id);
      const finder = this.finders.get(id);
      if (finder && !finder.isDestroyed()) finder.destroy();
      const popup = this.popups.get(id);
      if (popup && !popup.isDestroyed()) popup.destroy();
      const drawer = this.drawers.get(id);
      if (drawer && !drawer.isDestroyed()) drawer.destroy();
      this.windows.delete(id);
      this.currentPages.delete(id);
    });
    try {
      await window.loadURL(targetUrl);
      window.setTitle(title);
      window.show();
      window.focus();
      if (window.isFocused()) this.bindHotkeys(id, window, hotkeyActions);
      return { opened: true, reused: false };
    } catch (e) {
      window.destroy();
      throw Error("PDF 阅读窗口打开失败：" + e.message);
    }
  }
  closeDocument(id) {
    this.unbindHotkeys(id);
    this.cancelTranslate(id);
    const bt = this.bakeTimers.get(id);
    if (bt) { clearTimeout(bt); this.bakeTimers.delete(id); }
    const tt = this.toasts.get(id);
    if (tt) { clearTimeout(tt.timer); if (tt.win && !tt.win.isDestroyed()) tt.win.destroy(); this.toasts.delete(id); }
    const dock = this.docks.get(id);
    if (dock && !dock.isDestroyed()) dock.destroy();
    this.docks.delete(id);
    this.dockStates.delete(id);
    const popup = this.popups.get(id);
    if (popup && !popup.isDestroyed()) popup.destroy();
    const drawer = this.drawers.get(id);
    if (drawer && !drawer.isDestroyed()) drawer.destroy();
    const w = this.windows.get(id);
    if (w && !w.isDestroyed()) w.destroy();
    this.windows.delete(id);
  }
  close() {
    this.unbindHotkeys();
    for (const t of this.bakeTimers.values()) clearTimeout(t);
    this.bakeTimers.clear();
    for (const tt of this.toasts.values()) {
      clearTimeout(tt.timer);
      if (tt.win && !tt.win.isDestroyed()) tt.win.destroy();
    }
    this.toasts.clear();
    for (const id of [...this.translateJobs.keys()]) this.cancelTranslate(id);
    for (const w of this.docks.values()) if (!w.isDestroyed()) w.destroy();
    this.docks.clear();
    this.dockStates.clear();
    for (const w of this.popups.values()) if (!w.isDestroyed()) w.destroy();
    this.popups.clear();
    for (const w of this.drawers.values()) if (!w.isDestroyed()) w.destroy();
    this.drawers.clear();
    for (const w of this.windows.values()) if (!w.isDestroyed()) w.destroy();
    this.windows.clear();
  }
}
module.exports = { OriginalReader };
