import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  FileText,
  FolderOpen,
  Sparkles,
  GitMerge,
  Tags,
  Settings,
  Upload,
  SquarePen,
  Star,
  BookOpen,
  BookMarked,
  CheckCircle2,
  Clock,
  Highlighter,
  Inbox,
  RefreshCw,
} from "lucide-react";

const api = window.paperdesk;

export function CommandPalette({
  folders = [],
  items = [],
  onClose,
  onSelectDoc,
  onSelectFolder,
  onSelectFilter,
  onAction,
}) {
  const [query, setQuery] = useState("");
  const [remoteDocs, setRemoteDocs] = useState([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setRemoteDocs([]);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      api
        .list({ query: q, limit: 12 })
        .then((r) => {
          if (alive) setRemoteDocs(r?.items || []);
        })
        .catch(() => {});
    }, 120);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [query]);

  const entries = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = (s) => !q || String(s || "").toLowerCase().includes(q);
    const list = [];

    const actions = [
      { id: "act-import", label: "导入 PDF 文献", hint: "文件", icon: Upload, run: () => onAction("import-files") },
      { id: "act-writing", label: "打开文章写作工作台", hint: "写作", icon: SquarePen, run: () => onAction("writing") },
      { id: "act-dup", label: "扫描重复文献并无损合并", hint: "工具", icon: GitMerge, run: () => onAction("duplicates") },
      { id: "act-tags", label: "打开标签管理器", hint: "工具", icon: Tags, run: () => onAction("tags") },
      { id: "act-bib", label: "从 BibTeX / RIS 批量匹配补全文献库", hint: "元数据", icon: Sparkles, run: () => onAction("bib-enrich") },
      { id: "act-sync", label: "立即执行 WebDAV 同步", hint: "同步", icon: RefreshCw, run: () => onAction("sync") },
      { id: "act-theme", label: "切换浅色 / 深色外观", hint: "外观", icon: Sparkles, run: () => onAction("toggle-theme") },
      { id: "act-settings", label: "打开设置与 AI 接入", hint: "设置", icon: Settings, run: () => onAction("settings") },
    ];

    const views = [
      { id: "view-unread", label: "待读文献", hint: "视图", icon: BookOpen, run: () => onSelectFilter("unread") },
      { id: "view-reading", label: "在读文献", hint: "视图", icon: BookMarked, run: () => onSelectFilter("reading") },
      { id: "view-done", label: "已读文献", hint: "视图", icon: CheckCircle2, run: () => onSelectFilter("done") },
      { id: "view-starred", label: "重点星标", hint: "智能视图", icon: Star, run: () => onSelectFilter("starred") },
      { id: "view-unclassified", label: "未分类文献", hint: "智能视图", icon: Inbox, run: () => onSelectFilter("unclassified") },
      { id: "view-annotated", label: "有标注/笔记的文献", hint: "智能视图", icon: Highlighter, run: () => onSelectFilter("annotated") },
      { id: "view-recent", label: "最近阅读", hint: "智能视图", icon: Clock, run: () => onSelectFilter("recent") },
    ];

    const docsSource = q ? remoteDocs : items.slice(0, 8);
    for (const d of docsSource) {
      list.push({
        id: "doc-" + d.id,
        group: "文献",
        label: d.title,
        hint: [d.journal, d.year, d.state].filter(Boolean).join(" · "),
        icon: FileText,
        run: () => onSelectDoc(d.id),
      });
    }
    for (const f of folders) {
      if (match(f.folder)) {
        list.push({
          id: "fol-" + f.folder,
          group: "分类",
          label: f.folder,
          hint: `${f.n} 篇`,
          icon: FolderOpen,
          run: () => onSelectFolder(f.folder),
        });
      }
    }
    for (const v of views) {
      if (match(v.label + " " + v.hint)) list.push({ ...v, group: "视图" });
    }
    for (const a of actions) {
      if (match(a.label + " " + a.hint)) list.push({ ...a, group: "命令" });
    }
    return list.slice(0, 28);
  }, [query, remoteDocs, items, folders, onSelectDoc, onSelectFolder, onSelectFilter, onAction]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, entries.length]);

  const runEntry = (entry) => {
    if (!entry) return;
    onClose();
    entry.run();
  };

  return (
    <div
      className="cmd-palette-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cmd-palette" role="dialog" aria-modal="true" aria-label="快捷命令面板">
        <div className="cmd-palette-input">
          <Search size={17} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) => Math.min(entries.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                runEntry(entries[activeIdx]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
            placeholder="搜索文献、分类、智能视图或执行命令…（↑↓ 移动，Enter 执行）"
          />
          <kbd>Esc</kbd>
        </div>
        <div className="cmd-palette-list">
          {!entries.length && <p className="cmd-empty">没有匹配项</p>}
          {entries.map((item, idx) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className={"cmd-item " + (idx === activeIdx ? "active" : "")}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => runEntry(item)}
              >
                <Icon size={15} />
                <span className="cmd-label">{item.label}</span>
                {item.hint && <small className="cmd-hint">{item.hint}</small>}
                <span className="cmd-group">{item.group}</span>
              </button>
            );
          })}
        </div>
        <footer className="cmd-palette-foot">
          <span>快捷键：<code>Ctrl+K</code> 命令面板</span>
          <span><code>↑/↓</code> 切换文献</span>
          <span><code>←/→</code> 逐图切换</span>
          <span><code>O</code> 原文</span>
          <span><code>S</code> 星标</span>
          <span><code>1/2/3</code> 状态</span>
        </footer>
      </div>
    </div>
  );
}
