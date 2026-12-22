const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { DavJournal, validateIndex, strongETag } = require("./dav-journal.cjs");
const { atomicWrite, fileHash } = require("./core.cjs");
const { pdfHash, fileProvenance, contentSignature } = require("./document-files.cjs");
const digest = (value) =>
  crypto.createHash("sha256").update(value).digest("hex");
const CONFIG_BUNDLE_AAD = Buffer.from("paperdesk-config-bundle-v1", "utf8");
const CONFIG_AI_FIELDS = [
  "provider",
  "baseURL",
  "deepseekBaseURL",
  "deepseekReasoningEffort",
  "deepseekAutoVision",
  "mode",
  "model",
  "fastModel",
  "visionEnabled",
  "visionProvider",
  "visionBaseURL",
  "visionMode",
  "visionModel",
  "customInstructions",
];
const CONFIG_KEY_FILES = [
  ["apiKey", "api-key.bin"],
  ["deepseekApiKey", "deepseek-key.bin"],
  ["visionApiKey", "vision-key.bin"],
];
const CONFIG_PREF_FIELDS = [
  "autoEnrichMetadata",
  "uiTheme",
  "uiFontScale",
  "uiSummaryMode",
];
const CONFIG_UPDATER_FIELDS = [
  "autoCheck",
  "autoDownload",
  "useMirror",
  "customMirror",
];
function configBundleSecret(username, password) {
  return `${String(username || "")}\0${String(password || "")}\0paperdesk-config-v1`;
}
function encryptConfigBundle(payload, secret) {
  if (!secret || typeof secret !== "string") throw Error("缺少配置加密密钥");
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(secret, salt, 32, { N: 16384, r: 8, p: 1 });
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(CONFIG_BUNDLE_AAD);
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    version: 1,
    format: "paperdesk-config-bundle",
    cipher: "aes-256-gcm",
    kdf: "scrypt",
    kdfParams: { N: 16384, r: 8, p: 1 },
    updatedAt: Number(payload.updatedAt) || Date.now(),
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
  };
}
function decryptConfigBundle(envelope, secret) {
  if (
    !envelope ||
    typeof envelope !== "object" ||
    envelope.version !== 1 ||
    envelope.format !== "paperdesk-config-bundle" ||
    envelope.cipher !== "aes-256-gcm" ||
    envelope.kdf !== "scrypt" ||
    typeof envelope.salt !== "string" ||
    typeof envelope.iv !== "string" ||
    typeof envelope.tag !== "string" ||
    typeof envelope.ciphertext !== "string"
  ) {
    throw Error("远端配置包格式无效");
  }
  const salt = Buffer.from(envelope.salt, "base64");
  const iv = Buffer.from(envelope.iv, "base64");
  const tag = Buffer.from(envelope.tag, "base64");
  const ciphertext = Buffer.from(envelope.ciphertext, "base64");
  const params = envelope.kdfParams || {};
  const N = Number(params.N) || 16384;
  const r = Number(params.r) || 8;
  const p = Number(params.p) || 1;
  if (
    salt.length < 8 ||
    iv.length !== 12 ||
    tag.length !== 16 ||
    N > 65536 ||
    r > 16 ||
    p > 4
  ) {
    throw Error("远端配置包加密参数无效");
  }
  const key = crypto.scryptSync(secret, salt, 32, { N, r, p });
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(CONFIG_BUNDLE_AAD);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
  const parsed = JSON.parse(plaintext);
  if (!parsed || typeof parsed !== "object" || parsed.version !== 1) {
    throw Error("远端配置包内容无效");
  }
  return parsed;
}
const validHash = (h) => typeof h === "string" && /^[a-f0-9]{64}$/.test(h);
const validFile = (f) =>
  typeof f === "string" &&
  /^[A-Za-z0-9_.-]+\.(pdf|json|png)$/.test(f) &&
  !f.includes("..");
