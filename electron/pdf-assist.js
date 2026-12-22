const api = window.pdfPopup;

let state = {
  quote: "",
  page: 1,
  translation: "",
  running: false,
  requestId: null,
  expanded: false,
};

const pillView = document.getElementById("pillView");
const popView = document.getElementById("popView");
const modelName = document.getElementById("modelName");
const statusText = document.getElementById("statusText");
const resultBody = document.getElementById("resultBody");
const stopBtn = document.getElementById("stopBtn");
const retryBtn = document.getElementById("retryBtn");
const saveNoteBtn = document.getElementById("saveNoteBtn");
const copyResultBtn = document.getElementById("copyResultBtn");

function cleanText(raw) {
  return String(raw || "")
    .replace(/\r\n/g, "\n")
    .replace(/([A-Za-z])-\n([A-Za-z])/g, "$1$2")
    .replace(/([^\n])\n(?!\n)/g, "$1 ")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function fitHeight() {
  if (!state.expanded) {
    api.resize({ width: 310, height: 48 });
    return;
  }
  const desired = Math.max(185, Math.min(360, resultBody.scrollHeight + 92));
  api.resize({ width: 420, height: desired });
}

function showPill() {
  state.expanded = false;
  pillView.hidden = false;
  popView.hidden = true;
  fitHeight();
}

function showPopover() {
  state.expanded = true;
  pillView.hidden = true;
  popView.hidden = false;
  fitHeight();
}

async function startTranslate() {
  if (!state.quote) return;
  showPopover();
  state.running = true;
  state.translation = "";
  resultBody.className = "pop-body";
  resultBody.textContent = "正在请求模型翻译…";
  statusText.textContent = "翻译中…";
  stopBtn.hidden = false;
  retryBtn.hidden = true;
  saveNoteBtn.disabled = true;
  copyResultBtn.disabled = true;
  fitHeight();
  try {
    const res = await api.translate({
      text: state.quote,
      page: state.page,
    });
    state.requestId = res.requestId;
  } catch (e) {
    state.running = false;
    stopBtn.hidden = true;
    retryBtn.hidden = false;
    statusText.textContent = "失败";
    resultBody.className = "pop-body error";
    resultBody.textContent = e.message || "翻译失败，请检查模型配置";
    fitHeight();
  }
}

async function applyHighlight(color) {
  if (!state.quote) return;
  try {
    statusText.textContent = "高亮中…";
    await api.highlight({
      quote: state.quote,
      translation: state.translation,
      color,
      page: state.page,
    });
    api.close();
  } catch (e) {
    showPopover();
    resultBody.className = "pop-body error";
    resultBody.textContent = e.message || "高亮失败";
    statusText.textContent = "高亮失败";
    fitHeight();
  }
}

document.getElementById("pillTranslateBtn").addEventListener("click", startTranslate);
document.getElementById("pillCopyBtn").addEventListener("click", async () => {
  await api.copyText(state.quote);
  api.close();
});
document.getElementById("pillCloseBtn").addEventListener("click", () => api.close());
document.getElementById("popCloseBtn").addEventListener("click", () => api.close());
stopBtn.addEventListener("click", () => api.cancelTranslate().catch(() => {}));
retryBtn.addEventListener("click", startTranslate);
copyResultBtn.addEventListener("click", async () => {
  if (!state.translation) return;
  await api.copyText(state.translation);
  copyResultBtn.textContent = "已复制";
  setTimeout(() => { copyResultBtn.textContent = "复制译文"; }, 1200);
});
saveNoteBtn.addEventListener("click", async () => {
  if (!state.quote || !state.translation) return;
  saveNoteBtn.disabled = true;
  try {
    await api.saveNote({
      quote: state.quote,
      translation: state.translation,
      page: state.page,
    });
    saveNoteBtn.textContent = "已存入";
    setTimeout(() => {
      saveNoteBtn.textContent = "存入笔记";
      saveNoteBtn.disabled = !state.translation;
    }, 1500);
  } catch (e) {
    saveNoteBtn.textContent = "存入失败";
    setTimeout(() => {
      saveNoteBtn.textContent = "存入笔记";
      saveNoteBtn.disabled = !state.translation;
    }, 1500);
  }
});

document.querySelectorAll(".dot").forEach((dot) => {
  dot.addEventListener("click", () => applyHighlight(dot.dataset.color));
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") api.close();
});

api.onEvent((ev) => {
  if (!ev || typeof ev !== "object") return;
  if (ev.type === "theme") {
    if (ev.theme === "dark") document.documentElement.dataset.theme = "dark";
    else delete document.documentElement.dataset.theme;
    return;
  }
  if (ev.type === "selection") {
    state.quote = cleanText(ev.text || "");
    state.page = ev.page || 1;
    state.translation = "";
    state.running = false;
    if (ev.theme === "dark") document.documentElement.dataset.theme = "dark";
    else delete document.documentElement.dataset.theme;
    if (ev.modelLabel) modelName.textContent = ev.modelLabel;
    if (ev.autoTranslate) startTranslate();
    else showPill();
  } else if (ev.type === "translateDelta") {
    if (ev.requestId && state.requestId && ev.requestId !== state.requestId) return;
    if (ev.delta) {
      state.translation += ev.delta;
      resultBody.className = "pop-body";
      resultBody.textContent = state.translation;
      copyResultBtn.disabled = false;
      saveNoteBtn.disabled = false;
      fitHeight();
    }
    statusText.textContent = ev.reasoning ? "思考中…" : "翻译中…";
  } else if (ev.type === "translateDone") {
    if (ev.requestId && state.requestId && ev.requestId !== state.requestId) return;
    state.running = false;
    stopBtn.hidden = true;
    retryBtn.hidden = false;
    if (ev.text) {
      state.translation = ev.text;
      resultBody.className = "pop-body";
      resultBody.textContent = state.translation;
    }
    copyResultBtn.disabled = !state.translation;
    saveNoteBtn.disabled = !state.translation;
    statusText.textContent = "完成";
    fitHeight();
  } else if (ev.type === "translateError") {
    if (ev.requestId && state.requestId && ev.requestId !== state.requestId) return;
    state.running = false;
    stopBtn.hidden = true;
    retryBtn.hidden = false;
    statusText.textContent = ev.cancelled ? "已停止" : "失败";
    if (!ev.cancelled) {
      resultBody.className = "pop-body error";
      resultBody.textContent = ev.error || "翻译失败";
    }
    fitHeight();
  }
});

api.init().then((info) => {
  if (info.theme === "dark") document.documentElement.dataset.theme = "dark";
  if (info.modelLabel) modelName.textContent = info.modelLabel;
}).catch(() => {});
