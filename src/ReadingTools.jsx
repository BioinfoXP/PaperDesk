import React, { useEffect, useRef, useState } from "react";
import "./reading-tools.css";
import { CaptionView, AnalysisStatus } from "./TaskFeedback.jsx";
import "./readability.css";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { normalizeText, legacyPanels } from "./reading-format.mjs";
import {
  X,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Move,
  Sparkles,
  Check,
  Loader2,
  Square,
  NotebookPen,
  ArrowDownToLine,
  Undo2,
  ArrowUpRight,
  ScanLine,
  FileText,
  ExternalLink,
} from "lucide-react";
const api = window.paperdesk;
const message = (e) =>
  e.message.replace(/^Error invoking remote method '[^']+': Error: /, "");
export function RichText({ value }) {
  return (
    <div className="rich-text">
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          img: () => null,
          a: ({ children }) => <span>{children}</span>,
        }}
      >
        {normalizeText(value)}
      </Markdown>
    </div>
  );
}
const FONT_SIZE_OPTIONS = [11, 12, 13, 14, 15, 16, 17, 18, 20];
function parseFontSizePx(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 14;
  // Support both numeric px values (11..20) and legacy scale multipliers (0.75..1.6 -> px)
  const px = n >= 10 ? Math.round(n) : Math.round(n * 14);
  return Math.max(11, Math.min(20, px));
}
export function FontControls() {
  const readPx = () => {
    try {
      return parseFontSizePx(localStorage.getItem("paperdesk-font-scale"));
    } catch {
      return 14;
    }
  };
  const readTheme = () => {
    try {
      return localStorage.getItem("paperdesk-theme") || "light";
    } catch {
      return "light";
    }
  };
  const [fontPx, setFontPx] = useState(readPx);
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => {
    const apply = () => {
      const px = readPx();
      const scale = Number((px / 14).toFixed(4));
      const sidebarScale = Number(Math.min(1.06, Math.max(0.78, scale)).toFixed(4));
      setFontPx(px);
      document.documentElement.style.setProperty("--text-scale", String(scale));
      document.documentElement.style.setProperty("--sidebar-scale", String(sidebarScale));
    };
    apply();
    window.addEventListener("paperdesk-font-change", apply);
    return () => window.removeEventListener("paperdesk-font-change", apply);
  }, []);
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    const applyTheme = () => {
      const mode = readTheme();
      setTheme(mode);
      const resolved = mode === "auto" ? (mq?.matches ? "dark" : "light") : mode;
      document.documentElement.dataset.theme = resolved;
      api?.syncTheme?.(resolved).catch?.(() => {});
    };
    applyTheme();
    window.addEventListener("paperdesk-theme-change", applyTheme);
    mq?.addEventListener?.("change", applyTheme);
    return () => {
      window.removeEventListener("paperdesk-theme-change", applyTheme);
      mq?.removeEventListener?.("change", applyTheme);
    };
  }, []);
  return (
    <div className="appearance-controls">
      <label className="font-controls">
        字号
        <select
          aria-label="界面字号"
          value={String(fontPx)}
          onChange={(e) => {
            const px = parseFontSizePx(e.target.value);
            localStorage.setItem("paperdesk-font-scale", String(px));
            window.dispatchEvent(new Event("paperdesk-font-change"));
            api?.setPreference?.("uiFontScale", String(px)).catch?.(() => {});
          }}
        >
          {FONT_SIZE_OPTIONS.map((px) => (
            <option key={px} value={String(px)}>
              {px}px
            </option>
          ))}
        </select>
      </label>
      <label className="font-controls">
        外观
        <select
          aria-label="界面主题"
          value={theme}
          onChange={(e) => {
            localStorage.setItem("paperdesk-theme", e.target.value);
            window.dispatchEvent(new Event("paperdesk-theme-change"));
            api?.setPreference?.("uiTheme", e.target.value).catch?.(() => {});
          }}
        >
          <option value="light">浅色</option>
          <option value="dark">深色</option>
          <option value="auto">跟随系统</option>
        </select>
      </label>
    </div>
  );
}
export function summaryValue(v) {
  return typeof v === "string"
    ? normalizeText(v)
    : Array.isArray(v)
      ? v
          .map((p) =>
            Object.entries(p)
              .map(([k, x]) => `${k}：${x}`)
              .join("\n"),
          )
          .join("\n\n")
      : JSON.stringify(v, null, 2);
}
const TRIVIAL_CAVEAT_RE = /^(无|暂无|无明显(?:不确定性|疑点|局限|问题)|未发现明显(?:不确定性|疑点|局限|问题)|无特殊(?:不确定性|疑点|局限)|原文未说明|没有明显(?:不确定性|疑点|局限))[。.\s]*$/;
function isSubstantiveCaveat(v) {
  const s = summaryValue(v || "").trim();
  return Boolean(s && !TRIVIAL_CAVEAT_RE.test(s));
}
function useSummaryMode() {
  const read = () => {
    const v = localStorage.getItem("paperdesk-summary-mode");
    return v === "detailed" ? "detailed" : "compact";
  };
  const [mode, setMode] = useState(read);
  useEffect(() => {
    const sync = () => setMode(read());
    window.addEventListener("paperdesk-summary-mode-change", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("paperdesk-summary-mode-change", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const update = (next) => {
    localStorage.setItem("paperdesk-summary-mode", next);
    setMode(next);
    window.dispatchEvent(new Event("paperdesk-summary-mode-change"));
    api?.setPreference?.("uiSummaryMode", next).catch?.(() => {});
  };
  return [mode, update];
}
function panelSortKey(raw) {
  let s = String(raw || "").trim();
  if (!s || /^整图/.test(s)) return [3, 0, "", 0, s];
  if (/^未辨认区域/.test(s)) return [4, 0, "", 0, s];
  s = s
    .replace(/\s*[（(][^）)]*[）)]?\s*$/, "")
    .replace(/^(?:子图|面板|Panel|Fig(?:ure)?\.?\s*\d*)\s*/i, "")
    .replace(/^[（(]+|[）)]+$/g, "")
    .trim()
    .toUpperCase();
  const m = s.match(/^([A-Z]+)(\d*)$/);
  if (m) return [0, m[1].length, m[1], m[2] ? Number(m[2]) : -1, s];
  const n = s.match(/^(\d+)([A-Z]*)$/);
  if (n) return [1, Number(n[1]), n[2], 0, s];
  return [2, 0, s, 0, s];
}
function comparePanelLabel(a, b) {
  const ka = panelSortKey(a),
    kb = panelSortKey(b);
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] < kb[i]) return -1;
    if (ka[i] > kb[i]) return 1;
  }
  return 0;
}
const PANEL_FIELD_LABELS = {
  说明什么: "核心发现",
  观察结果: "关键观察",
  实验与对照: "实验与对照",
  研究问题: "本图问题",
  原文依据: "原文依据",
  不确定性: "注意点与不确定性",
};
export function SummaryView({ summary, draft }) {
  const [mode, setMode] = useSummaryMode();
  if (draft) {
    const panels = Array.isArray(draft.panels) ? draft.panels : [],
      total = Array.isArray(draft.labels) ? draft.labels.length : 0;
    return (
      <div className="partial-analysis">
        <div className="partial-analysis-heading">
          <strong>{draft.overviewError ? "逐子图已保存，整图结论待补" : "本次解析尚未全部完成"}</strong>
          <span>
            已保存 {panels.length}/{total || "?"}{" "}
            个子图，可继续查看；再次分析会接着补齐。
          </span>
        </div>
        {panels.length > 0 && (
          <SummaryView
            summary={{
              ...(draft.overview?.["作者结论"] ? { 作者结论: draft.overview["作者结论"] } : {}),
              研究问题: draft.overview?.["研究问题"] || "逐子图证据解读",
              子图解析: panels,
            }}
          />
        )}
        {summary && (
          <details className="previous-analysis">
            <summary>查看上次完整解读</summary>
            <SummaryView summary={summary} />
          </details>
        )}
      </div>
    );
  }
  if (!summary)
    return (
      <div className="reader-empty">
        尚未生成解读。可以先阅读图注、记录想法，再分析此图。
      </div>
    );
  const panels = summary["子图解析"];
  let parsed = panels;
  try {
    if (typeof panels === "string") parsed = JSON.parse(panels);
  } catch {}
  const legacy = legacyPanels(panels || summary["子图结果"] || "");
  const rawSubfigures = Array.isArray(parsed)
    ? parsed.filter((p) => p && typeof p === "object")
    : legacy;
  const subfigures = [...rawSubfigures].sort((a, b) =>
    comparePanelLabel(a["子图"], b["子图"]),
  );
  const takeaway = summary["作者结论"];
  const question = summary["研究问题"];
  const methods = summary["实验方法"];
  const extension = summary["延伸解读"];
  const limitations = summary["局限与注意点"];
  const wholeSource = summary["原文依据"];
  const extraEntries = Object.entries(summary).filter(
    ([k]) =>
      ![
        "作者结论",
        "研究问题",
        "实验方法",
        "延伸解读",
        "局限与注意点",
        "原文依据",
        "图注中文",
        "子图解析",
        "子图结果",
      ].includes(k),
  );
  const hasFooterSections = Boolean(
    methods || extension || limitations || wholeSource || extraEntries.length,
  );
  return (
    <div className={"figure-summary detailed-summary mode-" + mode}>
      {(takeaway || question) && (
        <div className="summary-hero">
          {takeaway && (
            <section className="conclusion summary-takeaway">
              <h4>
                <span className="summary-badge">核心结论</span>
                <small>整图主线 · 先看结论</small>
              </h4>
              <RichText value={summaryValue(takeaway)} />
            </section>
          )}
          {question && (
            <section className="summary-question">
              <h4>研究问题</h4>
              <RichText value={summaryValue(question)} />
            </section>
          )}
        </div>
      )}
      {subfigures.length ? (
        <div className="subfigure-list">
          {!Array.isArray(parsed) && (
            <p className="legacy-summary-hint">
              已整理旧版子图条目；可点击“逐子图重新解析”补充完整的实验、结果与证据。
            </p>
          )}
          <div className="subfigure-sticky-bar">
            <nav className="subfigure-jumps" aria-label="子图导航">
              {subfigures.map((p, i) => (
                <button
                  key={i}
                  onClick={(e) =>
                    e.currentTarget
                      .closest(".subfigure-list")
                      .querySelector(`[data-panel-index="${i}"]`)
                      .scrollIntoView({ block: "start", behavior: "smooth" })
                  }
                >
                  {p["子图"] || i + 1}
                </button>
              ))}
              {hasFooterSections && (
                <button
                  className="jump-footer"
                  onClick={(e) =>
                    e.currentTarget
                      .closest(".figure-summary")
                      .querySelector(".summary-footer-sections")
                      ?.scrollIntoView({ block: "start", behavior: "smooth" })
                  }
                >
                  延伸与局限
                </button>
              )}
            </nav>
            <div className="summary-density-toggle" role="group" aria-label="解读详细程度">
              <button
                type="button"
                className={mode === "compact" ? "active" : ""}
                aria-pressed={mode === "compact"}
                onClick={() => setMode("compact")}
              >
                精简速读
              </button>
              <button
                type="button"
                className={mode === "detailed" ? "active" : ""}
                aria-pressed={mode === "detailed"}
                onClick={() => setMode("detailed")}
              >
                完整详尽
              </button>
            </div>
          </div>
          {subfigures.map((p, i) => {
            const entries = Object.entries(p).filter(
              ([k, v]) => k !== "子图" && v !== undefined && v !== null && String(v).trim(),
            );
            const hasStructured = p["说明什么"] || p["观察结果"];
            const primaryKeys = ["说明什么", "观察结果"];
            const secondaryOrder = ["实验与对照", "研究问题", "原文依据", "不确定性"];
            const primaryFields = hasStructured
              ? primaryKeys
                  .map((k) => [k, p[k]])
                  .filter(([, v]) => v !== undefined && v !== null && String(v).trim())
              : entries;
            const secondaryFields = hasStructured
              ? [
                  ...secondaryOrder
                    .map((k) => [k, p[k]])
                    .filter(([, v]) => v !== undefined && v !== null && String(v).trim()),
                  ...entries.filter(
                    ([k]) => !primaryKeys.includes(k) && !secondaryOrder.includes(k),
                  ),
                ]
              : [];
            const hasCaveat = isSubstantiveCaveat(p["不确定性"]);
            return (
              <section className="subfigure-card" data-panel-index={i} key={i}>
                <h4>
                  <span className="subfigure-letter">{p["子图"] || i + 1}</span>
                  子图 {p["子图"] || i + 1}
                  {hasCaveat && mode === "compact" && (
                    <em className="caveat-pill" title={summaryValue(p["不确定性"])}>
                      含注意点
                    </em>
                  )}
                </h4>
                {primaryFields.map(([k, v]) => (
                  <div
                    className={
                      "subfigure-field " + (k === "说明什么" ? "inference" : "")
                    }
                    key={k}
                  >
                    <strong>{PANEL_FIELD_LABELS[k] || k}</strong>
                    <RichText value={summaryValue(v)} />
                  </div>
                ))}
                {secondaryFields.length > 0 &&
                  (mode === "compact" ? (
                    <details className="subfigure-more">
                      <summary>
                        实验对照与原文依据
                        {hasCaveat && <span className="caveat-dot">· 含注意点</span>}
                      </summary>
                      <div className="subfigure-more-body">
                        {secondaryFields.map(([k, v]) => (
                          <div
                            className={
                              "subfigure-field " +
                              (["原文依据", "不确定性"].includes(k) ? "meta" : "")
                            }
                            key={k}
                          >
                            <strong>{PANEL_FIELD_LABELS[k] || k}</strong>
                            <RichText value={summaryValue(v)} />
                          </div>
                        ))}
                      </div>
                    </details>
                  ) : (
                    <div className="subfigure-secondary-expanded">
                      {secondaryFields.map(([k, v]) => (
                        <div
                          className={
                            "subfigure-field " +
                            (["原文依据", "不确定性"].includes(k) ? "meta" : "")
                          }
                          key={k}
                        >
                          <strong>{PANEL_FIELD_LABELS[k] || k}</strong>
                          <RichText value={summaryValue(v)} />
                        </div>
                      ))}
                    </div>
                  ))}
              </section>
            );
          })}
        </div>
      ) : (
        <section>
          <h4>子图结果</h4>
          <RichText
            value={summaryValue(
              panels ||
                summary["子图结果"] ||
                "旧版解读未逐项拆解，可点击重新分析。",
            )}
          />
          <small className="legacy-summary-hint">
            旧版总结；重新分析可生成逐子图的实验、结果与证据。
          </small>
        </section>
      )}
      {hasFooterSections && (
        <div className="summary-footer-sections">
          {methods && (
            <section className="summary-methods">
              <h4>实验方法概览</h4>
              <RichText value={summaryValue(methods)} />
            </section>
          )}
          {extension && (
            <section className="summary-extension">
              <h4>
                延伸解读
                <span className="summary-ext-badge">AI 启发 · 非作者原话</span>
              </h4>
              <RichText value={summaryValue(extension)} />
            </section>
          )}
          {limitations && (
            <section className="summary-limitation">
              <h4>局限与注意点</h4>
              <RichText value={summaryValue(limitations)} />
            </section>
          )}
          {extraEntries.map(([k, v]) => (
            <section key={k}>
              <h4>{k}</h4>
              <RichText value={summaryValue(v)} />
            </section>
          ))}
          {wholeSource &&
            (mode === "compact" ? (
              <details className="summary-source-fold">
                <summary>查看整图原文依据</summary>
                <div className="summary-source-body">
                  <RichText value={summaryValue(wholeSource)} />
                </div>
              </details>
            ) : (
              <section className="summary-source-expanded">
                <h4>原文依据</h4>
                <RichText value={summaryValue(wholeSource)} />
              </section>
            ))}
        </div>
      )}
    </div>
  );
}

