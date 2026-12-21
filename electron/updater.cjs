const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFile, spawn } = require("node:child_process");

const DEFAULT_REPO = "BioinfoXP/PaperDesk";

function parseVersion(raw) {
  const clean = String(raw || "")
    .trim()
    .replace(/^v/i, "");
  const [core, pre = ""] = clean.split("-", 2);
  const parts = core.split(".").map((n) => {
    const v = Number.parseInt(n, 10);
    return Number.isFinite(v) ? v : 0;
  });
  while (parts.length < 3) parts.push(0);
  return {
    major: parts[0],
    minor: parts[1],
    patch: parts[2],
    pre: pre.trim(),
    raw: clean,
  };
}

function compareVersions(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (va.major !== vb.major) return va.major > vb.major ? 1 : -1;
  if (va.minor !== vb.minor) return va.minor > vb.minor ? 1 : -1;
  if (va.patch !== vb.patch) return va.patch > vb.patch ? 1 : -1;
  if (!va.pre && vb.pre) return 1;
  if (va.pre && !vb.pre) return -1;
  if (va.pre !== vb.pre) return va.pre > vb.pre ? 1 : -1;
  return 0;
}

function selectReleaseAsset(assets = []) {
  const list = Array.isArray(assets) ? assets : [];
  const zips = list.filter(
    (a) =>
      a &&
      typeof a.name === "string" &&
      /\.zip$/i.test(a.name) &&
      !/source/i.test(a.name) &&
      typeof a.browser_download_url === "string",
  );
  const preferred =
    zips.find((a) => /windows.*x64/i.test(a.name)) ||
    zips.find((a) => /win/i.test(a.name)) ||
    zips[0] ||
    null;
  if (!preferred) return { asset: null, sha256Asset: null };
  const sha256Asset =
    list.find(
      (a) =>
        a &&
        typeof a.name === "string" &&
        (a.name.toLowerCase() === (preferred.name + ".sha256").toLowerCase() ||
          a.name.toLowerCase() === "sha256sums.txt"),
    ) || null;
  return { asset: preferred, sha256Asset };
}

function parseSha256Text(text, targetName = "") {
  const lines = String(text || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    const m = line.match(/^([a-f0-9]{64})(?:\s+\*?(.+))?$/i);
    if (!m) continue;
    if (!targetName || !m[2] || path.basename(m[2].trim()).toLowerCase() === targetName.toLowerCase()) {
      return m[1].toLowerCase();
    }
  }
  return "";
}

async function checkForUpdates({
  currentVersion,
  repo = DEFAULT_REPO,
  fetchImpl = globalThis.fetch,
  signal,
} = {}) {
  const url = `https://api.github.com/repos/${repo}/releases/latest`;
  const resp = await fetchImpl(url, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": `PaperDesk/${currentVersion || "0.0.0"}`,
    },
    signal,
  });
  if (resp.status === 404) {
    return {
      hasUpdate: false,
      currentVersion,
      latestVersion: currentVersion,
      releaseUrl: `https://github.com/${repo}/releases`,
      notes: "",
      message: "GitHub 暂未发布新版本",
    };
  }
  if (!resp.ok) {
    throw new Error(`检查更新失败（GitHub 返回 ${resp.status}）`);
  }
  const rel = await resp.json();
  const tagName = String(rel.tag_name || "").trim();
  const latestVersion = tagName.replace(/^v/i, "") || currentVersion;
  const hasUpdate = compareVersions(latestVersion, currentVersion) > 0;
  const { asset, sha256Asset } = selectReleaseAsset(rel.assets);
  return {
    hasUpdate,
    currentVersion,
    latestVersion,
    tagName: tagName || `v${latestVersion}`,
    releaseName: rel.name || tagName || `v${latestVersion}`,
    notes: String(rel.body || "").trim(),
    publishedAt: rel.published_at || "",
    releaseUrl: rel.html_url || `https://github.com/${repo}/releases`,
    downloadUrl: asset?.browser_download_url || "",
    assetName: asset?.name || "",
    assetSize: Number(asset?.size || 0),
    sha256Url: sha256Asset?.browser_download_url || "",
  };
}

function locateExtractedAppRoot(extractDir) {
  if (fs.existsSync(path.join(extractDir, "PaperDesk.exe"))) return extractDir;
  const entries = fs.readdirSync(extractDir, { withFileTypes: true });
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const sub = path.join(extractDir, ent.name);
    if (fs.existsSync(path.join(sub, "PaperDesk.exe"))) return sub;
    const nested = path.join(sub, "win-unpacked");
    if (fs.existsSync(path.join(nested, "PaperDesk.exe"))) return nested;
  }
  return "";
}

