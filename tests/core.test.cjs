const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { Store, figureAsset, safeName } = require("../electron/core.cjs");
const { AI, parseSummary } = require("../electron/ai.cjs");
const { purgeDocument } = require('../electron/document-purge.cjs');
test('purging a trashed document removes local files and indexes while preserving other documents and a sync exclusion', () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'paperdesk-purge-')), s=new Store(root);
  const id='11111111-1111-4111-8111-111111111111', other='22222222-2222-4222-8222-222222222222';
  const create=(key,hash,deleted)=>s.put({id:key,hash,title:key,figures:[],state:'未读',added:new Date().toISOString(),deleted});
  try {
    create(id,'a'.repeat(64),false);create(other,'b'.repeat(64),false);
    fs.mkdirSync(path.join(root,'library',id),{recursive:true});fs.writeFileSync(path.join(root,'library',id,'original.pdf'),'test');
    assert.throws(()=>purgeDocument(root,s,id),/回收站/);
    s.update(id,{deleted:true});purgeDocument(root,s,id);
    assert.throws(()=>s.get(id),/不存在/);assert.equal(s.isPurged('a'.repeat(64)),true);
    assert.equal(fs.existsSync(path.join(root,'library',id)),false);assert.equal(s.get(other).id,other);
  } finally {s.close();fs.rmSync(root,{recursive:true,force:true});}
});
const { parseDetailedSummary, notePrompt } = require("../electron/ai.cjs");
test("detailed parsing preserves separate subfigure evidence and rejects generic summaries", () => {
  const panel = {
    子图: "A",
    研究问题: "定位",
    实验与对照: "原文未说明",
    观察结果: "上皮区域可见信号",
    说明什么: "支持空间定位",
    原文依据: "PDF 第 2 页 A 图",
    不确定性: "不报告未给出的数值",
  };
  const result = parseDetailedSummary(
    JSON.stringify({ 研究问题: "测试", 子图解析: [panel], 作者结论: "定位" }),
  );
  assert.deepEqual(result.子图解析[0], panel);
  assert.throws(
    () =>
      parseDetailedSummary(
        JSON.stringify({
          研究问题: "测试",
          子图结果: "有差异",
          作者结论: "支持机制",
        }),
      ),
    /逐子图/,
  );
  const prompt = notePrompt(
    { title: "测试论文" },
    null,
    [{ page: 1, text: "原文证据" }],
    { note: "个人判断", question: "证据是什么？", task: "ask" },
  );
  assert.ok(
    prompt.includes("个人判断") &&
      prompt.includes("PDF 第 1 页") &&
      prompt.includes("原文证据"),
  );
});
test("library scales to 5,000 records; filtering, edits, trash and reopening preserve data", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "paperdesk-library-"));
  const s = new Store(root);
  const flush = s.flush;
  s.flush = () => {};
  for (let i = 0; i < 5000; i++)
    s.put(
      {
        id: "doc-" + i,
        hash: "hash-" + i,
        title: `Paper ${i}`,
        authors: "Test authors",
        year: "2026",
        folder: i % 2 ? "A" : "B",
        tags: i % 3 ? ["biology"] : ["biology", "RNA"],
        state: i % 4 ? "未读" : "已读",
        deleted: false,
        added: new Date(2026, 0, (i % 28) + 1).toISOString(),
        figures: [{ id: "f1", note: "", status: "idle" }],
      },
      "full text marker-" + i,
    );
  s.flush = flush;
  s.flush();
  assert.equal(s.list().total, 5000);
  assert.equal(s.list({ folder: "A" }).total, 2500);
  assert.equal(s.list({ tag: "RNA" }).total, 1667);
  assert.equal(s.list({ query: "marker-4999" }).total, 1);
  const before = s.query(
    "SELECT length(searchText) AS n FROM documents WHERE id=?",
    ["doc-4"],
  )[0].n;
  s.update("doc-4", { title: "Renamed research", note: "持久笔记" });
  s.update("doc-4", { note: "持久笔记 2" });
  assert.equal(
    s.query("SELECT length(searchText) AS n FROM documents WHERE id=?", [
      "doc-4",
    ])[0].n,
    before,
  );
  assert.equal(s.list({ query: "Renamed research" }).total, 1);
  s.figure("doc-4", "f1", { summary: { 作者结论: "测试" }, favorite: true });
  s.update("doc-4", { deleted: true });
  assert.equal(s.list().total, 4999);
  assert.equal(s.list({ trash: true }).total, 1);
  const reopened = new Store(root);
  assert.equal(reopened.get("doc-4").note, "持久笔记 2");
  assert.equal(reopened.get("doc-4").figures[0].favorite, true);
  reopened.update("doc-4", { deleted: false });
  assert.equal(reopened.list().total, 5000);
  console.log("5k library size:", fs.statSync(s.file).size, "bytes");
  reopened.close();
  s.close();
  fs.rmSync(root, { recursive: true, force: true });
});
test("asset routes reject traversal; summaries reject malformed completion", () => {
  assert.throws(() => figureAsset("C:/data", "../../bad", "secret.pdf"));
  assert.throws(() =>
    figureAsset(
      "C:/data",
      "12345678-1234-1234-1234-123456789abc",
      "../../x.pdf",
    ),
  );
  assert.equal(safeName("a/b:c"), "a_b_c");
  assert.throws(() => parseSummary("half completed"));
  assert.deepEqual(
    parseSummary('{"研究问题":"A","作者结论":"B","原文依据":"PDF 第 1 页"}'),
    { 研究问题: "A", 作者结论: "B", 原文依据: "PDF 第 1 页" },
  );
});
test("API stream requires completed response and supports cancellation", async () => {
  const http = require("node:http");
  let variant = "ok";
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    if (variant === "slow") {
      res.write(
        'data: {"type":"response.output_text.delta","delta":"part"}\n\n',
      );
      return;
    }
    res.write(
      'data: {"type":"response.output_text.delta","delta":"测试输出"}\n\n',
    );
    if (variant === "ok") res.write('data: {"type":"response.completed"}\n\n');
    if (variant === "failed")
      res.write(
        'data: {"type":"response.failed","response":{"error":{"code":"limit"}}}\n\n',
      );
    res.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const ai = new AI("", {}, null, {});
  ai.config = () => ({
    provider: "api",
    model: "test",
    baseURL: `http://127.0.0.1:${server.address().port}`,
    mode: "responses",
  });
  ai.key = () => "test-key";
  try {
    assert.equal(
      await ai.request("x", null, new AbortController().signal),
      "测试输出",
    );
    variant = "truncated";
    await assert.rejects(
      () => ai.request("x", null, new AbortController().signal),
      /中断/,
    );
    variant = "failed";
    await assert.rejects(
      () => ai.request("x", null, new AbortController().signal),
      /未完成/,
    );
    variant = "slow";
    const c = new AbortController();
    setTimeout(() => c.abort(), 100);
    await assert.rejects(() => ai.request("x", null, c.signal));
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});
