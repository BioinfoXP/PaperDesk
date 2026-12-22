const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFile, spawn } = require("node:child_process");

const DEFAULT_REPO = "BioinfoXP/PaperDesk";
const DEFAULT_MIRRORS = [
  "https://gh-proxy.com/",
  "https://cdn.gh-proxy.com/",
  "",
];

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

function normalizeMirrorPrefix(prefix) {
  const s = String(prefix || "").trim();
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) return "";
  return s.endsWith("/") ? s : s + "/";
}

function buildMirrorUrls(rawUrl, { useMirror = true, customMirror = "", mirrors = DEFAULT_MIRRORS } = {}) {
  const url = String(rawUrl || "").trim();
  if (!url) return [];
  const list = [];
  const push = (prefix) => {
    const norm = normalizeMirrorPrefix(prefix);
    const full = norm ? norm + url : url;
    if (!list.some((x) => x.url === full)) {
      let label = "GitHub 直连";
      if (norm) {
        try {
          label = `镜像 ${new URL(norm).hostname}`;
        } catch {
          label = "GitHub 镜像";
        }
      }
      list.push({ url: full, prefix: norm, label });
    }
  };
  if (useMirror) {
    const custom = normalizeMirrorPrefix(customMirror);
    if (custom) push(custom);
    for (const m of mirrors) push(m);
  } else {
    push("");
  }
  return list;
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

function parseContentRange(header) {
  // Format: "bytes 100-999/1000" or "bytes 100-999/*"
  const m = String(header || "").match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
  if (!m) return null;
  return {
    start: Number(m[1]),
    end: Number(m[2]),
    total: m[3] === "*" ? 0 : Number(m[3]),
  };
}

async function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    const rs = fs.createReadStream(filePath);
    rs.on("data", (c) => h.update(c));
    rs.on("end", () => resolve(h.digest("hex").toLowerCase()));
    rs.on("error", reject);
  });
}

async function checkForUpdates({
  currentVersion,
  repo = DEFAULT_REPO,
  useMirror = true,
  customMirror = "",
  mirrors = DEFAULT_MIRRORS,
  fetchImpl = globalThis.fetch,
  signal,
} = {}) {
  const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": `PaperDesk/${currentVersion || "0.0.0"}`,
  };
  const apiCandidates = [{ url: apiUrl, label: "GitHub 直连" }];
  if (useMirror) {
    for (const c of buildMirrorUrls(apiUrl, { useMirror: true, customMirror, mirrors })) {
      if (c.url !== apiUrl && !apiCandidates.some((x) => x.url === c.url)) {
        apiCandidates.push({ url: c.url, label: c.label });
      }
    }
  }
  let lastError = null;
  for (const cand of apiCandidates) {
    if (signal?.aborted) throw Object.assign(new Error("已取消检查更新"), { name: "AbortError" });
    const reqSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(10000)])
      : AbortSignal.timeout(10000);
    try {
      const resp = await fetchImpl(cand.url, { headers, redirect: "follow", signal: reqSignal });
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
        await resp.body?.cancel?.().catch(() => {});
        lastError = new Error(`检查更新失败（${cand.label} 返回 HTTP ${resp.status}）`);
        continue;
      }
      const rel = await resp.json();
      if (!rel || typeof rel !== "object" || !rel.tag_name) {
        lastError = new Error(`检查更新失败（${cand.label} 返回数据格式无效）`);
        continue;
      }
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
        checkSource: cand.label,
      };
    } catch (e) {
      if (signal?.aborted) throw e;
      lastError = new Error(`检查更新失败（${cand.label}：${e?.message || "网络异常"}）`);
    }
  }

  // Fallback when GitHub API is rate-limited (403) or unreachable: inspect releases/latest redirect or HTML.
  const latestPage = `https://github.com/${repo}/releases/latest`;
  const pageCandidates = useMirror
    ? buildMirrorUrls(latestPage, { useMirror: true, customMirror, mirrors })
    : [{ url: latestPage, label: "GitHub 直连" }];
  for (const cand of pageCandidates) {
    if (signal?.aborted) throw Object.assign(new Error("已取消检查更新"), { name: "AbortError" });
    const reqSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(10000)])
      : AbortSignal.timeout(10000);
    try {
      const resp = await fetchImpl(cand.url, {
        headers: { "User-Agent": `PaperDesk/${currentVersion || "0.0.0"}` },
        redirect: "follow",
        signal: reqSignal,
      });
      if (!resp.ok) {
        await resp.body?.cancel?.().catch(() => {});
        continue;
      }
      let tagMatch = String(resp.url || "").match(/\/releases\/tag\/(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/i);
      if (!tagMatch) {
        const html = (await resp.text()).slice(0, 60000);
        tagMatch = html.match(/\/releases\/tag\/(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/i);
      } else {
        await resp.body?.cancel?.().catch(() => {});
      }
      if (tagMatch) {
        const tagName = tagMatch[1];
        const latestVersion = tagName.replace(/^v/i, "");
        const hasUpdate = compareVersions(latestVersion, currentVersion) > 0;
        const assetName = `PaperDesk-${latestVersion}-Windows-x64.zip`;
        const dlBase = `https://github.com/${repo}/releases/download/${tagName}`;
        return {
          hasUpdate,
          currentVersion,
          latestVersion,
          tagName,
          releaseName: `PaperDesk ${tagName}`,
          notes: "",
          publishedAt: "",
          releaseUrl: `https://github.com/${repo}/releases/tag/${tagName}`,
          downloadUrl: `${dlBase}/${assetName}`,
          assetName,
          assetSize: 0,
          sha256Url: `${dlBase}/${assetName}.sha256`,
          checkSource: `${cand.label}（页面兜底）`,
        };
      }
    } catch (e) {
      if (signal?.aborted) throw e;
    }
  }
  throw lastError || new Error("无法连接 GitHub 检查更新");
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
    fs.rmSync(destDir, { recursive: true, force: true });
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
      (err, _stdout, stderr) => {
        if (err) {
          reject(new Error("解压更新包失败：" + (stderr || err.message)));
        } else {
          resolve();
        }
      },
    );
  });
}

