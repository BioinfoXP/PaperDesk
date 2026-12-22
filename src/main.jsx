import React, { useEffect, useMemo, useRef, useState, lazy, Suspense } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  BookOpen,
  Library,
  FolderOpen,
  Plus,
  Search,
  Settings,
  ArrowUpRight,
  FileText,
  Upload,
  ChevronRight,
  ChevronDown,
  ChevronLeft,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  MoreHorizontal,
  Star,
  Trash2,
  Download,
  Check,
  Loader2,
  X,
  Image,
  ScanLine,
  Sparkles,
  SquarePen,
  NotebookPen,
  Archive,
  ShieldCheck,
  Play,
  Square,
  Link,
  Tags,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Layers,
  CheckCircle2,
  AlertCircle,
  FilePlus2,
  HardDrive,
  ExternalLink,
  Clock,
  Highlighter,
  GitMerge,
  Copy,
  Inbox,
  BookMarked,
  Paperclip,
} from "lucide-react";
import "./style.css";
import {
  FigureOverview,
  FigureChat,
  FolderManager,
  RenameFolderDialog,
  ClassificationDialog,
  ComparePapersDialog,
  SearchResults,
  TagManagerModal,
  BatchTagModal,
  DuplicateManagerModal,
} from "./WorkbenchTools.jsx";
import { SyncSettings } from "./SyncSettings.jsx";
import { CaptionView, AnalysisStatus } from "./TaskFeedback.jsx";
import {
  FigureReader,
  NoteWorkbench,
  SummaryView,
  summaryValue,
  FontControls,
} from "./ReadingTools.jsx";
import { SidebarTree } from "./SidebarTree.jsx";
import "./ui-layout.css";
import "./modern.css";
import "./dark-mode.css";
import "./macos-theme.css";
import supportCode from "./support-wechat.jpg";
const WritingWorkbench = lazy(() =>
  import("./WritingWorkbench.jsx").then((m) => ({ default: m.WritingWorkbench })),
);
const CommandPalette = lazy(() =>
  import("./CommandPalette.jsx").then((m) => ({ default: m.CommandPalette })),
);
const ArticleOverviewCard = lazy(() =>
  import("./ArticleOverviewCard.jsx").then((m) => ({
    default: m.ArticleOverviewCard,
  })),
);
const api = window.paperdesk;
const statusLabels = {
  idle: "待分析",
  running: "正在分析",
  done: "已完成",
  error: "分析失败",
};
const blankStats = {
  total: 0,
  unread: 0,
  reading: 0,
  done: 0,
  starred: 0,
  unclassified: 0,
  annotated: 0,
  incomplete: 0,
  trash: 0,
  folders: [],
  tags: [],
  tagCounts: [],
};
const FILTER_LABELS = {
  unread: "待读文献",
  reading: "在读文献",
  done: "已读文献",
  starred: "重点星标",
  unclassified: "未分类",
  annotated: "有标注与笔记",
  incomplete: "待完成解析",
  recent: "最近阅读",
};
const nextReadingState = (s) =>
  s === "未读" ? "在读" : s === "在读" ? "已读" : "未读";
const displayDate = (s) => new Date(s).toLocaleDateString("zh-CN");
function readableError(value) {
  const text = String(value || "操作失败").replace(
    /^Error invoking remote method '[^']+': Error: /,
    "",
  );
  if (text.includes("Saved credentials could not be decrypted"))
    return "登录记录与当前版本的加密配置不匹配，原记录已保留。请恢复配套的数据目录后重试。";
  return text;
}

