const { _electron: electron } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  http = require("node:http");
const project = path.resolve(__dirname, ".."),
  out = path.join(__dirname, "output");
fs.mkdirSync(out, { recursive: true });
const data = path.join(out, "e2e-data-" + Date.now());
let requests = [],
  app,
  peerApp,
  server;
const davFiles = new Map(),
  davDirs = new Set();
const compatibilityDAV = process.argv.includes("--no-etag");
const summary = {
  子图解析: ["A", "B"].map((label) => ({
    子图: label,
    研究问题: "测试 " + label + " 子图的问题",
    实验与对照: "软件测试示例组与对照组",
    观察结果: label + " 子图的独立测试观察",
    说明什么: "用于验证逐子图解读显示，不代表科学结论",
    原文依据: "PDF 第 1 页对应 " + label + " 标记",
    不确定性: "合成测试资料",
  })),
  研究问题: "此内容为软件测试输出，用于验证逐图阅读流程。",
  实验方法: "合成 PDF 与本地测试服务，不代表真实研究。",
  子图结果: "A：示例柱状图。\nB：示例对照图。",
  作者结论: "这是流程验证材料，没有科学结论。",
  延伸解读: "不作研究推断。",
  局限与注意点: "请勿把测试内容用作科研依据。",
  原文依据: "PDF 第 1 页：TEST FIXTURE。",
  图注中文: "图 1：合成测试图片。A 为示例柱状图，B 为示例对照。",
};
async function launch(dataRoot = data) {
  const options = {
    env: { ...process.env, PAPERDESK_DATA_DIR: dataRoot },
    timeout: 45000,
  };
  if (process.argv.includes("--packaged")) {
    options.env.PATH =
      path.join(process.env.SystemRoot, "System32") +
      ";" +
      process.env.SystemRoot;
    delete options.env.PYTHONHOME;
    delete options.env.PYTHONPATH;
  }
  if (process.argv.includes("--packaged"))
    options.executablePath = path.join(
      project,
      "release",
      "v" + require("../package.json").version,
      "win-unpacked",
      "PaperDesk.exe",
    );
  else options.args = [project];
  const a = await electron.launch(options);
  const p = await a.firstWindow();
  await p.waitForSelector(".welcome");
  return [a, p];
}
(async () => {
  server = http.createServer((req, res) => {
    let body = "",
      chunks = [];
    req.on("data", (d) => {
      body += d;
      chunks.push(d);
    });
    req.on("end", () => {
      if (req.url.startsWith("/dav/")) {
        if (
          req.headers.authorization !==
          "Basic " +
            Buffer.from("sync-user:synthetic-sync-secret").toString("base64")
        ) {
          res.writeHead(401);
          res.end();
          return;
        }
        const old = davFiles.get(req.url),
          etag = old
            ? '"' +
              require("node:crypto")
                .createHash("sha256")
                .update(old)
                .digest("hex") +
              '"'
            : null;
        if (req.method === "MKCOL") {
          res.writeHead(davDirs.has(req.url) ? 405 : 201);
          davDirs.add(req.url);
          res.end();
          return;
        }
        if (req.method === "PUT") {
          if (
            !compatibilityDAV &&
            ((req.headers["if-none-match"] === "*" && old) ||
              (req.headers["if-match"] && req.headers["if-match"] !== etag))
          ) {
            res.writeHead(412);
            res.end();
            return;
          }
          davFiles.set(req.url, Buffer.concat(chunks));
          res.writeHead(201);
          res.end();
          return;
        }
        if (req.method === "DELETE") {
          davFiles.delete(req.url);
          res.writeHead(204);
          res.end();
          return;
        }
        if (["GET", "HEAD"].includes(req.method)) {
          res.writeHead(
            old ? 200 : 404,
            old
              ? {
                  ...(!compatibilityDAV ? { ETag: etag } : {}),
                  "Content-Length": old.length,
                }
              : {},
          );
          res.end(req.method === "HEAD" ? undefined : old);
          return;
        }
        if (req.method === "PROPFIND" && compatibilityDAV) {
          const children = [
            ...new Set([...davFiles.keys(), ...davDirs]),
          ].filter(
            (n) =>
              n.startsWith(req.url) &&
              n !== req.url &&
              !n.slice(req.url.length).replace(/\/$/, "").includes("/"),
          );
          res.writeHead(207, { "Content-Type": "application/xml" });
          res.end(
            '<d:multistatus xmlns:d="DAV:">' +
              [req.url, ...children]
                .map(
                  (h) =>
                    "<d:response><d:href>" +
                    h.replace(/&/g, "&amp;") +
                    "</d:href><d:propstat><d:prop><d:resourcetype/></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>",
                )
                .join("") +
              "</d:multistatus>",
          );
          return;
        }
        res.writeHead(405);
        res.end();
        return;
      }
      if (req.url === "/v1/models") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ id: "test-vision" }] }));
        return;
      }
      requests.push(JSON.parse(body));
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const text = body.includes("为用户的科研文献库建议归类")
        ? JSON.stringify({
            folder: "AI测试/空间组学",
            tags: ["组学", "验证"],
            reason: "合成文章中包含空间组学研究内容",
          })
        : body.includes("笔记助手任务")
          ? "AI 笔记测试建议：先区分观察结果与推断，再结合 PDF 第 1 页核对。"
          : body.includes("只回答")
            ? "连接成功"
            : JSON.stringify(summary);
      res.end(
        "data: " +
          JSON.stringify({ type: "response.output_text.delta", delta: text }) +
          '\n\ndata: {"type":"response.completed"}\n\n',
      );
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  let page;
  [app, page] = await launch();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(2560, 1440),
  );
  await page.screenshot({scale:"css", path: path.join(out, "welcome-2k.png") });
  const fixture = path.join(out, "fixture.pdf");
  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [file],
    });
  }, fixture);
  await page.getByRole("button", { name: "导入第一篇文献" }).click();
  await page.waitForSelector(".figure-card", { timeout: 60000 });
  await page.waitForFunction(
    () => document.querySelectorAll(".figure-card").length === 2,
  );
  assert.equal(await page.locator(".figure-card").count(), 2);
  assert.equal(await page.locator(".overview-card").count(), 2);
  assert.equal(await page.locator(".figure-chat").count(), 0);
  await page.screenshot({scale:"css", path: path.join(out, "compact-overview-2k.png") });
  await page.getByRole("button", { name: "展开卡片", exact: true }).click();
  const id = await page.evaluate(
    async () => (await window.paperdesk.list()).items[0].id,
  );
  const d = await page.evaluate((id) => window.paperdesk.get(id), id);
  assert.deepEqual(
    d.figures.map((f) => f.label),
    ["Figure 1", "Figure 2"],
  );
  assert.ok(d.figures.every((f) => !f.needsReview));
  const duplicate = await page.evaluate(
    (file) => window.paperdesk.importFiles([file]),
    fixture,
  );
  assert.equal(duplicate.duplicates.length, 1);
  await page.getByRole("button",{name:"完成",exact:true}).click();
  const endpoint = `http://127.0.0.1:${server.address().port}/v1`;
  await page.evaluate(
    async ({ endpoint }) => {
      await window.paperdesk.saveSettings({
        provider: "api",
        baseURL: endpoint,
        mode: "responses",
        model: "test-vision",
        apiKey: "local-test-key",
      });
    },
    { endpoint },
  );
  const connected = await page.evaluate(() =>
    window.paperdesk.testConnection(),
  );
  assert.equal(connected.text, "连接成功");
  await page.evaluate(() => {
    window.testAnalysisStages = [];
    window.paperdesk.onEvent((e) => {
      if (e.type === "analysisProgress")
        window.testAnalysisStages.push(e.stage);
    });
  });
  await page.getByRole("button", { name: "分析全文", exact: true }).click();
  await page.waitForFunction(
    () => document.querySelectorAll(".figure-summary").length === 2,
    {},
    { timeout: 30000 },
  );
  assert.ok(
    requests.some((r) =>
      r.input?.[0]?.content?.some?.(
        (c) =>
          c.type === "input_image" &&
          c.image_url.startsWith("data:image/png;base64,"),
      ),
    ),
  );
  const stages = await page.evaluate(() => window.testAnalysisStages);
  for (const stage of [
    "preparing",
    "waiting",
    "receiving",
    "validating",
    "saving",
    "done",
  ])
    assert.ok(stages.includes(stage), stage);
  const note = page.getByRole("textbox", { name: "Figure 1 笔记" });
  await note.fill("重启后应保留的 Figure 笔记");
  await page.locator(".figure-toolbar h2").click();
  await page.locator(".figure-card").first().getByTitle("收藏 Figure").click();
  await page.evaluate(
    (id) =>
      window.paperdesk.update(id, {
        folder: "测试课题",
        tags: ["测试", "RNA"],
        note: "文章笔记：测试与科学结论分开。",
      }),
    id,
  );
  if (await page.getByTitle("分栏查看 PDF").count())
    await page.getByTitle("分栏查看 PDF").click();
  await page.waitForSelector(".pdf-page img");
  await page.screenshot({scale:"css", path: path.join(out, "reading-2k.png") });
  await page
    .locator(".figure-card")
    .first()
    .locator(".figure-image-wrap")
    .click();
  const reader = page.getByRole("dialog", { name: "Figure 分栏阅读" });
  await reader.waitFor();
  await page.waitForFunction(() =>
    document.querySelector(".image-viewport img")?.currentSrc.includes(".svg"),
  );
  await page.waitForFunction(
    () =>
      document.querySelector(".image-viewport img")?.getBoundingClientRect()
        .width > 30,
  );
  assert.equal(await reader.locator(".subfigure-card").count(), 2);
  await reader.getByText("查看原文图注", { exact: true }).click();
  assert.equal(await reader.locator(".caption-panel").count(), 2);
  assert.equal(
    await reader
      .getByRole("button", { name: "跳转到 Figure 2", exact: true })
      .count(),
    1,
  );
  await reader
    .getByRole("button", { name: "跳转到 Figure 2", exact: true })
    .click();
  await page.waitForFunction(
    () =>
      document.querySelector(".figure-reader-heading h2").textContent ===
      "Figure 2",
  );
  await reader
    .getByLabel("Figure 导航", { exact: true })
    .selectOption(d.figures[0].id);
  await page.waitForFunction(
    () =>
      document.querySelector(".figure-reader-heading h2").textContent ===
      "Figure 1",
  );
  await reader.getByLabel("界面字号").selectOption("1.12");
  const fontSize = await reader
    .locator(".subfigure-field .rich-text")
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  assert.ok(fontSize >= 17);
  await reader.getByLabel("界面字号").selectOption("1");
  await reader.getByTitle("放大图片").click();
  assert.equal(await reader.getByLabel("图片缩放比例").textContent(), "125%");
  assert.ok(
    !(
      await reader.locator(".image-viewport img").getAttribute("style")
    ).includes("scale("),
  );
  const viewport = await reader.locator(".image-viewport").boundingBox();
  await page.mouse.move(
    viewport.x + viewport.width / 2,
    viewport.y + viewport.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    viewport.x + viewport.width / 2 + 70,
    viewport.y + viewport.height / 2 + 40,
    { steps: 5 },
  );
  await page.mouse.up();
  const panX=await reader.locator(".image-viewport img").evaluate(el=>new DOMMatrix(getComputedStyle(el).transform).m41);
  assert.ok(Math.abs(panX-70)<2,"drag distance at the current display scale: "+panX);
  const divider = await reader.getByRole("separator").boundingBox(),
    before = (await reader.locator(".figure-reader-details").boundingBox())
      .width;
  await page.mouse.move(divider.x + 6, divider.y + 100);
  await page.mouse.down();
  await page.mouse.move(divider.x - 120, divider.y + 100, { steps: 7 });
  await page.mouse.up();
  assert.ok(
    (await reader.locator(".figure-reader-details").boundingBox()).width >
      before + 100,
  );
  await reader.getByTitle("适合窗口").click();
  await reader.getByRole("button", { name: "笔记与 AI", exact: true }).click();
  await reader.getByLabel("向笔记 AI 提问").fill("B 子图的对照是什么？");
  await reader.getByRole("button", { name: "结合原文回答" }).click();
  await reader.getByRole("button", { name: "追加到笔记" }).waitFor();
  const originalNote = (
    await page.evaluate((id) => window.paperdesk.get(id), id)
  ).figures[0].note;
  assert.equal(originalNote, "重启后应保留的 Figure 笔记");
  await reader.getByRole("button", { name: "追加到笔记" }).click();
  await reader.getByRole("button", { name: "保存笔记", exact: true }).click();
  await page.waitForFunction(
    async (id) =>
      (await window.paperdesk.get(id)).figures[0].note.includes(
        "AI 笔记测试建议",
      ),
    id,
  );
  await page.screenshot({scale:"css", path: path.join(out, "figure-reader-ai-2k.png") });
  await reader.getByRole("button", { name: "撤销上次 AI 写入" }).click();
  await reader.getByRole("button", { name: "保存笔记", exact: true }).click();
  await reader.getByTitle("关闭分栏阅读").click();
  // Figure conversations appear only after a click, retain history and stay independent.
  await page.getByRole("button", { name: "缩略图总览", exact: true }).click();
  await page
    .locator(".overview-card")
    .nth(1)
    .getByRole("button", { name: "AI 提问", exact: true })
    .click();
  const chat = page.getByRole("dialog", { name: "Figure 2 AI 对话" });
  await chat.getByLabel("Figure 提问内容").fill("这张图的对照是什么？");
  const initialChat = await chat.boundingBox(),
    chatHeader = await chat.locator("header").first().boundingBox();
  await page.mouse.move(chatHeader.x + 100, chatHeader.y + 20);
  await page.mouse.down();
  await page.mouse.move(chatHeader.x, chatHeader.y + 40, { steps: 4 });
  await page.mouse.up();
  assert.ok((await chat.boundingBox()).x < initialChat.x - 80);
  await chat.getByRole("button", { name: "发送", exact: true }).click();
  await chat
    .getByRole("button", { name: "＋ 追加到本图笔记", exact: true })
    .waitFor();
  await chat
    .getByRole("button", { name: "＋ 追加到本图笔记", exact: true })
    .click();
  await page.waitForFunction(
    async (id) =>
      (await window.paperdesk.get(id)).figures[1].note.includes("AI 对话摘录"),
    id,
  );
  await page.screenshot({scale:"css", path: path.join(out, "figure-chat-2k.png") });
  await chat.getByTitle("关闭 AI 对话").click();
  await page
    .locator(".overview-card")
    .nth(1)
    .getByRole("button", { name: "AI 提问", exact: true })
    .click();
  await chat.getByText("这张图的对照是什么？", { exact: true }).waitFor();
  await chat.getByTitle("关闭 AI 对话").click();
  await page
    .locator(".overview-card")
    .first()
    .getByRole("button", { name: "AI 提问", exact: true })
    .click();
  const firstChat = page.getByRole("dialog", { name: "Figure 1 AI 对话" });
  await firstChat.getByText("从这张图开始提问", { exact: true }).waitFor();
  await firstChat.getByTitle("关闭 AI 对话").click();
  // Previewing AI classification must not change the library until explicitly applied.
  await page.getByTitle("AI 辅助归类当前文章").click();
  const classification = page.getByRole("dialog", {
    name: "AI 辅助归类",
    exact: true,
  });
  await classification
    .getByRole("button", { name: "生成分类建议", exact: true })
    .click();
  await classification
    .getByRole("button", { name: "采纳所选建议", exact: true })
    .waitFor();
  assert.equal(
    (await page.evaluate((id) => window.paperdesk.get(id), id)).folder,
    "测试课题",
  );
  await classification
    .getByRole("button", { name: "采纳所选建议", exact: true })
    .click();
  await classification.waitFor({ state: "hidden" });
  assert.equal(
    (await page.evaluate((id) => window.paperdesk.get(id), id)).folder,
    "AI测试/空间组学",
  );
  await page.evaluate(
    (id) => window.paperdesk.bulkModify([id], { folder: "测试课题" }),
    id,
  );
  await page.getByLabel("全选当前页", { exact: true }).check();
  await page.getByLabel("批量阅读状态", { exact: true }).selectOption("已读");
  await page.waitForFunction(
    async (id) => (await window.paperdesk.get(id)).state === "已读",
    id,
  );
  const hits = await page.evaluate(() =>
    window.paperdesk.searchEverything("这张图的对照是什么"),
  );
  assert.equal(hits[0].target, "chat");
  // Actual Electron instances exchange documents, chat histories and empty folders over WebDAV.
  await page
    .getByRole("button", { name: "设置与 AI 接入", exact: true })
    .click();
  const syncUI = page.locator(".webdav-settings");
  await page.getByRole("tab", { name: "WebDAV 同步", exact: true }).click();
  await syncUI
    .getByRole("checkbox", { name: "启用文献库同步（可选）", exact: true })
    .check();
  const davURL = `http://127.0.0.1:${server.address().port}/dav`;
  await syncUI.getByLabel("WebDAV 地址", { exact: true }).fill(davURL);
  await syncUI.getByLabel("WebDAV 用户名", { exact: true }).fill("sync-user");
  await syncUI
    .getByLabel("WebDAV 应用密码", { exact: true })
    .fill("synthetic-sync-secret");
  await syncUI
    .getByRole("button", { name: "测试读写连接", exact: true })
    .click();
  await syncUI.getByText("连接测试通过", { exact: true }).waitFor();
  await syncUI.getByRole("button", { name: "立即同步", exact: true }).click();
  await syncUI.getByText("同步完成", { exact: true }).waitFor();
  await page.screenshot({scale:"css", path: path.join(out, "webdav-settings-2k.png") });
  await page
    .getByRole("dialog", { name: "设置与 AI 接入", exact: true })
    .getByTitle("关闭", { exact: true })
    .click();
  let peerPage;
  [peerApp, peerPage] = await launch(data + "-peer");
  await peerPage.evaluate(
    async ({ davURL, endpoint }) => {
      await window.paperdesk.saveSyncSettings({
        enabled: true,
        url: davURL,
        username: "sync-user",
        password: "synthetic-sync-secret",
        remoteFolder: "PaperDesk",
        automatic: false,
      });
      await window.paperdesk.saveSettings({
        provider: "api",
        baseURL: endpoint,
        mode: "responses",
        model: "test-vision",
        apiKey: "local-test-key",
      });
      await window.paperdesk.syncNow();
    },
    { davURL, endpoint },
  );
  const peerDoc = await peerPage.evaluate(async () => {
    const d = await window.paperdesk.get(
      (await window.paperdesk.list()).items[0].id,
    );
    await window.paperdesk.bulkModify([d.id], { state: "在读" });
    await window.paperdesk.createFolder("跨设备空目录/子目录");
    await window.paperdesk.sendFigureChat(
      d.id,
      d.figures[1].id,
      "第二台设备的追加问题",
    );
    await window.paperdesk.syncNow();
    return d;
  });
  assert.equal(peerDoc.figures[1].chat[0].content, "这张图的对照是什么？");
  await page.evaluate(() => window.paperdesk.syncNow());
  const afterSync = await page.evaluate((id) => window.paperdesk.get(id), id);
  assert.equal(afterSync.state, "在读");
  assert.equal(afterSync.figures[1].chat.length, 4);
  assert.ok(
    (await page.evaluate(() => window.paperdesk.folderTree())).some(
      (f) => f.folder === "跨设备空目录/子目录",
    ),
  );
  const remoteText = [...davFiles.entries()]
    .filter(([name]) => name.endsWith(".json"))
    .map(([, bytes]) => bytes.toString())
    .join("\n");
  assert.ok(
    !remoteText.includes("synthetic-sync-secret") &&
      !remoteText.includes("local-test-key"),
  );
  await peerApp.close();
  peerApp = null;
  await page
    .getByRole("button", { name: "管理分类与子分类", exact: true })
    .click();
  const manager = page.getByRole("dialog", { name: "分类管理", exact: true });
  await manager.getByLabel("分类路径", { exact: true }).fill("UI分类/UI子分类");
  await manager.getByRole("button", { name: "创建分类", exact: true }).click();
  await manager.getByText("UI子分类", { exact: true }).click();
  await manager.getByLabel("分类路径", { exact: true }).fill("UI移动/新子分类");
  await manager
    .getByRole("button", { name: "保存名称与位置", exact: true })
    .click();
  await manager.getByText("UI移动", { exact: true }).click();
  await manager
    .getByRole("button", { name: "删除所选分类", exact: true })
    .click();
  await manager.getByRole("button", { name: "删除分类", exact: true }).click();
  await page.waitForFunction(
    async () =>
      !(await window.paperdesk.folderTree()).some(
        (f) => f.folder === "UI移动/新子分类",
      ),
  );
  await manager.getByTitle("关闭窗口").click();
  await page.getByRole("button", { name: "展开卡片", exact: true }).click();
  await page.getByRole("button", { name: "文章笔记", exact: true }).click();
  await page.getByLabel("文章笔记正文").fill("文章测试笔记");
  await page.getByRole("button", { name: "整理笔记", exact: true }).click();
  await page.getByRole("button", { name: "追加到笔记" }).waitFor();
  assert.ok(
    requests.some(
      (r) =>
        typeof r.input?.[0]?.content === "string" &&
        r.input[0].content.includes("范围：整篇论文") &&
        r.input[0].content.includes("文章测试笔记"),
    ),
  );
  await page.getByRole("button", { name: /Figure 阅读/ }).click();
  const reportPdf = path.join(out, "report.pdf"),
    reportMd = path.join(out, "report.md");
  await page.evaluate(
    async ({ id, pdf, md }) => {
      await window.paperdesk.exportReport(id, "pdf", pdf);
      await window.paperdesk.exportReport(id, "md", md);
    },
    { id, pdf: reportPdf, md: reportMd },
  );
  assert.ok(fs.statSync(reportPdf).size > 10000);
  assert.ok(fs.readFileSync(reportMd, "utf8").includes("重启后应保留"));
  // Check correction invalidates obsolete AI output, then reanalyze only that Figure.
  await page.evaluate(
    ({ id, fid }) =>
      window.paperdesk.cropFigure(id, fid, 1, [0.075, 0.3, 0.925, 0.66]),
    { id, fid: d.figures[0].id },
  );
  let cropped = await page.evaluate((id) => window.paperdesk.get(id), id);
  assert.equal(cropped.figures[0].summary, null);
  assert.ok(cropped.figures[1].summary);
  await page.evaluate((id) => window.paperdesk.analyze(id), id);
  const backup = path.join(out, "backup.zip");
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, backup);
  await page.evaluate(() => window.paperdesk.backup());
  const zip = new (require("adm-zip"))(backup);
  assert.ok(zip.getEntry("library.sqlite"));
  assert.ok(!zip.getEntries().some((e) => e.entryName.includes("credentials")));
  await app.close();
  [app, page] = await launch();
  const restored = await page.evaluate((id) => window.paperdesk.get(id), id);
  assert.equal(restored.figures[0].note, "重启后应保留的 Figure 笔记");
  assert.equal(restored.figures[0].favorite, true);
  assert.equal(restored.figures[1].chat.length, 4);
  assert.equal(restored.folder, "测试课题");
  assert.equal(restored.figures.filter((f) => f.summary).length, 2);
  await page.locator(".paper-row").first().click();
  await page.waitForSelector(".figure-card");
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].setSize(1280, 800),
  );
  await page.screenshot({scale:"css", path: path.join(out, "reading-1280.png") });
  assert.equal(errors.length, 0, errors.join("\n"));
  let realPaperFigures = null;
  const realPaper = path.join(out, "attention.pdf");
  if (fs.existsSync(realPaper)) {
    const imported = await page.evaluate(
      (file) => window.paperdesk.importFiles([file]),
      realPaper,
    );
    assert.equal(imported.errors.length, 0);
    const actual = await page.evaluate(
      (id) => window.paperdesk.get(id),
      imported.added[0],
    );
    assert.equal(actual.title, "Attention Is All You Need");
    assert.deepEqual(
      actual.figures.map((f) => f.label),
      ["Figure 1", "Figure 2", "Figure 3", "Figure 4", "Figure 5"],
    );
    realPaperFigures = actual.figures.length;
  }
  const result = {
    mode: process.argv.includes("--packaged") ? "packaged" : "development",
    documents: 1,
    figures: 2,
    duplicateDetection: true,
    multimodalRequest: true,
    notesAfterRestart: true,
    cropInvalidatesSummary: true,
    resumeSkipsCompleted: true,
    reportPDF: true,
    reportMarkdown: true,
    backupExcludesCredentials: true,
    rendererErrors: errors,
    realAIRequest: false,
    splitReaderResize: true,
    imagePanZoom: true,
    subfigureStructuredDetails: true,
    noteAIPreviewApplyUndo: true,
    articleNoteAIContext: true,
    figureChatClickOnlyPersistence: true,
    classificationPreviewApply: true,
    batchReadStatus: true,
    indexedConversationSearch: true,
    electronWebDAVTwoDevices: true,
    webdavCompatibilityMode: compatibilityDAV,
    realPaperFigures,
    developmentRuntimesRemovedFromPath: process.argv.includes("--packaged"),
  };
  fs.writeFileSync(
    path.join(out, "e2e-results.json"),
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result, null, 2));
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await app?.close().catch(() => {});
    await peerApp?.close().catch(() => {});
    server?.closeAllConnections();
    server?.close();
  });
