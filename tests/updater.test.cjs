const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const {
  compareVersions,
  selectReleaseAsset,
  parseSha256Text,
  checkForUpdates,
  locateExtractedAppRoot,
  stripAccidentalDataDir,
  downloadAndStageUpdate,
  buildApplyScript,
} = require("../electron/updater.cjs");

test("compareVersions handles semver & v-prefixes accurately", () => {
  assert.equal(compareVersions("0.8.1", "0.8.0"), 1);
  assert.equal(compareVersions("v0.10.0", "0.8.9"), 1);
  assert.equal(compareVersions("v0.8.0", "0.8.0"), 0);
  assert.equal(compareVersions("0.7.9", "0.8.0"), -1);
  assert.equal(compareVersions("0.8.1", "0.8.1-beta.1"), 1);
  assert.equal(compareVersions("0.8.1-beta.1", "0.8.1"), -1);
});

test("selectReleaseAsset picks Windows x64 portable ZIP and matching sha256", () => {
  const { asset, sha256Asset } = selectReleaseAsset([
    { name: "PaperDesk-0.8.1-source.zip", browser_download_url: "https://x/src.zip", size: 10 },
    { name: "PaperDesk-0.8.1-Windows-x64.zip", browser_download_url: "https://x/win.zip", size: 250000000 },
    { name: "PaperDesk-0.8.1-Windows-x64.zip.sha256", browser_download_url: "https://x/win.zip.sha256", size: 96 },
  ]);
  assert.equal(asset?.name, "PaperDesk-0.8.1-Windows-x64.zip");
  assert.equal(sha256Asset?.name, "PaperDesk-0.8.1-Windows-x64.zip.sha256");
});

test("parseSha256Text matches filename and bare digest", () => {
  const digest = "a".repeat(64);
  assert.equal(parseSha256Text(`${digest}  PaperDesk-0.8.1-Windows-x64.zip`, "PaperDesk-0.8.1-Windows-x64.zip"), digest);
  assert.equal(parseSha256Text(digest, ""), digest);
});

test("checkForUpdates detects newer release and handles 404 gracefully", async () => {
  const resNew = await checkForUpdates({
    currentVersion: "0.8.0",
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        tag_name: "v0.8.1",
        name: "PaperDesk v0.8.1",
        body: "- 修复问题",
        html_url: "https://github.com/BioinfoXP/PaperDesk/releases/tag/v0.8.1",
        assets: [
          { name: "PaperDesk-0.8.1-Windows-x64.zip", browser_download_url: "https://dl/win.zip", size: 12345 },
        ],
      }),
    }),
  });
  assert.equal(resNew.hasUpdate, true);
  assert.equal(resNew.latestVersion, "0.8.1");
  assert.equal(resNew.downloadUrl, "https://dl/win.zip");

  const res404 = await checkForUpdates({
    currentVersion: "0.8.0",
    fetchImpl: async () => ({ ok: false, status: 404 }),
  });
  assert.equal(res404.hasUpdate, false);
});

test("downloadAndStageUpdate verifies SHA-256, rejects tampered zip, and strips any accidental data/ folder", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pd-upd-test-"));
  try {
    const fakeZip = Buffer.from("PK_FAKE_ZIP_BYTES_FOR_UNIT_TEST");
    const goodSha = createHash("sha256").update(fakeZip).digest("hex");

    const makeStream = (buf) =>
      new ReadableStream({
        start(ctrl) {
          ctrl.enqueue(buf);
          ctrl.close();
        },
      });

    const staged = await downloadAndStageUpdate(
      {
        currentVersion: "0.8.0",
        latestVersion: "0.8.1",
        assetName: "PaperDesk-0.8.1-Windows-x64.zip",
        assetSize: fakeZip.length,
        downloadUrl: "https://example.test/win.zip",
        sha256Url: "https://example.test/win.zip.sha256",
      },
      {
        stagingBaseDir: tmp,
        fetchImpl: async (u) => {
          if (u.endsWith(".sha256")) {
            return { ok: true, status: 200, text: async () => `${goodSha}  PaperDesk-0.8.1-Windows-x64.zip\n` };
          }
          return {
            ok: true,
            status: 200,
            headers: new Headers({ "content-length": String(fakeZip.length) }),
            body: makeStream(fakeZip),
          };
        },
        extractImpl: async (_zip, dest) => {
          const inner = path.join(dest, "PaperDesk-0.8.1");
          fs.mkdirSync(path.join(inner, "data"), { recursive: true });
          fs.writeFileSync(path.join(inner, "PaperDesk.exe"), "new-exe");
          fs.writeFileSync(path.join(inner, "data", "library.sqlite"), "should-be-stripped");
        },
      },
    );
    assert.equal(fs.existsSync(path.join(staged.payloadDir, "PaperDesk.exe")), true);
    assert.equal(fs.existsSync(path.join(staged.payloadDir, "data")), false);

    // Tampered SHA-256 must fail!
    await assert.rejects(
      () =>
        downloadAndStageUpdate(
          {
            currentVersion: "0.8.0",
            latestVersion: "0.8.1",
            assetName: "PaperDesk-0.8.1-Windows-x64.zip",
            downloadUrl: "https://example.test/win.zip",
            sha256Url: "https://example.test/win.zip.sha256",
          },
          {
            stagingBaseDir: tmp,
            fetchImpl: async (u) =>
              u.endsWith(".sha256")
                ? { ok: true, status: 200, text: async () => `${"0".repeat(64)}  PaperDesk-0.8.1-Windows-x64.zip` }
                : { ok: true, status: 200, headers: new Headers(), body: makeStream(fakeZip) },
            extractImpl: async () => {},
          },
        ),
      /SHA-256/,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("buildApplyScript strictly skips data/ directory and relaunches PaperDesk.exe", () => {
  const script = buildApplyScript({
    pid: 12345,
    appDir: "D:\\Software\\PaperDesk\\win-unpacked",
    payloadDir: "C:\\Temp\\payload",
    stageDir: "C:\\Temp\\stage",
    logFile: "D:\\Software\\PaperDesk\\win-unpacked\\data\\runtime\\update.log",
  });
  assert.match(script, /if \(\$_\.Name -ieq 'data'\) \{ return \}/);
  assert.match(script, /Start-Process -FilePath \$exe/);
});
