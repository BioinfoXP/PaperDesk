const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const { execFileSync } = require("node:child_process");
const { unzipSync, strFromU8 } = require("fflate");
const { DatabaseSync } = require("node:sqlite");

const { Store } = require("../electron/core.cjs");
const { AI } = require("../electron/ai.cjs");
const { LibraryTools } = require("../electron/library-tools.cjs");
const { parseBibliography } = require("../electron/metadata.cjs");
const { WritingStore } = require("../electron/writing-store.cjs");
const { exportWriting, audit } = require("../electron/writing-export.cjs");
const { parseInlineRuns } = require("../electron/writing-richtext.mjs");
const { createCitationView } = require("../electron/writing-citations.mjs");

const safeMock = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from("enc:" + s, "utf8"),
  decryptString: (b) => {
    const t = Buffer.from(b).toString("utf8");
    if (!t.startsWith("enc:")) throw Error("bad");
    return t.slice(4);
  },
};

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("DeepSeek provider syncs official V4 models, supports native deepseek-flash vision, reasoning_content, usage tracking, text-only fallback and routing", async () => {
  const dir = tmpDir("paperdesk-ds-");
  const store = new Store(dir);
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      if (req.url.endsWith("/models")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            data: [
              { id: "deepseek-flash", name: "DeepSeek-V4.1-Flash", input_modalities: ["text", "image"] },
              { id: "deepseek-v4-pro", name: "DeepSeek-V4-Pro", input_modalities: ["text"] },
            ],
          }),
        );
        return;
      }
      const body = JSON.parse(raw);
      requests.push({ url: req.url, auth: req.headers.authorization, body });
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (body.model === "deepseek-v4-pro") {
        res.write('data: {"choices":[{"delta":{"reasoning_content":"Let me analyze step 1. "}}]}\n\n');
        res.write('data: {"choices":[{"delta":{"reasoning_content":"Step 2 done."}}]}\n\n');
        res.write('data: {"choices":[{"delta":{"content":"{\\"ok\\":true}"}}]}\n\n');
        res.write('data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":120,"completion_tokens":45,"total_tokens":165}}\n\n');
      } else {
        res.write(`data: {"choices":[{"delta":{"content":"model=${body.model}"}}]}\n\n`);
        res.write('data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":30,"completion_tokens":10,"total_tokens":40}}\n\n');
      }
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const ai = new AI(dir, safeMock, null, store);
    ai.save({
      provider: "deepseek",
      deepseekBaseURL: base,
      deepseekApiKey: "sk-ds-test",
      deepseekReasoningEffort: "high",
      deepseekAutoVision: false,
      model: "deepseek-v4-pro",
      fastModel: "deepseek-flash",
      customInstructions: "Focus on oncology.",
    });
    const models = await ai.models();
    assert.deepEqual(models.map((m) => m.slug), ["deepseek-flash", "deepseek-v4-pro"]);
    assert.equal(models[0].supportsImage, true);
    assert.equal(models[1].supportsImage, false);

    let reasoning = "";
    const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    // 1. Text-only flagship deepseek-v4-pro with deepseekAutoVision=false -> strips image_url and passes official thinking/reasoning_effort
    const r1 = await ai.request("Analyze Figure 1", pngBase64, new AbortController().signal, () => {}, {
      onReasoning: (d) => (reasoning += d),
    });
    assert.equal(r1, '{"ok":true}');
    assert.equal(reasoning, "Let me analyze step 1. Step 2 done.");
    assert.equal(typeof requests[0].body.messages[1].content, "string");
    assert.deepEqual(requests[0].body.thinking, { type: "enabled" });
    assert.equal(requests[0].body.reasoning_effort, "high");
    assert.match(requests[0].body.messages[1].content, /纯文本模型/);
    assert.match(requests[0].body.messages[0].content, /Focus on oncology/);
    assert.equal(requests[0].auth, "Bearer sk-ds-test");

    // 2. Enabling deepseekAutoVision automatically routes deepseek-v4-pro image tasks to multimodal deepseek-flash on the same key!
    ai.save({ deepseekAutoVision: true });
    const r2 = await ai.request("Read panel A", pngBase64, new AbortController().signal);
    assert.equal(r2, "model=deepseek-flash");
    assert.ok(Array.isArray(requests[1].body.messages[1].content));
    assert.equal(requests[1].body.messages[1].content[1].type, "image_url");
    assert.equal(requests[1].body.messages[1].content[1].image_url.detail, "high");

    // 3. Passing reasoningEffort: "none" sends thinking: { type: "disabled" }
    const r3 = await ai.request("Quick test", null, new AbortController().signal, () => {}, {
      reasoningEffort: "none",
    });
    assert.equal(r3, '{"ok":true}');
    assert.deepEqual(requests[2].body.thinking, { type: "disabled" });
    assert.equal(requests[2].body.reasoning_effort, undefined);

    // 4. Token usage accumulated accurately and resets cleanly
    const usage = ai.config().usage;
    assert.equal(usage.requests, 3);
    assert.equal(usage.totalTokens, 165 + 40 + 165);
    ai.resetUsage();
    assert.equal(ai.config().usage.totalTokens, 0);
  } finally {
    server.close();
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("PDF worker extracts Extended Data, Supplementary, Table (caption above), Chinese captions, best DOI and year", () => {
  const dir = tmpDir("paperdesk-pdf-");
  const pdfPath = path.join(dir, "sample.pdf");
  const outDir = path.join(dir, "out");
  const pyMake = `
import pymupdf as fitz
doc = fitz.open()
p1 = doc.new_page()
p1.insert_text((60, 50), "A Multi-Modal Study of Tumor Immunity", fontsize=16)
p1.insert_text((60, 75), "Published online: 2025. Funding DOI: 10.13039/501100001809. Article DOI: 10.1038/s41586-025-00099-1", fontsize=9)
p1.draw_rect(fitz.Rect(60, 120, 480, 260), color=(0, 0, 1), width=2)
p1.insert_text((60, 285), "Figure 1. Primary survival plot.", fontsize=10)
p1.insert_text((60, 340), "Table 1. Baseline patient characteristics.", fontsize=10)
p1.draw_rect(fitz.Rect(60, 360, 480, 500), color=(0, 0.5, 0), width=2)

p2 = doc.new_page()
p2.draw_rect(fitz.Rect(60, 60, 480, 200), color=(1, 0, 0), width=2)
p2.insert_text((60, 225), "Extended Data Fig. 1. Validation cohort.", fontsize=10)
p2.draw_rect(fitz.Rect(60, 270, 480, 410), color=(0.5, 0, 0.5), width=2)
p2.insert_text((60, 435), "Supplementary Figure S1. Gating strategy.", fontsize=10)
p2.draw_rect(fitz.Rect(60, 480, 480, 600), color=(0, 0.5, 0.5), width=2)
p2.insert_text((60, 625), "图 1：中文图注示例。", fontsize=10, fontname="china-s")
doc.save(r"${pdfPath.replace(/\\/g, "\\\\")}")
doc.close()
`;
  try {
    execFileSync("python", ["-c", pyMake], { stdio: "pipe" });
    const raw = execFileSync("python", [path.join(__dirname, "..", "worker", "pdf_worker.py")], {
      input: JSON.stringify({ op: "extract", path: pdfPath, out: outDir }),
      encoding: "utf8",
    });
    const parsed = JSON.parse(raw);
    assert.equal(parsed.ok, true);
    const r = parsed.result;
    assert.equal(r.doi, "10.1038/s41586-025-00099-1");
    assert.equal(r.year, "2025");
    const labels = r.figures.map((f) => f.label);
    assert.ok(labels.includes("Figure 1"));
    assert.ok(labels.includes("Table 1"));
    assert.ok(labels.includes("Extended Data Figure 1"));
    assert.ok(labels.includes("Supplementary Figure S1"));
    assert.ok(labels.includes("图 1"));
    const table = r.figures.find((f) => f.label === "Table 1");
    assert.equal(table.needsReview, false);
    assert.ok(table.crop[1] > 0.4); // below caption y=340 on 792pt page
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Legacy SQLite migrates cleanly, skips unnecessary startup index rebuild, and compacts database", async () => {
  const dir = tmpDir("paperdesk-db-");
  const dbPath = path.join(dir, "library.sqlite");
  // Create a legacy v0.7.44 schema without the new metadata columns.
  const legacy = new DatabaseSync(dbPath);
  legacy.exec(
    "CREATE TABLE documents (id TEXT PRIMARY KEY, hash TEXT UNIQUE, title TEXT, authors TEXT, year TEXT, folder TEXT, tags TEXT, state TEXT, deleted INTEGER DEFAULT 0, added TEXT, searchText TEXT, body TEXT); CREATE TABLE preferences (key TEXT PRIMARY KEY, value TEXT);",
  );
  const docId = "11111111-1111-4111-8111-111111111111";
  const body = {
    id: docId,
    hash: "a".repeat(64),
    title: "Legacy Migrated Paper",
    authors: "Alice Smith",
    year: "2024",
    doi: "10.1000/legacy.1",
    filename: "legacy.pdf",
    sourceFilenames: ["legacy.pdf"],
    folder: "Oncology/Immuno",
    tags: ["T-cell"],
    state: "已读",
    deleted: false,
    added: "2025-01-01T00:00:00.000Z",
    pageCount: 10,
    scanned: false,
    parentId: "",
    figures: [{ id: "f1", label: "Figure 1", page: 2, caption: "cap", image: "figure-1.png", summary: { a: "b" }, favorite: true }],
  };
  legacy
    .prepare("INSERT INTO documents VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(docId, body.hash, body.title, body.authors, body.year, body.folder, "T-cell", body.state, 0, body.added, "Legacy text", JSON.stringify(body));
  legacy.close();

  const store = new Store(dir);
  try {
    const listed = store.list({ query: "10.1000/legacy.1" });
    assert.equal(listed.total, 1);
    assert.equal(listed.items[0].figureCount, 1);
    assert.equal(listed.items[0].completedCount, 1);
    assert.equal(listed.items[0].favoriteCount, 1);
    assert.equal(listed.items[0].doi, "10.1000/legacy.1");

    const tools = new LibraryTools({ root: dir, store, ai: null });
    assert.equal(tools.needsIndexRebuild(), true);
    await tools.rebuildIndex();
    assert.equal(tools.needsIndexRebuild(), false);

    const compacted = store.compact();
    assert.equal(typeof compacted.afterBytes, "number");
    assert.ok(compacted.afterBytes > 0);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Academic inline formatting exports native Word italic/bold/sup/sub, full BibTeX/RIS fields, and author-year citations", async () => {
  const runs = parseInlineRuns("Expression of *TP53* and **p53** at 10^6^ cells in CO~2~.");
  assert.ok(runs.some((r) => r.text === "TP53" && r.italics));
  assert.ok(runs.some((r) => r.text === "p53" && r.bold));
  assert.ok(runs.some((r) => r.text === "6" && r.superScript));
  assert.ok(runs.some((r) => r.text === "2" && r.subScript));

  const dir = tmpDir("paperdesk-writing-v08-");
  const store = new Store(dir);
  const w = new WritingStore({ root: dir, store });
  try {
    const proj = w.create({ title: "Cross-Discipline Test", type: "general" });
    const pid = proj.projectId;
    w.save(pid, "project", { citationStyle: "author-year", minIntroRefs: 0, minDiscussionRefs: 0 });
    const refId = "22222222-2222-4222-8222-222222222222";
    w.put(pid, "reference:" + refId, "reference", {
      refId,
      doi: "10.1038/s41586-024-00010-1",
      title: "Benchmark study",
      authors: ["Jane Smith", "Bob Lee", "Carol Wu"],
      journal: "Nature",
      issn: ["0028-0836"],
      date: "2024-05-01",
      volume: "629",
      issue: "8010",
      pages: "101-112",
      pmid: "38123456",
      abstract: "Benchmark cells showed significant activation of TP53 signaling in vitro.",
      identity: "verified",
      claim: "TP53 is activated.",
      quote: "Benchmark cells showed significant activation of TP53 signaling in vitro.",
      scope: "abstract",
      locator: "Abstract",
      confirmed: true,
      deleted: false,
      warnings: [],
    });
    const intro = w.require(pid, "section:intro");
    w.save(pid, "section:intro", {
      paragraphs: [
        {
          id: intro.value.paragraphs[0].id,
          text: "Previous work showed *TP53* activation at 10^6^ cells in CO~2~ with **strong** reproducibility {{cite:" + refId + "}}.",
        },
      ],
    });
    const entities = w.entities(pid);
    const projectVal = w.require(pid).value;
    const refsMap = new Map(entities.filter((e) => e.kind === "reference").map((e) => [e.value.refId, e.value]));
    const sections = entities.filter((e) => e.kind === "section");
    const view = createCitationView(projectVal, refsMap, sections, []);
    const rendered = view.render("Result {{cite:" + refId + "}}.");
    assert.equal(rendered, "Result (Smith et al., 2024).");

    // Audit should not block on minIntroRefs=0
    const check = audit(w, pid);
    assert.equal(check.issues.some((x) => x.message.includes("低于最低目标")), false);

    // Export docx, bib, ris
    const docxFile = path.join(dir, "out.docx");
    const bibFile = path.join(dir, "out.bib");
    const risFile = path.join(dir, "out.ris");
    await exportWriting(w, pid, docxFile, { format: "docx" });
    await exportWriting(w, pid, bibFile, { format: "bib" });
    await exportWriting(w, pid, risFile, { format: "ris" });

    const docXml = strFromU8(unzipSync(fs.readFileSync(docxFile))["word/document.xml"]);
    assert.match(docXml, /<w:i\/>/);
    assert.match(docXml, /<w:b\/>/);
    assert.match(docXml, /w:val="superscript"/);
    assert.match(docXml, /w:val="subscript"/);
    assert.match(docXml, /Smith et al\., 2024/);

    const bibText = fs.readFileSync(bibFile, "utf8");
    assert.match(bibText, /volume=\{629\}/);
    assert.match(bibText, /number=\{8010\}/);
    assert.match(bibText, /pages=\{101-112\}/);
    assert.match(bibText, /issn=\{0028-0836\}/);
    assert.match(bibText, /pmid=\{38123456\}/);

    const risText = fs.readFileSync(risFile, "utf8");
    assert.match(risText, /VL  - 629/);
    assert.match(risText, /IS  - 8010/);
    assert.match(risText, /SP  - 101/);
    assert.match(risText, /EP  - 112/);
    assert.match(risText, /SN  - 0028-0836/);
    assert.match(risText, /AN  - 38123456/);

    // Verify parseBibliography roundtrips our exported BibTeX & RIS cleanly
    const parsedBib = parseBibliography(bibText, "bib");
    assert.equal(parsedBib.length, 1);
    assert.equal(parsedBib[0].doi, "10.1038/s41586-024-00010-1");
    assert.equal(parsedBib[0].volume, "629");

    const parsedRis = parseBibliography(risText, "ris");
    assert.equal(parsedRis.length, 1);
    assert.equal(parsedRis[0].doi, "10.1038/s41586-024-00010-1");
    assert.equal(parsedRis[0].pages, "101-112");
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Cross-paper AI comparison synthesizes selected papers and streams deltas", async () => {
  const dir = tmpDir("paperdesk-compare-");
  const store = new Store(dir);
  const events = [];
  const fakeAi = {
    config: () => ({ model: "deepseek-chat" }),
    request: async (prompt, img, signal, onDelta) => {
      assert.equal(img, null);
      assert.match(prompt, /Paper Alpha/);
      assert.match(prompt, /Paper Beta/);
      onDelta("对比结论：");
      onDelta("两者一致。");
      return "对比结论：两者一致。";
    },
  };
  try {
    const id1 = "33333333-3333-4333-8333-333333333331";
    const id2 = "33333333-3333-4333-8333-333333333332";
    store.put({ id: id1, hash: "1".repeat(64), title: "Paper Alpha", authors: "A", year: "2024", doi: "", filename: "a.pdf", folder: "", tags: [], state: "未读", deleted: false, added: "2025-01-01T00:00:00.000Z", figures: [], note: "Alpha note" });
    store.put({ id: id2, hash: "2".repeat(64), title: "Paper Beta", authors: "B", year: "2025", doi: "", filename: "b.pdf", folder: "", tags: [], state: "已读", deleted: false, added: "2025-01-02T00:00:00.000Z", figures: [], note: "Beta note" });
    const tools = new LibraryTools({ root: dir, store, ai: fakeAi, onEvent: (e) => events.push(e) });
    const res = await tools.comparePapers([id1, id2], "比较两篇论文结论", "req-compare-1");
    assert.equal(res.count, 2);
    assert.equal(res.answer, "对比结论：两者一致。");
    assert.equal(events.filter((e) => e.type === "comparePapersDelta").length, 2);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test("Multi-device WebDAV 3-way auto-merges non-overlapping edits and supports smart mergeConflict & offline resolution", async () => {
  const { WebDAVSync } = require("../electron/webdav.cjs");
  const { fileHash } = require("../electron/core.cjs");
  const baseDir = tmpDir("paperdesk-multidevice-");
  const files = new Map();
  const dirs = new Set(["/dav/", "/dav/PaperDesk/", "/dav/PaperDesk/v1/", "/dav/PaperDesk/v1/objects/", "/dav/PaperDesk/v1/commits/", "/dav/PaperDesk/v1/journal/"]);
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const urlPath = new URL(req.url, "http://127.0.0.1").pathname;
      if (req.method === "MKCOL") { dirs.add(urlPath.replace(/\/?$/, "/")); res.writeHead(201); res.end(); return; }
      if (req.method === "PROPFIND") {
        const prefix = urlPath.replace(/\/?$/, "/");
        const children = [...files.keys()].filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes("/"));
        const xml = `<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">${children.map((h) => `<d:response><d:href>${h}</d:href><d:status>HTTP/1.1 200 OK</d:status></d:response>`).join("")}</d:multistatus>`;
        res.writeHead(207, { "Content-Type": "application/xml" });
        res.end(xml);
        return;
      }
      if (req.method === "HEAD") {
        res.writeHead(files.has(urlPath) ? 200 : 404);
        res.end();
        return;
      }
      if (req.method === "GET") {
        if (!files.has(urlPath)) { res.writeHead(404); res.end(); return; }
        res.writeHead(200);
        res.end(files.get(urlPath));
        return;
      }
      if (req.method === "PUT") {
        if (req.headers["if-none-match"] === "*" && files.has(urlPath)) { res.writeHead(412); res.end(); return; }
        files.set(urlPath, body);
        res.writeHead(201);
        res.end();
        return;
      }
      res.writeHead(405);
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const remoteUrl = `http://127.0.0.1:${server.address().port}/dav`;
  const makeDevice = (name) => {
    const root = path.join(baseDir, name);
    const store = new Store(root);
    const sync = new WebDAVSync({ root, store, safeStorage: safeMock });
    sync.save({ enabled: true, url: remoteUrl, username: "u", password: "p", remoteFolder: "PaperDesk" });
    sync.setCapability("journal", "test journal mode");
    return { root, store, sync };
  };
  const devA = makeDevice("A"), devB = makeDevice("B");
  try {
    // Seed a paper on Device A with 2 figures
    const docId = "44444444-4444-4444-8444-444444444444";
    const docDir = path.join(devA.root, "library", docId);
    fs.mkdirSync(docDir, { recursive: true });
    fs.writeFileSync(path.join(docDir, "original.pdf"), "%PDF-1.4\n% multi-device test");
    fs.writeFileSync(path.join(docDir, "extracted.json"), JSON.stringify({ pages: [{ page: 1, text: "Test paper" }] }));
    fs.writeFileSync(path.join(docDir, "figure-1.png"), Buffer.from("png1"));
    fs.writeFileSync(path.join(docDir, "figure-2.png"), Buffer.from("png2"));
    const pdfH = await fileHash(path.join(docDir, "original.pdf"));
    devA.store.put({
      id: docId,
      hash: pdfH,
      title: "Multi-Device Paper",
      authors: "Author A",
      year: "2026",
      doi: "",
      filename: "paper.pdf",
      sourceFilenames: ["paper.pdf"],
      folder: "",
      tags: ["base"],
      state: "未读",
      note: "Base note",
      pageCount: 1,
      scanned: false,
      deleted: false,
      added: "2026-01-01T00:00:00.000Z",
      figures: [
        { id: "fig-1", label: "Figure 1", page: 1, caption: "c1", image: "figure-1.png", summary: null, note: "", favorite: false, chat: [] },
        { id: "fig-2", label: "Figure 2", page: 1, caption: "c2", image: "figure-2.png", summary: null, note: "", favorite: false, chat: [] },
      ],
    });
    await devA.sync.sync();
    await devB.sync.sync();
    const docB = devB.sync.documents().find((d) => !d.syncConflict);
    assert.ok(docB);

    // 1. Non-overlapping edits on A & B should 3-way auto-merge with ZERO conflicts!
    devA.store.update(docId, { state: "已读", tags: ["base", "fromA"] });
    devA.store.figure(docId, "fig-1", { note: "Fig 1 note from A", summary: { 研究问题: "A analyzed Fig 1" } });
    devB.store.update(docB.id, { tags: ["base", "fromB"], folder: "Immunology" });
    devB.store.figure(docB.id, "fig-2", { note: "Fig 2 note from B", favorite: true });
    await devA.sync.sync();
    const resB = await devB.sync.sync();
    assert.equal(resB.conflicts, 0);
    assert.equal(resB.merged, 1);
    await devA.sync.sync();
    const convergedA = devA.store.get(docId);
    const convergedB = devB.store.get(docB.id);
    for (const d of [convergedA, convergedB]) {
      assert.equal(d.state, "已读");
      assert.equal(d.folder, "Immunology");
      assert.ok(d.tags.includes("fromA") && d.tags.includes("fromB"));
      assert.equal(d.figures.find((f) => f.id === "fig-1").note, "Fig 1 note from A");
      assert.equal(d.figures.find((f) => f.id === "fig-2").note, "Fig 2 note from B");
      assert.equal(d.figures.find((f) => f.id === "fig-2").favorite, true);
    }

    // 2. True overlapping conflict (same note edited differently + B trashed with extra figure) -> smart mergeConflict preserves EVERYTHING!
    devA.store.update(docId, { note: "Conflicting note A" });
    devB.store.update(docB.id, { note: "Conflicting note B", deleted: true });
    fs.writeFileSync(path.join(devB.root, "library", docB.id, "manual-fig3.png"), Buffer.from("png3"));
    const latestB = devB.store.get(docB.id);
    latestB.figures.push({ id: "fig-3", label: "Figure 3", page: 1, caption: "extra", image: "manual-fig3.png", manual: true, summary: null, note: "Extra fig note", favorite: false, chat: [] });
    devB.store.put(latestB);
    await devA.sync.sync();
    await devB.sync.sync();
    await devA.sync.sync();

    const conflictOnA = devA.sync.documents().find((d) => d.syncConflict && !d.syncConflict.resolved);
    assert.ok(conflictOnA);

    // Test offline mergeConflict when WebDAV is disabled (must succeed locally without throwing!)
    devA.sync.save({ enabled: false });
    const offlineRes = await devA.sync.mergeConflict(conflictOnA.id, { syncNow: false, keepInLibrary: true });
    assert.equal(offlineRes.resolvedLocally, true);
    const mergedA = devA.store.get(docId);
    assert.equal(mergedA.deleted, false);
    assert.match(mergedA.note, /Conflicting note A/);
    assert.match(mergedA.note, /Conflicting note B/);
    assert.ok(mergedA.figures.some((f) => f.id === "fig-3"));
    assert.equal(devA.sync.documents().filter((d) => d.syncConflict && !d.syncConflict.resolved).length, 0);

    // Re-enable WebDAV and push resolved merge -> B converges cleanly!
    devA.sync.save({ enabled: true });
    await devA.sync.sync();
    await devB.sync.sync();
    const finalB = devB.store.get(docB.id);
    assert.equal(finalB.deleted, false);
    assert.ok(finalB.figures.some((f) => f.id === "fig-3"));
    assert.equal(devB.sync.documents().filter((d) => d.syncConflict && !d.syncConflict.resolved).length, 0);
  } finally {
    devA.store.close();
    devB.store.close();
    server.close();
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});


test("Writing task streaming creates zero intermediate revisions and compact() squashes legacy task revision bloat", () => {
  const dir = tmpDir("paperdesk-task-bloat-");
  const store = new Store(dir);
  const w = new WritingStore({ root: dir, store });
  try {
    const p = w.create({ title: "No Bloat" }).projectId;
    const sec = w.require(p, "section:intro");
    const pid = sec.value.paragraphs[0].id;
    const tid = "task:55555555-5555-4555-8555-555555555555";
    const base = { sectionId: sec.id, paragraphId: pid, instruction: "draft", content: "", status: "waiting" };
    // 1. 20 transient streaming updates should write 0 rows to writing_revisions
    w.put(p, tid, "task", base);
    for (let i = 1; i <= 20; i++) {
      w.put(p, tid, "task", { ...base, status: "streaming", content: "chunk ".repeat(i) });
    }
    assert.equal(store.query("SELECT COUNT(*) AS n FROM writing_revisions WHERE project=? AND id=?", [p, tid])[0].n, 0);
    assert.match(w.require(p, tid).value.content, /chunk/);

    // Finalizing writes exactly 1 clean revision!
    w.put(p, tid, "task", { ...base, status: "done", content: "final answer" });
    assert.equal(store.query("SELECT COUNT(*) AS n FROM writing_revisions WHERE project=? AND id=?", [p, tid])[0].n, 1);

    // 2. Simulate legacy bloated task with 10 sequential revisions in writing_revisions
    const legacyTid = "task:66666666-6666-4666-8666-666666666666";
    for (let i = 1; i <= 10; i++) {
      w.put(p, legacyTid, "task", { ...base, status: "done", content: "legacy step " + i });
    }
    assert.equal(store.query("SELECT COUNT(*) AS n FROM writing_revisions WHERE project=? AND id=?", [p, legacyTid])[0].n, 10);

    const compacted = w.compact();
    assert.equal(compacted.squashedTaskRevisions, 9);
    assert.equal(store.query("SELECT COUNT(*) AS n FROM writing_revisions WHERE project=? AND id=?", [p, legacyTid])[0].n, 1);
    assert.equal(w.require(p, legacyTid).value.content, "legacy step 10");

    // 3. Merging a compacted task head against a remote head with un-downloaded parents must converge cleanly (0 conflicts, no missing-parent crash)
    const { hash } = require("../electron/writing-store.cjs");
    const squashedRev = w.require(p, legacyTid).revision;
    const squashedAt = w.require(p, legacyTid).updated;
    const fakeParentRev = hash("missing-remote-parent");
    const remoteTaskRec = {
      version: 1,
      key: hash(p + "|" + legacyTid),
      projectId: p,
      id: legacyTid,
      kind: "task",
      value: { ...base, status: "done", content: "legacy step 10" },
      parents: [fakeParentRev],
      at: squashedAt,
    };
    const remoteRev = hash(JSON.stringify(remoteTaskRec));
    w.remember(remoteTaskRec, remoteRev);
    const merged = w.mergeHeads(p, legacyTid, [remoteRev]);
    assert.equal(merged.heads.length, 1);
    assert.equal(merged.revision, squashedRev);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("FigureAnalysis normalizes decorated panel labels (e.g. DeepSeek parenthetical notes) and recovers saved partial panels on resume", async () => {
  const { FigureAnalysis } = require("../electron/figure-analysis.cjs");
  const mkPanel = (lbl, omitUncertainty = false) => {
    const o = {
      子图: lbl,
      研究问题: "测试问题",
      实验与对照: "测试对照",
      观察结果: "测试结果",
      说明什么: "测试结论",
      原文依据: "PDF 第 1 页",
    };
    if (!omitUncertainty) o["不确定性"] = "测试注意点";
    return o;
  };
  const checkpoints = [];
  const requestedPrompts = [];
  const ai = {
    config: () => ({
      provider: "deepseek",
      model: "deepseek-flash",
      baseURL: "https://api.deepseek.com",
      deepseekBaseURL: "https://api.deepseek.com",
      mode: "chat",
      visionEnabled: false,
      visionModel: "",
    }),
    request: async (prompt, _image, _signal, delta) => {
      requestedPrompts.push(prompt);
      const emit = (t) => { delta?.(t); return t; };
      if (prompt.includes("【任务：子图目录】")) {
        return emit(JSON.stringify({
          子图标签: ["G（网络）", "Panel H: 通路", "Figure 1I"],
          研究问题: "问题",
          实验方法: "方法",
        }));
      }
      if (prompt.includes("【任务：整图结论】")) {
        return emit(JSON.stringify({
          研究问题: "问题",
          实验方法: "方法",
          作者结论: "核心结论",
          延伸解读: "延伸",
          局限与注意点: "局限",
          原文依据: "PDF 第 1 页",
        }));
      }
      if (prompt.includes("本段只解释子图 G、H")) {
        return emit(JSON.stringify({
          子图解析: [
            mkPanel("G（共调控程序的分组网络；图片与图注相符，区域完整）", true),
            mkPanel("H（共调控程序的顶级富集通路；图片与图注相符，区域完整）"),
          ],
        }));
      }
      if (prompt.includes("本段只解释子图 I")) {
        return emit(JSON.stringify({
          子图解析: [mkPanel("(I) 调控连接")],
        }));
      }
      throw Error("Unexpected prompt: " + prompt.slice(0, 120));
    },
  };
  const args = {
    doc: { title: "ADAM12", authors: "Li" },
    figure: { label: "Figure 1", page: 1, caption: "(G) net (H) path (I) conn" },
    pages: [{ page: 1, text: "Figure 1G-I text" }],
    image: "img",
    signal: new AbortController().signal,
  };
  const engine = new FigureAnalysis({ ai, onCheckpoint: (d) => checkpoints.push(d), retryDelayMs: 1 });
  const summary = await engine.run(args);
  assert.deepEqual(summary["子图解析"].map((p) => p["子图"]), ["G", "H", "I"]);
  assert.equal(summary["子图解析"][0]["不确定性"], "无明显疑点");

  // Also test instant recovery from a previously failed draft.partial containing decorated G & H
  const priorPlan = checkpoints.find((c) => c.labels?.length === 3 && c.panels?.length === 0);
  assert.ok(priorPlan);
  const failedDraft = {
    ...structuredClone(priorPlan),
    panels: [],
    partial: {
      stepLabel: "解读子图 G、H",
      labels: ["G", "H"],
      text: JSON.stringify({
        子图解析: [
          mkPanel("G（共调控程序的分组网络；图片与图注相符，区域完整）"),
          mkPanel("H（共调控程序的顶级富集通路；图片与图注相符，区域完整）"),
        ],
      }),
    },
  };
  requestedPrompts.length = 0;
  const resumed = await engine.run({ ...args, draft: failedDraft });
  assert.deepEqual(resumed["子图解析"].map((p) => p["子图"]), ["G", "H", "I"]);
  // Must NOT re-request G、H since they were salvaged directly from draft.partial!
  assert.ok(!requestedPrompts.some((p) => p.includes("本段只解释子图 G、H")));
  assert.ok(requestedPrompts.some((p) => p.includes("本段只解释子图 I")));

  // Also test Markdown bold overview recovery & (F and G) captionLabels & preamble JSON
  const { captionLabels, parsePlan } = require("../electron/figure-analysis.cjs");
  assert.deepEqual(captionLabels("(A) one. (F and G) co-regulated. (H & I) pathways."), ["A", "F", "G", "H", "I"]);
  const planWithPreamble = parsePlan('好的，这是子图目录：\n```json\n{"子图标签":["A","B"],"研究问题":"q","实验方法":"m"}\n```', []);
  assert.deepEqual(planWithPreamble.labels, ["A", "B"]);

  const mdOverviewDraft = {
    ...structuredClone(priorPlan),
    labels: ["G", "H", "I"],
    panels: ["G", "H", "I"].map((l) => mkPanel(l)),
    overview: { 研究问题: "问题", 实验方法: "方法" },
    overviewError: "旧版误判",
    partial: {
      stepLabel: "整合整图结论",
      reason: "invalid_structure",
      text: [
        "**研究问题**：测试问题。",
        "",
        "### 实验方法",
        "测试方法。",
        "",
        "- **作者结论**：核心发现：ADAM12 居首。",
        "**延伸解读**：方法可推广。",
        "**局限与注意点**：需体内验证。",
        "**原文依据**：PDF 第 3 页。",
      ].join("\n"),
    },
  };
  requestedPrompts.length = 0;
  const recoveredMd = await engine.run({ ...args, draft: mdOverviewDraft });
  assert.equal(requestedPrompts.length, 0);
  assert.match(recoveredMd["作者结论"], /ADAM12/);
  assert.equal(recoveredMd["实验方法"], "测试方法。");
});

test("OriginalReader detects PDF page from quote, saves/deletes annotations, appends to note, and streams AI translation", async () => {
  const { OriginalReader } = require("../electron/original-reader.cjs");
  const dir = tmpDir("paperdesk-pdf-assist-");
  const store = new Store(dir);
  const id = "77777777-7777-4777-8777-777777777777";
  const docDir = path.join(dir, "library", id);
  fs.mkdirSync(docDir, { recursive: true });
  fs.writeFileSync(
    path.join(docDir, "extracted.json"),
    JSON.stringify({
      pages: [
        { page: 1, text: "Introduction to fibroblast checkpoints." },
        { page: 3, text: "Notably, in fibroblasts from the cancer scRNA-seq data, most of these 54 genes demonstrated positive expression correlations." },
      ],
    }),
  );
  store.put({
    id,
    hash: "7".repeat(64),
    title: "ADAM12 Study",
    authors: "Li",
    year: "2026",
    doi: "",
    filename: "adam12.pdf",
    folder: "",
    tags: [],
    state: "未读",
    deleted: false,
    added: new Date().toISOString(),
    pageCount: 10,
    figures: [],
    note: "",
  });
  const ipcHandlers = new Map();
  const fakeIpc = {
    on: () => {},
    handle: (ch, fn) => ipcHandlers.set(ch, fn),
  };
  const sentEvents = [];
  const fakeAssist = {
    isDestroyed: () => false,
    webContents: { send: (_ch, ev) => sentEvents.push(ev) },
  };
  const fakeAi = {
    config: () => ({ provider: "deepseek", model: "deepseek-flash", hasDeepseekKey: true }),
    request: async (prompt, _img, _sig, onDelta) => {
      assert.match(prompt, /ADAM12 Study/);
      assert.match(prompt, /第 3 页/);
      onDelta("值得注意的是，");
      onDelta("在癌症单细胞数据中多数基因呈正相关。");
      return "值得注意的是，在癌症单细胞数据中多数基因呈正相关。";
    },
  };
  let docChangedCount = 0;
  try {
    const reader = new OriginalReader({
      root: dir,
      store,
      ai: fakeAi,
      clipboard: { readText: () => "", writeText: () => {} },
      BrowserWindow: class {},
      Menu: { buildFromTemplate: () => ({}) },
      ipcMain: fakeIpc,
      owner: () => null,
      onDocChanged: () => { docChangedCount++; },
    });
    const quote = "Notably, in fibroblasts from the cancer scRNA-seq data, most of these 54 genes";
    assert.equal(reader.detectPage(id, quote), 3);

    await reader.startTranslate(id, fakeAssist, { text: quote, mode: "literal", page: 3 });
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(sentEvents.some((e) => e.type === "translateDelta" && e.delta.includes("值得注意的是")));
    const done = sentEvents.find((e) => e.type === "translateDone");
    assert.ok(done && done.text.includes("正相关"));

    const saved = reader.saveAnnotation(id, {
      quote,
      translation: done.text,
      comment: "关键结论句",
      color: "green",
    });
    assert.equal(saved.length, 1);
    assert.equal(saved[0].page, 3);
    assert.equal(saved[0].color, "green");
    assert.equal(store.get(id).annotations.length, 1);

    reader.appendToNote(id, saved[0]);
    assert.match(store.get(id).note, /PDF 原文第 3 页/);
    assert.match(store.get(id).note, /关键结论句/);

    const afterDel = reader.deleteAnnotation(id, saved[0].id);
    assert.equal(afterDel.length, 0);
    assert.ok(docChangedCount >= 3);
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("OriginalReader uses versioned annotated PDFs (lock-safe), disables thinking for fast translation, and broadcasts live theme updates", async () => {
  const { OriginalReader } = require("../electron/original-reader.cjs");
  const { fileHash } = require("../electron/core.cjs");
  const dir = tmpDir("paperdesk-reader-v0813-");
  const store = new Store(dir);
  const id = "88888888-8888-4888-8888-888888888888";
  const docDir = path.join(dir, "library", id);
  fs.mkdirSync(docDir, { recursive: true });
  const origFile = path.join(docDir, "original.pdf");
  fs.writeFileSync(origFile, "%PDF-1.4\n% test");
  const hash = await fileHash(origFile);
  fs.writeFileSync(path.join(docDir, "extracted.json"), JSON.stringify({ pages: [{ page: 1, text: "Alpha beta gamma delta epsilon" }] }));
  store.put({
    id,
    hash,
    title: "Lock Safe PDF",
    authors: "Author",
    year: "2026",
    doi: "",
    filename: "orig.pdf",
    folder: "",
    tags: [],
    state: "在读",
    note: "",
    deleted: false,
    added: "2026-01-01T00:00:00.000Z",
    pageCount: 2,
    figures: [],
    annotations: [],
  });

  let seenTranslateOpts = null;
  const fakeAi = {
    config: () => ({ provider: "deepseek", model: "deepseek-flash", hasDeepseekKey: true }),
    request: async (_p, _i, _s, onDelta, opts) => {
      seenTranslateOpts = opts;
      onDelta("快速译文");
      return "快速译文";
    },
  };
  const fakeWorker = async (req) => {
    if (req.op === "highlight") {
      fs.writeFileSync(req.out, "%PDF-1.4\n% highlighted " + req.annotations.length);
      return { ok: true, applied: req.annotations.length };
    }
    return { ok: true };
  };
  const fakeIpc = { on: () => {}, handle: () => {} };
  try {
    const reader = new OriginalReader({
      root: dir,
      store,
      ai: fakeAi,
      worker: fakeWorker,
      clipboard: { readText: () => "", writeText: () => {} },
      BrowserWindow: class {},
      Menu: { buildFromTemplate: () => ({}) },
      ipcMain: fakeIpc,
      owner: () => null,
    });

    // 1. Fast translation explicitly disables reasoningEffort for sub-second streaming
    const fakePopup = { isDestroyed: () => false, webContents: { send: () => {} } };
    await reader.startTranslate(id, fakePopup, { text: "Alpha beta gamma", page: 1 });
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(seenTranslateOpts?.reasoningEffort, "none");

    // 2. Two sequential highlights produce distinct versioned annotated-<sig>.pdf files and clean the older one
    reader.saveAnnotation(id, { quote: "Alpha beta gamma", color: "yellow", page: 1 });
    const first = await reader.renderAnnotatedPdf(id);
    assert.equal(first.annotated, true);
    assert.match(path.basename(first.file), /^annotated-[a-f0-9]{12}\.pdf$/);
    assert.ok(fs.existsSync(first.file));

    reader.saveAnnotation(id, { quote: "delta epsilon", color: "blue", page: 1 });
    const second = await reader.renderAnnotatedPdf(id);
    assert.equal(second.annotated, true);
    assert.notEqual(second.file, first.file);
    assert.ok(fs.existsSync(second.file));
    assert.equal(fs.existsSync(first.file), false, "Older unlocked annotated PDF should be cleaned up");

    // 3. broadcastTheme pushes live dark/light updates to docks, drawers, and popups
    const themeMsgs = [];
    const makeWin = (name) => ({
      isDestroyed: () => false,
      webContents: { send: (ch, data) => themeMsgs.push({ name, ch, data }) },
    });
    reader.docks.set(id, makeWin("dock"));
    reader.drawers.set(id, makeWin("drawer"));
    reader.popups.set(id, makeWin("popup"));
    reader.broadcastTheme("dark");
    assert.equal(themeMsgs.length, 3);
    assert.ok(themeMsgs.every((m) => m.data.theme === "dark"));
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("AI.request retries transient HTTP 503 once before streaming and succeeds cleanly", async () => {
  const dir = tmpDir("paperdesk-ai-retry-");
  const store = new Store(dir);
  let attempts = 0;
  const server = http.createServer((req, res) => {
    attempts++;
    if (attempts === 1) {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "temporary overload" } }));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write('data: {"choices":[{"delta":{"content":"恢复成功"},"finish_reason":null}]}\n\n');
    res.write('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n');
    res.write("data: [DONE]\n\n");
    res.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const ai = new AI(dir, safeMock, null, store);
    ai.save({
      provider: "deepseek",
      deepseekBaseURL: `http://127.0.0.1:${server.address().port}`,
      deepseekApiKey: "sk-test-retry",
      model: "deepseek-flash",
    });
    const out = await ai.request("hi", null, new AbortController().signal, () => {}, { reasoningEffort: "none" });
    assert.equal(out, "恢复成功");
    assert.equal(attempts, 2);
  } finally {
    store.close();
    await new Promise((r) => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
