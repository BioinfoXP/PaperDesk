import React, { useEffect, useRef, useState } from "react";
import { Sparkles, Loader2, Square, RotateCcw, Copy, ChevronDown, ChevronRight } from "lucide-react";

const api = window.paperdesk;
const OVERVIEW_SECTIONS = [
  ["研究背景与问题", "研究背景与问题"],
  ["关键方法与模型", "关键方法与模型"],
  ["主要发现", "主要发现"],
  ["局限与可借鉴点", "局限与可借鉴点"],
];

export function ArticleOverviewCard({ doc, onUpdated, notify }) {
  const [expanded, setExpanded] = useState(false);
  const [running, setRunning] = useState(false);
  const [live, setLive] = useState("");
  const [error, setError] = useState("");
  const reqRef = useRef("");

  useEffect(() => {
    setRunning(false);
    setLive("");
    setError("");
    reqRef.current = "";
  }, [doc.id]);

  useEffect(() => {
    const off = api.onEvent((e) => {
      if (e.type === "articleOverviewDelta" && e.requestId === reqRef.current) {
        setLive((prev) => (prev + e.delta).slice(-2400));
      }
    });
    return () => off();
  }, []);

  const run = async () => {
    if (running) return;
    const id = crypto.randomUUID();
    reqRef.current = id;
    setRunning(true);
    setLive("");
    setError("");
    setExpanded(true);
    try {
      await api.summarizeArticle(doc.id, id);
      await onUpdated?.();
      notify?.("整篇论文 AI 速读已生成并纳入全文搜索");
    } catch (e) {
      setError(String(e.message || "生成失败").replace(/^Error invoking remote method '[^']+': Error: /, ""));
    } finally {
      setRunning(false);
      if (reqRef.current === id) reqRef.current = "";
    }
  };

  const ov = doc.overview && typeof doc.overview === "object" ? doc.overview : null;

  const copyOverview = () => {
    if (!ov) return;
    const md = [
      `# ${doc.title} · AI 速读`,
      ov["核心结论"] ? `**核心结论**：${ov["核心结论"]}` : "",
      ...OVERVIEW_SECTIONS.filter(([k]) => ov[k]).map(([k, title]) => `## ${title}\n${ov[k]}`),
    ]
      .filter(Boolean)
      .join("\n\n");
    api.copyText(md);
    notify?.("整篇 AI 速读已复制");
  };

  return (
    <section className="article-overview-card" aria-label="整篇论文 AI 速读">
      <div className="article-overview-head">
        <button
          type="button"
          className="article-overview-toggle"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <Sparkles size={14} />
          <strong>整篇 AI 速读</strong>
          {ov?.model && <small>· {ov.model}</small>}
        </button>
        <div className="article-overview-actions">
          {ov && !running && (
            <button type="button" className="text-link" onClick={copyOverview} title="复制整篇速读">
              <Copy size={13} />
              复制
            </button>
          )}
          {running ? (
            <button
              type="button"
              className="secondary small"
              onClick={() => reqRef.current && api.cancelSummarizeArticle(reqRef.current)}
            >
              <Square size={12} />
              停止
            </button>
          ) : (
            <button
              type="button"
              className={ov ? "text-link" : "secondary small"}
              onClick={run}
            >
              {ov ? <RotateCcw size={13} /> : <Sparkles size={13} />}
              {ov ? "重新生成" : "一键速读全文"}
            </button>
          )}
        </div>
      </div>

      {running && (
        <div className="article-overview-live">
          <Loader2 size={14} className="spin" />
          <span>{live ? live.slice(-260) : "正在通读论文前部、结论与图表，提炼核心主线…"}</span>
        </div>
      )}

      {error && <p className="tool-error" style={{ margin: "8px 0 0" }}>{error}</p>}

      {ov?.["核心结论"] && (
        <div className="article-overview-tldr">
          <span className="summary-badge">核心结论</span>
          <p>{ov["核心结论"]}</p>
        </div>
      )}

      {ov && expanded && (() => {
        const items = OVERVIEW_SECTIONS.filter(([k]) => ov[k]);
        if (!items.length) return null;
        return (
          <div className="article-overview-grid" data-count={items.length}>
            {items.map(([k, title]) => (
              <article key={k} className="article-overview-item">
                <h4>{title}</h4>
                <p>{ov[k]}</p>
              </article>
            ))}
          </div>
        );
      })()}
    </section>
  );
}