export function NoteWorkbench({
  docId,
  figureId,
  value = "",
  onSave,
  disabled = false,
  compact = false,
}) {
  const [text, setText] = useState(value),
    [saved, setSaved] = useState(true),
    [pending, setPending] = useState(false),
    [result, setResult] = useState(""),
    [complete, setComplete] = useState(false),
    [error, setError] = useState(""),
    [question, setQuestion] = useState(""),
    [undo, setUndo] = useState(null),
    [taskName, setTaskName] = useState("");
  const current = useRef(value),
    dirty = useRef(false),
    saveFn = useRef(onSave),
    request = useRef(null),
    alive = useRef(true),
    timer = useRef(null),
    saving = useRef(null);
  saveFn.current = onSave;
  const edit = (next) => {
    current.current = next;
    dirty.current = true;
    setText(next);
    setSaved(false);
  };
  const flush = async () => {
    clearTimeout(timer.current);
    if (!dirty.current) return true;
    const draft = current.current;
    if (saving.current) {
      await saving.current;
      if (current.current !== draft) return flush();
    }
    const operation = Promise.resolve(saveFn.current(draft));
    saving.current = operation;
    try {
      const ok = await operation;
      if (ok && current.current === draft) {
        dirty.current = false;
        if (alive.current) setSaved(true);
      }
      return !!ok;
    } catch (e) {
      if (alive.current) setError(message(e));
      return false;
    } finally {
      if (saving.current === operation) saving.current = null;
    }
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    if (!dirty.current) {
      current.current = value;
      setText(value);
    }
  }, [value]);
  useEffect(() => {
    if (dirty.current && !disabled)
      timer.current = setTimeout(() => flushRef.current(), 700);
    return () => clearTimeout(timer.current);
  }, [text, disabled]);
  useEffect(() => {
    alive.current = true;
    const stop = api.onEvent((e) => {
      if (e.type === "noteDelta" && e.requestId === request.current)
        setResult((r) => r + e.delta);
    });
    return () => {
      alive.current = false;
      stop();
      if (request.current) api.cancelNote(request.current).catch(() => {});
      flushRef.current();
    };
  }, []);
  const assist = async (task) => {
    const requestId = crypto.randomUUID();
    request.current = requestId;
    setPending(true);
    setError("");
    setResult("");
    setComplete(false);
    setTaskName(
      { organize: "整理笔记", polish: "润色笔记", ask: "结合原文追问" }[task],
    );
    try {
      const response = await api.assistNote({
        requestId,
        id: docId,
        figureId,
        note: current.current,
        task,
        question,
      });
      if (alive.current && request.current === requestId) {
        setResult(response.text);
        setComplete(true);
      }
    } catch (e) {
      if (alive.current) setError(message(e));
    } finally {
      if (alive.current) setPending(false);
      if (request.current === requestId) request.current = null;
    }
  };
  const apply = (replace) => {
    setUndo(current.current);
    edit(
      replace ? result : [current.current, result].filter(Boolean).join("\n\n"),
    );
  };
  return (
    <div className={"note-workbench " + (compact ? "compact" : "")}>
      <div className="note-editor-heading">
        <span>
          <NotebookPen size={15} />
          {figureId ? "Figure 笔记" : "文章笔记"}
        </span>
        <small>{saved ? "已保存到本地" : "正在保存…"}</small>
      </div>
      <textarea
        className="note-draft"
        aria-label={figureId ? "Figure 笔记正文" : "文章笔记正文"}
        value={text}
        disabled={disabled}
        onChange={(e) => edit(e.target.value)}
        onBlur={() => flush()}
        placeholder="记录你的理解、疑问或下一步想法…"
      />
      <div className="note-save-row">
        <span>笔记自动保存 · AI 结果由你决定是否写入</span>
        <button className="secondary small" disabled={disabled} onClick={flush}>
          <Check size={13} />
          保存笔记
        </button>
      </div>
      <div className="note-ai-tools">
        <h4>
          <Sparkles size={15} />
          AI 笔记助手
        </h4>
        <div className="note-ai-actions">
          <button
            disabled={pending || disabled}
            onClick={() => assist("organize")}
          >
            <Sparkles size={13} />
            整理笔记
          </button>
          <button
            disabled={pending || disabled || !text.trim()}
            onClick={() => assist("polish")}
          >
            润色表达
          </button>
          {pending && (
            <button onClick={() => api.cancelNote(request.current)}>
              <Square size={12} />
              停止
            </button>
          )}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (question.trim()) assist("ask");
          }}
        >
          <textarea
            aria-label="向笔记 AI 提问"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={4000}
            placeholder={
              figureId
                ? "针对这张图追问，例如：B 和 C 分别提供了什么证据？"
                : "结合整篇原文提问，例如：主要结论还有哪些证据缺口？"
            }
            rows={2}
          />
          <button
            className="primary small"
            type="submit"
            disabled={pending || disabled || !question.trim()}
          >
            结合原文回答
            <ArrowUpRight size={13} />
          </button>
        </form>
        <p className="note-ai-context">
          仅主动点击时发送当前笔记与相关原文{figureId ? "、此图图片及图注" : ""}
          ；使用已配置的 AI 服务。
        </p>
      </div>
      {(pending || result || error) && (
        <div className="note-ai-result">
          <header>
            <strong>
              {pending ? (
                <Loader2 className="spin" size={14} />
              ) : (
                <Sparkles size={14} />
              )}{" "}
              {taskName}
            </strong>
            <small>{pending ? "生成中" : complete ? "待采纳" : "未完成"}</small>
          </header>
          {result && (
            <div className="note-ai-output">
              <RichText value={result} />
            </div>
          )}
          {error && <p className="note-ai-error">{error}</p>}
          {complete && (
            <div className="note-apply-actions">
              <button className="secondary small" onClick={() => apply(false)}>
                <ArrowDownToLine size={13} />
                追加到笔记
              </button>
              <button className="secondary small" onClick={() => apply(true)}>
                替换笔记
              </button>
            </div>
          )}
        </div>
      )}
      {undo !== null && (
        <button
          className="note-undo"
          onClick={() => {
            edit(undo);
            setUndo(null);
          }}
        >
          <Undo2 size={13} />
          撤销上次 AI 写入
        </button>
      )}
    </div>
  );
}

