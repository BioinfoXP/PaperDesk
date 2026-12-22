const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const {
  DEFAULT_MIRRORS,
  compareVersions,
  buildMirrorUrls,
  selectReleaseAsset,
  parseSha256Text,
  parseContentRange,
  checkForUpdates,
  locateExtractedAppRoot,
  stripAccidentalDataDir,
  getPartialDownloadInfo,
  downloadAndStageUpdate,
  buildApplyScript,
  launchApplyScript,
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
  assert.match(script, /Get-AppProcesses/);
});

test("buildMirrorUrls orders custom mirror, default China mirrors, then direct GitHub fallback", () => {
  const raw = "https://github.com/BioinfoXP/PaperDesk/releases/download/v0.8.2/PaperDesk-0.8.2-Windows-x64.zip";
  const def = buildMirrorUrls(raw);
  assert.equal(def.length, DEFAULT_MIRRORS.length);
  assert.equal(def[0].url, "https://gh-proxy.com/" + raw);
  assert.equal(def[1].url, "https://cdn.gh-proxy.com/" + raw);
  assert.equal(def[2].url, raw);

  const custom = buildMirrorUrls(raw, { useMirror: true, customMirror: "https://my-mirror.example" });
  assert.equal(custom[0].url, "https://my-mirror.example/" + raw);
  assert.equal(custom[custom.length - 1].url, raw);

  const direct = buildMirrorUrls(raw, { useMirror: false });
  assert.equal(direct.length, 1);
  assert.equal(direct[0].url, raw);

  assert.deepEqual(parseContentRange("bytes 50-99/100"), { start: 50, end: 99, total: 100 });
});

