const { _electron } = require("playwright"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto"),
  { execFileSync } = require("node:child_process");
const { Store } = require("../electron/core.cjs"),
  { LibraryTools } = require("../electron/library-tools.cjs");
const project = path.resolve("."),
  out = path.join(project, "tests/output"),
  data = path.join(out, "layout-" + Date.now());
const s = new Store(data),
  t = new LibraryTools({ root: data, store: s, ai: {} }),
  first = crypto.randomUUID(),
  firstDir = path.join(data, "library", first);
fs.mkdirSync(firstDir, { recursive: true });
fs.copyFileSync(
  path.join(out, "fixture.pdf"),
  path.join(firstDir, "original.pdf"),
);
const result = JSON.parse(
  execFileSync("python", ["worker/pdf_worker.py"], {
    input: JSON.stringify({
      op: "extract",
      path: path.join(firstDir, "original.pdf"),
      out: firstDir,
    }),
    encoding: "utf8",
  }),
);
assert.ok(result.ok);
const { pages, ...metadata } = result.result;
for (let i = 1; i <= 40; i++)
  t.addFolder(
    `项目${String(i).padStart(2, "0")}/多组学与肿瘤微环境的超长分类名称${i}/空间转录组`,
  );
for (let i = 0; i < 24; i++) {
  const id = i === 0 ? first : crypto.randomUUID(),
    dir = path.join(data, "library", id);
  if (i) fs.cpSync(firstDir, dir, { recursive: true });
  s.put(
    {
      ...metadata,
      id,
      hash: crypto
        .createHash("sha256")
        .update("layout-" + i)
        .digest("hex"),
      title:
        "Integrated Multi-Omics Reveals Cellular States and Microenvironmental Remodeling in Coexisting DCIS and IDC — 超长文献标题布局测试 " +
        i,
      authors: "Author One, Author Two, Author Three, Author Four, Author Five",
      folder: "项目01/多组学与肿瘤微环境的超长分类名称1/空间转录组",
      tags: Array.from({ length: 35 }, (_, n) => "研究标签" + n),
      state: i % 2 ? "未读" : "已读",
      added: new Date(Date.now() - i * 1000).toISOString(),
      note: "合成布局测试笔记",
      deleted: false,
      figures: metadata.figures.map((f) => ({
        ...f,
        status: "done",
        summary: {
          研究问题: "合成测试：明确每个子图的研究问题。",
          子图解析: ["A", "B"].map((子图) => ({
            子图,
            研究问题: "子图的独立问题",
            实验与对照: "合成测试材料",
            观察结果: "这里是用于验证排版的示例文字。".repeat(5),
            说明什么: "仅用于软件验证",
            原文依据: "PDF 第 1 页",
            不确定性: "不代表实际研究结论",
          })),
        },
      })),
    },
    pages.map((p) => p.text).join("\n"),
  );
}
s.close();
const afterPaint = (page) =>
  page.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
async function visible(page, selector) {
  const result = await page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const r = el.getBoundingClientRect(),
        hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return {
        inside:
          r.top >= 0 &&
          r.left >= 0 &&
          r.bottom <= innerHeight + 1 &&
          r.right <= innerWidth + 1,
        hit: !!hit && el.contains(hit),
        rect: { x: r.x, y: r.y, w: r.width, h: r.height },
      };
    });
  assert.ok(
    result.inside && result.hit,
    selector + ": " + JSON.stringify(result),
  );
}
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
  const checks = [];
  try {
    const page = await app.firstWindow(),
      errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.waitForSelector(".paper-row");
    await page.locator(".paper-row").first().click();
    await page.waitForSelector(".overview-card");
    for (const [w, h, scale] of [
      [1280, 720, "1"],
      [1280, 720, "1.25"],
      [1600, 900, "1.12"],
      [2560, 1440, "1"],
      [1080, 720, "1.25"],
    ]) {
      await app.evaluate(
        ({ BrowserWindow }, [w, h]) =>
          BrowserWindow.getAllWindows()[0].setSize(w, h),
        [w, h],
      );
      await page.getByLabel("界面字号", { exact: true }).selectOption(scale);
      await afterPaint(page);
      await visible(
        page,
        '.sidebar-bottom button[aria-label="设置与 AI 接入"]',
      );
      await visible(page, '.sidebar-bottom button[aria-label="回收站"]');
      const geometry = await page.evaluate(() => {
        const q = (s) => document.querySelector(s);
        return {
          viewport: [innerWidth, innerHeight],
          sidebarScroll:
            q(".sidebar-scroll").scrollHeight >
            q(".sidebar-scroll").clientHeight,
          navHeight: q(".sidebar-scroll").clientHeight,
          rootOverflow:
            q(".workbench").scrollWidth > q(".workbench").clientWidth + 1,
          mainOverflow:
            q(".main-pane").scrollWidth > q(".main-pane").clientWidth + 1,
          libraryOverflow:
            q(".library-pane").scrollWidth > q(".library-pane").clientWidth + 1,
        };
      });
      assert.ok(geometry.sidebarScroll);
      assert.ok(geometry.navHeight > 150);
      assert.ok(
        !geometry.rootOverflow &&
          !geometry.mainOverflow &&
          !geometry.libraryOverflow,
        JSON.stringify(geometry),
      );
      await page.getByLabel("全选当前页", { exact: true }).check();
      await visible(page, 'select[aria-label="批量阅读状态"]');
      await page.getByLabel("全选当前页", { exact: true }).uncheck();
      await page
        .getByRole("button", { name: "设置与 AI 接入", exact: true })
        .click();
      const settings = page.getByRole("dialog", {
        name: "设置与 AI 接入",
        exact: true,
      });
      for (const tab of ["AI 服务", "WebDAV 同步", "本地数据"]) {
        await settings.getByRole("tab", { name: tab, exact: true }).click();
        await settings
          .locator(".settings-content")
          .evaluate((el) => (el.scrollTop = el.scrollHeight));
        await visible(page, ".modal>header>button");
        await visible(page, ".settings-tabs");
      }
      await settings.getByTitle("关闭", { exact: true }).click();
      await page.screenshot({
        path: path.join(out, `ui-${w}x${h}-${scale}.png`),
        scale: "css",
      });
      checks.push({ w, h, scale, ...geometry });
    }
    await page.getByRole("button", { name: "收起导航", exact: true }).click();
    await page.waitForFunction(
      () =>
        document.querySelector(".sidebar").getBoundingClientRect().width < 80,
    );
    await visible(page, '.sidebar-bottom button[aria-label="设置与 AI 接入"]');
    await page
      .getByRole("button", { name: "收起文献列表", exact: true })
      .click();
    assert.equal(await page.locator(".library-pane").count(), 0);
    await page.screenshot({
      path: path.join(out, "ui-focus-mode.png"),
      scale: "css",
    });
    await page
      .getByRole("button", { name: "展开文献列表", exact: true })
      .click();
    await page.getByRole("button", { name: "展开导航", exact: true }).click();
    await page.locator(".folder-search input").fill("项目40");
    await page.locator(".folder-select").last().click();
    await visible(page, ".folder-select[aria-current=page]");
    await visible(page, '.sidebar-bottom button[aria-label="设置与 AI 接入"]');
    await page.locator(".folder-search input").clear();
    await page.locator(".overview-card .figure-image-wrap").first().click();
    const reader = page.getByRole("dialog", { name: "Figure 分栏阅读" });
    await reader.waitFor();
    await afterPaint(page);
    await visible(page, ".reader-close");
    await visible(page, ".image-reader-toolbar");
    await reader.getByRole("button", { name: "AI 提问", exact: true }).click();
    await page.getByRole("dialog", { name: "Figure 1 AI 对话" }).waitFor();
    await visible(page, ".figure-chat");
    await visible(page, ".chat-compose textarea");
    await page.screenshot({
      path: path.join(out, "ui-reader-chat-small.png"),
      scale: "css",
    });
    await page.getByTitle("关闭 AI 对话").click();
    assert.deepEqual(errors, []);
    fs.writeFileSync(
      path.join(out, "layout-results.json"),
      JSON.stringify(
        {
          packaged,
          checks,
          sidebarFooterAccessible: true,
          independentScroll: true,
          collapsiblePanels: true,
          dialogsAndChatVisible: true,
          rendererErrors: errors,
        },
        null,
        2,
      ),
    );
    console.log(
      JSON.stringify(
        {
          packaged,
          sizes: checks.map((c) => [c.w, c.h, c.scale]),
          sidebarFooterAccessible: true,
          independentScroll: true,
          collapsiblePanels: true,
          dialogsAndChatVisible: true,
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
