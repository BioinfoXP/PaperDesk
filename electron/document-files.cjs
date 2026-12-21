const fs = require("node:fs"), path = require("node:path"), { randomUUID, createHash } = require("node:crypto");
const { fileHash, safeName } = require("./core.cjs");
const validHash = (h) => typeof h === "string" && /^[a-f0-9]{64}$/.test(h);
const pdfHash = (doc) => doc.syncConflict?.key || doc.hash;
function sourceNames(...docs) {
  const names = /* @__PURE__ */ new Map();
  for (const d of docs) {
    for (const raw of [d?.filename, ...Array.isArray(d?.sourceFilenames) ? d.sourceFilenames : []]) {
      if (typeof raw !== "string") continue;
      const name = raw.replace(/\\/g, "/").split("/").at(-1).normalize("NFC").trim();
      if (!name || name.length > 255) continue;
      const key = name.toLowerCase(), old = names.get(key);
      if (!old || name < old) names.set(key, name);
    }
  }
  return [...names.values()].sort((a, b) => {
    const generic = (n) => /^(original|document)\.pdf$/i.test(n) ? 1 : 0;
    return generic(a) - generic(b) || (a < b ? -1 : a > b ? 1 : 0);
  });
}
function fileProvenance(...docs) {
  const names = sourceNames(...docs);
  return { filename: names[0] || "original.pdf", sourceFilenames: names };
}
function contentSignature(doc, files) {
  const copy = { ...doc };
  delete copy.filename;
  delete copy.sourceFilenames;
  return createHash("sha256").update(JSON.stringify({ doc: copy, files })).digest("hex");
}
function pdfExportName(doc) {
  const author = String(doc.authors || "").split(/[,，;；]|\sand\s/i)[0].trim(), stem = [doc.year || "", Array.from(author).slice(0, 22).join(""), Array.from(doc.title || "文献原文").slice(0, 65).join("")].filter(Boolean).join("_");
  return safeName(stem) + "_" + pdfHash(doc).slice(0, 8) + ".pdf";
}
function ownedDir(root, prefix) {
  fs.mkdirSync(root, { recursive: true });
  for (let i = 0; i < 5; i++) {
    const dir = path.join(root, prefix + randomUUID());
    try {
      fs.mkdirSync(dir);
      return dir;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
  }
  throw Error("无法创建独立导入目录");
}
function removeOwned(dir, parent) {
  const resolved = path.resolve(dir), base = path.resolve(parent);
  if (path.dirname(resolved) !== base || !resolved.startsWith(base + path.sep)) throw Error("拒绝清理资料库之外的目录");
  fs.rmSync(resolved, { recursive: true, force: true });
}
async function verifiedOriginal(root, doc) {
  if (!doc || !/^[a-f0-9-]{36}$/.test(doc.id)) throw Error("无效的文献标识");
  const file = path.join(root, "library", doc.id, "original.pdf");
  if (!fs.existsSync(file)) throw Error("PDF 原文缺失。请重新导入相同 PDF 修复，已有笔记和解读会保留。");
  if (!validHash(pdfHash(doc)) || await fileHash(file) !== pdfHash(doc)) throw Error("归档 PDF 内容已发生变化，已停止使用。请把修改版作为新文献导入，或重新导入原 PDF 修复归档。");
  return file;
}
async function saveOriginalCopy(root, doc, target) {
  const original = await verifiedOriginal(root, doc), base = path.resolve(target), library = path.resolve(root, "library");
  if (base === library || base.startsWith(library + path.sep)) throw Error("请将原文副本保存在文献库之外，避免修改归档文件");
  const ext = path.extname(base).toLowerCase() === ".pdf" ? ".pdf" : "", stem = ext ? base.slice(0, -4) : base;
  for (let i = 0; i < 1e4; i++) {
    const file = stem + (i ? "_" + (i + 1) : "") + ".pdf";
    try {
      fs.copyFileSync(original, file, fs.constants.COPYFILE_EXCL);
      if (await fileHash(file) !== pdfHash(doc)) throw Error("导出的副本校验失败，原始归档保持不变");
      return file;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
  }
  throw Error("同名副本过多，请选择其他名称");
}
class LibraryImport {
  constructor({ root, store, worker, onEvent = () => {
  }, beforeRepair = async () => {
  } }) {
    Object.assign(this, { root, store, worker, emit: onEvent, beforeRepair });
  }
  async collect(paths) {
    const files = [], errors = [], seen = /* @__PURE__ */ new Set();
    const visit = (p) => {
      try {
        const stat = fs.lstatSync(p);
        if (stat.isSymbolicLink()) return;
        if (stat.isDirectory()) {
          for (const name of fs.readdirSync(p)) visit(path.join(p, name));
        } else if (/\.pdf$/i.test(p)) {
          const absolute = path.resolve(p), key = process.platform === "win32" ? absolute.toLowerCase() : absolute;
          if (!seen.has(key)) {
            seen.add(key);
            files.push(absolute);
          }
        }
      } catch (e) {
        errors.push({ name: path.basename(p), error: "无法读取：" + e.message });
      }
    };
    for (const p of paths) visit(p);
    return { files, errors };
  }
  async repair(doc, source, expected) {
    const dir = path.join(this.root, "library", doc.id), original = path.join(dir, "original.pdf");
    let originalRepaired = false, backup = false, assets = 0;
    const temp = ownedDir(path.join(this.root, "runtime"), "repair-");
    try {
      const good = fs.existsSync(original) && await fileHash(original) === expected;
      if (!good) {
        await this.beforeRepair(doc.id);
        await this.worker({ op: "release", path: original });
        const staged = path.join(temp, "original.pdf");
        fs.copyFileSync(source, staged);
        if (await fileHash(staged) !== expected) throw Error("源 PDF 在导入过程中发生变化，请重试");
        if (fs.existsSync(original)) {
          const recovery = path.join(this.root, "recovery", doc.id);
          fs.mkdirSync(recovery, { recursive: true });
          fs.copyFileSync(original, path.join(recovery, "original-" + (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-") + "-" + randomUUID().slice(0, 8) + ".pdf"), fs.constants.COPYFILE_EXCL);
          backup = true;
        }
        fs.mkdirSync(dir, { recursive: true });
        fs.renameSync(staged, original);
        originalRepaired = true;
      }
      if (!fs.existsSync(path.join(dir, "extracted.json"))) {
        await this.worker({ op: "extract", path: original, out: temp });
        fs.copyFileSync(path.join(temp, "extracted.json"), path.join(dir, "extracted.json"));
        assets++;
      }
      for (const f of doc.figures) {
        if (!/^[A-Za-z0-9_.-]+\.png$/.test(f.image) || f.image.includes("..")) throw Error("图片附件命名无效");
        if (!fs.existsSync(path.join(dir, f.image))) {
          const out = path.join(temp, f.image);
          await this.worker({ op: "crop", path: original, page: f.page, rect: f.crop || [0, 0, 1, 1], out, scale: 2.5 });
          fs.copyFileSync(out, path.join(dir, f.image), fs.constants.COPYFILE_EXCL);
          assets++;
        }
      }
      return { original: originalRepaired, assets, backup };
    } finally {
      removeOwned(temp, path.join(this.root, "runtime"));
    }
  }
  async import(paths, folder = "") {
    const collected = await this.collect(paths), report = { added: [], duplicates: [], errors: collected.errors, sameName: [], possibleVersions: [] };
    for (let i = 0; i < collected.files.length; i++) {
      const file = collected.files[i], name = path.basename(file).normalize("NFC");
      this.emit({ type: "import", current: i + 1, total: collected.files.length, name });
      let dir = null, id = null;
      try {
        const hash = await fileHash(file), existing = this.store.findHash(hash);
        if (existing) {
          const doc2 = this.store.get(existing), repair = await this.repair(doc2, file, hash), latest = this.store.get(existing), provenance = fileProvenance(latest, { filename: name });
          if (JSON.stringify(latest.sourceFilenames || []) !== JSON.stringify(provenance.sourceFilenames) || latest.filename !== provenance.filename) this.store.put({ ...latest, ...provenance });
          report.duplicates.push({ name, id: existing, title: latest.title, folder: latest.folder || "", deleted: !!latest.deleted, repair });
          continue;
        }
        dir = ownedDir(path.join(this.root, "library"), "");
        id = path.basename(dir);
        fs.copyFileSync(file, path.join(dir, "original.pdf"));
        if (await fileHash(path.join(dir, "original.pdf")) !== hash) throw Error("PDF 在导入过程中发生变化，请重新导入");
        const parsed = await this.worker({ op: "extract", path: path.join(dir, "original.pdf"), out: dir }), { pages, ...metadata } = parsed;
        const doc = { ...metadata, id, hash, filename: name, sourceFilenames: [name], added: (/* @__PURE__ */ new Date()).toISOString(), folder, tags: [], state: "未读", note: "", deleted: false, parentId: "" };
        if (!doc.title || doc.title === "original") doc.title = path.basename(name, ".pdf");
        const current = this.store.query("SELECT id,title,hash,json_extract(body,'$.filename') AS filename,json_extract(body,'$.sourceFilenames') AS aliases,json_extract(body,'$.doi') AS doi FROM documents WHERE deleted=0");
        const normalizeDOI = (v) => String(v || "").trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, "").toLowerCase();
        const sameName = current.filter((d) => sourceNames({ filename: d.filename, sourceFilenames: d.aliases ? JSON.parse(d.aliases) : [] }).some((n) => n.toLowerCase() === name.toLowerCase()));
        if (sameName.length) report.sameName.push({ id, name, existing: sameName.map((d) => ({ id: d.id, title: d.title })) });
        const doi = normalizeDOI(doc.doi), versions = doi ? current.filter((d) => normalizeDOI(d.doi) === doi) : [];
        if (versions.length) report.possibleVersions.push({ id, name, title: doc.title, existing: versions.map((d) => ({ id: d.id, title: d.title })) });
        this.store.put(doc, pages.map((p) => p.text).join("\n").slice(0, 5e5));
        // Explicit re-import re-enables this PDF for synchronization.
        this.store.db.run("DELETE FROM document_purges WHERE hash=?", [hash]);
        report.added.push(id);
        this.emit({ type: "library" });
      } catch (e) {
        report.errors.push({ name, error: e.message });
        if (dir && !this.store.query("SELECT id FROM documents WHERE id=?", [id]).length) removeOwned(dir, path.join(this.root, "library"));
      }
    }
    return report;
  }
}
module.exports = { pdfHash, sourceNames, fileProvenance, contentSignature, pdfExportName, verifiedOriginal, saveOriginalCopy, LibraryImport };