async function fetchSha256WithMirrors(sha256Url, assetName, currentVersion, { useMirror, customMirror, mirrors, fetchImpl, signal }) {
  if (!sha256Url) return "";
  const candidates = buildMirrorUrls(sha256Url, { useMirror, customMirror, mirrors });
  for (const cand of candidates) {
    try {
      const resp = await fetchImpl(cand.url, {
        headers: { "User-Agent": `PaperDesk/${currentVersion || "0.8.0"}` },
        redirect: "follow",
        signal,
      });
      if (resp.ok) {
        const parsed = parseSha256Text(await resp.text(), assetName);
        if (parsed) return parsed;
      }
    } catch (e) {
      if (signal?.aborted || e?.name === "AbortError") throw e;
    }
  }
  return "";
}

function getPartialDownloadInfo(releaseInfo, stagingBaseDir = path.join(os.tmpdir(), "PaperDesk-Update")) {
  if (!releaseInfo?.latestVersion) return { partialBytes: 0, partPath: "" };
  const verKey = `v${String(releaseInfo.latestVersion).replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  const stageDir = path.join(stagingBaseDir, verKey);
  const assetName = releaseInfo.assetName || "PaperDesk-update.zip";
  const partPath = path.join(stageDir, assetName + ".part");
  const zipPath = path.join(stageDir, assetName);
  try {
    if (fs.existsSync(zipPath)) return { partialBytes: fs.statSync(zipPath).size, partPath: zipPath, completed: true };
    if (fs.existsSync(partPath)) return { partialBytes: fs.statSync(partPath).size, partPath, completed: false };
  } catch {}
  return { partialBytes: 0, partPath, completed: false };
}

async function downloadAndStageUpdate(
  releaseInfo,
  {
    stagingBaseDir = path.join(os.tmpdir(), "PaperDesk-Update"),
    useMirror = true,
    customMirror = "",
    mirrors = DEFAULT_MIRRORS,
    fetchImpl = globalThis.fetch,
    extractImpl = extractZipWindows,
    onProgress = () => {},
    signal,
  } = {},
) {
  if (!releaseInfo?.downloadUrl) {
    throw new Error("该版本未提供 Windows 免安装便携压缩包，请点击手动前往 GitHub 下载");
  }
  // Deterministic version folder enables true HTTP Range resume across retries, pauses & restarts!
  const verKey = `v${String(releaseInfo.latestVersion || "next").replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  const stageDir = path.join(stagingBaseDir, verKey);
  fs.mkdirSync(stageDir, { recursive: true });
  const assetName = releaseInfo.assetName || "PaperDesk-update.zip";
  const zipPath = path.join(stageDir, assetName);
  const partPath = path.join(stageDir, assetName + ".part");
  const extractDir = path.join(stageDir, "extracted");

  const expectedSize = Number(releaseInfo.assetSize || 0);
  const alreadyFullZip =
    fs.existsSync(zipPath) &&
    expectedSize > 0 &&
    fs.statSync(zipPath).size === expectedSize;

  let totalBytes = expectedSize;
  let receivedBytes = alreadyFullZip ? expectedSize : fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
  let activeSource = "";

  if (!alreadyFullZip) {
    // If stale .part is larger than expected file size, reset it
    if (expectedSize > 0 && receivedBytes > expectedSize) {
      fs.rmSync(partPath, { force: true });
      receivedBytes = 0;
    }

    const candidates = buildMirrorUrls(releaseInfo.downloadUrl, { useMirror, customMirror, mirrors });
    let downloaded = false;
    let lastError = null;

    for (const cand of candidates) {
      activeSource = cand.label;
      // Up to 2 automatic mid-stream resume retries per mirror before failing over to next mirror!
      for (let retry = 0; retry < 2; retry++) {
        if (signal?.aborted) {
          throw Object.assign(new Error("已暂停更新下载，已下载部分已保留支持断点续传"), { name: "AbortError" });
        }
        receivedBytes = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
        if (expectedSize > 0 && receivedBytes === expectedSize) {
          downloaded = true;
          break;
        }

        const headers = { "User-Agent": `PaperDesk/${releaseInfo.currentVersion || "0.8.0"}` };
        if (receivedBytes > 0) {
          headers.Range = `bytes=${receivedBytes}-`;
        }

        onProgress({
          stage: "downloading",
          source: cand.label,
          resumed: receivedBytes > 0,
          receivedBytes,
          totalBytes: totalBytes || expectedSize,
          percent: totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0,
          speedBps: 0,
        });

        let ws = null;
        try {
          const resp = await fetchImpl(cand.url, { headers, redirect: "follow", signal });
          if (resp.status === 416 && expectedSize > 0 && receivedBytes >= expectedSize) {
            await resp.body?.cancel?.().catch(() => {});
            downloaded = true;
            break;
          }
          if (!resp.ok || !resp.body) {
            await resp.body?.cancel?.().catch(() => {});
            throw new Error(`HTTP ${resp.status}`);
          }

          let appendMode = false;
          if (resp.status === 206) {
            const cr = parseContentRange(resp.headers.get("content-range"));
            if (cr && cr.start === receivedBytes) {
              appendMode = true;
              if (cr.total > 0) totalBytes = cr.total;
            } else {
              // Range mismatch — restart cleanly
              receivedBytes = 0;
              appendMode = false;
            }
          } else {
            // Server returned full 200 OK instead of 206 — restart from byte 0
            receivedBytes = 0;
            appendMode = false;
            const cl = Number(resp.headers.get("content-length") || 0);
            if (cl > 0) totalBytes = cl;
          }

          ws = fs.createWriteStream(partPath, { flags: appendMode ? "a" : "w" });
          const reader = resp.body.getReader();
          let lastEmit = Date.now();
          let bytesSinceEmit = 0;

          while (true) {
            if (signal?.aborted) {
              try { await reader.cancel(); } catch {}
              throw Object.assign(new Error("已暂停更新下载，已下载部分已保留支持断点续传"), { name: "AbortError" });
            }
            const { done, value } = await reader.read();
            if (done) break;
            const chunk = Buffer.from(value);
            if (!ws.write(chunk)) {
              await new Promise((res) => ws.once("drain", res));
            }
            receivedBytes += chunk.length;
            bytesSinceEmit += chunk.length;
            const now = Date.now();
            if (now - lastEmit >= 220 || (totalBytes > 0 && receivedBytes >= totalBytes)) {
              const dt = Math.max(0.05, (now - lastEmit) / 1000);
              const speedBps = Math.round(bytesSinceEmit / dt);
              lastEmit = now;
              bytesSinceEmit = 0;
              onProgress({
                stage: "downloading",
                source: cand.label,
                resumed: appendMode,
                receivedBytes,
                totalBytes,
                percent: totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0,
                speedBps,
              });
            }
          }
          await new Promise((res, rej) => {
            ws.end(() => res());
            ws.on("error", rej);
          });
          ws = null;

          // Verify we got the complete expected byte count before finalizing
          const finalSize = fs.statSync(partPath).size;
          if (totalBytes > 0 && finalSize < totalBytes) {
            throw new Error(`下载意外中断（已收 ${finalSize}/${totalBytes} 字节），准备断点续传`);
          }
          downloaded = true;
          break;
        } catch (e) {
          if (ws) {
            // Flush whatever was already written so resume picks up cleanly!
            await new Promise((res) => ws.end(() => res())).catch(() => {});
          }
          if (signal?.aborted || e?.name === "AbortError") {
            throw Object.assign(new Error("已暂停更新下载，已下载部分已保留支持断点续传"), { name: "AbortError" });
          }
          lastError = new Error(`${cand.label} 失败：${e.message || e}`);
        }
      }
      if (downloaded) break;
    }

    if (!downloaded) {
      throw new Error(`下载更新包失败（已保留断点，可重试续传）：${lastError?.message || "网络异常"}`);
    }
    fs.renameSync(partPath, zipPath);
  }

  onProgress({ stage: "verifying", source: activeSource, percent: 100, receivedBytes: totalBytes || receivedBytes, totalBytes: totalBytes || receivedBytes });
  const actualSha = await computeFileSha256(zipPath);
  if (releaseInfo.sha256Url) {
    const expected = await fetchSha256WithMirrors(
      releaseInfo.sha256Url,
      assetName,
      releaseInfo.currentVersion,
      { useMirror, customMirror, mirrors, fetchImpl, signal },
    );
    if (expected && expected !== actualSha) {
      // Remove corrupted zip so next attempt downloads cleanly
      try { fs.rmSync(zipPath, { force: true }); } catch {}
      throw new Error("更新包 SHA-256 校验未通过，已清除损坏文件，请重新下载");
    }
  }

  onProgress({ stage: "extracting", source: activeSource, percent: 100, receivedBytes: totalBytes || receivedBytes, totalBytes: totalBytes || receivedBytes });
  await extractImpl(zipPath, extractDir);
  const payloadDir = locateExtractedAppRoot(extractDir);
  if (!payloadDir) {
    try { fs.rmSync(extractDir, { recursive: true, force: true }); } catch {}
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
    source: activeSource,
  };
}

function buildApplyScript({ pid, appDir, payloadDir, stageDir, logFile, vbsPath = "", ps1Path = "" }) {
  const esc = (s) => String(s || "").replace(/'/g, "''");
  return [
    "$ErrorActionPreference = 'Stop'",
    `$targetPid = ${Number(pid) || 0}`,
    `$appDir = '${esc(appDir)}'`,
    `$payloadDir = '${esc(payloadDir)}'`,
    `$stageDir = '${esc(stageDir)}'`,
    `$logFile = '${esc(logFile)}'`,
    `$vbsPath = '${esc(vbsPath)}'`,
    `$ps1Path = '${esc(ps1Path)}'`,
    "function Write-Log($msg) {",
    "  try {",
    "    $dir = Split-Path -Parent $logFile",
    "    if ($dir -and !(Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }",
    "    Add-Content -LiteralPath $logFile -Value (\"[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $msg\") -Encoding UTF8",
    "  } catch {}",
    "}",
    "function Get-AppProcesses {",
    "  $norm = $appDir.TrimEnd('\\') + '\\'",
    "  $list = @()",
    "  foreach ($name in @('PaperDesk', 'pdf-worker')) {",
    "    $procs = Get-Process -Name $name -ErrorAction SilentlyContinue",
    "    foreach ($p in $procs) {",
    "      try {",
    "        if ($p.Path -and $p.Path.StartsWith($norm, [System.StringComparison]::OrdinalIgnoreCase)) { $list += $p }",
    "      } catch {}",
    "    }",
    "  }",
    "  return $list",
    "}",
    "Write-Log 'Starting PaperDesk data-preserving upgrade...'",
    "# Wait for main PID and ALL PaperDesk/pdf-worker child processes under appDir to exit",
    "for ($i = 0; $i -lt 40; $i++) {",
    "  $mainAlive = ($targetPid -gt 0) -and (Get-Process -Id $targetPid -ErrorAction SilentlyContinue)",
    "  $children = Get-AppProcesses",
    "  if (-not $mainAlive -and (-not $children -or $children.Count -eq 0)) { break }",
    "  if ($i -eq 25) {",
    "    Write-Log 'Forcing lingering child processes inside appDir to release file locks...'",
    "    foreach ($c in $children) { try { Stop-Process -Id $c.Id -Force -ErrorAction SilentlyContinue } catch {} }",
    "  }",
    "  Start-Sleep -Milliseconds 400",
    "}",
    "Start-Sleep -Milliseconds 350",
    "$copied = 0",
    "try {",
    "  # Copy all updated files EXCEPT 'data' - user data/ is NEVER touched, overwritten, or deleted!",
    "  Get-ChildItem -LiteralPath $payloadDir -Force | ForEach-Object {",
    "    if ($_.Name -ieq 'data') { return }",
    "    $src = $_.FullName",
    "    $dst = Join-Path $appDir $_.Name",
    "    $isDir = $_.PSIsContainer",
    "    $done = $false",
    "    for ($attempt = 1; $attempt -le 6; $attempt++) {",
    "      try {",
    "        if ($isDir) {",
    "          if (Test-Path -LiteralPath $dst) { Remove-Item -LiteralPath $dst -Recurse -Force }",
    "          Copy-Item -LiteralPath $src -Destination $dst -Recurse -Force",
    "        } else {",
    "          Copy-Item -LiteralPath $src -Destination $dst -Force",
    "        }",
    "        $done = $true",
    "        break",
    "      } catch {",
    "        if ($attempt -eq 6) { throw }",
    "        Start-Sleep -Milliseconds (350 * $attempt)",
    "      }",
    "    }",
    "    if ($done) { $copied++ }",
    "  }",
    "  Write-Log (\"Upgrade files applied cleanly ($copied items, data/ untouched).\")",
    "} catch {",
    "  Write-Log ('Upgrade error: ' + $_.Exception.Message)",
    "}",
    "try { if ($stageDir -and (Test-Path -LiteralPath $stageDir)) { Remove-Item -LiteralPath $stageDir -Recurse -Force } } catch {}",
    "$exe = Join-Path $appDir 'PaperDesk.exe'",
    "if (Test-Path -LiteralPath $exe) {",
    "  Write-Log 'Relaunching PaperDesk.exe'",
    "  Start-Process -FilePath $exe -WorkingDirectory $appDir",
    "}",
    "try { if ($vbsPath -and (Test-Path -LiteralPath $vbsPath)) { Remove-Item -LiteralPath $vbsPath -Force } } catch {}",
    "try { if ($ps1Path -and (Test-Path -LiteralPath $ps1Path)) { Remove-Item -LiteralPath $ps1Path -Force } } catch {}",
  ].join("\r\n");
}

function launchApplyScript({
  pid = process.pid,
  appDir,
  payloadDir,
  stageDir,
  dataDir,
  relaunch = true,
}) {
  if (!appDir || !fs.existsSync(path.join(appDir, "PaperDesk.exe"))) {
    throw new Error("当前为开发模式或未检测到便携版 PaperDesk.exe，请手动前往 GitHub 下载安装包");
  }
  if (!payloadDir || !fs.existsSync(path.join(payloadDir, "PaperDesk.exe"))) {
    throw new Error("暂存更新文件无效，请重新下载更新");
  }
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const scriptPath = path.join(os.tmpdir(), `paperdesk-apply-update-${stamp}.ps1`);
  const vbsPath = path.join(os.tmpdir(), `paperdesk-apply-update-${stamp}.vbs`);
  const logFile = path.join(dataDir || path.join(appDir, "data"), "runtime", "update.log");
  let script = buildApplyScript({
    pid,
    appDir,
    payloadDir,
    stageDir,
    logFile,
    vbsPath,
    ps1Path: scriptPath,
  });
  if (!relaunch) {
    script = script.replace("Start-Process -FilePath $exe -WorkingDirectory $appDir", "Write-Log 'Relaunch skipped (test mode)'");
  }
  // UTF-8 with BOM for PowerShell 5.1 Chinese/Unicode paths
  fs.writeFileSync(scriptPath, "\uFEFF" + script, "utf8");
  // UTF-16LE with BOM for WScript.exe (GUI subsystem: truly detached, zero console flash, survives Electron exit!)
  const vbs = `CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""${scriptPath.replace(/"/g, '""')}""", 0, False\r\n`;
  fs.writeFileSync(vbsPath, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(vbs, "utf16le")]));

  const child = spawn("wscript.exe", ["//B", "//NoLogo", vbsPath], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  return { scriptPath, vbsPath, logFile };
}

module.exports = {
  DEFAULT_REPO,
  DEFAULT_MIRRORS,
  parseVersion,
  compareVersions,
  normalizeMirrorPrefix,
  buildMirrorUrls,
  selectReleaseAsset,
  parseSha256Text,
  parseContentRange,
  computeFileSha256,
  checkForUpdates,
  locateExtractedAppRoot,
  stripAccidentalDataDir,
  getPartialDownloadInfo,
  downloadAndStageUpdate,
  buildApplyScript,
  launchApplyScript,
};
