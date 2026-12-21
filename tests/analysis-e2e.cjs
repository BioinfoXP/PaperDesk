const { _electron } = require("playwright"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  http = require("node:http");
const project = path.resolve("."),
  out = path.join(project, "tests/output"),
  data = path.join(out, "segmented-analysis-" + Date.now());
let app,
  server,
  mode = "first",
  requests = [];
const panel = (l) => ({
    子图: l,
    研究问题: "软件测试：" + l + " 的独立问题",
    实验与对照: "合成资料的对照条件",
    观察结果: "已保存的子图证据 " + l,
    说明什么: "用于验证分段恢复，不代表科学结论",
    原文依据: "PDF 第 1 页测试图",
    不确定性: "合成测试资料",
  }),
  overview = {
    研究问题: "合成测试问题",
    实验方法: "软件流程验证",
    作者结论: "子图证据可以分段保留",
    延伸解读: "无实际科研推断",
    局限与注意点: "这是测试数据",
    原文依据: "PDF 第 1 页",
  };
async function launch() {
  const options = {
    env: { ...process.env, PAPERDESK_DATA_DIR: data },
    timeout: 45000,
  };
  if (process.argv.includes("--packaged"))
    options.executablePath = path.join(
      project,
      `release/v${require("../package.json").version}/win-unpacked/PaperDesk.exe`,
    );
  else options.args = [project];
  app = await _electron.launch(options);
  const page = await app.firstWindow();
  await page.waitForSelector(".welcome");
  return page;
}
(async () => {
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw),
        content = body.input[0].content,
        prompt =
          typeof content === "string"
            ? content
            : content.find((c) => c.type === "input_text").text;
      requests.push({ mode, prompt });
      if (mode === "first" && prompt.includes("本段只解释子图 B，")) {
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { code: "server_error" } }));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const send = (e) => res.write("data: " + JSON.stringify(e) + "\n\n"),
        text = (t) => send({ type: "response.output_text.delta", delta: t });
      if (prompt.includes("【任务：子图目录】")) {
        text(
          JSON.stringify({
            子图标签: ["A", "B"],
            研究问题: "测试问题",
            实验方法: "合成验证",
          }),
        );
        send({ type: "response.completed" });
        res.end();
        return;
      }
      if (prompt.includes("【任务：整图结论】")) {
        text(JSON.stringify(overview));
        send({ type: "response.completed" });
        res.end();
        return;
      }
      if (
        ["first", "cancel"].includes(mode) &&
        prompt.includes("本段只解释子图 A、B")
      ) {
        text(
          '{"子图解析":[' +
            JSON.stringify(panel("A")) +
            "," +
            JSON.stringify(panel("B")).slice(0, -25),
        );
        if (mode === "first") {
          send({
            type: "response.incomplete",
            response: { incomplete_details: { reason: "max_output_tokens" } },
          });
          res.end();
        }
        return;
      }
      const wanted = prompt.match(/本段只解释子图 ([^，]+)/)[1].split("、");
      text(JSON.stringify({ 子图解析: wanted.map(panel) }));
      send({ type: "response.completed" });
      res.end();
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  let page = await launch();
  const id = await page.evaluate(
    async ({ file, url }) => {
      const r = await window.paperdesk.importFiles([file]);
      await window.paperdesk.saveSettings({
        provider: "api",
        mode: "responses",
        baseURL: url,
        model: "test-vision",
        apiKey: "synthetic-local-key",
      });
      return r.added[0];
    },
    {
      file: path.join(out, "fixture.pdf"),
      url: `http://127.0.0.1:${server.address().port}/v1`,
    },
  );
  let doc = await page.evaluate((id) => window.paperdesk.get(id), id),
    fid = doc.figures[0].id;
  const first = await page.evaluate(
    async ({ id, fid }) => {
      try {
        return await window.paperdesk.analyze(id, fid);
      } catch (e) {
        return { error: e.message };
      }
    },
    { id, fid },
  );
  assert.ok(first.error.includes("503"));
  doc = await page.evaluate((id) => window.paperdesk.get(id), id);
  assert.equal(doc.figures[0].summary, null);
  assert.deepEqual(
    doc.figures[0].analysisDraft.panels.map((p) => p.子图),
    ["A"],
  );
  await page.locator(".paper-row").first().click();
  await page.locator(".overview-card .figure-image-wrap").first().click();
  const reader = page.getByRole("dialog", { name: "Figure 分栏阅读" });
  await reader.getByText("本次解析尚未全部完成", { exact: true }).waitFor();
  assert.equal(await reader.locator(".subfigure-card").count(), 1);
  await page.screenshot({
    path: path.join(out, "analysis-partial-saved.png"),
    scale: "css",
  });
  await app.close();
  mode = "resume";
  requests = [];
  page = await launch();
  await page.locator(".paper-row").first().click();
  await page.locator(".overview-card .figure-image-wrap").first().click();
  await page
    .getByRole("dialog", { name: "Figure 分栏阅读" })
    .getByRole("button", { name: "继续未完成解析", exact: true })
    .waitFor();
  await page.evaluate(({ id, fid }) => window.paperdesk.analyze(id, fid), {
    id,
    fid,
  });
  doc = await page.evaluate((id) => window.paperdesk.get(id), id);
  assert.deepEqual(
    doc.figures[0].summary.子图解析.map((p) => p.子图),
    ["A", "B"],
  );
  assert.equal(doc.figures[0].analysisDraft, null);
  assert.equal(requests.length, 2);
  assert.ok(requests[0].prompt.includes("本段只解释子图 B，"));
  assert.ok(!requests.some((r) => r.prompt.includes("【任务：子图目录】")));
  // Cancel a live stream after A, then restart the executable and resume only B.
  mode = "cancel";
  const second = doc.figures[1].id;
  await page.evaluate(
    ({ id, fid }) => {
      window.pendingAnalysis = window.paperdesk
        .analyze(id, fid)
        .catch((e) => ({ error: e.message }));
    },
    { id, fid: second },
  );
  await page.waitForFunction(
    async ({ id, fid }) =>
      (await window.paperdesk.get(id)).figures.find((f) => f.id === fid)
        .analysisDraft?.panels?.length === 1,
    { id, fid: second },
  );
  await page.evaluate((id) => window.paperdesk.cancelAnalysis(id), id);
  await page.evaluate(() => window.pendingAnalysis);
  doc = await page.evaluate((id) => window.paperdesk.get(id), id);
  assert.equal(doc.figures[1].analysisDraft.panels.length, 1);
  await app.close();
  mode = "finish";
  requests = [];
  page = await launch();
  await page.evaluate((id) => window.paperdesk.analyze(id), id);
  doc = await page.evaluate((id) => window.paperdesk.get(id), id);
  assert.ok(
    doc.figures.every(
      (f) => f.summary && f.status === "done" && !f.analysisDraft,
    ),
  );
  assert.equal(requests.length, 2);
  assert.ok(requests[0].prompt.includes("本段只解释子图 B，"));
  console.log(
    JSON.stringify(
      {
        packaged: process.argv.includes("--packaged"),
        truncationRecovery: true,
        boundedRetry: true,
        completePanelsPersisted: true,
        restartResumesMissingOnly: true,
        userCancelDoesNotRetry: true,
        oldCompletedFigureSkipped: true,
        realAIRequests: false,
      },
      null,
      2,
    ),
  );
})()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await app?.close().catch(() => {});
    server?.closeAllConnections();
    server?.close();
  });
