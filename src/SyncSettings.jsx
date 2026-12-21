import React, { useEffect, useState } from "react";
import "./workflow.css";
import { Cloud, Check, Loader2, RefreshCw, Square } from "lucide-react";
const api = window.paperdesk;
export function SyncSettings({ notify, onRefresh }) {
  const [config, setConfig] = useState(null),
    [status, setStatus] = useState({ status: "idle" }),
    [pending, setPending] = useState(false),
    [conflicts, setConflicts] = useState([]),
    [choice, setChoice] = useState(null),
    [comparison, setComparison] = useState(null),
    [error, setError] = useState("");
  const load = async () => {
    setConfig((c) => c || null);
    const [c, s, list] = await Promise.all([
      api.syncSettings(),
      api.syncStatus(),
      api.syncConflicts(),
    ]);
    setConfig({ ...c, password: "" });
    setStatus(s);
    setConflicts(list);
  };
  useEffect(() => {
    load().catch((e) => setError(e.message));
    return api.onEvent((e) => {
      if (e.type === "syncStatus") {
        setStatus(e);
        if (e.status === "done") api.syncConflicts().then(setConflicts);
      }
    });
  }, []);
  if (!config)
    return (
      <div className="settings-section">
        <h3>WebDAV 多设备同步</h3>
        <p>加载配置中…</p>
      </div>
    );
  const run = async (action, overrideConfig = null) => {
    setPending(true);
    setError("");
    try {
      const nextCfg = overrideConfig ? { ...config, ...overrideConfig } : config;
      const c = await api.saveSyncSettings(nextCfg);
      setConfig({ ...c, password: "" });
      const r = await action();
      await load();
      await onRefresh();
      return r;
    } catch (e) {
      const msg = e.message.replace(/^Error invoking remote method '[^']+': Error: /, "");
      setError(msg);
      notify?.(msg, true);
      return null;
    } finally {
      setPending(false);
    }
  };
  const running = pending || status.status === "running";
  const protocol = status.protocol || config.capability?.protocol;
  return (
    <div className="settings-section webdav-settings">
      <h3>
        <Cloud size={17} />
        WebDAV 多设备同步
      </h3>
      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={config.enabled}
          disabled={running}
          onChange={(e) =>
            setConfig((c) => ({ ...c, enabled: e.target.checked }))
          }
        />
        启用文献库同步（可选）
      </label>
      <p className="field-hint">
        同步原文、Figure 图片与对话、多级分类、阅读状态、笔记、写作稿件，以及端到端 AES-256-GCM 加密打包的 AI 模型与密钥配置（使用当前 WebDAV 密码派生密钥，云端零明文，新设备同步即用）。默认关闭，填好后先测试连接。
      </p>
      {protocol && (
        <div className="sync-protocol-hint">
          <strong>
            同步方式：
            {protocol === "journal"
              ? "兼容日志模式（不依赖 ETag）"
              : "标准模式（强 ETag 与条件写入）"}
          </strong>
          <p>
            {protocol === "journal"
              ? "每次修改追加独立版本，保留并发修改。所有设备请升级到 v0.4.4 或以上，旧版看不到兼容日志中的更新。"
              : "测试会同时验证文件读写及条件写入能力。检测到服务器不兼容时，会尝试兼容日志模式。"}
          </p>
        </div>
      )}
      <fieldset disabled={running}>
        <label>
          WebDAV 地址
          <input
            aria-label="WebDAV 地址"
            value={config.url}
            placeholder="https://你的服务地址/dav"
            onChange={(e) => setConfig((c) => ({ ...c, url: e.target.value }))}
          />
        </label>
        <div className="form-row">
          <label>
            用户名
            <input
              aria-label="WebDAV 用户名"
              autoComplete="off"
              value={config.username}
              onChange={(e) =>
                setConfig((c) => ({ ...c, username: e.target.value }))
              }
            />
          </label>
          <label>
            应用密码
            <input
              aria-label="WebDAV 应用密码"
              type="password"
              autoComplete="off"
              value={config.password}
              placeholder={
                config.hasPassword
                  ? "已加密保存；留空保留"
                  : "填写该设备的 WebDAV 密码"
              }
              onChange={(e) =>
                setConfig((c) => ({ ...c, password: e.target.value }))
              }
            />
          </label>
        </div>
        <label>
          远端同步目录
          <input
            value={config.remoteFolder}
            onChange={(e) =>
              setConfig((c) => ({ ...c, remoteFolder: e.target.value }))
            }
          />
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={config.syncConfig !== false}
            onChange={(e) =>
              setConfig((c) => ({ ...c, syncConfig: e.target.checked }))
            }
          />
          同步 AI 模型、API 密钥与界面偏好（端到端加密，新设备同步即用）
        </label>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={config.automatic}
            onChange={(e) =>
              setConfig((c) => ({ ...c, automatic: e.target.checked }))
            }
          />
          自动同步（程序打开期间）
        </label>
        {config.automatic && (
          <label>
            同步间隔（分钟）
            <input
              type="number"
              min="2"
              max="120"
              value={config.intervalMinutes}
              onChange={(e) =>
                setConfig((c) => ({
                  ...c,
                  intervalMinutes: Number(e.target.value),
                }))
              }
            />
          </label>
        )}
      </fieldset>
      <div className="settings-actions">
        <button
          className="secondary"
          disabled={running || !config.enabled || !config.url}
          onClick={() =>
            run(() => api.testSync()).then(
              (r) => r && notify("WebDAV 读写测试通过"),
            )
          }
        >
          测试读写连接
        </button>
        <button
          className="secondary"
          disabled={running}
          onClick={() =>
            run(async () => {
              notify("同步设置已保存");
              return true;
            })
          }
        >
          <Check size={14} />
          保存同步设置
        </button>
        <button
          className="primary"
          disabled={running || !config.enabled || !config.url}
          onClick={() => run(() => api.syncNow())}
        >
          <RefreshCw size={14} />
          立即同步
        </button>
      </div>
      {status.status !== "idle" && (
        <div className={"sync-status " + status.status} role="status">
          <strong>
            {status.status === "running" && (
              <Loader2 size={15} className="spin" />
            )}
            {status.stage}
          </strong>
          {status.total > 0 && (
            <>
              <progress value={status.completed || 0} max={status.total} />
              <span>
                {status.syncUnit === 'writing-revisions' ? '已核对历史版本 ' : ''}{status.completed || 0}/{status.total}
                {status.syncUnit === 'writing-revisions' ? ` · 本次新增上传 ${status.writingUploaded || 0} 条` : ''}
              </span>
            </>
          )}
          {status.current && <p>{status.current}</p>}
          {status.error && <p className="analysis-error">{status.error}</p>}
          {status.result && (
            <p>
              上传 {status.result.uploaded} · 接收 {status.result.downloaded}
              {status.result.merged > 0 ? ` · 自动合并 ${status.result.merged}` : ""} ·
              冲突 {status.result.conflicts}
              {status.result.configSync === "downloaded" && <><br/>AI 与密钥配置：已从云端解密并应用（同步即用）</>}
              {status.result.configSync === "uploaded" && <><br/>AI 与密钥配置：已端到端加密上传至 WebDAV</>}
              {status.result.configSync === "reencrypted" && <><br/>AI 与密钥配置：已使用当前 WebDAV 密码重新加密上传</>}
              {status.result.configError && <><br/>配置同步提示：{status.result.configError}</>}
              {status.result.writing&&<><br/>写作记录：上传版本 {status.result.writing.uploaded} · 接收 {status.result.writing.downloaded} · 冲突 {status.result.writing.conflicts}（在稿件历史中处理）</>}
              {status.result.writingError&&<><br/>写作同步提示：{status.result.writingError}</>}
              {status.result.changedDuringSync > 0
                ? " · 部分笔记在同步中修改，将在下次同步继续处理"
                : ""}
            </p>
          )}
          {status.status === "running" && (
            <button onClick={() => api.cancelSync()}>
              <Square size={13} />
              停止同步
            </button>
          )}
        </div>
      )}
      {error && error !== status.error && (
        <p className="inline-error">{error}</p>
      )}
      {config.lastSync && (
        <p className="field-hint">
          上次成功同步：{new Date(config.lastSync.at).toLocaleString("zh-CN")}
        </p>
      )}
      {!!conflicts.length && (
        <div className="sync-conflicts">
          <h4>同步冲突副本</h4>
          <p>
            两个版本都已保留。请先在文献库比较笔记和对话；位于回收站的版本可在回收站查看。选择后以所选版本继续同步，另一版本仍保留在本机，不会自动合并内容。
          </p>
          {conflicts.map((d) => (
            <div key={d.id} style={{display:'block'}}>
              <strong>{d.title}</strong>
              <p>当前文献：{d.primaryDeleted ? '回收站' : '文献库'} · {d.primaryChats} 条对话；冲突副本：{d.deleted ? '回收站' : '文献库'} · {d.conflictChats} 条对话{d.differentNotes ? `；${d.differentNotes} 张图的笔记不同` : ''}。</p>
              <div className="settings-actions">
                <button className="secondary" disabled={running || !d.primaryAvailable} onClick={async()=>{try {const [primary,other]=await Promise.all([api.get(d.primaryId),api.get(d.id)]);setComparison({id:d.id,primary,other});}catch(e){setError(e.message);}}}>比较笔记与对话</button>
                <button className="primary" disabled={running || !d.primaryAvailable} onClick={()=>{setError("");setChoice({item:d,kind:'merge'});}}>智能合并两个版本</button>
                <button className="secondary" disabled={running || !d.primaryAvailable} onClick={()=>{setError("");setChoice({item:d,kind:'primary'});}}>保留当前文献</button>
                <button className="secondary" disabled={running} onClick={()=>{setError("");setChoice({item:d,kind:'conflict'});}}>采用冲突副本</button>
              </div>
              {comparison?.id===d.id && <ConflictComparison primary={comparison.primary} other={comparison.other} onClose={()=>setComparison(null)}/>}
              {choice?.item.id===d.id && <div className="sync-conflict-confirm" role="alert">
                <p>
                  {choice.kind==='merge'
                    ? '智能合并将保留两个版本的全部 Figure、已完成的 AI 解读、全部对话记录与标签，并将有差异的笔记拼接保留（合并前版本仍会作为历史副本备份在本机），且文献保留在文献库中不进入回收站。'
                    : `确认以${choice.kind==='primary'?'当前文献':'冲突副本'}作为同步版本？${choice.kind==='conflict'&&d.deleted?'该副本位于回收站，采用后主文献也会进入回收站。':''}另一版本会保留在本机，内容不会自动合并。`}
                </p>
                {!config.enabled && (
                  <p className="field-hint">当前尚未勾选“启用文献库同步”：你可以选择“仅在本机解决”（下次开启同步再上传），或直接“启用同步并立即解决”。</p>
                )}
                <div className="confirm-actions">
                  <button className="secondary" disabled={running} onClick={()=>{setChoice(null);setError("");}}>取消</button>
                  {!config.enabled ? (
                    <>
                      <button
                        className="secondary"
                        disabled={running}
                        onClick={async()=>{
                          const fn = choice.kind==='merge'
                            ? ()=>api.mergeSyncConflict(d.id,{syncNow:false,keepInLibrary:true})
                            : choice.kind==='primary'
                              ? ()=>api.keepPrimarySyncConflict(d.id,{syncNow:false})
                              : ()=>api.adoptSyncConflict(d.id,{syncNow:false});
                          const r = await run(fn);
                          if(r){setChoice(null);notify('已在本机解决该冲突，下次开启同步时自动上传');}
                        }}
                      >
                        {running ? <><Loader2 size={14} className="spin"/>处理中…</> : '仅在本机解决'}
                      </button>
                      {config.url && (
                        <button
                          className="primary"
                          disabled={running}
                          onClick={async()=>{
                            const fn = choice.kind==='merge'
                              ? ()=>api.mergeSyncConflict(d.id,{syncNow:true,keepInLibrary:true})
                              : choice.kind==='primary'
                                ? ()=>api.keepPrimarySyncConflict(d.id,{syncNow:true})
                                : ()=>api.adoptSyncConflict(d.id,{syncNow:true});
                            const r = await run(fn, { enabled: true });
                            if(r){setChoice(null);notify('已启用同步并解决冲突');}
                          }}
                        >
                          {running ? <><Loader2 size={14} className="spin"/>同步中…</> : '启用同步并立即解决'}
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      className="primary"
                      disabled={running}
                      onClick={async()=>{
                        const fn = choice.kind==='merge'
                          ? ()=>api.mergeSyncConflict(d.id,{syncNow:true,keepInLibrary:true})
                          : choice.kind==='primary'
                            ? ()=>api.keepPrimarySyncConflict(d.id,{syncNow:true})
                            : ()=>api.adoptSyncConflict(d.id,{syncNow:true});
                        const r = await run(fn);
                        if(r){setChoice(null);notify(choice.kind==='merge'?'已智能合并两个版本并完成同步':'已选择同步版本并完成同步；另一版本仍保存在本机');}
                      }}
                    >
                      {running ? <><Loader2 size={14} className="spin"/>正在同步…</> : (choice.kind==='merge' ? '确认合并并同步' : '确认并同步')}
                    </button>
                  )}
                </div>
                {error && <p className="inline-error">{error}</p>}
              </div>}
            </div>
          ))}
        </div>
      )}
      <p className="field-hint">
        自动检测同步能力：支持强 ETag 时使用条件写入；缺少 ETag
        时使用追加版本日志，需服务支持 PROPFIND
        列举目录。冲突保留独立副本。连接测试会在指定目录创建并清理测试文件。
        写作项目使用独立的追加版本日志，需 PROPFIND；同一章节的冲突保留双方，在写作历史中比较恢复。
      </p>
    </div>
  );
}

function ConflictComparison({primary,other,onClose}) {
  const figures=[...new Map([...(primary.figures||[]),...(other.figures||[])].map(f=>[f.id,f.label])).entries()];
  const side=(doc,figureId)=>{
    const figure=doc.figures?.find(f=>f.id===figureId),messages=(figure?.chat||[]).filter(m=>!m.deleted);
    if(!figure)return <p>此版本没有这张图。</p>;
    return <><strong>图表笔记</strong><pre>{figure.note||'（空）'}</pre><details><summary>对话 · {messages.length} 条</summary>{messages.map((m,i)=><div className="conflict-message" key={m.id||i}><small>{m.role==='user'?'提问':'回答'}{m.attachments?.length?` · ${m.attachments.length} 张图片`:''}</small><pre>{m.content||'（无文字）'}</pre></div>)}</details></>;
  };
  return <div className="sync-comparison"><div className="sync-comparison-head"><strong>两个版本的笔记与对话</strong><button className="secondary" onClick={onClose}>收起比较</button></div><p>仅展示，选择同步版本前可先复制需要合并的内容。图片附件仍保留在各自版本。</p><details><summary>文章笔记</summary><div className="sync-compare-columns"><section><strong>当前文献</strong><pre>{primary.note||'（空）'}</pre></section><section><strong>冲突副本</strong><pre>{other.note||'（空）'}</pre></section></div></details>{figures.map(([id,label])=><details key={id}><summary>{label}</summary><div className="sync-compare-columns"><section><strong>当前文献</strong>{side(primary,id)}</section><section><strong>冲突副本</strong>{side(other,id)}</section></div></details>)}</div>;
}
