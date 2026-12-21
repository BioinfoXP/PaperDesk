const { _electron: electron } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

(async () => {
  const exe = path.resolve(__dirname, "..", "release", "v0.8.0", "win-unpacked", "PaperDesk.exe");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "paperdesk-v080-smoke-"));
  const fixture = path.resolve(__dirname, "output", "fixture.pdf");
  const env = {
    ...process.env,
    PAPERDESK_DATA_DIR: dataDir,
    PATH: path.join(process.env.SystemRoot, "SystemRoot") + ";" + path.join(process.env.SystemRoot, "System32"),
  };
  let app;
  try {
    app = await electron.launch({ executablePath: exe, env, timeout: 45000 });
    const page = await app.firstWindow();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.waitForSelector(".sidebar", { timeout: 20000 });

    const boot = await page.evaluate(() => window.paperdesk.bootstrap());
    assert.equal(boot.version, "0.8.0");

    // 1. Toggle Dark Mode
    await page.selectOption('select[aria-label="界面主题"]', "dark");
    const theme = await page.evaluate(() => document.documentElement.dataset.theme);
    assert.equal(theme, "dark");
    await page.selectOption('select[aria-label="界面主题"]', "light");

    // 2. Open Settings -> DeepSeek card + Local Data compact button
    await page.click(".connection-status");
    await page.waitForSelector(".provider-picker");
    await page.getByRole("button", { name: /DeepSeek/ }).click();
    await page.waitForSelector(".ds-preset-row");
    const dsModel = await page.locator('input[list="model-options"]').inputValue();
    assert.equal(dsModel, "deepseek-flash");
    await page.getByRole("tab", { name: "本地数据" }).click();
    await page.getByRole("button", { name: "整理并压缩数据库" }).waitFor();
    await page.click('.modal header button[title="关闭"]');

    // 3. Import PDF via packaged pdf-worker.exe (no Python on PATH!)
    const report = await page.evaluate((p) => window.paperdesk.importFiles([p]), fixture);
    assert.equal(report.added.length, 1);
    assert.equal(report.errors.length, 0);

    // 4. Compact database via IPC
    const compactRes = await page.evaluate(() => window.paperdesk.compactDatabase());
    assert.ok(compactRes.afterBytes > 0);

    // 5. Open Writing Workbench -> create general project -> check author-year & formatting toolbar
    const proj = await page.evaluate(() => window.paperdesk.writingCreate({ title: "Smoke Manuscript", type: "general" }));
    assert.equal(proj.entities.find((e) => e.id === "project").value.searchSource, "crossref");
    await page.getByRole("button", { name: /文章写作/ }).click();
    await page.waitForSelector(".writing-app");
    await page.getByRole("button", { name: /打开稿件 Smoke Manuscript/ }).click();
    await page.waitForSelector('select[aria-label="稿件引文样式"]');
    await page.selectOption('select[aria-label="稿件引文样式"]', "author-year");
    await page.getByRole("button", { name: /^引言/ }).click();
    await page.waitForSelector(".w-format-bar");
    await page.waitForSelector(".w-manuscript-editor");

    assert.deepEqual(errors, []);
    console.log("PACKAGED SMOKE TEST PASSED:", { version: boot.version, imported: report.added.length, dbBytes: compactRes.afterBytes });
  } finally {
    if (app) await app.close().catch(() => {});
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
})();
