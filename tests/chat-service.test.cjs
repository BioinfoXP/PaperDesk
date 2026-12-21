const { test } = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), { randomUUID, createHash } = require("node:crypto");
const { Store } = require("../electron/core.cjs");
const { LibraryTools } = require("../electron/library-tools.cjs");
function fixture(ai) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "paperdesk-chat-")), store = new Store(root), id = randomUUID(), fid = "fig-1", dir = path.join(root, "library", id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "figure.png"), "synthetic Figure");
  fs.writeFileSync(path.join(dir, "extracted.json"), JSON.stringify({ pages: [{ page: 1, text: "Evidence in paper" }] }));
  store.put({ id, hash: "a".repeat(64), title: "Paper", state: "未读", folder: "", tags: [], note: "", added: (/* @__PURE__ */ new Date()).toISOString(), figures: [{ id: fid, image: "figure.png", caption: "Figure caption", page: 1, note: "" }] });
  const events = [], tools = new LibraryTools({ root, store, ai, onEvent: (e) => events.push(e) });
  return { root, store, id, fid, tools, events, close() {
    tools.close();
    store.close();
    const target = path.resolve(root);
    assert.ok(target.startsWith(path.resolve(os.tmpdir()) + path.sep));
    fs.rmSync(target, { recursive: true, force: true });
  } };
}
test("drafts survive restart; user and partial answer persist before completion; retry versions, deletes and undo preserve content", async () => {
  let finish, started, request = 0;
  const pending = new Promise((r) => started = r), ai = { config: () => ({ model: "synthetic" }), request: async (p, image, signal, onDelta) => {
    request++;
    if (request === 1) {
      onDelta("saved partial");
      started();
      await new Promise((r) => finish = r);
      return "first answer";
    }
    return "new answer";
  } };
  const f = fixture(ai);
  try {
    const { tools: t, store: s, id, fid } = f;
    t.chatService.saveDraft(id, fid, { question: "first question\nmultiline", attachments: [] });
    assert.equal(new LibraryTools({ root: f.root, store: s, ai }).chatState(id, fid).draft.question, "first question\nmultiline");
    const work = t.sendChat(id, fid, "first question\nmultiline");
    await pending;
    assert.equal(t.chatState(id, fid).draft.question, "");
    assert.equal(t.chatState(id, fid).messages[0].content, "first question\nmultiline");
    assert.ok(f.events.some((e) => e.status === "waiting" && e.accepted));
    t.chatService.saveDraft(id, fid, { question: "next draft", attachments: [] });
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(s.get(id).figures[0].chat[1].content, "saved partial");
    assert.equal(s.get(id).figures[0].chat[1].status, "streaming");
    finish();
    await work;
    assert.equal(t.chatState(id, fid).draft.question, "next draft");
    const user = t.chatState(id, fid).messages[0], answer = t.chatState(id, fid).messages[1];
    await t.sendChat(id, fid, "", [], { replyTo: user.id });
    let current = t.chatState(id, fid);
    assert.equal(current.messages.length, 2);
    assert.equal(current.messages[1].content, "new answer");
    assert.equal(current.messages[1].versions[0].content, "first answer");
    t.chatService.edit(id, fid, { action: "version", messageId: answer.id, versionIndex: 0 });
    assert.equal(t.chatState(id, fid).messages[1].content, "first answer");
    const deleted = t.chatService.edit(id, fid, { action: "clear" });
    assert.equal(deleted.affected.length, 2);
    assert.ok(deleted.messages.every((m) => m.deleted));
    t.chatService.edit(id, fid, { action: "restore", ids: deleted.affected });
    assert.ok(t.chatState(id, fid).messages.every((m) => !m.deleted));
    const before = s.get(id);
    new LibraryTools({ root: f.root, store: s, ai });
    assert.deepEqual(s.get(id), before, "normal chat remains byte-equivalent on startup");
  } finally {
    f.close();
  }
});
test("interrupted generation recovers partial text; attachments survive retry, later references and missing draft images preserve text", async () => {
  const requests = [], ai = { config: () => ({ model: "test" }), request: async (p, images) => {
    requests.push({ p, images });
    return "answer";
  } }, f = fixture(ai);
  try {
    const { tools: t, store: s, id, fid } = f, png = Buffer.from("synthetic screenshot"), name = "chat-" + createHash("sha256").update(png).digest("hex") + ".png";
    fs.writeFileSync(path.join(f.root, "library", id, name), png);
    await t.sendChat(id, fid, "Explain screenshot", [{ name }]);
    await t.sendChat(id, fid, "What about that screenshot?");
    assert.equal(requests[0].images.length, 2);
    assert.equal(requests[1].images.length, 2);
    assert.ok(requests[1].p.includes("Explain screenshot"));
    assert.ok(requests[1].p.includes("不是 Figure 的子图"));
    const chat = s.get(id).figures[0].chat;
    chat[1].status = "streaming";
    chat[1].content = "survives crash";
    s.figure(id, fid, { chat });
    const restored = new LibraryTools({ root: f.root, store: s, ai });
    assert.equal(restored.chatState(id, fid).messages[1].content, "survives crash");
    assert.equal(restored.chatState(id, fid).messages[1].status, "error");
    assert.throws(() => restored.appendChat(id, fid, chat[1].id), /完整/);
    t.chatService.saveDraft(id, fid, { question: "important text", attachments: [{ name }] });
    fs.rmSync(path.join(f.root, "library", id, name));
    assert.equal(t.chatState(id, fid).draft.question, "important text");
    await assert.rejects(() => t.sendChat(id, fid, "important text", [{ name }]), /图片缺失/);
    assert.equal(t.chatState(id, fid).draft.question, "important text");
  } finally {
    f.close();
  }
});
test("closing flushes sub-500ms partials before abort and later rejection does not touch closed storage", async () => {
  let began;
  const ready = new Promise((r) => began = r), ai = { config: () => ({ model: "test" }), request: async (p, images, signal, onDelta) => {
    onDelta("latest fragment");
    began();
    return new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(Error("aborted")), { once: true }));
  } }, f = fixture(ai);
  try {
    const pending = f.tools.sendChat(f.id, f.fid, "question");
    const caught = assert.rejects(() => pending, /aborted/);
    await ready;
    f.tools.close();
    const answer = f.store.get(f.id).figures[0].chat[1];
    assert.equal(answer.content, "latest fragment");
    assert.equal(answer.status, "error");
    assert.equal(answer.interrupted, true);
    await caught;
  } finally {
    f.close();
  }
});
