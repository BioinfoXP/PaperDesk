const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

function atomicWrite(target, bytes) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = target + ".tmp";
  fs.writeFileSync(tmp, bytes);
  fs.renameSync(tmp, target);
}
function fileHash(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash("sha256");
    const s = fs.createReadStream(file);
    s.on("data", (d) => h.update(d));
    s.on("error", reject);
    s.on("end", () => resolve(h.digest("hex")));
  });
}
function safeName(s) {
  let name=Array.from(String(s||'阅读报告').normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g,'_').replace(/\s+/g,' ').trim().replace(/[. ]+$/,'')).slice(0,110).join('').replace(/[. ]+$/,'')||'阅读报告';
  if(/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name))name='_'+name;
  return name;
}
function escapeHtml(s) {
  return String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
}
function summaryText(s) {
  if (!s) return "";
  if (typeof s === "string") return s;
  return Object.entries(s)
    .map(([k, v]) => `## ${k}\n${summaryValue(v)}`)
    .join("\n\n");
}
function summaryValue(v) {
  if (typeof v === "string")
    return v.replace(/\\r\\n/g, "\n").replace(/\\n(?![a-z])/g, "\n");
  if (Array.isArray(v))
    return v
      .map((p) =>
        p && typeof p === "object"
          ? Object.entries(p)
              .map(([k, x]) => `${k}：${x}`)
              .join("\n")
          : String(p),
      )
      .join("\n\n");
  return JSON.stringify(v, null, 2);
}
function normalizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of tags) {
    if (typeof raw !== "string") continue;
    const clean = raw.replace(/[\x00-\x1f\x7f]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 50) break;
  }
  return out;
}
function parseTagsJson(rawJson, legacyTags) {
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      if (Array.isArray(parsed)) return parsed.filter((t) => typeof t === "string" && t.trim());
    } catch {}
  }
  return legacyTags ? String(legacyTags).split(" ").filter(Boolean) : [];
}
function figureAsset(root, id, file) {
  if (
    !/^[a-f0-9-]{36}$/.test(id) ||
    !/^[a-zA-Z0-9_.-]+\.(png|pdf|svg)$/.test(file)
  )
    throw Error("无效的文件路径");
  return path.join(root, "library", id, file);
}
class Store {
  constructor(root) {
    this.root = root;
    fs.mkdirSync(root, { recursive: true });
    this.file = path.join(root, "library.sqlite");
    this.native = new DatabaseSync(this.file);
    this.db = {
      prepare: (sql) => this.native.prepare(sql),
      run: (sql, params) =>
        params
          ? this.native.prepare(sql).run(...params)
          : this.native.exec(sql),
    };
    this.db.run(
      "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, hash TEXT UNIQUE, title TEXT, authors TEXT, year TEXT, folder TEXT, tags TEXT, state TEXT, deleted INTEGER DEFAULT 0, added TEXT, searchText TEXT, body TEXT); CREATE INDEX IF NOT EXISTS docs_folder ON documents(folder,deleted); CREATE INDEX IF NOT EXISTS docs_added ON documents(deleted,added DESC); CREATE TABLE IF NOT EXISTS preferences (key TEXT PRIMARY KEY, value TEXT); CREATE VIRTUAL TABLE IF NOT EXISTS document_text USING fts5(id UNINDEXED,text,tokenize='unicode61');",
    );
    this.db.run("CREATE TABLE IF NOT EXISTS document_purges (hash TEXT PRIMARY KEY, at INTEGER NOT NULL)");
    this.migrateColumns();
    if (!this.query("SELECT COUNT(*) AS n FROM document_text")[0].n)
      this.db.run(
        "INSERT INTO document_text(id,text) SELECT id,searchText FROM documents;",
      );
  }
  migrateColumns() {
    const existing = new Set(this.query("PRAGMA table_info(documents)").map((c) => c.name));
    const additions = [
      ["figureCount", "INTEGER"],
      ["completedCount", "INTEGER"],
      ["favoriteCount", "INTEGER"],
      ["doi", "TEXT DEFAULT ''"],
      ["filename", "TEXT DEFAULT ''"],
      ["sourceFilenames", "TEXT DEFAULT '[]'"],
      ["parentId", "TEXT DEFAULT ''"],
      ["pageCount", "INTEGER DEFAULT 0"],
      ["scanned", "INTEGER DEFAULT 0"],
      ["syncConflict", "TEXT DEFAULT ''"],
      ["journal", "TEXT DEFAULT ''"],
      ["starred", "INTEGER DEFAULT 0"],
      ["annotationCount", "INTEGER"],
      ["hasNote", "INTEGER DEFAULT 0"],
      ["hasDraft", "INTEGER DEFAULT 0"],
      ["tagsJson", "TEXT"],
      ["updatedAt", "TEXT DEFAULT ''"],
      ["lastOpenedAt", "TEXT DEFAULT ''"],
      ["lastPdfPage", "INTEGER DEFAULT 1"],
    ];
    let added = false;
    for (const [col, def] of additions) {
      if (!existing.has(col)) {
        this.native.exec(`ALTER TABLE documents ADD COLUMN ${col} ${def}`);
        added = true;
      }
    }
    if (
      added ||
      this.query(
        "SELECT 1 AS n FROM documents WHERE figureCount IS NULL OR tagsJson IS NULL OR annotationCount IS NULL LIMIT 1",
      ).length
    ) {
      const rows = this.query(
        "SELECT id, body, added FROM documents WHERE figureCount IS NULL OR tagsJson IS NULL OR annotationCount IS NULL",
      );
      if (rows.length) {
        this.native.exec("BEGIN IMMEDIATE");
        try {
          const stmt = this.native.prepare(
            "UPDATE documents SET figureCount=?,completedCount=?,favoriteCount=?,doi=?,filename=?,sourceFilenames=?,parentId=?,pageCount=?,scanned=?,syncConflict=?,journal=?,starred=?,annotationCount=?,hasNote=?,hasDraft=?,tagsJson=?,updatedAt=CASE WHEN updatedAt='' THEN ? ELSE updatedAt END WHERE id=?",
          );
          for (const r of rows) {
            const d = JSON.parse(r.body);
            const figs = Array.isArray(d.figures) ? d.figures.filter((f) => !f.deleted) : [];
            const anns = Array.isArray(d.annotations) ? d.annotations : [];
            const tagsArr = normalizeTags(Array.isArray(d.tags) ? d.tags : []);
            const hasNote =
              (d.note && String(d.note).trim().length > 0) ||
              figs.some((f) => f.note && String(f.note).trim().length > 0)
                ? 1
                : 0;
            const hasDraft = figs.some((f) => !!f.analysisDraft) ? 1 : 0;
            stmt.run(
              figs.length,
              figs.filter((f) => f.summary).length,
              figs.filter((f) => f.favorite).length,
              d.doi || "",
              d.filename || "",
              JSON.stringify(d.sourceFilenames || []),
              d.parentId || "",
              d.pageCount || 0,
              d.scanned ? 1 : 0,
              d.syncConflict ? JSON.stringify(d.syncConflict) : "",
              d.journal || "",
              d.starred ? 1 : 0,
              anns.length,
              hasNote,
              hasDraft,
              JSON.stringify(tagsArr),
              d.updatedAt || d.added || r.added || "",
              r.id,
            );
          }
          this.native.exec("COMMIT");
        } catch (e) {
          this.native.exec("ROLLBACK");
          throw e;
        }
      }
    }
    this.native.exec(
      "CREATE INDEX IF NOT EXISTS docs_parent ON documents(parentId,deleted); CREATE INDEX IF NOT EXISTS docs_state ON documents(deleted,state); CREATE INDEX IF NOT EXISTS docs_starred ON documents(deleted,starred); CREATE INDEX IF NOT EXISTS docs_opened ON documents(deleted,lastOpenedAt DESC);",
    );
  }
  compact() {
    const sizeOf = () => {
      let total = 0;
      for (const suffix of ["", "-wal", "-shm"]) {
        try {
          total += fs.statSync(this.file + suffix).size;
        } catch {}
      }
      return total;
    };
    const beforeBytes = sizeOf();
    try {
      this.native.exec("INSERT INTO document_text(document_text) VALUES('optimize')");
    } catch {}
    this.native.exec("PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE)");
    const afterBytes = sizeOf();
    return { beforeBytes, afterBytes, reclaimedBytes: Math.max(0, beforeBytes - afterBytes) };
  }
  flush() {
    this.native.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  }
  close() {
    this.flush();
    this.native.close();
  }
  query(sql, params = []) {
    return this.db
      .prepare(sql)
      .all(...params)
      .map((r) => ({ ...r }));
  }