function stripAccidentalDataDir(payloadDir) {
  for (const ent of fs.readdirSync(payloadDir, { withFileTypes: true })) {
    if (ent.name.toLowerCase() === "data") {
      fs.rmSync(path.join(payloadDir, ent.name), { recursive: true, force: true });
    }
  }
}

function extractZipWindows(zipPath, destDir) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(destDir, { recursive: true });
    const ps = `
      $ErrorActionPreference = 'Stop'
      Add-Type -AssemblyName System.IO.Compression.FileSystem
      [System.IO.Compression.ZipFile]::ExtractToDirectory($env:PD_ZIP, $env:PD_DST)
    `;
    execFile(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps],
      {
        windowsHide: true,
        env: { ...process.env, PD_ZIP: zipPath, PD_DST: destDir },
        maxBuffer: 10 * 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error("解压更新包失败：" + (stderr || err.message)));
        } else {
          resolve();
        }
      },
    );
  });
}

async function downloadAndStageUpdate(
  releaseInfo,
  {
    stagingBaseDir = path.join(os.tmpdir(), "PaperDesk-Update"),
    fetchImpl = globalThis.fetch,
    extractImpl = extractZipWindows,
    onProgress = () => {},
    signal,
  } = {},
) {
  if (!releaseInfo?.downloadUrl) {
    throw new Error("该版本未提供 Windows 免安装便携压缩包，请点击手动前往 GitHub 下载");
  }
  const stageDir = path.join(
    stagingBaseDir,
    `v${String(releaseInfo.latestVersion || "next").replace(/[^a-zA-Z0-9._-]/g, "_")}-${Date.now()}`,
  );
  fs.mkdirSync(stageDir, { recursive: true });
  const zipPath = path.join(stageDir, releaseInfo.assetName || "PaperDesk-update.zip");
  const extractDir = path.join(stageDir, "extracted");

  onProgress({
    stage: "downloading",
    percent: 0,
    receivedBytes: 0,
    totalBytes: releaseInfo.assetSize || 0,
  });

  const resp = await fetchImpl(releaseInfo.downloadUrl, {
    headers: { "User-Agent": `PaperDesk/${releaseInfo.currentVersion || "0.8.0"}` },
    redirect: "follow",
    signal,
  });
  if (!resp.ok || !resp.body) {
    throw new Error(`下载更新包失败（HTTP ${resp.status}）`);
  }

  const totalBytes = Number(resp.headers.get("content-length") || releaseInfo.assetSize || 0);
  const hash = createHash("sha256");
  const ws = fs.createWriteStream(zipPath);
  const reader = resp.body.getReader();
  let receivedBytes = 0;
  let lastEmit = 0;

  try {
    while (true) {
      if (signal?.aborted) throw Object.assign(new Error("已取消更新下载"), { name: "AbortError" });
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      hash.update(chunk);
      if (!ws.write(chunk)) {
        await new Promise((res) => ws.once("drain", res));
      }
      receivedBytes += chunk.length;
      const now = Date.now();
      if (now - lastEmit > 180 || (totalBytes > 0 && receivedBytes >= totalBytes)) {
        lastEmit = now;
        onProgress({
          stage: "downloading",
          receivedBytes,
          totalBytes,
          percent: totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0,
        });
      }
    }
    await new Promise((res, rej) => {
      ws.end(() => res());
      ws.on("error", rej);
    });
  } catch (e) {
    try { ws.destroy(); } catch {}
    try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
    throw e;
  }

  const actualSha = hash.digest("hex").toLowerCase();
  if (releaseInfo.sha256Url) {
    onProgress({ stage: "verifying", percent: 100, receivedBytes, totalBytes });
    const shaResp = await fetchImpl(releaseInfo.sha256Url, {
      headers: { "User-Agent": `PaperDesk/${releaseInfo.currentVersion || "0.8.0"}` },
      redirect: "follow",
      signal,
    });
    if (shaResp.ok) {
      const expected = parseSha256Text(await shaResp.text(), releaseInfo.assetName);
      if (expected && expected !== actualSha) {
        try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
        throw new Error("更新包 SHA-256 校验未通过，已中止升级以保护安全");
      }
    }
  }

  onProgress({ stage: "extracting", percent: 100, receivedBytes, totalBytes });
  await extractImpl(zipPath, extractDir);
  const payloadDir = locateExtractedAppRoot(extractDir);
  if (!payloadDir) {
    try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
    throw new Error("更新包结构无效：未找到 PaperDesk.exe");
  }
  // Hard guarantee: strip any accidental data/ directory from update payload!
  stripAccidentalDataDir(payloadDir);

  return {
    stageDir,
    zipPath,
    payloadDir,
    sha256: actualSha,
    latestVersion: releaseInfo.latestVersion,
  };
}

