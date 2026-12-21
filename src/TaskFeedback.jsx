import React, { useEffect, useState } from "react";
import "./workflow.css";
import "./analysis-progress.css";
import { Loader2, Sparkles } from "lucide-react";
import { formatCaption } from "./reading-format.mjs";
export function CaptionView({ value }) {
  const c = formatCaption(value);
  return (
    <div className="formatted-caption">
      {c.label && <div className="caption-figure-label">{c.label}</div>}
      {c.intro && <p className="caption-intro">{c.intro}</p>}
      {c.panels.map((p, i) => (
        <section className="caption-panel" key={i}>
          <span>({p.label})</span>
          <p>{p.text}</p>
        </section>
      ))}
    </div>
  );
}
export function AnalysisStatus({ docId, onRetry }) {
  const [state, setState] = useState(null),
    [now, setNow] = useState(Date.now());
  useEffect(() => {
    let current = true;
    window.paperdesk.analysisStatus(docId).then((s) => {
      if (current) setState(s);
    });
    const off = window.paperdesk.onEvent((e) => {
      if (e.type === "analysisProgress" && e.id === docId) setState(e);
    });
    return () => {
      current = false;
      off();
    };
  }, [docId]);
  useEffect(() => {
    if (state?.status !== "running") return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [state?.status]);
  if (!state) return null;
  const stages = {
    preparing: "整理原图、图注与正文",
    inventory: "核对子图目录",
    recovering: "保留已完成子图，补齐缺失部分",
    summarizing: "整合已保存的逐子图证据",
    paused: "已保留未完成进度",
    waiting: "等待模型响应",
    receiving: "正在接收逐子图解读",
    validating: "检查解析结构",
    saving: "保存解析结果",
    done: "解析完成",
    cancelled: "已停止",
    error: "解析失败",
  };
  const seconds = Math.max(0, Math.floor((now - state.startedAt) / 1000));
  return (
    <div className={"analysis-status " + state.status} role="status">
      <div>
        <strong>
          {state.status === "running" ? (
            <Loader2 size={16} className="spin" />
          ) : (
            <Sparkles size={16} />
          )}{" "}
          {state.label || "文献"} · {stages[state.stage] || state.stage}
        </strong>
        <span>
          {state.completed || 0}/{state.total || 1} 张已完成
          {state.partial > 0 && ` · ${state.partial} 张整图结论待补`}
          {state.status === "running" && ` · 本图耗时 ${seconds} 秒`}
          {state.receivedChars > 0 && ` · 累计接收 ${state.receivedChars} 字符`}
          {state.recoveredSegments > 0 &&
            ` · 已恢复 ${state.recoveredSegments} 段`}
        </span>
        {state.panelsTotal > 0 && (
          <span className="analysis-panel-progress">
            当前 Figure 已保存 {state.panelsCompleted || 0}/{state.panelsTotal}{" "}
            个子图{state.stepLabel ? " · " + state.stepLabel : ""}
          </span>
        )}
        {state.stage === "recovering" && (
          <span>
            上次未完整返回：{state.retryReason}。本段最多自动恢复一次。
          </span>
        )}
      </div>
      <progress
        max={state.panelsTotal || state.total || 1}
        value={
          state.panelsTotal ? state.panelsCompleted || 0 : state.completed || 0
        }
      />
      {state.stage === "waiting" && seconds >= 15 && (
        <p>模型暂未返回内容，可以继续等待或停止；已完成的卡片会保留。</p>
      )}
      {state.error && <p className="analysis-error">{state.error}</p>}
      <div className="analysis-status-actions">
        {state.status === "running" ? (
          <button onClick={() => window.paperdesk.cancelAnalysis(docId)}>
            停止解析
          </button>
        ) : ["error", "cancelled", "paused", "partial"].includes(state.status) &&
          onRetry ? (
          <button onClick={() => onRetry(state.figureId)}>
            继续未完成解析
          </button>
        ) : null}
        <button
          onClick={() => setState(null)}
          disabled={state.status === "running"}
        >
          收起
        </button>
      </div>
    </div>
  );
}
