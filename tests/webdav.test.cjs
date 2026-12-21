const { test } = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  http = require("node:http"),
  crypto = require("node:crypto");
const { Store, fileHash } = require("../electron/core.cjs"),
  {
    WebDAVSync,
    encryptConfigBundle,
    decryptConfigBundle,
  } = require("../electron/webdav.cjs");
const { AI } = require("../electron/ai.cjs");
const { LibraryTools } = require("../electron/library-tools.cjs");
const { purgeDocument } = require('../electron/document-purge.cjs');
const safe = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s),
  decryptString: (b) => b.toString(),
};
async function server(options = {}) {
  const files = new Map(),
    dirs = new Set();
  let failManifest = 0;
  let hideJournalLists = 0;
  let failJournal = 0,
    etagMode = options.etag || "strong",
    conditional = options.conditional !== false;
  const listener = http.createServer((req, res) => {
    if (
      req.headers.authorization !==
      "Basic " +
        Buffer.from("test-user:synthetic-webdav-password").toString("base64")
    ) {
      res.writeHead(401);
      res.end();
      return;
    }
    const key = req.url;
    let chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const bytes = Buffer.concat(chunks),
        existing = files.get(key),
        etag = existing
          ? '"' +
            crypto.createHash("sha256").update(existing).digest("hex") +
            '"'
          : null;
      if (req.method === "MKCOL") {
        res.writeHead(dirs.has(key) ? 405 : 201);
        dirs.add(key);
        res.end();
        return;
      }
      if (req.method === "PUT") {
        if (/\/journal\/[a-f0-9]{64}\.json$/.test(key) && failJournal > 0) {
          failJournal--;
          res.writeHead(503);
          res.end();
          return;
        }
        if (key.endsWith("manifest.json") && failManifest > 0) {
          failManifest--;
          res.writeHead(503);
          res.end();
          return;
        }
        if (
          conditional &&
          ((req.headers["if-none-match"] === "*" && existing) ||
            (req.headers["if-match"] && req.headers["if-match"] !== etag))
        ) {
          res.writeHead(412);
          res.end();
          return;
        }
        files.set(key, bytes);
        res.writeHead(existing ? 204 : 201);
        res.end();
        return;
      }
      if (req.method === "DELETE") {
        files.delete(key);
        res.writeHead(204);
        res.end();
        return;
      }
      if (["GET", "HEAD"].includes(req.method)) {
        if (!existing) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, {
          ...(etagMode === "strong"
            ? { ETag: etag }
            : etagMode === "weak"
              ? { ETag: "W/" + etag }
              : {}),
          "Content-Length": existing.length,
        });
        res.end(req.method === "HEAD" ? undefined : existing);
        return;
      }
      if (req.method === "PROPFIND") {
        if (options.listing === false) {
          res.writeHead(405);
          res.end();
          return;
        }
        let names = [...new Set([...files.keys(), ...dirs])].filter(
          (n) =>
            n.startsWith(key) &&
            n !== key &&
            !n.slice(key.length).replace(/\/$/, "").includes("/"),
        );
        if (key.endsWith("/journal/") && hideJournalLists > 0) {
          hideJournalLists--;
          names = [];
        }
        const escape = (s) =>
          s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        res.writeHead(207, { "Content-Type": "application/xml" });
        res.end(
          '<?xml version="1.0"?><x:multistatus xmlns:x="DAV:">' +
            [key, ...names]
              .map(
                (n) =>
                  "<x:response><x:href>" +
                  escape(n) +
                  "</x:href><x:propstat><x:prop><x:resourcetype>" +
                  (dirs.has(n) ? "<x:collection/>" : "") +
                  "</x:resourcetype></x:prop><x:status>HTTP/1.1 200 OK</x:status></x:propstat></x:response>",
              )
              .join("") +
            "</x:multistatus>",
        );
        return;
      }
      res.writeHead(405);
      res.end();
    });
  });
  await new Promise((r) => listener.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${listener.address().port}/dav`,
    files,
    setMode: (value) => {
      if (value.etag) etagMode = value.etag;
      if ("conditional" in value) conditional = value.conditional;
    },
    failJournalOnce: () => {
      failJournal = 1;
    },
    hideJournalLists: (n) => {
      hideJournalLists = n;
    },
    failOnce: () => {
      failManifest = 1;
    },
    close: async () => {
      listener.closeAllConnections();
      await new Promise((r) => listener.close(r));
    },
  };
}
function device(root, url) {
  const store = new Store(root),
    sync = new WebDAVSync({ root, store, safeStorage: safe });
  sync.save({
    enabled: true,
    url,
    username: "test-user",
    password: "synthetic-webdav-password",
    remoteFolder: "PaperDesk",
    automatic: false,
  });
  return { store, sync };
}
test('WebDAV defaults and one-time migration use 30 minutes without changing custom intervals',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'paperdesk-default-sync-')),store=new Store(root);
 try{let sync=new WebDAVSync({root,store,safeStorage:safe});assert.equal(sync.config().intervalMinutes,30);
  store.pref('webdavIntervalV2',false);store.pref('webdav',{intervalMinutes:10});sync=new WebDAVSync({root,store,safeStorage:safe});assert.equal(sync.config().intervalMinutes,30);assert.equal(store.prefs().webdav.intervalMinutes,30);
  sync.save({intervalMinutes:10});sync=new WebDAVSync({root,store,safeStorage:safe});assert.equal(sync.config().intervalMinutes,10);
  store.pref('webdavIntervalV2',false);store.pref('webdav',{intervalMinutes:45});sync=new WebDAVSync({root,store,safeStorage:safe});assert.equal(sync.config().intervalMinutes,45);
 }finally{store.close();const resolved=path.resolve(root);assert.ok(resolved.startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(resolved,{recursive:true,force:true});}
});
async function addPaper(root, store) {
  const id = crypto.randomUUID(),
    dir = path.join(root, "library", id);
  fs.mkdirSync(dir, { recursive: true });
  const fixture = path.resolve("tests/output/fixture.pdf");
  fs.copyFileSync(fixture, path.join(dir, "original.pdf"));
  const { spawnSync } = require("node:child_process");
  const response = spawnSync("python", ["worker/pdf_worker.py"], {
    input: JSON.stringify({
      op: "extract",
      path: path.join(dir, "original.pdf"),
      out: dir,
    }),
    encoding: "utf8",
  });
  const r = JSON.parse(response.stdout);
  assert.equal(r.ok, true);
  const { pages, ...metadata } = r.result;
  const d = {
    ...metadata,
    id,
    hash: await fileHash(path.join(dir, "original.pdf")),
    filename: "fixture.pdf",
    folder: "课题A",
    tags: ["测试"],
    state: "未读",
    note: "初始笔记",
    deleted: false,
    added: new Date().toISOString(),
    parentId: "",
  };
  store.put(d, pages.map((p) => p.text).join("\n"));
  return d;
}
for(const etag of ['strong','none'])test('keeping the primary resolves a deletion conflict while preserving the other copy ('+etag+')',async()=>{
 const remote=await server({etag}),base=fs.mkdtempSync(path.join(os.tmpdir(),'paperdesk-keep-conflict-')),a=device(path.join(base,'A'),remote.url),b=device(path.join(base,'B'),remote.url);
 try{const paper=await addPaper(a.sync.root,a.store);await a.sync.sync();await b.sync.sync();const peer=b.sync.documents()[0];a.store.update(paper.id,{note:'primary note'});b.store.update(peer.id,{deleted:true,note:'deleted copy note'});await a.sync.sync();await b.sync.sync();await a.sync.sync();
  const conflict=a.sync.documents().find(d=>d.syncConflict&&!d.syncConflict.resolved);assert.ok(conflict);const prior=a.sync.documents().find(d=>!d.syncConflict);const chosenNote=prior.note,otherNote=conflict.note;await a.sync.keepPrimary(conflict.id);await b.sync.sync();assert.equal(a.store.get(prior.id).note,chosenNote);assert.equal(a.store.get(conflict.id).note,otherNote);assert.equal(a.store.get(conflict.id).syncConflict.resolved,true);assert.equal(b.sync.documents().find(d=>!d.syncConflict).note,chosenNote);assert.equal((await a.sync.manifest()).value.documents[paper.hash].length,1);
 }finally{a.store.close();b.store.close();await remote.close();const resolved=path.resolve(base);assert.ok(resolved.startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(resolved,{recursive:true,force:true});}
});
for (const etag of ['strong','none']) test('locally purged papers do not silently return from WebDAV ('+etag+')', async()=>{
 const remote=await server({etag}),base=fs.mkdtempSync(path.join(os.tmpdir(),'paperdesk-purge-sync-')),a=device(path.join(base,'A'),remote.url),b=device(path.join(base,'B'),remote.url);
 try {
   const paper=await addPaper(a.sync.root,a.store);await a.sync.sync();await b.sync.sync();
   a.store.update(paper.id,{deleted:true});purgeDocument(a.sync.root,a.store,paper.id);
   await a.sync.sync();assert.equal(a.sync.documents().length,0);
   assert.equal(b.sync.documents().length,1);await b.sync.sync();await a.sync.sync();assert.equal(a.sync.documents().length,0);
   a.store.db.run('DELETE FROM document_purges WHERE hash=?',[paper.hash]);await a.sync.sync();assert.equal(a.sync.documents().length,1);
 } finally {a.store.close();b.store.close();await remote.close();const resolved=path.resolve(base);assert.ok(resolved.startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(resolved,{recursive:true,force:true});}
});
for(const etag of ['strong','none'])test('chat screenshots, answer versions and reversible message deletion survive sync ('+etag+')',async()=>{
 const remote=await server({etag}),root=fs.mkdtempSync(path.join(os.tmpdir(),'paperdesk-chat-sync-')),a=device(path.join(root,'A'),remote.url),b=device(path.join(root,'B'),remote.url);
 try{const paper=await addPaper(a.sync.root,a.store),dir=path.join(a.sync.root,'library',paper.id),hash=await fileHash(path.join(dir,paper.figures[0].image)),name='chat-'+hash+'.png';fs.copyFileSync(path.join(dir,paper.figures[0].image),path.join(dir,name));
  const messages=[{id:'question',role:'user',content:'What does this screenshot mean?',attachments:[{name}],deleted:true},{id:'answer',role:'assistant',content:'Latest answer',replyTo:'question',versions:[{content:'Previous response',status:'error',error:'interrupted'}],deleted:true}];a.store.figure(paper.id,paper.figures[0].id,{chat:messages,manual:true,deleted:true,deletedAt:'2026-11-01T00:00:00Z'});
  await a.sync.sync();await b.sync.sync();let other=b.sync.documents().find(d=>!d.syncConflict);assert.deepEqual(other.figures[0].chat,messages);assert.equal(other.figures[0].deleted,true);assert.equal(b.store.list().items[0].figureCount,1);assert.equal(await fileHash(path.join(b.sync.root,'library',other.id,name)),hash);
  b.store.figure(other.id,other.figures[0].id,{deleted:false,chat:messages.map(m=>({...m,deleted:false}))});await b.sync.sync();await a.sync.sync();assert.ok(a.store.get(paper.id).figures[0].chat.every(m=>!m.deleted));assert.equal(a.store.get(paper.id).figures[0].deleted,false);assert.equal(a.store.list().items[0].figureCount,2);
  const revision=a.sync.state.entries[paper.hash].revision,value=structuredClone(await a.sync.commit(revision));value.doc.figures[0].chat[0].attachments=[{name:'chat-'+'f'.repeat(64)+'.png'}];value.signature=crypto.createHash('sha256').update(JSON.stringify({doc:value.doc,files:value.files})).digest('hex');const bad=crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');remote.files.set('/dav/PaperDesk/v1/commits/'+bad+'.json',Buffer.from(JSON.stringify(value)));await assert.rejects(()=>a.sync.commit(bad),/校验失败/);
  a.store.figure(paper.id,paper.figures[0].id,{chat:[{role:'user',content:'bad path',attachments:[{name:'../escape.png'}]}]});await assert.rejects(()=>a.sync.sync(),/格式无效/);
  a.store.figure(paper.id,paper.figures[0].id,{chat:messages});fs.appendFileSync(path.join(dir,name),'modified');await assert.rejects(()=>a.sync.sync(),/对话图片校验失败/);
 }finally{a.store.close();b.store.close();await remote.close();const resolved=path.resolve(root);assert.ok(resolved.startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(resolved,{recursive:true,force:true});}
});
for(const etag of ['strong','none']) test('renamed identical PDFs converge without conflicts; distinct same-name bytes stay separate ('+etag+')',async()=>{
 const remote=await server({etag}),base=fs.mkdtempSync(path.join(os.tmpdir(),'paperdesk-duplicate-sync-')),a=device(path.join(base,'A'),remote.url),b=device(path.join(base,'B'),remote.url);
 try{
  const da=await addPaper(a.sync.root,a.store),db=await addPaper(b.sync.root,b.store);
  a.store.put({...da,filename:'A renamed.pdf',sourceFilenames:['A renamed.pdf']});b.store.put({...db,filename:'B renamed.pdf',sourceFilenames:['B renamed.pdf']});
  await Promise.all([a.sync.sync(),b.sync.sync()]);await a.sync.sync();await b.sync.sync();await a.sync.sync();
  for(const d of [a,b]){const all=d.sync.documents();assert.equal(all.length,1);assert.equal(all[0].syncConflict,undefined);assert.deepEqual(all[0].sourceFilenames,['A renamed.pdf','B renamed.pdf']);assert.equal(all[0].note,'初始笔记');}
  assert.equal((await a.sync.manifest()).value.documents[da.hash].length,1);
  // A third independent import with a different source name adopts existing ancestry.
  const c=device(path.join(base,'C'),remote.url);
  try{const dc=await addPaper(c.sync.root,c.store);c.store.put({...dc,filename:'C renamed.pdf',sourceFilenames:['C renamed.pdf']});assert.equal((await c.sync.sync()).conflicts,0);await a.sync.sync();await b.sync.sync();assert.equal(a.sync.documents().length,1);assert.equal(a.store.get(da.id).sourceFilenames.length,3);}finally{c.store.close();}
  const count=[...remote.files.keys()].filter(k=>k.includes('/objects/')).length;await a.sync.sync();assert.equal([...remote.files.keys()].filter(k=>k.includes('/objects/')).length,count);
  // A second content hash under the same source filename is a separate paper.
  const otherId=crypto.randomUUID(),otherDir=path.join(b.sync.root,'library',otherId);
  fs.cpSync(path.join(b.sync.root,'library',db.id),otherDir,{recursive:true});fs.appendFileSync(path.join(otherDir,'original.pdf'),'\n% new version');
  const otherHash=await fileHash(path.join(otherDir,'original.pdf'));b.store.put({...b.store.get(db.id),id:otherId,hash:otherHash});
  await b.sync.sync();await a.sync.sync();assert.equal(a.sync.documents().length,2);assert.ok(a.sync.documents().some(d=>d.hash===otherHash));assert.ok(a.sync.documents().every(d=>!d.syncConflict));
  const original=path.join(a.sync.root,'library',da.id,'original.pdf'),before=[...remote.files.keys()].filter(k=>k.includes('/commits/')).length;fs.appendFileSync(original,'\n% altered outside app');
  await assert.rejects(()=>a.sync.sync(),/归档 PDF 已被修改/);assert.equal([...remote.files.keys()].filter(k=>k.includes('/commits/')).length,before);assert.equal(a.store.get(da.id).note,'初始笔记');
 }finally{a.store.close();b.store.close();await remote.close();const resolved=path.resolve(base);assert.ok(resolved.startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(resolved,{recursive:true,force:true});}
});
test("two-device WebDAV roundtrip, concurrent notes, conflict adoption, failed publish retry and secret exclusion", async () => {
  const remote = await server(),
    base = fs.mkdtempSync(path.join(os.tmpdir(), "paperdesk-sync-")),
    a = device(path.join(base, "A"), remote.url),
    b = device(path.join(base, "B"), remote.url);
  try {
    const paper = await addPaper(a.sync.root, a.store),
      at = new LibraryTools({ root: a.sync.root, store: a.store, ai: {} }),
      bt = new LibraryTools({ root: b.sync.root, store: b.store, ai: {} });
    at.addFolder("课题A");
    at.addFolder("空目录/多级");
    a.store.figure(paper.id, paper.figures[0].id, {
      analysisDraft: {
        version: 1,
        key: "a".repeat(64),
        labels: ["A", "B"],
        panels: [{ 子图: "A", 观察结果: "跨设备保留的分段证据" }],
        overview: {},
        receivedChars: 500,
      },
      chat: [
        { id: "u1", role: "user", content: "跨设备图表提问" },
        { id: "a1", role: "assistant", content: "跨设备图表回答" },
      ],
    });
    a.store.update(paper.id, { state: "在读" });
    await a.sync.test();
    const upload = await a.sync.sync();
    assert.equal(upload.uploaded, 1);
    const originalRevision = a.sync.state.entries[paper.hash].revision;
    a.sync.state.entries[paper.hash].pending = true;
    a.sync.saveState();
    await a.sync.sync();
    assert.ok(
      JSON.parse(remote.files.get("/dav/PaperDesk/v1/manifest.json")).documents[
        paper.hash
      ].includes(originalRevision),
    );
    const download = await b.sync.sync();
    assert.equal(download.downloaded, 1);
    let bDoc = b.sync.documents().find((d) => !d.syncConflict);
    assert.equal(bDoc.note, "初始笔记");
    assert.equal(bDoc.figures.length, 2);
    assert.equal(
      await fileHash(
        path.join(b.sync.root, "library", bDoc.id, "original.pdf"),
      ),
      paper.hash,
    );
    assert.equal(bDoc.state, "在读");
    assert.equal(bDoc.figures[0].chat[1].content, "跨设备图表回答");
    assert.equal(
      bDoc.figures[0].analysisDraft.panels[0].观察结果,
      "跨设备保留的分段证据",
    );
    assert.ok(bt.tree().some((f) => f.folder === "空目录/多级"));
    at.renameFolder("课题A", "研究/课题A");
    await a.sync.sync();
    await b.sync.sync();
    assert.equal(b.store.get(bDoc.id).folder, "研究/课题A");
    assert.equal(b.store.prefs().folderRecords["课题A"].deleted, true);
    b.store.update(bDoc.id, { note: "设备 B 修改", tags: ["RNA"] });
    await b.sync.sync();
    await a.sync.sync();
    assert.equal(a.store.get(paper.id).note, "设备 B 修改");
    assert.equal((await a.sync.sync()).uploaded, 0);
    a.store.update(paper.id, { note: "并发笔记 A" });
    b.store.update(bDoc.id, { note: "并发笔记 B" });
    a.store.figure(paper.id, paper.figures[0].id, {
      chat: [{ role: "user", content: "并发对话 A" }],
    });
    b.store.figure(bDoc.id, bDoc.figures[0].id, {
      chat: [{ role: "user", content: "并发对话 B" }],
    });
    at.addFolder("设备A/空文件夹");
    bt.addFolder("设备B/空文件夹");
    await Promise.all([a.sync.sync(), b.sync.sync()]);
    await a.sync.sync();
    await b.sync.sync();
    for (const d of [a, b]) {
      const notes = d.sync.documents().map((x) => x.note);
      assert.ok(notes.includes("并发笔记 A") && notes.includes("并发笔记 B"));
    }
    for (const d of [a, b]) {
      const chats = d.sync
        .documents()
        .map((x) => x.figures[0].chat?.[0]?.content);
      assert.ok(chats.includes("并发对话 A") && chats.includes("并发对话 B"));
      assert.equal(
        d.store.prefs().folderRecords["设备A/空文件夹"].deleted,
        false,
      );
      assert.equal(
        d.store.prefs().folderRecords["设备B/空文件夹"].deleted,
        false,
      );
    }
    const conflict = a.sync
      .documents()
      .find((d) => d.syncConflict && !d.syncConflict.resolved);
    assert.ok(conflict);
    await a.sync.adopt(conflict.id);
    await b.sync.sync();
    assert.equal(
      b.sync.documents().find((d) => !d.syncConflict).note,
      "并发笔记 B",
    );
    a.store.update(paper.id, { note: "重试后保留的笔记" });
    remote.failOnce();
    await assert.rejects(() => a.sync.sync());
    await a.sync.sync();
    await b.sync.sync();
    assert.equal(
      b.sync.documents().find((d) => !d.syncConflict).note,
      "重试后保留的笔记",
    );
    at.removeFolder("研究");
    await a.sync.sync();
    await b.sync.sync();
    assert.equal(b.store.get(bDoc.id).folder, "");
    assert.equal(b.store.prefs().folderRecords["研究/课题A"].deleted, true);
    const stateFile = a.sync.stateFile(),
      validState = fs.readFileSync(stateFile);
    fs.writeFileSync(stateFile, "malformed-local-state");
    await assert.rejects(() => a.sync.sync(), /本机同步记录无法读取/);
    assert.equal(a.sync.busy, false);
    assert.equal(fs.readFileSync(stateFile, "utf8"), "malformed-local-state");
    fs.writeFileSync(stateFile, validState);
    a.store.update(paper.id, { deleted: true });
    await a.sync.sync();
    await b.sync.sync();
    assert.equal(b.sync.documents().find((d) => !d.syncConflict).deleted, true);
    const content = [...remote.files.entries()]
      .filter(([name]) => name.endsWith(".json"))
      .map(([, data]) => data.toString())
      .join("\n");
    assert.ok(!content.includes("synthetic-webdav-password"));
    assert.ok(
      ![...remote.files.keys()].some((k) =>
        /credentials|Local%20State|api-key/.test(k),
      ),
    );
  } finally {
    a.store.close();
    b.store.close();
    await remote.close();
    fs.rmSync(base, { recursive: true, force: true });
  }
});

for (const etag of ["none", "weak"])
  test(
    "append-only journal preserves concurrent edits without strong ETag (" +
      etag +
      ")",
    async () => {
      const remote = await server(),
        base = fs.mkdtempSync(path.join(os.tmpdir(), "paperdesk-no-etag-")),
        a = device(path.join(base, "A"), remote.url),
        b = device(path.join(base, "B"), remote.url);
      try {
        const paper = await addPaper(a.sync.root, a.store);
        await a.sync.sync();
        const legacyPath = "/dav/PaperDesk/v1/manifest.json",
          legacy = remote.files.get(legacyPath).toString();
        remote.setMode({ etag, conditional: false });
        const capabilities = await b.sync.test();
        assert.equal(capabilities.protocol, "journal");
        await b.sync.sync();
        let peer = b.sync.documents().find((d) => !d.syncConflict);
        assert.equal(peer.note, "初始笔记");
        a.store.update(paper.id, { note: "无ETag并发 A" });
        b.store.update(peer.id, { note: "无ETag并发 B" });
        await Promise.all([a.sync.sync(), b.sync.sync()]);
        await a.sync.sync();
        await b.sync.sync();
        for (const d of [a, b]) {
          const notes = d.sync.documents().map((p) => p.note);
          assert.ok(
            notes.includes("无ETag并发 A") && notes.includes("无ETag并发 B"),
          );
        }
        const conflict = a.sync
          .documents()
          .find((d) => d.syncConflict && !d.syncConflict.resolved);
        await a.sync.adopt(conflict.id);
        await b.sync.sync();
        assert.equal(
          b.sync.documents().find((d) => !d.syncConflict).note,
          "无ETag并发 B",
        );
        a.store.update(paper.id, { note: "日志写入失败后重试" });
        remote.failJournalOnce();
        await assert.rejects(() => a.sync.sync());
        assert.equal(a.store.get(paper.id).note, "日志写入失败后重试");
        await a.sync.sync();
        await b.sync.sync();
        assert.equal(
          b.sync.documents().find((d) => !d.syncConflict).note,
          "日志写入失败后重试",
        );
        a.store.update(paper.id, { note: "目录缓存延迟时保留最新修改" });
        remote.hideJournalLists(3);
        await a.sync.sync();
        assert.equal(a.store.get(paper.id).note, "目录缓存延迟时保留最新修改");
        await b.sync.sync();
        assert.equal(
          b.sync.documents().find((d) => !d.syncConflict).note,
          "目录缓存延迟时保留最新修改",
        );
        const journals = () =>
          [...remote.files.keys()].filter((k) =>
            /\/journal\/[a-f0-9]{64}\.json$/.test(k),
          );
        const count = journals().length;
        await a.sync.sync();
        await a.sync.sync();
        assert.equal(journals().length, count);
        assert.equal(remote.files.get(legacyPath).toString(), legacy);
        assert.ok(remote.files.has("/dav/PaperDesk/v1/sync-protocol.json"));
        const json = [...remote.files.entries()]
          .filter(([n]) => n.endsWith(".json"))
          .map(([, v]) => v.toString())
          .join("\n");
        assert.ok(!json.includes("synthetic-webdav-password"));
      } finally {
        a.store.close();
        b.store.close();
        await remote.close();
        fs.rmSync(base, { recursive: true, force: true });
      }
    },
  );
test("connection test detects ignored If-Match; missing ETag plus unsupported listing fails before publishing", async () => {
  const remote = await server({ conditional: false }),
    root = fs.mkdtempSync(path.join(os.tmpdir(), "paperdesk-conditional-")),
    a = device(root, remote.url);
  try {
    assert.equal((await a.sync.test()).protocol, "journal");
    await addPaper(root, a.store);
    await a.sync.sync();
    assert.ok(!remote.files.has("/dav/PaperDesk/v1/manifest.json"));
    assert.equal(a.sync.status.protocol, "journal");
  } finally {
    a.store.close();
    await remote.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
  const unsupported = await server({ etag: "none", listing: false }),
    badRoot = fs.mkdtempSync(path.join(os.tmpdir(), "paperdesk-unsupported-")),
    b = device(badRoot, unsupported.url);
  try {
    await assert.rejects(() => b.sync.test(), /PROPFIND/);
    assert.equal(b.sync.busy, false);
    assert.ok(
      ![...unsupported.files.keys()].some(
        (n) => n.includes("/journal/") && n.endsWith(".json"),
      ),
    );
  } finally {
    b.store.close();
    await unsupported.close();
    fs.rmSync(badRoot, { recursive: true, force: true });
  }
});

test("new device sync succeeds in journal mode even when an ancient ancestor commit returns HTTP 404", async () => {
  const remote = await server({ etag: "none" }),
    base = fs.mkdtempSync(path.join(os.tmpdir(), "paperdesk-newdev-404-")),
    a = device(path.join(base, "a"), remote.url),
    b = device(path.join(base, "b"), remote.url);
  try {
    const paper = await addPaper(path.join(base, "a"), a.store);
    await a.sync.sync();
    const firstCommitPath = [...remote.files.keys()].find((k) => k.includes("/commits/") && k.endsWith(".json"));
    assert.ok(firstCommitPath);

    // Device A makes a second edit so v2 supersedes v1 in journal history
    a.store.update(paper.id, { note: "最新修订笔记 v2" });
    await a.sync.sync();

    // Simulate missing/pruned ancient commit v1 on the WebDAV server (returns HTTP 404)
    remote.files.delete(firstCommitPath);
    const journalCountBefore = [...remote.files.keys()].filter((k) => k.includes("/journal/")).length;

    // Brand-new Device B (empty local cache) must NOT fail with HTTP 404!
    const res = await b.sync.sync();
    assert.equal(res.downloaded, 1);
    assert.equal(b.sync.documents()[0].note, "最新修订笔记 v2");
    // Empty new device should also not publish a redundant empty journal snapshot
    const journalCountAfter = [...remote.files.keys()].filter((k) => k.includes("/journal/")).length;
    assert.equal(journalCountAfter, journalCountBefore);
  } finally {
    a.store.close();
    b.store.close();
    await remote.close();
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("WebDAV end-to-end encrypted config & API keys bundle syncs ready-to-use to a new device with zero plaintext leakage", async () => {
  const remote = await server({ etag: "strong" }),
    base = fs.mkdtempSync(path.join(os.tmpdir(), "paperdesk-config-sync-"));
  // Distinct per-device OS safeStorage prefixes to prove raw .bin files are NOT copied verbatim
  const makeSafe = (tag) => ({
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(tag + "::" + s, "utf8"),
    decryptString: (b) => {
      const txt = Buffer.from(b).toString("utf8");
      if (!txt.startsWith(tag + "::")) throw Error("wrong machine DPAPI key");
      return txt.slice(tag.length + 2);
    },
  });
  const rootA = path.join(base, "A"),
    rootB = path.join(base, "B");
  const storeA = new Store(rootA),
    storeB = new Store(rootB);
  const safeA = makeSafe("DEV-A"),
    safeB = makeSafe("DEV-B");
  const aiA = new AI(rootA, safeA, null, storeA),
    aiB = new AI(rootB, safeB, null, storeB);
  const eventsB = [];
  const syncA = new WebDAVSync({ root: rootA, store: storeA, safeStorage: safeA });
  const syncB = new WebDAVSync({
    root: rootB,
    store: storeB,
    safeStorage: safeB,
    onStatus: (e) => eventsB.push(e),
  });
  try {
    syncA.save({
      enabled: true,
      url: remote.url,
      username: "test-user",
      password: "synthetic-webdav-password",
      remoteFolder: "PaperDesk",
    });
    syncB.save({
      enabled: true,
      url: remote.url,
      username: "test-user",
      password: "synthetic-webdav-password",
      remoteFolder: "PaperDesk",
    });

    // Configure AI + 3 API keys + UI & updater prefs on Device A
    aiA.save({
      provider: "deepseek",
      deepseekBaseURL: "https://api.deepseek.com",
      deepseekApiKey: "sk-ds-secret-alpha-998877",
      apiKey: "sk-openai-secret-beta-665544",
      visionEnabled: true,
      visionProvider: "api",
      visionBaseURL: "https://vision.example.com/v1",
      visionApiKey: "sk-vision-secret-gamma-332211",
      visionModel: "qwen-vl-max",
      model: "deepseek-flash",
      fastModel: "deepseek-chat",
      deepseekReasoningEffort: "max",
      deepseekAutoVision: true,
      customInstructions: "Focus on single-cell tumor immunology",
    });
    storeA.pref("uiTheme", "dark");
    storeA.pref("uiFontScale", "1.12");
    storeA.pref("uiSummaryMode", "detailed");
    storeA.pref("autoEnrichMetadata", false);
    storeA.pref("updater", {
      autoCheck: true,
      autoDownload: true,
      useMirror: true,
      customMirror: "https://mirror.example.com/",
    });

    const resA = await syncA.sync();
    assert.equal(resA.configSync, "uploaded");

    // Verify zero plaintext leakage on WebDAV
    const rawBundle = remote.files.get("/dav/PaperDesk/v1/config-bundle.enc.json")?.toString("utf8");
    assert.ok(rawBundle, "encrypted config bundle must exist on WebDAV");
    for (const secret of [
      "sk-ds-secret-alpha-998877",
      "sk-openai-secret-beta-665544",
      "sk-vision-secret-gamma-332211",
      "synthetic-webdav-password",
      "deepseek-flash",
      "single-cell tumor immunology",
      "DEV-A::",
    ]) {
      assert.ok(!rawBundle.includes(secret), `WebDAV bundle must NOT leak plaintext: ${secret}`);
    }

    // Wrong password cannot decrypt
    assert.throws(
      () => decryptConfigBundle(JSON.parse(rawBundle), "test-user\0wrong-password\0paperdesk-config-v1"),
    );

    // Brand-new Device B syncs and becomes immediately ready to use
    const resB = await syncB.sync();
    assert.equal(resB.configSync, "downloaded");
    assert.ok(eventsB.some((e) => e.type === "configSynced" && e.action === "downloaded"));

    const cfgB = aiB.config();
    assert.equal(cfgB.provider, "deepseek");
    assert.equal(cfgB.model, "deepseek-flash");
    assert.equal(cfgB.fastModel, "deepseek-chat");
    assert.equal(cfgB.deepseekReasoningEffort, "max");
    assert.equal(cfgB.visionEnabled, true);
    assert.equal(cfgB.visionModel, "qwen-vl-max");
    assert.equal(cfgB.customInstructions, "Focus on single-cell tumor immunology");
    assert.equal(cfgB.hasDeepseekKey, true);
    assert.equal(cfgB.hasApiKey, true);
    assert.equal(cfgB.hasVisionKey, true);
    // Keys must be re-encrypted with Device B's own safeStorage and readable by AI.key()
    assert.equal(aiB.key("deepseek"), "sk-ds-secret-alpha-998877");
    assert.equal(aiB.key("api"), "sk-openai-secret-beta-665544");
    assert.equal(aiB.key("vision"), "sk-vision-secret-gamma-332211");
    assert.equal(storeB.prefs().uiTheme, "dark");
    assert.equal(storeB.prefs().uiFontScale, "1.12");
    assert.equal(storeB.prefs().uiSummaryMode, "detailed");
    assert.equal(storeB.prefs().autoEnrichMetadata, false);
    assert.equal(storeB.prefs().updater.customMirror, "https://mirror.example.com/");

    // Repeating sync with no changes is a no-op
    assert.equal((await syncB.sync()).configSync, "unchanged");

    // Device B updates model & key -> Device A pulls the newer config
    aiB.save({
      provider: "deepseek",
      model: "deepseek-v4-pro",
      deepseekApiKey: "sk-ds-rotated-key-2026",
    });
    assert.equal((await syncB.sync()).configSync, "uploaded");
    assert.equal((await syncA.sync()).configSync, "downloaded");
    assert.equal(aiA.config().model, "deepseek-v4-pro");
    assert.equal(aiA.key("deepseek"), "sk-ds-rotated-key-2026");

    // Opt-out disables config sync cleanly
    syncA.save({ syncConfig: false });
    aiA.save({ provider: "deepseek", model: "deepseek-local-only" });
    assert.equal((await syncA.sync()).configSync, "disabled");
    assert.equal((await syncB.sync()).configSync, "unchanged");
    assert.equal(aiB.config().model, "deepseek-v4-pro");

    // Tampered / wrong-password remote bundle: fresh device gets non-fatal configError, configured device re-encrypts
    const badEnvelope = encryptConfigBundle(
      { version: 1, updatedAt: Date.now() + 99999, ai: { provider: "deepseek" }, keys: {} },
      "other-secret",
    );
    remote.files.set("/dav/PaperDesk/v1/config-bundle.enc.json", Buffer.from(JSON.stringify(badEnvelope)));
    const rootC = path.join(base, "C"),
      storeC = new Store(rootC),
      syncC = new WebDAVSync({ root: rootC, store: storeC, safeStorage: makeSafe("DEV-C") });
    try {
      syncC.save({
        enabled: true,
        url: remote.url,
        username: "test-user",
        password: "synthetic-webdav-password",
        remoteFolder: "PaperDesk",
      });
      const resC = await syncC.sync();
      assert.equal(resC.configSync, "error");
      assert.match(resC.configError, /无法使用当前 WebDAV 密码解密/);
    } finally {
      storeC.close();
    }
    // Configured Device B automatically heals by re-encrypting with current password
    const healB = await syncB.sync();
    assert.equal(healB.configSync, "reencrypted");
  } finally {
    storeA.close();
    storeB.close();
    await remote.close();
    fs.rmSync(base, { recursive: true, force: true });
  }
});