function buildApplyScript({ pid, appDir, payloadDir, stageDir, logFile }) {
  const esc = (s) => String(s).replace(/'/g, "''");
  return [
    "$ErrorActionPreference = 'Stop'",
    `$targetPid = ${Number(pid) || 0}`,
    `$appDir = '${esc(appDir)}'`,
    `$payloadDir = '${esc(payloadDir)}'`,
    `$stageDir = '${esc(stageDir)}'`,
    `$logFile = '${esc(logFile)}'`,
    "function Write-Log($msg) {",
    "  try {",
    "    $dir = Split-Path -Parent $logFile",
    "    if ($dir -and !(Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }",
    "    Add-Content -Path $logFile -Value (\"[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $msg\") -Encoding UTF8",
    "  } catch {}",
    "}",
    "Write-Log 'Starting PaperDesk data-preserving upgrade...'",
    "for ($i = 0; $i -lt 60; $i++) {",
    "  if ($targetPid -le 0) { break }",
    "  $p = Get-Process -Id $targetPid -ErrorAction SilentlyContinue",
    "  if (-not $p) { break }",
    "  Start-Sleep -Milliseconds 500",
    "}",
    "# Wait briefly for any pdf-worker child process inside appDir to release handles",
    "for ($i = 0; $i -lt 15; $i++) {",
    "  $workers = Get-Process -Name 'pdf-worker' -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($appDir, [System.StringComparison]::OrdinalIgnoreCase) }",
    "  if (-not $workers) { break }",
    "  Start-Sleep -Milliseconds 300",
    "}",
    "try {",
    "  # Copy all updated files EXCEPT 'data' — user data/ is NEVER touched, overwritten, or deleted!",
    "  Get-ChildItem -LiteralPath $payloadDir -Force | ForEach-Object {",
    "    if ($_.Name -ieq 'data') { return }",
    "    $dst = Join-Path $appDir $_.Name",
    "    if ($_.PSIsContainer) {",
    "      if (Test-Path -LiteralPath $dst) {",
    "        Remove-Item -LiteralPath $dst -Recurse -Force",
    "      }",
    "      Copy-Item -LiteralPath $_.FullName -Destination $dst -Recurse -Force",
    "    } else {",
    "      Copy-Item -LiteralPath $_.FullName -Destination $dst -Force",
    "    }",
    "  }",
    "  Write-Log 'Upgrade files applied cleanly (data/ untouched).'",
    "} catch {",
    "  Write-Log ('Upgrade error: ' + $_.Exception.Message)",
    "}",
    "try { if (Test-Path -LiteralPath $stageDir) { Remove-Item -LiteralPath $stageDir -Recurse -Force } } catch {}",
    "$exe = Join-Path $appDir 'PaperDesk.exe'",
    "if (Test-Path -LiteralPath $exe) {",
    "  Write-Log 'Relaunching PaperDesk.exe'",
    "  Start-Process -FilePath $exe -WorkingDirectory $appDir",
    "}",
  ].join("\r\n");
}

function launchApplyScript({
  pid = process.pid,
  appDir,
  payloadDir,
  stageDir,
  dataDir,
}) {
  if (!appDir || !fs.existsSync(path.join(appDir, "PaperDesk.exe"))) {
    throw new Error("当前为开发模式或未检测到便携版 PaperDesk.exe，请手动前往 GitHub 下载安装包");
  }
  if (!payloadDir || !fs.existsSync(path.join(payloadDir, "PaperDesk.exe"))) {
    throw new Error("暂存更新文件无效，请重新下载更新");
  }
  const scriptPath = path.join(os.tmpdir(), `paperdesk-apply-update-${Date.now()}.ps1`);
  const logFile = path.join(dataDir || path.join(appDir, "data"), "runtime", "update.log");
  const script = buildApplyScript({ pid, appDir, payloadDir, stageDir, logFile });
  // Write UTF-8 with BOM so Windows PowerShell 5.1 reads Chinese paths reliably!
  fs.writeFileSync(scriptPath, "\uFEFF" + script, "utf8");
  const child = spawn(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", scriptPath],
    { detached: true, stdio: "ignore", windowsHide: true },
  );
  child.unref();
  return { scriptPath, logFile };
}

module.exports = {
  DEFAULT_REPO,
  parseVersion,
  compareVersions,
  selectReleaseAsset,
  parseSha256Text,
  checkForUpdates,
  locateExtractedAppRoot,
  stripAccidentalDataDir,
  downloadAndStageUpdate,
  buildApplyScript,
  launchApplyScript,
};