test("downloadAndStageUpdate supports HTTP 206 Range resume across mirror failover and pause/restart", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pd-upd-resume-"));
  try {
    const fullBuf = Buffer.alloc(4096);
    for (let i = 0; i < fullBuf.length; i++) fullBuf[i] = (i * 31 + 7) & 0xff;
    const goodSha = createHash("sha256").update(fullBuf).digest("hex");
    const rel = {
      currentVersion: "0.8.1",
      latestVersion: "0.8.2",
      assetName: "PaperDesk-0.8.2-Windows-x64.zip",
      assetSize: fullBuf.length,
      downloadUrl: "https://github.com/BioinfoXP/PaperDesk/releases/download/v0.8.2/PaperDesk-0.8.2-Windows-x64.zip",
      sha256Url: "https://github.com/BioinfoXP/PaperDesk/releases/download/v0.8.2/PaperDesk-0.8.2-Windows-x64.zip.sha256",
    };

    const requests = [];
    // Phase 1: Mirror 1 sends first 1500 bytes then drops; retry fails with 503;
    // Mirror 2 receives Range: bytes=1500- and delivers remaining bytes via 206 Partial Content!
    let mirror1Calls = 0;
    const staged = await downloadAndStageUpdate(rel, {
      stagingBaseDir: tmp,
      useMirror: true,
      mirrors: ["https://mirror1.test/", "https://mirror2.test/", ""],
      fetchImpl: async (url, opts = {}) => {
        requests.push({ url, range: opts.headers?.Range || "" });
        if (url.endsWith(".sha256")) {
          return { ok: true, status: 200, text: async () => `${goodSha}  ${rel.assetName}\n` };
        }
        if (url.startsWith("https://mirror1.test/")) {
          mirror1Calls++;
          if (mirror1Calls === 1) {
            return {
              ok: true,
              status: 200,
              headers: new Headers({ "content-length": String(fullBuf.length) }),
              body: new ReadableStream({
                start(ctrl) {
                  ctrl.enqueue(fullBuf.subarray(0, 1500));
                  ctrl.close(); // truncated prematurely!
                },
              }),
            };
          }
          return { ok: false, status: 503, body: null };
        }
        // Mirror 2 honors Range: bytes=1500-
        const range = String(opts.headers?.Range || "");
        const m = range.match(/^bytes=(\d+)-$/);
        const start = m ? Number(m[1]) : 0;
        const slice = fullBuf.subarray(start);
        return {
          ok: true,
          status: start > 0 ? 206 : 200,
          headers: new Headers(
            start > 0
              ? { "content-range": `bytes ${start}-${fullBuf.length - 1}/${fullBuf.length}` }
              : { "content-length": String(fullBuf.length) },
          ),
          body: new ReadableStream({
            start(ctrl) {
              ctrl.enqueue(slice);
              ctrl.close();
            },
          }),
        };
      },
      extractImpl: async (zipPath, dest) => {
        // Confirm resumed file is byte-for-byte identical to fullBuf
        assert.deepEqual(fs.readFileSync(zipPath), fullBuf);
        fs.mkdirSync(dest, { recursive: true });
        fs.writeFileSync(path.join(dest, "PaperDesk.exe"), "v0.8.2-exe");
      },
    });
    assert.equal(staged.sha256, goodSha);
    assert.equal(staged.source, "镜像 mirror2.test");
    assert.ok(requests.some((r) => r.url.startsWith("https://mirror2.test/") && r.range === "bytes=1500-"));

    // Verify getPartialDownloadInfo reports existing partial .part file accurately
    const rel2 = { ...rel, latestVersion: "0.8.3", assetName: "PaperDesk-0.8.3-Windows-x64.zip" };
    const partDir = path.join(tmp, "v0.8.3");
    fs.mkdirSync(partDir, { recursive: true });
    fs.writeFileSync(path.join(partDir, rel2.assetName + ".part"), fullBuf.subarray(0, 1024));
    const pInfo = getPartialDownloadInfo(rel2, tmp);
    assert.equal(pInfo.partialBytes, 1024);
    assert.equal(pInfo.completed, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("launchApplyScript applies updated binaries via wscript.exe while preserving data/ untouched", async () => {
  if (process.platform !== "win32") return;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pd-apply-e2e-"));
  try {
    const appDir = path.join(tmp, "app");
    const dataDir = path.join(appDir, "data");
    const stageDir = path.join(tmp, "stage");
    const payloadDir = path.join(stageDir, "extracted");

    // Existing v1 installation with precious user data/
    fs.mkdirSync(path.join(appDir, "resources"), { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(appDir, "PaperDesk.exe"), "OLD_EXE_V1");
    fs.writeFileSync(path.join(appDir, "resources", "app.asar"), "OLD_ASAR_V1");
    fs.writeFileSync(path.join(dataDir, "library.sqlite"), "PRECIOUS_USER_LIBRARY_DB");

    // Staged v2 payload (even with a stray data/ that must be ignored!)
    fs.mkdirSync(path.join(payloadDir, "resources"), { recursive: true });
    fs.mkdirSync(path.join(payloadDir, "data"), { recursive: true });
    fs.writeFileSync(path.join(payloadDir, "PaperDesk.exe"), "NEW_EXE_V2");
    fs.writeFileSync(path.join(payloadDir, "resources", "app.asar"), "NEW_ASAR_V2");
    fs.writeFileSync(path.join(payloadDir, "data", "library.sqlite"), "EVIL_OVERWRITE");

    const { logFile } = launchApplyScript({
      pid: 0,
      appDir,
      payloadDir,
      stageDir,
      dataDir,
      relaunch: false,
    });

    // Wait up to 8 seconds for detached wscript -> hidden powershell script to finish
    let applied = false;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 200));
      if (fs.existsSync(logFile) && fs.readFileSync(logFile, "utf8").includes("Upgrade files applied cleanly")) {
        applied = true;
        break;
      }
    }
    assert.equal(applied, true, "Detached wscript apply script must execute and write update.log");
    assert.equal(fs.readFileSync(path.join(appDir, "PaperDesk.exe"), "utf8"), "NEW_EXE_V2");
    assert.equal(fs.readFileSync(path.join(appDir, "resources", "app.asar"), "utf8"), "NEW_ASAR_V2");
    assert.equal(fs.readFileSync(path.join(dataDir, "library.sqlite"), "utf8"), "PRECIOUS_USER_LIBRARY_DB");
    assert.equal(fs.existsSync(stageDir), false, "Staging directory should be cleaned up after apply");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("checkForUpdates falls back to mirror API and then releases/latest page on rate limit or network block", async () => {
  // 1. Direct API blocked -> mirror API succeeds
  const calls1 = [];
  const res1 = await checkForUpdates({
    currentVersion: "0.8.12",
    useMirror: true,
    mirrors: ["https://mirror.example.com/", ""],
    fetchImpl: async (url) => {
      calls1.push(url);
      if (url.startsWith("https://api.github.com/")) {
        throw new Error("ECONNRESET");
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          tag_name: "v0.8.13",
          name: "PaperDesk v0.8.13",
          body: "mirror release",
          html_url: "https://github.com/BioinfoXP/PaperDesk/releases/tag/v0.8.13",
          assets: [
            {
              name: "PaperDesk-0.8.13-Windows-x64.zip",
              size: 123456,
              browser_download_url: "https://github.com/BioinfoXP/PaperDesk/releases/download/v0.8.13/PaperDesk-0.8.13-Windows-x64.zip",
            },
          ],
        }),
      };
    },
  });
  assert.equal(res1.hasUpdate, true);
  assert.equal(res1.latestVersion, "0.8.13");
  assert.match(res1.checkSource, /mirror\.example\.com/);
  assert.equal(calls1.length, 2);

  // 2. All API endpoints return 403 rate limit -> releases/latest redirect fallback succeeds
  const res2 = await checkForUpdates({
    currentVersion: "0.8.12",
    useMirror: true,
    mirrors: ["https://mirror.example.com/", ""],
    fetchImpl: async (url) => {
      if (url.includes("api.github.com")) {
        return { ok: false, status: 403, body: null };
      }
      return {
        ok: true,
        status: 200,
        url: "https://mirror.example.com/https://github.com/BioinfoXP/PaperDesk/releases/tag/v0.8.14",
        body: null,
      };
    },
  });
  assert.equal(res2.hasUpdate, true);
  assert.equal(res2.latestVersion, "0.8.14");
  assert.equal(res2.assetName, "PaperDesk-0.8.14-Windows-x64.zip");
  assert.match(res2.downloadUrl, /\/releases\/download\/v0\.8\.14\/PaperDesk-0\.8\.14-Windows-x64\.zip$/);
});
