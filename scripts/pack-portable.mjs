import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const asar = require("@electron/asar");

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const version = pkg.version;

const electronDist = path.join(root, "node_modules", "electron", "dist");
const pdfWorkerDist = path.join(root, "worker", "dist", "pdf-worker");
const outDir = path.join(root, "release", `v${version}`, "win-unpacked");

if (!fs.existsSync(path.join(electronDist, "electron.exe"))) {
  throw new Error("Electron runtime not found in node_modules/electron/dist");
}
if (!fs.existsSync(path.join(root, "dist", "index.html"))) {
  throw new Error("Frontend dist/ not built. Run npm run build first.");
}
if (!fs.existsSync(path.join(pdfWorkerDist, "pdf-worker.exe"))) {
  throw new Error("Standalone pdf-worker not found in worker/dist/pdf-worker");
}

// 1. Assemble clean app stage for app.asar (ONLY app files + production node_modules)
const appStage = fs.mkdtempSync(path.join(os.tmpdir(), "paperdesk-asar-"));
try {
  for (const rel of ["electron", "dist", "licenses"]) {
    const src = path.join(root, rel);
    if (fs.existsSync(src)) {
      fs.cpSync(src, path.join(appStage, rel), { recursive: true });
    }
  }
  fs.mkdirSync(path.join(appStage, "assets"), { recursive: true });
  for (const iconFile of ["icon.ico", "icon.png"]) {
    const src = path.join(root, "assets", iconFile);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(appStage, "assets", iconFile));
  }
  fs.copyFileSync(path.join(root, "package.json"), path.join(appStage, "package.json"));

  // Resolve exact production dependency paths via npm (zero devDependencies!)
  const rawPaths = execSync("npm ls --omit=dev --all --parseable", {
    cwd: root,
    encoding: "utf8",
  })
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const nmRoot = path.join(root, "node_modules");
  const copiedTop = new Set();
  for (const p of rawPaths) {
    const rel = path.relative(nmRoot, p);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) continue;
    // Skip nested node_modules already copied with parent package
    const parts = rel.split(path.sep);
    const topPkg = parts[0].startsWith("@") ? path.join(parts[0], parts[1]) : parts[0];
    if (copiedTop.has(topPkg)) continue;
    copiedTop.add(topPkg);
    const src = path.join(nmRoot, topPkg);
    const dst = path.join(appStage, "node_modules", topPkg);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(src, dst, { recursive: true });
  }

  // 2. Assemble clean portable win-unpacked directory (strictly preserving no data/)
  if (fs.existsSync(outDir)) {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.cpSync(electronDist, outDir, { recursive: true });

  // Rename electron.exe -> PaperDesk.exe & remove default_app.asar
  const exePath = path.join(outDir, "PaperDesk.exe");
  fs.renameSync(path.join(outDir, "electron.exe"), exePath);
  const defaultAsar = path.join(outDir, "resources", "default_app.asar");
  if (fs.existsSync(defaultAsar)) fs.rmSync(defaultAsar, { force: true });

  // Stamp PaperDesk dark-green book icon & PE metadata directly onto PaperDesk.exe
  const icoPath = path.join(root, "assets", "icon.ico");
  const rceditCandidates = [
    path.join(root, "node_modules", "electron-winstaller", "vendor", "rcedit.exe"),
    path.join(root, "node_modules", "rcedit", "bin", "rcedit-x64.exe"),
    path.join(root, "node_modules", "rcedit", "bin", "rcedit.exe"),
  ];
  const rceditBin = rceditCandidates.find((p) => fs.existsSync(p));
  if (process.platform === "win32") {
    if (!rceditBin) throw new Error("rcedit.exe not found; cannot stamp PaperDesk.exe icon");
    if (!fs.existsSync(icoPath)) throw new Error("assets/icon.ico not found");
    const winVer = version.split("-")[0].split(".").concat(["0", "0", "0"]).slice(0, 4).join(".");
    // rcedit.exe uses ANSI Win32 APIs and fails on non-ASCII paths (e.g. Chinese folder names);
    // stage exe + ico in an ASCII temp directory, stamp there, then copy back.
    const stampDir = fs.mkdtempSync(path.join(os.tmpdir(), "paperdesk-rcedit-"));
    try {
      const tmpExe = path.join(stampDir, "PaperDesk.exe");
      const tmpIco = path.join(stampDir, "icon.ico");
      const tmpRc = path.join(stampDir, "rcedit.exe");
      fs.copyFileSync(exePath, tmpExe);
      fs.copyFileSync(icoPath, tmpIco);
      fs.copyFileSync(rceditBin, tmpRc);
      execFileSync(
        tmpRc,
        [
          tmpExe,
          "--set-icon", tmpIco,
          "--set-file-version", winVer,
          "--set-product-version", winVer,
          "--set-version-string", "ProductName", "PaperDesk",
          "--set-version-string", "FileDescription", "PaperDesk Literature & Figure Workbench",
          "--set-version-string", "CompanyName", "Peng Xia",
          "--set-version-string", "OriginalFilename", "PaperDesk.exe",
          "--set-version-string", "InternalName", "PaperDesk",
        ],
        { stdio: "inherit" },
      );
      fs.copyFileSync(tmpExe, exePath);
    } finally {
      fs.rmSync(stampDir, { recursive: true, force: true });
    }
  }

  // Copy unpacked icon assets into resources/assets for reliable Windows LoadImage/Taskbar icon
  const resAssets = path.join(outDir, "resources", "assets");
  fs.mkdirSync(resAssets, { recursive: true });
  for (const iconFile of ["icon.ico", "icon.png"]) {
    const src = path.join(root, "assets", iconFile);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(resAssets, iconFile));
  }

  // Pack app.asar cleanly via @electron/asar
  const asarOut = path.join(outDir, "resources", "app.asar");
  await asar.createPackage(appStage, asarOut);

  // Copy standalone pdf-worker
  fs.cpSync(pdfWorkerDist, path.join(outDir, "resources", "pdf-worker"), { recursive: true });

  // Copy optional guide if present
  const guide = path.join(root, "使用说明.md");
  if (fs.existsSync(guide)) fs.copyFileSync(guide, path.join(outDir, "使用说明.md"));

  // Hard verification
  for (const reqFile of [
    "PaperDesk.exe",
    path.join("resources", "app.asar"),
    path.join("resources", "pdf-worker", "pdf-worker.exe"),
  ]) {
    if (!fs.existsSync(path.join(outDir, reqFile))) {
      throw new Error("Missing required packaged file: " + reqFile);
    }
  }
  if (fs.existsSync(path.join(outDir, "data"))) {
    fs.rmSync(path.join(outDir, "data"), { recursive: true, force: true });
  }
  const asarMb = (fs.statSync(asarOut).size / 1048576).toFixed(2);
  console.log(`PACK_PORTABLE_OK: ${outDir} (app.asar=${asarMb} MB, prodDeps=${copiedTop.size})`);
} finally {
  fs.rmSync(appStage, { recursive: true, force: true });
}
