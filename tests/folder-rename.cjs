const { _electron } = require("playwright"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const project = path.resolve("."),
  out = path.join(project, "tests/output"),
  data = path.join(out, "rename-" + Date.now());
(async () => {
  const packaged = process.argv.includes("--packaged"),
    options = {
      env: { ...process.env, PAPERDESK_DATA_DIR: data },
      timeout: 45000,
    };
  if (packaged)
    options.executablePath = path.join(
      project,
      `release/v${require("../package.json").version}/win-unpacked/PaperDesk.exe`,
    );
  else options.args = [project];
  const app = await _electron.launch(options);
  try {
    const page = await app.firstWindow(),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.waitForSelector(".welcome");
    const id = await page.evaluate(
      async (file) => {
        const r = await window.paperdesk.importFiles([file]);
        await window.paperdesk.createFolder("旧课题/子分类");
        await window.paperdesk.createFolder("已有分类");
        const id = r.added[0];
        await window.paperdesk.bulkModify([id], {
          folder: "旧课题/子分类",
          state: "已读",
        });
        const d = await window.paperdesk.get(id);
        await window.paperdesk.updateFigure(id, d.figures[0].id, {
          note: "重命名不能丢失的笔记",
        });
        return id;
      },
      path.join(out, "fixture.pdf"),
    );
    await page.locator(".paper-row").first().click();
    await page
      .getByRole("button", { name: "旧课题/子分类", exact: true })
      .click();
    await page
      .getByRole("button", { name: "旧课题", exact: true })
      .click({ button: "right" });
    const menu = page.getByRole("menu", { name: "分类操作" });
    await menu.getByRole("menuitem", { name: /重命名/ }).click();
    const rename = page.getByRole("dialog", {
      name: "重命名分类",
      exact: true,
    });
    await rename.getByLabel("新分类名称", { exact: true }).fill("新课题");
    await page.screenshot({
      path: path.join(out, "folder-rename.png"),
      scale: "css",
    });
    await rename.getByRole("button", { name: "保存名称", exact: true }).click();
    await rename.waitFor({ state: "hidden" });
    await page
      .getByRole("button", { name: "新课题/子分类", exact: true })
      .waitFor();
    await page.waitForFunction(
      () =>
        document
          .querySelector('.folder-select[aria-current="page"]')
          ?.getAttribute("aria-label") === "新课题/子分类",
    );
    await page.waitForFunction(()=>document.querySelectorAll('.paper-row').length===1);
    const d = await page.evaluate((id) => window.paperdesk.get(id), id);
    assert.equal(d.folder, "新课题/子分类");
    assert.equal(d.figures[0].note, "重命名不能丢失的笔记");
    assert.equal(d.state, "已读");
    // Keyboard shortcut and cancellation leave the directory intact.
    const child = page.getByRole("button", {
      name: "新课题/子分类",
      exact: true,
    });
    await child.focus();
    await child.press("F2");
    await rename.waitFor();
    assert.equal(await rename.getByLabel("新分类名称").inputValue(), "子分类");
    await rename.getByRole("button", { name: "取消", exact: true }).click();
    // The visible actions button opens the same menu; duplicate names show an error.
    await page
      .getByRole("button", { name: "分类操作：新课题", exact: true })
      .click();
    await menu.getByRole("menuitem", { name: /重命名/ }).click();
    await rename.getByLabel("新分类名称").fill("已有分类");
    await rename.getByRole("button", { name: "保存名称", exact: true }).click();
    await rename
      .getByRole("alert")
      .getByText(/目标分类已存在/)
      .waitFor();
    assert.equal(
      (await page.evaluate((id) => window.paperdesk.get(id), id)).folder,
      "新课题/子分类",
    );
    await rename.getByRole("button", { name: "取消", exact: true }).click();
    await page
      .getByRole("button", { name: "管理分类与子分类", exact: true })
      .click();
    const manager = page.getByRole("dialog", { name: "分类管理", exact: true });
    await manager.getByText("新课题", { exact: true }).click();
    await manager.getByRole("button", { name: "重命名", exact: true }).click();
    await rename.waitFor();
    assert.equal(await rename.getByLabel("新分类名称").inputValue(), "新课题");
    await rename.getByRole("button", { name: "取消", exact: true }).click();
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify(
        {
          packaged,
          rightClickRename: true,
          keyboardF2: true,
          moreActions: true,
          managerRename: true,
          nestedSelectionPreserved: true,
          notesPreserved: true,
          duplicateRejected: true,
          rendererErrors: errors,
        },
        null,
        2,
      ),
    );
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