const validAttachment = a => a && typeof a.name === "string" && /^chat-[a-f0-9]{64}\.png$/.test(a.name);
function validChatMessage(m) {
  return m && ["user","assistant"].includes(m.role) && typeof m.content === "string" &&
    (m.deleted === undefined || typeof m.deleted === "boolean") &&
    (m.attachments === undefined || Array.isArray(m.attachments) && m.attachments.every(validAttachment)) &&
    (m.versions === undefined || m.role === "assistant" && Array.isArray(m.versions) && m.versions.every(v => v && typeof v.content === "string" &&
      (v.status === undefined || typeof v.status === "string") &&
      (v.attachments === undefined || Array.isArray(v.attachments) && v.attachments.every(validAttachment))));
}
function chatFiles(doc) {
  const files = new Set();
  for (const f of doc.figures) {
    if (f.chat !== undefined && (!Array.isArray(f.chat) || f.chat.some(m=>!validChatMessage(m)))) throw Error("对话记录或图片附件格式无效");
    for (const m of f.chat || []) for (const item of [m,...(m.versions || [])])
      for (const a of item.attachments || []) files.add(a.name);
  }
  return [...files];
}
const DOC_FIELDS = [
  "title",
  "authors",
  "year",
  "doi",
  "filename",
  "folder",
  "tags",
  "state",
  "note",
  "pageCount",
  "scanned",
  "deleted",
  "parentHash",
];
const FIG_FIELDS = [
  "manual",
  "deleted",
  "deletedAt",
  "id",
  "label",
  "page",
  "captionPage",
  "caption",
  "image",
  "crop",
  "needsReview",
  "summary",
  "summaryStale",
  "previousCropDraft",
  "note",
  "favorite",
  "analyzedAt",
  "model",
  "provider",
  "captionTranslation",
  "chat",
  "analysisDraft",
];
function publicDocument(doc, parentHash = "") {
  const out = {};
  for (const k of DOC_FIELDS)
    out[k] =
      k === "parentHash"
        ? parentHash
        : (doc[k] ?? (k === "tags" ? [] : k === "deleted" ? false : ""));
  if (Array.isArray(doc.sourceFilenames)) out.sourceFilenames = fileProvenance(doc).sourceFilenames;
  if (doc.journal) out.journal = doc.journal;
  if (doc.starred) out.starred = true;
  if (doc.overview) out.overview = doc.overview;
  if (Array.isArray(doc.annotations) && doc.annotations.length) out.annotations = doc.annotations;
  out.figures = doc.figures.map((f) =>
    Object.fromEntries(
      FIG_FIELDS.filter((k) => f[k] !== undefined).map((k) => [k, f[k]]),
    ),
  );
  return out;
}
class WebDAVSync {
  constructor({
    root,
    store,
    safeStorage,
    fetcher = (...args) => fetch(...args),
    onStatus = () => {},
  }) {
    Object.assign(this, { root, store, safe: safeStorage, fetcher, onStatus });
    const prefs = this.store.prefs();
    if (!prefs.webdavIntervalV2) {
      if (prefs.webdav && (!prefs.webdav.intervalMinutes || Number(prefs.webdav.intervalMinutes) === 10))
        this.store.pref("webdav", {...prefs.webdav,intervalMinutes:30});
      this.store.pref("webdavIntervalV2",true);
    }
    this.status = { status: "idle" };
    this.busy = false;
    this.controller = null;
    this.commits = new Map();
    this.journal = new DavJournal(this);
  }
  publish(patch) {
    this.status = { ...this.status, ...patch, updatedAt: Date.now() };
    this.onStatus({ ...this.status, type: "syncStatus" });
    return this.status;
  }
  config() {
    const c = {
      enabled: false,
      url: "",
      username: "",
      remoteFolder: "PaperDesk",
      automatic: false,
      intervalMinutes: 30,
      syncConfig: true,
      ...(this.store.prefs().webdav || {}),
      hasPassword: fs.existsSync(
        path.join(this.root, "credentials", "webdav.bin"),
      ),
      lastSync: this.store.prefs().lastWebdavSync || null,
    };
    const capability = this.store.prefs().webdavCapability;
    return {
      ...c,
      capability:
        capability?.endpoint ===
        digest(c.url + "\n" + c.username + "\n" + c.remoteFolder)
          ? {
              protocol: capability.protocol,
              reason: capability.reason,
              checkedAt: capability.checkedAt,
            }
          : null,
    };
  }
  setCapability(protocol, reason = "") {
    const c = this.config();
    this.store.pref("webdavCapability", {
      endpoint: digest(c.url + "\n" + c.username + "\n" + c.remoteFolder),
      protocol,
      reason,
      checkedAt: new Date().toISOString(),
    });
    this.publish({ protocol, compatibilityReason: reason });
  }
  save(value) {
    if (this.busy) throw Error("请等待当前同步结束再修改配置");
    const prev = this.store.prefs().webdav || {};
    const cfg = { ...prev };
    for (const k of [
      "enabled",
      "url",
      "username",
      "remoteFolder",
      "automatic",
      "intervalMinutes",
      "syncConfig",
    ])
      if (k in value) cfg[k] = value[k];
    cfg.enabled = !!cfg.enabled;
    cfg.automatic = !!cfg.automatic;
    cfg.syncConfig = cfg.syncConfig !== false;
    cfg.intervalMinutes = Math.min(
      120,
      Math.max(2, Number(cfg.intervalMinutes) || 30),
    );
    if (cfg.url) {
      const u = new URL(cfg.url);
      if (
        !["http:", "https:"].includes(u.protocol) ||
        u.username ||
        u.password ||
        u.search ||
        u.hash
      )
        throw Error("WebDAV 地址格式不正确，请把用户名和密码填在各自输入框");
      cfg.url = u.href.replace(/\/$/, "");
    }
    cfg.remoteFolder = String(cfg.remoteFolder || "PaperDesk").replace(
      /^\/+|\/+$/g,
      "",
    );
    if (/[\\\x00-\x1f\x7f]/.test(cfg.remoteFolder) || cfg.remoteFolder.split("/").some((s) => !s || s === "." || s === ".."))
      throw Error("同步目录格式不正确");
    if (value.password) {
      if (!this.safe.isEncryptionAvailable()) throw Error("本机密码加密不可用");
      atomicWrite(
        path.join(this.root, "credentials", "webdav.bin"),
        this.safe.encryptString(value.password),
      );
    }
    this.store.pref("webdav", cfg);
    return this.config();
  }
  credentials() {
    const c = this.config();
    if (!c.enabled || !c.url) throw Error("请先启用并配置 WebDAV");
    let password = "";
    try {
      if (c.hasPassword)
        password = this.safe.decryptString(
          fs.readFileSync(path.join(this.root, "credentials", "webdav.bin")),
        );
    } catch {
      throw Error("WebDAV 密码无法在本机解密，请重新填写该设备的密码");
    }
    return {
      c,
      headers:
        c.username || password
          ? {
              Authorization:
                "Basic " +
                Buffer.from(c.username + ":" + password).toString("base64"),
            }
          : {},
    };
  }
  webdavPassword() {
    const c = this.config();
    if (!c.hasPassword) return "";
    try {
      return this.safe.decryptString(
        fs.readFileSync(path.join(this.root, "credentials", "webdav.bin")),
      );
    } catch {
      return "";
    }
  }
  collectLocalConfigBundle() {
    const prefs = this.store.prefs();
    const rawAi = prefs.ai && typeof prefs.ai === "object" ? prefs.ai : {};
    const ai = {};
    for (const k of CONFIG_AI_FIELDS) {
      if (rawAi[k] !== undefined) ai[k] = rawAi[k];
    }
    const keys = {};
    for (const [prop, filename] of CONFIG_KEY_FILES) {
      const file = path.join(this.root, "credentials", filename);
      if (!fs.existsSync(file)) continue;
      try {
        const val = this.safe.decryptString(fs.readFileSync(file));
        if (typeof val === "string" && val.trim()) keys[prop] = val.trim();
      } catch {}
    }
    const portablePrefs = {};
    for (const k of CONFIG_PREF_FIELDS) {
      if (prefs[k] !== undefined) portablePrefs[k] = prefs[k];
    }
    const updater = {};
    if (prefs.updater && typeof prefs.updater === "object") {
      for (const k of CONFIG_UPDATER_FIELDS) {
        if (prefs.updater[k] !== undefined) updater[k] = prefs.updater[k];
      }
    }
    const hasAi = Boolean(
      Object.keys(keys).length > 0 ||
        ai.model ||
        ai.fastModel ||
        ai.visionModel ||
        ai.customInstructions ||
        (ai.provider && ai.provider !== "chatgpt"),
    );
    const hasPortable = Boolean(
      hasAi ||
        Object.keys(portablePrefs).length > 0 ||
        Object.keys(updater).length > 0,
    );
    const updatedAt = Number(prefs.configUpdatedAt) || 0;
    const payload = {
      version: 1,
      updatedAt,
      ai,
      keys,
      prefs: portablePrefs,
      updater,
    };
    const contentHash = digest(
      JSON.stringify({ ai, keys, prefs: portablePrefs, updater }),
    );
    return { payload, hasLocal: hasPortable, hasKeys: Object.keys(keys).length > 0, contentHash };
  }
  applyRemoteConfigBundle(bundle) {
    if (!bundle || typeof bundle !== "object") return false;
    if (bundle.ai && typeof bundle.ai === "object") {
      const nextAi = { ...(this.store.prefs().ai || {}) };
      for (const k of CONFIG_AI_FIELDS) {
        if (bundle.ai[k] !== undefined) nextAi[k] = bundle.ai[k];
      }
      if (!nextAi.provider || !["chatgpt", "deepseek", "api"].includes(nextAi.provider)) {
        nextAi.provider = "chatgpt";
      }
      this.store.pref("ai", nextAi);
    }
    if (bundle.keys && typeof bundle.keys === "object") {
      const hasAnyKey = CONFIG_KEY_FILES.some(
        ([prop]) => typeof bundle.keys[prop] === "string" && bundle.keys[prop].trim(),
      );
      if (hasAnyKey) {
        if (!this.safe?.isEncryptionAvailable?.()) {
          throw Error("本机系统凭据加密不可用，无法写入同步的 API 密钥");
        }
        for (const [prop, filename] of CONFIG_KEY_FILES) {
          const val = bundle.keys[prop];
          if (typeof val === "string" && val.trim()) {
            atomicWrite(
              path.join(this.root, "credentials", filename),
              this.safe.encryptString(val.trim()),
            );
          }
        }
      }
    }
    if (bundle.prefs && typeof bundle.prefs === "object") {
      if ("autoEnrichMetadata" in bundle.prefs) {
        this.store.pref("autoEnrichMetadata", !!bundle.prefs.autoEnrichMetadata);
      }
      if (["light", "dark", "auto"].includes(bundle.prefs.uiTheme)) {
        this.store.pref("uiTheme", bundle.prefs.uiTheme);
      }
      if (bundle.prefs.uiFontScale !== undefined) {
        const s = String(bundle.prefs.uiFontScale).trim();
        const n = Number(s);
        if ((Number.isInteger(n) && n >= 10 && n <= 24) || (Number.isFinite(n) && n >= 0.7 && n <= 1.6)) {
          this.store.pref("uiFontScale", s);
        }
      }
      if (["compact", "detailed"].includes(bundle.prefs.uiSummaryMode)) {
        this.store.pref("uiSummaryMode", bundle.prefs.uiSummaryMode);
      }
    }
    if (bundle.updater && typeof bundle.updater === "object") {
      const prevUp = this.store.prefs().updater || {};
      const nextUp = { ...prevUp };
      if ("autoCheck" in bundle.updater) nextUp.autoCheck = bundle.updater.autoCheck !== false;
      if ("autoDownload" in bundle.updater) nextUp.autoDownload = !!bundle.updater.autoDownload;
      if ("useMirror" in bundle.updater) nextUp.useMirror = bundle.updater.useMirror !== false;
      if (typeof bundle.updater.customMirror === "string") {
        nextUp.customMirror = bundle.updater.customMirror.trim();
      }
      this.store.pref("updater", nextUp);
    }
    const ts = Number(bundle.updatedAt) || Date.now();
    this.store.pref("configUpdatedAt", ts);
    return true;
  }
  async syncConfigBundle() {
    const c = this.config();
    if (c.syncConfig === false) return { action: "disabled" };
    const password = this.webdavPassword();
    if (!password) {
      return {
        action: "skipped",
        error: "未设置 WebDAV 应用密码，已跳过加密配置包同步",
      };
    }
    const secret = configBundleSecret(c.username, password);
    const local = this.collectLocalConfigBundle();
    const bundleUrl = this.url("config-bundle.enc.json");
    let remoteEnvelope = null;
    const getRes = await this.request(bundleUrl);
    if (getRes.status === 200) {
      try {
        remoteEnvelope = JSON.parse(await getRes.text());
      } catch {
        remoteEnvelope = null;
      }
    } else if (getRes.status === 404) {
      await getRes.body?.cancel().catch(() => {});
    } else {
      await getRes.body?.cancel().catch(() => {});
      return {
        action: "error",
        error: `读取远端配置包失败（HTTP ${getRes.status}）`,
      };
    }
    const uploadLocal = async (actionLabel) => {
      const ts = Math.max(
        Date.now(),
        Number(local.payload.updatedAt) || 0,
        (Number(remoteEnvelope?.updatedAt) || 0) + 1,
      );
      const nextPayload = { ...local.payload, updatedAt: ts };
      const envelope = encryptConfigBundle(nextPayload, secret);
      const putRes = await this.request(bundleUrl, {
        method: "PUT",
        body: JSON.stringify(envelope),
        headers: { "Content-Type": "application/json" },
      });
      await putRes.body?.cancel().catch(() => {});
      if (![200, 201, 204].includes(putRes.status)) {
        return {
          action: "error",
          error: `上传加密配置包失败（HTTP ${putRes.status}）`,
        };
      }
      this.store.pref("configUpdatedAt", ts);
      return { action: actionLabel };
    };

    if (!remoteEnvelope) {
      if (!local.hasLocal) return { action: "skipped" };
      return uploadLocal("uploaded");
    }

    let remoteBundle = null;
    try {
      remoteBundle = decryptConfigBundle(remoteEnvelope, secret);
    } catch {
      if (local.hasLocal) {
        // WebDAV password was likely rotated; re-encrypt local config with the current password.
        return uploadLocal("reencrypted");
      }
      return {
        action: "error",
        error:
          "远端加密配置包无法使用当前 WebDAV 密码解密（若曾修改过应用密码，请在原设备同步一次以自动重新加密）",
      };
    }

    const remoteHash = digest(
      JSON.stringify({
        ai: remoteBundle.ai || {},
        keys: remoteBundle.keys || {},
        prefs: remoteBundle.prefs || {},
        updater: remoteBundle.updater || {},
      }),
    );
    const remoteTs = Number(remoteBundle.updatedAt) || Number(remoteEnvelope.updatedAt) || 0;
    const localTs = Number(local.payload.updatedAt) || 0;
    if (remoteHash === local.contentHash) {
      if (remoteTs > localTs) this.store.pref("configUpdatedAt", remoteTs);
      return { action: "unchanged" };
    }
    const remoteHasKeys = Boolean(
      remoteBundle.keys &&
        Object.values(remoteBundle.keys).some((v) => typeof v === "string" && v.trim()),
    );
    if (!local.hasLocal || (localTs === 0 && !local.hasKeys && remoteHasKeys) || remoteTs > localTs) {
      this.applyRemoteConfigBundle({ ...remoteBundle, updatedAt: remoteTs || Date.now() });
      this.onStatus({ type: "configSynced", action: "downloaded" });
      return { action: "downloaded" };
    }
    if (local.hasLocal && (localTs > remoteTs || (local.hasKeys && !remoteHasKeys))) {
      return uploadLocal("uploaded");
    }
    return { action: "unchanged" };
  }
  url(relative = "") {
    const { c } = this.credentials();
    return (
      c.url +
      "/" +
      c.remoteFolder.split("/").map(encodeURIComponent).join("/") +
      "/v1/" +
      relative
    );
  }
  stateFile() {
    const c = this.config();
    return path.join(
      this.root,
      "sync",
      digest(c.url + "\n" + c.username + "\n" + c.remoteFolder) + ".json",
    );
  }
  loadState() {
    const file = this.stateFile();
    try {
      const value = JSON.parse(fs.readFileSync(file, "utf8"));
      if (
        value.version !== 1 ||
        !value.entries ||
        !value.fileCache ||
        Array.isArray(value.entries) ||
        Array.isArray(value.fileCache)
      )
        throw Error("同步记录格式无效");
      return value;
    } catch (e) {
      if (e.code !== "ENOENT")
        throw Error("本机同步记录无法读取，原文件已保留");
      return { version: 1, entries: {}, fileCache: {} };
    }
  }
  saveState() {
    if (!this.state) return;
    atomicWrite(this.stateFile(), JSON.stringify(this.state));
  }
  async request(url, options = {}) {
    const { headers } = this.credentials();
    const { timeoutMs = 120000, ...fetchOpts } = options;
    const method = (fetchOpts.method || "GET").toUpperCase();
    const retryableMethod = ["GET", "HEAD", "PROPFIND", "MKCOL"].includes(method);
    const retryableStatus = (status) =>
      retryableMethod
        ? [429, 500, 502, 503, 504].includes(status)
        : method === "PUT" && status === 429;
    let lastError;
    for (let attempt = 0; attempt < (retryableMethod || method === "PUT" ? 3 : 1); attempt++) {
      if (attempt > 0) {
        this.controller?.signal.throwIfAborted();
        await new Promise((r) => setTimeout(r, 600 * Math.pow(2, attempt - 1)));
      }
      try {
        const r = await this.fetcher(url, {
          ...fetchOpts,
          headers: { ...headers, ...fetchOpts.headers },
          redirect: "error",
          signal: AbortSignal.any([
            this.controller?.signal || new AbortController().signal,
            AbortSignal.timeout(timeoutMs),
          ]),
        });
        if (r.status === 401 || r.status === 403)
          throw Error(
            "WebDAV 认证或访问权限失败，请检查用户名、应用密码与目录权限",
          );
        if (attempt < 2 && retryableStatus(r.status)) {
          await r.body?.cancel().catch(() => {});
          continue;
        }
        return r;
      } catch (e) {
        if (this.controller?.signal.aborted || /认证或访问权限失败/.test(e.message))
          throw e;
        lastError = e;
        if (!retryableMethod || attempt >= 2) throw e;
      }
    }
    throw lastError || Error("WebDAV 网络请求失败");
  }
  async ensureDirectories() {
    const { c } = this.credentials();
    let url = c.url + "/";
    const urls = [];
    for (const segment of [...c.remoteFolder.split("/"), "v1"]) {
      url += encodeURIComponent(segment) + "/";
      urls.push(url);
    }
    urls.push(this.url("objects/"), this.url("commits/"));
    for (const item of urls) {
      const r = await this.request(item, { method: "MKCOL" });
      if (![200, 201, 204, 405].includes(r.status))
        throw Error(`无法创建 WebDAV 同步目录（HTTP ${r.status}）`);
      await r.body?.cancel();
    }
  }
  async test() {
    if (this.busy) throw Error("同步正在进行");
    this.credentials();
    this.controller = new AbortController();
    this.busy = true;
    this.publish({
      status: "running",
      stage: "正在测试 WebDAV 读写连接",
      error: "",
      current: "",
      result: null,
      protocol: null,
      completed: 0,
      total: 1,
    });
    let url;
    try {
      await this.ensureDirectories();
      url = this.url("test-" + crypto.randomUUID() + ".json");
      const body = JSON.stringify({ application: "PaperDesk", test: true });
      let r = await this.request(url, {
        method: "PUT",
        body,
        headers: { "Content-Type": "application/json", "If-None-Match": "*" },
      });
      if (!r.ok) throw Error(`WebDAV 写入测试失败（HTTP ${r.status}）`);
      await r.body?.cancel();
      r = await this.request(url);
      if (!r.ok || (await r.text()) !== body)
        throw Error("WebDAV 读取验证失败");
      let protocol = "journal",
        reason = "服务没有返回可用的强 ETag";
      const firstTag = r.headers.get("etag");
      if (strongETag(firstTag)) {
        const rejected = await this.request(url, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            "If-Match": '"paperdesk-nonexistent-' + crypto.randomUUID() + '"',
          },
          body: JSON.stringify({ test: true, stage: "must-not-replace" }),
        });
        await rejected.body?.cancel();
        if (rejected.status === 412) {
          const changed = JSON.stringify({
            application: "PaperDesk",
            test: true,
            stage: "conditional-write",
          });
          const update = await this.request(url, {
            method: "PUT",
            headers: {
              "Content-Type": "application/json",
              "If-Match": firstTag,
            },
            body: changed,
          });
          await update.body?.cancel();
          if (update.ok) {
            const check = await this.request(url),
              text = await check.text();
            if (!check.ok || text !== changed)
              throw Error("WebDAV 条件写入后的内容验证失败");
            const tag = check.headers.get("etag");
            if (strongETag(tag) && tag !== firstTag) {
              protocol = "etag";
              reason = "强 ETag 与条件写入检查通过";
            }
          }
        } else reason = "服务未正确执行条件写入";
      }
      const marker = await this.json(this.url("sync-protocol.json"), true);
      if (marker) {
        this.journal.validateMarker(marker.value);
        protocol = "journal";
        reason = "此目录已经使用兼容日志模式";
      }
      if (protocol === "journal") {
        await this.journal.ensureDirectory();
        await this.journal.directory();
      }
      this.setCapability(protocol, reason);
      this.publish({
        status: "done",
        stage: "连接测试通过",
        completed: 1,
        total: 1,
      });
      return { ok: true, protocol, reason };
    } catch (e) {
      this.publish({
        status: "error",
        stage: "连接测试失败",
        error: e.message,
      });
      throw e;
    } finally {
      if (url)
        await this.request(url, { method: "DELETE" })
          .then((r) => r.body?.cancel())
          .catch(() => {});
      this.busy = false;
      this.controller = null;
    }
  }
  async json(url, allowMissing = false, { retry404 = false } = {}) {
    const maxAttempts = retry404 ? 3 : 1;
    let r;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempt > 0) {
        this.controller?.signal.throwIfAborted();
        await new Promise((res) => setTimeout(res, 350 * attempt));
      }
      r = await this.request(url);
      if (r.status === 404 && attempt < maxAttempts - 1) {
        await r.body?.cancel().catch(() => {});
        continue;
      }
      break;
    }
    if (r.status === 404 && allowMissing) {
      await r.body?.cancel();
      return null;
    }
    if (!r.ok) {
      let hint = "";
      try {
        const p = decodeURIComponent(new URL(url).pathname);
        const m = p.match(/\/v1\/(.+)$/);
        if (m) hint = `：${m[1].length > 48 ? m[1].slice(0, 24) + "…" + m[1].slice(-18) : m[1]}`;
      } catch {}
      throw Error(`WebDAV 读取失败（HTTP ${r.status}${hint}）`);
    }
    const text = await r.text();
    if (text.length > 16000000) throw Error("远端同步记录过大");
    try {
      return { value: JSON.parse(text), etag: r.headers.get("etag") };
    } catch {
      throw Error("远端同步记录格式不正确");
    }
  }
  async manifest() {
    const [r, marker] = await Promise.all([
      this.json(this.url("manifest.json"), true),
      this.json(this.url("sync-protocol.json"), true),
    ]);
    const value = validateIndex(
      r?.value || { version: 1, documents: {}, folders: {} },
    );
    if (marker) this.journal.validateMarker(marker.value);
    const compatibility =
      !!marker ||
      this.config().capability?.protocol === "journal" ||
      (!!r && !strongETag(r.etag));
    if (compatibility) {
      if (!marker) await this.journal.activate();
      else await this.journal.ensureDirectory();
      this.setCapability(
        "journal",
        "此目录使用追加版本日志，兼容缺少强 ETag 或条件写入的服务",
      );
      return this.journal.view(value);
    }
    this.publish({ protocol: "etag", compatibilityReason: "" });
    return { value, etag: r?.etag || null, protocol: "etag" };
  }
  async commit(revision, { allowMissing = false } = {}) {
    if (this.commits.has(revision)) return this.commits.get(revision);
    if (!validHash(revision)) throw Error("远端版本标识无效");
    const cached = this.journal.cached("commits", revision);
    let c = cached;
    if (!c) {
      const fetched = await this.json(
        this.url("commits/" + revision + ".json"),
        allowMissing,
        { retry404: true },
      );
      if (!fetched) return null;
      c = fetched.value;
    }
    if (
      digest(JSON.stringify(c)) !== revision ||
      c.version !== 1 ||
      c.signature !== digest(JSON.stringify({ doc: c.doc, files: c.files })) ||
      !validHash(c.key) ||
      !Array.isArray(c.parents) ||
      c.parents.some((p) => !validHash(p)) ||
      !c.doc ||
      (c.doc.parentHash && (!validHash(c.doc.parentHash) || c.doc.parentHash === c.key)) ||
      (c.doc.sourceFilenames !== undefined && (!Array.isArray(c.doc.sourceFilenames) || c.doc.sourceFilenames.some(n => typeof n !== "string" || n.length > 255 || /[\\/\x00-\x1f]/.test(n)))) ||
      typeof c.doc.title !== "string" ||
      typeof c.doc.note !== "string" ||
      typeof c.doc.folder !== "string" ||
      require("./library-tools.cjs").folderPath(c.doc.folder) !==
        c.doc.folder ||
      !["未读", "在读", "已读"].includes(c.doc.state) ||
      !Array.isArray(c.doc.tags) ||
      c.doc.tags.some((t) => typeof t !== "string") ||
      typeof c.doc.deleted !== "boolean" ||
      (c.doc.annotations !== undefined &&
        (!Array.isArray(c.doc.annotations) ||
          c.doc.annotations.some(
            (a) => !a || typeof a.id !== "string" || typeof a.quote !== "string",
          ))) ||
      !Array.isArray(c.doc.figures) ||
      c.doc.figures.some(
        (f) =>
          !f ||
          typeof f.id !== "string" ||
          typeof f.label !== "string" ||
          (f.deleted !== undefined && typeof f.deleted !== "boolean") ||
          (f.manual !== undefined && typeof f.manual !== "boolean") ||
          (f.caption !== undefined && typeof f.caption !== "string") ||
          (f.note !== undefined && typeof f.note !== "string") ||
          (f.chat !== undefined &&
            (!Array.isArray(f.chat) ||
              f.chat.some(
                (m) =>
                  !validChatMessage(m),
              ))) ||
          !validFile(f.image),
      ) ||
      !c.files ||
      Object.entries(c.files).some(
        ([n, h]) => !validFile(n) || !validHash(h),
      ) ||
      !c.files["original.pdf"] ||
      c.files["original.pdf"] !== c.key ||
      !c.files["extracted.json"] ||
      c.doc.figures.some((f) => !c.files[f.image]) ||
      chatFiles(c.doc).some(name => c.files[name] !== name.slice(5,-4))
    )
      throw Error("远端文献版本校验失败");
    if (!cached) this.journal.cache("commits", revision, c);
    this.commits.set(revision, c);
    return c;
  }
  async ancestor(old, revision, seen = new Set()) {
    if (old === revision) return true;
    if (seen.has(revision) || seen.size > 500) return false;
    seen.add(revision);
    const c = await this.commit(revision, { allowMissing: true });
    if (!c) return false;
    for (const parent of c.parents)
      if (await this.ancestor(old, parent, seen)) return true;
    return false;
  }
  documents() {
    return this.store
      .query("SELECT body FROM documents")
      .map((r) => JSON.parse(r.body));
  }
  async snapshot(doc, allDocs) {
    const parent = allDocs.find((d) => d.id === doc.parentId);
    const data = publicDocument(doc, parent?.hash || doc.parentHash || "");
    const directory = path.join(this.root, "library", doc.id),
      files = {};
    const names = [
      "original.pdf",
      "extracted.json",
      ...doc.figures.map((f) => f.image),
      ...chatFiles(doc),
    ]
      .filter((f, i, a) => a.indexOf(f) === i)
      .sort();
    for (const name of names) {
      if (!validFile(name)) throw Error("本地文献附件路径不正确");
      const file = path.join(directory, name);
      if (!fs.existsSync(file)) throw Error("文献附件缺失（"+name+"），请重新导入相同 PDF 修复后同步");
      const stat = fs.statSync(file),
        cacheKey = doc.id + "/" + name,
        cached = this.state.fileCache[cacheKey];
      let hash =
        !/^chat-/.test(name) && name !== "original.pdf" && cached?.size === stat.size && cached?.mtime === stat.mtimeMs
          ? cached.hash
          : await fileHash(file);
      this.state.fileCache[cacheKey] = {
        size: stat.size,
        mtime: stat.mtimeMs,
        hash,
      };
      files[name] = hash;
      if (/^chat-[a-f0-9]{64}\.png$/.test(name) && hash !== name.slice(5,-4)) throw Error("对话图片校验失败，已停止同步并保留本地资料");
    }
    if (files["original.pdf"] !== pdfHash(doc)) throw Error("归档 PDF 已被修改，已停止同步以保护原文。请把修改版另行导入，或重新导入原 PDF 修复。");
    return {
      doc: data,
      files,
      signature: digest(JSON.stringify({ doc: data, files })),
      directory,
    };
  }
  async uploadFile(file, hash) {
    const url = this.url("objects/" + hash);
    const localSize = fs.statSync(file).size;
    let overwriteCorrupted = false;
    if (this.remoteObjects?.has(hash)) {
      const rSize = this.remoteObjectSizes?.get(hash);
      if (rSize !== null && rSize !== undefined && rSize !== localSize) {
        overwriteCorrupted = true;
      } else if ((rSize === null || rSize === undefined) && localSize > 5 * 1024 * 1024) {
        const head = await this.request(url, { method: "HEAD" });
        await head.body?.cancel();
        if (head.ok) {
          const cl = Number(head.headers.get("content-length"));
          if (Number.isFinite(cl) && cl >= 0 && cl !== localSize) {
            overwriteCorrupted = true;
          } else {
            if (Number.isFinite(cl) && cl > 0) this.remoteObjectSizes?.set(hash, cl);
            return;
          }
        } else if (head.status !== 404) {
          return;
        }
      } else {
        return;
      }
    } else if (!this.remoteObjects) {
      const head = await this.request(url, { method: "HEAD" });
      await head.body?.cancel();
      if (head.ok) {
        const cl = Number(head.headers.get("content-length"));
        if (!Number.isFinite(cl) || cl <= 0 || cl === localSize) return;
        overwriteCorrupted = true;
      } else if (head.status !== 404) {
        throw Error(`检查远端文件失败（HTTP ${head.status}）`);
      }
    }
    const doPut = (headers) =>
      this.request(url, {
        method: "PUT",
        timeoutMs: 300000,
        headers,
        body: Readable.toWeb(fs.createReadStream(file)),
        duplex: "half",
      });
    const baseHeaders = overwriteCorrupted
      ? { "Content-Type": "application/octet-stream" }
      : { "If-None-Match": "*", "Content-Type": "application/octet-stream" };
    let r = await doPut(baseHeaders);
    if (overwriteCorrupted && !r.ok && [409, 412].includes(r.status)) {
      await r.body?.cancel().catch(() => {});
      const del = await this.request(url, { method: "DELETE" }).catch(() => null);
      await del?.body?.cancel().catch(() => {});
      r = await doPut({ "Content-Type": "application/octet-stream" });
    }
    if (!r.ok && r.status !== 412)
      throw Error(`上传文献附件失败（HTTP ${r.status}）`);
    await r.body?.cancel();
    this.remoteObjects?.add(hash);
    this.remoteObjectSizes?.set(hash, localSize);
  }
  async downloadFile(hash, target) {
    const url = this.url("objects/" + hash);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temporary = target + ".tmp";
    let expectedTotal = 0;
    let lastGot = 0;
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt > 0) {
          this.controller?.signal.throwIfAborted();
          await new Promise((res) => setTimeout(res, 700 * attempt));
        }
        let existingSize = 0;
        if (attempt > 0 && attempt < 3 && fs.existsSync(temporary)) {
          existingSize = fs.statSync(temporary).size;
        } else {
          fs.rmSync(temporary, { force: true });
        }
        const headers = { "Accept-Encoding": "identity" };
        if (existingSize > 0) headers.Range = `bytes=${existingSize}-`;
        let r;
        try {
          r = await this.request(url, { headers, timeoutMs: 300000 });
        } catch (e) {
          if (this.controller?.signal.aborted || attempt >= 3) throw e;
          continue;
        }
        if ((!r.ok && r.status !== 206) || !r.body) {
          await r.body?.cancel().catch(() => {});
          if (attempt >= 3) throw Error(`下载文献附件失败（HTTP ${r.status}）`);
          continue;
        }
        let append = false;
        if (r.status === 206) {
          const cr = String(r.headers.get("content-range") || "").match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
          if (cr && Number(cr[1]) === existingSize) {
            append = true;
            if (cr[3] !== "*") expectedTotal = Number(cr[3]);
          }
        } else {
          const cl = Number(r.headers.get("content-length") || 0);
          if (cl > 0) expectedTotal = cl;
        }
        try {
          await pipeline(
            Readable.fromWeb(r.body),
            fs.createWriteStream(temporary, { flags: append ? "a" : "w" }),
          );
        } catch (e) {
          if (this.controller?.signal.aborted || attempt >= 3) throw e;
          continue;
        }
        lastGot = fs.existsSync(temporary) ? fs.statSync(temporary).size : 0;
        const actual = await new Promise((resolve, reject) => {
          const h = crypto.createHash("sha256");
          const rs = fs.createReadStream(temporary);
          rs.on("data", (d) => h.update(d));
          rs.on("end", () => resolve(h.digest("hex")));
          rs.on("error", reject);
        });
        if (actual === hash) {
          fs.renameSync(temporary, target);
          return;
        }
        if (expectedTotal > 0 && lastGot >= expectedTotal) {
          fs.rmSync(temporary, { force: true });
        }
      }
      if (expectedTotal > 0 && lastGot === expectedTotal) {
        try {
          const del = await this.request(url, { method: "DELETE" });
          await del.body?.cancel().catch(() => {});
        } catch {}
      }
      throw Error("下载附件校验失败，已保留本地文件");
    } finally {
      fs.rmSync(temporary, { force: true });
    }
  }
  async putCommit(value) {
    const revision = digest(JSON.stringify(value));
    const r = await this.request(this.url("commits/" + revision + ".json"), {
      method: "PUT",
      body: JSON.stringify(value),
      headers: { "Content-Type": "application/json", "If-None-Match": "*" },
    });
    if (!r.ok && r.status !== 412)
      throw Error(`上传文献版本失败（HTTP ${r.status}）`);
    await r.body?.cancel();
    this.commits.set(revision, value);
    return revision;
  }
  async publishHeads(created) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const latest = await this.manifest();
      latest.value.folders = this.mergeFolders(latest.value.folders || {});
      for (const [key, revision] of Object.entries(created)) {
        const old = latest.value.documents[key] || [],
          remaining = [];
        let alreadyAdvanced = false;
        for (const head of old) {
          if (head === revision) {
            remaining.push(head);
            alreadyAdvanced = true;
            continue;
          }
          if (await this.ancestor(revision, head)) alreadyAdvanced = true;
          if (!(await this.ancestor(head, revision))) remaining.push(head);
        }
        latest.value.documents[key] = [
          ...new Set([...remaining, ...(alreadyAdvanced ? [] : [revision])]),
        ].sort();
      }
      if (latest.protocol === "journal") {
        await this.journal.publish(latest.value);
        return;
      }
      const r = await this.request(this.url("manifest.json"), {
        method: "PUT",
        body: JSON.stringify(latest.value),
        headers: {
          "Content-Type": "application/json",
          ...(latest.etag
            ? { "If-Match": latest.etag }
            : { "If-None-Match": "*" }),
        },
      });
      await r.body?.cancel();
      if (r.ok) {
        const verified = await this.manifest();
        if (verified.protocol === "journal")
          await this.journal.publish(verified.value);
        return;
      }
      if (r.status !== 412) throw Error(`提交同步索引失败（HTTP ${r.status}）`);
    }
    throw Error("其他设备正在连续更新，当前内容已保留，请稍后重试同步");
  }
  mergeFolders(remote) {
    const prefs = this.store.prefs(),
      local =
        prefs.folderRecords ||
        Object.fromEntries(
          (prefs.folders || []).map((p) => [
            p,
            { deleted: false, updatedAt: 1 },
          ]),
        ),
      merged = { ...remote };
    for (const [name, value] of Object.entries(local))
      if (
        !merged[name] ||
        value.updatedAt > merged[name].updatedAt ||
        (value.updatedAt === merged[name].updatedAt && value.deleted)
      )
        merged[name] = value;
    return merged;
  }
  async materialize(
    key,
    revision,
    { conflict = false, baseId = null, expectedSignature = null } = {},
  ) {
    const c = await this.commit(revision),
      all = this.documents();
    if (c.key !== key) throw Error("远端文献索引与版本内容不匹配");
    let local = conflict
      ? all.find(
          (d) =>
            d.syncConflict?.key === key &&
            d.syncConflict?.revision === revision,
        )
      : all.find((d) => d.hash === key && !d.syncConflict);
    if (conflict && local) return local;
    if (
      !conflict &&
      local &&
      expectedSignature &&
      (await this.snapshot(local, all)).signature !== expectedSignature
    )
      return null;
    const id = local?.id || crypto.randomUUID(),
      staging = path.join(this.root, "sync", "staging", crypto.randomUUID());
    fs.mkdirSync(staging, { recursive: true });
    try {
      for (const [name, hash] of Object.entries(c.files)) {
        const target = path.join(this.root, "library", id, name);
        if (fs.existsSync(target) && (await fileHash(target)) === hash)
          continue;
        await this.downloadFile(hash, path.join(staging, name));
      }
      if (
        !conflict &&
        local &&
        expectedSignature &&
        (await this.snapshot(this.store.get(local.id), this.documents()))
          .signature !== expectedSignature
      )
        return null;
      const dir = path.join(this.root, "library", id);
      fs.mkdirSync(dir, { recursive: true });
      for (const name of fs.readdirSync(staging))
        fs.copyFileSync(path.join(staging, name), path.join(dir, name));
      const d = {
        ...c.doc,
        id,
        hash: conflict ? digest("conflict|" + key + "|" + revision) : key,
        added: local?.added || new Date().toISOString(),
        parentId:
          this.documents().find((p) => p.hash === c.doc.parentHash)?.id || "",
        figures: c.doc.figures.map((f) => ({
          ...f,
          status: f.summary ? "done" : "idle",
          error: "",
        })),
      };
      if (conflict) {
        d.syncConflict = { key, revision, baseId, sourceTitle: d.title };
        d.title += "（同步冲突副本）";
        d.tags = [...new Set([...(d.tags || []), "同步冲突"])];
      }
      const parsed = JSON.parse(
        fs.readFileSync(path.join(dir, "extracted.json"), "utf8"),
      );
      this.store.put(
        d,
        (parsed.pages || [])
          .map((p) => p.text)
          .join("\n")
          .slice(0, 500000),
      );
      return d;
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
  }
  async commonAncestor(revA, revB) {
    const ancestorsA = new Map();
    const queueA = [[revA, 0]];
    while (queueA.length && ancestorsA.size < 400) {
      const [rev, depth] = queueA.shift();
      if (ancestorsA.has(rev)) continue;
      ancestorsA.set(rev, depth);
      const c = await this.commit(rev, { allowMissing: true });
      if (!c) continue;
      for (const p of c.parents || []) queueA.push([p, depth + 1]);
    }
    const seenB = new Set();
    const queueB = [revB];
    while (queueB.length && seenB.size < 400) {
      const rev = queueB.shift();
      if (seenB.has(rev)) continue;
      seenB.add(rev);
      if (ancestorsA.has(rev)) return this.commit(rev, { allowMissing: true });
      const c = await this.commit(rev, { allowMissing: true });
      if (!c) continue;
      for (const p of c.parents || []) queueB.push(p);
    }
    return null;
  }
  tryThreeWayMerge(base, a, b) {
    // Only auto-merge cleanly when edits are non-overlapping relative to common ancestor.
    if (!base) return null;
    const eq = (x, y) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
    const pick = (bv, av, bv2) => {
      if (eq(av, bv2)) return { ok: true, value: av };
      if (eq(av, bv)) return { ok: true, value: bv2 };
      if (eq(bv2, bv)) return { ok: true, value: av };
      return { ok: false };
    };
    const mergedDoc = { ...base.doc };
    for (const k of ["title", "authors", "year", "journal", "doi", "folder", "state", "starred", "note", "overview", "pageCount", "scanned", "deleted", "parentHash"]) {
      const r = pick(base.doc[k], a.doc[k], b.doc[k]);
      if (!r.ok) return null;
      mergedDoc[k] = r.value;
    }
    // Never silently trash a paper if the other device edited notes/summaries/figures.
    if (mergedDoc.deleted && !base.doc.deleted) {
      const other = a.doc.deleted ? b.doc : a.doc;
      if (!eq({ ...other, deleted: false, filename: "", sourceFilenames: [] }, { ...base.doc, deleted: false, filename: "", sourceFilenames: [] }))
        return null;
    }
    // 3-way set merge for tags
    const baseTags = new Set(base.doc.tags || []);
    const aTags = new Set(a.doc.tags || []);
    const bTags = new Set(b.doc.tags || []);
    const tags = new Set();
    for (const t of new Set([...baseTags, ...aTags, ...bTags])) {
      const inBase = baseTags.has(t), inA = aTags.has(t), inB = bTags.has(t);
      if ((inA && inB) || (!inBase && (inA || inB))) tags.add(t);
    }
    mergedDoc.tags = [...tags];
    // 3-way set merge by ID for PDF annotations
    const baseAnns = new Map((base.doc.annotations || []).map((x) => [x.id, x]));
    const aAnns = new Map((a.doc.annotations || []).map((x) => [x.id, x]));
    const bAnns = new Map((b.doc.annotations || []).map((x) => [x.id, x]));
    const annIds = [];
    for (const x of [...(a.doc.annotations || []), ...(b.doc.annotations || []), ...(base.doc.annotations || [])]) {
      if (x?.id && !annIds.includes(x.id)) annIds.push(x.id);
    }
    const mergedAnns = [];
    for (const aid of annIds) {
      const ba = baseAnns.get(aid), aa = aAnns.get(aid), bb = bAnns.get(aid);
      if (eq(aa, bb)) { if (aa) mergedAnns.push(aa); continue; }
      if (eq(aa, ba)) { if (bb) mergedAnns.push(bb); continue; }
      if (eq(bb, ba)) { if (aa) mergedAnns.push(aa); continue; }
      if (aa && bb) {
        mergedAnns.push((bb.updatedAt || "") > (aa.updatedAt || "") ? bb : aa);
      } else if (aa || bb) {
        mergedAnns.push(aa || bb);
      }
    }
    if (mergedAnns.length) mergedDoc.annotations = mergedAnns;
    else delete mergedDoc.annotations;
    Object.assign(mergedDoc, fileProvenance(base.doc, a.doc, b.doc));

    // Per-figure 3-way merge
    const baseFigs = new Map((base.doc.figures || []).map((f) => [f.id, f]));
    const aFigs = new Map((a.doc.figures || []).map((f) => [f.id, f]));
    const bFigs = new Map((b.doc.figures || []).map((f) => [f.id, f]));
    const order = [];
    for (const f of [...(base.doc.figures || []), ...(a.doc.figures || []), ...(b.doc.figures || [])]) {
      if (!order.includes(f.id)) order.push(f.id);
    }
    const mergedFigures = [];
    for (const fid of order) {
      const bf = baseFigs.get(fid), af = aFigs.get(fid), bf2 = bFigs.get(fid);
      if (!bf) {
        if (af && !bf2) { mergedFigures.push(af); continue; }
        if (bf2 && !af) { mergedFigures.push(bf2); continue; }
        if (eq(af, bf2)) { mergedFigures.push(af); continue; }
        return null;
      }
      if (!af || !bf2) return null;
      if (eq(af, bf2)) { mergedFigures.push(af); continue; }
      if (eq(af, bf)) { mergedFigures.push(bf2); continue; }
      if (eq(bf2, bf)) { mergedFigures.push(af); continue; }
      const mf = { ...bf };
      for (const k of FIG_FIELDS) {
        if (k === "chat") {
          const bc = bf.chat || [], ac = af.chat || [], bc2 = bf2.chat || [];
          if (eq(ac, bc2)) { if (ac.length) mf.chat = ac; continue; }
          if (eq(ac, bc)) { if (bc2.length) mf.chat = bc2; continue; }
          if (eq(bc2, bc)) { if (ac.length) mf.chat = ac; continue; }
          // Only merge chats automatically if all messages carry unique IDs and don't conflict.
          if ([...ac, ...bc2].some((m) => !m.id)) return null;
          const byId = new Map();
          for (const m of ac) byId.set(m.id, m);
          for (const m of bc2) {
            if (!byId.has(m.id)) byId.set(m.id, m);
            else if (!eq(byId.get(m.id), m)) return null;
          }
          mf.chat = [...byId.values()];
          continue;
        }
        const r = pick(bf[k], af[k], bf2[k]);
        if (!r.ok) return null;
        if (r.value !== undefined) mf[k] = r.value;
      }
      mergedFigures.push(mf);
    }
    mergedDoc.figures = mergedFigures;
    const files = { ...base.files };
    const needed = new Set(["original.pdf", "extracted.json", ...mergedFigures.map((f) => f.image), ...chatFiles(mergedDoc)]);
    for (const name of needed) {
      const hA = a.files[name], hB = b.files[name], hBase = base.files[name];
      if (hA && hB && hA !== hB) {
        if (hA === hBase) files[name] = hB;
        else if (hB === hBase) files[name] = hA;
        else return null;
      } else if (hA || hB) {
        files[name] = hA || hB;
      }
    }
    const cleanFiles = Object.fromEntries([...needed].filter((n) => files[n]).sort().map((n) => [n, files[n]]));
    const doc = publicDocument(mergedDoc, mergedDoc.parentHash || "");
    return { doc, files: cleanFiles, signature: digest(JSON.stringify({ doc, files: cleanFiles })) };
  }
  async sync() {
    if (this.busy) throw Error("已有同步任务进行中");
    this.credentials();
    this.busy = true;
    this.controller = new AbortController();
    this.commits.clear();
    this.remoteObjects = null;
    this.state = null;
    const result = {
      uploaded: 0,
      downloaded: 0,
      conflicts: 0,
      merged: 0,
      changedDuringSync: 0,
    };
    this.publish({
      status: "running",
      stage: "连接同步目录",
      syncUnit: "",
      current: "",
      result: null,
      completed: 0,
      total: 0,
      error: "",
      startedAt: Date.now(),
    });
    try {
      this.state = this.loadState();
      await this.ensureDirectories();
      try {
        this.publish({ stage: "同步 AI 模型与加密配置", current: "" });
        const cfgSync = await this.syncConfigBundle();
        result.configSync = cfgSync.action;
        if (cfgSync.error) result.configError = cfgSync.error;
      } catch (ce) {
        if (this.controller.signal.aborted) throw ce;
        result.configSync = "error";
        result.configError = ce.message || "加密配置同步失败";
      }
      try {
        const objSizes = await this.journal.directory("objects/", { withSizes: true });
        this.remoteObjectSizes = objSizes;
        this.remoteObjects = new Set(objSizes.keys());
      } catch {
        this.remoteObjectSizes = null;
        this.remoteObjects = null;
      }
      let remote = await this.manifest();
      const all = this.documents().filter((d) => !d.syncConflict),
        created = {},
        snapshots = new Map();
      let done = 0;
      for (const d of all) {
        this.controller.signal.throwIfAborted();
        const key = d.hash;
        if (!validHash(key)) continue;
        this.publish({
          stage: "检查本地文献并上传更改",
          current: d.title,
          completed: done++,
          total: all.length,
        });
        let snap = await this.snapshot(d, all);
        snapshots.set(key, snap);
        const base = this.state.entries[key];
        if (base?.signature === snap.signature && !base.resolveParents) {
          if (base.pending) created[key] = base.revision;
          continue;
        }
        let same = null;
        for (const head of remote.value.documents[key] || []) {
          if ((await this.commit(head)).signature === snap.signature) {
            same = head;
            break;
          }
        }
        if (same && !base?.resolveParents) {
          this.state.entries[key] = {
            revision: same,
            signature: snap.signature,
          };
          continue;
        }
        let importParents = null;
        const heads = remote.value.documents[key] || [];
        if (!base && heads.length) {
          const versions = await Promise.all(heads.map(h => this.commit(h)));
          if (versions.every(c => contentSignature(c.doc,c.files) === contentSignature(snap.doc,snap.files))) {
            const provenance = fileProvenance(snap.doc,...versions.map(c=>c.doc));
            this.store.put({...this.store.get(d.id),...provenance});
            snap = await this.snapshot(this.store.get(d.id),this.documents());
            snapshots.set(key,snap);
            importParents = heads;
          }
        }
        for (const [name, hash] of Object.entries(snap.files))
          await this.uploadFile(path.join(snap.directory, name), hash);
        const parents =
          base?.resolveParents ||
          importParents ||
          ((remote.value.documents[key] || []).length && base?.revision
            ? [base.revision]
            : []);
        const value = {
          version: 1,
          key,
          doc: snap.doc,
          files: snap.files,
          signature: snap.signature,
          parents: [...new Set(parents)].sort(),
        };
        const revision = await this.putCommit(value);
        created[key] = revision;
        result.uploaded++;
        this.state.entries[key] = {
          revision,
          signature: snap.signature,
          pending: true,
        };
      }
      const foldersMergedPreview = this.mergeFolders(remote.value.folders || {});
      const foldersChanged =
        JSON.stringify(foldersMergedPreview) !== JSON.stringify(remote.value.folders || {});
      const hasRemoteIndex =
        remote.protocol === "journal" ||
        !!remote.etag ||
        Object.keys(remote.value.documents || {}).length > 0;
      if (Object.keys(created).length || foldersChanged || !hasRemoteIndex) {
        await this.publishHeads(created);
        for (const key of Object.keys(created))
          this.state.entries[key].pending = false;
        remote = await this.manifest();
      }
      const folders = this.mergeFolders(remote.value.folders || {});
      this.store.pref("folderRecords", folders);
      this.store.pref(
        "folders",
        Object.keys(folders)
          .filter((p) => !folders[p].deleted)
          .sort(),
      );
      done = 0;
      const keys = Object.keys(remote.value.documents);
      for (const key of keys) {
        this.controller.signal.throwIfAborted();
        // A locally purged document must not silently return on the next sync.
        if (this.store.isPurged?.(key)) continue;
        let heads = remote.value.documents[key];
        if (!heads.length) continue;
        if (heads.length > 1) {
          const versions = await Promise.all(heads.map(h=>this.commit(h))), first = versions[0];
          if (versions.every(c=>contentSignature(c.doc,c.files) === contentSignature(first.doc,first.files))) {
            const doc = publicDocument({...first.doc,...fileProvenance(...versions.map(c=>c.doc))},first.doc.parentHash), files = first.files;
            const revision = await this.putCommit({version:1,key,doc,files,signature:digest(JSON.stringify({doc,files})),parents:[...heads].sort()});
            await this.publishHeads({[key]:revision});
            remote = await this.manifest();
            heads = remote.value.documents[key];
          } else if (heads.length === 2) {
            const lca = await this.commonAncestor(heads[0], heads[1]);
            const merged = this.tryThreeWayMerge(lca, versions[0], versions[1]);
            if (merged) {
              const revision = await this.putCommit({version:1,key,doc:merged.doc,files:merged.files,signature:merged.signature,parents:[...heads].sort()});
              await this.publishHeads({[key]:revision});
              remote = await this.manifest();
              heads = remote.value.documents[key];
              result.merged++;
            }
          }
        }
        this.publish({
          stage: "接收其他设备的文献与笔记",
          completed: done++,
          total: keys.length,
          current: "",
        });
        const base = this.state.entries[key],
          primary = heads.includes(base?.revision) ? base.revision : heads[0];
        const c = await this.commit(primary);
        const local = this.documents().find(
            (d) => d.hash === key && !d.syncConflict,
          ),
          snap = local ? await this.snapshot(local, this.documents()) : null;
        let applied = local;
        if (!snap || snap.signature !== c.signature) {
          if (
            local &&
            snapshots.has(key) &&
            snap.signature !== snapshots.get(key).signature
          ) {
            result.changedDuringSync++;
            continue;
          }
          applied = await this.materialize(key, primary, {
            expectedSignature: snap?.signature,
          });
          if (!applied) {
            result.changedDuringSync++;
            continue;
          }
          result.downloaded++;
        }
        this.state.entries[key] = { revision: primary, signature: c.signature };
        for (const head of heads.filter((h) => h !== primary)) {
          await this.materialize(key, head, {
            conflict: true,
            baseId: applied?.id,
          });
          result.conflicts++;
        }
      }
      for (const [key, heads] of Object.entries(remote.value.documents))
        if (heads.length === 1) {
          for (const d of this.documents().filter(
            (d) => d.syncConflict?.key === key && !d.syncConflict.resolved,
          )) {
            d.syncConflict.resolved = true;
            d.tags = [
              ...new Set(
                d.tags.filter((t) => t !== "同步冲突").concat("同步历史副本"),
              ),
            ];
            this.store.put(d);
          }
        }
      this.saveState();
      for (const d of this.documents())
        if (d.parentHash && !d.syncConflict) {
          const parent = this.documents().find(
            (p) => p.hash === d.parentHash && !p.syncConflict,
          );
          if (parent && parent.id !== d.parentId)
            this.store.update(d.id, { parentId: parent.id });
        }
      if (this.writingSync) {
        try {
          result.writing = await this.writingSync.sync();
        } catch (we) {
          if (this.controller.signal.aborted) throw we;
          result.writingError = we.message;
        }
      }
      const lastSync = { at: new Date().toISOString(), ...result };
      this.store.pref("lastWebdavSync", lastSync);
      this.publish({
        status: "done",
        stage: result.writingError
          ? "文献已同步（写作同步异常）"
          : result.configError
            ? "文献已同步（配置同步提示）"
            : "同步完成",
        syncUnit: "",
        completed: keys.length,
        total: keys.length,
        current: "",
        error: result.writingError || result.configError || "",
        result,
      });
      return result;
    } catch (e) {
      try {
        this.saveState();
      } catch {}
      const cancelled = this.controller.signal.aborted;
      this.publish({
        status: cancelled ? "cancelled" : "error",
        stage: cancelled ? "同步已停止" : "同步失败",
        error: cancelled ? "" : e.message,
      });
      throw Error(cancelled ? "同步已停止，本地资料保持不变" : e.message);
    } finally {
      this.busy = false;
      this.remoteObjects = null;
      this.controller = null;
    }
  }
  cancel() {
    this.controller?.abort();
  }
  markConflictResolved(chosen) {
    const latest = this.store.get(chosen.id);
    if (!latest.syncConflict) return;
    latest.syncConflict = { ...latest.syncConflict, resolved: true };
    latest.tags = [
      ...new Set(
        (latest.tags || []).filter((t) => t !== "同步冲突").concat("同步历史副本"),
      ),
    ];
    this.store.put(latest);
  }
  async keepPrimary(id, { syncNow = true } = {}) {
    if (this.busy) throw Error('请等待同步结束');
    this.busy = true;
    this.controller = new AbortController();
    let shouldSync = false;
    try {
      const chosen = this.store.get(id);
      if (!chosen.syncConflict || chosen.syncConflict.resolved) throw Error('此冲突已处理或不存在');
      this.state = this.loadState();
      const key = chosen.syncConflict.key;
      const primary = this.documents().find(d => d.hash === key && !d.syncConflict);
      if (!primary) throw Error('当前文献不存在，请先核对副本');
      if (syncNow) {
        const remote = await this.manifest();
        const heads = remote.value.documents[key] || [];
        if (heads.length < 2) {
          // Remote already converged; resolve local conflict record cleanly.
          this.markConflictResolved(chosen);
          return { resolvedLocally: true };
        }
        if (!heads.includes(chosen.syncConflict.revision))
          throw Error('远端冲突版本已变化，请先重新同步再选择');
        this.state.entries[key] = {...(this.state.entries[key] || {}),signature:'',resolveParents:heads};
        this.saveState();
        shouldSync = true;
      } else {
        this.markConflictResolved(chosen);
        const existingRev = this.state.entries[key]?.revision;
        const parents = [...new Set([existingRev, chosen.syncConflict.revision].filter(validHash))];
        if (parents.length) {
          this.state.entries[key] = {...(this.state.entries[key] || {}),signature:'',resolveParents:parents};
          this.saveState();
        }
        return { resolvedLocally: true };
      }
    } finally { this.busy = false; this.controller = null; }
    if (shouldSync) return this.sync();
  }
  async adopt(id, { syncNow = true } = {}) {
    if (this.busy) throw Error("请等待同步结束");
    this.busy = true;
    this.controller = new AbortController();
    let shouldSync = false;
    try {
      const chosen = this.store.get(id);
      if (!chosen.syncConflict || chosen.syncConflict.resolved) throw Error("此冲突已处理或不存在");
      this.state = this.loadState();
      const { key, sourceTitle } = chosen.syncConflict,
        primary = this.documents().find(
          (d) => d.hash === key && !d.syncConflict,
        );
      if (!primary) throw Error("原文献不存在");
      let resolveParents = [];
      if (syncNow) {
        const remote = await this.manifest();
        resolveParents = remote.value.documents[key] || [];
        shouldSync = true;
      } else {
        resolveParents = [...new Set([this.state.entries[key]?.revision, chosen.syncConflict.revision].filter(validHash))];
      }
      const previousSnapshot = await this.snapshot(primary, this.documents());
      const snapshot = await this.snapshot(chosen, this.documents());
      const historyId = crypto.randomUUID(),
        historyDir = path.join(this.root, "library", historyId);
      fs.mkdirSync(historyDir, { recursive: true });
      for (const name of Object.keys(previousSnapshot.files))
        fs.copyFileSync(
          path.join(previousSnapshot.directory, name),
          path.join(historyDir, name),
        );
      this.store.put({
        ...primary,
        id: historyId,
        hash: digest("history|" + historyId),
        title: primary.title + "（同步历史副本）",
        tags: [...new Set((primary.tags || []).concat("同步历史副本"))],
        syncConflict: {
          key,
          revision: this.state.entries[key]?.revision || "",
          resolved: true,
          sourceTitle: primary.title,
        },
      });
      const directory = path.join(this.root, "library", primary.id);
      for (const name of Object.keys(snapshot.files))
        fs.copyFileSync(
          path.join(snapshot.directory, name),
          path.join(directory, name),
        );
      const replacement = {
        ...chosen,
        id: primary.id,
        hash: key,
        title:
          chosen.title === sourceTitle + "（同步冲突副本）"
            ? sourceTitle
            : chosen.title,
        tags: (chosen.tags || []).filter((t) => t !== "同步冲突"),
        added: primary.added,
      };
      delete replacement.syncConflict;
      this.store.put(replacement);
      this.markConflictResolved(chosen);
      this.state.entries[key] = {
        ...(this.state.entries[key] || {}),
        signature: "",
        resolveParents,
      };
      this.saveState();
    } finally {
      this.busy = false;
      this.controller = null;
    }
    return shouldSync ? this.sync() : { resolvedLocally: true };
  }
  async mergeConflict(id, { syncNow = true, keepInLibrary = true } = {}) {
    if (this.busy) throw Error("请等待同步结束");
    this.busy = true;
    this.controller = new AbortController();
    let shouldSync = false;
    try {
      const chosen = this.store.get(id);
      if (!chosen.syncConflict || chosen.syncConflict.resolved) throw Error("此冲突已处理或不存在");
      this.state = this.loadState();
      const { key, sourceTitle } = chosen.syncConflict;
      const primary = this.documents().find((d) => d.hash === key && !d.syncConflict);
      if (!primary) throw Error("原文献不存在");
      let resolveParents = [];
      if (syncNow) {
        const remote = await this.manifest();
        resolveParents = remote.value.documents[key] || [];
        shouldSync = true;
      } else {
        resolveParents = [...new Set([this.state.entries[key]?.revision, chosen.syncConflict.revision].filter(validHash))];
      }
      const primarySnap = await this.snapshot(primary, this.documents());
      const chosenSnap = await this.snapshot(chosen, this.documents());

      // Preserve pre-merge primary as a local history backup.
      const historyId = crypto.randomUUID(),
        historyDir = path.join(this.root, "library", historyId);
      fs.mkdirSync(historyDir, { recursive: true });
      for (const name of Object.keys(primarySnap.files))
        fs.copyFileSync(path.join(primarySnap.directory, name), path.join(historyDir, name));
      this.store.put({
        ...primary,
        id: historyId,
        hash: digest("history|" + historyId),
        title: primary.title + "（合并前历史副本）",
        tags: [...new Set((primary.tags || []).concat("同步历史副本"))],
        syncConflict: {
          key,
          revision: this.state.entries[key]?.revision || "",
          resolved: true,
          sourceTitle: primary.title,
        },
      });

      const combineText = (a, b) => {
        const ta = String(a || "").trim(), tb = String(b || "").trim();
        if (!ta) return tb;
        if (!tb || ta === tb) return ta;
        if (ta.includes(tb)) return ta;
        if (tb.includes(ta)) return tb;
        return `${ta}\n\n--- 合并自另一设备版本 ---\n${tb}`;
      };
      const stateRank = { 未读: 0, 在读: 1, 已读: 2 };
      const bestState = (stateRank[chosen.state] || 0) > (stateRank[primary.state] || 0) ? chosen.state : primary.state;
      const mergedFigs = [];
      const primaryFigMap = new Map((primary.figures || []).map((f) => [f.id, f]));
      const chosenFigMap = new Map((chosen.figures || []).map((f) => [f.id, f]));
      const figIds = [...new Set([...(primary.figures || []).map((f) => f.id), ...(chosen.figures || []).map((f) => f.id)])];
      const primaryDir = path.join(this.root, "library", primary.id);
      const chosenDir = path.join(this.root, "library", chosen.id);
      for (const fid of figIds) {
        const pf = primaryFigMap.get(fid), cf = chosenFigMap.get(fid);
        if (pf && !cf) { mergedFigs.push(pf); continue; }
        if (cf && !pf) {
          if (cf.image && fs.existsSync(path.join(chosenDir, cf.image)) && !fs.existsSync(path.join(primaryDir, cf.image)))
            fs.copyFileSync(path.join(chosenDir, cf.image), path.join(primaryDir, cf.image));
          for (const m of cf.chat || [])
            for (const att of m.attachments || [])
              if (att?.name && fs.existsSync(path.join(chosenDir, att.name)) && !fs.existsSync(path.join(primaryDir, att.name)))
                fs.copyFileSync(path.join(chosenDir, att.name), path.join(primaryDir, att.name));
          mergedFigs.push(cf);
          continue;
        }
        // Merge figure fields: prefer completed summary, union chat messages, combine notes.
        const mergedChat = [...(pf.chat || [])];
        const seenMsg = new Set(mergedChat.map((m) => m.id || `${m.role}:${m.content}`));
        for (const m of cf.chat || []) {
          const mk = m.id || `${m.role}:${m.content}`;
          if (!seenMsg.has(mk)) {
            seenMsg.add(mk);
            mergedChat.push(m);
            for (const att of m.attachments || [])
              if (att?.name && fs.existsSync(path.join(chosenDir, att.name)) && !fs.existsSync(path.join(primaryDir, att.name)))
                fs.copyFileSync(path.join(chosenDir, att.name), path.join(primaryDir, att.name));
          }
        }
        mergedFigs.push({
          ...pf,
          deleted: !!(pf.deleted && cf.deleted),
          favorite: !!(pf.favorite || cf.favorite),
          caption: pf.caption || cf.caption || "",
          captionTranslation: pf.captionTranslation || cf.captionTranslation || "",
          summary: pf.summary || cf.summary || null,
          analyzedAt: pf.summary ? pf.analyzedAt : cf.analyzedAt,
          model: pf.summary ? pf.model : cf.model,
          provider: pf.summary ? pf.provider : cf.provider,
          note: combineText(pf.note, cf.note),
          chat: mergedChat,
        });
      }
      const mergedDoc = {
        ...primary,
        ...fileProvenance(primary, chosen),
        title: primary.title || sourceTitle || chosen.title.replace(/（同步冲突副本）$/, ""),
        authors: primary.authors || chosen.authors || "",
        year: primary.year || chosen.year || "",
        journal: primary.journal || chosen.journal || "",
        doi: primary.doi || chosen.doi || "",
        folder: primary.folder || chosen.folder || "",
        state: bestState,
        starred: !!(primary.starred || chosen.starred),
        deleted: keepInLibrary ? false : !!(primary.deleted && chosen.deleted),
        tags: [...new Set([...(primary.tags || []), ...(chosen.tags || [])].filter((t) => t !== "同步冲突"))],
        note: combineText(primary.note, chosen.note),
        overview: primary.overview || chosen.overview || null,
        annotations: (() => {
          const map = new Map();
          for (const x of [...(primary.annotations || []), ...(chosen.annotations || [])]) {
            if (!x?.id) continue;
            const prev = map.get(x.id);
            if (!prev || (x.updatedAt || "") > (prev.updatedAt || "")) map.set(x.id, x);
          }
          return [...map.values()];
        })(),
        figures: mergedFigs,
      };
      delete mergedDoc.syncConflict;
      this.store.put(mergedDoc);
      this.markConflictResolved(chosen);
      this.state.entries[key] = {
        ...(this.state.entries[key] || {}),
        signature: "",
        resolveParents,
      };
      this.saveState();
    } finally {
      this.busy = false;
      this.controller = null;
    }
    return shouldSync ? this.sync() : { resolvedLocally: true };
  }
}
module.exports = { WebDAVSync, publicDocument, encryptConfigBundle, decryptConfigBundle };
