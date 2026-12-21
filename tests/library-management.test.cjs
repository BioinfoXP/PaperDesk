const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Store } = require("../electron/core.cjs");
const { LibraryTools } = require("../electron/library-tools.cjs");
const {
  formatBibTeX,
  formatRIS,
  formatCitationText,
  parseBibTeX,
  parseRIS,
} = require("../electron/metadata.cjs");
const { publicDocument, WebDAVSync } = require("../electron/webdav.cjs");
const {
  captionLabels,
  parsePlan,
  comparePanelLabel,
} = require("../electron/figure-analysis.cjs");

function makeWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "paperdesk-mgmt-"));
  const store = new Store(root);
  const tools = new LibraryTools({ root, store, ai: {}, onEvent: () => {} });
  let afterPutCalls = 0;
  store.afterPut = (id, opts) => {
    afterPutCalls++;
    tools.indexDocument(id, opts);
  };
  const addDoc = (doc, text = "Sample body text.") => {
    const dir = path.join(root, "library", doc.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "extracted.json"),
      JSON.stringify({ pages: [{ page: 1, text }] }),
    );
    store.put(
      {
        authors: "",
        year: "",
        journal: "",
        doi: "",
        folder: "",
        tags: [],
        state: "未读",
        starred: false,
        note: "",
        annotations: [],
        deleted: false,
        parentId: "",
        filename: doc.id + ".pdf",
        sourceFilenames: [doc.id + ".pdf"],
        added: new Date().toISOString(),
        figures: [],
        ...doc,
      },
      text,
    );
  };
  return {
    root,
    store,
    tools,
    addDoc,
    getAfterPutCalls: () => afterPutCalls,
    close: () => {
      tools.close();
      store.close();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test("3-state reading filters, smart views, composable multi-tag filtering and sorting work accurately", () => {
  const w = makeWorkspace();
  try {
    w.addDoc({
      id: "d1",
      hash: "1".repeat(64),
      title: "Beta single cell atlas",
      journal: "Cancer Cell",
      year: "2024",
      folder: "肿瘤/单细胞",
      tags: ["single cell", "immune checkpoint"],
      state: "在读",
      starred: true,
      added: "2026-01-01T00:00:00.000Z",
      figures: [
        { id: "f1", label: "Figure 1", summary: { 作者结论: "ok" } },
        { id: "f2", label: "Figure 2", summary: null },
      ],
    });
    w.addDoc({
      id: "d2",
      hash: "2".repeat(64),
      title: "Alpha NF-kB pathway",
      journal: "Nature",
      year: "2026",
      folder: "肿瘤/单细胞",
      tags: ["single cell", "NF-kB"],
      state: "已读",
      note: "精读笔记",
      added: "2026-01-02T00:00:00.000Z",
      figures: [{ id: "f1", label: "Figure 1", summary: { 作者结论: "done" } }],
    });
    w.addDoc({
      id: "d3",
      hash: "3".repeat(64),
      title: "Gamma unclassified paper",
      year: "2022",
      folder: "",
      tags: ["immune checkpoint"],
      state: "未读",
      added: "2026-01-03T00:00:00.000Z",
      annotations: [
        {
          id: "a1",
          page: 4,
          color: "yellow",
          quote: "ADAM12 is a fibroblast checkpoint",
          translation: "ADAM12 是成纤维细胞检查点",
          note: "关键机制",
        },
      ],
      figures: [{ id: "f1", label: "Figure 1", summary: null }],
    });
    // Child supplement linked to d2
    w.addDoc({
      id: "d4",
      hash: "4".repeat(64),
      title: "Alpha NF-kB Supplement",
      year: "2026",
      folder: "肿瘤/单细胞",
      state: "未读",
      parentId: "d2",
      added: "2026-01-04T00:00:00.000Z",
    });

    const stats = w.store.stats();
    assert.equal(stats.total, 4);
    assert.equal(stats.unread, 2);
    assert.equal(stats.reading, 1);
    assert.equal(stats.done, 1);
    assert.equal(stats.starred, 1);
    assert.equal(stats.unclassified, 1);
    assert.equal(stats.annotated, 2); // d2 has note, d3 has annotation
    assert.equal(stats.incomplete, 2); // d1 (1/2) and d3 (0/1)

    // Reading state filter (formerly a black hole!)
    assert.deepEqual(
      w.store.list({ filter: "reading" }).items.map((x) => x.id),
      ["d1"],
    );
    assert.deepEqual(
      w.store.list({ filter: "starred" }).items.map((x) => x.id),
      ["d1"],
    );
    assert.deepEqual(
      w.store.list({ filter: "unclassified" }).items.map((x) => x.id),
      ["d3"],
    );
    assert.deepEqual(
      w.store.list({ filter: "annotated" }).items.map((x) => x.id).sort(),
      ["d2", "d3"],
    );
    assert.deepEqual(
      w.store.list({ filter: "incomplete" }).items.map((x) => x.id).sort(),
      ["d1", "d3"],
    );

    // Tags with spaces + multi-tag AND + folder composition
    assert.deepEqual(
      w.store.list({ tags: ["single cell"] }).items.map((x) => x.id).sort(),
      ["d1", "d2"],
    );
    assert.deepEqual(
      w.store
        .list({ folder: "肿瘤", tags: ["single cell", "immune checkpoint"] })
        .items.map((x) => x.id),
      ["d1"],
    );

    // Sorting modes
    assert.deepEqual(
      w.store.list({ sort: "year_desc" }).items.slice(0, 2).map((x) => x.year),
      ["2026", "2026"],
    );
    assert.equal(w.store.list({ sort: "year_asc" }).items[0].id, "d3");
    assert.equal(w.store.list({ sort: "title_asc" }).items[0].id, "d2");
    assert.equal(w.store.list({ sort: "progress_desc" }).items[0].id, "d2");

    // Supplement count exposed on parent item
    const d2Row = w.store.list().items.find((x) => x.id === "d2");
    assert.equal(d2Row.supplementCount, 1);

    // touchOpened updates lastOpenedAt without triggering afterPut (zero WebDAV noise)
    const beforePuts = w.getAfterPutCalls();
    w.store.touchOpened("d1");
    assert.equal(w.getAfterPutCalls(), beforePuts);
    assert.deepEqual(
      w.store.list({ filter: "recent" }).items.map((x) => x.id),
      ["d1"],
    );
    assert.equal(w.store.list({ sort: "recent_desc" }).items[0].id, "d1");
  } finally {
    w.close();
  }
});

test("FTS5 v2 indexes PDF annotations/translations and journal name with exact page return", () => {
  const w = makeWorkspace();
  try {
    w.addDoc({
      id: "d1",
      hash: "a".repeat(64),
      title: "Checkpoint screening",
      journal: "Cancer Cell",
      tags: ["single cell"],
      annotations: [
        {
          id: "ann-1",
          page: 7,
          color: "yellow",
          quote: "myofibroblast-associated signatures",
          translation: "肌成纤维细胞相关特征谱",
          note: "与临床预后强相关",
        },
      ],
    });
    const annHits = w.tools.search("肌成纤维细胞相关特征谱");
    assert.equal(annHits.length, 1);
    assert.equal(annHits[0].target, "annotation");
    assert.equal(annHits[0].page, 7);

    const journalHits = w.tools.search("Cancer Cell");
    assert.ok(journalHits.some((h) => h.target === "metadata" && h.docId === "d1"));

    // Multi-tag search filtering with spaces
    const filteredHits = w.tools.search("myofibroblast", {
      tags: ["single cell"],
    });
    assert.equal(filteredHits.length, 1);
    assert.equal(
      w.tools.search("myofibroblast", { tags: ["nonexistent tag"] }).length,
      0,
    );
  } finally {
    w.close();
  }
});

test("bulk addTags/removeTags/starred/deleted and TagManager rename/merge/delete work cleanly", () => {
  const w = makeWorkspace();
  try {
    w.addDoc({
      id: "d1",
      hash: "1".repeat(64),
      title: "Doc 1",
      tags: ["single cell", "old tag"],
    });
    w.addDoc({
      id: "d2",
      hash: "2".repeat(64),
      title: "Doc 2",
      tags: ["spatial"],
    });

    // Non-destructive addTags preserves existing tags on each paper
    w.tools.bulk(["d1", "d2"], { addTags: ["tumor immunity"] });
    assert.deepEqual(w.store.get("d1").tags, [
      "single cell",
      "old tag",
      "tumor immunity",
    ]);
    assert.deepEqual(w.store.get("d2").tags, ["spatial", "tumor immunity"]);

    // removeTags removes only the specified tag
    w.tools.bulk(["d1", "d2"], { removeTags: ["tumor immunity"] });
    assert.deepEqual(w.store.get("d1").tags, ["single cell", "old tag"]);
    assert.deepEqual(w.store.get("d2").tags, ["spatial"]);

    // Rename & merge tag into existing tag (deduplicated)
    w.tools.renameTag("old tag", "single cell");
    assert.deepEqual(w.store.get("d1").tags, ["single cell"]);

    // Delete tag
    w.tools.deleteTag("spatial");
    assert.deepEqual(w.store.get("d2").tags, []);

    // Batch star & trash
    w.tools.bulk(["d1", "d2"], { starred: true, deleted: true });
    assert.equal(w.store.get("d1").starred, true);
    assert.equal(w.store.get("d2").deleted, true);
  } finally {
    w.close();
  }
});

test("duplicate finder groups by DOI and title similarity and mergeDuplicates losslessly merges everything", () => {
  const w = makeWorkspace();
  try {
    w.addDoc({
      id: "primary",
      hash: "1".repeat(64),
      title: "Integrated Multi-Omics Reveals Cellular States in Coexisting DCIS and IDC",
      authors: "Alice Smith",
      year: "2026",
      doi: "10.1016/j.ccell.2026.01.001",
      folder: "2026",
      tags: ["DCIS"],
      state: "在读",
      note: "主版本笔记",
      figures: [
        {
          id: "f1",
          label: "Figure 1",
          summary: { 作者结论: "主版本 Fig1 结论" },
          note: "Fig1 主笔记",
          chat: [{ id: "m1", role: "user", content: "问1" }],
        },
        {
          id: "f2",
          label: "Figure 2",
          summary: null,
          note: "",
          chat: [],
        },
      ],
    });
    w.addDoc({
      id: "dup-doi",
      hash: "2".repeat(64),
      title: "Integrated Multi-Omics Reveals Cellular States (Preprint)",
      journal: "Cancer Cell",
      doi: "https://doi.org/10.1016/j.ccell.2026.01.001",
      tags: ["single cell"],
      state: "已读",
      starred: true,
      note: "副本补充笔记",
      annotations: [
        {
          id: "ann-dup",
          page: 3,
          color: "green",
          quote: "Important method line",
          translation: "重要方法句子",
        },
      ],
      figures: [
        {
          id: "df2",
          label: "Figure 2",
          summary: { 作者结论: "副本 Fig2 解读" },
          note: "Fig2 副本笔记",
          chat: [
            {
              id: "m2",
              role: "assistant",
              content: "副本回答",
              attachments: [{ name: "chat-abc.png" }],
            },
          ],
        },
      ],
    });
    fs.writeFileSync(
      path.join(w.root, "library", "dup-doi", "chat-abc.png"),
      Buffer.from("png-bytes"),
    );
    // Supplement pointing to dup-doi should be re-linked to primary!
    w.addDoc({
      id: "sup-1",
      hash: "3".repeat(64),
      title: "Supplementary Figures",
      parentId: "dup-doi",
    });

    const groups = w.tools.findDuplicates();
    assert.equal(groups.length, 1);
    assert.equal(groups[0].reason, "相同 DOI");
    assert.equal(groups[0].items.length, 2);

    const res = w.tools.mergeDuplicates("primary", ["dup-doi"]);
    assert.equal(res.mergedCount, 1);

    const merged = w.store.get("primary");
    assert.equal(merged.journal, "Cancer Cell");
    assert.equal(merged.state, "已读");
    assert.equal(merged.starred, true);
    assert.ok(merged.tags.includes("DCIS") && merged.tags.includes("single cell"));
    assert.ok(merged.note.includes("主版本笔记") && merged.note.includes("副本补充笔记"));
    assert.equal(merged.annotations.length, 1);
    assert.equal(merged.figures[1].summary.作者结论, "副本 Fig2 解读");
    assert.equal(merged.figures[1].chat.length, 1);
    assert.ok(
      fs.existsSync(path.join(w.root, "library", "primary", "chat-abc.png")),
    );

    // Supplement re-linked and dropped copy safely trashed
    assert.equal(w.store.get("sup-1").parentId, "primary");
    assert.equal(w.store.get("dup-doi").deleted, true);
    assert.ok(w.store.get("dup-doi").tags.includes("已合并副本"));
    assert.equal(w.tools.findDuplicates().length, 0);
  } finally {
    w.close();
  }
});

test("BibTeX/RIS/Citation export roundtrips cleanly and WebDAV preserves legacy signature & 3-way merges journal/starred", () => {
  const sample = [
    {
      title: "Single-cell screens identify ADAM12 as a fibroblast checkpoint",
      authors: "Jianan Li, Peng Xia",
      journal: "Cancer Cell",
      year: "2026",
      doi: "10.1016/j.ccell.2026.02.001",
      tags: ["single cell"],
    },
  ];
  const bib = formatBibTeX(sample);
  const parsedBib = parseBibTeX(bib);
  assert.equal(parsedBib.length, 1);
  assert.equal(parsedBib[0].journal, "Cancer Cell");
  assert.equal(parsedBib[0].doi, "10.1016/j.ccell.2026.02.001");

  const ris = formatRIS(sample);
  const parsedRis = parseRIS(ris);
  assert.equal(parsedRis.length, 1);
  assert.equal(parsedRis[0].journal, "Cancer Cell");

  const citation = formatCitationText(sample);
  assert.ok(citation.includes("Jianan Li, Peng Xia (2026)"));
  assert.ok(citation.includes("Cancer Cell"));

  // WebDAV: legacy doc without journal/starred does NOT add empty keys
  const legacyPub = publicDocument({
    title: "T",
    authors: "A",
    year: "2025",
    doi: "",
    filename: "a.pdf",
    folder: "",
    tags: [],
    state: "未读",
    note: "",
    pageCount: 1,
    scanned: false,
    deleted: false,
    figures: [],
  });
  assert.equal("journal" in legacyPub, false);
  assert.equal("starred" in legacyPub, false);

  // 3-way merge of journal (device A) + starred (device B)
  const sync = Object.create(WebDAVSync.prototype);
  const base = { doc: legacyPub, files: { "original.pdf": "h1" } };
  const devA = {
    doc: { ...legacyPub, journal: "Nature Medicine" },
    files: { "original.pdf": "h1" },
  };
  const devB = {
    doc: { ...legacyPub, starred: true },
    files: { "original.pdf": "h1" },
  };
  const merged = sync.tryThreeWayMerge(base, devA, devB);
  assert.ok(merged);
  assert.equal(merged.doc.journal, "Nature Medicine");
  assert.equal(merged.doc.starred, true);
});

test("subfigure natural ordering fixes out-of-order captions (e.g. H, J, I, K -> H, I, J, K) and alphanumeric panels", () => {
  const caption =
    "(A-H) Overview plots (see also J for network). (I) Perturbation sets. (J) Co-regulated network. (K-N) Validation.";
  assert.deepEqual(captionLabels(caption), [
    "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N",
  ]);
  const plan = parsePlan(
    JSON.stringify({ 子图标签: ["H", "J", "I", "A", "整图"] }),
    ["H", "J", "I"],
  );
  assert.deepEqual(plan.labels, ["A", "H", "I", "J"]);
  assert.deepEqual(
    ["B1", "A10", "A2", "A1", "整图", "未辨认区域"].sort(comparePanelLabel),
    ["A1", "A2", "A10", "B1", "整图", "未辨认区域"],
  );
});

test("summarizeArticle generates and indexes overview, multi-turn comparePapers uses annotations & history, lastPdfPage persists silently, and enrichFromBibliography matches DOI/title", async () => {
  const prompts = [];
  const ai = {
    config: () => ({ model: "deepseek-flash", provider: "deepseek" }),
    request: async (prompt, _img, _sig, onDelta) => {
      prompts.push(prompt);
      if (prompt.includes("结构化中文速读总览")) {
        const out = JSON.stringify({
          核心结论: "ADAM12 调控肌成纤维细胞免疫检查点。",
          研究背景与问题: "肿瘤相关成纤维细胞限制抗肿瘤免疫。",
          关键方法与模型: "人源 PDFs CRISPRi/a 单细胞 Perturb-seq。",
          主要发现: "1. 初筛定位 ADAM12；2. 抑制 ProgC 增强 IFN-I。",
          局限与可借鉴点: "体外模型为主，但筛选框架高度可复用。",
        });
        onDelta?.(out);
        return out;
      }
      onDelta?.("综合对比回答");
      return "综合对比回答 [文献1]";
    },
  };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "paperdesk-adv-"));
  const store = new Store(root);
  const tools = new LibraryTools({ root, store, ai, onEvent: () => {} });
  let puts = 0;
  store.afterPut = (id, opts) => {
    puts++;
    tools.indexDocument(id, opts);
  };
  try {
    const dir = path.join(root, "library", "d1");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "extracted.json"),
      JSON.stringify({ pages: [{ page: 1, text: "ADAM12 fibroblast checkpoint." }] }),
    );
    store.put(
      {
        id: "d1",
        hash: "1".repeat(64),
        title: "Single-cell screens identify ADAM12 as a fibroblast checkpoint",
        authors: "",
        year: "",
        journal: "",
        doi: "10.1016/j.ccell.2026.01.001",
        folder: "",
        tags: [],
        state: "未读",
        note: "",
        annotations: [
          {
            id: "a1",
            page: 5,
            color: "yellow",
            quote: "ADAM12 topped the prioritized gene list",
            translation: "ADAM12 排在优先基因列表首位",
          },
        ],
        deleted: false,
        filename: "adam12.pdf",
        sourceFilenames: ["adam12.pdf"],
        pageCount: 20,
        added: new Date().toISOString(),
        figures: [],
      },
      "ADAM12 fibroblast checkpoint.",
    );

    // 1. Article AI Overview + FTS5 search hit
    const ov = await tools.summarizeArticle("d1", "req-ov-1");
    assert.equal(ov["核心结论"], "ADAM12 调控肌成纤维细胞免疫检查点。");
    const ovHits = tools.search("体外模型为主");
    assert.ok(ovHits.some((h) => h.target === "overview" && h.docId === "d1"));

    // 2. Multi-turn comparePapers includes overview, PDF annotations, and prior turns
    const ans = await tools.comparePapers("d1".split(","), "进一步比较机制", "req-cmp-1", [
      { role: "user", content: "第一轮问题" },
      { role: "assistant", content: "第一轮结论" },
    ]);
    assert.ok(ans.answer.includes("综合对比回答"));
    const cmpPrompt = prompts.at(-1);
    assert.ok(cmpPrompt.includes("ADAM12 topped the prioritized gene list"));
    assert.ok(cmpPrompt.includes("第一轮结论"));
    assert.ok(cmpPrompt.includes("ADAM12 调控肌成纤维细胞免疫检查点"));

    // 3. lastPdfPage persists locally without triggering afterPut
    const putsBefore = puts;
    store.setLastPdfPage("d1", 9);
    assert.equal(store.getLastPdfPage("d1"), 9);
    assert.equal(puts, putsBefore);

    // 4. enrichFromBibliography matches by DOI and fills journal/authors/year
    const res = tools.enrichFromBibliography([
      {
        title: "Single-cell screens identify ADAM12 as a fibroblast checkpoint",
        doi: "https://doi.org/10.1016/j.ccell.2026.01.001",
        journal: "Cancer Cell",
        authors: "Jianan Li, Peng Xia",
        year: "2026",
        tags: ["single cell"],
      },
    ]);
    assert.equal(res.matched, 1);
    assert.equal(res.updated, 1);
    const updatedDoc = store.get("d1");
    assert.equal(updatedDoc.journal, "Cancer Cell");
    assert.equal(updatedDoc.authors, "Jianan Li, Peng Xia");
    assert.equal(updatedDoc.year, "2026");
    assert.deepEqual(updatedDoc.tags, ["single cell"]);
  } finally {
    tools.close();
    store.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