function ZoomableImage({ figure, docId, onReady }) {
  const [source, setSource] = useState(figure.imageURL),
    [quality, setQuality] = useState("正在加载高清原图");
  useEffect(() => {
    let mounted = true;
    api
      .renderFigure(docId, figure.id)
      .then((url) => {
        if (mounted) {
          setSource(url);
          setQuality("正在显示原图");
        }
      })
      .catch(() => {
        if (mounted) setQuality("原图预览");
      });
    return () => {
      mounted = false;
    };
  }, [docId, figure.id, figure.page, JSON.stringify(figure.crop)]);
  const viewport = useRef(null),
    drag = useRef(null),
    transform = useRef({ scale: 1, x: 0, y: 0 }),
    size = useRef({ w: 1, h: 1 }),
    natural = useRef(null),
    [fit, setFit] = useState({ w: 1, h: 1 }),
    [view, setView] = useState({ scale: 1, x: 0, y: 0 }),
    [dragging, setDragging] = useState(false);
  const update = (next) => {
    transform.current = next;
    setView(next);
  };
  const measure = () => {
    const box = viewport.current;
    if (!box || !natural.current) return;
    const { w, h } = natural.current;
    const ratio = Math.min(
      (box.clientWidth - 48) / w,
      (box.clientHeight - 48) / h,
    );
    const next = { w: w * ratio, h: h * ratio };
    size.current = next;
    setFit(next);
  };
  useEffect(() => {
    const obs = new ResizeObserver(measure);
    if (viewport.current) obs.observe(viewport.current);
    return () => obs.disconnect();
  }, []);
  useEffect(() => {
    update({ scale: 1, x: 0, y: 0 });
    setDragging(false);
    drag.current = null;
    natural.current = null;
  }, [figure.id]);
  const zoom = (factor, point) => {
    const old = transform.current,
      scale = Math.max(0.5, Math.min(8, old.scale * factor));
    const p = point || { x: 0, y: 0 },
      ratio = scale / old.scale;
    update({
      scale,
      x: p.x - (p.x - old.x) * ratio,
      y: p.y - (p.y - old.y) * ratio,
    });
  };
  useEffect(() => {
    const el = viewport.current;
    const wheel = (e) => {
      e.preventDefault();
      const b = el.getBoundingClientRect();
      zoom(Math.exp(-e.deltaY * 0.0015), {
        x: e.clientX - b.left - b.width / 2,
        y: e.clientY - b.top - b.height / 2,
      });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  return (
    <div className="image-reader-pane">
      <div className="image-reader-toolbar">
        <span>
          <Move size={14} />
          <b className="image-quality">{quality}</b>
          <span className="image-gestures">拖动平移 · 滚轮缩放</span>
        </span>
        <div>
          <button title="缩小图片" onClick={() => zoom(1 / 1.25)}>
            <ZoomOut size={17} />
          </button>
          <output aria-label="图片缩放比例">
            {Math.round(view.scale * 100)}%
          </output>
          <button title="放大图片" onClick={() => zoom(1.25)}>
            <ZoomIn size={17} />
          </button>
          <button
            title="适合窗口"
            onClick={() => update({ scale: 1, x: 0, y: 0 })}
          >
            <RotateCcw size={15} />
            适合窗口
          </button>
          <button
            title="原始像素"
            onClick={() => {
              if (natural.current)
                update({
                  scale: natural.current.w / size.current.w,
                  x: 0,
                  y: 0,
                });
            }}
          >
            1:1
          </button>
        </div>
      </div>
      <div
        className={"image-viewport " + (dragging ? "dragging" : "")}
        ref={viewport}
        onDoubleClick={() => update({ scale: 1, x: 0, y: 0 })}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            base: transform.current,
          };
          setDragging(true);
        }}
        onPointerMove={(e) => {
          if (drag.current)
            update({
              ...drag.current.base,
              x: drag.current.base.x + e.clientX - drag.current.x,
              y: drag.current.base.y + e.clientY - drag.current.y,
            });
        }}
        onPointerUp={() => {
          drag.current = null;
          setDragging(false);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDragging(false);
        }}
      >
        <img
          src={source}
          alt={figure.label + " 可缩放原图"}
          draggable={false}
          onLoad={(e) => {
            natural.current = {
              w: e.target.naturalWidth,
              h: e.target.naturalHeight,
            };
            measure();
            if (source !== figure.imageURL) {
              setQuality("原图就绪");
              onReady?.();
            }
          }}
          onError={() => {
            if (source !== figure.imageURL) {
              setSource(figure.imageURL);
              setQuality("预览图");
            }
          }}
          style={{
            width: fit.w * view.scale,
            height: fit.h * view.scale,
            transform: `translate(${view.x}px,${view.y}px)`,
          }}
        />
      </div>
      <div className="image-reader-footer">
        双击还原视图 · 图片可自由拖动，不会因点击空白而关闭
      </div>
    </div>
  );
}

