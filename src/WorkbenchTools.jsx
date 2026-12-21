import React, { useEffect, useRef, useState } from "react";
import {
  X,
  MessageCircle,
  Send,
  Square,
  Loader2,
  FolderOpen,
  Plus,
  Sparkles,
  Search,
  ChevronRight,
  Check,
  ZoomIn,
  Trash2,
  Tags,
  GitMerge,
  SquarePen,
} from "lucide-react";
import { RichText } from "./ReadingTools.jsx";
import "./workbench-tools.css";
const api = window.paperdesk;
const errorText = (e) =>
  e.message.replace(/^Error invoking remote method '[^']+': Error: /, "");

export function FigureOverview({
  figures,
  onOpen,
  onChat,
  onAnalyze,
  onRemove,
  running,
}) {
  return (
    <div className="figure-overview">
      {figures.map((f) => (
        <article className="figure-card overview-card" key={f.id}>
          <header>
            <h3>{f.label}</h3>
            <span className={"status-pill " + f.status}>
              {f.status === "running"
                ? "分析中"
                : f.analysisDraft?.labels?.length
                  ? `已保存 ${f.analysisDraft.panels?.length || 0}/${f.analysisDraft.labels.length} 子图`
                  : f.summary
                    ? "已解读"
                    : f.status === "error"
                      ? "分析失败"
                      : "待解读"}
            </span>
          </header>
          <button
            className="figure-image-wrap"
            onClick={() => onOpen(f)}
            aria-label={"精读 " + f.label}
          >
            <img src={f.imageURL} alt={f.label + " 原图"} loading="lazy" />
            <span className="image-expand">
              <ZoomIn size={15} />
              分栏精读
            </span>
          </button>
          <footer>
            <small>原文第 {f.page} 页</small>
            {(f.manual||/^manual-/.test(f.image||""))&&<button title={"移除 "+f.label} disabled={running} onClick={()=>onRemove(f)}><Trash2 size={15}/>移除</button>}
            <button onClick={() => onChat(f)} title={f.label + " AI 提问"}>
              <MessageCircle size={16} />
              AI 提问
            </button>
            {!f.summary && (
              <button disabled={running} onClick={() => onAnalyze(f.id)}>
                <Sparkles size={15} />
                解析
              </button>
            )}
          </footer>
        </article>
      ))}
    </div>
  );
}

export { FigureChat } from "./FigureChat.jsx";