function App() {
  const [newFolder, setNewFolder] = useState(null);
  const readLayout = (key, fallback) => {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  };
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
      readLayout("paperdesk-sidebar-collapsed", false),
    ),
    [libraryHidden, setLibraryHidden] = useState(() =>
      readLayout("paperdesk-library-hidden", false),
    ),
    [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  useEffect(() => {
    localStorage.setItem(
      "paperdesk-sidebar-collapsed",
      JSON.stringify(sidebarCollapsed),
    );
    localStorage.setItem(
      "paperdesk-library-hidden",
      JSON.stringify(libraryHidden),
    );
  }, [sidebarCollapsed, libraryHidden]);
  useEffect(() => {
    const resize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  const [chatTarget, setChatTarget] = useState(null),
    [folderManager, setFolderManager] = useState(false),
    [renameFolder, setRenameFolder] = useState(null),
    [classifyIds, setClassifyIds] = useState(null),
    [compareIds, setCompareIds] = useState(null),
    [tagManager, setTagManager] = useState(false),
    [duplicateManager, setDuplicateManager] = useState(false),
    [batchTagOpen, setBatchTagOpen] = useState(false),
    [cmdOpen, setCmdOpen] = useState(false),
    [analysisQueue, setAnalysisQueue] = useState({
      active: false,
      paused: false,
      currentId: "",
      items: [],
    }),
    [paperMenu, setPaperMenu] = useState(null),
    [dragOverTarget, setDragOverTarget] = useState(""),
    [lastDocId, setLastDocId] = useState(() =>
      readLayout("paperdesk-last-doc", ""),
    ),
    [selectedDocs, setSelectedDocs] = useState([]),
    [expandedCards, setExpandedCards] = useState(false);
  const [boot, setBoot] = useState(null),
    [stats, setStats] = useState(blankStats),
    [items, setItems] = useState([]),
    [total, setTotal] = useState(0),
    [doc, setDoc] = useState(null),
    [query, setQuery] = useState(""),
    [folder, setFolder] = useState(""),
    [filter, setFilter] = useState(""),
    [sort, setSort] = useState(() => readLayout("paperdesk-sort", "added_desc")),
    [trash, setTrash] = useState(false),
    [offset, setOffset] = useState(0),
    [selectedTags, setSelectedTags] = useState([]);
  const paperMenuRef = useRef(null);
  const [settings, setSettings] = useState(false),
    [settingsInitialTab, setSettingsInitialTab] = useState("ai"),
    [syncingNow, setSyncingNow] = useState(false),
    [purgeTarget, setPurgeTarget] = useState(null),
    [meta, setMeta] = useState(false),
    [importReport, setImportReport] = useState(null),
    [openingOriginal, setOpeningOriginal] = useState(false),
    [writing, setWriting] = useState(false),
    [toast, setToast] = useState(null),
    [progress, setProgress] = useState(null),
    [activeJobs, setActiveJobs] = useState({}),
    [live, setLive] = useState({}),
    [showPdf, setShowPdf] = useState(false),
    [page, setPage] = useState(1),
    [correction, setCorrection] = useState(null),
    [lightbox, setLightbox] = useState(null),
    [favoriteOnly, setFavoriteOnly] = useState(false),
    [pdfWidth, setPdfWidth] = useState(430),
    [navigationWidth, setNavigationWidth] = useState(() =>
      Math.max(
        240,
        Math.min(
          420,
          Number(readLayout("paperdesk-library-width", 300)) || 300,
        ),
      ),
    ),
    [sidebarWidth, setSidebarWidth] = useState(() =>
      Math.max(
        185,
        Math.min(
          380,
          Number(readLayout("paperdesk-sidebar-width", 242)) || 242,
        ),
      ),
    ),
    [noteOpen, setNoteOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [updateState, setUpdateState] = useState(null);
  const activeSidebarWidth = Math.min(
    sidebarWidth,
    Math.max(185, Math.floor(viewportWidth * 0.32)),
  );
  const libraryWidth = Math.min(
    navigationWidth,
    Math.max(240, Math.floor(viewportWidth * 0.28)),
  );
  useEffect(() => {
    localStorage.setItem(
      "paperdesk-library-width",
      JSON.stringify(navigationWidth),
    );
  }, [navigationWidth]);
  useEffect(() => {
    localStorage.setItem(
      "paperdesk-sidebar-width",
      JSON.stringify(sidebarWidth),
    );
  }, [sidebarWidth]);
  useEffect(() => {
    localStorage.setItem("paperdesk-sort", JSON.stringify(sort));
  }, [sort]);
  useEffect(() => {
    if (!paperMenu) return;
    const onDown = (e) => {
      if (!paperMenuRef.current?.contains(e.target)) setPaperMenu(null);
    };
    const dismiss = () => setPaperMenu(null);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [paperMenu]);
  const selected = useRef(null),
    listOptions = useRef({}),
    refreshSequence = useRef(0);
  selected.current = doc?.id;
  listOptions.current = {
    query,
    tags: selectedTags,
    folder,
    filter,
    sort,
    trash,
    offset,
  };
  const notify = (message, error = false) => setToast({ message, error });
  const execute = async (fn) => {
    try {
      return await fn();
    } catch (e) {
      notify(readableError(e.message), true);
      return undefined;
    }
  };
  const applySyncedUiPrefs = (prefs, { force = false } = {}) => {
    if (!prefs || typeof prefs !== "object") return;
    try {
      if (prefs.uiTheme && (force || !localStorage.getItem("paperdesk-theme"))) {
        localStorage.setItem("paperdesk-theme", prefs.uiTheme);
        window.dispatchEvent(new Event("paperdesk-theme-change"));
      }
      if (prefs.uiFontScale && (force || !localStorage.getItem("paperdesk-font-scale"))) {
        localStorage.setItem("paperdesk-font-scale", String(prefs.uiFontScale));
        window.dispatchEvent(new Event("paperdesk-font-change"));
      }
      if (prefs.uiSummaryMode && (force || !localStorage.getItem("paperdesk-summary-mode"))) {
        localStorage.setItem("paperdesk-summary-mode", prefs.uiSummaryMode);
        window.dispatchEvent(new Event("paperdesk-summary-mode-change"));
      }
    } catch {}
  };
  const refresh = async () => {
    const revision = ++refreshSequence.current;
    const [b, l] = await Promise.all([
      api.bootstrap(),
      api.list(listOptions.current),
    ]);
    if (revision !== refreshSequence.current) return;
    setBoot(b);
    setStats(b.stats);
    setItems(l.items);
    setTotal(l.total);
    applySyncedUiPrefs(b.prefs, { force: false });
  };
  const select = async (id) =>
    execute(async () => {
      const d = await api.get(id);
      setDoc(d);
      setLastDocId(d.id);
      try {
        localStorage.setItem("paperdesk-last-doc", JSON.stringify(d.id));
      } catch {}
      setPage(1);
      setCorrection(null);
      setFavoriteOnly(false);
      setNoteOpen(false);
    });
  const refreshDoc = async () => {
    if (selected.current) {
      const d = await api.get(selected.current);
      if (d.id === selected.current) setDoc(d);
    }
  };
  useEffect(() => {
    execute(refresh);
    let libraryRefreshTimer = null;
    const scheduleLibraryRefresh = () => {
      if (libraryRefreshTimer) return;
      libraryRefreshTimer = setTimeout(() => {
        libraryRefreshTimer = null;
        refresh();
        refreshDoc();
      }, 220);
    };
    const off = api.onEvent((e) => {
      if (e.type === "import") setProgress(e);
      if (e.type === "importDone") {
        if (libraryRefreshTimer) {
          clearTimeout(libraryRefreshTimer);
          libraryRefreshTimer = null;
        }
        setProgress(null);
        refresh();
        if (e.report.added.length) select(e.report.added[0]);
        const r = e.report;
        if (r.duplicates.length || r.errors.length || r.sameName?.length || r.possibleVersions?.length) setImportReport(r);
        notify(
          `导入 ${r.added.length} 篇 · 重复 ${r.duplicates.length} 篇${r.errors.length ? " · 失败 " + r.errors.length + " 篇：" + r.errors.map((x) => x.name + "（" + x.error + "）").join("；") : ""}${r.duplicates.some((d) => d.deleted) ? "。重复文献在回收站中，可恢复" : ""}`,
          !!r.errors.length,
        );
      }
      if (e.type === "library") {
        scheduleLibraryRefresh();
      }
      if (e.type === "syncStatus" && e.status === "done") refreshDoc();
      if (e.type === "configSynced") {
        applySyncedUiPrefs(e.prefs, { force: true });
        if (e.updater) setUpdateState(e.updater);
        refresh();
        notify("已从 WebDAV 同步 AI 模型、加密密钥与界面偏好，立即可用");
      }
      if (e.type === "analysisCheckpoint" && e.id === selected.current)
        refreshDoc();
      if (e.type === "session")
        setBoot((b) => (b ? { ...b, session: e.session } : b));
      if (e.type === "analysisQueue" && e.queue) setAnalysisQueue(e.queue);
      if (e.type === "updateStatus" && e.state) setUpdateState(e.state);
      if (e.type === "analysis") {
        setActiveJobs((j) => ({
          ...j,
          [e.id]:
            e.status === "running" ||
            (e.status === "done" && e.completed < e.total),
        }));
        if (e.id === selected.current) refreshDoc();
        if (e.status !== "running")
          setLive((x) => ({ ...x, [e.figureId]: "" }));
      }
      if (e.type === "delta")
        setLive((x) => ({
          ...x,
          [e.figureId]: ((x[e.figureId] || "") + e.delta).slice(-3000),
        }));
    });
    return () => {
      if (libraryRefreshTimer) clearTimeout(libraryRefreshTimer);
      off?.();
    };
  }, []);
  useEffect(() => {
    const t = setTimeout(() => execute(refresh), 180);
    return () => clearTimeout(t);
  }, [query, folder, filter, sort, trash, offset, JSON.stringify(selectedTags)]);
  useEffect(() => {
    setOffset(0);
    setSelectedDocs([]);
  }, [query, folder, filter, sort, trash, JSON.stringify(selectedTags)]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.error ? 14000 : 5500);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    api.analysisQueueStatus?.().then((q) => q && setAnalysisQueue(q)).catch(() => {});
    api.updaterState?.().then((u) => u && setUpdateState(u)).catch(() => {});
  }, []);
  const removeFigure = (f,removed=true) => execute(async()=>{
    const d=await api.setFigureRemoved(doc.id,f.id,removed);setDoc(d);
    if(lightbox?.id===f.id)setLightbox(null);
    if(correction?.fid===f.id)setCorrection(null);
    if(chatTarget?.figureId===f.id)setChatTarget(null);
    notify(removed?`已移除 ${f.label}，可在“已移除的手动 Figure”中恢复`:`已恢复 ${f.label}`);
    await refresh();
  });
  const importDocs = (kind) => execute(() => api.chooseImport(kind, folder));
  const openChat = (f) =>
    setChatTarget({
      id: doc.id,
      figureId: f.id,
      label: f.label,
      title: doc.title,
    });
  const bulk = (patch) =>
    execute(async () => {
      await api.bulkModify(selectedDocs, patch);
      setSelectedDocs([]);
      await refresh();
      await refreshDoc();
    });
  const openSearchHit = async (hit) => {
    if(hit.target==='writing'){setWriting({projectId:hit.projectId,entityId:hit.entityId});return;}
    const d = await api.get(hit.docId);
    setDoc(d);
    setCorrection(null);
    setFavoriteOnly(false);
    setNoteOpen(hit.target === "note" || hit.target === "annotation");
    if (hit.figureId) {
      const f = d.figures.find((f) => f.id === hit.figureId);
      if (f) {
        if (hit.target === "chat")
          setChatTarget({
            id: d.id,
            figureId: f.id,
            label: f.label,
            title: d.title,
          });
        else
          setLightbox({
            ...f,
            tab: hit.target === "figure-note" ? "notes" : "summary",
          });
      }
    }
    if (hit.target === "body") {
      setPage(hit.page || 1);
      setShowPdf(true);
    }
    if (hit.target === "metadata") setMeta(true);
  };
  const saveDoc = async (patch) =>
    execute(async () => {
      const d = await api.update(doc.id, patch);
      setDoc(d);
      return d;
    });
  const saveFigure = async (fid, patch) =>
    execute(async () => {
      const d = await api.updateFigure(doc.id, fid, patch);
      setDoc(d);
      return d;
    });
  const analyze = async (fid) => {
    const id = doc.id;
    setActiveJobs((j) => ({ ...j, [id]: true }));
    await execute(() => api.analyze(id, fid));
    setActiveJobs((j) => ({ ...j, [id]: false }));
    if (selected.current === id) await refreshDoc();
  };
  const exportDoc = (format) =>
    execute(async () => {
      const result = await api.exportReport(doc.id, format);
      if (result) notify("报告已导出：" + result);
    });
  const dragResize = (e, setter, start, min, max, invert = false) => {
    const origin = e.clientX;
    const move = (ev) =>
      setter(
        Math.min(
          max,
          Math.max(min, start + (ev.clientX - origin) * (invert ? -1 : 1)),
        ),
      );
    const stop = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", stop);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "col-resize";
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", stop);
  };
  const scope = (f = "", t = false, fol = "", { keepTags = false } = {}) => {
    setFilter(f);
    setTrash(t);
    setFolder(fol);
    if (!keepTags) setSelectedTags([]);
  };
  const toggleTag = (t) => {
    setTrash(false);
    setQuery("");
    setSelectedTags((prev) =>
      prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t],
    );
  };
  const moveDocsToFolder = (targetFolder, ids) =>
    execute(async () => {
      if (!Array.isArray(ids) || !ids.length) return;
      await api.bulkModify(ids, { folder: targetFolder });
      setSelectedDocs([]);
      await refresh();
      await refreshDoc();
      notify(
        targetFolder
          ? `已将 ${ids.length} 篇文献移至“${targetFolder}”`
          : `已将 ${ids.length} 篇文献移至未分类`,
      );
    });
  const moveDocsToTrash = (ids) =>
    execute(async () => {
      if (!Array.isArray(ids) || !ids.length) return;
      await api.bulkModify(ids, { deleted: true });
      setSelectedDocs([]);
      await refresh();
      await refreshDoc();
      notify(`已将 ${ids.length} 篇文献移入回收站`);
    });
  const exportBibAction = (ids, format) =>
    execute(async () => {
      if (!ids.length || !format) return;
      const res = await api.exportBibliography(ids, format);
      if (!res) return;
      if (format === "bibtex-copy")
        notify(`已复制 ${res.count} 篇文献的 BibTeX 引用`);
      else if (format === "citation-copy")
        notify(`已复制 ${res.count} 篇文献的引用文本`);
      else if (res.filePath) notify(`书目已导出：${res.filePath}`);
    });
  const enrichBatchAction = (ids) =>
    execute(async () => {
      if (!ids.length) return;
      notify(`正在为 ${ids.length} 篇文献联网补全期刊与作者信息…`);
      const res = await api.enrichMetadataBatch(ids);
      await refresh();
      await refreshDoc();
      notify(
        `元数据补全完成：更新 ${res.updated} 篇${res.skipped ? ` · 无需更新 ${res.skipped} 篇` : ""}${res.failed ? ` · 未匹配 ${res.failed} 篇` : ""}`,
      );
    });
  const displayItems = useMemo(() => {
    if (!items.length) return [];
    const byId = new Set(items.map((d) => d.id));
    const childrenByParent = new Map();
    for (const d of items) {
      if (d.parentId && byId.has(d.parentId)) {
        if (!childrenByParent.has(d.parentId))
          childrenByParent.set(d.parentId, []);
        childrenByParent.get(d.parentId).push(d);
      }
    }
    const out = [];
    for (const d of items) {
      if (d.parentId && byId.has(d.parentId)) continue;
      out.push({ ...d, _isChildSupplement: false });
      const kids = childrenByParent.get(d.id);
      if (kids) {
        for (const kid of kids) out.push({ ...kid, _isChildSupplement: true });
      }
    }
    return out;
  }, [items]);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
        return;
      }
      if (e.key === "Escape") {
        setCmdOpen(false);
        setLightbox(null);
        setSettings(false);
        setMeta(false);
        setWriting(false);
        setCorrection(null);
        setRenameFolder(null);
        setPaperMenu(null);
        setTagManager(false);
        setDuplicateManager(false);
        setBatchTagOpen(false);
        return;
      }
      const tag = (e.target?.tagName || "").toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        e.target?.isContentEditable ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        cmdOpen ||
        lightbox ||
        writing ||
        settings ||
        meta ||
        tagManager ||
        duplicateManager ||
        batchTagOpen ||
        classifyIds ||
        compareIds
      )
        return;
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && displayItems.length) {
        e.preventDefault();
        const curIdx = displayItems.findIndex((x) => x.id === selected.current);
        const nextIdx =
          e.key === "ArrowDown"
            ? Math.min(displayItems.length - 1, curIdx + 1)
            : Math.max(0, curIdx <= 0 ? 0 : curIdx - 1);
        if (displayItems[nextIdx]) select(displayItems[nextIdx].id);
        return;
      }
      if (!selected.current || !doc) return;
      const k = e.key.toLowerCase();
      if (k === "o") {
        e.preventDefault();
        execute(() => api.openOriginal(doc.id));
      } else if (k === "s") {
        e.preventDefault();
        saveDoc({ starred: !doc.starred });
      } else if (k === "1" || k === "2" || k === "3") {
        e.preventDefault();
        const st = k === "1" ? "未读" : k === "2" ? "在读" : "已读";
        saveDoc({ state: st });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    cmdOpen,
    lightbox,
    writing,
    settings,
    meta,
    tagManager,
    duplicateManager,
    batchTagOpen,
    classifyIds,
    compareIds,
    displayItems,
    doc,
  ]);
  const drop = (e) => {
    e.preventDefault();
    if (e.dataTransfer.types.includes("application/x-paperdesk-docs")) return;
    const files = Array.from(e.dataTransfer.files || []);
    if (!files.length) return;
    execute(() =>
      api.importFiles(
        files.map((f) => api.filePath(f)),
        folder,
      ),
    );
  };
  const completed = doc?.figures.filter((f) => f.summary).length || 0;
  return (
    <div
      className={"workbench " + (sidebarCollapsed ? "sidebar-collapsed" : "")}
      onDragOver={(e) => e.preventDefault()}
      onDrop={drop}
    >
      {createPortal(
        <div
          className="mac-traffic-lights"
          role="group"
          aria-label="窗口控制"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="mac-light minimize"
            title="最小化"
            aria-label="最小化"
            onClick={() => api.windowControl?.("minimize")}
          />
          <button
            type="button"
            className="mac-light maximize"
            title="最大化 / 还原"
            aria-label="最大化或还原"
            onClick={() => api.windowControl?.("maximize")}
          />
          <button
            type="button"
            className="mac-light close"
            title="关闭窗口"
            aria-label="关闭窗口"
            onClick={() => api.windowControl?.("close")}
          />
        </div>,
        document.body,
      )}
      <aside
        className="sidebar"
        aria-label="工作空间导航"
        style={sidebarCollapsed ? undefined : { width: activeSidebarWidth }}
      >
        <div className="sidebar-heading">
          <div className="brand">
            <span className="brand-mark">
              <BookOpen size={23} />
            </span>
            <div className="brand-word">
              PaperDesk<small>你的研究，从读懂开始</small>
            </div>
          </div>
          <button
            className="sidebar-toggle"
            title={sidebarCollapsed ? "展开导航" : "收起导航"}
            aria-label={sidebarCollapsed ? "展开导航" : "收起导航"}
            onClick={() => setSidebarCollapsed((v) => !v)}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen size={17} />
            ) : (
              <PanelLeftClose size={17} />
            )}
          </button>
        </div>
        <div
          className="sidebar-scroll"
          tabIndex={0}
          aria-label="导航与分类滚动区"
        >
          <div className="nav-label">工作空间</div>
          <button
            className={
              "nav-item " +
              (!trash && !folder && !filter && !selectedTags.length
                ? "selected"
                : "")
            }
            title="全部文献"
            aria-label="全部文献"
            onClick={() => scope()}
          >
            <Library size={18} />
            <span className="nav-text">全部文献</span>
            <span className="nav-count">{stats.total}</span>
          </button>
          <button
            className={"nav-item " + (filter === "unread" ? "selected" : "")}
            title="待读文献"
            aria-label="待读文献"
            onClick={() => scope("unread", false, folder, { keepTags: true })}
          >
            <BookOpen size={18} />
            <span className="nav-text">待读文献</span>
            {stats.unread > 0 && (
              <span className="nav-count">{stats.unread}</span>
            )}
          </button>
          <button
            className={"nav-item " + (filter === "reading" ? "selected" : "")}
            title="在读文献"
            aria-label="在读文献"
            onClick={() => scope("reading", false, folder, { keepTags: true })}
          >
            <BookMarked size={18} />
            <span className="nav-text">在读文献</span>
            {stats.reading > 0 && (
              <span className="nav-count">{stats.reading}</span>
            )}
          </button>
          <button
            className={"nav-item " + (filter === "done" ? "selected" : "")}
            title="已读文献"
            aria-label="已读文献"
            onClick={() => scope("done", false, folder, { keepTags: true })}
          >
            <CheckCircle2 size={18} />
            <span className="nav-text">已读文献</span>
            {stats.done > 0 && <span className="nav-count">{stats.done}</span>}
          </button>
          <button
            className="nav-item"
            title="文章写作"
            aria-label="文章写作"
            onClick={() => setWriting(true)}
          >
            <SquarePen size={18} />
            <span className="nav-text">文章写作</span>
          </button>
          {sidebarCollapsed ? (
            <button
              className="nav-item"
              title="展开分类目录"
              aria-label="展开分类目录"
              onClick={() => setSidebarCollapsed(false)}
            >
              <FolderOpen size={18} />
            </button>
          ) : (
            <>
              <details className="sidebar-smart" open>
                <summary className="nav-label smart-label">智能视图</summary>
                <div className="smart-nav-list">
                  <button
                    className={
                      "nav-item compact " +
                      (filter === "starred" ? "selected" : "")
                    }
                    title="重点星标文献"
                    onClick={() =>
                      scope("starred", false, folder, { keepTags: true })
                    }
                  >
                    <Star size={15} />
                    <span className="nav-text">重点星标</span>
                    {stats.starred > 0 && (
                      <span className="nav-count">{stats.starred}</span>
                    )}
                  </button>
                  <button
                    className={
                      "nav-item compact " +
                      (filter === "unclassified" ? "selected " : "") +
                      (dragOverTarget === "__unclassified__" ? "drag-over" : "")
                    }
                    title="未归入分类的文献（可将文献拖至此处移出分类）"
                    onClick={() =>
                      scope("unclassified", false, "", { keepTags: true })
                    }
                    onDragOver={(e) => {
                      if (
                        e.dataTransfer.types.includes(
                          "application/x-paperdesk-docs",
                        )
                      ) {
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = "move";
                        setDragOverTarget("__unclassified__");
                      }
                    }}
                    onDragLeave={() => setDragOverTarget("")}
                    onDrop={(e) => {
                      if (
                        !e.dataTransfer.types.includes(
                          "application/x-paperdesk-docs",
                        )
                      )
                        return;
                      e.preventDefault();
                      e.stopPropagation();
                      setDragOverTarget("");
                      try {
                        const ids = JSON.parse(
                          e.dataTransfer.getData(
                            "application/x-paperdesk-docs",
                          ) || "[]",
                        );
                        moveDocsToFolder("", ids);
                      } catch {}
                    }}
                  >
                    <Inbox size={15} />
                    <span className="nav-text">未分类</span>
                    {stats.unclassified > 0 && (
                      <span className="nav-count">{stats.unclassified}</span>
                    )}
                  </button>
                  <button
                    className={
                      "nav-item compact " +
                      (filter === "annotated" ? "selected" : "")
                    }
                    title="包含 PDF 荧光笔标注或阅读笔记的文献"
                    onClick={() =>
                      scope("annotated", false, folder, { keepTags: true })
                    }
                  >
                    <Highlighter size={15} />
                    <span className="nav-text">有标注/笔记</span>
                    {stats.annotated > 0 && (
                      <span className="nav-count">{stats.annotated}</span>
                    )}
                  </button>
                  <button
                    className={
                      "nav-item compact " +
                      (filter === "incomplete" ? "selected" : "")
                    }
                    title="尚有未解析图表或中断草稿的文献"
                    onClick={() =>
                      scope("incomplete", false, folder, { keepTags: true })
                    }
                  >
                    <Sparkles size={15} />
                    <span className="nav-text">待完成解析</span>
                    {stats.incomplete > 0 && (
                      <span className="nav-count">{stats.incomplete}</span>
                    )}
                  </button>
                  <button
                    className={
                      "nav-item compact " +
                      (filter === "recent" ? "selected" : "")
                    }
                    title="按最近打开时间排序的文献"
                    onClick={() =>
                      scope("recent", false, folder, { keepTags: true })
                    }
                  >
                    <Clock size={15} />
                    <span className="nav-text">最近阅读</span>
                  </button>
                </div>
              </details>
              <div className="nav-label folder-label">
                <span>我的分类</span>
                <div>
                  <button
                    title="管理分类与子分类"
                    aria-label="管理分类与子分类"
                    onClick={() => setFolderManager(true)}
                  >
                    <Settings size={14} />
                  </button>
                  <button title="新建分类" onClick={() => setNewFolder("")}>
                    <Plus size={17} />
                  </button>
                </div>
              </div>
              <SidebarTree
                folders={stats.folders}
                selected={folder}
                onSelect={(path) =>
                  scope(
                    filter === "unclassified" ? "" : filter,
                    false,
                    folder === path ? "" : path,
                    { keepTags: true },
                  )
                }
                onRename={setRenameFolder}
                onManage={setFolderManager}
                onNewChild={(path) => setNewFolder(path + "/")}
                onDropDocs={moveDocsToFolder}
              />
              {!!(stats.tagCounts?.length || stats.tags.length) && (
                <details className="sidebar-tags" open={selectedTags.length > 0}>
                  <summary>
                    <span>
                      标签 <em>{stats.tags.length}</em>
                    </span>
                    <button
                      type="button"
                      className="tag-manage-trigger"
                      title="管理、重命名与合并标签"
                      aria-label="管理标签"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setTagManager(true);
                      }}
                    >
                      <Settings size={13} />
                    </button>
                  </summary>
                  <div className="tag-cloud">
                    {(stats.tagCounts?.length
                      ? stats.tagCounts
                      : stats.tags.map((t) => ({ tag: t, n: 0 }))
                    ).map(({ tag: t, n }) => (
                      <button
                        className={selectedTags.includes(t) ? "active" : ""}
                        key={t}
                        title={`${t}${n ? ` (${n} 篇)` : ""} · 可多选组合筛选`}
                        onClick={() => toggleTag(t)}
                      >
                        #{t}
                        {n > 0 && <small>{n}</small>}
                      </button>
                    ))}
                  </div>
                </details>
              )}
            </>
          )}
        </div>
        <div className="sidebar-bottom">
          <small className="author-signature" title="PaperDesk · Peng Xia">by Peng Xia</small>
          <div className="local-badge" title="PDF、图解、笔记和对话保存在本机">
            <span className="online-dot" />
            <span>资料保存在本机</span>
            <ShieldCheck size={13} />
          </div>
          <button
            className={
              "nav-item " +
              (trash ? "selected " : "") +
              (dragOverTarget === "__trash__" ? "drag-over" : "")
            }
            title="回收站（可将文献拖至此处移入回收站）"
            aria-label="回收站"
            onClick={() => scope("", true)}
            onDragOver={(e) => {
              if (
                e.dataTransfer.types.includes("application/x-paperdesk-docs")
              ) {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = "move";
                setDragOverTarget("__trash__");
              }
            }}
            onDragLeave={() => setDragOverTarget("")}
            onDrop={(e) => {
              if (
                !e.dataTransfer.types.includes("application/x-paperdesk-docs")
              )
                return;
              e.preventDefault();
              e.stopPropagation();
              setDragOverTarget("");
              try {
                const ids = JSON.parse(
                  e.dataTransfer.getData("application/x-paperdesk-docs") || "[]",
                );
                moveDocsToTrash(ids);
              } catch {}
            }}
          >
            <Trash2 size={17} />
            <span className="nav-text">回收站</span>
            <span className="nav-count">{stats.trash}</span>
          </button>
          <button
            className="nav-item"
            title="设置与 AI 接入"
            aria-label="设置与 AI 接入"
            onClick={() => setSettings(true)}
          >
            <Settings size={17} />
            <span className="nav-text">设置与 AI 接入</span>
          </button>
        </div>
      </aside>
      {!sidebarCollapsed && (
        <div
          className="resize-handle sidebar-resize-handle"
          role="separator"
          aria-label="调整左侧分类栏宽度"
          aria-orientation="vertical"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              setSidebarWidth((w) =>
                Math.max(
                  185,
                  Math.min(380, w + (e.key === "ArrowLeft" ? -16 : 16)),
                ),
              );
            }
          }}
          onPointerDown={(e) =>
            dragResize(e, setSidebarWidth, activeSidebarWidth, 185, 380)
          }
        />
      )}
      {!libraryHidden && (
        <>
          <section
            className="library-pane"
            aria-label="文献列表"
            style={{ width: libraryWidth }}
          >
            <div className="library-heading">
              <div>
                <span className="eyebrow">YOUR LIBRARY</span>
                <h2 title={folder || FILTER_LABELS[filter] || "文献库"}>
                  {trash
                    ? "回收站"
                    : folder.split("/").at(-1) ||
                      FILTER_LABELS[filter] ||
                      "文献库"}
                </h2>
              </div>
              <button
                className="icon-button add-round"
                title="导入 PDF"
                onClick={() => importDocs("files")}
              >
                <Plus size={20} />
              </button>
            </div>
            <div className="search">
              <Search size={16} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索正文、图解、标注、期刊、笔记…"
              />
              {query && (
                <button onClick={() => setQuery("")}>
                  <X size={13} />
                </button>
              )}
            </div>
            {!trash && (folder || filter || selectedTags.length > 0) && (
              <div className="active-filter-chips" aria-label="当前组合筛选条件">
                {folder && (
                  <button
                    type="button"
                    className="filter-chip"
                    onClick={() => setFolder("")}
                    title={"取消分类筛选：" + folder}
                  >
                    <FolderOpen size={11} />
                    <span>{folder.split("/").at(-1)}</span>
                    <X size={11} />
                  </button>
                )}
                {filter && (
                  <button
                    type="button"
                    className="filter-chip"
                    onClick={() => setFilter("")}
                    title={"取消状态/视图筛选：" + FILTER_LABELS[filter]}
                  >
                    <span>{FILTER_LABELS[filter]}</span>
                    <X size={11} />
                  </button>
                )}
                {selectedTags.map((t) => (
                  <button
                    type="button"
                    className="filter-chip tag-chip"
                    key={t}
                    onClick={() => toggleTag(t)}
                    title={"取消标签筛选：#" + t}
                  >
                    <span>#{t}</span>
                    <X size={11} />
                  </button>
                ))}
                {(folder ? 1 : 0) + (filter ? 1 : 0) + selectedTags.length > 1 && (
                  <button
                    type="button"
                    className="filter-chip-clear"
                    onClick={() => scope()}
                  >
                    清除全部
                  </button>
                )}
              </div>
            )}
            <div className="list-caption">
              <span>{total} 篇文献</span>
              <div className="list-caption-actions">
                {!trash && (
                  <select
                    className="sort-select"
                    aria-label="文献排序方式"
                    title="文献排序方式"
                    value={sort}
                    onChange={(e) => setSort(e.target.value)}
                  >
                    <option value="added_desc">最新导入</option>
                    <option value="recent_desc">最近阅读</option>
                    <option value="year_desc">发表年份 ↓</option>
                    <option value="year_asc">发表年份 ↑</option>
                    <option value="progress_desc">解析进度 ↓</option>
                    <option value="title_asc">标题 A–Z</option>
                  </select>
                )}
                <button
                  title="扫描重复文献并无损合并"
                  aria-label="扫描重复文献"
                  onClick={() => setDuplicateManager(true)}
                >
                  <GitMerge size={14} />
                </button>
                <button title="导入文件夹" onClick={() => importDocs("folder")}>
                  <FolderOpen size={15} />
                </button>
              </div>
            </div>
            {!query && !trash && !!items.length && (
              <div className="batch-tools">
                <label>
                  <input
                    type="checkbox"
                    aria-label="全选当前页"
                    checked={items.every((d) => selectedDocs.includes(d.id))}
                    onChange={(e) =>
                      setSelectedDocs(
                        e.target.checked ? items.map((d) => d.id) : [],
                      )
                    }
                  />
                  全选
                </label>
                <span>已选 {selectedDocs.length}</span>
                {!!selectedDocs.length && (
                  <>
                    <select
                      aria-label="批量阅读状态"
                      value=""
                      onChange={(e) => bulk({ state: e.target.value })}
                    >
                      <option value="" disabled>
                        标记状态
                      </option>
                      {["未读", "在读", "已读"].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                    <select
                      aria-label="批量归类"
                      value=""
                      onChange={(e) =>
                        bulk({
                          folder:
                            e.target.value === "__none__" ? "" : e.target.value,
                        })
                      }
                    >
                      <option value="" disabled>
                        移至分类
                      </option>
                      <option value="__none__">未分类</option>
                      {stats.folders.map((f) => (
                        <option key={f.folder}>{f.folder}</option>
                      ))}
                    </select>
                    <button onClick={() => setBatchTagOpen(true)}>
                      批量标签
                    </button>
                    <select
                      aria-label="导出所选文献书目"
                      value=""
                      onChange={(e) => {
                        const fmt = e.target.value;
                        e.target.value = "";
                        exportBibAction([...selectedDocs], fmt);
                      }}
                    >
                      <option value="" disabled>
                        导出书目
                      </option>
                      <option value="citation-copy">复制引用文本</option>
                      <option value="bibtex-copy">复制 BibTeX</option>
                      <option value="bib">导出 .bib 文件</option>
                      <option value="ris">导出 .ris（Zotero/EndNote）</option>
                    </select>
                    <button
                      title="按 DOI/标题批量联网补全期刊、作者与年份"
                      onClick={() => enrichBatchAction([...selectedDocs])}
                    >
                      DOI 补全
                    </button>
                    <button
                      title="将所选文献加入后台顺序解析队列"
                      onClick={() =>
                        execute(async () => {
                          const r = await api.enqueueAnalysis([...selectedDocs]);
                          setSelectedDocs([]);
                          notify(`已将 ${r.added} 篇文献加入后台解析队列`);
                        })
                      }
                    >
                      批量解析
                    </button>
                    <button onClick={() => setClassifyIds([...selectedDocs])}>
                      AI 归类
                    </button>
                    <button
                      disabled={selectedDocs.length > 20}
                      title="对选中的 1–20 篇文献进行横向对比和综合提问"
                      onClick={() => setCompareIds([...selectedDocs])}
                    >
                      AI 跨文献问答
                    </button>
                    <button
                      className="batch-danger"
                      title="将所选文献移入回收站"
                      onClick={() => moveDocsToTrash([...selectedDocs])}
                    >
                      移入回收站
                    </button>
                    <button onClick={() => setSelectedDocs([])}>
                      取消选择
                    </button>
                  </>
                )}
              </div>
            )}
            {query ? (
              <SearchResults
                query={query}
                options={{ folder, filter, tags: selectedTags, trash }}
                onSelect={(hit) => execute(() => openSearchHit(hit))}
              />
            ) : (
              <div className="paper-list">
                {displayItems.map((d) => (
                  <div
                    key={d.id}
                    role="button"
                    tabIndex={0}
                    draggable={!trash}
                    onDragStart={(e) => {
                      if (trash) return;
                      const ids = selectedDocs.includes(d.id)
                        ? selectedDocs
                        : [d.id];
                      e.dataTransfer.setData(
                        "application/x-paperdesk-docs",
                        JSON.stringify(ids),
                      );
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setPaperMenu({
                        doc: d,
                        x: Math.max(8, Math.min(window.innerWidth - 224, e.clientX)),
                        y: Math.max(8, Math.min(window.innerHeight - 360, e.clientY)),
                      });
                    }}
                    className={
                      "paper-row " +
                      (doc?.id === d.id ? "active " : "") +
                      (d._isChildSupplement ? "paper-row-supplement" : "")
                    }
                    onClick={() => select(d.id)}
                    onKeyDown={(e) => {
                      if (
                        e.target === e.currentTarget &&
                        (e.key === "Enter" || e.key === " ")
                      ) {
                        e.preventDefault();
                        select(d.id);
                      }
                    }}
                  >
                    <div className="paper-row-top">
                      {!trash && (
                        <input
                          type="checkbox"
                          aria-label={"选择 " + d.title}
                          checked={selectedDocs.includes(d.id)}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) =>
                            setSelectedDocs((ids) =>
                              e.target.checked
                                ? [...ids, d.id]
                                : ids.filter((id) => id !== d.id),
                            )
                          }
                        />
                      )}
                      <span
                        className={
                          "read-dot " +
                          (d.state === "已读"
                            ? "read"
                            : d.state === "在读"
                              ? "reading"
                              : "")
                        }
                        title={d.state}
                      />
                      {!trash && (
                        <button
                          type="button"
                          className={
                            "paper-star-btn " + (d.starred ? "starred" : "")
                          }
                          title={d.starred ? "取消星标" : "设为重点星标"}
                          aria-label={d.starred ? "取消星标" : "设为重点星标"}
                          onClick={(e) => {
                            e.stopPropagation();
                            execute(async () => {
                              await api.update(d.id, { starred: !d.starred });
                              await refresh();
                              if (doc?.id === d.id) await refreshDoc();
                            });
                          }}
                        >
                          <Star
                            size={12}
                            fill={d.starred ? "currentColor" : "none"}
                          />
                        </button>
                      )}
                      <span>{d.year || "年份待补充"}</span>
                      {d.journal && (
                        <span className="paper-journal" title={d.journal}>
                          {d.journal}
                        </span>
                      )}
                      <span className="paper-fig-count">
                        {d.figureCount} Figs
                      </span>
                    </div>
                    <h3 title={d.title}>
                      {d.parentId && (
                        <span className="supplement-pill" title="已关联主论文的补充材料">
                          <Paperclip size={10} />
                          补充
                        </span>
                      )}
                      {d.title}
                    </h3>
                    <p title={d.authors || d.filename}>
                      {d.authors || d.filename}
                    </p>
                    <div className="paper-row-bottom">
                      <span
                        className="paper-folder"
                        title={d.folder || "未分类"}
                      >
                        {d.folder?.split("/").at(-1) || "未分类"}
                      </span>
                      {d.supplementCount > 0 && (
                        <span
                          className="paper-sup-badge"
                          title={`已关联 ${d.supplementCount} 份补充材料`}
                        >
                          <Paperclip size={10} />+{d.supplementCount}
                        </span>
                      )}
                      {d.annotationCount > 0 && (
                        <span
                          className="paper-ann-badge"
                          title={`${d.annotationCount} 处 PDF 荧光笔标注/译文`}
                        >
                          <Highlighter size={10} />
                          {d.annotationCount}
                        </span>
                      )}
                      {!trash && (
                        <button
                          className={
                            "quick-read " +
                            (d.state === "在读"
                              ? "state-reading"
                              : d.state === "已读"
                                ? "state-done"
                                : "")
                          }
                          title="点击切换：未读 → 在读 → 已读"
                          onClick={(e) => {
                            e.stopPropagation();
                            execute(async () => {
                              await api.bulkModify([d.id], {
                                state: nextReadingState(d.state),
                              });
                              await refreshDoc();
                            });
                          }}
                        >
                          {d.state}
                        </button>
                      )}
                      {d.completedCount > 0 && (
                        <span className="generated">
                          <Sparkles size={11} />
                          {d.completedCount}/{d.figureCount}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
                {!items.length && (
                  <div className="list-empty">
                    <FileText size={32} />
                    <p>
                      {query || selectedTags.length || filter
                        ? "没有找到匹配文献"
                        : trash
                          ? "回收站是空的"
                          : "这里是你的研究书架"}
                    </p>
                    <small>
                      {query || selectedTags.length || filter
                        ? "调整筛选条件或换个关键词试试"
                        : "导入 PDF 后开始整理与阅读"}
                    </small>
                  </div>
                )}
              </div>
            )}
            <div className="library-footer">
              <span>
                {total
                  ? `${offset + 1}–${Math.min(offset + items.length, total)} / ${total}`
                  : "PDF · 本地资料库"}
              </span>
              <div>
                <button
                  aria-label="上一批文献"
                  disabled={!offset}
                  onClick={() => setOffset(Math.max(0, offset - 120))}
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  aria-label="下一批文献"
                  disabled={offset + 120 >= total}
                  onClick={() => setOffset(offset + 120)}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </section>
          <div
            className="resize-handle"
            role="separator"
            aria-label="调整文献列表宽度"
            aria-orientation="vertical"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                e.preventDefault();
                setNavigationWidth((w) =>
                  Math.max(
                    240,
                    Math.min(420, w + (e.key === "ArrowLeft" ? -16 : 16)),
                  ),
                );
              }
            }}
            onPointerDown={(e) =>
              dragResize(e, setNavigationWidth, libraryWidth, 240, 420)
            }
          />
        </>
      )}
      <main className="main-pane">
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="pane-toggle"
              title={libraryHidden ? "展开文献列表" : "收起文献列表"}
              aria-label={libraryHidden ? "展开文献列表" : "收起文献列表"}
              onClick={() => setLibraryHidden((v) => !v)}
            >
              {libraryHidden ? (
                <PanelLeftOpen size={18} />
              ) : (
                <PanelLeftClose size={18} />
              )}
            </button>
            <span>工作空间</span>
            <ChevronRight size={13} />
            <strong>{doc ? "文献阅读" : "研究概览"}</strong>
          </div>
          <div className="topbar-actions">
            <FontControls />
            <button onClick={() => importDocs("files")}>
              <Upload size={15} />
              导入文献
            </button>
            {(boot?.sync?.enabled || boot?.sync?.conflicts > 0) && (
              <button
                className="connection-status"
                title={
                  boot?.sync?.conflicts > 0
                    ? `存在 ${boot.sync.conflicts} 个同步冲突，点击处理`
                    : "立即执行多端 WebDAV 同步"
                }
                disabled={syncingNow}
                onClick={() => {
                  if (boot?.sync?.conflicts > 0 || !boot?.sync?.enabled) {
                    setSettingsInitialTab("sync");
                    setSettings(true);
                    return;
                  }
                  setSyncingNow(true);
                  execute(async () => {
                    const r = await api.syncNow();
                    await refresh();
                    await refreshDoc();
                    notify(
                      `同步完成：上传 ${r.uploaded} · 接收 ${r.downloaded}${r.merged ? ` · 自动合并 ${r.merged}` : ""}${r.conflicts ? ` · 冲突 ${r.conflicts}` : ""}`,
                    );
                  }).finally(() => setSyncingNow(false));
                }}
              >
                {syncingNow ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <span
                    className={
                      "online-dot " + (boot?.sync?.conflicts > 0 ? "offline" : "")
                    }
                  />
                )}
                {syncingNow
                  ? "同步中…"
                  : boot?.sync?.conflicts > 0
                    ? `同步冲突 (${boot.sync.conflicts})`
                    : "立即同步"}
              </button>
            )}
            <button
              className="connection-status"
              onClick={() => {
                setSettingsInitialTab("ai");
                setSettings(true);
              }}
            >
              <span
                className={
                  "online-dot " +
                  (boot?.ai?.provider === "chatgpt"
                    ? boot?.session?.sharing
                      ? ""
                      : "offline"
                    : boot?.ai?.hasKey
                      ? ""
                      : "offline")
                }
              />
              {boot?.ai?.provider === "chatgpt"
                ? boot?.session?.sharing
                  ? "ChatGPT 已连接"
                  : "连接 AI"
                : boot?.ai?.provider === "deepseek"
                  ? boot?.ai?.hasDeepseekKey
                    ? `DeepSeek${boot?.ai?.model ? " · " + boot.ai.model : ""}`
                    : "配置 DeepSeek"
                  : "API 接入"}
            </button>
          </div>
        </header>
        {progress && (
          <div className="progress-banner">
            <Loader2 size={16} className="spin" />
            正在解析 {progress.current}/{progress.total} · {progress.name}
            <span>解析在本机完成</span>
          </div>
        )}
        {analysisQueue.items.length > 0 && (
          <div className="queue-banner" role="status">
            {analysisQueue.active && !analysisQueue.paused ? (
              <Loader2 size={14} className="spin" />
            ) : (
              <Sparkles size={14} />
            )}
            <span className="queue-summary">
              后台解析队列：已完成{" "}
              {analysisQueue.items.filter((x) => x.status === "done").length}/
              {analysisQueue.items.length}
              {(() => {
                const cur = analysisQueue.items.find((x) => x.status === "running");
                return cur ? ` · 正在解析《${cur.title}》` : analysisQueue.paused ? " · 已暂停" : " · 队列已结束";
              })()}
            </span>
            <div className="queue-actions">
              {analysisQueue.items.some((x) => x.status === "pending" || x.status === "running") ? (
                <>
                  <button
                    type="button"
                    className="secondary small"
                    onClick={() =>
                      execute(() =>
                        api.controlAnalysisQueue(
                          analysisQueue.paused ? "resume" : "pause",
                        ),
                      )
                    }
                  >
                    {analysisQueue.paused ? "继续" : "暂停"}
                  </button>
                  {analysisQueue.currentId && (
                    <button
                      type="button"
                      className="secondary small"
                      onClick={() => execute(() => api.controlAnalysisQueue("skip"))}
                    >
                      跳过当前
                    </button>
                  )}
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => execute(() => api.controlAnalysisQueue("cancel"))}
                  >
                    停止队列
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="text-link"
                  onClick={() => execute(() => api.controlAnalysisQueue("clear"))}
                >
                  清除记录
                </button>
              )}
            </div>
          </div>
        )}
        {!doc ? (
          <div className="welcome">
            <div className="welcome-symbol">
              <BookOpen size={38} />
              <span>
                <Sparkles size={16} />
              </span>
            </div>
            <span className="eyebrow">A QUIETER SPACE FOR RESEARCH</span>
            <h1>
              {stats.total ? (
                <>
                  继续你的
                  <br />
                  <i>研究与阅读。</i>
                </>
              ) : (
                <>
                  把文献读成
                  <br />
                  <i>自己的理解。</i>
                </>
              )}
            </h1>
            <p>
              {stats.total
                ? "从文献列表选择一篇文章，开始逐图阅读。"
                : "从一篇论文、一张 Figure 开始。"}
              <br />
              整理原文与图表，让每一次阅读都有迹可循。
            </p>
            <div className="welcome-buttons">
              <button
                className="primary"
                onClick={() => {
                  if (stats.total && items.length) {
                    const last = items.find((x) => x.id === lastDocId);
                    select(last ? last.id : items[0].id);
                  } else {
                    importDocs("files");
                  }
                }}
              >
                <Plus size={18} />
                {stats.total
                  ? items.length
                    ? items.some((x) => x.id === lastDocId)
                      ? "继续上次阅读"
                      : "开始阅读"
                    : "导入文献"
                  : "导入第一篇文献"}
              </button>
              <button
                className="secondary"
                onClick={() => importDocs("folder")}
              >
                <FolderOpen size={17} />
                导入文件夹
              </button>
            </div>
            <div className="drop-hint">也可以将 PDF 或文件夹拖入窗口</div>
            <div className="welcome-features">
              <div>
                <span>01</span>
                <Layers size={22} />
                <h3>按图读懂论文</h3>
                <p>
                  完整原图与逐图解读
                  <br />
                  放在一起，思路更清楚
                </p>
              </div>
              <div>
                <span>02</span>
                <NotebookPen size={22} />
                <h3>留住你的思考</h3>
                <p>
                  图表笔记与原文依据
                  <br />
                  随时回看，持续积累
                </p>
              </div>
              <div>
                <span>03</span>
                <HardDrive size={22} />
                <h3>属于你的文献库</h3>
                <p>
                  本地保存，分类管理
                  <br />
                  离线也能继续阅读
                </p>
              </div>
            </div>
            <div className="welcome-bottom">
              <ShieldCheck size={14} />
              只有主动分析时，相关图文才会发送给你选择的 AI 服务
            </div>
          </div>
        ) : (
          <div className="reading-layout compact-reading">
            <div className="reading-main">
              <div className="article-heading">
                <div className="article-kicker">
                  <span className="article-type">RESEARCH ARTICLE</span>
                  {doc.journal && (
                    <span className="article-journal">{doc.journal}</span>
                  )}
                  <span>{doc.year || "年份待补充"}</span>
                  <span>{doc.pageCount} 页</span>
                  {doc.scanned && (
                    <span className="warning-text">扫描 PDF · 可手动框图</span>
                  )}
                </div>
                <h1>{doc.title}</h1>
                <details className="article-details">
                  <summary>文献信息、作者与 DOI</summary>
                  <p className="authors">
                    {doc.authors || "作者信息待补充"}
                    <button title="编辑文献信息" onClick={() => setMeta(true)}>
                      <SquarePen size={14} />
                    </button>
                  </p>
                  <div className="article-meta">
                    {doc.doi && <span>DOI: {doc.doi}</span>}
                    {doc.tags.map((t) => (
                      <span className="tag" key={t}>
                        {t}
                      </span>
                    ))}
                    {doc.parentId && (
                      <button
                        className="text-link"
                        onClick={() => select(doc.parentId)}
                      >
                        <Link size={13} />
                        关联主论文
                      </button>
                    )}
                  </div>
                </details>
                <div className="article-toolbar">
                  <div className="segmented">
                    <button
                      className={!noteOpen ? "selected" : ""}
                      onClick={() => setNoteOpen(false)}
                    >
                      <Layers size={15} />
                      Figure 阅读<span>{doc.figures.length}</span>
                    </button>
                    <button
                      className={noteOpen ? "selected" : ""}
                      onClick={() => setNoteOpen(true)}
                    >
                      <NotebookPen size={15} />
                      文章笔记
                    </button>
                  </div>
                  <div className="toolbar-right">
                    <select
                      aria-label="阅读状态"
                      value={doc.state}
                      onChange={(e) => saveDoc({ state: e.target.value })}
                    >
                      {["未读", "在读", "已读"].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                    <button
                      className="text-link"
                      title="AI 辅助归类当前文章"
                      onClick={() => setClassifyIds([doc.id])}
                    >
                      <Sparkles size={16} />
                      AI 归类
                    </button>
                    <button className="secondary original-button" title="打开 PDF 原文" disabled={openingOriginal} onClick={async()=>{
                      setOpeningOriginal(true);
                      try { await api.openOriginal(doc.id); } catch(e) { notify(e.message,true); } finally { setOpeningOriginal(false); }
                    }}>{openingOriginal ? <Loader2 size={17} className="spin"/> : <FileText size={17}/>}<span>{openingOriginal ? "正在打开" : "PDF 原文"}</span><ExternalLink size={14}/></button>
                    <button
                      className={"icon-button " + (doc.starred ? "starred" : "")}
                      title={doc.starred ? "取消重点星标" : "设为重点星标"}
                      onClick={() => saveDoc({ starred: !doc.starred })}
                    >
                      <Star
                        size={17}
                        fill={doc.starred ? "currentColor" : "none"}
                      />
                    </button>
                    <button
                      className="icon-button"
                      title="编辑分类、标签与信息"
                      onClick={() => setMeta(true)}
                    >
                      <Tags size={17} />
                    </button>
                    <button
                      className="icon-button"
                      title={showPdf ? "收起 PDF 分栏" : "分栏查看 PDF"}
                      onClick={() => setShowPdf(!showPdf)}
                    >
                      {showPdf ? (
                        <PanelRightClose size={18} />
                      ) : (
                        <PanelRightOpen size={18} />
                      )}
                    </button>
                  </div>
                </div>
              </div>
              {doc.deleted && (
                <div className="trash-banner">
                  <Trash2 size={16} />
                  这篇文献在回收站中
                  <button onClick={() => saveDoc({ deleted: false })}>
                    恢复文献
                  </button>
                  <button onClick={() => setPurgeTarget({id: doc.id, title: doc.title})} aria-label="永久删除文献">
                    永久删除
                  </button>
                </div>
              )}
              {!noteOpen && !doc.deleted && (
                <Suspense fallback={null}>
                  <ArticleOverviewCard
                    doc={doc}
                    onUpdated={refreshDoc}
                    notify={notify}
                  />
                </Suspense>
              )}
              {noteOpen ? (
                <ArticleNotes
                  doc={doc}
                  onSave={(note) => saveDoc({ note })}
                  onSaveAnnotations={(annotations) => saveDoc({ annotations })}
                  onOpenPage={(p) =>
                    execute(() => api.openOriginal(doc.id, p || 1))
                  }
                />
              ) : (
                <>
                  <div className="figure-toolbar">
                    <div>
                      <h2>逐图阅读</h2>
                      <span>
                        {completed} / {doc.figures.length} 张图已解读
                      </span>
                    </div>
                    <div className="inline-actions">
                      <button
                        className="text-link"
                        onClick={() => setExpandedCards((v) => !v)}
                      >
                        {expandedCards ? "缩略图总览" : "展开卡片"}
                      </button>
                      <button
                        className={favoriteOnly ? "text-link" : ""}
                        onClick={() => setFavoriteOnly(!favoriteOnly)}
                        title="只看收藏"
                      >
                        <Star
                          size={16}
                          fill={favoriteOnly ? "currentColor" : "none"}
                        />
                      </button>
                      <button
                        title="添加 Figure"
                        onClick={() =>
                          execute(async () => {
                            setDoc(await api.addFigure(doc.id));
                          })
                        }
                      >
                        <Plus size={17} />
                      </button>
                      {activeJobs[doc.id] ? (
                        <button
                          className="secondary small"
                          onClick={() =>
                            execute(() => api.cancelAnalysis(doc.id))
                          }
                        >
                          <Square size={13} />
                          停止分析
                        </button>
                      ) : (
                        <button
                          disabled={doc.deleted || !doc.figures.length}
                          className="primary small"
                          onClick={() => analyze()}
                        >
                          <Sparkles size={14} />
                          {completed ? "继续分析" : "分析全文"}
                        </button>
                      )}
                    </div>
                  </div>
                  <div
                    className={
                      "figure-feed " + (expandedCards ? "expanded-feed" : "")
                    }
                  >
                    <AnalysisStatus docId={doc.id} onRetry={analyze} />
                    {!!doc.removedFigures?.length && <details className="removed-figures"><summary>已移除的手动 Figure · {doc.removedFigures.length}（可恢复）</summary><p>原图、笔记、解读和聊天仍保留。</p>{doc.removedFigures.map(f=><div key={f.id}><span>{f.label}</span><button className="secondary small" onClick={()=>removeFigure(f,false)} title={"恢复 "+f.label}>恢复</button></div>)}</details>}
                    <nav
                      className="figure-jumpbar"
                      aria-label="文献 Figure 导航"
                    >
                      {doc.figures.map((f) => (
                        <button key={f.id} onClick={() => setLightbox(f)}>
                          {f.label}
                        </button>
                      ))}
                    </nav>
                    {!expandedCards ? (
                      <FigureOverview
                        figures={doc.figures.filter(
                          (f) => !favoriteOnly || f.favorite,
                        )}
                        onOpen={setLightbox}
                        onChat={openChat}
                        onAnalyze={analyze}
                        onRemove={removeFigure}
                        running={activeJobs[doc.id]}
                      />
                    ) : (
                      doc.figures
                        .filter((f) => !favoriteOnly || f.favorite)
                        .map((f, i) => (
                          <FigureCard
                            key={f.id}
                            figure={f}
                            index={i}
                            live={live[f.id]}
                            running={activeJobs[doc.id]}
                            onRemove={()=>removeFigure(f)}
                            onAnalyze={() => analyze(f.id)}
                            onSave={(patch) => saveFigure(f.id, patch)}
                            onJump={() => {
                              setShowPdf(true);
                              setPage(f.page);
                            }}
                            onCorrect={() => {
                              setShowPdf(true);
                              setPage(f.page);
                              setCorrection({ fid: f.id, label: f.label });
                            }}
                            onImage={() => setLightbox(f)}
                            onNotes={() => setLightbox({ ...f, tab: "notes" })}
                            onChat={() => openChat(f)}
                            onTranslate={() =>
                              execute(async () => {
                                setBusy(true);
                                try {
                                  setDoc(
                                    await api.translateCaption(doc.id, f.id),
                                  );
                                } finally {
                                  setBusy(false);
                                }
                              })
                            }
                            busy={busy}
                          />
                        ))
                    )}
                    {!doc.figures.length && (
                      <div className="no-figures">
                        <ScanLine size={36} />
                        <h3>尚未识别到 Figure</h3>
                        <p>你仍可以阅读原文，或手动添加卡片并框选图片。</p>
                        <button
                          className="secondary"
                          onClick={() =>
                            execute(async () =>
                              setDoc(await api.addFigure(doc.id)),
                            )
                          }
                        >
                          <Plus size={16} />
                          手动添加 Figure
                        </button>
                      </div>
                    )}
                    {favoriteOnly && !doc.figures.some((f) => f.favorite) && (
                      <div className="no-figures">
                        <Star size={30} />
                        <p>点击卡片上的星标，收藏值得回看的图。</p>
                      </div>
                    )}
                  </div>
                </>
              )}
              {!!doc.supplements.length && (
                <div className="supplements">
                  <h3>关联的补充材料</h3>
                  {doc.supplements.map((s) => (
                    <button key={s.id} onClick={() => select(s.id)}>
                      <FileText size={15} />
                      {s.title}
                      <ArrowUpRight size={14} />
                    </button>
                  ))}
                </div>
              )}
              <footer className="article-footer">
                <span>
                  <ShieldCheck size={13} />
                  已保存到本地
                </span>
                <div>
                  <button onClick={()=>execute(async()=>{const file=await api.saveOriginal(doc.id);if(file)notify("原始 PDF 已导出："+file);})}><Download size={14}/>导出原始 PDF</button>
                  <button onClick={() => exportDoc("obsidian")} title="导出含 YAML 属性、速读与荧光笔标注的 Obsidian/Notion 笔记">
                    <Download size={14} />
                    Obsidian 笔记
                  </button>
                  <button onClick={() => exportDoc("md")}>
                    <Download size={14} />
                    Markdown
                  </button>
                  <button onClick={() => exportDoc("pdf")}>
                    <Download size={14} />
                    PDF 报告
                  </button>
                  <button
                    title="移入回收站"
                    onClick={() => saveDoc({ deleted: true })}
                    disabled={doc.deleted || activeJobs[doc.id]}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </footer>
            </div>
            {showPdf && (
              <>
                <div
                  className="resize-handle"
                  onPointerDown={(e) =>
                    dragResize(e, setPdfWidth, pdfWidth, 300, 1000, true)
                  }
                />
                <PdfViewer
                  doc={doc}
                  page={page}
                  setPage={setPage}
                  width={pdfWidth}
                  correction={correction}
                  cancelCorrection={() => setCorrection(null)}
                  onCrop={(rect) =>
                    execute(async () => {
                      setDoc(
                        await api.cropFigure(
                          doc.id,
                          correction.fid,
                          page,
                          rect,
                        ),
                      );
                      setCorrection(null);
                      notify("图片已校正；请重新分析此图");
                    })
                  }
                  onClose={() => setShowPdf(false)}
                  execute={execute}
                />
              </>
            )}
          </div>
        )}
        <footer className="workspace-statusbar" aria-label="工作台状态栏">
          <button
            type="button"
            className="statusbar-cmd"
            onClick={() => setCmdOpen(true)}
            title="打开快捷命令面板 (Ctrl+K)"
          >
            <Search size={12} />
            <span>快捷命令</span>
            <kbd>Ctrl+K</kbd>
          </button>
          <span className="statusbar-sep" />
          <span className="statusbar-item">
            {boot?.sync?.enabled
              ? boot?.sync?.conflicts > 0
                ? `WebDAV 冲突 (${boot.sync.conflicts})`
                : "WebDAV 自动同步已启用"
              : "本地离线模式"}
          </span>
          {boot?.prefs?.watchFolder?.enabled && boot?.prefs?.watchFolder?.path && (
            <>
              <span className="statusbar-sep" />
              <span className="statusbar-item" title={"正在监控：" + boot.prefs.watchFolder.path}>
                自动导入监控中
              </span>
            </>
          )}
          <span className="statusbar-spacer" />
          {updateState && (updateState.hasUpdate || ["downloading", "verifying", "extracting", "ready"].includes(updateState.status)) && (
            <>
              <button
                type="button"
                className="statusbar-update-pill"
                title="点击查看版本更新与无损升级选项"
                onClick={() => {
                  setSettingsInitialTab("about");
                  setSettings(true);
                }}
              >
                <Sparkles size={12} />
                <span>
                  {updateState.status === "ready"
                    ? `新版本 v${updateState.latestVersion} 已就绪 · 点击重启升级`
                    : updateState.status === "downloading"
                      ? `正在下载 v${updateState.latestVersion} (${updateState.percent || 0}%)`
                      : updateState.status === "verifying"
                        ? "正在校验更新包…"
                        : updateState.status === "extracting"
                          ? "正在解压准备升级…"
                          : `发现新版本 v${updateState.latestVersion} · 点击升级`}
                </span>
              </button>
              <span className="statusbar-sep" />
            </>
          )}
          {boot?.ai?.usage?.totalTokens > 0 && (
            <span className="statusbar-item" title="本机累计 AI Token 用量">
              AI 用量 {boot.ai.usage.totalTokens.toLocaleString()} tokens
            </span>
          )}
        </footer>
      </main>
      {toast && (
        <div className={"toast " + (toast.error ? "error" : "")} role="status">
          {toast.error ? <AlertCircle size={18} /> : <CheckCircle2 size={18} />}
          <span>{toast.message}</span>
          <button onClick={() => setToast(null)}>
            <X size={16} />
          </button>
        </div>
      )}
      {newFolder !== null && (
        <Modal title="新建分类" onClose={() => setNewFolder(null)}>
          <form
            className="metadata-form"
            onSubmit={(e) => {
              e.preventDefault();
              execute(async () => {
                await api.createFolder(newFolder.trim());
                setFolder(newFolder.trim());
                setTrash(false);
                setFilter("");
                setSelectedTags([]);
                setNewFolder(null);
                await refresh();
              });
            }}
          >
            <label>
              分类名称
              <input
                autoFocus
                required
                value={newFolder}
                onChange={(e) => setNewFolder(e.target.value)}
              />
            </label>
            <div className="editor-actions">
              <button className="primary" type="submit">
                创建分类
              </button>
            </div>
          </form>
        </Modal>
      )}
      {settings && boot && (
        <SettingsModal
          boot={boot}
          initialTab={settingsInitialTab}
          onClose={() => setSettings(false)}
          onOpenDuplicates={() => {
            setSettings(false);
            setDuplicateManager(true);
          }}
          execute={execute}
          notify={notify}
          onRefresh={refresh}
        />
      )}
      {purgeTarget && <Modal title="永久删除文献" onClose={() => setPurgeTarget(null)}>
        <div style={{padding:'20px 24px'}}>
          <p>确认永久删除“{purgeTarget.title}”？本机的 PDF、图件、笔记和对话将被删除，此操作无法撤销。</p>
          <p>WebDAV、其他设备及已有备份中的副本不会自动删除；本机同步不会自动重新下载这篇文献。主动重新导入同一 PDF 后可再次同步。</p>
          <div className="editor-actions">
            <button className="secondary" onClick={() => setPurgeTarget(null)}>取消</button>
            <button className="primary" onClick={() => execute(async () => {await api.purgeDocument(purgeTarget.id); selected.current = null; setDoc(null); setPurgeTarget(null); await refresh(); notify('已永久删除此设备上的文献');})}>确认永久删除本机文献</button>
          </div>
        </div>
      </Modal>}
      {importReport && <ImportReport report={importReport} onClose={()=>setImportReport(null)} onOpen={async(id,restore=false)=>{
        await execute(async()=>{if(restore)await api.update(id,{deleted:false});await refresh();await select(id);setImportReport(null);});
      }}/>}
      {meta && doc && (
        <MetadataModal
          doc={doc}
          folders={stats.folders.map((f) => f.folder)}
          items={items}
          onSave={async (patch) => {
            const d = await saveDoc(patch);
            if (d) setMeta(false);
          }}
          onClose={() => setMeta(false)}
        />
      )}
      {writing && (
        <Suspense fallback={<div style={{position:'fixed',inset:0,zIndex:180,background:'#f6f8f7',display:'grid',placeItems:'center'}}>正在打开写作工作台…</div>}><WritingWorkbench dataDir={boot?.dataDir||''} initialTarget={typeof writing==='object'?writing:null} onClose={() => setWriting(false)}/></Suspense>
      )}
      {folderManager && (
        <FolderManager
          initialFolder={typeof folderManager === "string" ? folderManager : ""}
          onRename={(path) => {
            setFolderManager(false);
            setRenameFolder(path);
          }}
          folders={stats.folders}
          onClose={() => setFolderManager(false)}
          onRefresh={async () => {
            setFolder("");
            await refresh();
            await refreshDoc();
          }}
        />
      )}
      {renameFolder && (
        <RenameFolderDialog
          folder={renameFolder}
          onClose={() => setRenameFolder(null)}
          onRenamed={async (oldPath, newPath) => {
            const next =
              folder === oldPath || folder.startsWith(oldPath + "/")
                ? newPath + folder.slice(oldPath.length)
                : folder;
            listOptions.current = { ...listOptions.current, folder: next };
            setFolder(next);
            await refresh();
            await refreshDoc();
            notify("分类已重命名，文献归属已同步更新");
          }}
        />
      )}
      {classifyIds && (
        <ClassificationDialog
          ids={classifyIds}
          folders={stats.folders}
          onClose={() => setClassifyIds(null)}
          onApplied={async () => {
            await refresh();
            await refreshDoc();
          }}
        />
      )}
      {compareIds && (
        <ComparePapersDialog
          ids={compareIds}
          titles={compareIds.map(
            (id) => items.find((d) => d.id === id)?.title || id,
          )}
          notify={notify}
          onClose={() => setCompareIds(null)}
        />
      )}
      {tagManager && (
        <TagManagerModal
          tagCounts={stats.tagCounts || []}
          onClose={() => setTagManager(false)}
          notify={notify}
          onChanged={async () => {
            setSelectedTags([]);
            await refresh();
            await refreshDoc();
          }}
        />
      )}
      {batchTagOpen && !!selectedDocs.length && (
        <BatchTagModal
          ids={[...selectedDocs]}
          allTags={stats.tags || []}
          onClose={() => setBatchTagOpen(false)}
          notify={notify}
          onApplied={async () => {
            setSelectedDocs([]);
            await refresh();
            await refreshDoc();
          }}
        />
      )}
      {duplicateManager && (
        <DuplicateManagerModal
          onClose={() => setDuplicateManager(false)}
          notify={notify}
          onOpenDoc={(id) => select(id)}
          onMerged={async (keepId) => {
            await refresh();
            if (keepId) await select(keepId);
          }}
        />
      )}
      {paperMenu &&
        createPortal(
          <div
            ref={paperMenuRef}
            className="paper-context-menu"
            role="menu"
            aria-label="文献快捷操作"
            style={{ left: paperMenu.x, top: paperMenu.y }}
          >
            <button
              role="menuitem"
              onClick={() => {
                const target = paperMenu.doc;
                setPaperMenu(null);
                execute(() => api.openOriginal(target.id));
              }}
            >
              <ExternalLink size={14} />
              打开 PDF 原文
            </button>
            <div className="paper-menu-sep" />
            <div className="paper-menu-states">
              {["未读", "在读", "已读"].map((st) => (
                <button
                  key={st}
                  role="menuitem"
                  className={paperMenu.doc.state === st ? "active" : ""}
                  onClick={() => {
                    const target = paperMenu.doc;
                    setPaperMenu(null);
                    execute(async () => {
                      await api.bulkModify([target.id], { state: st });
                      await refresh();
                      if (doc?.id === target.id) await refreshDoc();
                    });
                  }}
                >
                  {st}
                </button>
              ))}
            </div>
            <button
              role="menuitem"
              onClick={() => {
                const target = paperMenu.doc;
                setPaperMenu(null);
                execute(async () => {
                  await api.update(target.id, { starred: !target.starred });
                  await refresh();
                  if (doc?.id === target.id) await refreshDoc();
                });
              }}
            >
              <Star
                size={14}
                fill={paperMenu.doc.starred ? "currentColor" : "none"}
              />
              {paperMenu.doc.starred ? "取消重点星标" : "设为重点星标"}
            </button>
            <button
              role="menuitem"
              onClick={() => {
                const target = paperMenu.doc;
                setPaperMenu(null);
                select(target.id).then(() => setMeta(true));
              }}
            >
              <Tags size={14} />
              编辑分类、标签与信息
            </button>
            <button
              role="menuitem"
              onClick={() => {
                const target = paperMenu.doc;
                setPaperMenu(null);
                setClassifyIds([target.id]);
              }}
            >
              <Sparkles size={14} />
              AI 辅助归类
            </button>
            <button
              role="menuitem"
              onClick={() => {
                const target = paperMenu.doc;
                setPaperMenu(null);
                execute(async () => {
                  const r = await api.enqueueAnalysis([target.id]);
                  notify(`已加入后台解析队列（共 ${r.total} 篇）`);
                });
              }}
            >
              <Layers size={14} />
              加入后台解析队列
            </button>
            <button
              role="menuitem"
              onClick={() => {
                const target = paperMenu.doc;
                setPaperMenu(null);
                enrichBatchAction([target.id]);
              }}
            >
              <Search size={14} />
              联网补全 DOI / 期刊
            </button>
            <div className="paper-menu-sep" />
            <button
              role="menuitem"
              onClick={() => {
                const target = paperMenu.doc;
                setPaperMenu(null);
                exportBibAction([target.id], "citation-copy");
              }}
            >
              <Copy size={14} />
              复制引用文本
            </button>
            <button
              role="menuitem"
              onClick={() => {
                const target = paperMenu.doc;
                setPaperMenu(null);
                exportBibAction([target.id], "bibtex-copy");
              }}
            >
              <Copy size={14} />
              复制 BibTeX
            </button>
            <button
              role="menuitem"
              onClick={() => {
                const target = paperMenu.doc;
                setPaperMenu(null);
                exportBibAction([target.id], "ris");
              }}
            >
              <Download size={14} />
              导出 RIS（Zotero/EndNote）
            </button>
            <div className="paper-menu-sep" />
            {paperMenu.doc.deleted ? (
              <button
                role="menuitem"
                onClick={() => {
                  const target = paperMenu.doc;
                  setPaperMenu(null);
                  execute(async () => {
                    await api.update(target.id, { deleted: false });
                    await refresh();
                    if (doc?.id === target.id) await refreshDoc();
                    notify("文献已从回收站恢复");
                  });
                }}
              >
                <RotateCcw size={14} />
                恢复文献
              </button>
            ) : (
              <button
                role="menuitem"
                className="danger"
                onClick={() => {
                  const target = paperMenu.doc;
                  setPaperMenu(null);
                  moveDocsToTrash([target.id]);
                }}
              >
                <Trash2 size={14} />
                移入回收站
              </button>
            )}
          </div>,
          document.body,
        )}
      {cmdOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            folders={stats.folders || []}
            items={items}
            onClose={() => setCmdOpen(false)}
            onSelectDoc={(id) => select(id)}
            onSelectFolder={(path) => scope("", false, path)}
            onSelectFilter={(f) => scope(f, false, "")}
            onAction={(act) => {
              if (act === "import-files") importDocs("files");
              else if (act === "writing") setWriting(true);
              else if (act === "duplicates") setDuplicateManager(true);
              else if (act === "tags") setTagManager(true);
              else if (act === "settings") {
                setSettingsInitialTab("ai");
                setSettings(true);
              } else if (act === "toggle-theme") {
                const next =
                  document.documentElement.dataset.theme === "dark"
                    ? "light"
                    : "dark";
                document.documentElement.dataset.theme = next;
                try {
                  localStorage.setItem("paperdesk-theme", next);
                } catch {}
                window.dispatchEvent(new Event("paperdesk-theme-change"));
              } else if (act === "sync") {
                execute(async () => {
                  const r = await api.syncNow();
                  await refresh();
                  await refreshDoc();
                  notify(`同步完成：上传 ${r.uploaded} · 接收 ${r.downloaded}`);
                });
              } else if (act === "bib-enrich") {
                execute(async () => {
                  const r = await api.enrichFromBibFile();
                  if (!r) return;
                  await refresh();
                  await refreshDoc();
                  notify(
                    `书目匹配完成（${r.name}）：共 ${r.totalEntries} 条 · 命中 ${r.matched} 篇 · 更新 ${r.updated} 篇`,
                  );
                });
              }
            }}
          />
        </Suspense>
      )}
      {chatTarget && (
        <FigureChat
          key={chatTarget.id + chatTarget.figureId}
          target={chatTarget}
          onClose={() => setChatTarget(null)}
          onNotesChanged={refreshDoc}
        />
      )}
      {lightbox && doc && (
        <FigureReader
          doc={doc}
          figureId={lightbox.id}
          initialTab={lightbox.tab || "summary"}
          onSelect={setLightbox}
          onClose={() => setLightbox(null)}
          onSave={saveFigure}
          onAnalyze={analyze}
          running={activeJobs[doc.id]}
          onChat={openChat}
          openingOriginal={openingOriginal}
          onOpenOriginal={async (page) => {
            setOpeningOriginal(true);
            try {
              await api.openOriginal(doc.id, page);
            } catch (e) {
              notify(e.message, true);
            } finally {
              setOpeningOriginal(false);
            }
          }}
          onCorrect={(f) => {
            setLightbox(null);
            setShowPdf(true);
            setPage(f.page);
            setCorrection({ fid: f.id, label: f.label });
          }}
        />
      )}
    </div>
  );
}