export function FigureReader({
  doc,
  figureId,
  onClose,
  onSelect,
  onSave,
  onAnalyze,
  onChat,
  onCorrect,
  onOpenOriginal,
  openingOriginal = false,
  running,
  initialTab = "summary",
}) {
  const figure = doc.figures.find((f) => f.id === figureId),
    container = useRef(null),
    [right, setRight] = useState(() => {
      try {
        return (
          Number(localStorage.getItem("paperdesk-reader-width")) ||
          Math.max(460, Math.min(680, window.innerWidth * 0.36))
        );
      } catch {
        return 520;
      }
    }),
    [tab, setTab] = useState(initialTab);
  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);
  useEffect(() => {
    try {
      localStorage.setItem("paperdesk-reader-width", String(right));
    } catch {}
  }, [right]);
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || e.target?.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const idx = doc.figures.findIndex((f) => f.id === figureId);
      if (idx < 0) return;
      if (e.key === "ArrowLeft" && idx > 0) {
        e.preventDefault();
        onSelect(doc.figures[idx - 1]);
      } else if (e.key === "ArrowRight" && idx < doc.figures.length - 1) {
        e.preventDefault();
        onSelect(doc.figures[idx + 1]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [doc.figures, figureId, onSelect]);
  if (!figure) return null;
  const index = doc.figures.findIndex((f) => f.id === figureId);
  const resize = (e) => {
    const start = e.clientX,
      width = right;
    const move = (event) => {
      const limit = container.current.clientWidth - 470;
      setRight(Math.max(320, Math.min(limit, width + start - event.clientX)));
    };
    const stop = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", stop);
      document.body.style.cursor = "";
    };
    document.body.style.cursor = "col-resize";
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", stop);
  };
  return (
    <section
      className="figure-reader"
      role="dialog"
      aria-label="Figure 分栏阅读"
      aria-modal="true"
    >
      <header className="figure-reader-heading">
        <div>
          <span className="reader-brand">FIGURE READER</span>
          <h2>{figure.label}</h2>
          <small>{doc.title}</small>
        </div>
        <div>
          {onOpenOriginal && (
            <button
              className="secondary small"
              title={
                "打开 PDF 原文并跳转到第 " +
                (figure.page || figure.captionPage || 1) +
                " 页"
              }
              disabled={openingOriginal}
              onClick={() =>
                onOpenOriginal(figure.page || figure.captionPage || null)
              }
            >
              {openingOriginal ? (
                <Loader2 size={15} className="spin" />
              ) : (
                <FileText size={15} />
              )}
              {openingOriginal ? "正在打开" : "PDF 原文"}
              <ExternalLink size={13} />
            </button>
          )}
          <button className="secondary small" onClick={() => onChat(figure)}>
            <Sparkles size={15} />
            AI 提问
          </button>
          <button className="secondary small" disabled={!!running} onClick={()=>onCorrect(figure)}><ScanLine size={15}/>校正裁切</button>
          <FontControls />
          <select
            aria-label="Figure 导航"
            value={figure.id}
            onChange={(e) =>
              onSelect(doc.figures.find((f) => f.id === e.target.value))
            }
          >
            {doc.figures.map((f) => (
              <option value={f.id} key={f.id}>
                {f.label}
              </option>
            ))}
          </select>
          <button
            title="上一张 Figure"
            disabled={index === 0}
            onClick={() => onSelect(doc.figures[index - 1])}
          >
            <ChevronLeft size={18} />
          </button>
          <span>
            {index + 1} / {doc.figures.length}
          </span>
          <button
            title="下一张 Figure"
            disabled={index === doc.figures.length - 1}
            onClick={() => onSelect(doc.figures[index + 1])}
          >
            <ChevronRight size={18} />
          </button>
          <button
            className="reader-close"
            title="关闭分栏阅读"
            onClick={onClose}
          >
            <X size={20} />
            返回文献
          </button>
        </div>
      </header>
      <div className="figure-reader-body" ref={container}>
        <nav className="figure-navigator" aria-label="Figure 缩略图导航">
          <header>
            图表导航 <span>{doc.figures.length}</span>
          </header>
          <div>
            {doc.figures.map((f) => (
              <button
                className={f.id === figureId ? "active" : ""}
                key={f.id}
                aria-label={"跳转到 " + f.label}
                aria-current={f.id === figureId ? "true" : undefined}
                onClick={() => onSelect(f)}
              >
                <img src={f.imageURL} alt="" loading="lazy" />
                <span>{f.label}</span>
                <small>
                  {f.analysisDraft?.labels?.length
                    ? `已存 ${f.analysisDraft.panels?.length || 0}/${f.analysisDraft.labels.length} 子图`
                    : f.summary
                      ? "已解读"
                      : "待解读"}
                </small>
              </button>
            ))}
          </div>
        </nav>
        <ZoomableImage
          key={figure.id}
          figure={figure}
          docId={doc.id}
          onReady={() => {
            const next = doc.figures[index + 1];
            if (next) api.renderFigure(doc.id, next.id).catch(() => {});
          }}
        />
        <div
          className="reader-divider"
          role="separator"
          aria-label="调整图片与解读分栏宽度"
          aria-orientation="vertical"
          tabIndex={0}
          onPointerDown={resize}
          onPointerUp={() =>
            localStorage.setItem("paperdesk-reader-width", String(right))
          }
          onKeyDown={(e) => {
            if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
              e.preventDefault();
              setRight((w) =>
                Math.max(
                  320,
                  Math.min(
                    window.innerWidth - 350,
                    w + (e.key === "ArrowLeft" ? 32 : -32),
                  ),
                ),
              );
            }
          }}
        >
          <span />
        </div>
        <aside
          className="figure-reader-details"
          style={{ width: Math.min(right, window.innerWidth - 470) }}
        >
          <nav>
            <button
              type="button"
              className={tab === "summary" ? "active" : ""}
              onClick={() => setTab("summary")}
            >
              逐子图解读
            </button>
            <button
              type="button"
              className={tab === "notes" ? "active" : ""}
              onClick={() => setTab("notes")}
            >
              <NotebookPen size={15} />
              笔记与 AI
            </button>
          </nav>
          <div className="reader-details-scroll">
            <AnalysisStatus docId={doc.id} onRetry={onAnalyze} />
            {tab === "summary" ? (
              <>
                <div className="reader-summary-heading">
                  <span>图注 · PDF 第 {figure.captionPage || figure.page} 页</span>
                  <button
                    className="primary small"
                    disabled={running}
                    onClick={() => onAnalyze(figure.id)}
                  >
                    <Sparkles size={13} />
                    {figure.analysisDraft
                      ? "继续此图"
                      : figure.summary
                        ? "逐子图重新解析"
                        : "分析此图"}
                  </button>
                </div>
                <details className="reader-caption-details">
                  <summary>查看原文图注</summary>
                  <CaptionView value={figure.caption || "尚无图注"} />
                </details>
                {(figure.captionTranslation || figure.summary?.["图注中文"]) && (
                  <details className="reader-caption-details reader-caption-zh">
                    <summary>查看中文图注</summary>
                    <div className="reader-caption-zh-body">
                      <RichText
                        value={summaryValue(
                          figure.captionTranslation || figure.summary["图注中文"],
                        )}
                      />
                    </div>
                  </details>
                )}
                {figure.summaryStale&&<p className="reader-crop-warning">图片裁切已调整，已有解读已保留，请重新分析或核对内容。</p>}
                <SummaryView
                  summary={figure.summary}
                  draft={figure.analysisDraft}
                />
              </>
            ) : (
              <NoteWorkbench
                key={doc.id + figure.id}
                docId={doc.id}
                figureId={figure.id}
                value={figure.note || ""}
                disabled={running}
                onSave={(note) => onSave(figure.id, { note })}
              />
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
