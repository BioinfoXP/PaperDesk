const { test } = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { Store } = require("../electron/core.cjs"),
  { LibraryTools, folderPath } = require("../electron/library-tools.cjs");
function fixture(ai = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "paperdesk-tools-")),
    store = new Store(root),
    events = [],
    tools = new LibraryTools({
      root,
      store,
      ai,
      onEvent: (e) => events.push(e),
    });
  store.afterPut = (id) => tools.indexDocument(id);
  const id = "a",
    dir = path.join(root, "library", id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "extracted.json"),
    JSON.stringify({
      pages: [
        { page: 1, text: "Abstract: spatial genomics." },
        { page: 2, text: "Specific body evidence target." },
      ],
    }),
  );
  fs.writeFileSync(path.join(dir, "fig.png"), Buffer.from("synthetic-image"));
  store.put(
    {
      id,
      hash: "hash-a",
      title: "Tumor study",
      filename: "research.pdf", sourceFilenames:["renamed-source.pdf"],
      authors: "Author",
      doi: "10.test/a",
      folder: "肿瘤/空间组学",
      state: "未读",
      tags: ["RNA"],
      note: "文章笔记标记",
      added: new Date().toISOString(),
      figures: ["f1", "f2"].map((id, i) => ({
        id,
        label: "Figure " + (i + 1),
        image: "fig.png",
        caption: "(A) Spatial annotation.",
        note: "",
        summary: null,
      })),
    },
    "Abstract: spatial genomics.\nSpecific body evidence target.",
  );
  return {
    root,
    store,
    tools,
    events,
    close: () => {
      tools.close();
      store.close();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
test("nested folders, manual reading state, section index and exact hit targets survive changes", async () => {
  const f = fixture();
  try {
    const { store: s, tools: t } = f;
    t.addFolder("肿瘤/空间组学");
    t.addFolder("空目录/子目录");
    assert.equal(s.list({ folder: "肿瘤" }).total, 1);
    assert.equal(t.search("renamed-source.pdf")[0].target,"metadata");
    assert.equal(s.list({query:"renamed-source.pdf"}).total,1);
    assert.equal(t.tree().find((v) => v.folder === "肿瘤").n, 1);
    assert.throws(() => folderPath("../bad"));
    assert.throws(
      () => t.renameFolder("不存在的分类", "不应被创建"),
      /原分类已不存在/,
    );
    t.renameFolder("肿瘤", "研究/癌症");
    assert.equal(s.get("a").folder, "研究/癌症/空间组学");
    assert.equal(t.search("文章笔记标记")[0].target, "note");
    assert.equal(t.search("target").find((x) => x.target === "body").page, 2);
    s.figure("a", "f1", {
      note: "子图笔记定位",
      chat: [{ role: "assistant", content: "对话独有关键词" }],
      summary: { 研究问题: "Molecular unique finding" },
    });
    assert.equal(t.search("子图笔记定位")[0].figureId, "f1");
    assert.equal(
      t.search("unique").find((x) => x.target === "figure").figureId,
      "f1",
    );
    assert.equal(t.search("对话独有关键词")[0].target, "chat");
    t.bulk(["a"], { state: "已读", tags: ["标签", "RNA"] });
    assert.equal(s.get("a").state, "已读");
    assert.ok(t.search("标签").length);
    t.removeFolder("研究");
    assert.equal(s.get("a").folder, "");
    assert.equal(s.get("a").note, "文章笔记标记");
    assert.equal(s.get("a").figures[0].chat.length, 1);
    assert.ok(t.tree().some((v) => v.folder === "空目录/子目录"));
    s.update("a", { deleted: true });
    assert.deepEqual(t.search("target"), []);
  } finally {
    f.close();
  }
});
test("Figure chat retains independent multi-turn context, only complete answers append to notes, classification requires explicit apply", async () => {
  const requests = [];
  let classify = false;
  const ai = {
    config: () => ({ model: "test-model" }),
    request: async (prompt, image, signal, onDelta) => {
      requests.push({ prompt, image });
      if (classify)
        return JSON.stringify({
          folder: "研究/空间生物学",
          tags: ["空间组学", "肿瘤"],
          reason: "根据摘要中的 spatial genomics 提出建议",
        });
      onDelta?.("测试回答");
      return "测试回答 **证据**";
    },
  };
  const f = fixture(ai);
  try {
    const { tools: t, store: s } = f;
    assert.equal(requests.length, 0);
    await t.sendChat("a", "f1", "先解释 A 图");
    await t.sendChat("a", "f1", "对照是什么");
    assert.ok(requests[1].prompt.includes("先解释 A 图"));
    assert.ok(requests[1].prompt.includes("测试回答 **证据**"));
    assert.ok(requests[1].prompt.includes("PDF 第 2 页"));
    assert.ok(requests[1].image);
    assert.equal(t.chatState("a", "f1").running, false);
    assert.equal(t.chatState("a", "f1").messages.length, 4);
    assert.equal(t.chatState("a", "f2").messages.length, 0);
    assert.equal(s.get("a").state, "未读");
    const answer = t.chatState("a", "f1").messages.at(-1);
    t.appendChat("a", "f1", answer.id);
    assert.ok(s.get("a").figures[0].note.includes("**证据**"));
    classify = true;
    const suggestions = await t.classify(["a"], "request");
    assert.equal(s.get("a").folder, "肿瘤/空间组学");
    t.handlers().applyClassification(suggestions);
    assert.equal(s.get("a").folder, "研究/空间生物学");
    assert.ok(s.get("a").tags.includes("空间组学"));
    assert.equal(t.search("对照是什么")[0].target, "chat");
  } finally {
    f.close();
  }
});
