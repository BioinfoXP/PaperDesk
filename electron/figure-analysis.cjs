const { createHash } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { figurePrompt, parseDetailedSummary } = require("./ai.cjs");
const { streamError } = require("./streaming.cjs");
const FIELDS = [
  "子图",
  "研究问题",
  "实验与对照",
  "观察结果",
  "说明什么",
  "原文依据",
  "不确定性",
];
const OVERVIEW = [
  "研究问题",
  "实验方法",
  "作者结论",
  "延伸解读",
  "局限与注意点",
  "原文依据",
  "图注中文",
];
const label = (value) => {
  let s = String(value || "").trim();
  if (!s) return "";
  if (/^(?:整图|未辨认区域)(?:[\s（(:：\-–—]|$)/.test(s))
    return s.startsWith("未辨认区域") ? "未辨认区域" : "整图";
  // Handle leading parenthesized panel tag like "(G) 共调控网络"
  const leadingParen = s.match(/^[（(]\s*([A-Za-z]\d{0,2}|\d{1,2})\s*[）)](?:[\s:：\-–—.,;；、/（(]|$)/);
  if (leadingParen) return leadingParen[1].toUpperCase();
  // Strip trailing explanatory parentheticals like "G（共调控程序的分组网络；图片与图注相符，区域完整）"
  s = s.replace(/\s*[（(][^）)]*[）)]?\s*$/, "").trim();
  // Strip common prefixes like "子图 ", "面板 ", "Panel ", "Figure 1", "Fig. 1"
  s = s
    .replace(/^(?:子图|面板|分图|图|Panel|Extended\s+Data\s+Fig(?:ure)?\.?\s*\d*|Supplementary\s+Fig(?:ure)?\.?\s*\d*|Fig(?:ure)?\.?\s*\d*)\s*/i, "")
    .replace(/^[（(]+|[）)]+$/g, "")
    .trim();
  const m = s.match(/^([A-Za-z]\d{0,2}|\d{1,2})(?=[\s:：\-–—.,;；、/（(]|$)/);
  if (m) return m[1].toUpperCase();
  return s.toUpperCase();
};
const CORE_PANEL_FIELDS = FIELDS.filter((k) => k !== "不确定性");
const normalizePanel = (p) => {
  if (!p || typeof p !== "object" || Array.isArray(p)) return null;
  if (!CORE_PANEL_FIELDS.every((k) => typeof p[k] === "string" && p[k].trim()))
    return null;
  const uncertainty =
    typeof p["不确定性"] === "string" && p["不确定性"].trim()
      ? p["不确定性"].trim()
      : "无明显疑点";
  return { ...p, 不确定性: uncertainty };
};
const validPanel = (p) =>
  p && FIELDS.every((k) => typeof p[k] === "string" && p[k].trim());
const extractJSONObject = (text) => {
  const raw = String(text || "").trim();
  const candidates = [
    raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""),
  ];
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) candidates.push(fence[1].trim());
  const firstBrace = raw.indexOf("{"),
    lastBrace = raw.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace)
    candidates.push(raw.slice(firstBrace, lastBrace + 1));
  for (const c of candidates) {
    try {
      const value = JSON.parse(c);
      if (value && typeof value === "object" && !Array.isArray(value))
        return value;
    } catch {}
  }
  return null;
};
const parseJSON = (text) => {
  const value = extractJSONObject(text);
  if (value) return value;
  throw streamError(
    "invalid_structure",
    "本段结构尚未完整，已保存可校验的子图",
    true,
  );
};
// Some providers return the requested fields as labelled paragraphs (plain or Markdown) instead of JSON.
// Accept only a single complete, unambiguous set; never complete truncated text.
function parseOverview(text) {
  const required = OVERVIEW.filter(k => k !== "图注中文");
  try {
    const value = parseJSON(text);
    if (required.every(k => typeof value[k] === "string" && value[k].trim())) return value;
  } catch {}
  const lines = String(text || "").split(/\r?\n/), result = {};
  let current = null;
  for (const line of lines) {
    const match = line.match(
      /^\s*(?:(?:#{1,6}|[-*•·+]|\d+[.、)])\s+)*[*_`]*?(研究问题|实验方法|作者结论|延伸解读|局限与注意点|原文依据)[*_`]*?(?:\s*[:：]\s*[*_`]*\s*(.*)|\s*)$/,
    );
    if (match) {
      if (Object.hasOwn(result, match[1])) throw streamError("invalid_structure", "整图结论包含重复字段", true);
      current = match[1];
      result[current] = (match[2] || "").trim();
    } else if (current) result[current] += (result[current] ? "\n" : "") + line;
    else if (line.trim()) throw streamError("invalid_structure", "整图结论格式不完整", true);
  }
  for (const k of required) {
    if (typeof result[k] !== "string" || !result[k].trim()) throw streamError("invalid_structure", "整图结论结构未完成", true);
    result[k] = result[k].trim();
  }
  return result;
}
function panelSortKey(raw) {
  const s = label(raw);
  if (!s || s === "整图") return [3, 0, "", 0, s];
  if (s === "未辨认区域") return [4, 0, "", 0, s];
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
function captionLabels(text) {
  const out = [];
  for (const m of String(text || "").matchAll(
    /\(([A-Za-z](?:\s*(?:[-–—,，、&]|and|和)\s*[A-Za-z])*)\)/gi,
  )) {
    const value = m[1].toUpperCase();
    if (/^[A-Z]\s*[-–—]\s*[A-Z]$/.test(value)) {
      const [a, b] = value.match(/[A-Z]/g);
      if (b >= a)
        for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++)
          out.push(String.fromCharCode(c));
    } else {
      const letters = value.replace(/\bAND\b/g, " ").match(/[A-Z]/g);
      if (letters) out.push(...letters);
    }
  }
  return [...new Set(out)].sort(comparePanelLabel);
}
// Only salvage complete JSON objects. Never add braces or accept a half-written field.
function extractPanels(text) {
  const m = /"子图解析"\s*:\s*\[/.exec(text);
  if (!m) return [];
  const out = [];
  let start = -1,
    depth = 0,
    quoted = false,
    escaped = false;
  for (let i = m.index + m[0].length; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '"') {
      quoted = true;
      continue;
    }
    if (c === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (c === "}" && depth) {
      depth--;
      if (!depth) {
        try {
          const p = normalizePanel(JSON.parse(text.slice(start, i + 1)));
          if (p) out.push(p);
        } catch {}
      }
    } else if (c === "]" && !depth) break;
  }
  return out;
}
function parsePlan(text, expected) {
  const value = parseJSON(text),
    raw =
      value["子图标签"] ||
      (Array.isArray(value["子图解析"])
        ? value["子图解析"].map((p) => p?.["子图"])
        : null);
  if (!Array.isArray(raw) || !raw.length)
    throw streamError(
      "invalid_structure",
      "模型没有返回可核对的子图目录",
      true,
    );
  let labels = [...new Set([...expected, ...raw.map(label)])];
  if (expected.length)
    labels = labels.filter((l) => !["整图", "未辨认区域"].includes(l));
  labels.sort(comparePanelLabel);
  if (
    !labels.length ||
    labels.length > 64 ||
    labels.some((l) => !/^[A-Z]\d{0,2}$|^\d{1,2}$|^整图$|^未辨认区域$/u.test(l))
  )
    throw streamError(
      "invalid_structure",
      "子图目录无效，请检查原图和图注",
      true,
    );
  const overview = Object.fromEntries(
    OVERVIEW.filter((k) => typeof value[k] === "string" && value[k].trim()).map(
      (k) => [k, value[k]],
    ),
  );
  return {
    labels,
    overview,
    panels: [
      ...new Map(
        (Array.isArray(value["子图解析"]) ? value["子图解析"] : [])
          .map(normalizePanel)
          .filter(Boolean)
          .map((p) => ({ ...p, 子图: label(p["子图"]) }))
          .filter((p) => labels.includes(p["子图"]))
          .map((p) => [p["子图"], p]),
      ).values(),
    ],
  };
}
const retryable = (e) =>
  e.retryable === true ||
  [
    "stream_interrupted",
    "response_incomplete",
    "response_output_limit",
    "invalid_stream",
    "invalid_structure",
    "empty_response",
    "request_timeout",
    "network_error",
  ].includes(e.code);
class FigureAnalysis {
  constructor({
    ai,
    onProgress = () => {},
    onCheckpoint = () => {},
    retryDelayMs = 700,
  }) {
    Object.assign(this, { ai, onProgress, onCheckpoint, retryDelayMs });
  }
  async run({ doc, figure, pages, image, signal, draft: previous }) {
    const config = this.ai.config(),
      context = figurePrompt(doc, figure, pages)
        .split("只输出 JSON")[0]
        .slice(0, 48000),
      key = createHash("sha256")
        .update(
          JSON.stringify([
            context,
            figure.crop,
            config.provider,
            config.model,
            config.baseURL,
            config.deepseekBaseURL,
            config.mode,
            config.visionEnabled ? config.visionModel : "",
          ]),
        )
        .update(image)
        .digest("hex");
    let draft =
      previous?.version === 1 &&
      previous.key === key &&
      Array.isArray(previous.labels) &&
      Array.isArray(previous.panels) &&
      previous.panels.every(validPanel) &&
      previous.overview &&
      typeof previous.overview === "object"
        ? structuredClone(previous)
        : {
            version: 1,
            key,
            labels: [],
            panels: [],
            overview: {},
            receivedChars: 0,
            model: config.model,
            provider: config.provider,
          };
    let lastSave = 0,
      lastProgress = 0;
    const remaining = (labels) =>
      labels.filter((l) => !draft.panels.some((p) => label(p["子图"]) === l));
    const progress = (patch) =>
      this.onProgress({
        panelsCompleted: draft.panels.length,
        panelsTotal: draft.labels.length,
        receivedChars: draft.receivedChars || 0,
        recoveredSegments: draft.recoveredSegments || 0,
        ...patch,
      });
    const save = () => {
      draft.updatedAt = new Date().toISOString();
      lastSave = Date.now();
      this.onCheckpoint(structuredClone(draft));
    };
    const salvage = (text, requested) => {
      let changed = false;
      for (const p of extractPanels(text)) {
        const l = label(p["子图"]);
        if (
          requested.includes(l) &&
          !draft.panels.some((x) => label(x["子图"]) === l)
        ) {
          draft.panels.push({ ...p, 子图: l });
          changed = true;
        }
      }
      if (changed)
        draft.panels.sort(
          (a, b) =>
            draft.labels.indexOf(a["子图"]) - draft.labels.indexOf(b["子图"]),
        );
      return changed;
    };
    const request = async (prompt, stepLabel, requested = [], attempt = 0) => {
      signal.throwIfAborted();
      const sameConfig = () =>
        ["provider", "model", "baseURL", "deepseekBaseURL", "mode", "visionEnabled", "visionModel"].every(
          (k) => this.ai.config()[k] === config[k],
        );
      if (!sameConfig())
        throw streamError(
          "configuration_changed",
          "AI 配置已变化；本次进度已保存，请重新启动解析",
        );
      let text = "";
      draft.stepLabel = stepLabel;
      progress({ stage: "waiting", stepLabel, retryAttempt: attempt });
      try {
        const result = await this.ai.request(
          prompt,
          image,
          signal,
          (delta) => {
            text += delta;
            draft.receivedChars = (draft.receivedChars || 0) + delta.length;
            const changed = requested.length && salvage(text, requested);
            if (changed || Date.now() - lastSave > 2000) {
              draft.partial = {
                stepLabel,
                labels: requested,
                text: text.slice(-64000),
              };
              save();
            }
            if (Date.now() - lastProgress > 200 || changed) {
              progress({
                stage: "receiving",
                stepLabel,
                retryAttempt: attempt,
              });
              lastProgress = Date.now();
            }
          },
          {
            timeoutMs: 600000,
            onReasoning: (delta) => {
              draft.receivedChars = (draft.receivedChars || 0) + delta.length;
              if (Date.now() - lastProgress > 250) {
                progress({
                  stage: "receiving",
                  stepLabel: `${stepLabel}（深度思考中）`,
                  retryAttempt: attempt,
                });
                lastProgress = Date.now();
              }
            },
          },
        );
        signal.throwIfAborted();
        if (!sameConfig())
          throw streamError(
            "configuration_changed",
            "AI 配置已变化；本次进度已保存，请重新启动解析",
          );
        draft.partial = { stepLabel, labels: requested, text: result.slice(-64000) };
        save();
        progress({ stage: "validating", stepLabel });
        return result;
      } catch (e) {
        if (requested.length) salvage(text, requested);
        draft.partial = {
          stepLabel,
          labels: requested,
          text: text.slice(-64000),
          reason: e.code || e.name,
        };
        save();
        if (signal.aborted) throw e;
        if (e.name === "TimeoutError")
          throw streamError(
            "request_timeout",
            "本段等待超时，已保存收到的内容",
            true,
          );
        throw e;
      }
    };
    const recover = async (fn, stepLabel) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          return await fn(attempt);
        } catch (e) {
          signal.throwIfAborted();
          if (!retryable(e) || attempt === 1) throw e;
          progress({
            stage: "recovering",
            stepLabel,
            retryAttempt: attempt + 1,
            retryReason: e.message,
          });
          await delay(this.retryDelayMs, undefined, { signal });
        }
      }
    };
    try {
      if (!draft.labels.length) {
        progress({ stage: "inventory", stepLabel: "核对子图目录" });
        const expected = captionLabels(figure.caption);
        const plan = await recover(
          async (attempt) =>
            parsePlan(
              await request(
                context +
                  '\n【任务：子图目录】\n先核对图中所有子图标签。只输出小型 JSON：{"子图标签":["A","B"],"研究问题":"80字以内","实验方法":"80字以内"}。不要展开子图解读、不要翻译整段图注，不输出多余字段。图注已识别的候选标签：' +
                  JSON.stringify(expected) +
                  '。依据原图核对并补充真实标签；不要凭空补齐字母。无子图标签用["整图"]，标签不可辨用["未辨认区域"]。' +
                  (attempt ? "上次目录不完整，请只输出标签和两个短句。" : ""),
                "核对子图目录",
                [],
                attempt,
              ),
              expected,
            ),
          "重试子图目录",
        );
        draft.labels = plan.labels;
        draft.overview = plan.overview;
        draft.panels = plan.panels;
        delete draft.partial;
        save();
      } else {
        progress({ stage: "preparing", stepLabel: "继续已保存的子图进度" });
        // Recover complete panels already present in a previously saved partial response
        // (e.g., after label-normalization fixes) without re-requesting the model.
        if (draft.partial?.text && remaining(draft.labels).length) {
          if (salvage(draft.partial.text, remaining(draft.labels))) {
            delete draft.partial;
            save();
          }
        }
      }
      while (remaining(draft.labels).length) {
        const group = remaining(draft.labels).slice(0, 2);
        let attempt = 0;
        while (remaining(group).length) {
          const wanted = remaining(group),
            stepLabel = "解读子图 " + wanted.join("、");
          try {
            const text = await request(
              context +
                "\n【任务：逐子图分段解读】\n本段只解释子图 " +
                wanted.join("、") +
                '，不要重复已完成的子图。只输出 {"子图解析":[...]}。每个对象必须包含字符串字段：' +
                FIELDS.join("、") +
                '。其中“子图”字段只能填写纯标签（如 "G"、"H"），禁止附带括号说明或中文标题。按科研读图习惯精炼表达（每个子图约250–450个中文字）：“说明什么”先用1–2句直击核心发现，“观察结果”突出关键对比组变化与核心数值/定位，“研究问题”“实验与对照”“原文依据”用简短精炼句交代不重复粘贴图注，“不确定性”有实质疑点再写、无则简写“无明显疑点”。不编造数值或不可见标签，不输出整图结论。' +
                (attempt
                  ? "上次响应截断，本次只补齐缺失子图；每个字段缩短为必要的1–2句话。"
                  : ""),
              stepLabel,
              wanted,
              attempt,
            );
            salvage(text, wanted);
            if (remaining(wanted).length)
              throw streamError(
                "invalid_structure",
                "本段缺少完整的子图 " + remaining(wanted).join("、"),
                true,
              );
            delete draft.partial;
            delete draft.error;
            progress({ stage: "saving", stepLabel });
            save();
          } catch (e) {
            signal.throwIfAborted();
            if (!retryable(e)) throw e;
            if (!remaining(group).length) {
              draft.recoveredSegments = (draft.recoveredSegments || 0) + 1;
              delete draft.partial;
              save();
              break;
            }
            if (attempt >= 1) throw e;
            attempt++;
            draft.recoveredSegments = (draft.recoveredSegments || 0) + 1;
            save();
            progress({
              stage: "recovering",
              stepLabel: "补齐子图 " + remaining(group).join("、"),
              retryAttempt: attempt,
              retryReason: e.message,
            });
            await delay(this.retryDelayMs, undefined, { signal });
          }
        }
      }
      // A fully structured answer supplied by a provider can already contain the final overview.
      if (
        OVERVIEW.filter((k) => k !== "图注中文").some((k) => !draft.overview[k])
      ) {
        // A complete response rejected by an older version can be recovered locally.
        if (
          draft.partial?.stepLabel === "整合整图结论" &&
          (!draft.partial.reason || draft.partial.reason === "invalid_structure")
        ) {
          try {
            draft.overview = { ...draft.overview, ...parseOverview(draft.partial.text) };
            delete draft.overviewError;
            delete draft.error;
            delete draft.partial;
            save();
          } catch {}
        }
      }
      if (
        OVERVIEW.filter((k) => k !== "图注中文").some((k) => !draft.overview[k])
      ) {
        progress({ stage: "summarizing", stepLabel: "整合已保存的逐子图证据" });
        const evidence = draft.panels.map((p) => ({
          子图: p["子图"],
          观察结果: p["观察结果"],
          说明什么: p["说明什么"],
          原文依据: p["原文依据"],
        }));
        let overview;
        try { overview = await recover(async (attempt) => {
          const value = parseOverview(
            await request(
              context +
                "\n【任务：整图结论】\n逐子图解读已分别保存。只输出纯 JSON 对象（不要 Markdown 粗体、标题或代码围栏），包含这些字符串字段：研究问题、实验方法、作者结论、延伸解读、局限与注意点、原文依据。每项80–160个中文字，其中“作者结论”必须第一句先给出一句话核心发现（TL;DR），再串联各子图如何支撑该结论；“延伸解读”聚焦机制/方法启发（不得伪装为作者原话）；“局限与注意点”以审稿人视角指出对照、样本或因果推断局限。不再生成子图解析数组，不翻译图注。\n已保存的证据：" +
                JSON.stringify(evidence).slice(0, 36000) +
                (attempt
                  ? "\n上次未完整结束，本次每字段仅写必要的1–2句话。"
                  : ""),
              "整合整图结论",
              [],
              attempt,
            ),
          );
          if (
            OVERVIEW.filter((k) => k !== "图注中文").some(
              (k) => typeof value[k] !== "string" || !value[k].trim(),
            )
          )
            throw streamError(
              "invalid_structure",
              "整图结论结构未完成，逐子图结果已保留",
              true,
            );
          return Object.fromEntries(
            OVERVIEW.filter((k) => typeof value[k] === "string").map((k) => [
              k,
              value[k],
            ]),
          );
        }, "重试整图结论");
        } catch (e) {
          signal.throwIfAborted();
          if (e.code !== "invalid_structure") throw e;
          draft.overviewError = "逐子图已保存，整图结论未能完整生成。可查看子图并稍后继续。";
          save();
          progress({stage:"paused",stepLabel:"逐子图已保存，整图结论待补"});
          return {_overviewIncomplete:true};
        }
        delete draft.overviewError;
        delete draft.error;
        draft.overview = { ...draft.overview, ...overview };
        delete draft.partial;
        save();
      }
      signal.throwIfAborted();
      const sortedLabels = [...draft.labels].sort(comparePanelLabel);
      const summary = {
        ...draft.overview,
        子图解析: sortedLabels.map((l) =>
          draft.panels.find((p) => p["子图"] === l),
        ),
      };
      parseDetailedSummary(JSON.stringify(summary));
      progress({ stage: "saving", stepLabel: "保存完整解读", retryAttempt: 0 });
      return summary;
    } catch (e) {
      draft.error = signal.aborted ? "解析已停止" : e.message;
      save();
      throw e;
    }
  }
}
module.exports = {
  FigureAnalysis,
  captionLabels,
  comparePanelLabel,
  extractPanels,
  parsePlan,
  retryable,
};
