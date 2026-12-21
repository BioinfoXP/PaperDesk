const { _electron } = require("playwright"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { fileHash } = require("../electron/core.cjs");
const root = path.resolve("."), out = path.join(root, "tests/output"), data = path.join(out, "original-reader-" + Date.now());
(async () => {
  const options = { env: { ...process.env, PAPERDESK_DATA_DIR: data }, timeout: 45e3 };
  if (process.argv.includes("--packaged")) {
    options.executablePath = path.join(root, "release", "v" + require("../package.json").version, "win-unpacked/PaperDesk.exe");
    options.env.PATH = path.join(process.env.SystemRoot, "System32") + ";" + process.env.SystemRoot;
    delete options.env.PYTHONHOME;
    delete options.env.PYTHONPATH;
  } else options.args = [root];
  const app = await _electron.launch(options);
  try {
    const page = await app.firstWindow();
    await page.waitForSelector(".welcome");
    const fixture = path.join(out, "fixture.pdf"), before = await fileHash(fixture), report = await page.evaluate((p) => window.paperdesk.importFiles([p]), fixture);
    assert.deepEqual(report.errors, []);
    await page.waitForSelector(".overview-card");
    const id = report.added[0];
    await page.getByTitle("打开 PDF 原文", { exact: true }).click();
    const reader = app.windows().find((p) => p !== page) || await app.waitForEvent("window", { predicate: (p) => p !== page, timeout: 15e3 });
    assert.ok(reader);
    await reader.waitForLoadState();
    await reader.waitForTimeout(1200);
    const info = await app.evaluate(({ BrowserWindow, webContents }) => ({ windows: BrowserWindow.getAllWindows().map((w) => ({ title: w.getTitle(), url: w.webContents.getURL(), node: w.webContents.getLastWebPreferences().nodeIntegration, sandbox: w.webContents.getLastWebPreferences().sandbox })), contents: webContents.getAllWebContents().map((w) => ({ type: w.getType(), url: w.getURL(), frames: w.mainFrame.framesInSubtree.map((f) => f.url) })) }));
    await reader.screenshot({ path: path.join(out, "original-debug.png") });
    assert.ok(info.contents.some((c) => c.frames.some((u) => u.startsWith("chrome-extension://") && u.includes("index.html"))), "built-in Chromium PDF viewer loaded");
    assert.ok(info.windows.some((w) => w.title.startsWith("PDF 原文 ·") && w.node === false && w.sandbox === true));
    await reader.screenshot({ path: path.join(out, "original-reader" + (process.argv.includes("--packaged") ? "-packaged" : "") + ".png") });
    await reader.bringToFront();
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows().find((w2) => w2.getTitle().startsWith("PDF 原文 ·"));
      w.focus();
      w.webContents.sendInputEvent({ type: "keyDown", keyCode: "F", modifiers: ["control"] });
      w.webContents.sendInputEvent({ type: "keyUp", keyCode: "F", modifiers: ["control"] });
    });
    const finder = app.windows().find((p) => p !== page && p !== reader) || await app.waitForEvent("window", { timeout: 1e4 });
    await finder.getByRole("textbox", { name: "查找原文文字" }).fill("TEST FIXTURE");
    await finder.getByRole("status").filter({ hasText: "处匹配" }).waitFor({ timeout: 15e3 });
    await finder.screenshot({ path: path.join(out, "original-find.png") });
    await finder.getByTitle("关闭 · Esc").click();
    assert.equal((await page.evaluate((id2) => window.paperdesk.openOriginal(id2), id)).reused, true);
    assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 2);
    await assert.rejects(() => page.evaluate((id2) => window.paperdesk.openOriginal(id2, 9999), id), /页码/);
    const saved = await page.evaluate(({ id: id2, target }) => window.paperdesk.saveOriginal(id2, target), { id, target: path.join(data, "export.pdf") });
    assert.equal(await fileHash(saved), before);
    const second = await page.evaluate(({ id: id2, target }) => window.paperdesk.saveOriginal(id2, target), { id, target: saved });
    assert.notEqual(saved, second);
    assert.equal(await fileHash(second), before);
    const duplicate = await page.evaluate((p) => window.paperdesk.importFiles([p]), fixture);
    assert.equal(duplicate.duplicates.length, 1);
    await page.getByRole("heading", { name: "导入结果", exact: true }).waitFor();
    await page.getByRole("button", { name: "打开已有文献", exact: true }).click();
    await page.waitForSelector(".import-report", { state: "detached" });
    const doc = await page.evaluate((id2) => window.paperdesk.get(id2), id);
    assert.equal(await fileHash(path.join(data, "library", id, "original.pdf")), before);
    assert.equal(doc.state, "未读");
    fs.writeFileSync(path.join(data, "library", id, "original.pdf"), "damaged outside app");
    const repaired = await page.evaluate((p) => window.paperdesk.importFiles([p]), fixture);
    assert.deepEqual(repaired.errors, []);
    assert.equal(repaired.duplicates[0].repair.original, true);
    assert.equal(repaired.duplicates[0].repair.backup, true);
    assert.equal(await fileHash(path.join(data, "library", id, "original.pdf")), before);
    const backupPath = path.join(data,"backup.zip");
    await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},backupPath);
    await page.evaluate(()=>window.paperdesk.backup());
    const zip = new (require('adm-zip'))(backupPath);
    assert.ok(zip.getEntries().some(e=>e.entryName.startsWith('recovery/')));
    assert.ok(!zip.getEntries().some(e=>e.entryName.includes('credentials')));
    console.log(JSON.stringify({ packaged: !!options.executablePath, nativeViewerLoaded: true, searchMatches:true, reusesReader: true, exportsWithoutOverwrite: true, sourceUnchanged: true, duplicateReport: true, recoveryIncludedInBackup:true }));
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
