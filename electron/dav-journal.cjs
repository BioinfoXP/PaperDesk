// Append-only index snapshots for WebDAV services without usable conditional writes.
// Each filename is the hash of immutable content; concurrent writers never share a destination.
const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { DOMParser } = require("@xmldom/xmldom"),
  { atomicWrite } = require("./core.cjs"),
  { folderPath } = require("./library-tools.cjs");
const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");
const validHash = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const MARKER = { version: 1, protocol: "journal-v1" };
function validateIndex(value) {
  if (
    value?.version !== 1 ||
    !value.documents ||
    typeof value.documents !== "object" ||
    Array.isArray(value.documents)
  )
    throw Error("远端同步格式不受支持");
  for (const [key, heads] of Object.entries(value.documents))
    if (
      !validHash(key) ||
      !Array.isArray(heads) ||
      heads.length > 100 ||
      heads.some((h) => !validHash(h))
    )
      throw Error("远端版本索引格式不正确");
  if (
    value.folders &&
    (typeof value.folders !== "object" ||
      Array.isArray(value.folders) ||
      Object.keys(value.folders).length > 10000)
  )
    throw Error("远端分类索引无效");
  for (const [name, record] of Object.entries(value.folders || {}))
    if (
      folderPath(name) !== name ||
      !record ||
      typeof record.deleted !== "boolean" ||
      !Number.isSafeInteger(record.updatedAt) ||
      record.updatedAt < 0
    )
      throw Error("远端分类记录无效");
  return value;
}
function mergeFolders(a, b) {
  const result = { ...a };
  for (const [name, value] of Object.entries(b || {}))
    if (
      !result[name] ||
      value.updatedAt > result[name].updatedAt ||
      (value.updatedAt === result[name].updatedAt && value.deleted)
    )
      result[name] = value;
  return result;
}
function canonicalIndex(value) {
  return {
    version: 1,
    documents: Object.fromEntries(
      Object.keys(value.documents)
        .sort()
        .map((k) => [k, [...new Set(value.documents[k])].sort()]),
    ),
    folders: Object.fromEntries(
      Object.keys(value.folders || {})
        .sort()
        .map((k) => [
          k,
          {
            deleted: !!value.folders[k].deleted,
            updatedAt: value.folders[k].updatedAt,
          },
        ]),
    ),
  };
}
class DavJournal {
  constructor(sync) {
    this.sync = sync;
  }
  cacheFile(kind, id) {
    return path.join(
      path.dirname(this.sync.stateFile()),
      "immutable-" + path.basename(this.sync.stateFile(), ".json"),
      kind,
      id + ".json",
    );
  }
  cached(kind, id) {
    try {
      const text = fs.readFileSync(this.cacheFile(kind, id), "utf8");
      if (hash(text) !== id) return null;
      return JSON.parse(text);
    } catch {
      return null;
    }
  }
  cache(kind, id, value) {
    const text = JSON.stringify(value);
    if (hash(text) !== id) throw Error("不可变同步记录校验失败");
    atomicWrite(this.cacheFile(kind, id), text);
  }
  async directory(relative = "journal/", { withSizes = false } = {}) {
    const url = this.sync.url(relative),
      propBody = withSizes
        ? '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/></d:prop></d:propfind>'
        : '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>',
      r = await this.sync.request(url, {
        method: "PROPFIND",
        headers: {
          Depth: "1",
          "Content-Type": "application/xml; charset=utf-8",
        },
        body: propBody,
      });
    if (!r.ok)
      throw Error(
        `此服务缺少可用 ETag，且无法列举同步目录（PROPFIND HTTP ${r.status}）。请检查 WebDAV 目录权限或服务兼容性；本地资料已保留。`,
      );
    const xml = await r.text();
    if (xml.length > 16000000 || /<!DOCTYPE|<!ENTITY/i.test(xml))
      throw Error("WebDAV 目录响应格式不受支持");
    const fail = () => {
        throw Error("WebDAV 返回了无效的目录列表");
      },
      doc = new DOMParser({
        errorHandler: { warning: fail, error: fail, fatalError: fail },
      }).parseFromString(xml, "text/xml");
    if (
      doc.documentElement?.localName !== "multistatus" ||
      doc.documentElement.namespaceURI !== "DAV:"
    )
      throw Error("WebDAV 没有返回标准目录列表");
    const base = new URL(url),
      prefix = decodeURIComponent(base.pathname).replace(/\/?$/, "/"),
      names = new Set(),
      sizes = new Map();
    for (const item of Array.from(
      doc.getElementsByTagNameNS("DAV:", "response"),
    )) {
      const href = item
        .getElementsByTagNameNS("DAV:", "href")[0]
        ?.textContent?.trim();
      if (!href) continue;
      let file;
      try {
        file = new URL(href, base);
      } catch {
        throw Error("WebDAV 目录路径无效");
      }
      if (file.origin !== base.origin || file.search || file.hash) continue;
      let pathname;
      try {
        pathname = decodeURIComponent(file.pathname);
      } catch {
        throw Error("WebDAV 目录路径编码无效");
      }
      if (!pathname.startsWith(prefix)) continue;
      const name = pathname.slice(prefix.length);
      if (!name || name.includes("/")) continue;
      const status = Array.from(item.childNodes).find(
        (n) =>
          n.nodeType === 1 &&
          n.localName === "status" &&
          n.namespaceURI === "DAV:",
      );
      if (status && !/HTTP\/\S+\s+2\d\d\b/.test(status.textContent))
        throw Error("WebDAV 同步目录包含无法访问的版本文件");
      names.add(name);
      if (withSizes) {
        let lenEl = item.getElementsByTagNameNS("DAV:", "getcontentlength")[0];
        if (!lenEl) {
          for (const el of Array.from(item.getElementsByTagName("*"))) {
            if (String(el.localName || el.nodeName || "").toLowerCase().endsWith("getcontentlength")) {
              lenEl = el;
              break;
            }
          }
        }
        const lenVal = lenEl ? Number(String(lenEl.textContent || "").trim()) : NaN;
        sizes.set(name, Number.isFinite(lenVal) && lenVal >= 0 ? lenVal : null);
      }
      if (names.size > 50000)
        throw Error("同步历史过多，请联系维护者整理历史后继续");
    }
    return withSizes ? sizes : [...names].sort();
  }
  async ensureDirectory() {
    const r = await this.sync.request(this.sync.url("journal/"), {
      method: "MKCOL",
    });
    await r.body?.cancel();
    if (![200, 201, 204, 405].includes(r.status))
      throw Error(`无法创建兼容同步目录（HTTP ${r.status}）`);
  }
  async activate() {
    await this.ensureDirectory();
    await this.directory();
    const r = await this.sync.request(this.sync.url("sync-protocol.json"), {
      method: "PUT",
      headers: { "Content-Type": "application/json", "If-None-Match": "*" },
      body: JSON.stringify(MARKER),
    });
    await r.body?.cancel();
    if (!r.ok && r.status !== 412)
      throw Error(`无法启用兼容同步模式（HTTP ${r.status}）`);
    const marker = await this.sync.json(this.sync.url("sync-protocol.json"), false, { retry404: true });
    this.validateMarker(marker.value);
  }
  validateMarker(value) {
    if (value?.version !== 1 || value.protocol !== "journal-v1")
      throw Error("远端同步协议版本不受支持，请更新所有设备上的 PaperDesk");
  }
  async record(id) {
    let value = this.cached("journal", id);
    if (!value) {
      const fetched = await this.sync.json(this.sync.url("journal/" + id + ".json"), true, { retry404: true });
      if (!fetched) return null;
      value = fetched.value;
      if (hash(JSON.stringify(value)) !== id)
        throw Error("远端同步日志校验失败，本地资料保持不变");
      validateIndex(value);
      this.cache("journal", id, value);
    }
    return validateIndex(value);
  }
  async view(legacy) {
    const names = (await this.directory()).filter((n) =>
        /^[a-f0-9]{64}\.json$/.test(n),
      ),
      value = { version: 1, documents: {}, folders: { ...legacy.folders } };
    const merge = (index) => {
      if (!index) return;
      for (const [key, heads] of Object.entries(index.documents))
        value.documents[key] = [
          ...new Set([...(value.documents[key] || []), ...heads]),
        ];
      value.folders = mergeFolders(value.folders, index.folders);
    };
    merge(legacy);
    // Immutable files are cached; only newly discovered snapshots need a network read.
    for (let i = 0; i < names.length; i += 4) {
      this.sync.controller?.signal.throwIfAborted();
      const records = await Promise.all(
        names.slice(i, i + 4).map((n) => this.record(n.slice(0, -5))),
      );
      records.forEach(merge);
    }
    // A temporarily stale directory listing must never roll this device back.
    for (const [key, entry] of Object.entries(this.sync.state?.entries || {}))
      if (validHash(entry.revision))
        value.documents[key] = [
          ...new Set([...(value.documents[key] || []), entry.revision]),
        ];
    const docEntries = Object.entries(value.documents);
    const resolveKey = async ([key, candidates]) => {
      // Fast-path: single candidate head needs only direct head validation — no need to walk
      // hundreds of historical ancestors over HTTP when there are no competing heads to prune!
      if (candidates.length === 1) {
        const rev = candidates[0];
        const commit = await this.sync.commit(rev, { allowMissing: true });
        if (!commit) {
          delete value.documents[key];
          return;
        }
        if (commit.key !== key) throw Error("同步日志引用了不匹配的文献版本");
        value.documents[key] = [rev];
        return;
      }
      const seen = new Set(),
        ancestors = new Set(),
        missing = new Set(),
        queue = [...candidates];
      while (queue.length) {
        this.sync.controller?.signal.throwIfAborted();
        const revision = queue.pop();
        if (seen.has(revision)) continue;
        seen.add(revision);
        if (seen.size > 100000) throw Error("同步版本链过长，请整理同步历史");
        const commit = await this.sync.commit(revision, { allowMissing: true });
        if (!commit) {
          // Historical ancestor or orphaned commit missing on remote (404): stop walking this branch
          // rather than blocking a new device from syncing valid current heads.
          missing.add(revision);
          continue;
        }
        if (commit.key !== key) throw Error("同步日志引用了不匹配的文献版本");
        // Skip deep historical parent walks on ephemeral task snapshots unless direct parent is a candidate
        if (commit.kind === "task") {
          for (const parent of commit.parents) {
            ancestors.add(parent);
          }
          continue;
        }
        for (const parent of commit.parents) {
          ancestors.add(parent);
          if (!seen.has(parent)) queue.push(parent);
        }
      }
      const heads = candidates
        .filter((r) => !ancestors.has(r) && !missing.has(r))
        .sort();
      if (heads.length) value.documents[key] = heads;
      else delete value.documents[key];
      if (heads.length > 100)
        throw Error("同一篇文献存在过多冲突版本，请先处理冲突");
    };
    for (let i = 0; i < docEntries.length; i += 8) {
      this.sync.controller?.signal.throwIfAborted();
      await Promise.all(docEntries.slice(i, i + 8).map(resolveKey));
    }
    return { value, etag: null, protocol: "journal" };
  }
  async publish(value) {
    const canonical = canonicalIndex(value);
    validateIndex(canonical);
    const text = JSON.stringify(canonical),
      id = hash(text),
      url = this.sync.url("journal/" + id + ".json");
    const head = await this.sync.request(url, { method: "HEAD" });
    await head.body?.cancel();
    if (head.status !== 404 && !head.ok)
      throw Error(`检查同步日志失败（HTTP ${head.status}）`);
    if (!head.ok) {
      const r = await this.sync.request(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json", "If-None-Match": "*" },
        body: text,
      });
      await r.body?.cancel();
      if (!r.ok && r.status !== 412)
        throw Error(`提交同步日志失败（HTTP ${r.status}）`);
    }
    const stored = (await this.sync.json(url, false, { retry404: true })).value;
    if (hash(JSON.stringify(stored)) !== id)
      throw Error("同步日志写入校验失败，已保留本地资料");
    this.cache("journal", id, stored);
  }
}
module.exports = {
  DavJournal,
  validateIndex,
  strongETag: (value) =>
    typeof value === "string" && /^"[^"\r\n]*"$/.test(value),
};
