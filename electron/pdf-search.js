const input = document.querySelector("input"), status = document.querySelector("#status");
let timer;
const search = (next = true, forward = true) => window.pdfSearch.send({ query: input.value, next, forward });
input.addEventListener("input", () => {
  if (!input.value) status.textContent = "输入文字，Enter 查找下一个 · Esc 关闭";
  clearTimeout(timer);
  timer = setTimeout(() => search(false), 160);
});
document.querySelector("form").addEventListener("submit", (e) => {
  e.preventDefault();
  clearTimeout(timer);
  search(true);
});
document.querySelector("#previous").onclick = () => search(true, false);
document.querySelector("#close").onclick = () => window.pdfSearch.send({ close: true });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") window.pdfSearch.send({ close: true });
  if (e.key === "Enter" && e.shiftKey) {
    e.preventDefault();
    search(true, false);
  }
});
window.pdfSearch.onResult((r) => {
  status.textContent = r.matches ? `${r.activeMatchOrdinal} / ${r.matches} 处匹配` : "未找到匹配文字（扫描 PDF 可能没有文字层）";
});
window.pdfSearch.onFocus(() => {
  input.focus();
  input.select();
});