function FigureCard({
  figure: f,
  index,
  onAnalyze,
  onSave,
  onJump,
  onCorrect,
  onImage,
  onNotes,
  onChat,
  onTranslate,
  onRemove,
  live,
  running,
  busy,
}) {
  const [editing, setEditing] = useState(false),
    [captionOpen, setCaptionOpen] = useState(false),
    [translated, setTranslated] = useState(false),
    [note, setNote] = useState(f.note || ""),
    [summaryDraft, setSummaryDraft] = useState({}),
    [label, setLabel] = useState(f.label),
    [caption, setCaption] = useState(f.caption);
  useEffect(() => {
    setNote(f.note || "");
    setLabel(f.label);
    setCaption(f.caption);
  }, [f.id, f.note, f.label, f.caption]);
  return (
    <article
      className={"figure-card " + (f.status === "running" ? "analyzing" : "")}
    >
      <header>
        <div>
          <span className="figure-number">
            {String(index + 1).padStart(2, "0")}
          </span>
          <h3>{f.label}</h3>
          <button className="page-link" onClick={onJump}>
            P. {f.page}
            <ArrowUpRight size={12} />
          </button>
        </div>
        <div>
          {(f.manual||/^manual-/.test(f.image||""))&&<button className="icon-button" title={"移除 "+f.label} disabled={running} onClick={onRemove}><Trash2 size={16}/></button>}
          <span className={"status-pill " + f.status}>
            {f.status === "running" && <Loader2 size={11} className="spin" />}
            {statusLabels[f.status] || "待分析"}
          </span>
          <button
            className={"icon-button " + (f.favorite ? "starred" : "")}
            title="收藏 Figure"
            disabled={running}
            onClick={() => onSave({ favorite: !f.favorite })}
          >
            <Star size={17} fill={f.favorite ? "currentColor" : "none"} />
          </button>
        </div>
      </header>
      <div className="figure-image-wrap" onClick={onImage}>
        <img src={f.imageURL} alt={f.label + " 原图"} loading="lazy" />
        <span className="image-expand">
          <ZoomIn size={15} />
          分栏阅读
        </span>
      </div>
      {f.needsReview && (
        <div className="crop-notice">
          <ScanLine size={14} />
          图片区域待核对<button onClick={onCorrect}>校正图片</button>
        </div>
      )}
      <button
        className="text-link"
        style={{ margin: "12px 24px" }}
        onClick={onChat}
      >
        AI 对话 · 随时提问
      </button>
      <div className="caption-row">
        <button onClick={() => setCaptionOpen(!captionOpen)}>
          {captionOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          原文图注
        </button>
        <div>
          <button
            onClick={async () => {
              if (!f.captionTranslation) await onTranslate();
              setTranslated(!translated);
              setCaptionOpen(true);
            }}
            disabled={running || busy}
          >
            {busy ? "正在翻译…" : translated ? "显示原文" : "中文翻译"}
          </button>
          <button onClick={onCorrect} disabled={running}>
            <ScanLine size={13} />
            校正
          </button>
        </div>
      </div>
      {captionOpen && (
        <CaptionView
          value={
            translated
              ? f.captionTranslation || "尚未生成译文"
              : f.caption || "尚无图注，请点击编辑补充。"
          }
        />
      )}
      {editing ? (
        <div className="summary-editor">
          <label>
            图号
            <input value={label} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <label>
            原文图注
            <textarea
              rows={4}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
            />
          </label>
          {Object.entries(summaryDraft).map(([k, v]) => (
            <label key={k}>
              {k}
              <textarea
                rows={4}
                value={typeof v === "string" ? v : JSON.stringify(v, null, 2)}
                onChange={(e) =>
                  setSummaryDraft((s) => ({ ...s, [k]: e.target.value }))
                }
              />
            </label>
          ))}
          <div className="editor-actions">
            <button
              className="secondary small"
              onClick={() => setEditing(false)}
            >
              取消
            </button>
            <button
              className="primary small"
              onClick={async () => {
                const d = await onSave({
                  label,
                  caption,
                  summary: Object.keys(summaryDraft).length
                    ? summaryDraft
                    : f.summary,
                });
                if (d) setEditing(false);
              }}
            >
              <Check size={14} />
              保存修改
            </button>
          </div>
        </div>
      ) : f.summary || f.analysisDraft ? (
        <SummaryView summary={f.summary} draft={f.analysisDraft} />
      ) : f.status === "running" ? (
        <div className="analysis-placeholder">
          <div className="analysis-heading">
            <Loader2 className="spin" size={18} />
            正在结合原图与正文解读…
          </div>
          <p>
            {live
              ? live.slice(-400)
              : "识别实验问题、方法与子图结果，整理原文依据。"}
          </p>
        </div>
      ) : (
        <div className="analysis-placeholder">
          <span className="sparkle-box">
            <Sparkles size={19} />
          </span>
          <div>
            <h4>让这张图讲清楚它的故事</h4>
            <p>结合原图、图注与相关正文，生成有依据的解读。</p>
          </div>
          <button className="text-link" disabled={running} onClick={onAnalyze}>
            分析此图
            <ArrowUpRight size={14} />
          </button>
        </div>
      )}
      {f.error && (
        <div className="figure-error">
          <AlertCircle size={15} />
          {f.error}
          <button disabled={running} onClick={onAnalyze}>
            重试
          </button>
        </div>
      )}
      <div className="figure-note">
        <NotebookPen size={15} />
        <textarea
          aria-label={f.label + " 笔记"}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => {
            if (note !== f.note) onSave({ note });
          }}
          disabled={running}
          placeholder="记录你的理解、疑问或下一步想法…"
          rows={2}
        />
      </div>
      <div className="figure-ai-entry">
        <button onClick={onNotes}>
          <Sparkles size={14} />
          AI 整理、润色与追问
        </button>
        <button onClick={onImage}>
          打开分栏阅读
          <ArrowUpRight size={14} />
        </button>
      </div>
      <div className="card-footer">
        <span>原文依据 · PDF 第 {f.page} 页及关联正文</span>
        <div>
          <button
            onClick={() => {
              setSummaryDraft(f.summary || {});
              setEditing(!editing);
            }}
            disabled={running}
          >
            <SquarePen size={13} />
            编辑
          </button>
          {f.summary && (
            <button onClick={onAnalyze} disabled={running}>
              <RotateCcw size={13} />
              重新分析
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

const ANN_COLORS = { yellow: "重点", green: "方法", blue: "数据", red: "疑问" };
function ArticleNotes({ doc, onSave, onSaveAnnotations, onOpenPage }) {
  const annotations = Array.isArray(doc.annotations) ? doc.annotations : [];
  return (
    <div className="article-notes-v2">
      <h2>我的阅读笔记</h2>
      <NoteWorkbench
        key={doc.id}
        docId={doc.id}
        value={doc.note || ""}
        onSave={onSave}
      />
      {annotations.length > 0 && (
        <section className="pdf-annotations-section">
          <div className="pdf-annotations-head">
            <h3>PDF 原文标注与译文 ({annotations.length})</h3>
            <small>在 PDF 原文窗口划选右键或按 Ctrl+T / Ctrl+H 可随时新增</small>
          </div>
          <div className="pdf-annotations-list">
            {annotations.map((a) => (
              <article
                className={"pdf-ann-card color-" + (a.color || "yellow")}
                key={a.id}
              >
                <div className="pdf-ann-meta">
                  <span className="pdf-ann-badge">
                    {ANN_COLORS[a.color] || "重点"}
                  </span>
                  {a.page && (
                    <button
                      type="button"
                      className="secondary small"
                      onClick={() => onOpenPage?.(a.page)}
                    >
                      跳转第 {a.page} 页
                      <ExternalLink size={12} />
                    </button>
                  )}
                  <div className="pdf-ann-actions">
                    <button
                      type="button"
                      className="text-link"
                      onClick={() => {
                        const block = [
                          a.page ? `【PDF 原文第 ${a.page} 页】` : "",
                          a.quote ? `> ${a.quote}` : "",
                          a.translation ? `译文/解读：${a.translation}` : "",
                          a.comment ? `批注：${a.comment}` : "",
                        ]
                          .filter(Boolean)
                          .join("\n");
                        onSave(
                          [doc.note?.trim(), block].filter(Boolean).join("\n\n"),
                        );
                      }}
                    >
                      追加到笔记
                    </button>
                    <button
                      type="button"
                      className="text-link danger-link"
                      onClick={() =>
                        onSaveAnnotations?.(
                          annotations.filter((x) => x.id !== a.id),
                        )
                      }
                    >
                      删除
                    </button>
                  </div>
                </div>
                <blockquote className="pdf-ann-quote">{a.quote}</blockquote>
                {a.translation && (
                  <div className="pdf-ann-translation">{a.translation}</div>
                )}
                {a.comment && (
                  <p className="pdf-ann-comment">批注：{a.comment}</p>
                )}
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function PdfViewer({
  doc,
  page,
  setPage,
  width,
  correction,
  cancelCorrection,
  onCrop,
  onClose,
  execute,
}) {
  const [src, setSrc] = useState(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [zoom, setZoom] = useState(1),
    [rect, setRect] = useState(null),
    [input, setInput] = useState(String(page));
  const area = useRef(null),
    start = useRef(null),
    pageCache = useRef(new Map());
  useEffect(() => {
    pageCache.current.clear();
  }, [doc.id]);
  useEffect(() => {
    let mounted = true;
    const cacheKey = `${doc.id}:${page}`;
    const cached = pageCache.current.get(cacheKey);
    setError("");
    setInput(String(page));
    setRect(null);
    const prefetchNeighbors = () => {
      for (const nextP of [page + 1, page - 1]) {
        if (nextP < 1 || nextP > doc.pageCount) continue;
        const nk = `${doc.id}:${nextP}`;
        if (pageCache.current.has(nk)) continue;
        api
          .renderPage(doc.id, nextP)
          .then((u) => {
            pageCache.current.set(nk, u);
            const img = new window.Image();
            img.src = u;
          })
          .catch(() => {});
      }
    };
    if (cached) {
      setSrc(cached);
      setLoading(false);
      prefetchNeighbors();
      return () => {
        mounted = false;
      };
    }
    setLoading(true);
    api
      .renderPage(doc.id, page)
      .then((s) => {
        pageCache.current.set(cacheKey, s);
        if (mounted) {
          setSrc(s);
          prefetchNeighbors();
        }
      })
      .catch((e) => {
        if (mounted) setError(e.message);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [doc.id, page, doc.pageCount]);
  useEffect(() => {
    setRect(null);
  }, [correction]);
  const point = (e) => {
    const b = area.current.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)),
      Math.max(0, Math.min(1, (e.clientY - b.top) / b.height)),
    ];
  };
  const pointerDown = (e) => {
    if (!correction) return;
    e.preventDefault();
    start.current = point(e);
    setRect(null);
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const pointerMove = (e) => {
    if (!start.current) return;
    const p = point(e),
      s = start.current;
    setRect([
      Math.min(s[0], p[0]),
      Math.min(s[1], p[1]),
      Math.max(s[0], p[0]),
      Math.max(s[1], p[1]),
    ]);
  };
  return (
    <aside className="pdf-pane" style={{ width }}>
      <header>
        <div>
          <FileText size={16} />
          <strong>PDF 原文</strong>
          <span>{doc.pageCount} 页</span>
        </div>
        <button className="icon-button" title="关闭原文" onClick={onClose}>
          <X size={17} />
        </button>
      </header>
      <div className="pdf-controls">
        <div>
          <button
            title="上一页"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            <ChevronLeft size={16} />
          </button>
          <input
            aria-label="PDF 页码"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onBlur={() => {
              const n = Number(input);
              if (Number.isInteger(n) && n >= 1 && n <= doc.pageCount)
                setPage(n);
              else setInput(String(page));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.target.blur();
            }}
          />
          <span>/ {doc.pageCount}</span>
          <button
            title="下一页"
            disabled={page === doc.pageCount}
            onClick={() => setPage(page + 1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
        <div>
          <button
            title="缩小"
            disabled={zoom <= 1}
            onClick={() => setZoom(Math.max(1, zoom - 0.25))}
          >
            <ZoomOut size={15} />
          </button>
          <span>{Math.round(zoom * 100)}%</span>
          <button
            title="放大"
            disabled={zoom >= 3}
            onClick={() => setZoom(Math.min(3, zoom + 0.25))}
          >
            <ZoomIn size={15} />
          </button>
        </div>
      </div>
      {correction && (
        <div className="correction-banner">
          <ScanLine size={16} />
          <div>
            <strong>校正 {correction.label}</strong>
            <p>拖动框选完整图片，不包含图注。保存后需重新分析。</p>
          </div>
        </div>
      )}
      <div className="pdf-scroll">
        {loading ? (
          <div className="pdf-loading">
            <Loader2 className="spin" size={25} />
            <p>正在渲染原文…</p>
          </div>
        ) : error ? (
          <div className="pdf-loading">
            <AlertCircle size={24} />
            <p>{error}</p>
          </div>
        ) : (
          src && (
            <div
              ref={area}
              className={"pdf-page " + (correction ? "selecting" : "")}
              style={{ width: zoom * 100 + "%" }}
              onPointerDown={pointerDown}
              onPointerMove={pointerMove}
              onPointerUp={() => {
                start.current = null;
              }}
            >
              <img src={src} alt={"PDF 第 " + page + " 页"} draggable={false} />
              {rect && (
                <div
                  className="crop-box"
                  style={{
                    left: rect[0] * 100 + "%",
                    top: rect[1] * 100 + "%",
                    width: (rect[2] - rect[0]) * 100 + "%",
                    height: (rect[3] - rect[1]) * 100 + "%",
                  }}
                />
              )}
            </div>
          )
        )}
      </div>
      {correction ? (
        <div className="crop-actions">
          <button className="secondary small" onClick={cancelCorrection}>
            取消
          </button>
          <button
            className="primary small"
            disabled={
              !rect || rect[2] - rect[0] < 0.01 || rect[3] - rect[1] < 0.01
            }
            onClick={() => onCrop(rect)}
          >
            <Check size={14} />
            保存框选
          </button>
        </div>
      ) : (
        <div className="pdf-footer">
          <ScanLine size={13} />在 Figure 卡片中点击“校正”，可重新框选原图
        </div>
      )}
    </aside>
  );
}

function Modal({ title, subtitle, onClose, children, wide = false }) {
  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={"modal " + (wide ? "wide" : "")}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="icon-button" title="关闭" aria-label="关闭弹窗" onClick={onClose}>
            <X size={21} />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}

function SettingsModal({ boot, initialTab = "ai", onClose, onOpenDuplicates, execute, notify, onRefresh }) {
  const [supportOpen,setSupportOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState(initialTab),
    settingsScroll = useRef(null);
  useEffect(() => {
    settingsScroll.current?.scrollTo({ top: 0 });
  }, [settingsTab]);
  const [config, setConfig] = useState({
      ...boot.ai,
      apiKey: "",
      deepseekApiKey: "",
      visionApiKey: "",
    }),
    [models, setModels] = useState([]),
    [visionModels, setVisionModels] = useState([]),
    [pending, setPending] = useState(false),
    [session, setSession] = useState(boot.session),
    [profiles, setProfiles] = useState(boot.profiles || []),
    [working, setWorking] = useState("");
  useEffect(
    () =>
      api.onEvent((e) => {
        if (e.type === "session") setSession(e.session);
        if (e.type === "configSynced" && e.ai) {
          setConfig({
            ...e.ai,
            apiKey: "",
            deepseekApiKey: "",
            visionApiKey: "",
          });
        }
      }),
    [],
  );
  useEffect(() => {
    if (config.provider === "deepseek" && config.hasDeepseekKey && !models.length) {
      api.models("primary").then((list) => {
        if (Array.isArray(list) && list.length) {
          setModels(list);
          setConfig((c) => {
            if (c.provider !== "deepseek") return c;
            if (!c.model || !list.some((m) => m.slug === c.model)) {
              const preferred = list.find((m) => m.slug === "deepseek-flash")?.slug || list[0].slug;
              return { ...c, model: preferred };
            }
            return c;
          });
        }
      }).catch(() => {});
    }
  }, [config.provider, config.hasDeepseekKey]);
  const action = async (label, fn) => {
    setPending(true);
    setWorking(label);
    try {
      return await execute(fn);
    } finally {
      setPending(false);
      setWorking("");
    }
  };
  const persist = async () => {
    const c = await api.saveSettings(config);
    setConfig({ ...c, apiKey: "", deepseekApiKey: "", visionApiKey: "" });
    await onRefresh();
    return c;
  };
  return (
    <Modal
      title="设置与 AI 接入"
      subtitle="你的文献保存在本机，模型服务由你选择"
      onClose={onClose}
      wide
    >
      <nav className="settings-tabs" role="tablist" aria-label="设置类别">
        {[
          ["ai", "AI 服务"],
          ["sync", "WebDAV 同步"],
          ["data", "本地数据"],
          ["about", "关于"],
        ].map(([id, label]) => (
          <button
            key={id}
            id={"settings-tab-" + id}
            role="tab"
            aria-selected={settingsTab === id}
            aria-controls={"settings-panel-" + id}
            onClick={() => setSettingsTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>
      <div className="settings-content" ref={settingsScroll}>
        <div
          role="tabpanel"
          id="settings-panel-ai"
          aria-labelledby="settings-tab-ai"
          hidden={settingsTab !== "ai"}
        >
          <div className="settings-section">
            <h3>AI 服务</h3>
            <div className="provider-picker">
              <button
                className={config.provider === "chatgpt" ? "chosen" : ""}
                disabled={pending}
                onClick={() => {
                  setConfig((c) => ({ ...c, provider: "chatgpt", model: "" }));
                  setModels([]);
                }}
              >
                <Sparkles size={20} />
                <strong>ChatGPT 账号</strong>
                <span>授权使用符合资格的套餐能力</span>
              </button>
              <button
                className={config.provider === "deepseek" ? "chosen" : ""}
                disabled={pending}
                onClick={() => {
                  setConfig((c) => ({
                    ...c,
                    provider: "deepseek",
                    deepseekBaseURL: c.deepseekBaseURL || "https://api.deepseek.com",
                    model: c.provider === "deepseek" ? c.model : "deepseek-flash",
                  }));
                  setModels([]);
                }}
              >
                <Sparkles size={20} />
                <strong>DeepSeek</strong>
                <span>官方 API · 同步最新模型（支持视觉与推理）</span>
              </button>
              <button
                className={config.provider === "api" ? "chosen" : ""}
                disabled={pending}
                onClick={() => {
                  setConfig((c) => ({ ...c, provider: "api", model: "" }));
                  setModels([]);
                }}
              >
                <Link size={20} />
                <strong>自定义 API</strong>
                <span>OpenAI / 兼容接口 / 本地服务</span>
              </button>
            </div>
            {config.provider === "chatgpt" ? (
              <div className="chatgpt-connection">
                <div>
                  <span
                    className={
                      "online-dot " + (session?.sharing ? "" : "offline")
                    }
                  />
                  <strong>
                    {session?.identity?.email || "尚未连接 ChatGPT"}
                  </strong>
                  <small>
                    {session?.sharing
                      ? "已授权套餐使用权限"
                      : session?.status === "connecting"
                        ? "请在系统浏览器中完成授权"
                        : "需要符合资格的 ChatGPT 账号及套餐使用授权"}
                  </small>
                </div>
                <div className="connection-actions">
                  {session?.status === "connecting" ? (
                    <button
                      className="secondary small"
                      onClick={() => execute(() => api.cancelSignIn())}
                    >
                      取消登录
                    </button>
                  ) : (
                    <button
                      className="primary small"
                      disabled={pending}
                      onClick={() =>
                        action("等待浏览器授权", async () => {
                          await persist();
                          const s = await api.signIn({ reconsent: true });
                          setSession(s);
                          const b = await api.bootstrap();
                          setProfiles(b.profiles);
                          await onRefresh();
                          notify(
                            s.sharing
                              ? "ChatGPT 已连接，请获取模型并测试连接"
                              : "已登录，但套餐使用权限尚未启用",
                          );
                        })
                      }
                    >
                      Continue with ChatGPT
                      <ExternalLink size={13} />
                    </button>
                  )}
                  {session?.status === "connected" && (
                    <>
                      <button
                        disabled={pending}
                        onClick={() => execute(() => api.usage())}
                      >
                        管理额度
                      </button>
                      <button
                        disabled={pending}
                        onClick={() =>
                          action("正在断开", async () => {
                            await api.signOut();
                            setSession({
                              status: "disconnected",
                              sharing: false,
                            });
                            await onRefresh();
                          })
                        }
                      >
                        断开连接
                      </button>
                    </>
                  )}
                </div>
                {profiles.length > 1 && (
                  <label>
                    已保存账号
                    <select
                      value={session?.profileId || ""}
                      disabled={pending}
                      onChange={(e) =>
                        action("切换账号", async () => {
                          setSession(await api.selectProfile(e.target.value));
                          setModels([]);
                          setConfig((c) => ({ ...c, model: "" }));
                        })
                      }
                    >
                      {profiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.identity?.email || p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {session?.error && (
                  <p className="inline-error">
                    {readableError(session.error.message)}
                  </p>
                )}
              </div>
            ) : config.provider === "deepseek" ? (
              <div className="api-fields">
                <div className="form-row">
                  <label>
                    DeepSeek API 地址
                    <input
                      value={config.deepseekBaseURL || "https://api.deepseek.com"}
                      placeholder="https://api.deepseek.com"
                      onChange={(e) =>
                        setConfig((c) => ({ ...c, deepseekBaseURL: e.target.value }))
                      }
                    />
                  </label>
                  <label>
                    DeepSeek API Key
                    <input
                      type="password"
                      autoComplete="off"
                      value={config.deepseekApiKey}
                      placeholder={
                        config.hasDeepseekKey
                          ? "已加密保存；留空保留现有 Key"
                          : "填写 DeepSeek API Key (sk-...)"
                      }
                      onChange={(e) =>
                        setConfig((c) => ({ ...c, deepseekApiKey: e.target.value }))
                      }
                    />
                  </label>
                </div>
                <div className="ds-preset-row">
                  <span>{models.length ? "官方实时模型：" : "官方常用模型（点击右侧“获取模型”实时同步）："}</span>
                  {(models.length
                    ? models
                    : [
                        { slug: "deepseek-flash", displayName: "deepseek-flash (原生视觉 + 推理)" },
                        { slug: "deepseek-v4-pro", displayName: "deepseek-v4-pro (旗舰推理 · 纯文本)" },
                      ]
                  ).map((m) => (
                    <button
                      key={m.slug}
                      type="button"
                      className={"secondary small " + (config.model === m.slug ? "active-pill" : "")}
                      onClick={() => setConfig((c) => ({ ...c, model: m.slug }))}
                    >
                      {m.displayName || m.slug}
                    </button>
                  ))}
                </div>
                <div className="form-row">
                  <label>
                    思考模式与推理强度（官方参数）
                    <select
                      value={config.deepseekReasoningEffort || "high"}
                      onChange={(e) =>
                        setConfig((c) => ({ ...c, deepseekReasoningEffort: e.target.value }))
                      }
                    >
                      <option value="high">开启思考 · high（官方默认，推荐）</option>
                      <option value="max">开启思考 · max（极限深度推理）</option>
                      <option value="low">开启思考 · low（轻度思考，更快）</option>
                      <option value="none">关闭思考 · disabled（直出最快）</option>
                    </select>
                  </label>
                  <label className="inline-check" style={{ alignSelf: "end", paddingBottom: "8px" }}>
                    <input
                      type="checkbox"
                      checked={config.deepseekAutoVision !== false}
                      onChange={(e) =>
                        setConfig((c) => ({ ...c, deepseekAutoVision: e.target.checked }))
                      }
                    />
                    纯文本主模型读图时自动改用 deepseek-flash（同 Key）
                  </label>
                </div>
                <p className="field-hint">
                  官方地址为 https://api.deepseek.com；deepseek-flash（V4.1-Flash）原生支持图像与思考，deepseek-v4-pro 为纯文本旗舰（开启上方自动视觉后可直接搭配 deepseek-flash 读图）。
                </p>
              </div>
            ) : (
              <div className="api-fields">
                <label>
                  API 地址
                  <input
                    value={config.baseURL}
                    placeholder="https://api.openai.com/v1"
                    onChange={(e) =>
                      setConfig((c) => ({ ...c, baseURL: e.target.value }))
                    }
                  />
                </label>
                <div className="form-row">
                  <label>
                    接口协议
                    <select
                      value={config.mode}
                      onChange={(e) =>
                        setConfig((c) => ({ ...c, mode: e.target.value }))
                      }
                    >
                      <option value="responses">Responses API</option>
                      <option value="chat">Chat Completions（兼容接口）</option>
                    </select>
                  </label>
                  <label>
                    API Key
                    <input
                      type="password"
                      autoComplete="off"
                      value={config.apiKey}
                      placeholder={
                        config.hasApiKey
                          ? "已加密保存；留空保留现有 Key"
                          : "填写你的 API Key"
                      }
                      onChange={(e) =>
                        setConfig((c) => ({ ...c, apiKey: e.target.value }))
                      }
                    />
                  </label>
                </div>
                <p className="field-hint">
                  密钥使用 Windows 账户加密保存在本机，不包含在文献库备份中。
                </p>
              </div>
            )}
            <div className="model-field">
              <label>
                主模型（写作 / 分析 / 对话）
                <input
                  list="model-options"
                  value={config.model}
                  placeholder={
                    config.provider === "deepseek"
                      ? "点击右侧“获取模型”同步官方最新模型（如 deepseek-flash / deepseek-v4-pro）"
                      : "获取模型列表，或填写模型名称"
                  }
                  onChange={(e) =>
                    setConfig((c) => ({ ...c, model: e.target.value }))
                  }
                />
                <datalist id="model-options">
                  {models.map((m) => (
                    <option value={m.slug} key={m.slug}>
                      {m.displayName}
                    </option>
                  ))}
                </datalist>
              </label>
              <button
                className="secondary"
                disabled={pending}
                onClick={() =>
                  action("正在获取模型", async () => {
                    await persist();
                    const list = await api.models("primary");
                    setModels(list);
                    if (list.length) {
                      setConfig((c) => {
                        if (!c.model || !list.some((m) => m.slug === c.model)) {
                          const preferred = list.find((m) => m.slug === "deepseek-flash")?.slug || list[0].slug;
                          return { ...c, model: preferred };
                        }
                        return c;
                      });
                    }
                    notify(
                      `已同步官方 ${list.length} 个模型，可直接点选或从下拉列表选择`,
                    );
                  })
                }
              >
                获取模型
              </button>
            </div>
            <details className="advanced-ai-box" open={config.visionEnabled || !!config.fastModel}>
              <summary>多模型分任务路由（视觉读图 / 轻量加速 / 自定义偏好）</summary>
              <div className="advanced-ai-inner">
                <label className="inline-check">
                  <input
                    type="checkbox"
                    checked={!!config.visionEnabled}
                    onChange={(e) =>
                      setConfig((c) => ({ ...c, visionEnabled: e.target.checked }))
                    }
                  />
                  启用独立视觉模型（仅在发送图片时自动路由，推荐搭配 DeepSeek 使用）
                </label>
                {config.visionEnabled && (
                  <div className="vision-route-box">
                    <div className="form-row">
                      <label>
                        视觉服务来源
                        <select
                          value={config.visionProvider || "api"}
                          onChange={(e) =>
                            setConfig((c) => ({ ...c, visionProvider: e.target.value }))
                          }
                        >
                          <option value="deepseek">DeepSeek 官方视觉（如 deepseek-flash）</option>
                          <option value="api">OpenAI 兼容视觉 API（如 Qwen-VL / GPT-4o / Gemini）</option>
                          <option value="chatgpt">已连接的 ChatGPT 账号</option>
                        </select>
                      </label>
                      {config.visionProvider === "api" && (
                        <label>
                          视觉接口协议
                          <select
                            value={config.visionMode || "chat"}
                            onChange={(e) =>
                              setConfig((c) => ({ ...c, visionMode: e.target.value }))
                            }
                          >
                            <option value="chat">Chat Completions（推荐）</option>
                            <option value="responses">Responses API</option>
                          </select>
                        </label>
                      )}
                    </div>
                    {config.visionProvider === "api" && (
                      <div className="form-row">
                        <label>
                          视觉 API 地址
                          <input
                            value={config.visionBaseURL || ""}
                            placeholder="https://api.openai.com/v1"
                            onChange={(e) =>
                              setConfig((c) => ({ ...c, visionBaseURL: e.target.value }))
                            }
                          />
                        </label>
                        <label>
                          视觉 API Key（留空则复用主 API Key）
                          <input
                            type="password"
                            autoComplete="off"
                            value={config.visionApiKey}
                            placeholder={
                              config.hasVisionKey
                                ? "已单独加密保存；留空保留"
                                : "填写视觉服务 Key 或留空"
                            }
                            onChange={(e) =>
                              setConfig((c) => ({ ...c, visionApiKey: e.target.value }))
                            }
                          />
                        </label>
                      </div>
                    )}
                    <div className="model-field">
                      <label>
                        视觉模型名称
                        <input
                          list="vision-model-options"
                          value={config.visionModel || ""}
                          placeholder="如 gpt-4o / qwen-vl-max / gemini-2.5-flash"
                          onChange={(e) =>
                            setConfig((c) => ({ ...c, visionModel: e.target.value }))
                          }
                        />
                        <datalist id="vision-model-options">
                          {visionModels.map((m) => (
                            <option value={m.slug} key={m.slug}>
                              {m.displayName}
                            </option>
                          ))}
                        </datalist>
                      </label>
                      <button
                        type="button"
                        className="secondary"
                        disabled={pending}
                        onClick={() =>
                          action("正在获取视觉模型", async () => {
                            await persist();
                            const list = await api.models("vision");
                            setVisionModels(list);
                            notify(`已获取 ${list.length} 个视觉候选模型`);
                          })
                        }
                      >
                        获取模型
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        disabled={pending}
                        onClick={() =>
                          action("正在测试视觉模型", async () => {
                            await persist();
                            const r = await api.testConnection("vision");
                            notify("视觉模型连接成功：" + r.text);
                          })
                        }
                      >
                        测试视觉
                      </button>
                    </div>
                  </div>
                )}
                <label>
                  轻量任务模型（可选，用于图注翻译与批量归类；例如主模型用 deepseek-reasoner 时填 deepseek-chat）
                  <input
                    value={config.fastModel || ""}
                    placeholder="留空则统一使用主模型"
                    onChange={(e) =>
                      setConfig((c) => ({ ...c, fastModel: e.target.value }))
                    }
                  />
                </label>
                <label>
                  自定义科研偏好（可选，将附加到系统提示词，如学科方向、术语偏好）
                  <textarea
                    rows={2}
                    maxLength={1500}
                    value={config.customInstructions || ""}
                    placeholder="例如：我的研究方向是肿瘤免疫微环境与单细胞转录组，请优先关注细胞亚群比例、信号通路与临床预后关联。"
                    onChange={(e) =>
                      setConfig((c) => ({ ...c, customInstructions: e.target.value }))
                    }
                  />
                </label>
              </div>
            </details>
            {config.usage && (
              <div className="usage-summary-card">
                <div>
                  <strong>本机累计 AI 用量统计</strong>
                  <small>
                    共 {config.usage.requests || 0} 次请求 · 输入 {(config.usage.promptTokens || 0).toLocaleString()} · 输出 {(config.usage.completionTokens || 0).toLocaleString()} · 总计 {(config.usage.totalTokens || 0).toLocaleString()} tokens
                  </small>
                </div>
                <button
                  type="button"
                  className="secondary small"
                  disabled={pending || !config.usage.requests}
                  onClick={() =>
                    action("正在重置统计", async () => {
                      const next = await api.resetAiUsage();
                      setConfig((c) => ({ ...c, usage: next }));
                      notify("AI 用量统计已清零");
                    })
                  }
                >
                  清零
                </button>
              </div>
            )}
            <div className="settings-actions">
              <button
                className="secondary"
                disabled={pending}
                onClick={() =>
                  action("正在验证真实连接", async () => {
                    await persist();
                    const r = await api.testConnection("primary");
                    notify("模型真实请求成功：" + r.text);
                  })
                }
              >
                <Play size={14} />
                测试连接
              </button>
              <button
                className="primary"
                disabled={pending}
                onClick={() =>
                  action("正在保存", async () => {
                    await persist();
                    notify("设置已保存");
                  })
                }
              >
                <Check size={15} />
                保存设置
              </button>
            </div>
            {pending && (
              <p className="pending-label">
                <Loader2 className="spin" size={14} />
                {working}…
              </p>
            )}
          </div>
        </div>
        <div
          role="tabpanel"
          id="settings-panel-sync"
          aria-labelledby="settings-tab-sync"
          hidden={settingsTab !== "sync"}
        >
          <SyncSettings notify={notify} onRefresh={onRefresh} />
        </div>
        <div
          role="tabpanel"
          id="settings-panel-data"
          aria-labelledby="settings-tab-data"
          hidden={settingsTab !== "data"}
        >
          <div className="settings-section">
            <h3>本地资料与备份</h3>
            <div className="data-path">
              <HardDrive size={18} />
              <div>
                <strong>数据目录</strong>
                <p>{boot.dataDir}</p>
              </div>
              <button onClick={() => execute(() => api.openData())}>
                <FolderOpen size={16} />
              </button>
            </div>
            <div className="settings-actions">
              <button
                className="secondary"
                onClick={() =>
                  action("正在备份文献库", async () => {
                    const p = await api.backup();
                    if (p) notify("备份已保存：" + p);
                  })
                }
                disabled={pending}
              >
                <Archive size={15} />
                备份完整文献库
              </button>
              <button
                className="secondary"
                onClick={() =>
                  action("正在整理并压缩数据库", async () => {
                    const res = await api.compactDatabase();
                    const savedMB = ((res?.reclaimedBytes || 0) / 1048576).toFixed(2);
                    const nowMB = ((res?.afterBytes || 0) / 1048576).toFixed(2);
                    const extras = [
                      res?.cleanedCacheFiles ? `清理 ${res.cleanedCacheFiles} 个旧缓存图/临时文件（${((res.cleanedCacheBytes || 0) / 1048576).toFixed(2)} MB）` : "",
                      res?.squashedTaskRevisions ? `合并清理 ${res.squashedTaskRevisions} 条写作流式冗余版本` : "",
                      res?.orphansRemoved ? `清理 ${res.orphansRemoved} 条孤立历史` : "",
                    ].filter(Boolean).join("，");
                    notify(`数据库已压缩：当前 ${nowMB} MB（释放 ${savedMB} MB${extras ? `，${extras}` : ""}）`);
                  })
                }
                disabled={pending}
              >
                <HardDrive size={15} />
                整理并压缩数据库
              </button>
              <button
                className="secondary"
                onClick={() => onOpenDuplicates?.()}
                disabled={pending}
              >
                <GitMerge size={15} />
                扫描重复文献
              </button>
              <button
                className="secondary"
                onClick={() =>
                  action("正在从书目文件匹配补全", async () => {
                    const r = await api.enrichFromBibFile();
                    if (!r) return;
                    await onRefresh();
                    notify(
                      `已匹配 ${r.name}：共 ${r.totalEntries} 条 · 命中 ${r.matched} 篇 · 补全 ${r.updated} 篇`,
                    );
                  })
                }
                disabled={pending}
              >
                <Upload size={15} />
                从 BibTeX/RIS 补全库
              </button>
              <button
                className="secondary"
                onClick={() =>
                  action("正在重建全文索引", async () => {
                    await api.rebuildIndex();
                    notify("全文搜索索引已重建完成");
                  })
                }
                disabled={pending}
              >
                <RotateCcw size={15} />
                重建搜索索引
              </button>
            </div>
            <label className="inline-check" style={{ marginTop: "12px" }}>
              <input
                type="checkbox"
                checked={boot?.prefs?.autoEnrichMetadata !== false}
                onChange={(e) =>
                  execute(async () => {
                    await api.setPreference("autoEnrichMetadata", e.target.checked);
                    await onRefresh();
                    notify(
                      e.target.checked
                        ? "已开启：导入带 DOI 的 PDF 后自动补全期刊与作者"
                        : "已关闭导入后自动联网补全元数据",
                    );
                  })
                }
              />
              导入 PDF 后自动按 DOI 静默补全期刊名、作者与年份（离线时自动跳过）
            </label>
            <WatchFolderPanel
              initial={boot?.prefs?.watchFolder}
              folders={boot?.stats?.folders || []}
              execute={execute}
              notify={notify}
              onRefresh={onRefresh}
            />
            <p className="field-hint">
              备份包含原文、图片、笔记与总结。关闭程序后可将备份内容恢复至 data
              目录；迁移电脑后重新授权账号。
            </p>
          </div>
        </div>
        <div role="tabpanel" id="settings-panel-about" aria-labelledby="settings-tab-about" hidden={settingsTab!=="about"}>
          <UpdaterPanel boot={boot} execute={execute} notify={notify} />
          <section className="about-card"><div className="about-identity"><div className="about-mark"><BookOpen size={30}/></div><span className="about-eyebrow">LOCAL RESEARCH WORKSPACE</span><h2>PaperDesk</h2><p className="about-description">让阅读更专注，让研究有迹可循。</p><div className="author-profile"><small>DESIGNED & DEVELOPED BY</small><h3>Peng Xia</h3><span>Affiliation</span><p>School of Basic Medical Sciences,<br/>Lanzhou University</p><button className="author-email" onClick={()=>execute(()=>api.openAuthorEmail())}>xp294053@163.com <ExternalLink size={14}/></button></div></div><div className="support-card"><div className="support-bear" aria-hidden="true"><i/><i/><span>ʕ •ᴥ• ʔ</span></div><span className="support-tag">A LITTLE THANK YOU</span><h3>请小熊喝杯热可可</h3><p>如果 PaperDesk 陪你读懂了一张图，<br/>也可以给作者一点小小的鼓励。</p><button className="support-preview" title="放大赞赏码" onClick={()=>setSupportOpen(true)}><div className="support-qr-crop"><img src={supportCode} alt="Peng Xia 微信赞赏码"/></div><span>点击查看清晰赞赏码 ↗</span></button><small>随心支持，感谢每一份温暖 ♡</small></div>{supportOpen&&<div className="support-lightbox" role="dialog" aria-label="微信赞赏码" onClick={()=>setSupportOpen(false)}><button className="support-close" onClick={()=>setSupportOpen(false)} aria-label="关闭赞赏码">×</button><img src={supportCode} alt="微信赞赏码原图" onClick={e=>e.stopPropagation()}/><p>微信扫一扫 · 感谢支持 Peng Xia ♡</p></div>}<small>版本 {boot.version} · 本地文献与逐图阅读工作台</small></section>
        </div>
        <div className="settings-version">
          PaperDesk {boot.version} · 个人本地工作台
        </div>
      </div>
    </Modal>
  );
}

function UpdaterPanel({ boot, execute, notify }) {
  const [st, setSt] = useState(null);
  const [mirrorInput, setMirrorInput] = useState("");
  useEffect(() => {
    api.updaterState?.().then((u) => {
      if (u) {
        setSt(u);
        setMirrorInput(u.customMirror || "");
      }
    }).catch(() => {});
    return api.onEvent((e) => {
      if (e.type === "updateStatus" && e.state) setSt(e.state);
      if (e.type === "configSynced" && e.updater) {
        setSt(e.updater);
        setMirrorInput(e.updater.customMirror || "");
      }
    });
  }, []);
  const busy = ["checking", "downloading", "verifying", "extracting"].includes(st?.status);
  const fmtMb = (b) => (b > 0 ? (b / 1048576).toFixed(1) + " MB" : "");
  const fmtSpeed = (bps) =>
    bps >= 1048576
      ? (bps / 1048576).toFixed(1) + " MB/s"
      : bps >= 1024
        ? Math.round(bps / 1024) + " KB/s"
        : "";
  const togglePref = (patch) =>
    execute(async () => {
      const next = {
        autoCheck: st?.autoCheck !== false,
        autoDownload: !!st?.autoDownload,
        useMirror: st?.useMirror !== false,
        customMirror: mirrorInput.trim(),
        ...patch,
      };
      await api.saveUpdaterSettings(next);
      setSt((cur) => ({ ...(cur || {}), ...next }));
      notify("更新偏好已保存");
    });

  return (
    <section className="updater-card" aria-label="版本更新与无损升级">
      <div className="updater-head">
        <div>
          <strong>GitHub 版本更新与无损升级</strong>
          <small>
            当前版本 v{st?.currentVersion || boot?.version || "0.8.2"}
            {st?.status === "up-to-date" && " · 已是最新版本"}
            {st?.hasUpdate && ` · 发现新版本 v${st.latestVersion}`}
          </small>
        </div>
        <div className="updater-actions">
          <button
            type="button"
            className="secondary small"
            disabled={busy}
            onClick={() =>
              execute(async () => {
                const res = await api.checkForUpdates({ silent: false });
                if (res?.hasUpdate) notify(`发现新版本 v${res.latestVersion}，可一键无损升级`);
                else notify("当前已是最新版本");
              })
            }
          >
            {st?.status === "checking" ? "检查中…" : "检查更新"}
          </button>
          <button
            type="button"
            className="secondary small"
            onClick={() => execute(() => api.openReleasePage(st?.releaseUrl))}
          >
            GitHub Releases ↗
          </button>
        </div>
      </div>

      {st?.error && <p className="updater-error">{st.error}</p>}

      {st?.hasUpdate && (
        <div className="updater-banner">
          <div className="updater-banner-info">
            <strong>{st.releaseName || `PaperDesk v${st.latestVersion}`}</strong>
            {st.assetSize > 0 && (
              <small>
                便携更新包：{fmtMb(st.assetSize)}
                {st.partialBytes > 0 && st.status !== "ready" && !busy
                  ? ` · 已缓存断点 ${fmtMb(st.partialBytes)}，可续传`
                  : ""}
              </small>
            )}
            {st.notes && <pre className="updater-notes">{st.notes.slice(0, 600)}</pre>}
          </div>
          {["downloading", "verifying", "extracting"].includes(st.status) ? (
            <div className="updater-progress-wrap">
              <div className="updater-progress-bar">
                <div style={{ width: `${Math.max(4, st.percent || 0)}%` }} />
              </div>
              <div className="updater-progress-meta">
                <span>
                  {st.status === "downloading"
                    ? `${st.resumed ? "断点续传中" : "正在下载"} ${st.percent || 0}%${st.totalBytes ? `（${fmtMb(st.receivedBytes)} / ${fmtMb(st.totalBytes)}）` : ""}${st.speedBps ? ` · ${fmtSpeed(st.speedBps)}` : ""}${st.source ? ` · ${st.source}` : ""}`
                    : st.status === "verifying"
                      ? "正在验证 SHA-256 校验和…"
                      : "正在解压准备替换程序文件…"}
                </span>
                <button
                  type="button"
                  className="secondary small"
                  onClick={() =>
                    execute(async () => {
                      await api.cancelUpdateDownload();
                      notify("已暂停下载，已下载部分已保留支持断点续传");
                    })
                  }
                >
                  暂停（保留断点）
                </button>
              </div>
            </div>
          ) : st.status === "ready" ? (
            <div className="updater-cta-row">
              <button
                type="button"
                className="primary small"
                onClick={() =>
                  execute(async () => {
                    await api.applyUpdate();
                    notify("正在退出并无损应用更新，请稍候自动重启…");
                  })
                }
              >
                立即重启并无损升级
              </button>
              <button
                type="button"
                className="secondary small"
                onClick={() => execute(() => api.openReleasePage(st.releaseUrl))}
              >
                手动前往 GitHub 下载
              </button>
            </div>
          ) : (
            <div className="updater-cta-row">
              {st.isPackaged && st.downloadUrl && (
                <button
                  type="button"
                  className="primary small"
                  onClick={() =>
                    execute(async () => {
                      const res = await api.downloadUpdate({ autoApply: true });
                      if (res?.paused) notify("下载已暂停，进度已保留");
                    })
                  }
                >
                  {st.partialBytes > 0
                    ? `继续断点续传并升级（已下 ${fmtMb(st.partialBytes)}）`
                    : "一键自动下载并升级"}
                </button>
              )}
              <button
                type="button"
                className="secondary small"
                onClick={() => execute(() => api.openReleasePage(st.releaseUrl))}
              >
                手动前往 GitHub 下载
              </button>
            </div>
          )}
        </div>
      )}

      <div className="updater-toggles">
        <label className="inline-check">
          <input
            type="checkbox"
            checked={st?.autoCheck !== false}
            onChange={(e) => togglePref({ autoCheck: e.target.checked })}
          />
          启动时自动检查 GitHub 新版本
        </label>
        <label className="inline-check">
          <input
            type="checkbox"
            checked={!!st?.autoDownload}
            onChange={(e) => togglePref({ autoDownload: e.target.checked })}
          />
          发现新版本时自动在后台下载，就绪后提示重启升级
        </label>
        <label className="inline-check">
          <input
            type="checkbox"
            checked={st?.useMirror !== false}
            onChange={(e) => togglePref({ useMirror: e.target.checked })}
          />
          启用 GitHub 国内镜像加速（gh-proxy.com / cdn.gh-proxy.com，失败自动回退直连）
        </label>
        {st?.useMirror !== false && (
          <div className="updater-mirror-row">
            <input
              type="url"
              value={mirrorInput}
              placeholder="可选：自定义镜像前缀，如 https://gh-proxy.com/（留空使用内置优选镜像）"
              onChange={(e) => setMirrorInput(e.target.value)}
            />
            <button
              type="button"
              className="secondary small"
              disabled={busy}
              onClick={() => togglePref({ customMirror: mirrorInput.trim() })}
            >
              保存镜像
            </button>
          </div>
        )}
      </div>
      <p className="field-hint" style={{ marginTop: 6, marginBottom: 0 }}>
        安全保障：支持 HTTP Range 断点续传与 SHA-256 校验；升级仅更新程序文件，绝不触碰本机 data/ 目录中的文献、笔记与凭据（升级日志：data/runtime/update.log）。
      </p>
    </section>
  );
}

function WatchFolderPanel({ initial, folders = [], execute, notify, onRefresh }) {
  const [cfg, setCfg] = useState({
    enabled: false,
    path: "",
    folder: "",
    ...(initial || {}),
  });
  return (
    <div className="watch-folder-box">
      <div className="watch-folder-head">
        <strong>监控下载文件夹自动导入（Watch Folder）</strong>
        <label className="inline-check">
          <input
            type="checkbox"
            checked={!!cfg.enabled}
            onChange={(e) => setCfg((c) => ({ ...c, enabled: e.target.checked }))}
          />
          启用自动导入
        </label>
      </div>
      <div className="form-row">
        <label>
          监控目录
          <div className="watch-folder-picker">
            <input
              value={cfg.path || ""}
              placeholder="选择存放新下载 PDF 的本地目录"
              onChange={(e) => setCfg((c) => ({ ...c, path: e.target.value }))}
            />
            <button
              type="button"
              className="secondary small"
              onClick={() =>
                execute(async () => {
                  const chosen = await api.chooseWatchFolder();
                  if (chosen) setCfg((c) => ({ ...c, path: chosen }));
                })
              }
            >
              选择目录
            </button>
          </div>
        </label>
        <label>
          默认归入分类
          <select
            value={cfg.folder || ""}
            onChange={(e) => setCfg((c) => ({ ...c, folder: e.target.value }))}
          >
            <option value="">未分类</option>
            {folders.map((f) => (
              <option key={f.folder} value={f.folder}>
                {f.folder}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="editor-actions" style={{ marginTop: 8 }}>
        <button
          type="button"
          className="secondary small"
          onClick={() =>
            execute(async () => {
              const saved = await api.saveWatchFolder(cfg);
              setCfg(saved);
              await onRefresh?.();
              notify(
                saved.enabled
                  ? `已启用文件夹监控：${saved.path}`
                  : "已关闭文件夹自动导入监控",
              );
            })
          }
        >
          保存监控配置
        </button>
      </div>
    </div>
  );
}

function ImportReport({report,onClose,onOpen}) {
  return <Modal title="导入结果" subtitle={`新增 ${report.added.length} 篇 · 内容重复 ${report.duplicates.length} 篇 · 失败 ${report.errors.length} 篇`} onClose={onClose}>
    <div className="import-report">
      {!!report.duplicates.length && <section><h3>相同内容已在文献库</h3><p>保留原有分类、阅读状态、笔记与解读，记录新的来源文件名。</p>{report.duplicates.map((d,i)=><article key={i}><strong>{d.title||d.name}</strong><small>{d.name} · {d.folder||"未分类"}{d.deleted ? " · 回收站" : ""}</small>{(d.repair?.original||d.repair?.assets>0)&&<p>已补回{d.repair.original ? "原始 PDF" : ""}{d.repair.assets ? `及 ${d.repair.assets} 个附件` : ""}{d.repair.backup ? "；损坏的旧文件已另行备存" : ""}</p>}<button className="secondary" onClick={()=>onOpen(d.id,d.deleted)}>{d.deleted ? "恢复并打开已有文献" : "打开已有文献"}</button></article>)}</section>}
      {!!report.sameName?.length && <section><h3>同名文件，内容不同</h3><p>已作为独立文献保留，原文和笔记互不覆盖。</p>{report.sameName.map((d,i)=><article key={i}><strong>{d.name}</strong><button className="secondary" onClick={()=>onOpen(d.id)}>查看新增文献</button></article>)}</section>}
      {!!report.possibleVersions?.length && <section><h3>发现相同 DOI</h3><p>可能是不同版本或补充材料，已分别保留。可在“文献信息”中手动关联主论文。</p>{report.possibleVersions.map((d,i)=><article key={i}><strong>{d.title}</strong><small>相关：{d.existing.map(x=>x.title).join("；")}</small><button className="secondary" onClick={()=>onOpen(d.id)}>检查文献信息</button></article>)}</section>}
      {!!report.errors.length && <section><h3>未能导入</h3>{report.errors.map((d,i)=><article key={i}><strong>{d.name}</strong><p>{d.error}</p></article>)}</section>}
      <div className="editor-actions"><button className="primary" onClick={onClose}>完成</button></div>
    </div>
  </Modal>;
}

function MetadataModal({ doc, folders, items, onSave, onClose }) {
  const [form, setForm] = useState({
    title: doc.title,
    authors: doc.authors,
    journal: doc.journal || "",
    year: doc.year,
    doi: doc.doi,
    folder: doc.folder,
    tags: doc.tags.join(", "),
    parentId: doc.parentId || "",
  });
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupMsg, setLookupMsg] = useState("");
  const enrichFromOnline = async () => {
    setLookingUp(true);
    setLookupMsg("");
    try {
      const found = await api.lookupMetadata({
        doi: form.doi,
        title: form.title,
      });
      setForm((f) => ({
        ...f,
        title: found.title || f.title,
        authors: found.authors || f.authors,
        journal: found.journal || f.journal,
        year: found.year || f.year,
        doi: found.doi || f.doi,
      }));
      setLookupMsg(`已通过 ${found.source} 补全信息，核对无误后点击保存。`);
    } catch (e) {
      setLookupMsg("联网补全失败：" + readableError(e.message));
    } finally {
      setLookingUp(false);
    }
  };
  return (
    <Modal
      title="文献信息"
      subtitle="校正识别信息，整理分类与标签"
      onClose={onClose}
    >
      <form
        className="metadata-form"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({
            ...form,
            tags: form.tags
              .split(/[,，;；\n]/)
              .map((t) => t.replace(/\s+/g, " ").trim())
              .filter(Boolean),
          });
        }}
      >
        <div className="metadata-enrich-bar">
          <button
            type="button"
            className="secondary small"
            disabled={lookingUp || (!form.doi.trim() && form.title.trim().length < 6)}
            onClick={enrichFromOnline}
          >
            {lookingUp ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
            按 DOI / 标题联网补全信息
          </button>
          {lookupMsg && <small>{lookupMsg}</small>}
        </div>
        {[
          ["title", "标题"],
          ["authors", "作者"],
          ["journal", "期刊"],
          ["year", "年份"],
          ["doi", "DOI"],
          ["folder", "分类"],
          ["tags", "标签（逗号分隔，支持含空格）"],
        ].map(([k, l]) => (
          <label key={k}>
            {l}
            <input
              required={k === "title"}
              value={form[k]}
              list={k === "folder" ? "folder-options" : undefined}
              onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))}
            />
          </label>
        ))}
        <div className="original-info"><strong>原始文件</strong><p>{[...new Set([doc.filename,...(doc.sourceFilenames||[])])].filter(Boolean).join(" · ")}</p><small>内容标识 SHA-256 · {(doc.syncConflict?.key||doc.hash).slice(0,16)}… · 分类与标题的修改不会更改原始 PDF</small></div>
        <datalist id="folder-options">
          {folders.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </datalist>
        <label>
          关联主论文（用于补充材料）
          <select
            value={form.parentId}
            onChange={(e) =>
              setForm((f) => ({ ...f, parentId: e.target.value }))
            }
          >
            <option value="">无</option>
            {items
              .filter((d) => d.id !== doc.id)
              .map((d) => (
                <option value={d.id} key={d.id}>
                  {d.title}
                </option>
              ))}
            {form.parentId && !items.some((d) => d.id === form.parentId) && (
              <option value={form.parentId}>已关联主论文</option>
            )}
          </select>
        </label>
        <div className="editor-actions">
          <button type="button" className="secondary" onClick={onClose}>
            取消
          </button>
          <button className="primary" type="submit">
            <Check size={15} />
            保存信息
          </button>
        </div>
      </form>
    </Modal>
  );
}

createRoot(document.getElementById("root")).render(<App />);
