const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  protocol,
  net,
  shell,
  safeStorage,
  nativeImage,
  clipboard,
  Menu,
  screen,
  globalShortcut,
} = require("electron");
const fs = require("node:fs"),
  path = require("node:path"),
  { pathToFileURL } = require("node:url"),
  { spawn } = require("node:child_process"),
  { randomUUID, createHash } = require("node:crypto");
const { ZipFile } = require("yazl");
const { pipeline } = require("node:stream/promises");
const {
  Store,
  atomicWrite,
  fileHash,
  safeName,
  escapeHtml,
  summaryText,
  summaryValue,
  figureAsset,
} = require("./core.cjs");
const { AI, notePrompt } = require("./ai.cjs");
const root = path.resolve(
  process.env.PAPERDESK_DATA_DIR ||
    (app.isPackaged
      ? path.join(path.dirname(process.execPath), "data")
      : path.join(__dirname, "..", "data")),
);
fs.mkdirSync(root, { recursive: true });
app.setName("PaperDesk");
if (process.platform === "win32") {
  app.setAppUserModelId("local.paperdesk.desktop");
}
function resolveAppIcon() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, "assets", "icon.ico") : "",
    path.join(__dirname, "..", "assets", "icon.png"),
    path.join(__dirname, "..", "assets", "icon.ico"),
  ].filter(Boolean);
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    if (p.endsWith(".ico") && !p.includes(".asar")) return p;
    try {
      const img = nativeImage.createFromPath(p);
      if (img && !img.isEmpty()) return img;
    } catch {}
  }
  return path.join(__dirname, "..", "assets", "icon.ico");
}
app.setPath("userData", path.join(root, "runtime"));
protocol.registerSchemesAsPrivileged([
  {
    scheme: "paperdesk",
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);
const { FigureAnalysis } = require("./figure-analysis.cjs");
const { WebDAVSync } = require("./webdav.cjs");
const { LibraryTools } = require("./library-tools.cjs");
const { LibraryImport, pdfExportName, saveOriginalCopy } = require("./document-files.cjs");
const { purgeDocument } = require("./document-purge.cjs");
const { OriginalReader } = require("./original-reader.cjs");
const { WritingService } = require('./writing-service.cjs');
const {
  DEFAULT_REPO,
  DEFAULT_MIRRORS,
  checkForUpdates,
  getPartialDownloadInfo,
  downloadAndStageUpdate,
  launchApplyScript,
} = require("./updater.cjs");
const {
  lookupMetadata,
  parseBibliography,
  formatBibTeX,
  formatRIS,
  formatCitationText,
} = require("./metadata.cjs");
let webdav, syncTimer, autoPushTimer, startupSyncTimer, libraryTools, originalReader, writingService;
let watchHandle = null, watchDebounce = null;
const watchPending = new Set();
let analysisQueue = { active: false, paused: false, items: [], currentId: "" };
let analysisQueueRunner = null;
let updateCheckTimer = null;
let updateAbort = null;
let updateRuntime = {
  status: "idle", // idle | checking | available | up-to-date | downloading | verifying | extracting | ready | error
  currentVersion: "",
  latestVersion: "",
  hasUpdate: false,
  releaseName: "",
  notes: "",
  publishedAt: "",
  releaseUrl: `https://github.com/${DEFAULT_REPO}/releases`,
  downloadUrl: "",
  assetName: "",
  assetSize: 0,
  sha256Url: "",
  percent: 0,
  receivedBytes: 0,
  totalBytes: 0,
  partialBytes: 0,
  source: "",
  speedBps: 0,
  resumed: false,
  staged: null,
  error: "",
  lastCheckedAt: 0,
};
let win,
  store,
  ai,
  chatgpt,
  importBusy = false,
  backupBusy = false;
const analysisStates = new Map();
const analysisProgress = (id, patch) => {
  const next = {
    ...(analysisStates.get(id) || {}),
    ...patch,
    id,
    type: "analysisProgress",
    updatedAt: Date.now(),
  };
  analysisStates.set(id, next);
  emit(next);
};
const jobs = new Map(),
  noteJobs = new Map(),
  pageJobs = new Map();
const emit = (e) => {
  if (win && !win.isDestroyed()) win.webContents.send("paperdesk:event", e);
};
const docDir = (id) => {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error("无效的文献标识");
  return path.join(root, "library", id);
};
const asset = (id, file) => {
  let revision = 0;
  try {
    revision = fs.statSync(path.join(docDir(id), file)).mtimeMs;
  } catch {}
  return `paperdesk://library/${id}/${file}?v=${revision}`;
};
const { PDFService } = require("./pdf-service.cjs");
const pdfService = new PDFService(
  app.isPackaged
    ? path.join(process.resourcesPath, "pdf-worker", "pdf-worker.exe")
    : "python",
  app.isPackaged ? [] : [path.join(__dirname, "..", "worker", "pdf_worker.py")],
);
const worker = (req) => pdfService.request(req);
async function enrichSingleDoc(id, { requireDoi = false } = {}) {
  const d = store.get(id);
  if (d.deleted) return { status: "skipped" };
  if (requireDoi && !String(d.doi || "").trim()) return { status: "skipped" };
  if (requireDoi && d.journal && d.authors && d.year) return { status: "skipped" };
  const found = await lookupMetadata({
    doi: d.doi || "",
    title: d.doi ? "" : d.title || "",
  });
  const patch = {};
  if (found.journal && !d.journal) patch.journal = found.journal;
  if (found.authors && (!d.authors || d.authors.length < 4)) patch.authors = found.authors;
  if (found.year && !d.year) patch.year = found.year;
  if (found.doi && !d.doi) patch.doi = found.doi;
  if (
    found.title &&
    (!d.title ||
      d.title === "original" ||
      d.title === path.basename(d.filename || "", ".pdf"))
  ) {
    patch.title = found.title;
  }
  if (!Object.keys(patch).length) return { status: "skipped" };
  store.update(id, patch);
  return { status: "updated", patch };
}
async function importFiles(paths, folder = "") {
  if (webdav?.busy) throw Error("同步进行中，请稍后导入");
  if (importBusy) throw Error("已有导入任务进行中");
  if (backupBusy) throw Error("请等待备份完成后再导入");
  folder = require("./library-tools.cjs").folderPath(folder);
  if (!Array.isArray(paths) || paths.some(p => typeof p !== "string")) throw Error("导入路径无效");
  importBusy = true;
  let report = {added:[],duplicates:[],errors:[],sameName:[],possibleVersions:[]};
  try {
    report = await new LibraryImport({root,store,worker,onEvent:emit,beforeRepair:id=>originalReader.closeDocument(id)}).import(paths,folder);
    return report;
  } finally {
    importBusy = false;
    emit({type:"importDone",report});
    if (report.added.length && store.prefs().autoEnrichMetadata !== false && !process.env.PAPERDESK_DISABLE_AUTO_ENRICH) {
      const addedIds = [...report.added];
      setTimeout(async () => {
        let updated = 0;
        for (const id of addedIds) {
          try {
            const res = await enrichSingleDoc(id, { requireDoi: true });
            if (res.status === "updated") updated++;
          } catch {}
        }
        if (updated > 0) emit({ type: "library" });
      }, 600);
    }
  }
}
function enriched(id) {
  const d = store.get(id);
  return {
    ...d,
    figures: d.figures.filter(f=>!f.deleted).map((f) => ({ ...f, imageURL: asset(id, f.image) })),
    removedFigures: d.figures.filter(f=>f.deleted).map(f=>({id:f.id,label:f.label})),
    supplements: store.query(
      "SELECT id,title FROM documents WHERE deleted=0 AND parentId=?",
      [id],
    ),
  };
}
async function renderPage(id, page) {
  const d = store.get(id);
  page = Number(page);
  if (!Number.isInteger(page) || page < 1 || page > d.pageCount)
    throw Error("页码超出范围");
  const file = `page-${page}.png`,
    out = path.join(docDir(id), file);
  const key = id + ":" + page;
  if (!fs.existsSync(out)) {
    if (!pageJobs.has(key))
      pageJobs.set(
        key,
        worker({
          op: "page",
          path: path.join(docDir(id), "original.pdf"),
          page,
          out,
          scale: 1.5,
        }).finally(() => pageJobs.delete(key)),
      );
    await pageJobs.get(key);
  }
  return asset(id, file);
}
async function analyze(id, figureId) {
  if (webdav?.busy) throw Error("请等待同步结束再分析");
  if (jobs.has(id)) throw Error("这篇文献已有分析任务");
  const controller = new AbortController();
  jobs.set(id, controller);
  let completed = 0, partial = 0;
  analysisProgress(id, {
    status: "running",
    stage: "preparing",
    startedAt: Date.now(),
    completed: 0,
    receivedChars: 0,
    error: "",
  });
  try {
    const d = store.get(id);
    if (d.deleted) throw Error("请先从回收站恢复文献");
    const pages = JSON.parse(
      fs.readFileSync(path.join(docDir(id), "extracted.json"), "utf8"),
    ).pages;
    const queue = d.figures.filter((f) => !f.deleted && (figureId ? f.id === figureId : !f.summary || !!f.analysisDraft));
    if (!queue.length) {
      analysisProgress(id, {
        status: "done",
        stage: "done",
        completed: 0,
        total: 0,
      });
      return { completed: 0 };
    }
    for (const f of queue) {
      controller.signal.throwIfAborted();
      store.figure(id, f.id, { status: "running", error: "" });
      analysisProgress(id, {
        status: "running",
        stage: "preparing",
        figureId: f.id,
        label: f.label,
        completed,
        total: queue.length,
        startedAt: Date.now(),
        receivedChars: 0,
        error: "",
      });
      emit({
        type: "analysis",
        id,
        figureId: f.id,
        status: "running",
        completed,
        total: queue.length,
      });
      try {
        const image = fs
          .readFileSync(path.join(docDir(id), f.image))
          .toString("base64");
        const engine = new FigureAnalysis({
          ai,
          onProgress: (patch) => analysisProgress(id, patch),
          onCheckpoint: (draft) => {
            store.figure(id, f.id, { analysisDraft: draft });
            emit({ type: "analysisCheckpoint", id, figureId: f.id });
          },
        });
        const summary = await engine.run({
          doc: d,
          figure: f,
          pages,
          image,
          signal: controller.signal,
          draft: f.analysisDraft,
        });
        controller.signal.throwIfAborted();
        if (summary._overviewIncomplete) {
          partial++;
          store.figure(id, f.id, {status:"partial", error:"逐子图已保存，整图结论待补。"});
          analysisProgress(id, {status:completed + partial === queue.length ? "partial" : "running",stage:completed + partial === queue.length ? "paused" : "saving",completed,partial,error:"逐子图已保存，整图结论待补。"});
          emit({type:"analysis",id,figureId:f.id,status:"partial",completed,partial,total:queue.length});
          continue;
        }
        store.figure(id, f.id, {
          summary,
          summaryStale: false,
          analysisDraft: null,
          status: "done",
          error: "",
          analyzedAt: new Date().toISOString(),
          model: ai.config().model,
          provider: ai.config().provider,
          captionTranslation: summary["图注中文"] || f.captionTranslation || "",
        });
        completed++;
        analysisProgress(id, {
          status: completed + partial === queue.length ? (partial ? "partial" : "done") : "running",
          stage: completed + partial === queue.length ? (partial ? "paused" : "done") : "saving",
          partial,
          completed,
        });
        emit({
          type: "analysis",
          id,
          figureId: f.id,
          status: "done",
          completed,
          total: queue.length,
        });
      } catch (e) {
        const cancelled = controller.signal.aborted;
        analysisProgress(id, {
          status: cancelled ? "cancelled" : "error",
          stage: cancelled ? "cancelled" : "error",
          error: cancelled ? "" : e.message,
        });
        store.figure(id, f.id, {
          status: cancelled ? "idle" : "error",
          error: cancelled ? "" : e.message,
        });
        emit({
          type: "analysis",
          id,
          figureId: f.id,
          status: cancelled ? "cancelled" : "error",
          error: e.message,
        });
        throw e;
      }
    }
    return { completed, partial };
  } catch (e) {
    if (analysisStates.get(id)?.status === "running")
      analysisProgress(id, {
        status: controller.signal.aborted ? "cancelled" : "error",
        stage: controller.signal.aborted ? "cancelled" : "error",
        error: controller.signal.aborted ? "" : e.message,
      });
    throw e;
  } finally {
    jobs.delete(id);
    emit({ type: "library" });
  }
}
async function exportReport(id, format, target) {
  const d = store.get(id);
  d.figures = d.figures.filter(f=>!f.deleted);
  if (!["md", "pdf", "obsidian"].includes(format)) throw Error("无效的导出格式");
  const isObsidian = format === "obsidian";
  const ext = format === "pdf" ? "pdf" : "md";
  if (!target) {
    const result = await dialog.showSaveDialog(win, {
      title: isObsidian ? "导出 Obsidian / Notion 笔记" : "导出阅读报告",
      defaultPath: safeName(d.title) + "." + ext,
      filters: [
        { name: format === "pdf" ? "PDF" : "Markdown", extensions: [ext] },
      ],
    });
    if (result.canceled) return null;
    target = result.filePath;
  }
  const anns = Array.isArray(d.annotations) ? d.annotations : [];
  const annColorLabel = { yellow: "重点", green: "方法", blue: "数据", red: "疑问" };
  const overviewEntries =
    d.overview && typeof d.overview === "object"
      ? ["核心结论", "研究背景与问题", "关键方法与模型", "主要发现", "局限与可借鉴点"]
          .filter((k) => d.overview[k])
          .map((k) => [k, d.overview[k]])
      : [];
  const md = [];
  if (isObsidian) {
    const yamlQuote = (s) => JSON.stringify(String(s || ""));
    const tags = Array.isArray(d.tags) ? d.tags : [];
    md.push(
      [
        "---",
        `title: ${yamlQuote(d.title)}`,
        `authors: ${yamlQuote(d.authors || "")}`,
        `journal: ${yamlQuote(d.journal || "")}`,
        `year: ${yamlQuote(d.year || "")}`,
        `doi: ${yamlQuote(d.doi || "")}`,
        `folder: ${yamlQuote(d.folder || "")}`,
        `status: ${yamlQuote(d.state || "未读")}`,
        `starred: ${!!d.starred}`,
        tags.length
          ? "tags:\n" + tags.map((t) => `  - ${yamlQuote(t)}`).join("\n")
          : "tags: []",
        `source: ${yamlQuote(d.filename || "")}`,
        "---",
      ].join("\n"),
    );
  }
  md.push(
    `# ${d.title}`,
    [d.authors, d.journal, d.year].filter(Boolean).join(" · "),
    d.doi ? `DOI: ${d.doi}` : "",
    `原文件：${d.filename}`,
  );
  if (overviewEntries.length) {
    md.push(
      "## 整篇 AI 速读\n\n" +
        overviewEntries.map(([k, v]) => `### ${k}\n${v}`).join("\n\n"),
    );
  }
  md.push(`## 文章笔记\n\n${d.note || "暂无笔记"}`);
  if (anns.length) {
    md.push(
      "## PDF 荧光笔标注与译文\n\n" +
        anns
          .map((a) => {
            const head = `### 第 ${a.page || 1} 页 · ${annColorLabel[a.color] || "标注"}`;
            const body = [
              `> ${String(a.quote || "").replace(/\r?\n/g, "\n> ")}`,
              a.translation ? `**译文**：${a.translation}` : "",
              a.comment || a.note ? `**批注**：${a.comment || a.note}` : "",
            ]
              .filter(Boolean)
              .join("\n\n");
            return `${head}\n\n${body}`;
          })
          .join("\n\n"),
    );
  }
  if (format === "md" || isObsidian) {
    const imagesName = path.basename(target, ".md") + "-images",
      imageDir = path.join(path.dirname(target), imagesName);
    if (d.figures.length) fs.mkdirSync(imageDir, { recursive: true });
    for (const f of d.figures) {
      fs.copyFileSync(
        path.join(docDir(id), f.image),
        path.join(imageDir, f.image),
      );
      md.push(
        `## ${f.label} · PDF 第 ${f.page} 页`,
        `![${f.label}](<${imagesName}/${f.image}>)`,
        `### 原文图注\n${f.caption}`,
        summaryText(f.summary) || "尚未生成 AI 总结",
        f.note ? `### 我的笔记\n${f.note}` : "",
      );
    }
    fs.writeFileSync(target, md.filter(Boolean).join("\n\n"), "utf8");
  } else {
    const overviewHtml = overviewEntries.length
      ? `<h2>整篇 AI 速读</h2>${overviewEntries
          .map(([k, v]) => `<h3>${escapeHtml(k)}</h3><p>${escapeHtml(v)}</p>`)
          .join("")}`
      : "";
    const annsHtml = anns.length
      ? `<h2>PDF 荧光笔标注与译文 (${anns.length})</h2>${anns
          .map(
            (a) =>
              `<div class="ann"><strong>第 ${a.page || 1} 页 · ${escapeHtml(annColorLabel[a.color] || "标注")}</strong><p class="quote">${escapeHtml(a.quote || "")}</p>${a.translation ? `<p><b>译文：</b>${escapeHtml(a.translation)}</p>` : ""}${a.comment || a.note ? `<p><b>批注：</b>${escapeHtml(a.comment || a.note)}</p>` : ""}</div>`,
          )
          .join("")}`
      : "";
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><style>@page{margin:18mm}body{font:12px/1.8 'Microsoft YaHei','Segoe UI',sans-serif;color:#223239}h1{font-size:24px;line-height:1.4}h2{font-size:19px;border-bottom:1px solid #d6e2de;padding-bottom:8px;margin-top:30px}h3{font-size:13px;color:#0066d6;margin-bottom:4px;break-after:avoid}p{white-space:pre-wrap;overflow-wrap:anywhere;margin:4px 0 14px}img{display:block;max-width:100%;max-height:220mm;object-fit:contain;margin:16px auto}.figure{margin-top:30px}h2{break-after:avoid}h3{break-after:avoid}img{break-inside:avoid}.muted{color:#67736e}.ann{border-left:3px solid #f59e0b;padding:6px 12px;margin:10px 0;background:#fafafa;break-inside:avoid}.quote{font-style:italic;color:#333}</style></head><body><h1>${escapeHtml(d.title)}</h1><p class="muted">${escapeHtml([d.authors, d.journal, d.year].filter(Boolean).join(" · "))}<br>DOI: ${escapeHtml(d.doi)}<br>原文件：${escapeHtml(d.filename)}</p>${overviewHtml}<h3>文章笔记</h3><p>${escapeHtml(d.note || "暂无笔记")}</p>${annsHtml}${d.figures
      .map(
        (f) =>
          `<section class="figure"><h2>${escapeHtml(f.label)} · PDF 第 ${f.page} 页</h2><img src="data:image/png;base64,${fs.readFileSync(path.join(docDir(id), f.image)).toString("base64")}"><h3>原文图注</h3><p>${escapeHtml(f.caption)}</p>${Object.entries(
            f.summary || { 阅读总结: "尚未生成 AI 总结" },
          )
            .map(
              ([k, v]) =>
                `<h3>${escapeHtml(k)}</h3><p>${escapeHtml(summaryValue(v))}</p>`,
            )
            .join(
              "",
            )}<h3>我的笔记</h3><p>${escapeHtml(f.note || "暂无笔记")}</p></section>`,
      )
      .join("")}</body></html>`;
    const temp = path.join(root, "runtime", "report-" + randomUUID() + ".html");
    fs.writeFileSync(temp, html);
    const report = new BrowserWindow({
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    try {
      await report.loadFile(temp);
      await report.webContents.executeJavaScript(
        "Promise.all(Array.from(document.images).map(i=>i.decode().catch(()=>{})))",
      );
      const pdf = await report.webContents.printToPDF({
        printBackground: true,
        pageSize: "A4",
        preferCSSPageSize: true,
      });
      fs.writeFileSync(target, pdf);
    } finally {
      report.destroy();
      fs.rmSync(temp, { force: true });
    }
  }
  return target;
}
async function backup() {
  if (importBusy || jobs.size || noteJobs.size || libraryTools?.chatJobs.size || writingService?.busy || backupBusy || webdav?.busy)
    throw Error("请等待当前导入、分析或备份结束");
  backupBusy = true;
  let snapshot, partial;
  try {
    const r = await dialog.showSaveDialog(win, {
      title: "备份文献库",
      defaultPath: `PaperDesk-backup-${new Date().toISOString().slice(0, 10)}.zip`,
      filters: [{ name: "ZIP", extensions: ["zip"] }],
    });
    if (r.canceled) return null;
    const library = path.join(root, "library");
    const rel = path.relative(library, path.resolve(r.filePath));
    if (!rel.startsWith("..") && !path.isAbsolute(rel))
      throw Error("请将备份保存在文献资料目录之外");
    store.flush();
    snapshot = path.join(root, "runtime", "backup-" + randomUUID() + ".sqlite");
    fs.copyFileSync(store.file, snapshot);
    const zip = new ZipFile();
    zip.addFile(snapshot, "library.sqlite");
    const isCacheFile = (name) =>
      /^(?:figure-raster-v2-[a-f0-9]+\.png|page-\d+\.png|annotated(?:-[a-f0-9]+)?(?:\.tmp)?\.pdf|annotated\.sig)$/i.test(
        name,
      );
    const addDirectory = (dir, base = library, prefix = "library") => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) addDirectory(file, base, prefix);
        else {
          if (prefix === "library" && isCacheFile(entry.name)) continue;
          zip.addFile(
            file,
            prefix + "/" + path.relative(base, file).replace(/\\/g, "/"),
          );
        }
      }
    };
    if (fs.existsSync(library)) addDirectory(library);
    const drafts = path.join(root,"drafts");
    if(fs.existsSync(drafts))addDirectory(drafts,drafts,"drafts");
    const recovery = path.join(root,"recovery");
    if (fs.existsSync(recovery)) addDirectory(recovery,recovery,"recovery");
    const manuscripts = path.join(root,'manuscripts');
    if(fs.existsSync(manuscripts))addDirectory(manuscripts,manuscripts,'manuscripts');
    zip.addBuffer(
      Buffer.from(
        "关闭 PaperDesk，先备份现有 data 目录，再将 library.sqlite、library、manuscripts、drafts 和 recovery（如有）文件夹复制到一个空的 data 目录。写作正文、证据、图件和版本均包含在内。账号凭据不包含在备份内，迁移电脑后重新登录。",
        "utf8",
      ),
      "恢复说明.txt",
    );
    partial = r.filePath + ".partial";
    const writing = pipeline(zip.outputStream, fs.createWriteStream(partial));
    zip.on("error", (e) => zip.outputStream.destroy(e));
    zip.end();
    await writing;
    fs.renameSync(partial, r.filePath);
    return r.filePath;
  } finally {
    backupBusy = false;
    if (snapshot) fs.rmSync(snapshot, { force: true });
    if (partial) fs.rmSync(partial, { force: true });
  }
}

async function start() {
  globalThis.fetch = (input, init) => net.fetch(input, init);
  store = new Store(root);
  const { createChatGPT } = await import("./vendor/siwc.mjs");
  chatgpt = createChatGPT({
    appName: "PaperDesk",
    appId: "paperdesk",
    redirectPort: 0,
    sendHostId: true,
    storageDir: path.join(root, "credentials", "chatgpt"),
    credentialEncryption: {
      id: "electron-safe-storage-v1",
      isAvailable: () => safeStorage.isEncryptionAvailable(),
      encrypt: (s) => safeStorage.encryptString(s),
      decrypt: (b) => safeStorage.decryptString(Buffer.from(b)),
    },
    openBrowser: async (url) => {
      if (new URL(url).origin !== "https://auth.openai.com")
        throw Error("无效的授权地址");
      await shell.openExternal(url);
    },
  });
  ai = new AI(root, safeStorage, chatgpt, store);
  originalReader = new OriginalReader({
    root,
    store,
    ai,
    worker,
    clipboard,
    BrowserWindow,
    Menu,
    ipcMain,
    globalShortcut,
    owner: () => win,
    onDocChanged: (id) => {
      emit({ type: "library" });
      emit({ type: "docUpdated", id });
    },
  });
  writingService = new WritingService({root,store,ai,worker,dialog,shell,owner:()=>win,onEvent:emit,reducePreview:(bytes,maxSide)=>{
    const image=nativeImage.createFromBuffer(bytes);
    if(image.isEmpty())return bytes;
    const {width,height}=image.getSize();
    if(Math.max(width,height)<=maxSide)return bytes;
    return image.resize(width>=height?{width:maxSide,quality:"best"}:{height:maxSide,quality:"best"}).toPNG();
  }});
  libraryTools = new LibraryTools({ root, store, ai, onEvent: emit });
  store.afterPut = (id, options) => {
    try {
      libraryTools.indexDocument(id, options);
    } catch (e) {
      emit({ type: "indexStatus", status: "error", error: e.message });
    }
  };
  setImmediate(() => {
    if (libraryTools.needsIndexRebuild()) {
      libraryTools
        .rebuildIndex()
        .catch((e) =>
          emit({ type: "indexStatus", status: "error", error: e.message }),
        );
    } else {
      libraryTools.indexStatus = { status: "done", completed: 0, total: 0 };
      emit({ type: "indexStatus", ...libraryTools.indexStatus });
    }
  });
  webdav = new WebDAVSync({
    root,
    store,
    safeStorage,
    onStatus: (state) => {
      if (state.type === "configSynced") {
        emit({
          type: "configSynced",
          action: state.action,
          ai: ai.config(),
          prefs: store.prefs(),
          updater: buildUpdaterSnapshot(),
        });
        return;
      }
      emit(state);
      if (state.status === "done") emit({ type: "library" });
    },
  });
  const automaticSync = () => {
    const c = webdav.config();
    if (
      c.enabled &&
      c.automatic &&
      !webdav.busy &&
      !importBusy &&
      !backupBusy &&
      !jobs.size &&
      !noteJobs.size &&
      !libraryTools.chatJobs.size &&
      !libraryTools.classifyJobs.size &&
      !libraryTools.compareJobs.size &&
      !writingService.busy
    )
      webdav.sync().catch(() => {});
  };
  const schedulePush = () => {
    const c = webdav?.config();
    if (!c?.enabled || !c?.automatic) return;
    clearTimeout(autoPushTimer);
    autoPushTimer = setTimeout(automaticSync, 60000);
  };
  const origAfterPut = store.afterPut;
  store.afterPut = (id, options) => {
    origAfterPut?.(id, options);
    if (!webdav?.busy) schedulePush();
  };
  writingService.attachSync(webdav);
  if (writingService?.w) {
    const origWritingEvent = writingService.w.onEvent;
    writingService.w.onEvent = (e) => {
      origWritingEvent?.(e);
      if (e?.type === "writingChanged" && !webdav?.busy && !String(e.id || "").startsWith("task:")) {
        schedulePush();
      }
    };
  }
  const scheduleSync = () => {
    clearInterval(syncTimer);
    syncTimer = setInterval(
      automaticSync,
      webdav.config().intervalMinutes * 60000,
    );
  };
  scheduleSync();
  // Pull changes from other devices shortly after startup when auto-sync is enabled.
  clearTimeout(startupSyncTimer);
  startupSyncTimer = setTimeout(automaticSync, 5000);

  const emitQueue = () =>
    emit({
      type: "analysisQueue",
      queue: {
        active: analysisQueue.active,
        paused: analysisQueue.paused,
        currentId: analysisQueue.currentId,
        items: analysisQueue.items.map((x) => ({ ...x })),
      },
    });
  const runAnalysisQueue = async () => {
    if (analysisQueueRunner) return analysisQueueRunner;
    analysisQueue.active = true;
    emitQueue();
    analysisQueueRunner = (async () => {
      try {
        while (true) {
          if (analysisQueue.paused) break;
          const next = analysisQueue.items.find((x) => x.status === "pending");
          if (!next) break;
          next.status = "running";
          analysisQueue.currentId = next.id;
          emitQueue();
          try {
            await analyze(next.id);
            if (next.status === "running") next.status = "done";
          } catch (e) {
            if (next.status === "running") {
              next.status = /取消/.test(e.message || "") ? "skipped" : "error";
              next.error = next.status === "error" ? e.message : "";
            }
          } finally {
            analysisQueue.currentId = "";
            emitQueue();
          }
        }
      } finally {
        analysisQueue.active = false;
        analysisQueue.currentId = "";
        analysisQueueRunner = null;
        emitQueue();
      }
    })();
    return analysisQueueRunner;
  };

  const stopWatchFolder = () => {
    clearTimeout(watchDebounce);
    if (watchHandle) {
      try {
        watchHandle.close();
      } catch {}
      watchHandle = null;
    }
    watchPending.clear();
  };
  const flushWatchFolder = async () => {
    const cfg = store.prefs().watchFolder || {};
    if (!cfg.enabled || !cfg.path || !watchPending.size) return;
    if (importBusy || webdav?.busy || backupBusy) {
      clearTimeout(watchDebounce);
      watchDebounce = setTimeout(flushWatchFolder, 3000);
      return;
    }
    const candidates = [...watchPending];
    watchPending.clear();
    const ready = [];
    for (const file of candidates) {
      try {
        if (!fs.existsSync(file) || !/\.pdf$/i.test(file)) continue;
        const st = fs.statSync(file);
        if (!st.isFile() || st.size < 1024) continue;
        const h = await fileHash(file);
        if (store.findHash(h) || store.isPurged(h)) continue;
        ready.push(file);
      } catch {}
    }
    if (ready.length) {
      try {
        await importFiles(ready, cfg.folder || "");
      } catch {}
    }
  };
  const setupWatchFolder = () => {
    stopWatchFolder();
    const cfg = store.prefs().watchFolder || {};
    if (!cfg.enabled || !cfg.path) return;
    try {
      if (!fs.existsSync(cfg.path) || !fs.statSync(cfg.path).isDirectory()) return;
      watchHandle = fs.watch(cfg.path, (_, filename) => {
        if (!filename || !/\.pdf$/i.test(filename)) return;
        watchPending.add(path.join(cfg.path, filename));
        clearTimeout(watchDebounce);
        watchDebounce = setTimeout(flushWatchFolder, 1800);
      });
      watchHandle.on("error", () => stopWatchFolder());
    } catch {}
  };
  setupWatchFolder();

  chatgpt.subscribe((session) => emit({ type: "session", session }));
  // Recover interrupted tasks without discarding already completed summaries.
  for (const r of store.query("SELECT id FROM documents")) {
    const d = store.get(r.id);
    let changed = false;
    for (const f of d.figures)
      if (f.status === "running") {
        f.status = "idle";
        changed = true;
      }
    if (changed) store.put(d);
  }
  protocol.handle("paperdesk", async (req) => {
    try {
      const u = new URL(req.url);
      if(u.hostname==='manuscripts'){
        const [id,file,...rest]=u.pathname.slice(1).split('/');
        if(rest.length)return new Response('',{status:404});
        // Only raster previews can render in the renderer; SVG/PDF originals open externally.
        if(!/\.png$/.test(file))return new Response('',{status:404});
        return net.fetch(pathToFileURL(writingService.w.file(id,file)).href);
      }
      if (u.hostname !== "library") return new Response("", { status: 404 });
      const [id, file] = u.pathname.slice(1).split("/");
      return net.fetch(pathToFileURL(figureAsset(root, id, file)).href);
    } catch {
      return new Response("", { status: 404 });
    }
  });
  const handlers = {
    ...writingService.handlers(),
    ...libraryTools.handlers(),
    searchEverything:(q,options={})=>{
      const papers=libraryTools.search(q,options);
      if(options.trash||options.folder||options.tag||(Array.isArray(options.tags)&&options.tags.length)||options.filter)return papers;
      const writing=writingService.w.search(q).filter(h=>{const p=writingService.w.entity(h.project,'project')?.value;return p&&!p.archived&&!p.deleted;}).map(h=>({projectId:h.project,entityId:h.id,docId:h.project,target:'writing',title:writingService.w.entity(h.project,'project')?.value.title||'稿件',heading:'稿件写作 · '+h.id,snippet:h.snippet}));
      return [...papers,...writing].slice(0,60);
    },
    bootstrap: async () => ({
      stats: (() => {
        const s = store.stats();
        s.folders = libraryTools.tree();
        return s;
      })(),
      prefs: store.prefs(),
      ai: ai.config(),
      session: await chatgpt
        .getSession()
        .catch(() => ({ status: "reauth_required", sharing: false })),
      profiles: await chatgpt.listProfiles().catch(() => []),
      sync: {
        enabled: !!webdav?.config()?.enabled,
        conflicts: webdav
          ? webdav.documents().filter((d) => d.syncConflict && !d.syncConflict.resolved).length
          : 0,
      },
      dataDir: root,
      version: app.getVersion(),
    }),
    list: (options) => store.list(options),
    get: (id) => {
      try {
        store.touchOpened(id);
      } catch {}
      return enriched(id);
    },
    purgeDocument: (id) => {
      if (importBusy || backupBusy || webdav?.busy || jobs.size || noteJobs.size || libraryTools.chatJobs.size || libraryTools.classifyJobs.size || writingService.busy)
        throw Error("请等待导入、分析、对话或同步结束后再删除文献");
      purgeDocument(root, store, id);
      return true;
    },
    openOriginal: (id, page = null) => {
      try {
        store.touchOpened(id);
      } catch {}
      return originalReader.open(id, page);
    },
    saveOriginal: async (id, target) => {
      const d = store.get(id);
      if (!target) {
        const r = await dialog.showSaveDialog(win, {title:"导出原始 PDF", defaultPath:pdfExportName(d), filters:[{name:"PDF",extensions:["pdf"]}]});
        if (r.canceled) return null;
        target = r.filePath;
      }
      return saveOriginalCopy(root, d, target);
    },
    importFiles,
    chooseImport: async (kind, folder) => {
      const r = await dialog.showOpenDialog(win, {
        properties:
          kind === "folder"
            ? ["openDirectory"]
            : ["openFile", "multiSelections"],
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      });
      return r.canceled ? null : importFiles(r.filePaths, folder);
    },
    update: (id, patch) => {
      if (patch.parentId) {
        const visited = new Set([id]); let current = patch.parentId;
        while (current) {
          if (visited.has(current)) throw Error("补充材料不能关联自身或形成循环");
          visited.add(current); const parent = store.get(current);
          if (parent.deleted || parent.syncConflict) throw Error("请选择有效的主论文");
          current = parent.parentId;
        }
      }
      if (patch.folder) patch.folder = libraryTools.addFolder(patch.folder);
      store.update(id, patch);
      emit({ type: "library" });
      return enriched(id);
    },
    updateFigure: (id, fid, patch) => {
      if (jobs.has(id)) throw Error("请先停止这篇文献的分析再编辑");
      const allowed = {};
      for (const k of [
        "label",
        "caption",
        "note",
        "favorite",
        "summary",
        "captionTranslation",
      ])
        if (k in patch) allowed[k] = patch[k];
      if ("caption" in allowed || "label" in allowed)
        allowed.analysisDraft = null;
      store.figure(id, fid, allowed);
      return enriched(id);
    },
    setFigureRemoved: (id,fid,removed) => {
      if(typeof removed!=="boolean")throw Error("无效的操作");
      if(importBusy || backupBusy || webdav.busy)throw Error("请等待导入、备份或同步完成后再修改 Figure");
      if(jobs.has(id)||noteJobs.size||libraryTools.chatJobs.size)throw Error("请先停止分析或对话，再修改 Figure");
      const d=store.get(id), f=d.figures.find(f=>f.id===fid);
      if(!f || !(f.manual || /^manual-/.test(f.image||"")))throw Error("此入口用于移除手动添加的 Figure");
      store.figure(id,fid,{deleted:removed,deletedAt:removed?new Date().toISOString():""});
      emit({type:"library"});return enriched(id);
    },
    addFigure: (id) => {
      if (importBusy) throw Error("请等待导入或原文修复完成后再添加图片");
      if (webdav.busy) throw Error("请等待同步完成后再添加图片");
      if (backupBusy) throw Error("请等待备份完成后再添加图片");
      const d = store.get(id);
      if (jobs.has(id)) throw Error("请先停止分析");
      const f = {
        id: randomUUID(),
        label: "Figure " + (Math.max(0,...d.figures.map(f=>Number((f.label||"").match(/^Figure\s+(\d+)$/i)?.[1])||0))+1),
        manual: true,
        page: 1,
        caption: "",
        image: `manual-${randomUUID()}.png`,
        summary: null,
        note: "",
        favorite: false,
        status: "idle",
        needsReview: true,
        crop: [0, 0, 1, 1],
      };
      const source = path.join(docDir(id), "original.pdf");
      return worker({
        op: "page",
        path: source,
        page: 1,
        out: path.join(docDir(id), f.image),
        scale: 1.5,
      }).then(() => {
        const latest=store.get(id);
        latest.figures.push(f);
        store.put(latest);
        emit({type:"library"});
        return enriched(id);
      });
    },
    renderPage,
    renderFigure: async (id, fid) => {
      const d = store.get(id),
        f = d.figures.find((f) => f.id === fid);
      if (!f) throw Error("Figure 不存在");
      const revision = createHash("sha256")
        .update(
          JSON.stringify([
            fid,
            f.page,
            f.crop,
            fs.statSync(path.join(docDir(id), f.image)).mtimeMs,
          ]),
        )
        .digest("hex")
        .slice(0, 18);
      const name = "figure-raster-v2-" + revision + ".png",
        out = path.join(docDir(id), name),
        key = id + ":" + name;
      if (!fs.existsSync(out)) {
        if (!pageJobs.has(key))
          pageJobs.set(
            key,
            worker({
              op: "crop",
              path: path.join(docDir(id), "original.pdf"),
              page: f.page,
              rect: f.crop || [0, 0, 1, 1],
              out,
              scale: 4,
            }).finally(() => pageJobs.delete(key)),
          );
        await pageJobs.get(key);
      }
      return asset(id, name);
    },
    cropFigure: async (id, fid, page, rect) => {
      if (importBusy) throw Error("请等待导入或原文修复完成后再校正图片");
      if (webdav.busy) throw Error("请等待同步完成后再校正图片");
      if (backupBusy) throw Error("请等待备份完成后再校正图片");
      if (jobs.has(id)) throw Error("请先停止分析再校正");
      const d = store.get(id),
        f = d.figures.find((f) => f.id === fid);
      if (!f) throw Error("Figure 不存在");
      if (!Number.isInteger(page) || page < 1 || page > d.pageCount)
        throw Error("页码超出范围");
      await worker({
        op: "crop",
        path: path.join(docDir(id), "original.pdf"),
        page,
        rect,
        out: path.join(docDir(id), f.image),
        scale: 2.5,
      });
      store.figure(id, fid, {
        page,
        crop: rect,
        needsReview: false,
        summaryStale: !!f.summary,
        previousCropDraft: f.analysisDraft || f.previousCropDraft || null,
        analysisDraft: null,
        status: "idle",
        captionTranslation: "",
      });
      return enriched(id);
    },
    settings: () => ai.config(),
    saveSettings: (config) => {
      const saved = ai.save(config);
      if (!webdav?.busy) schedulePush();
      return saved;
    },
    models: (target = "primary") => ai.models(target),
    resetAiUsage: () => ai.resetUsage(),
    testConnection: async (target = "primary") => {
      const c = new AbortController();
      if (target === "vision") {
        // Tiny 1x1 transparent PNG to verify vision routing.
        const tinyPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
        const text = await ai.request("请只回答“视觉连接成功”。", tinyPng, c.signal, () => {}, { reasoningEffort: "none" });
        return { text };
      }
      const text = await ai.request("请只回答“连接成功”。", null, c.signal, () => {}, { reasoningEffort: "none" });
      return { text };
    },
    signIn: (options) => chatgpt.signIn(options || {}),
    cancelSignIn: () => chatgpt.cancelSignIn(),
    signOut: () => chatgpt.disconnect(),
    selectProfile: (id) => chatgpt.selectProfile(id),
    syncSettings: () => webdav.config(),
    saveSyncSettings: (value) => {
      const c = webdav.save(value);
      scheduleSync();
      return c;
    },
    testSync: () => webdav.test(),
    syncStatus: () => webdav.status,
    syncNow: () => {
      if (
        importBusy ||
        backupBusy ||
        jobs.size ||
        noteJobs.size ||
        libraryTools.chatJobs.size ||
        libraryTools.classifyJobs.size || writingService.busy
      )
        throw Error("请等待导入、分析或备份结束后同步");
      return webdav.sync();
    },
    cancelSync: () => webdav.cancel(),
    syncConflicts: () =>
      webdav
        .documents()
        .filter((d) => d.syncConflict && !d.syncConflict.resolved)
        .map((d) => {
          const primary=webdav.documents().find(p=>p.hash===d.syncConflict.key&&!p.syncConflict);
          const chats=x=>(x?.figures||[]).reduce((n,f)=>n+(f.chat||[]).filter(m=>!m.deleted).length,0);
          const differentNotes=(d.figures||[]).filter(f=>{const p=primary?.figures?.find(x=>x.id===f.id);return !!p&&(p.note||'')!==(f.note||'');}).length;
          return {id:d.id,title:d.title,deleted:!!d.deleted,primaryDeleted:!!primary?.deleted,primaryAvailable:!!primary,primaryId:primary?.id||'',primaryChats:chats(primary),conflictChats:chats(d),differentNotes};
        }),
    keepPrimarySyncConflict: (id, options = {}) => {
      if (importBusy || backupBusy || jobs.size || noteJobs.size || libraryTools.chatJobs.size || libraryTools.classifyJobs.size || writingService.busy) throw Error('请等待当前任务结束');
      return webdav.keepPrimary(id, options);
    },
    adoptSyncConflict: (id, options = {}) => {
      if (
        importBusy ||
        backupBusy ||
        jobs.size ||
        noteJobs.size ||
        libraryTools.chatJobs.size ||
        libraryTools.classifyJobs.size || writingService.busy
      )
        throw Error("请等待当前任务结束");
      return webdav.adopt(id, options);
    },
    mergeSyncConflict: (id, options = {}) => {
      if (
        importBusy ||
        backupBusy ||
        jobs.size ||
        noteJobs.size ||
        libraryTools.chatJobs.size ||
        libraryTools.classifyJobs.size || writingService.busy
      )
        throw Error("请等待当前任务结束");
      return webdav.mergeConflict(id, options);
    },
    analysisStatus: (id) =>
      analysisStates.get(id) ||
      (() => {
        const f = store.get(id).figures.find((f) => !f.deleted && f.analysisDraft);
        return f
          ? {
              id,
              figureId: f.id,
              label: f.label,
              status: "paused",
              stage: "paused",
              panelsCompleted: f.analysisDraft.panels?.length || 0,
              panelsTotal: f.analysisDraft.labels?.length || 0,
              stepLabel: f.analysisDraft.stepLabel,
              receivedChars: f.analysisDraft.receivedChars || 0,
              total: 1,
              completed: 0,
              error: f.analysisDraft.error || "",
            }
          : null;
      })(),
    analyze,
    enqueueAnalysis: (ids) => {
      if (!Array.isArray(ids) || !ids.length || ids.length > 50)
        throw Error("一次最多排队解析 50 篇文献");
      let added = 0;
      for (const id of ids) {
        if (analysisQueue.items.some((x) => x.id === id && ["pending", "running"].includes(x.status)))
          continue;
        const d = store.get(id);
        if (d.deleted) continue;
        const hasTodo = (d.figures || []).some(
          (f) => !f.deleted && (!f.summary || !!f.analysisDraft),
        );
        if (!hasTodo) continue;
        analysisQueue.items.push({ id, title: d.title, status: "pending", error: "" });
        added++;
      }
      if (!added) throw Error("所选文献的图表均已解析完成，无需排队");
      analysisQueue.paused = false;
      emitQueue();
      runAnalysisQueue().catch(() => {});
      return { added, total: analysisQueue.items.length };
    },
    analysisQueueStatus: () => ({
      active: analysisQueue.active,
      paused: analysisQueue.paused,
      currentId: analysisQueue.currentId,
      items: analysisQueue.items.map((x) => ({ ...x })),
    }),
    controlAnalysisQueue: (action) => {
      if (action === "pause") {
        analysisQueue.paused = true;
        emitQueue();
      } else if (action === "resume") {
        analysisQueue.paused = false;
        runAnalysisQueue().catch(() => {});
      } else if (action === "skip") {
        if (analysisQueue.currentId) {
          const cur = analysisQueue.items.find(
            (x) => x.id === analysisQueue.currentId && x.status === "running",
          );
          if (cur) cur.status = "skipped";
          jobs.get(analysisQueue.currentId)?.abort();
        }
      } else if (action === "cancel") {
        analysisQueue.paused = true;
        for (const item of analysisQueue.items) {
          if (item.status === "pending" || item.status === "running")
            item.status = "skipped";
        }
        if (analysisQueue.currentId) jobs.get(analysisQueue.currentId)?.abort();
        emitQueue();
      } else if (action === "clear") {
        analysisQueue.items = analysisQueue.items.filter((x) =>
          ["pending", "running"].includes(x.status),
        );
        emitQueue();
      }
      return {
        active: analysisQueue.active,
        paused: analysisQueue.paused,
        currentId: analysisQueue.currentId,
        items: analysisQueue.items.map((x) => ({ ...x })),
      };
    },
    watchFolderSettings: () => ({
      enabled: false,
      path: "",
      folder: "",
      ...(store.prefs().watchFolder || {}),
    }),
    chooseWatchFolder: async () => {
      const r = await dialog.showOpenDialog(win, {
        title: "选择自动监控导入的 PDF 文件夹",
        properties: ["openDirectory"],
      });
      return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
    },
    saveWatchFolder: (cfg = {}) => {
      const next = {
        enabled: !!cfg.enabled,
        path: String(cfg.path || "").trim(),
        folder: cfg.folder ? libraryTools.addFolder(cfg.folder) : "",
      };
      if (next.enabled) {
        if (!next.path || !fs.existsSync(next.path) || !fs.statSync(next.path).isDirectory())
          throw Error("请选择有效的本地文件夹路径");
        const resolved = path.resolve(next.path);
        const rel = path.relative(root, resolved);
        if (!rel.startsWith("..") && !path.isAbsolute(rel))
          throw Error("不能监控 PaperDesk 内部数据目录");
      }
      store.pref("watchFolder", next);
      setupWatchFolder();
      return next;
    },
    enrichFromBibFile: async () => {
      const r = await dialog.showOpenDialog(win, {
        title: "选择 Zotero / EndNote 导出的 BibTeX 或 RIS 文件",
        properties: ["openFile"],
        filters: [{ name: "书目文件 (BibTeX / RIS)", extensions: ["bib", "ris", "txt"] }],
      });
      if (r.canceled || !r.filePaths[0]) return null;
      const file = r.filePaths[0];
      const ext = path.extname(file).slice(1).toLowerCase();
      const entries = parseBibliography(fs.readFileSync(file, "utf8"), ext);
      const result = libraryTools.enrichFromBibliography(entries);
      return { name: path.basename(file), ...result };
    },
    saveCompareMarkdown: async (title, markdown) => {
      if (typeof markdown !== "string" || !markdown.trim())
        throw Error("暂无可导出的对话内容");
      const r = await dialog.showSaveDialog(win, {
        title: "保存跨文献 AI 对比记录",
        defaultPath: safeName(title || "跨文献对比分析") + ".md",
        filters: [{ name: "Markdown", extensions: ["md"] }],
      });
      if (r.canceled || !r.filePath) return null;
      fs.writeFileSync(r.filePath, markdown, "utf8");
      return r.filePath;
    },
    assistNote: async ({
      requestId,
      id,
      figureId,
      note = "",
      task = "organize",
      question = "",
    }) => {
      if (
        typeof requestId !== "string" ||
        !/^[a-f0-9-]{36}$/.test(requestId) ||
        noteJobs.has(requestId)
      )
        throw Error("无效的笔记请求");
      if (
        typeof note !== "string" ||
        note.length > 40000 ||
        typeof question !== "string" ||
        question.length > 4000
      )
        throw Error("笔记或问题过长，请缩短后再试");
      if (!["organize", "polish", "ask"].includes(task))
        throw Error("不支持的笔记任务");
      if (task === "ask" && !question.trim()) throw Error("请先输入问题");
      if (task === "polish" && !note.trim())
        throw Error("请先写下需要润色的笔记");
      const d = store.get(id),
        fig = figureId ? d.figures.find((f) => f.id === figureId) : null;
      if (figureId && !fig) throw Error("Figure 不存在");
      const pages = JSON.parse(
        fs.readFileSync(path.join(docDir(id), "extracted.json"), "utf8"),
      ).pages;
      const controller = new AbortController();
      noteJobs.set(requestId, controller);
      try {
        const image = fig
          ? fs.readFileSync(path.join(docDir(id), fig.image)).toString("base64")
          : null;
        const text = await ai.request(
          notePrompt(d, fig, pages, { note, task, question }),
          image,
          controller.signal,
          (delta) => emit({ type: "noteDelta", requestId, delta }),
        );
        controller.signal.throwIfAborted();
        return { text, model: ai.config().model };
      } finally {
        noteJobs.delete(requestId);
      }
    },
    cancelNote: (requestId) => {
      noteJobs.get(requestId)?.abort();
      return true;
    },
    cancelAnalysis: (id) => {
      jobs.get(id)?.abort();
      return true;
    },
    translateCaption: async (id, fid) => {
      const d = store.get(id),
        f = d.figures.find((f) => f.id === fid);
      if (!f) throw Error("Figure 不存在");
      if (!f.caption) throw Error("请先补充图注");
      const controller = new AbortController();
      if (jobs.has(id)) throw Error("请等待当前分析结束");
      jobs.set(id, controller);
      try {
        const t = await ai.request(
          "请忠实翻译以下论文图注为简体中文，保留图号、子图字母、数值及专业术语。不作补充解读。\n" +
            f.caption,
          null,
          controller.signal,
          () => {},
          { taskType: "light", reasoningEffort: "none" },
        );
        store.figure(id, fid, { captionTranslation: t });
        return enriched(id);
      } finally {
        jobs.delete(id);
      }
    },
    exportReport,
    backup,
    compactDatabase: () => {
      if (importBusy || backupBusy || webdav?.busy || jobs.size || noteJobs.size || libraryTools.chatJobs.size || libraryTools.classifyJobs.size || libraryTools.compareJobs.size || writingService.busy)
        throw Error("请等待当前导入、分析、写作或同步结束后再压缩数据库");
      const writingStats = writingService.w.compact();
      try {
        store.native.exec("INSERT INTO search_sections(search_sections) VALUES('optimize')");
      } catch {}
      const dbStats = store.compact();
      let cleanedCacheFiles = 0;
      let cleanedCacheBytes = 0;
      const libDir = path.join(root, "library");
      if (fs.existsSync(libDir)) {
        const cacheRe = /^(?:figure-raster-v2-[a-f0-9]+\.png|page-\d+\.png|annotated(?:-[a-f0-9]+)?(?:\.tmp)?\.pdf|annotated\.sig)$/i;
        for (const ent of fs.readdirSync(libDir, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          const docOpen = originalReader?.windows?.has(ent.name);
          const sub = path.join(libDir, ent.name);
          try {
            for (const fname of fs.readdirSync(sub)) {
              if (!cacheRe.test(fname)) continue;
              if (docOpen && /^annotated(?:-[a-f0-9]+)?\.pdf$/i.test(fname)) continue;
              const full = path.join(sub, fname);
              try {
                const sz = fs.statSync(full).size;
                fs.rmSync(full, { force: true });
                cleanedCacheFiles++;
                cleanedCacheBytes += sz;
              } catch {}
            }
          } catch {}
        }
      }
      return {
        ...dbStats,
        ...writingStats,
        cleanedCacheFiles,
        cleanedCacheBytes,
        reclaimedBytes: (dbStats.reclaimedBytes || 0) + cleanedCacheBytes,
      };
    },
    syncTheme: (resolved) => {
      originalReader?.broadcastTheme?.(resolved === "dark" ? "dark" : "light");
      return true;
    },
    lookupMetadata: (query) => lookupMetadata(query),
    setPreference: (key, value) => {
      if (key === "autoEnrichMetadata") {
        store.pref(key, !!value);
      } else if (key === "uiTheme") {
        if (!["light", "dark", "auto"].includes(String(value))) throw Error("不支持的主题设置");
        store.pref(key, String(value));
      } else if (key === "uiFontScale") {
        const s = String(value).trim();
        const n = Number(s);
        const validPx = Number.isInteger(n) && n >= 10 && n <= 24;
        const validLegacy = Number.isFinite(n) && n >= 0.7 && n <= 1.6;
        if (!validPx && !validLegacy) throw Error("不支持的字号设置");
        store.pref(key, s);
      } else if (key === "uiSummaryMode") {
        const s = String(value);
        if (!["compact", "detailed"].includes(s)) throw Error("不支持的解读模式设置");
        store.pref(key, s);
      } else {
        throw Error("不支持的偏好设置项");
      }
      const prevTs = Number(store.prefs().configUpdatedAt) || 0;
      store.pref("configUpdatedAt", Math.max(Date.now(), prevTs + 1));
      if (!webdav?.busy) schedulePush();
      return store.prefs();
    },
    mergeDuplicates: (keepId, dropIds) => {
      if (importBusy || backupBusy || webdav?.busy || jobs.size || noteJobs.size || libraryTools.chatJobs.size || libraryTools.classifyJobs.size || writingService.busy)
        throw Error("请等待当前导入、分析、对话或同步结束后再合并重复文献");
      return libraryTools.mergeDuplicates(keepId, dropIds);
    },
    enrichMetadataBatch: async (ids) => {
      if (!Array.isArray(ids) || !ids.length || ids.length > 50)
        throw Error("一次最多联网补全 50 篇文献");
      let updated = 0,
        skipped = 0,
        failed = 0;
      for (const id of ids) {
        try {
          const res = await enrichSingleDoc(id, { requireDoi: false });
          if (res.status === "updated") updated++;
          else skipped++;
        } catch {
          failed++;
        }
      }
      if (updated > 0) emit({ type: "library" });
      return { updated, skipped, failed };
    },
    exportBibliography: async (ids, format = "bib", target = null) => {
      if (!Array.isArray(ids) || !ids.length || ids.length > 1000)
        throw Error("请选择 1–1000 篇文献");
      const docs = ids.map((id) => store.get(id));
      if (format === "bibtex-copy") {
        const text = formatBibTeX(docs);
        clipboard.writeText(text);
        return { text, count: docs.length };
      }
      if (format === "citation-copy") {
        const text = formatCitationText(docs);
        clipboard.writeText(text);
        return { text, count: docs.length };
      }
      if (!["bib", "ris"].includes(format)) throw Error("不支持的书目导出格式");
      const content = format === "ris" ? formatRIS(docs) : formatBibTeX(docs);
      const ext = format === "ris" ? "ris" : "bib";
      if (!target) {
        const baseName =
          docs.length === 1
            ? safeName(docs[0].title)
            : `PaperDesk-${docs.length}篇文献-${new Date().toISOString().slice(0, 10)}`;
        const r = await dialog.showSaveDialog(win, {
          title: format === "ris" ? "导出 RIS 书目（EndNote / Zotero）" : "导出 BibTeX 书目",
          defaultPath: `${baseName}.${ext}`,
          filters: [
            {
              name: format === "ris" ? "RIS 书目文件" : "BibTeX 书目文件",
              extensions: [ext],
            },
          ],
        });
        if (r.canceled || !r.filePath) return null;
        target = r.filePath;
      }
      fs.writeFileSync(target, content, "utf8");
      return { filePath: target, count: docs.length };
    },
    importBibliography: async () => {
      const r = await dialog.showOpenDialog(win, {
        title: "选择 BibTeX / RIS 书目文件",
        properties: ["openFile"],
        filters: [{ name: "书目文件 (BibTeX / RIS / TXT)", extensions: ["bib", "ris", "txt"] }],
      });
      if (r.canceled || !r.filePaths[0]) return null;
      const file = r.filePaths[0];
      const ext = path.extname(file).slice(1).toLowerCase();
      const content = fs.readFileSync(file, "utf8");
      return { name: path.basename(file), entries: parseBibliography(content, ext) };
    },
    openData: () => shell.openPath(root),
    copyText: text => {if(typeof text!=="string"||text.length>2000000)throw Error("复制内容无效");clipboard.writeText(text);return true;},
    openAuthorEmail: () => shell.openExternal("mailto:xp294053@163.com"),
    openReleasePage: (url) => {
      const target =
        typeof url === "string" && /^https:\/\/github\.com\/BioinfoXP\/PaperDesk\b/i.test(url)
          ? url
          : `https://github.com/${DEFAULT_REPO}/releases`;
      return shell.openExternal(target);
    },
    updaterState: () => buildUpdaterSnapshot(),
    saveUpdaterSettings: (cfg = {}) => {
      const next = {
        autoCheck: cfg.autoCheck !== false,
        autoDownload: !!cfg.autoDownload,
        useMirror: cfg.useMirror !== false,
        customMirror: String(cfg.customMirror || "").trim(),
      };
      store.pref("updater", next);
      const prevTs = Number(store.prefs().configUpdatedAt) || 0;
      store.pref("configUpdatedAt", Math.max(Date.now(), prevTs + 1));
      if (!webdav?.busy) schedulePush();
      emit({
        type: "updateStatus",
        state: buildUpdaterSnapshot(),
      });
      return next;
    },
    checkForUpdates: async ({ silent = false } = {}) => {
      return runUpdateCheck({ silent });
    },
    downloadUpdate: async ({ autoApply = false } = {}) => {
      return runUpdateDownload({ autoApply });
    },
    cancelUpdateDownload: () => {
      if (updateAbort) {
        updateAbort.abort();
        updateAbort = null;
      }
      if (["downloading", "verifying", "extracting"].includes(updateRuntime.status)) {
        const part = getPartialDownloadInfo(updateRuntime).partialBytes;
        const total = updateRuntime.totalBytes || updateRuntime.assetSize || 0;
        setUpdateRuntime({
          status: updateRuntime.hasUpdate ? "available" : "idle",
          percent: total > 0 && part > 0 ? Math.min(99, Math.round((part / total) * 100)) : 0,
          receivedBytes: part,
          partialBytes: part,
          speedBps: 0,
          error: "",
        });
      }
      return true;
    },
    applyUpdate: () => {
      if (!updateRuntime.staged || updateRuntime.status !== "ready") {
        throw Error("更新尚未下载就绪，请先下载更新包");
      }
      if (
        importBusy ||
        backupBusy ||
        webdav?.busy ||
        jobs.size ||
        noteJobs.size ||
        libraryTools.chatJobs.size ||
        libraryTools.classifyJobs.size ||
        libraryTools.compareJobs.size ||
        writingService.busy
      ) {
        throw Error("当前仍有导入、分析、写作或同步任务在进行，请等待结束后再重启升级");
      }
      const appDir = app.isPackaged ? path.dirname(process.execPath) : "";
      launchApplyScript({
        pid: process.pid,
        appDir,
        payloadDir: updateRuntime.staged.payloadDir,
        stageDir: updateRuntime.staged.stageDir,
        dataDir: root,
      });
      setTimeout(() => app.quit(), 180);
      return true;
    },
    usage: () => shell.openExternal("https://chatgpt.com/settings/usage"),
    windowControl: (action) => {
      if (!win || win.isDestroyed()) return false;
      if (action === "minimize") win.minimize();
      else if (action === "maximize") {
        if (win.isFullScreen()) win.setFullScreen(false);
        else if (win.isMaximized()) win.unmaximize();
        else win.maximize();
      } else if (action === "close") win.close();
      return win.isMaximized();
    },
  };
  for (const [name, fn] of Object.entries(handlers))
    ipcMain.handle("paperdesk:" + name, async (event, ...args) => {
      if (
        event.sender !== win?.webContents ||
        event.senderFrame !== win.webContents.mainFrame
      )
        throw Error("无效的调用来源");
      try {
        return await fn(...args);
      } catch (e) {
        if (e.name === "AbortError")
          throw Error("任务已取消，已完成的内容已保存");
        throw Error(e.message || "操作失败");
      }
    });
  const wa = screen.getPrimaryDisplay().workArea;
  const minW = Math.min(880, Math.max(680, Math.round(wa.width * 0.65)));
  const minH = Math.min(560, Math.max(420, Math.round(wa.height * 0.65)));
  const defaultW = Math.min(1320, Math.max(minW, Math.round(wa.width * 0.84)));
  const defaultH = Math.min(840, Math.max(minH, Math.round(wa.height * 0.84)));
  const savedWin = store.prefs().windowBounds;
  const initW =
    savedWin && Number.isFinite(savedWin.width) && savedWin.width >= minW && savedWin.width <= wa.width - 24
      ? Math.round(savedWin.width)
      : defaultW;
  const initH =
    savedWin && Number.isFinite(savedWin.height) && savedWin.height >= minH && savedWin.height <= wa.height - 24
      ? Math.round(savedWin.height)
      : defaultH;
  win = new BrowserWindow({
    width: initW,
    height: initH,
    minWidth: minW,
    minHeight: minH,
    center: true,
    fullscreen: false,
    frame: false,
    title: "PaperDesk · 文献工作台",
    backgroundColor: "#f5f5f7",
    icon: resolveAppIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  let saveBoundsTimer = null;
  const persistBounds = () => {
    if (!win || win.isDestroyed() || win.isMaximized() || win.isMinimized() || win.isFullScreen()) return;
    clearTimeout(saveBoundsTimer);
    saveBoundsTimer = setTimeout(() => {
      if (!win || win.isDestroyed() || win.isMaximized() || win.isMinimized() || win.isFullScreen()) return;
      try {
        const b = win.getBounds();
        store?.pref?.("windowBounds", { width: b.width, height: b.height });
      } catch {}
    }, 400);
  };
  win.on("resize", persistBounds);
  win.webContents.on("context-menu", (_, p) => {
    const items = p.isEditable ? [{role:"undo",label:"撤销"},{role:"redo",label:"重做"},{type:"separator"},{role:"cut",label:"剪切"},{role:"copy",label:"复制"},{role:"paste",label:"粘贴"},{type:"separator"},{role:"selectAll",label:"全选"}] : [{role:"copy",label:"复制",enabled:!!p.selectionText},{role:"selectAll",label:"全选"}];
    Menu.buildFromTemplate(items).popup({window:win});
  });
  win.on("closed", () => {
    clearTimeout(saveBoundsTimer);
    originalReader?.close();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e, url) => {
    if (url !== win.webContents.getURL()) e.preventDefault();
  });
  win.webContents.on("render-process-gone", (_, details) =>
    atomicWrite(
      path.join(root, "runtime", "renderer-error.txt"),
      details.reason,
    ),
  );
  await win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  win.setTitle(`PaperDesk ${app.getVersion()} · 文献工作台`);
  // Warm up persistent PDF render worker in idle background to eliminate first-open latency.
  setTimeout(() => worker({ op: "ping" }).catch(() => {}), 2500);
  // Delayed non-blocking startup GitHub update check (respects user toggle, skipped during automated tests).
  const upPref = { autoCheck: true, autoDownload: false, ...(store.prefs().updater || {}) };
  if (upPref.autoCheck !== false && !process.env.PAPERDESK_DISABLE_AUTO_ENRICH) {
    updateCheckTimer = setTimeout(() => {
      runUpdateCheck({ silent: true }).catch(() => {});
    }, 6000);
  }
}

function getUpdaterPrefs() {
  const saved = store?.prefs?.().updater || {};
  return {
    autoCheck: saved.autoCheck !== false,
    autoDownload: !!saved.autoDownload,
    useMirror: saved.useMirror !== false,
    customMirror: String(saved.customMirror || "").trim(),
  };
}

function buildUpdaterSnapshot() {
  const pref = getUpdaterPrefs();
  const partialBytes =
    updateRuntime.hasUpdate && updateRuntime.status !== "ready"
      ? getPartialDownloadInfo(updateRuntime).partialBytes
      : 0;
  return {
    ...updateRuntime,
    currentVersion: app.getVersion(),
    isPackaged: app.isPackaged,
    autoCheck: pref.autoCheck,
    autoDownload: pref.autoDownload,
    useMirror: pref.useMirror,
    customMirror: pref.customMirror,
    partialBytes,
    stagedReady: !!(updateRuntime.staged && updateRuntime.status === "ready"),
  };
}

function setUpdateRuntime(patch) {
  updateRuntime = {
    ...updateRuntime,
    ...patch,
    currentVersion: app.getVersion(),
  };
  emit({
    type: "updateStatus",
    state: buildUpdaterSnapshot(),
  });
}

async function runUpdateCheck({ silent = false } = {}) {
  if (["checking", "downloading", "verifying", "extracting"].includes(updateRuntime.status)) {
    return buildUpdaterSnapshot();
  }
  setUpdateRuntime({ status: "checking", error: "" });
  try {
    const pref = getUpdaterPrefs();
    const info = await checkForUpdates({
      currentVersion: app.getVersion(),
      repo: DEFAULT_REPO,
      useMirror: pref.useMirror,
      customMirror: pref.customMirror,
      mirrors: DEFAULT_MIRRORS,
      fetchImpl: (u, opts) => net.fetch(u, opts),
    });
    const nextStatus = info.hasUpdate
      ? updateRuntime.staged?.latestVersion === info.latestVersion
        ? "ready"
        : "available"
      : "up-to-date";
    const partialBytes = info.hasUpdate ? getPartialDownloadInfo(info).partialBytes : 0;
    setUpdateRuntime({
      ...info,
      status: nextStatus,
      partialBytes,
      error: "",
      lastCheckedAt: Date.now(),
    });
    const latestPref = getUpdaterPrefs();
    if (info.hasUpdate && info.downloadUrl && latestPref.autoDownload && app.isPackaged && nextStatus === "available") {
      runUpdateDownload({ autoApply: false }).catch(() => {});
    }
    return buildUpdaterSnapshot();
  } catch (e) {
    const msg = e?.message || "无法连接 GitHub 检查更新";
    setUpdateRuntime({
      status: silent ? "idle" : "error",
      error: silent ? "" : msg,
      lastCheckedAt: Date.now(),
    });
    if (!silent) throw Error(msg);
    return buildUpdaterSnapshot();
  }
}

async function runUpdateDownload({ autoApply = false } = {}) {
  if (["downloading", "verifying", "extracting"].includes(updateRuntime.status)) {
    return buildUpdaterSnapshot();
  }
  if (!updateRuntime.hasUpdate || !updateRuntime.downloadUrl) {
    const info = await runUpdateCheck({ silent: false });
    if (!info.hasUpdate) throw Error("当前已是最新版本");
    if (!info.downloadUrl) throw Error("该版本暂未附带 Windows 免安装便携包，请手动前往 GitHub 下载");
  }
  if (updateRuntime.staged && updateRuntime.staged.latestVersion === updateRuntime.latestVersion && fs.existsSync(updateRuntime.staged.payloadDir)) {
    setUpdateRuntime({ status: "ready", percent: 100, error: "" });
    return buildUpdaterSnapshot();
  }
  const pref = getUpdaterPrefs();
  const initialPart = getPartialDownloadInfo(updateRuntime).partialBytes;
  const totalEst = updateRuntime.assetSize || 0;
  const controller = new AbortController();
  updateAbort = controller;
  setUpdateRuntime({
    status: "downloading",
    percent: totalEst > 0 && initialPart > 0 ? Math.min(99, Math.round((initialPart / totalEst) * 100)) : 0,
    receivedBytes: initialPart,
    partialBytes: initialPart,
    totalBytes: totalEst,
    resumed: initialPart > 0,
    speedBps: 0,
    error: "",
  });
  try {
    const staged = await downloadAndStageUpdate(updateRuntime, {
      useMirror: pref.useMirror,
      customMirror: pref.customMirror,
      mirrors: DEFAULT_MIRRORS,
      fetchImpl: (u, opts) => net.fetch(u, opts),
      signal: controller.signal,
      onProgress: (p) => {
        setUpdateRuntime({
          status: p.stage,
          percent: p.percent || 0,
          receivedBytes: p.receivedBytes || 0,
          partialBytes: p.receivedBytes || 0,
          totalBytes: p.totalBytes || updateRuntime.assetSize || 0,
          source: p.source || updateRuntime.source || "",
          speedBps: p.speedBps || 0,
          resumed: !!p.resumed,
        });
      },
    });
    setUpdateRuntime({
      status: "ready",
      percent: 100,
      speedBps: 0,
      source: staged.source || updateRuntime.source || "",
      staged,
      error: "",
    });
    if (autoApply && app.isPackaged) {
      const appDir = path.dirname(process.execPath);
      launchApplyScript({
        pid: process.pid,
        appDir,
        payloadDir: staged.payloadDir,
        stageDir: staged.stageDir,
        dataDir: root,
      });
      setTimeout(() => app.quit(), 250);
    }
    return buildUpdaterSnapshot();
  } catch (e) {
    if (e?.name === "AbortError") {
      const part = getPartialDownloadInfo(updateRuntime).partialBytes;
      const total = updateRuntime.totalBytes || updateRuntime.assetSize || 0;
      setUpdateRuntime({
        status: "available",
        percent: total > 0 && part > 0 ? Math.min(99, Math.round((part / total) * 100)) : 0,
        receivedBytes: part,
        partialBytes: part,
        speedBps: 0,
        error: "",
      });
      return { ...buildUpdaterSnapshot(), paused: true };
    }
    const part = getPartialDownloadInfo(updateRuntime).partialBytes;
    setUpdateRuntime({
      status: "error",
      partialBytes: part,
      speedBps: 0,
      error: e?.message || "下载更新失败",
    });
    throw Error(e?.message || "下载更新失败");
  } finally {
    if (updateAbort === controller) updateAbort = null;
  }
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (win) {
      win.restore();
      win.focus();
    }
  });
  app
    .whenReady()
    .then(start)
    .catch((e) => {
      dialog.showErrorBox("PaperDesk 启动失败", e.message);
      app.quit();
    });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => {
    clearInterval(syncTimer);
    clearTimeout(autoPushTimer);
    clearTimeout(startupSyncTimer);
    clearTimeout(watchDebounce);
    clearTimeout(updateCheckTimer);
    try { updateAbort?.abort(); } catch {}
    try { watchHandle?.close(); } catch {}
    originalReader?.close();
    webdav?.cancel();
    writingService?.close();
    libraryTools?.close();
    pdfService.close();
    for (const job of jobs.values()) job.abort();
    for (const job of noteJobs.values()) job.abort();
  });
  app.on("will-quit", () => store?.close());
}