  list({
    query = "",
    folder = "",
    tag = "",
    tags = [],
    trash = false,
    filter = "",
    sort = "",
    offset = 0,
    limit = 120,
  } = {}) {
    const clauses = ["deleted=?"];
    const p = [trash ? 1 : 0];
    if (query.trim()) {
      const match = query
        .trim()
        .split(/\s+/)
        .filter((t) => /[\p{L}\p{N}]/u.test(t))
        .slice(0, 10)
        .map((t) => '"' + t.replace(/"/g, '""') + '"*')
        .join(" AND ");
      clauses.push(
        "(" +
          (match
            ? "id IN (SELECT id FROM document_text WHERE document_text MATCH ?) OR "
            : "") +
          "title LIKE ? OR authors LIKE ? OR journal LIKE ? OR tags LIKE ? OR tagsJson LIKE ? OR folder LIKE ? OR doi LIKE ? OR filename LIKE ? OR sourceFilenames LIKE ?)",
      );
      p.push(
        ...(match ? [match] : []),
        ...Array(9).fill("%" + query + "%"),
      );
    }
    if (folder) {
      clauses.push("(folder=? OR substr(folder,1,length(?)+1)=? || '/')");
      p.push(folder, folder, folder);
    }
    const tagList = [
      ...new Set(
        [...(Array.isArray(tags) ? tags : []), ...(tag ? [tag] : [])]
          .map((t) => String(t || "").trim())
          .filter(Boolean),
      ),
    ];
    for (const t of tagList) {
      clauses.push(
        "EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(tagsJson) THEN tagsJson ELSE '[]' END) WHERE value=?)",
      );
      p.push(t);
    }
    if (filter === "unread") {
      clauses.push("state=?");
      p.push("未读");
    } else if (filter === "reading") {
      clauses.push("state=?");
      p.push("在读");
    } else if (filter === "done") {
      clauses.push("state=?");
      p.push("已读");
    } else if (filter === "starred") {
      clauses.push("starred=1");
    } else if (filter === "unclassified") {
      clauses.push("folder=''");
    } else if (filter === "annotated") {
      clauses.push("(annotationCount>0 OR hasNote=1)");
    } else if (filter === "incomplete") {
      clauses.push("(hasDraft=1 OR (figureCount>0 AND completedCount<figureCount))");
    } else if (filter === "recent") {
      clauses.push("lastOpenedAt<>''");
    }
    const effectiveSort = sort || (filter === "recent" ? "recent_desc" : "added_desc");
    const orderByMap = {
      added_desc: "added DESC",
      added_asc: "added ASC",
      recent_desc: "CASE WHEN lastOpenedAt<>'' THEN lastOpenedAt ELSE added END DESC",
      updated_desc: "CASE WHEN updatedAt<>'' THEN updatedAt ELSE added END DESC",
      year_desc: "CASE WHEN year='' THEN 1 ELSE 0 END ASC, CAST(NULLIF(year,'') AS INTEGER) DESC, added DESC",
      year_asc: "CASE WHEN year='' THEN 1 ELSE 0 END ASC, CAST(NULLIF(year,'') AS INTEGER) ASC, added DESC",
      title_asc: "LOWER(title) ASC, added DESC",
      progress_desc: "CASE WHEN figureCount>0 THEN CAST(completedCount AS REAL)/figureCount ELSE -1 END DESC, completedCount DESC, added DESC",
    };
    const orderBy = orderByMap[effectiveSort] || "added DESC";
    const where = clauses.join(" AND ");
    const count = this.query(
      "SELECT COUNT(*) AS n FROM documents WHERE " + where,
      p,
    )[0].n;
    const rows = this.query(
      "SELECT id,hash,title,authors,year,journal,folder,tags,tagsJson,state,starred,deleted,added,updatedAt,lastOpenedAt,figureCount,completedCount,favoriteCount,annotationCount,hasNote,hasDraft,doi,filename,sourceFilenames,parentId,pageCount,scanned,syncConflict FROM documents WHERE " +
        where +
        " ORDER BY " +
        orderBy +
        " LIMIT ? OFFSET ?",
      [
        ...p,
        Math.min(500, Math.max(1, Number(limit))),
        Math.max(0, Number(offset)),
      ],
    );
    const supMap = new Map(
      this.query(
        "SELECT parentId, COUNT(*) AS n FROM documents WHERE deleted=0 AND parentId<>'' GROUP BY parentId",
      ).map((r) => [r.parentId, r.n]),
    );
    return {
      total: count,
      items: rows.map((r) => {
        let sourceFilenames = [];
        try {
          sourceFilenames = JSON.parse(r.sourceFilenames || "[]");
        } catch {}
        let syncConflict;
        try {
          syncConflict = r.syncConflict ? JSON.parse(r.syncConflict) : undefined;
        } catch {}
        return {
          id: r.id,
          hash: r.hash,
          title: r.title,
          authors: r.authors || "",
          year: r.year || "",
          journal: r.journal || "",
          doi: r.doi || "",
          filename: r.filename || "",
          sourceFilenames,
          folder: r.folder || "",
          tags: parseTagsJson(r.tagsJson, r.tags),
          state: r.state,
          starred: !!r.starred,
          deleted: !!r.deleted,
          added: r.added,
          updatedAt: r.updatedAt || r.added || "",
          lastOpenedAt: r.lastOpenedAt || "",
          parentId: r.parentId || "",
          supplementCount: supMap.get(r.id) || 0,
          pageCount: r.pageCount || 0,
          scanned: !!r.scanned,
          ...(syncConflict ? { syncConflict } : {}),
          figures: undefined,
          note: undefined,
          figureCount: r.figureCount || 0,
          completedCount: r.completedCount || 0,
          favoriteCount: r.favoriteCount || 0,
          annotationCount: r.annotationCount || 0,
          hasNote: !!r.hasNote,
          hasDraft: !!r.hasDraft,
        };
      }),
    };
  }
  get(id) {
    const r = this.query("SELECT body FROM documents WHERE id=?", [id])[0];
    if (!r) throw Error("文献不存在");
    return JSON.parse(r.body);
  }
  findHash(hash) {
    return this.query("SELECT id FROM documents WHERE hash=?", [hash])[0]?.id;
  }
  isPurged(hash) {
    return !!this.query("SELECT 1 FROM document_purges WHERE hash=?", [hash]).length;
  }
  put(d, searchText) {
    const isNew = !this.query("SELECT id FROM documents WHERE id=?", [d.id])
      .length;
    const cleanTags = normalizeTags(Array.isArray(d.tags) ? d.tags : []);
    d.tags = cleanTags;
    const nowIso = new Date().toISOString();
    const updatedAt = d.updatedAt || nowIso;
    this.native.exec("BEGIN IMMEDIATE");
    try {
      const figs = Array.isArray(d.figures) ? d.figures.filter((f) => !f.deleted) : [];
      const anns = Array.isArray(d.annotations) ? d.annotations : [];
      const hasNote =
        (d.note && String(d.note).trim().length > 0) ||
        figs.some((f) => f.note && String(f.note).trim().length > 0)
          ? 1
          : 0;
      const hasDraft = figs.some((f) => !!f.analysisDraft) ? 1 : 0;
      this.db.run(
        "INSERT INTO documents(id,hash,title,authors,year,journal,folder,tags,tagsJson,state,starred,deleted,added,updatedAt,lastOpenedAt,searchText,body,figureCount,completedCount,favoriteCount,annotationCount,hasNote,hasDraft,doi,filename,sourceFilenames,parentId,pageCount,scanned,syncConflict) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,authors=excluded.authors,year=excluded.year,journal=excluded.journal,folder=excluded.folder,tags=excluded.tags,tagsJson=excluded.tagsJson,state=excluded.state,starred=excluded.starred,deleted=excluded.deleted,updatedAt=excluded.updatedAt,body=excluded.body,figureCount=excluded.figureCount,completedCount=excluded.completedCount,favoriteCount=excluded.favoriteCount,annotationCount=excluded.annotationCount,hasNote=excluded.hasNote,hasDraft=excluded.hasDraft,doi=excluded.doi,filename=excluded.filename,sourceFilenames=excluded.sourceFilenames,parentId=excluded.parentId,pageCount=excluded.pageCount,scanned=excluded.scanned,syncConflict=excluded.syncConflict",
        [
          d.id,
          d.hash,
          d.title,
          d.authors || "",
          d.year || "",
          d.journal || "",
          d.folder || "",
          cleanTags.join(" "),
          JSON.stringify(cleanTags),
          d.state,
          d.starred ? 1 : 0,
          d.deleted ? 1 : 0,
          d.added,
          updatedAt,
          d.lastOpenedAt || "",
          searchText || [d.title, d.authors, d.journal, d.doi].filter(Boolean).join(" "),
          JSON.stringify(d),
          figs.length,
          figs.filter((f) => f.summary).length,
          figs.filter((f) => f.favorite).length,
          anns.length,
          hasNote,
          hasDraft,
          d.doi || "",
          d.filename || "",
          JSON.stringify(d.sourceFilenames || []),
          d.parentId || "",
          d.pageCount || 0,
          d.scanned ? 1 : 0,
          d.syncConflict ? JSON.stringify(d.syncConflict) : "",
        ],
      );
      if (isNew)
        this.db.run("INSERT INTO document_text(id,text) VALUES(?,?)", [
          d.id,
          searchText || [d.title, d.authors, d.journal, d.doi].filter(Boolean).join(" "),
        ]);
      else if (searchText !== undefined) {
        this.db.run("UPDATE documents SET searchText=? WHERE id=?", [
          searchText,
          d.id,
        ]);
        this.db.run("DELETE FROM document_text WHERE id=?", [d.id]);
        this.db.run("INSERT INTO document_text(id,text) VALUES(?,?)", [
          d.id,
          searchText,
        ]);
      }
      this.native.exec("COMMIT");
    } catch (e) {
      this.native.exec("ROLLBACK");
      throw e;
    }
    this.afterPut?.(d.id, { reloadBody: searchText !== undefined });
    return d;
  }
  touchOpened(id) {
    this.db.run("UPDATE documents SET lastOpenedAt=? WHERE id=?", [
      new Date().toISOString(),
      id,
    ]);
  }
  setLastPdfPage(id, page) {
    const p = Math.max(1, Math.floor(Number(page) || 1));
    this.db.run("UPDATE documents SET lastPdfPage=? WHERE id=?", [p, id]);
  }
  getLastPdfPage(id) {
    const r = this.query("SELECT lastPdfPage FROM documents WHERE id=?", [id])[0];
    return Math.max(1, Number(r?.lastPdfPage) || 1);
  }
  update(id, patch) {
    const d = this.get(id);
    for (const k of [
      "title",
      "authors",
      "year",
      "journal",
      "doi",
      "folder",
      "tags",
      "state",
      "starred",
      "note",
      "overview",
      "annotations",
      "deleted",
      "parentId",
    ])
      if (k in patch) d[k] = k === "tags" ? normalizeTags(patch[k]) : patch[k];
    d.updatedAt = new Date().toISOString();
    return this.put(d);
  }
  figure(id, figId, patch) {
    const d = this.get(id);
    const f = d.figures.find((x) => x.id === figId);
    if (!f) throw Error("Figure 不存在");
    Object.assign(f, patch);
    this.put(d);
    return f;
  }
  prefs() {
    return Object.fromEntries(
      this.query("SELECT * FROM preferences").map((r) => [
        r.key,
        JSON.parse(r.value),
      ]),
    );
  }
  pref(k, v) {
    this.db.run("INSERT OR REPLACE INTO preferences(key,value) VALUES(?,?)", [
      k,
      JSON.stringify(v),
    ]);
    this.flush();
  }
  stats() {
    const agg = this.query(
      `SELECT
        SUM(CASE WHEN deleted=0 THEN 1 ELSE 0 END) AS total,
        SUM(CASE WHEN deleted=1 THEN 1 ELSE 0 END) AS trash,
        SUM(CASE WHEN deleted=0 AND state='未读' THEN 1 ELSE 0 END) AS unread,
        SUM(CASE WHEN deleted=0 AND state='在读' THEN 1 ELSE 0 END) AS reading,
        SUM(CASE WHEN deleted=0 AND state='已读' THEN 1 ELSE 0 END) AS done,
        SUM(CASE WHEN deleted=0 AND starred=1 THEN 1 ELSE 0 END) AS starred,
        SUM(CASE WHEN deleted=0 AND folder='' THEN 1 ELSE 0 END) AS unclassified,
        SUM(CASE WHEN deleted=0 AND (annotationCount>0 OR hasNote=1) THEN 1 ELSE 0 END) AS annotated,
        SUM(CASE WHEN deleted=0 AND (hasDraft=1 OR (figureCount>0 AND completedCount<figureCount)) THEN 1 ELSE 0 END) AS incomplete
      FROM documents`,
    )[0] || {};
    const tagMap = new Map();
    for (const r of this.query(
      "SELECT tagsJson, tags FROM documents WHERE deleted=0",
    )) {
      for (const t of parseTagsJson(r.tagsJson, r.tags)) {
        tagMap.set(t, (tagMap.get(t) || 0) + 1);
      }
    }
    const tagCounts = [...tagMap.entries()]
      .map(([tag, n]) => ({ tag, n }))
      .sort((a, b) => b.n - a.n || a.tag.localeCompare(b.tag, "zh-CN"));
    return {
      total: agg.total || 0,
      trash: agg.trash || 0,
      unread: agg.unread || 0,
      reading: agg.reading || 0,
      done: agg.done || 0,
      starred: agg.starred || 0,
      unclassified: agg.unclassified || 0,
      annotated: agg.annotated || 0,
      incomplete: agg.incomplete || 0,
      folders: this.query(
        "SELECT folder,COUNT(*) AS n FROM documents WHERE deleted=0 AND folder<>'' GROUP BY folder ORDER BY folder",
      ),
      tags: [...tagMap.keys()].sort((a, b) => a.localeCompare(b, "zh-CN")),
      tagCounts,
    };
  }
}
module.exports = {
  Store,
  atomicWrite,
  fileHash,
  safeName,
  escapeHtml,
  summaryText,
  summaryValue,
  figureAsset,
  normalizeTags,
  parseTagsJson,
};
