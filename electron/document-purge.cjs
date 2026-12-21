const fs = require('node:fs'), path = require('node:path');

function purgeDocument(root, store, id) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw Error('无效的文献标识');
  const doc = store.get(id);
  if (!doc.deleted) throw Error('请先将文献移入回收站');
  if (doc.syncConflict && !doc.syncConflict.resolved) throw Error('请先处理此文献的同步冲突');
  if (store.query("SELECT id FROM documents WHERE json_extract(body,'$.parentId')=? LIMIT 1", [id]).length)
    throw Error('该文献仍有关联的补充材料，请先解除关联');
  const rootReal = fs.realpathSync(root);
  const norm = p => process.platform === 'win32' ? p.toLowerCase() : p;
  const targets = ['library', 'drafts'].map(name => {
    const parent = path.resolve(root, name), target = path.resolve(parent, id);
    if (path.dirname(target) !== parent) throw Error('文献目录无效');
    if (fs.existsSync(target)) {
      const parentReal = fs.realpathSync(parent), actual = fs.realpathSync(target);
      if (!norm(parentReal).startsWith(norm(rootReal + path.sep)) || !norm(actual).startsWith(norm(parentReal + path.sep)) || fs.lstatSync(target).isSymbolicLink())
        throw Error('文献目录指向数据目录之外，已停止删除');
    }
    return target;
  });
  store.native.exec('BEGIN IMMEDIATE');
  try {
    store.db.run('INSERT OR REPLACE INTO document_purges(hash,at) VALUES(?,?)', [doc.hash, Date.now()]);
    store.db.run('DELETE FROM document_text WHERE id=?', [id]);
    if (store.query("SELECT name FROM sqlite_master WHERE name='search_sections'").length)
      store.db.run('DELETE FROM search_sections WHERE docId=?', [id]);
    store.db.run('DELETE FROM documents WHERE id=?', [id]);
    store.native.exec('COMMIT');
  } catch (error) { store.native.exec('ROLLBACK'); throw error; }
  const failures = [];
  for (const target of targets) try { fs.rmSync(target, { recursive: true, force: true }); } catch (error) { failures.push(error.message); }
  if (failures.length) throw Error('文献记录已删除，但部分文件未能清理：' + failures.join('；'));
  return true;
}
module.exports = { purgeDocument };