function ToolModal({ title, onClose, children, wide = false }) {
  return (
    <div className="management-overlay">
      <section
        className={"management-modal " + (wide ? "wide" : "")}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <h2>{title}</h2>
          <button title="关闭窗口" onClick={onClose}>
            <X size={21} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
export function RenameFolderDialog({ folder, onClose, onRenamed }) {
  const [name, setName] = useState(folder.split("/").at(-1)),
    [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const parent = folder.includes("/")
    ? folder.slice(0, folder.lastIndexOf("/"))
    : "";
  return (
    <ToolModal
      title="重命名分类"
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <form
        className="rename-folder-form"
        onSubmit={async (e) => {
          e.preventDefault();
          const value = name.trim();
          if (!value || /[\\/]/.test(value)) {
            setError(
              "请输入分类名称；名称不能包含 / 或 \\。移动目录请使用“移动或管理分类”。",
            );
            return;
          }
          setPending(true);
          setError("");
          try {
            const next = parent ? parent + "/" + value : value;
            await api.renameFolder(folder, next);
            await onRenamed(folder, next);
            onClose();
          } catch (e) {
            setError(errorText(e));
          } finally {
            setPending(false);
          }
        }}
      >
        <p className="rename-current-path">
          当前分类：<span>{folder}</span>
        </p>
        <label>
          新分类名称
          <input
            aria-label="新分类名称"
            autoFocus
            onFocus={(e) => e.target.select()}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={180}
            disabled={pending}
          />
        </label>
        <p className="rename-folder-hint">
          所属目录：{parent || "顶层分类"}
          。子分类和其中的文献会一起更新，PDF、笔记和对话保留。
        </p>
        {error && (
          <p className="tool-error" role="alert">
            {error}
          </p>
        )}
        <div className="editor-actions">
          <button
            type="button"
            className="secondary"
            disabled={pending}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="submit"
            className="primary"
            disabled={pending || !name.trim()}
          >
            {pending ? "正在保存…" : "保存名称"}
          </button>
        </div>
      </form>
    </ToolModal>
  );
}
export function FolderManager({
  folders,
  onClose,
  onRefresh,
  initialFolder = "",
  onRename,
}) {
  const [selected, setSelected] = useState(initialFolder),
    [name, setName] = useState(initialFolder),
    [mode, setMode] = useState(initialFolder ? "rename" : "create"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [deleting, setDeleting] = useState(false);
  const run = async (fn) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await onRefresh();
      setName("");
      setSelected("");
      setMode("create");
      setDeleting(false);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <ToolModal title="分类管理" onClose={onClose}>
      <div className="folder-manager">
        <p>每篇文献一个主分类，跨课题关联使用标签。路径用 / 分级。</p>
        <div className="folder-tree-manage">
          {folders.map((f) => (
            <button
              className={selected === f.folder ? "active" : ""}
              key={f.folder}
              disabled={busy}
              style={{ paddingLeft: 14 + f.depth * 20 }}
              onClick={() => {
                setSelected(f.folder);
                setName(f.folder);
                setMode("rename");
                setDeleting(false);
              }}
            >
              <FolderOpen size={17} />
              <span>{f.name || f.folder}</span>
              <small>{f.n} 篇</small>
            </button>
          ))}
          {!folders.length && <p>还没有分类，创建你的第一个研究目录。</p>}
        </div>
        <div className="inline-actions">
          {onRename && (
            <button
              className="secondary small"
              disabled={busy || !selected}
              onClick={() => onRename(selected)}
            >
              重命名
            </button>
          )}
          <button
            className="secondary small"
            disabled={busy}
            onClick={() => {
              setMode("create");
              setName("");
              setDeleting(false);
            }}
          >
            新建分类
          </button>
          <button
            className="secondary small"
            disabled={busy || !selected}
            onClick={() => {
              setMode("create");
              setName(selected + "/");
              setDeleting(false);
            }}
          >
            新建子分类
          </button>
          <button
            className="text-link"
            disabled={busy || !selected}
            onClick={() => setDeleting(true)}
          >
            删除所选分类
          </button>
        </div>
        {deleting ? (
          <div className="folder-delete-confirm">
            <p>
              删除“{selected}
              ”及其子分类？其中的文献回到未分类，PDF、笔记和对话均保留。
            </p>
            <button className="secondary" onClick={() => setDeleting(false)}>
              取消
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() => run(() => api.removeFolder(selected))}
            >
              删除分类
            </button>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(() =>
                mode === "create"
                  ? api.createFolder(name)
                  : api.renameFolder(selected, name),
              );
            }}
          >
            <label>
              {mode === "create" ? "新分类路径" : "重命名或移动到路径"}
              <input
                aria-label="分类路径"
                disabled={busy}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：肿瘤研究/空间组学"
                required
                maxLength={240}
              />
            </label>
            <button className="primary" disabled={busy || !name.trim()}>
              {busy
                ? "正在保存…"
                : mode === "create"
                  ? "创建分类"
                  : "保存名称与位置"}
            </button>
          </form>
        )}
        {error && (
          <p className="tool-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </ToolModal>
  );
}

export function ClassificationDialog({ ids, folders, onClose, onApplied }) {
  const [rows, setRows] = useState([]),
    [chosen, setChosen] = useState({}),
    [progress, setProgress] = useState(null),
    [started, setStarted] = useState(false),
    [running, setRunning] = useState(false),
    [error, setError] = useState(""),
    [saving, setSaving] = useState(false),
    request = useRef(crypto.randomUUID());
  useEffect(
    () =>
      api.onEvent((e) => {
        if (
          e.type === "classificationProgress" &&
          e.requestId === request.current
        )
          setProgress(e);
      }),
    [],
  );
  const start = async () => {
    setStarted(true);
    setRunning(true);
    setError("");
    try {
      const result = await api.classifyArticles(ids, request.current);
      setRows(result);
      setChosen(
        Object.fromEntries(
          result.filter((r) => !r.error).map((r) => [r.id, true]),
        ),
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setRunning(false);
    }
  };
  const edit = (id, patch) =>
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const close = () => {
    if (running) api.cancelClassification(request.current);
    onClose();
  };
  return (
    <ToolModal title="AI 辅助归类" onClose={close} wide>
      <div className="classification-content">
        <p>
          根据所选 {ids.length}{" "}
          篇文章的内容建议主分类与标签。优先使用已有分类；点击采纳后才会修改文献库。
        </p>
        {!started && (
          <button className="primary" onClick={start}>
            <Sparkles size={16} />
            生成分类建议
          </button>
        )}
        {running && (
          <div className="classification-progress" role="status">
            <Loader2 className="spin" size={18} />
            <span>
              正在阅读文章并归类 · {progress?.current || 1}/{ids.length}
              <small>{progress?.title || "准备文章上下文…"}</small>
            </span>
            <button onClick={() => api.cancelClassification(request.current)}>
              停止
            </button>
          </div>
        )}
        <datalist id="classification-folders">
          {folders.map((f) => (
            <option key={f.folder} value={f.folder} />
          ))}
        </datalist>
        {rows.map((r) => (
          <article className="classification-row" key={r.id}>
            <header>
              <input
                aria-label={"采纳 " + r.title}
                type="checkbox"
                disabled={!!r.error}
                checked={!!chosen[r.id]}
                onChange={(e) =>
                  setChosen((s) => ({ ...s, [r.id]: e.target.checked }))
                }
              />
              <h3>{r.title}</h3>
            </header>
            {r.error ? (
              <p className="tool-error">{r.error}</p>
            ) : (
              <>
                <div className="classification-fields">
                  <label>
                    主分类{" "}
                    {r.folder &&
                      !folders.some((f) => f.folder === r.folder) && (
                        <small>建议新建</small>
                      )}
                    <input
                      aria-label="建议分类"
                      list="classification-folders"
                      value={r.folder}
                      onChange={(e) => edit(r.id, { folder: e.target.value })}
                    />
                  </label>
                  <label>
                    标签（空格分隔）
                    <input
                      aria-label="建议标签"
                      value={r.tags.join(" ")}
                      onChange={(e) =>
                        edit(r.id, { tags: e.target.value.split(/\s+/) })
                      }
                    />
                  </label>
                </div>
                <p>{r.reason}</p>
              </>
            )}
          </article>
        ))}
        {error && (
          <p className="tool-error" role="alert">
            {error}
          </p>
        )}
        {!!rows.length && !running && (
          <footer className="management-footer">
            <span>
              将采纳 {rows.filter((r) => chosen[r.id] && !r.error).length}{" "}
              条建议
            </span>
            <button
              className="primary"
              disabled={saving || !rows.some((r) => chosen[r.id] && !r.error)}
              onClick={async () => {
                setSaving(true);
                try {
                  await api.applyClassification(
                    rows.filter((r) => chosen[r.id] && !r.error),
                  );
                  await onApplied();
                  onClose();
                } catch (e) {
                  setError(errorText(e));
                } finally {
                  setSaving(false);
                }
              }}
            >
              <Check size={16} />
              采纳所选建议
            </button>
          </footer>
        )}
      </div>
    </ToolModal>
  );
}

export function SearchResults({ query, options, onSelect }) {
  const [results, setResults] = useState([]),
    [status, setStatus] = useState(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const run = () =>
      api
        .searchEverything(query, options)
        .then((r) => {
          if (active) {
            setResults(r);
            setLoading(false);
          }
        })
        .catch((e) => {
          if (active) {
            setError(errorText(e));
            setLoading(false);
          }
        });
    const t = setTimeout(run, 180);
    api.indexStatus().then((s) => {
      if (active) setStatus(s);
    });
    const off = api.onEvent((e) => {
      if (e.type === "indexStatus") {
        setStatus(e);
        if (e.status === "done") run();
      }
      if (e.type === "library") run();
    });
    return () => {
      active = false;
      clearTimeout(t);
      off();
    };
  }, [query, JSON.stringify(options)]);
  return (
    <div className="search-results">
      <div className="search-results-label">
        <Search size={14} />
        全文搜索 · 最多显示 60 处命中
      </div>
      {status?.status === "running" && (
        <p role="status">
          正在建立索引 {status.completed}/{status.total}
        </p>
      )}
      {status?.status === "error" && (
        <p className="tool-error">索引建立失败：{status.error}</p>
      )}
      {loading ? (
        <p>正在搜索…</p>
      ) : (
        results.map((r, i) => (
          <button
            key={r.docId + r.target + r.figureId + i}
            onClick={() => onSelect(r)}
          >
            <h3>{r.title}</h3>
            <small>
              {r.heading}
              {(r.target === "body" || r.target === "annotation") && r.page
                ? " · 第 " + r.page + " 页"
                : ""}
            </small>
            <p>{r.snippet}</p>
            <span>
              打开命中位置 <ChevronRight size={12} />
            </span>
          </button>
        ))
      )}
      {!loading && !results.length && !error && <p>没有找到匹配内容。</p>}
      {error && (
        <p className="tool-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function ComparePapersDialog({ ids, titles = [], onClose, notify }) {
  const [question, setQuestion] = useState(
    "请横向对比这几篇论文的核心科学问题、实验设计/方法、关键图表发现及结论差异，并归纳尚未解决的研究空白。",
  );
  const [messages, setMessages] = useState([]);
  const [streaming, setStreaming] = useState("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef("");
  const scrollRef = useRef(null);
  useEffect(() => {
    const off = api.onEvent((e) => {
      if (e.type === "comparePapersDelta" && e.requestId === requestId.current) {
        setStreaming((prev) => prev + e.delta);
      }
    });
    return () => {
      off();
      if (requestId.current)
        api.cancelComparePapers(requestId.current).catch(() => {});
    };
  }, []);
  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages.length, streaming]);
  const presets = [
    "对比这几篇论文的研究设计、模型/样本、核心发现与结论异同。",
    "提炼这几篇论文可复用的关键实验方法、对照设置与主要评价指标。",
    "基于这几篇论文的局限与空白，提出 2–3 个有价值的后续研究切入点。",
  ];
  const buildMarkdown = () => {
    const header = [
      `# 跨文献 AI 综合对比（${titles.length || ids.length} 篇）`,
      titles.length
        ? titles.map((t, i) => `${i + 1}. ${t}`).join("\n")
        : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    const body = messages
      .map((m) =>
        m.role === "user" ? `## 提问\n\n${m.content}` : `## AI 分析\n\n${m.content}`,
      )
      .join("\n\n---\n\n");
    return `${header}\n\n---\n\n${body}`;
  };
  const run = async (e) => {
    e?.preventDefault();
    const q = question.trim();
    if (!q || running) return;
    const id = crypto.randomUUID();
    requestId.current = id;
    const history = [...messages];
    setMessages((prev) => [...prev, { role: "user", content: q }]);
    setQuestion("");
    setRunning(true);
    setError("");
    setStreaming("");
    try {
      const res = await api.comparePapers(ids, q, id, history);
      const finalAns = res?.answer || "";
      setMessages((prev) => [...prev, { role: "assistant", content: finalAns }]);
      setStreaming("");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setRunning(false);
      if (requestId.current === id) requestId.current = "";
    }
  };
  return (
    <ToolModal
      title={`跨文献多轮 AI 问答（已选 ${ids.length} 篇）`}
      wide
      onClose={() => {
        if (running && requestId.current)
          api.cancelComparePapers(requestId.current).catch(() => {});
        onClose();
      }}
    >
      <div className="compare-dialog">
        {titles.length > 0 && (
          <details className="compare-papers-list">
            <summary>查看已选文献列表（{titles.length} 篇 · 自动引入整篇速读与 PDF 荧光笔标注）</summary>
            <ol>
              {titles.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ol>
          </details>
        )}
        {!messages.length && (
          <div className="compare-presets">
            {presets.map((p, i) => (
              <button
                key={i}
                type="button"
                className="secondary small"
                disabled={running}
                onClick={() => setQuestion(p)}
              >
                {p.slice(0, 18)}…
              </button>
            ))}
          </div>
        )}
        {(messages.length > 0 || streaming) && (
          <div className="compare-thread" ref={scrollRef}>
            {messages.map((m, i) => (
              <article
                key={i}
                className={"compare-turn " + (m.role === "user" ? "user" : "assistant")}
              >
                <small>{m.role === "user" ? "你的问题" : "AI 跨文献综合分析"}</small>
                <RichText value={m.content} />
              </article>
            ))}
            {streaming && (
              <article className="compare-turn assistant streaming">
                <small>AI 正在分析…</small>
                <RichText value={streaming} />
              </article>
            )}
          </div>
        )}
        <form onSubmit={run} className="compare-form">
          <textarea
            rows={messages.length ? 2 : 3}
            value={question}
            disabled={running}
            placeholder={
              messages.length
                ? "继续追问（如：帮我把上述差异整理成三线表 / 写一段 Introduction 综述段落）…"
                : "输入你想跨文献对比或综合分析的问题…"
            }
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                run();
              }
            }}
          />
          <div className="editor-actions">
            {running ? (
              <button
                type="button"
                className="secondary"
                onClick={() =>
                  requestId.current && api.cancelComparePapers(requestId.current)
                }
              >
                <Square size={14} />
                停止生成
              </button>
            ) : (
              <button type="submit" className="primary" disabled={!question.trim()}>
                <Send size={14} />
                {messages.length ? "继续追问" : "开始跨文献分析"}
              </button>
            )}
            {messages.length > 0 && !running && (
              <>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    api.copyText(buildMarkdown());
                    notify?.("完整跨文献对话已复制");
                  }}
                >
                  复制完整对话
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={async () => {
                    const p = await api.saveCompareMarkdown(
                      `跨文献对比-${ids.length}篇`,
                      buildMarkdown(),
                    );
                    if (p) notify?.("跨文献对比已导出：" + p);
                  }}
                >
                  导出 Markdown
                </button>
                <button
                  type="button"
                  className="text-link"
                  onClick={() => {
                    setMessages([]);
                    setStreaming("");
                    setError("");
                  }}
                >
                  清空对话
                </button>
              </>
            )}
          </div>
        </form>
        {running && !streaming && (
          <p className="pending-label">
            <Loader2 className="spin" size={14} />
            正在综合分析 {ids.length} 篇文献…
          </p>
        )}
        {error && (
          <p className="tool-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </ToolModal>
  );
}

export function TagManagerModal({ tagCounts = [], onClose, onChanged, notify }) {
  const [editingTag, setEditingTag] = useState("");
  const [draftName, setDraftName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (fn, msg) => {
    setBusy(true);
    setError("");
    try {
      const r = await fn();
      setEditingTag("");
      setDraftName("");
      await onChanged?.();
      if (msg) notify?.(typeof msg === "function" ? msg(r) : msg);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <ToolModal title="标签管理" onClose={onClose}>
      <div className="tag-manager">
        <p className="field-hint">
          支持含空格的英文科研标签（如 <code>single cell</code>）。将标签重命名为已有标签名时会自动合并。
        </p>
        {error && (
          <p className="tool-error" role="alert">
            {error}
          </p>
        )}
        <div className="tag-manager-list">
          {!tagCounts.length && <p className="nav-hint">当前文献库暂无标签。</p>}
          {tagCounts.map(({ tag, n }) => (
            <div className="tag-manager-row" key={tag}>
              {editingTag === tag ? (
                <form
                  className="tag-rename-inline"
                  onSubmit={(e) => {
                    e.preventDefault();
                    run(
                      () => api.renameTag(tag, draftName),
                      (r) => `已更新 ${r?.updated || 0} 篇文献的标签`,
                    );
                  }}
                >
                  <input
                    autoFocus
                    value={draftName}
                    maxLength={60}
                    disabled={busy}
                    onChange={(e) => setDraftName(e.target.value)}
                    placeholder="输入新名称（重名将合并）"
                  />
                  <button
                    type="submit"
                    className="primary small"
                    disabled={busy || !draftName.trim()}
                  >
                    保存
                  </button>
                  <button
                    type="button"
                    className="secondary small"
                    disabled={busy}
                    onClick={() => setEditingTag("")}
                  >
                    取消
                  </button>
                </form>
              ) : (
                <>
                  <span className="tag-manager-name">
                    <Tags size={14} />
                    <strong>#{tag}</strong>
                    <small>{n} 篇</small>
                  </span>
                  <div className="tag-manager-actions">
                    <button
                      type="button"
                      className="secondary small"
                      disabled={busy}
                      onClick={() => {
                        setEditingTag(tag);
                        setDraftName(tag);
                      }}
                    >
                      <SquarePen size={13} />
                      重命名 / 合并
                    </button>
                    <button
                      type="button"
                      className="text-link danger-link"
                      disabled={busy}
                      onClick={() =>
                        run(
                          () => api.deleteTag(tag),
                          (r) => `已从 ${r?.updated || 0} 篇文献移除标签 #${tag}`,
                        )
                      }
                    >
                      <Trash2 size={13} />
                      删除
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      </div>
    </ToolModal>
  );
}

export function BatchTagModal({ ids, allTags = [], onClose, onApplied, notify }) {
  const [mode, setMode] = useState("add");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const parsed = input
    .split(/[,，;；\n]/)
    .map((t) => t.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const addChip = (t) => {
    const cur = parsed;
    if (cur.some((x) => x.toLowerCase() === t.toLowerCase())) return;
    setInput(cur.length ? cur.join(", ") + ", " + t : t);
  };
  const submit = async (e) => {
    e.preventDefault();
    if (!parsed.length) return;
    setBusy(true);
    setError("");
    try {
      await api.bulkModify(
        ids,
        mode === "add" ? { addTags: parsed } : { removeTags: parsed },
      );
      await onApplied?.();
      notify?.(
        mode === "add"
          ? `已为 ${ids.length} 篇文献追加 ${parsed.length} 个标签`
          : `已从 ${ids.length} 篇文献移除 ${parsed.length} 个标签`,
      );
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <ToolModal title={`批量标签（已选 ${ids.length} 篇）`} onClose={onClose}>
      <form className="batch-tag-form" onSubmit={submit}>
        <div className="segmented batch-tag-mode">
          <button
            type="button"
            className={mode === "add" ? "selected" : ""}
            onClick={() => setMode("add")}
          >
            追加标签（保留原有）
          </button>
          <button
            type="button"
            className={mode === "remove" ? "selected" : ""}
            onClick={() => setMode("remove")}
          >
            移除指定标签
          </button>
        </div>
        <label>
          标签（逗号或换行分隔，允许标签内含空格）
          <input
            autoFocus
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="例如：single cell, 肿瘤免疫, 重点精读"
            disabled={busy}
          />
        </label>
        {!!allTags.length && (
          <div className="batch-tag-suggestions">
            <small>快速点选已有标签：</small>
            <div className="tag-cloud">
              {allTags.slice(0, 30).map((t) => (
                <button
                  type="button"
                  key={t}
                  onClick={() => addChip(t)}
                  disabled={busy}
                >
                  #{t}
                </button>
              ))}
            </div>
          </div>
        )}
        {error && (
          <p className="tool-error" role="alert">
            {error}
          </p>
        )}
        <div className="editor-actions">
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="submit"
            className="primary"
            disabled={busy || !parsed.length}
          >
            <Check size={15} />
            {mode === "add" ? "应用追加" : "应用移除"}
          </button>
        </div>
      </form>
    </ToolModal>
  );
}

export function DuplicateManagerModal({ onClose, onMerged, onOpenDoc, notify }) {
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedKeep, setSelectedKeep] = useState({});
  const [busyKey, setBusyKey] = useState("");
  const [error, setError] = useState("");
  const scan = async () => {
    setLoading(true);
    setError("");
    try {
      const list = await api.findDuplicates();
      setGroups(list || []);
      setSelectedKeep(
        Object.fromEntries(
          (list || []).map((g) => [g.key, g.recommendedKeepId]),
        ),
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    scan();
  }, []);
  const mergeGroup = async (g) => {
    const keepId = selectedKeep[g.key] || g.recommendedKeepId;
    const dropIds = g.items.map((x) => x.id).filter((id) => id !== keepId);
    setBusyKey(g.key);
    setError("");
    try {
      await api.mergeDuplicates(keepId, dropIds);
      await scan();
      await onMerged?.(keepId);
      notify?.(
        `已无损合并 ${dropIds.length} 篇重复文献（笔记、图解、对话与标注已保留，旧副本已移入回收站）`,
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusyKey("");
    }
  };
  return (
    <ToolModal title="重复文献检测与无损合并" onClose={onClose} wide>
      <div className="dup-manager">
        <p className="field-hint">
          自动按相同 DOI 及标题高度相似扫描文献库。合并时会把所有图解、AI 对话、笔记、PDF 标注和标签汇总到保留的主文献，其余副本安全移入回收站。
        </p>
        {error && (
          <p className="tool-error" role="alert">
            {error}
          </p>
        )}
        {loading ? (
          <p className="pending-label">
            <Loader2 className="spin" size={15} />
            正在扫描重复文献…
          </p>
        ) : !groups.length ? (
          <div className="dup-empty">
            <Check size={28} />
            <h3>文献库非常整洁</h3>
            <p>未发现相同 DOI 或标题高度相似的重复文献。</p>
          </div>
        ) : (
          <div className="dup-groups">
            {groups.map((g) => {
              const keepId = selectedKeep[g.key] || g.recommendedKeepId;
              return (
                <section className="dup-group-card" key={g.key}>
                  <header>
                    <span className="dup-reason-badge">{g.reason}</span>
                    <strong>发现 {g.items.length} 份疑似重复</strong>
                    <button
                      type="button"
                      className="primary small"
                      disabled={!!busyKey}
                      onClick={() => mergeGroup(g)}
                    >
                      <GitMerge size={14} />
                      {busyKey === g.key ? "正在合并…" : "无损合并此组"}
                    </button>
                  </header>
                  <div className="dup-items">
                    {g.items.map((item) => (
                      <label
                        key={item.id}
                        className={
                          "dup-item-row " + (keepId === item.id ? "chosen" : "")
                        }
                      >
                        <input
                          type="radio"
                          name={"keep-" + g.key}
                          checked={keepId === item.id}
                          onChange={() =>
                            setSelectedKeep((s) => ({ ...s, [g.key]: item.id }))
                          }
                        />
                        <div className="dup-item-body">
                          <div className="dup-item-title">
                            <strong>{item.title}</strong>
                            {item.id === g.recommendedKeepId && (
                              <span className="dup-rec-tag">推荐保留</span>
                            )}
                          </div>
                          <small>
                            {[
                              item.year || "年份未知",
                              item.journal,
                              item.folder || "未分类",
                              item.state,
                              item.filename,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                          <div className="dup-item-metrics">
                            <span>
                              图解 {item.completedCount}/{item.figureCount}
                            </span>
                            <span>对话 {item.chatCount} 条</span>
                            <span>标注 {item.annotationCount} 处</span>
                            <span>笔记 {item.noteLength} 字</span>
                            <button
                              type="button"
                              className="text-link"
                              onClick={(e) => {
                                e.preventDefault();
                                onOpenDoc?.(item.id);
                                onClose();
                              }}
                            >
                              查看文献
                            </button>
                          </div>
                        </div>
                      </label>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </ToolModal>
  );
}
