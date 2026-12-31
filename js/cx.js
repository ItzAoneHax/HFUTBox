/* =========================================================
 * 超星学习通协议与数据层（零外部依赖，三端通用）
 *  - 传输：浏览器/Windows 走 /cx_proxy 与流式 /cx_download；Android 走 HXNative.cxRequestAsync / cxDownloadFile
 *  - 登录：学习通 App 扫码登录 + 手机号密码登录（纯 JS AES-128-CBC，兼容 file:// 与 HTTPS）
 *  - 能力：课程列表、课程资料（含子文件夹与流式下载）、章节嵌入课件（含仅预览合 PDF）、
 *    作业看板与详情附件、线上考试倒计时、全局通知中心、待办与原生提醒联动
 * ========================================================= */
window.CX = (() => {
  'use strict';

  const DEFAULT_AES_KEY = 'u2oh6Vu^HWe4_AES';
  const KEYS = {
    session: 'cx.session.v1',
    accounts: 'cx.accounts.v1',
    prefs: 'cx.prefs.v1',
    cache: 'cx.cache.v1',
    downloaded: 'cx.downloaded.v1',
    notified: 'cx.notified.v1',
    reminders: 'cx.reminders.v1',
    courseMap: 'cx.coursemap.v1'
  };

  const DEFAULT_PREFS = {
    autoSyncTasks: true,
    remindLeads: [24, 2],   // 截止前提醒（小时）
    includeExams: true,
    showArchived: false,
    ignoredWorks: [],       // 用户手动忽略的作业 ID（如不计分进度标记）
    dismissedTasks: []      // 用户从待办中移除的 sourceId，后续同步不再自动加回
  };

  const listeners = new Set();
  const tokenMem = new Map();
  function emit(ev, detail) {
    listeners.forEach(fn => { try { fn(ev, detail); } catch {} });
    try { window.dispatchEvent(new CustomEvent('cx-' + ev, { detail })); } catch {}
  }
  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function readJson(k, fb) {
    try {
      const v = JSON.parse(localStorage.getItem(k));
      return v == null ? fb : v;
    } catch { return fb; }
  }
  function writeJson(k, v) {
    try {
      if (v == null) localStorage.removeItem(k);
      else localStorage.setItem(k, JSON.stringify(v));
      return true;
    } catch {
      window.dispatchEvent(new Event('storage-failed'));
      return false;
    }
  }

  /* =========================================================
   * 1. 纯 JS AES-128-CBC (PKCS7 + Base64) — 兼容 Android file://
   * ========================================================= */
  const SBOX = new Uint8Array([
    0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
    0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
    0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
    0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
    0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
    0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
    0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
    0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
    0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
    0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
    0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
    0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
    0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
    0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
    0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
    0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16
  ]);
  const RCON = [0x00,0x01,0x02,0x04,0x08,0x10,0x20,0x40,0x80,0x1b,0x36];
  const xtime = a => ((a & 0x80) ? ((a << 1) ^ 0x1b) : (a << 1)) & 0xff;

  function aesExpandKey(key) {
    const w = new Uint8Array(176);
    w.set(key);
    for (let i = 16; i < 176; i += 4) {
      let t0 = w[i - 4], t1 = w[i - 3], t2 = w[i - 2], t3 = w[i - 1];
      if ((i & 15) === 0) {
        const tmp = t0;
        t0 = SBOX[t1] ^ RCON[i >> 4];
        t1 = SBOX[t2];
        t2 = SBOX[t3];
        t3 = SBOX[tmp];
      }
      w[i] = w[i - 16] ^ t0;
      w[i + 1] = w[i - 15] ^ t1;
      w[i + 2] = w[i - 14] ^ t2;
      w[i + 3] = w[i - 13] ^ t3;
    }
    return w;
  }

  function aesEncryptBlock(block, rk) {
    const s = new Uint8Array(16);
    for (let i = 0; i < 16; i++) s[i] = block[i] ^ rk[i];
    for (let r = 1; r <= 10; r++) {
      for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]];
      let t = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t;
      t = s[2]; s[2] = s[10]; s[10] = t; t = s[6]; s[6] = s[14]; s[14] = t;
      t = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t;
      if (r < 10) {
        for (let c = 0; c < 16; c += 4) {
          const a0 = s[c], a1 = s[c + 1], a2 = s[c + 2], a3 = s[c + 3];
          const x = a0 ^ a1 ^ a2 ^ a3;
          s[c] = a0 ^ x ^ xtime(a0 ^ a1);
          s[c + 1] = a1 ^ x ^ xtime(a1 ^ a2);
          s[c + 2] = a2 ^ x ^ xtime(a2 ^ a3);
          s[c + 3] = a3 ^ x ^ xtime(a3 ^ a0);
        }
      }
      const off = r * 16;
      for (let i = 0; i < 16; i++) s[i] ^= rk[off + i];
    }
    return s;
  }

  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(str));
    const s = unescape(encodeURIComponent(String(str)));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function bytesToB64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function b64ToBytes(b64) {
    const bin = atob(String(b64 || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function encryptAesCbc(plainBytes, keyBytes, ivBytes) {
    const pad = 16 - (plainBytes.length % 16);
    const data = new Uint8Array(plainBytes.length + pad);
    data.set(plainBytes);
    data.fill(pad, plainBytes.length);
    const rk = aesExpandKey(keyBytes);
    const out = new Uint8Array(data.length);
    let prev = ivBytes;
    const xored = new Uint8Array(16);
    for (let i = 0; i < data.length; i += 16) {
      for (let j = 0; j < 16; j++) xored[j] = data[i + j] ^ prev[j];
      const enc = aesEncryptBlock(xored, rk);
      out.set(enc, i);
      prev = enc;
    }
    return out;
  }

  function encryptChaoxing(text, key = DEFAULT_AES_KEY) {
    const kb = utf8Bytes(key);
    return bytesToB64(encryptAesCbc(utf8Bytes(text), kb, kb));
  }

  /* =========================================================
   * 2. Cookie、会话、多账号与偏好
   * ========================================================= */
  // 主机/节点私有会话 Cookie（严禁跨子域写入全局登录态，否则会污染 mooc1/mooc2/notice 路由与会话）
  const HOST_ONLY_COOKIES = new Set([
    'jsessionid', 'route', 'k8s', 'serverid', 'session', 'acw_tc', 'awsalb', 'awsalbcors'
  ]);
  // 超星 .chaoxing.com 跨子域核心认证 Cookie
  const CORE_AUTH_COOKIES = new Set([
    'uid', '_uid', 'vc3', 'uf', '_d', 'fid', 'xxtenc', 'cx_p_token', 'p_auth_token', 'dsstash_log'
  ]);

  function parseCookies(str) {
    const map = {};
    String(str || '').split(';').forEach(seg => {
      const s = seg.trim();
      const idx = s.indexOf('=');
      if (idx > 0) {
        const k = s.slice(0, idx).trim();
        const v = s.slice(idx + 1).trim();
        if (k) map[k] = v;
      }
    });
    return map;
  }
  function isDeletedCookieValue(v) {
    const s = String(v == null ? '' : v).trim().replace(/^["']|["']$/g, '');
    return !s || s.toLowerCase() === 'deleted' || s.toLowerCase() === 'null' || s.toLowerCase() === 'undefined';
  }
  function parseSetCookieLine(line) {
    const parts = String(line || '').split(';').map(x => x.trim()).filter(Boolean);
    if (!parts.length) return null;
    const eq = parts[0].indexOf('=');
    if (eq <= 0) return null;
    const name = parts[0].slice(0, eq).trim();
    const value = parts[0].slice(eq + 1).trim();
    const skip = new Set(['path', 'domain', 'expires', 'max-age', 'samesite', 'secure', 'httponly']);
    if (!name || skip.has(name.toLowerCase())) return null;
    let domain = '';
    let expired = false;
    for (let i = 1; i < parts.length; i++) {
      const seg = parts[i];
      const si = seg.indexOf('=');
      if (si <= 0) continue;
      const ak = seg.slice(0, si).trim().toLowerCase();
      const av = seg.slice(si + 1).trim();
      if (ak === 'domain') domain = av.toLowerCase();
      else if (ak === 'max-age') {
        const n = Number(av);
        if (Number.isFinite(n) && n <= 0) expired = true;
      } else if (ak === 'expires') {
        const ts = Date.parse(av);
        if (Number.isFinite(ts) && ts <= Date.now()) expired = true;
      }
    }
    return { name, value, domain, expired };
  }
  function extractSetCookies(headers, opts = {}) {
    const { forAuthUpdate = false } = opts;
    const map = {};
    const list = headers && Array.isArray(headers['set-cookie']) ? headers['set-cookie'] : [];
    list.forEach(line => {
      const parsed = parseSetCookieLine(line);
      if (!parsed) return;
      const lk = parsed.name.toLowerCase();
      if (parsed.expired || isDeletedCookieValue(parsed.value)) return;
      if (forAuthUpdate) {
        if (HOST_ONLY_COOKIES.has(lk)) return;
        const isRootDomain = !parsed.domain
          || parsed.domain === '.chaoxing.com' || parsed.domain === 'chaoxing.com'
          || parsed.domain === '.xuexitong.com' || parsed.domain === 'xuexitong.com';
        if (!isRootDomain) return;
        if (!parsed.domain && !CORE_AUTH_COOKIES.has(lk)) return;
      }
      map[parsed.name] = parsed.value;
    });
    return map;
  }
  function sanitizeSessionCookie(cookieStr) {
    const map = parseCookies(cookieStr);
    const out = [];
    for (const [k, v] of Object.entries(map)) {
      const lk = k.toLowerCase();
      if (HOST_ONLY_COOKIES.has(lk)) continue;
      if (isDeletedCookieValue(v)) continue;
      out.push(`${k}=${v}`);
    }
    return out.join('; ');
  }
  function mergeCookies(baseStr, extra, opts = {}) {
    const { protectAuth = false } = opts;
    const cur = parseCookies(baseStr);
    const add = typeof extra === 'string' ? parseCookies(extra) : (extra || {});
    for (const [k, v] of Object.entries(add)) {
      const lk = k.toLowerCase();
      if (protectAuth) {
        if (HOST_ONLY_COOKIES.has(lk) || isDeletedCookieValue(v)) continue;
        if (lk === 'fid' && (v === '-1' || v === '0') && cur[k] && cur[k] !== '-1' && cur[k] !== '0') continue;
        if ((lk === 'uid' || lk === '_uid') && cur[k] && String(cur[k]) !== String(v)) continue;
      }
      cur[k] = v;
    }
    return Object.entries(cur).filter(([, v]) => !isDeletedCookieValue(v)).map(([k, v]) => `${k}=${v}`).join('; ');
  }

  function getPrefs() {
    const p = Object.assign({}, DEFAULT_PREFS, readJson(KEYS.prefs, {}));
    if (!Array.isArray(p.remindLeads)) p.remindLeads = [24, 2];
    if (!Array.isArray(p.ignoredWorks)) p.ignoredWorks = [];
    if (!Array.isArray(p.dismissedTasks)) p.dismissedTasks = [];
    return p;
  }
  function updatePrefs(patch) {
    const next = Object.assign(getPrefs(), patch);
    writeJson(KEYS.prefs, next);
    emit('prefs', next);
    return next;
  }

  function getSession() {
    const s = readJson(KEYS.session, null);
    if (!s || !s.cookie || !s.uid) return null;
    // 自愈：清理旧版写入的主机级污染 Cookie（route/JSESSIONID 等），并从已保存账号补回缺失的核心凭证
    const cleaned = sanitizeSessionCookie(s.cookie);
    const curMap = parseCookies(cleaned);
    let healed = cleaned;
    const acc = getAccounts().find(a => String(a.uid) === String(s.uid) && a.cookie);
    if (acc) {
      const accClean = sanitizeSessionCookie(acc.cookie);
      const accMap = parseCookies(accClean);
      let needRestore = false;
      for (const [k, v] of Object.entries(accMap)) {
        const lk = k.toLowerCase();
        if (!CORE_AUTH_COOKIES.has(lk)) continue;
        const curV = curMap[k];
        if (!curV || (lk === 'fid' && (curV === '-1' || curV === '0') && v !== '-1' && v !== '0')) {
          curMap[k] = v;
          needRestore = true;
        }
      }
      if (needRestore) {
        healed = Object.entries(curMap).map(([k, v]) => `${k}=${v}`).join('; ');
      }
    }
    if (healed && healed !== s.cookie) {
      const next = { ...s, cookie: healed };
      writeJson(KEYS.session, next);
      return next;
    }
    return s;
  }
  function getAccounts() {
    const arr = readJson(KEYS.accounts, []);
    return Array.isArray(arr) ? arr.filter(a => a && a.uid) : [];
  }
  function saveSession(data) {
    if (!data || !data.cookie) return null;
    const cleanCookie = sanitizeSessionCookie(data.cookie) || data.cookie;
    const cm = parseCookies(cleanCookie);
    const uid = String(data.uid || cm.UID || cm._uid || '').trim();
    if (!uid) return null;
    const prev = getSession();
    const same = prev && String(prev.uid) === uid;
    tokenMem.clear();
    const sess = Object.assign(same ? { ...prev } : {}, data, {
      uid,
      name: (data.name || (same ? prev.name : '') || '学习通用户').trim(),
      school: (data.school || (same ? prev.school : '') || '').trim(),
      avatar: String(data.avatar || (same ? prev.avatar : '') || `https://photo.chaoxing.com/p/${uid}_80`).replace(/^http:\/\//i, 'https://'),
      cookie: cleanCookie,
      isExpired: false,
      updatedAt: Date.now()
    });
    writeJson(KEYS.session, sess);
    let list = getAccounts().filter(a => String(a.uid) !== uid);
    list.unshift({ ...sess });
    if (list.length > 5) list = list.slice(0, 5);
    writeJson(KEYS.accounts, list);
    emit('session', sess);
    return sess;
  }
  function switchAccount(uid) {
    const hit = getAccounts().find(a => String(a.uid) === String(uid));
    if (!hit || hit.isExpired || !hit.cookie) return null;
    tokenMem.clear();
    return saveSession(hit);
  }
  function logoutCurrent() {
    tokenMem.clear();
    writeJson(KEYS.session, null);
    emit('session', null);
  }
  function removeAccount(uid) {
    const id = String(uid);
    const allCache = readJson(KEYS.cache, {});
    delete allCache[id];
    writeJson(KEYS.cache, allCache);
    const cur = getSession();
    const next = getAccounts().filter(a => String(a.uid) !== id);
    writeJson(KEYS.accounts, next);
    if (cur && String(cur.uid) === id) logoutCurrent();
  }
  function markSessionExpired(reason) {
    const cur = getSession();
    if (!cur) return;
    const next = { ...cur, isExpired: true };
    writeJson(KEYS.session, next);
    const list = getAccounts().map(a => String(a.uid) === String(cur.uid) ? { ...a, isExpired: true } : a);
    writeJson(KEYS.accounts, list);
    emit('expired', { reason: reason || '学习通会话已失效，请重新登录' });
    emit('session', next);
  }
  function clearAllData() {
    Object.values(KEYS).forEach(k => { try { localStorage.removeItem(k); } catch {} });
    if (window.HXNative && HXNative.syncDeadlineReminders) {
      try { HXNative.syncDeadlineReminders('[]'); } catch {}
    }
    emit('session', null);
  }

  /* ---------- 按账号隔离的本地缓存 ---------- */
  function activeUid() {
    const s = getSession();
    if (s && s.uid) return String(s.uid);
    const acc = getAccounts()[0];
    return acc ? String(acc.uid) : '';
  }
  function getCache(uid = activeUid()) {
    if (!uid) return null;
    const all = readJson(KEYS.cache, {});
    return all[String(uid)] || null;
  }
  function patchCache(patch, uid = activeUid()) {
    if (!uid) return null;
    const all = readJson(KEYS.cache, {});
    const cur = Object.assign({
      courses: [],
      worksByCourse: {},
      examsByCourse: {},
      notices: [],
      noticesLastId: '',
      noticesLastPage: false,
      materialBaseline: {},
      updatedAt: 0
    }, all[String(uid)] || {}, patch);
    all[String(uid)] = cur;
    return writeJson(KEYS.cache, all) ? cur : null;
  }

  function getDownloadedMap() { return readJson(KEYS.downloaded, {}); }
  function markDownloaded(key, fileName) {
    const map = getDownloadedMap();
    map[String(key)] = { ts: Date.now(), fileName: fileName || '' };
    const entries = Object.entries(map).sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0)).slice(0, 400);
    writeJson(KEYS.downloaded, Object.fromEntries(entries));
  }
  function isDownloaded(key) { return !!getDownloadedMap()[String(key)]; }

  /* =========================================================
   * 3. 传输层（Android 原生 / 代理 + 并发节流队列）
   * ========================================================= */
  let cbSeq = 0;
  const cbWait = {};
  window.__cxCB = (id, out) => {
    const fn = cbWait[id];
    if (fn) { delete cbWait[id]; fn(out); }
  };

  async function rawRequest(opts) {
    const timeout = opts.timeout || 25000;
    const payload = JSON.stringify({
      url: opts.url,
      method: opts.method || 'GET',
      headers: opts.headers || {},
      form: opts.form || null,
      body: opts.body !== undefined ? opts.body : null,
      binary: !!opts.binary,
      followRedirects: opts.followRedirects !== false,
      maxHops: opts.maxHops != null ? opts.maxHops : 8,
      timeout
    });
    if (window.HXNative && HXNative.cxRequestAsync) {
      return await new Promise((resolve, reject) => {
        const id = 'cx' + (++cbSeq);
        const timer = setTimeout(() => {
          delete cbWait[id];
          reject(new Error('请求超时'));
        }, timeout + 5000);
        cbWait[id] = out => {
          clearTimeout(timer);
          resolve(typeof out === 'string' ? JSON.parse(out) : out);
        };
        try { HXNative.cxRequestAsync(payload, `window.__cxCB('${id}',`); }
        catch (e) { clearTimeout(timer); delete cbWait[id]; reject(e); }
      });
    }
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const abort = () => ctrl?.abort();
    opts.signal?.addEventListener('abort', abort, { once: true });
    const timer = ctrl ? setTimeout(abort, timeout + (opts.login ? 1000 : 10000)) : null;
    try {
      const res = await fetch('/cx_proxy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        signal: ctrl?.signal
      });
      if (!res.ok) return { status: res.status, url: opts.url, body: '', headers: { 'set-cookie': [] } };
      return await res.json();
    } catch (e) {
      return { status: 0, url: opts.url, error: e?.name === 'AbortError' ? '请求超时' : (e?.message || '网络连接失败'), headers: { 'set-cookie': [] } };
    } finally {
      opts.signal?.removeEventListener('abort', abort);
      if (timer) clearTimeout(timer);
    }
  }

  /* 节流队列：最大并发 2，派发间隔 ≥ 160ms，防超星 WAF 频限 */
  const MAX_CONC = 2;
  const MIN_GAP_MS = 160;
  let inFlight = 0;
  let lastDispatch = 0;
  const queue = [];

  function runQueued(fn) {
    return new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject });
      drainQueue();
    });
  }
  function drainQueue() {
    if (inFlight >= MAX_CONC || !queue.length) return;
    const wait = Math.max(0, lastDispatch + MIN_GAP_MS - Date.now());
    if (wait > 0) {
      setTimeout(drainQueue, wait);
      return;
    }
    const job = queue.shift();
    inFlight++;
    lastDispatch = Date.now();
    Promise.resolve().then(job.fn).then(
      v => { inFlight--; job.resolve(v); drainQueue(); },
      e => { inFlight--; job.reject(e); drainQueue(); }
    );
  }

  function isLoginRedirect(res) {
    if (!res) return false;
    if (res.status === 401) return true;
    const u = String(res.url || '').toLowerCase();
    if (u.includes('passport2.chaoxing.com/login') || u.includes('passport2.xuexitong.com/login')) return true;
    const body = String(res.body || '');
    if (body.length < 3000 && /无效的用户|请先登录|登录已过期/.test(body)) return true;
    return false;
  }

  async function authedRequest(opts) {
    const sess = getSession();
    if (!sess || !sess.cookie || sess.isExpired) {
      throw Object.assign(new Error('请先登录学习通'), { code: 'NO_SESSION' });
    }
    const headers = Object.assign({ Cookie: sess.cookie }, opts.headers || {});
    const res = await runQueued(() => rawRequest({ ...opts, headers }));
    if (opts.checkAuth !== false && isLoginRedirect(res)) {
      // 若账号列表中仍有未污染的原始会话凭证，先尝试用其重试一次再判定失效
      if (!opts._retriedAccount) {
        const acc = getAccounts().find(a => String(a.uid) === String(sess.uid) && !a.isExpired && a.cookie);
        const accClean = acc ? sanitizeSessionCookie(acc.cookie) : '';
        if (accClean && accClean !== sess.cookie) {
          const retryHeaders = Object.assign({ Cookie: accClean }, opts.headers || {});
          const retryRes = await runQueued(() => rawRequest({ ...opts, headers: retryHeaders }));
          if (retryRes && retryRes.status > 0 && !isLoginRedirect(retryRes)) {
            const latest = getSession();
            if (latest && latest.uid === sess.uid) {
              latest.cookie = accClean;
              latest.isExpired = false;
              writeJson(KEYS.session, latest);
            }
            return retryRes;
          }
        }
      }
      // 仅当主接口鉴权失败（或复核 backclazzdata 也失效）时才标记整账号过期，避免个别第三方课程误杀登录态
      const isCoreUrl = /backclazzdata|accountManage/i.test(String(opts.url || ''));
      let confirmedExpired = isCoreUrl;
      if (!confirmedExpired) {
        try {
          const probe = await rawRequest({
            url: 'https://mooc1-api.chaoxing.com/mycourse/backclazzdata?view=json&rss=1',
            method: 'GET',
            headers: { Cookie: sess.cookie },
            timeout: 12000
          });
          if (isLoginRedirect(probe)) confirmedExpired = true;
          else if (probe && probe.status === 200) {
            try {
              const pj = JSON.parse(probe.body || '{}');
              if (pj && pj.result != null && Number(pj.result) !== 1 && !Array.isArray(pj.channelList)) {
                confirmedExpired = true;
              }
            } catch { confirmedExpired = true; }
          }
        } catch {}
      }
      if (confirmedExpired) {
        markSessionExpired('登录态已失效，请重新登录');
        throw Object.assign(new Error('登录态已失效，请重新登录'), { code: 'EXPIRED' });
      }
      throw new Error('该课程或子页面暂时无法访问');
    }
    if (!res || res.status === 0) {
      throw new Error(res?.error || '网络连接失败，请稍后重试');
    }
    // 仅在 2xx/3xx 非登录跳转响应中提取安全的 .chaoxing.com 核心认证 Cookie，并同步更新 session 与 accounts
    if (res.status >= 200 && res.status < 400 && res.headers && Array.isArray(res.headers['set-cookie']) && res.headers['set-cookie'].length) {
      const safeAdd = extractSetCookies(res.headers, { forAuthUpdate: true });
      if (Object.keys(safeAdd).length) {
        const latest = getSession();
        if (latest && latest.uid === sess.uid && !latest.isExpired) {
          const merged = mergeCookies(latest.cookie, safeAdd, { protectAuth: true });
          if (merged && merged !== latest.cookie) {
            latest.cookie = merged;
            writeJson(KEYS.session, latest);
            const accList = getAccounts().map(a => String(a.uid) === String(latest.uid) ? { ...a, cookie: merged } : a);
            writeJson(KEYS.accounts, accList);
          }
        }
      }
    }
    return res;
  }

  /* =========================================================
   * 4. 登录：扫码登录 & 手机号密码登录
   * ========================================================= */
  function parseDom(htmlStr) {
    return new DOMParser().parseFromString(String(htmlStr || ''), 'text/html');
  }

  // Windows 登录页和二维码可改走宿主 HTTPS。一次登录沿用已选通道，绝不重放密码表单。
  function desktopLogin(opts, signal) {
    const bridge = window.chrome.webview;
    const url = new URL(opts.url);
    const id = 'cxauth_' + (++cbSeq);
    return new Promise(resolve => {
      const finish = result => {
        clearTimeout(timer);
        bridge.removeEventListener('message', receive);
        signal?.removeEventListener('abort', abort);
        resolve(result);
      };
      const receive = ({ data }) => {
        if (data?.type === 'cxLogin' && data.id === id) finish(data);
      };
      const abort = () => finish({ status: 0, error: 'timeout' });
      const timer = setTimeout(abort, (opts.timeout || 6000) + 1000);
      bridge.addEventListener('message', receive);
      signal?.addEventListener('abort', abort, { once: true });
      try {
        bridge.postMessage(JSON.stringify({
          cmd: 'cxLogin', id, op: url.pathname.split('/').pop(),
          uuid: url.searchParams.get('uuid'), cookie: opts.headers?.Cookie, form: opts.form
        }));
      } catch { finish({ status: 0, error: 'connection' }); }
    });
  }

  function checkLoginActive(signal) {
    if (signal?.aborted) throw new Error('已取消登录');
  }

  const isLoginPage = res => !!res.body && /["'](?:uuid|pwd)["']|transferKey/i.test(res.body);
  const isQrImage = res => /^(iVBORw0KGgo|\/9j\/|R0lGOD)/.test(res.b64 || '');

  async function requestLogin(opts, flow, validate) {
    const { signal } = flow;
    checkLoginActive(signal);
    if (!window.HXDesktop) {
      const res = await rawRequest({ ...opts, timeout: undefined });
      checkLoginActive(signal);
      if (res.status !== 200) throw new Error('无法连接学习通登录服务');
      return res;
    }
    const canSwitch = opts.method === 'GET' && validate && !flow.native && HXDesktop.cxLogin && window.chrome?.webview;
    let res = flow.native ? await desktopLogin(opts, signal)
      : await rawRequest({ timeout: canSwitch ? 3000 : 6000, ...opts, signal, login: true });
    checkLoginActive(signal);
    const unavailable = [0, 502, 503, 504].includes(res.status) || (res.status === 200 && validate && !validate(res));
    if (canSwitch && unavailable && !/certificate|CERT_VERIFY/i.test(res.error || '')) {
      flow.native = true;
      res = await desktopLogin(opts, signal);
      checkLoginActive(signal);
    }
    if (res.status === 200) return res;
    if (/certificate|CERT_VERIFY/i.test(res.error || '')) throw new Error('学习通证书验证失败，请检查系统时间和网络代理');
    if (res.status) throw new Error(`学习通登录服务异常（HTTP ${res.status}）`);
    if (/超时|timed? ?out|10060/i.test(res.error || '')) throw new Error('连接学习通超时，请检查网络或代理后重试');
    throw new Error('无法连接学习通，请检查网络或代理后重试');
  }

  async function loginPage(flow) {
    const res = await requestLogin({
      url: 'https://passport2.chaoxing.com/login?fid=&newversion=true&refer=https%3A%2F%2Fi.chaoxing.com',
      method: 'GET'
    }, flow, isLoginPage);
    if (!res.body || (window.HXDesktop && !isLoginPage(res)))
      throw new Error('未收到学习通登录页，请检查网络后重试');
    return res;
  }

  function loginResult(res) {
    let data;
    try { data = JSON.parse(res.body); } catch {}
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('学习通登录响应异常，请稍后重试');
    return data;
  }

  async function initQrLogin(signal) {
    const flow = { signal };
    const initRes = await loginPage(flow);
    const doc = parseDom(initRes.body);
    const uuid = doc.querySelector('#uuid, input[name="uuid"]')?.getAttribute('value')
      || (initRes.body.match(/id=["']uuid["'][^>]*value=["']([^"']+)["']/) || [])[1] || '';
    const enc = doc.querySelector('#enc, input[name="enc"]')?.getAttribute('value')
      || (initRes.body.match(/id=["']enc["'][^>]*value=["']([^"']+)["']/) || [])[1] || '';
    if (!uuid || !enc) throw new Error('未能初始化扫码参数，请刷新重试');
    let cookie = mergeCookies('', extractSetCookies(initRes.headers));
    const qrRes = await requestLogin({
      url: `https://passport2.chaoxing.com/createqr?uuid=${encodeURIComponent(uuid)}&fid=-1`,
      method: 'GET',
      binary: true,
      headers: { Cookie: cookie, Referer: 'https://passport2.chaoxing.com/login' }
    }, flow, isQrImage);
    if (!qrRes.b64 || (window.HXDesktop && !isQrImage(qrRes))) throw new Error('未收到有效二维码，请刷新重试');
    cookie = mergeCookies(cookie, extractSetCookies(qrRes.headers));
    return {
      uuid,
      enc,
      native: flow.native,
      cookie,
      qrDataUrl: 'data:image/png;base64,' + qrRes.b64
    };
  }

  async function pollQrStatus(qrState, signal) {
    const res = await requestLogin({
      url: 'https://passport2.chaoxing.com/getauthstatus',
      method: 'POST',
      form: { enc: qrState.enc, uuid: qrState.uuid },
      followRedirects: false,
      headers: {
        Cookie: qrState.cookie,
        'X-Requested-With': 'XMLHttpRequest',
        Origin: 'https://passport2.chaoxing.com',
        Referer: 'https://passport2.chaoxing.com/login'
      }
    }, { signal, native: qrState.native });
    const nextCookie = mergeCookies(qrState.cookie, extractSetCookies(res.headers));
    const obj = loginResult(res);
    if (obj.status === true) {
      const profile = await fetchProfile(nextCookie, { signal, native: qrState.native }).catch(() => ({}));
      checkLoginActive(signal);
      const sess = saveSession({ ...profile, cookie: nextCookie });
      if (!sess) throw new Error('扫码成功但未收到有效登录凭证');
      return { state: 'confirmed', session: sess };
    }
    const type = String(obj.type || '');
    const mes = String(obj.mes || obj.msg || '');
    if (type === '2' || /失效/.test(mes)) return { state: 'expired', cookie: nextCookie, message: '二维码已过期' };
    if (type === '4' || /已扫描|确认/.test(mes)) return { state: 'scanned', cookie: nextCookie, message: '已扫码，请在学习通确认' };
    return { state: 'waiting', cookie: nextCookie, message: '等待扫码' };
  }

  async function loginWithPassword(phone, password, signal) {
    const uname = String(phone || '').trim();
    const pwd = String(password || '');
    if (!uname || !pwd) throw new Error('请输入手机号和密码');
    const flow = { signal };
    const initRes = await loginPage(flow);
    let cookie = mergeCookies('', extractSetCookies(initRes.headers));
    const keyMatch = String(initRes.body || '').match(/transferKey\s*=\s*["']([^"']+)["']/);
    const tkey = (keyMatch && keyMatch[1] && keyMatch[1].length === 16) ? keyMatch[1] : DEFAULT_AES_KEY;
    const res = await requestLogin({
      url: 'https://passport2.chaoxing.com/fanyalogin',
      method: 'POST',
      timeout: 10000,
      followRedirects: false,
      form: {
        fid: '-1',
        uname: encryptChaoxing(uname, tkey),
        password: encryptChaoxing(pwd, tkey),
        refer: 'https%3A%2F%2Fi.chaoxing.com',
        t: 'true',
        forbidotherlogin: '0',
        validate: '',
        doubleFactorLogin: '0',
        independentId: '0',
        independentNameId: '0'
      },
      headers: {
        Cookie: cookie,
        'X-Requested-With': 'XMLHttpRequest',
        Origin: 'https://passport2.chaoxing.com',
        Referer: 'https://passport2.chaoxing.com/login'
      }
    }, flow);
    cookie = mergeCookies(cookie, extractSetCookies(res.headers));
    const obj = loginResult(res);
    if (obj.status !== true) {
      const msg = String(obj.msg2 || obj.msg || obj.mes || '');
      if (/验证|滑块|短信|二次/.test(msg)) {
        throw new Error('当前账号触发安全验证，请切换「扫码登录」');
      }
      throw new Error(msg || '学习通未确认登录，请稍后重试');
    }
    const profile = await fetchProfile(cookie, flow).catch(() => ({}));
    checkLoginActive(signal);
    const sess = saveSession({ ...profile, cookie });
    if (!sess) throw new Error('登录成功但未获取到会话凭证');
    return sess;
  }

  async function fetchProfile(cookie, flow = {}) {
    const cm = parseCookies(cookie);
    const uid = String(cm.UID || cm._uid || '');
    const res = await requestLogin({
      url: 'https://passport2.chaoxing.com/mooc/accountManage',
      timeout: 3500,
      method: 'GET',
      headers: { Cookie: cookie }
    }, flow);
    const doc = parseDom(res.body || '');
    const name = (doc.querySelector('#messageName')?.textContent
      || doc.querySelector('.personalName')?.textContent || '').trim();
    const avatarEl = doc.querySelector('.headPic_dl img, #mainphoto');
    const avatarRaw = avatarEl ? (avatarEl.getAttribute('src') || '') : '';
    const avatar = avatarRaw
      ? avatarRaw.replace(/^http:\/\//i, 'https://')
      : (uid ? `https://photo.chaoxing.com/p/${uid}_80` : '');
    let school = '';
    const unitEl = doc.querySelector('#schoolName, .schoolName');
    if (unitEl) school = unitEl.textContent.trim();
    return { uid, name: name || '学习通用户', avatar, school };
  }

  /* =========================================================
   * 5. 课程列表与课程令牌（enc / workEnc / examEnc / openc）
   * ========================================================= */

  function parseDateTimeMs(raw) {
    if (raw == null || raw === '') return 0;
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return raw > 1e12 ? raw : (raw > 1e9 ? raw * 1000 : 0);
    }
    const s = String(raw).trim();
    if (/^\d{10,13}$/.test(s)) {
      const n = Number(s);
      return n > 1e12 ? n : n * 1000;
    }
    const m = s.match(/(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (!m) return 0;
    const d = new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    return Number.isNaN(d.getTime()) ? 0 : d.getTime();
  }

  function readActiveTimetableContext(nowMs = Date.now()) {
    try {
      const meta = JSON.parse(localStorage.getItem('portal.e5.meta') || 'null');
      const sems = Array.isArray(meta?.semesters) ? meta.semesters : [];
      if (!sems.length) return { semStartMs: 0, courseNorms: new Set() };
      const d = new Date(nowMs);
      const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const cur = sems.find(s => s && s.startDate <= today && s.endDate >= today);
      if (!cur) return { semStartMs: 0, courseNorms: new Set() };
      const semStartMs = parseDateTimeMs(cur.startDate);
      const courseNorms = new Set();
      try {
        const tbl = JSON.parse(localStorage.getItem('portal.e5.table.' + cur.id) || 'null');
        Object.values(tbl?.lessonMap || {}).forEach(l => {
          const n = normalizeCourseName(l?.courseName || l?.nameZh || '');
          if (n) courseNorms.add(n);
        });
      } catch {}
      return { semStartMs, courseNorms };
    } catch {
      return { semStartMs: 0, courseNorms: new Set() };
    }
  }

  function classifyCourses(list, nowMs = Date.now()) {
    if (!Array.isArray(list) || !list.length) return list || [];
    const DAY = 86400 * 1000;
    const { semStartMs, courseNorms } = readActiveTimetableContext(nowMs);
    const inTimetable = name => {
      if (!courseNorms.size || !name) return false;
      const cn = normalizeCourseName(name);
      if (!cn) return false;
      if (courseNorms.has(cn)) return true;
      for (const tn of courseNorms) {
        if (cn.length >= 2 && tn.length >= 2 && (cn.includes(tn) || tn.includes(cn))) return true;
      }
      return false;
    };

    // 找出当前非显式结课课程中最新且已开课的学期 sectionId 及其时间锚点
    const secBounds = new Map(); // sectionId -> { minTs, maxTs }
    let latestSectionId = 0;
    for (const c of list) {
      const explicit = Boolean(c.archivedExplicit != null ? c.archivedExplicit : c.archived)
        || (c.endTs > 0 && c.endTs < nowMs);
      if (explicit) continue;
      const sec = Number(c.sectionId || 0) || 0;
      const ts = c.beginTs || c.createTs || 0;
      if (sec > 0) {
        if (!ts || ts <= nowMs + 45 * DAY) {
          if (sec > latestSectionId) latestSectionId = sec;
        }
        if (ts > 0 && ts <= nowMs + 45 * DAY) {
          const b = secBounds.get(sec) || { minTs: ts, maxTs: ts };
          if (ts < b.minTs) b.minTs = ts;
          if (ts > b.maxTs) b.maxTs = ts;
          secBounds.set(sec, b);
        }
      }
    }
    const latestAnchor = latestSectionId ? (secBounds.get(latestSectionId)?.minTs || 0) : 0;

    return list.map(c => {
      const explicit = Boolean(c.archivedExplicit != null ? c.archivedExplicit : c.archived)
        || (c.endTs > 0 && c.endTs < nowMs);
      if (explicit) {
        return { ...c, archivedExplicit: true, pastTerm: false, archived: true };
      }
      const sec = Number(c.sectionId || 0) || 0;
      const ts = c.beginTs || c.createTs || 0;
      let pastTerm = false;
      if (!inTimetable(c.name)) {
        if (sec > 0 && latestSectionId > 0 && sec < latestSectionId) {
          if (!ts
            || (latestAnchor > 0 && latestAnchor - ts >= 55 * DAY)
            || (semStartMs > 0 && ts < semStartMs - 45 * DAY)) {
            pastTerm = true;
          }
        } else if (sec === 0 && ts > 0) {
          if ((semStartMs > 0 && ts < semStartMs - 60 * DAY) || (nowMs - ts > 190 * DAY)) {
            pastTerm = true;
          }
        } else if (latestSectionId === 0 && semStartMs > 0 && ts > 0 && ts < semStartMs - 60 * DAY) {
          pastTerm = true;
        }
      }
      return { ...c, archivedExplicit: false, pastTerm, archived: pastTerm };
    });
  }

  async function getCourses({ force = false } = {}) {
    const cached = getCache();
    if (!force && cached && Array.isArray(cached.courses) && cached.courses.length) {
      return classifyCourses(cached.courses);
    }
    const res = await authedRequest({
      url: 'https://mooc1-api.chaoxing.com/mycourse/backclazzdata?view=json&rss=1',
      method: 'GET'
    });
    let json;
    try { json = JSON.parse(res.body || '{}'); } catch { throw new Error('课程列表解析失败'); }
    if (!json || (json.result != null && Number(json.result) !== 1 && !Array.isArray(json.channelList)) || !Array.isArray(json.channelList)) {
      const msg = String(json?.msg || '');
      if (/登录|失效|过期|未登录|无效/.test(msg)) {
        markSessionExpired('登录态已失效，请重新登录');
        throw Object.assign(new Error('登录态已失效，请重新登录'), { code: 'EXPIRED' });
      }
      throw new Error(msg || '课程列表获取失败，请稍后重试');
    }
    const channels = json.channelList;
    const rawList = [];
    const seen = new Set();
    const nowMs = Date.now();
    for (const ch of channels) {
      const content = ch && ch.content;
      const cArr = content && content.course && Array.isArray(content.course.data) ? content.course.data : [];
      const c0 = cArr[0];
      if (!c0 || !c0.id || !content.id) continue;
      const courseId = String(c0.id);
      const clazzId = String(content.id);
      const key = `${courseId}:${clazzId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const beginTs = parseDateTimeMs(content.beginDate);
      const endTs = parseDateTimeMs(content.endDate);
      const createTs = parseDateTimeMs(c0.createtime);
      const sectionId = Number(c0.sectionId || 0) || 0;
      const archivedExplicit = Boolean(
        Number(content.state) === 1 ||
        Number(content.isFiled) === 1 ||
        Number(content.isretire) === 1 ||
        Number(c0.coursestate) === 1 ||
        (endTs > 0 && endTs < nowMs)
      );
      rawList.push({
        key,
        courseId,
        clazzId,
        cpi: String(ch.cpi || content.cpi || ''),
        name: String(c0.name || '未命名课程').trim(),
        teacher: String(c0.teacherfactor || '').trim(),
        className: String(content.name || '').trim(),
        schools: String(c0.schools || '').trim(),
        imageUrl: String(c0.imageurl || '').replace(/^http:\/\//i, 'https://'),
        sectionId,
        beginTs,
        endTs,
        createTs,
        archivedExplicit,
        archived: archivedExplicit,
        roletype: Number(content.roletype || 0)
      });
    }
    const list = classifyCourses(rawList, nowMs);
    patchCache({ courses: list, updatedAt: Date.now() });
    return list;
  }

  async function getCourseTokens(course, force = false) {
    const key = `${course.courseId}:${course.clazzId}`;
    const hit = tokenMem.get(key);
    if (!force && hit && Date.now() - hit.ts < 20 * 60 * 1000) return hit;
    const url = `https://mooc1.chaoxing.com/visit/stucoursemiddle`
      + `?courseid=${encodeURIComponent(course.courseId)}`
      + `&clazzid=${encodeURIComponent(course.clazzId)}`
      + `&vc=1&cpi=${encodeURIComponent(course.cpi || '')}&ismooc2=1&v=2`;
    const res = await authedRequest({
      url,
      method: 'GET',
      headers: { Referer: 'https://mooc2-ans.chaoxing.com/' }
    });
    const doc = parseDom(res.body || '');
    const val = id => doc.querySelector(`#${id}, input[name="${id}"]`)?.getAttribute('value') || '';
    const tok = {
      enc: val('enc'),
      enc2: val('enc2'),
      oldenc: val('oldenc'),
      openc: val('openc'),
      workEnc: val('workEnc'),
      examEnc: val('examEnc'),
      userId: val('userId') || activeUid(),
      t: val('t') || String(Date.now()),
      referer: res.url || 'https://mooc2-ans.chaoxing.com/',
      ts: Date.now()
    };
    if (!tok.enc && !tok.workEnc) throw new Error('未能提取课程访问令牌');
    tokenMem.set(key, tok);
    return tok;
  }

  /* =========================================================
   * 6. 课程资料区（含子文件夹与流式下载）
   * ========================================================= */
  function parseMaterialsHtml(htmlStr, course, requestedPage) {
    const doc = parseDom(htmlStr);
    const items = [];
    const pageEnc = doc.querySelector('#enc')?.getAttribute('value') || '';
    const totalPage = Number(doc.querySelector('#totalPage, #totalPages')?.getAttribute('value') || 1) || 1;
    const currentPage = Number(doc.querySelector('#currentPageNo')?.getAttribute('value')) || requestedPage;
    doc.querySelectorAll('ul.dataBody_td').forEach(ul => {
      const dataId = ul.getAttribute('id') || '';
      const rawType = (ul.getAttribute('type') || '').trim().toLowerCase();
      if (!dataId || rawType === 'tch-courseware') return;
      const isFolder = rawType === 'afolder' || rawType === 'folder';
      const name = (ul.getAttribute('dataName')
        || ul.querySelector('.rename_title')?.getAttribute('title')
        || ul.querySelector('.rename_title')?.textContent || '').trim();
      if (!name) return;
      const isDown = ul.getAttribute('isdown') !== '0';
      const objectId = (ul.getAttribute('objectId') || ul.getAttribute('objectid') || '').trim();
      const sizeText = (ul.querySelector('.dataBody_size_stu')?.textContent || '').trim();
      const creator = (ul.querySelector('.dataBody_creater_stu')?.textContent || '').trim();
      const timeText = (ul.querySelector('.dataBody_time_stu')?.textContent || '').replace(/\s+/g, ' ').trim();
      const downLink = ul.querySelector('.operate_down a')?.getAttribute('href') || '';
      const dtOnclick = ul.querySelector('dt')?.getAttribute('onclick') || ul.querySelector('.dataBody_file')?.getAttribute('onclick') || '';
      const encMatch = dtOnclick.match(/'([0-9a-f]{24,64})'/i);
      const ext = isFolder ? '' : (rawType || (name.includes('.') ? name.split('.').pop().toLowerCase() : ''));
      const downloadUrl = downLink
        ? (downLink.startsWith('http') ? downLink.replace(/^http:\/\//i, 'https://') : 'https://mooc1.chaoxing.com' + downLink)
        : (!isFolder
          ? `https://mooc1.chaoxing.com/coursedata/downloadData?dataId=${encodeURIComponent(dataId)}&classId=${encodeURIComponent(course.clazzId)}&cpi=${encodeURIComponent(course.cpi || '')}&courseId=${encodeURIComponent(course.courseId)}&ut=s`
          : '');
      items.push({
        id: dataId,
        courseId: course.courseId,
        clazzId: course.clazzId,
        kind: isFolder ? 'folder' : 'file',
        name,
        ext,
        sizeText: sizeText === '-' ? '' : sizeText,
        creator,
        timeText,
        allowDownload: isDown,
        objectId,
        folderEnc: (encMatch && encMatch[1]) || pageEnc,
        downloadUrl
      });
    });
    return { items, pageEnc, totalPage, currentPage };
  }

  async function getMaterials(course, { dataId = '', folderEnc = '', page = 1 } = {}) {
    const tok = await getCourseTokens(course);
    let url;
    if (dataId) {
      url = `https://mooc2-ans.chaoxing.com/mooc2-ans/coursedata/stu-datalist`
        + `?courseid=${encodeURIComponent(course.courseId)}`
        + `&clazzid=${encodeURIComponent(course.clazzId)}`
        + `&cpi=${encodeURIComponent(course.cpi || '')}&ut=s&type=2&source=1`
        + `&dataId=${encodeURIComponent(dataId)}`
        + `&enc=${encodeURIComponent(folderEnc || tok.oldenc || tok.enc)}`
        + `&t=${encodeURIComponent(tok.t)}`
        + (page > 1 ? `&pages=${page}` : '');
    } else {
      url = `https://mooc2-ans.chaoxing.com/mooc2-ans/coursedata/stu-datalist`
        + `?courseid=${encodeURIComponent(course.courseId)}`
        + `&clazzid=${encodeURIComponent(course.clazzId)}`
        + `&cpi=${encodeURIComponent(course.cpi || '')}&ut=s&t=${encodeURIComponent(tok.t)}`
        + `&userId=${encodeURIComponent(tok.userId)}`
        + `&enc2=${encodeURIComponent(tok.enc2)}&stuenc=${encodeURIComponent(tok.enc)}`
        + (page > 1 ? `&pages=${page}` : '');
    }
    const res = await authedRequest({ url, method: 'GET', headers: { Referer: tok.referer } });
    if (res.status >= 400) throw new Error(`资料加载失败（${res.status}）`);
    const parsed = parseMaterialsHtml(res.body || '', course, page);
    recordMaterialsIndex(course, parsed.items, 'materials');
    // 根目录记录基线，用于识别后续上新课件
    if (!dataId && page === 1) {
      const cache = getCache() || {};
      const base = { ...(cache.materialBaseline || {}) };
      const prevIds = new Set(base[course.key] || []);
      if (prevIds.size > 0) {
        parsed.items.forEach(it => { it.isNew = !prevIds.has(it.id); });
      }
      base[course.key] = parsed.items.map(it => it.id);
      patchCache({ materialBaseline: base });
    }
    return { ...parsed, referer: res.url || url };
  }

  /* =========================================================
   * 7. 章节目录与章节嵌入课件（knowledge/cards + ananas/status）
   * ========================================================= */
  function parseChaptersHtml(htmlStr) {
    const doc = parseDom(htmlStr);
    const units = [];
    doc.querySelectorAll('.chapter_unit').forEach((uEl, uIdx) => {
      const uTitle = (uEl.querySelector(':scope > .chapter_item .catalog_name a')?.textContent || '').replace(/\s+/g, ' ').trim();
      const uNum = (uEl.querySelector(':scope > .chapter_item .catalog_num')?.textContent || '').trim();
      const nodes = [];
      uEl.querySelectorAll('.catalog_level .chapter_item[id^="cur"]').forEach(nEl => {
        const kid = (nEl.getAttribute('id') || '').replace(/^cur/, '');
        if (!kid) return;
        const sbar = (nEl.querySelector('.catalog_sbar')?.textContent || '').trim();
        const rawTitle = (nEl.getAttribute('title') || nEl.querySelector('.catalog_name a')?.textContent || '').replace(/\s+/g, ' ').trim();
        const title = sbar && !rawTitle.startsWith(sbar) ? `${sbar} ${rawTitle}` : rawTitle;
        const jobCnt = Number(nEl.querySelector('.knowledgeJobCount')?.getAttribute('value') || 0) || 0;
        nodes.push({ knowledgeId: kid, title, pendingJobs: jobCnt });
      });
      if (uTitle || nodes.length) {
        units.push({ id: `u_${uIdx}`, num: uNum, title: uTitle || `第 ${uIdx + 1} 章`, nodes });
      }
    });
    return units;
  }

  async function getChapters(course) {
    const tok = await getCourseTokens(course);
    const url = `https://mooc2-ans.chaoxing.com/mooc2-ans/mycourse/studentcourse`
      + `?courseid=${encodeURIComponent(course.courseId)}`
      + `&clazzid=${encodeURIComponent(course.clazzId)}`
      + `&cpi=${encodeURIComponent(course.cpi || '')}&ut=s&t=${encodeURIComponent(tok.t)}`
      + `&enc=${encodeURIComponent(tok.enc)}&openc=${encodeURIComponent(tok.openc)}`;
    const res = await authedRequest({ url, method: 'GET', headers: { Referer: tok.referer } });
    return parseChaptersHtml(res.body || '');
  }

  function extractMArg(htmlStr) {
    const s = String(htmlStr || '');
    const m = s.match(/mArg\s*=\s*(\{)/);
    if (!m) return null;
    const start = m.index + m[0].length - 1;
    let depth = 0, inStr = false, esc = false, q = '';
    for (let i = start; i < s.length; i++) {
      const ch = s[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === q) inStr = false;
      } else {
        if (ch === '"' || ch === "'") { inStr = true; q = ch; }
        else if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            try { return JSON.parse(s.slice(start, i + 1)); } catch { return null; }
          }
        }
      }
    }
    return null;
  }

  async function getChapterDocs(course, knowledgeId) {
    const docs = [];
    for (let num = 0; num < 3; num++) {
      const url = `https://mooc1.chaoxing.com/knowledge/cards`
        + `?clazzid=${encodeURIComponent(course.clazzId)}`
        + `&courseid=${encodeURIComponent(course.courseId)}`
        + `&knowledgeid=${encodeURIComponent(knowledgeId)}`
        + `&num=${num}&ut=s&cpi=${encodeURIComponent(course.cpi || '')}`;
      const res = await authedRequest({
        url,
        method: 'GET',
        headers: { Referer: 'https://mooc1.chaoxing.com/' }
      });
      if (res.status >= 400) throw new Error(`课件加载失败（${res.status}）`);
      const marg = extractMArg(res.body || '');
      const atts = marg && Array.isArray(marg.attachments) ? marg.attachments : [];
      if (!atts.length && num > 0) break;
      atts.forEach(att => {
        const prop = att.property || {};
        const isDoc = att.type === 'document' || prop.module === 'insertdoc';
        const objectId = String(prop.objectid || att.objectId || '').trim();
        if (!isDoc || !objectId) return;
        const name = String(prop.name || prop.title || prop.bookname || `课件_${objectId.slice(0, 8)}.pdf`).trim();
        const ext = String(prop.type || '').replace(/^\./, '').toLowerCase()
          || (name.includes('.') ? name.split('.').pop().toLowerCase() : 'pdf');
        docs.push({
          id: `${knowledgeId}:${objectId}`,
          objectId,
          knowledgeId,
          name,
          ext,
          sizeText: String(prop.hsize || formatBytes(prop.size || 0)),
          allowDownload: ![0, '0', false, 'false'].includes(prop.download)
        });
      });
      if (!marg || !marg.defaults || !marg.defaults.cardid) break;
      // 如果页面中没有多卡片标记就只读 num=0
      if (!/num=1/.test(res.body || '') && num === 0) break;
    }
    recordMaterialsIndex(course, docs, 'chapters');
    return docs;
  }

  async function getAnanasStatus(objectId) {
    const res = await authedRequest({
      url: `https://mooc1.chaoxing.com/ananas/status/${encodeURIComponent(objectId)}?flag=normal`,
      method: 'GET',
      headers: { Referer: 'https://mooc1.chaoxing.com/ananas/modules/pdf/index.html' }
    });
    let obj = {};
    try { obj = JSON.parse(res.body || '{}'); } catch {}
    return {
      status: obj.status || '',
      filename: obj.filename || '',
      download: String(obj.download || '').replace(/^http:\/\//i, 'https://'),
      pdf: String(obj.pdf || '').replace(/^http:\/\//i, 'https://'),
      thumb: String(obj.thumb || '').replace(/^http:\/\//i, 'https://'),
      pagenum: Number(obj.pagenum || 0) || 0,
      size: Number(obj.length || obj.size || 0) || 0
    };
  }

  /* =========================================================
   * 8. 大文件流式下载 + 仅预览文档合 PDF
   * ========================================================= */
  const MIME_BY_EXT = {
    pdf: 'application/pdf',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    zip: 'application/zip',
    rar: 'application/vnd.rar',
    '7z': 'application/x-7z-compressed',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    txt: 'text/plain'
  };

  function guessMime(name) {
    const ext = String(name || '').split('.').pop().toLowerCase();
    return MIME_BY_EXT[ext] || 'application/octet-stream';
  }
  function sanitizeFileName(name) {
    const clean = String(name || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim().replace(/[. ]+$/, '');
    if (!clean) return 'download.bin';
    if (clean.length <= 100 && utf8Bytes(clean).length <= 220) return clean;
    const ext = clean.match(/\.[a-z0-9]{1,12}$/i)?.[0] || '';
    const stem = clean.slice(0, clean.length - ext.length);
    // 按 UTF-8 字节保留空间给扩展名和重名序号，避免长中文文件名在文件系统中被截断。
    let size = 0, out = '';
    for (const ch of stem) {
      size += utf8Bytes(ch).length;
      if (size > 220 || out.length + ch.length + ext.length > 100) break;
      out += ch;
    }
    return out + ext;
  }
  function formatBytes(n) {
    const v = Number(n || 0);
    if (!v || !Number.isFinite(v)) return '';
    if (v >= 1024 * 1024) return (v / (1024 * 1024)).toFixed(1) + ' MB';
    if (v >= 1024) return Math.round(v / 1024) + ' KB';
    return v + ' B';
  }

  const dlWaiters = new Map();
  let dlWired = false;
  function wireDesktopDownloads() {
    if (dlWired || !window.HXDesktop || !window.chrome?.webview) return;
    dlWired = true;
    window.chrome.webview.addEventListener('message', e => {
      const d = e.data;
      if (!d || d.type !== 'cxDownload' || !d.id) return;
      window.__cxDlCB(d.id, d);
    });
  }

  window.__cxDlCB = (id, ev) => {
    const w = dlWaiters.get(id);
    if (!w) return;
    const d = typeof ev === 'string' ? JSON.parse(ev) : ev;
    if (d.state === 'progress') {
      w.onProgress?.(d);
    } else {
      dlWaiters.delete(id);
      if (d.state === 'done') w.resolve(d);
      else if (d.state === 'cancelled') w.reject(Object.assign(new Error('已取消保存'), { cancelled: true }));
      else w.reject(new Error(d.message || '下载失败'));
    }
  };

  function nativeDownload(payload, onProgress) {
    const id = 'cxdl_' + (++cbSeq);
    return new Promise((resolve, reject) => {
      dlWaiters.set(id, { resolve, reject, onProgress });
      try {
        if (window.HXNative?.cxDownloadFile) {
          HXNative.cxDownloadFile(JSON.stringify(payload), `window.__cxDlCB('${id}',`);
        } else {
          wireDesktopDownloads();
          window.chrome.webview.postMessage(JSON.stringify({ cmd: 'cxDownload', id, ...payload }));
        }
      } catch (e) {
        dlWaiters.delete(id);
        reject(e);
      }
    });
  }

  // 目录只在本批次内有效。原生端持有实际路径，页面只传回临时标识。
  async function beginDownloadBatch() {
    if (window.HXNative?.cxDownloadFile || (window.HXDesktop && window.chrome?.webview)) {
      const { batchId } = await nativeDownload({ op: 'begin' });
      if (!batchId) throw new Error('无法打开保存目录');
      return { batchId, close: () => nativeDownload({ op: 'end', batchId }) };
    }
    if (window.showDirectoryPicker) {
      const directory = await window.showDirectoryPicker({ mode: 'readwrite' });
      return { directory };
    }
    return { browser: true };
  }

  async function saveToDirectory(directory, ticket, name, onProgress) {
    const response = await fetch(`/cx_download?ticket=${encodeURIComponent(ticket)}`);
    if (!response.ok || !response.body) throw new Error(`下载失败（${response.status}）`);
    const total = Number(response.headers.get('Content-Length'));
    const ext = name.match(/\.[^.]+$/)?.[0] || '';
    let candidate = name;
    for (let i = 1; ; i++) {
      try { await directory.getFileHandle(candidate); }
      catch (e) { if (e.name === 'NotFoundError') break; throw e; }
      candidate = `${name.slice(0, name.length - ext.length)} (${i})${ext}`;
    }
    const handle = await directory.getFileHandle(candidate, { create: true });
    let loaded = 0;
    try {
      const meter = new TransformStream({
        transform(chunk, controller) {
          loaded += chunk.byteLength;
          onProgress?.({ percent: total ? Math.floor(loaded * 100 / total) : -1 });
          controller.enqueue(chunk);
        },
        flush() {
          if (!loaded || (total && loaded !== total)) throw new Error('文件下载不完整');
        }
      });
      const output = await handle.createWritable();
      await response.body.pipeThrough(meter).pipeTo(output);
    } catch (e) {
      await directory.removeEntry(candidate).catch(() => {});
      throw e;
    }
    return { state: 'done', name: candidate };
  }

  async function downloadFile({ url, fileName, mime, referer = 'https://mooc2-ans.chaoxing.com/', fileKey = '', onProgress, batch }) {
    const sess = getSession();
    if (!sess || !sess.cookie || sess.isExpired) throw new Error('请先登录学习通');
    const safeName = sanitizeFileName(fileName);
    const finalMime = mime || guessMime(safeName);

    // 1) Android 原生流式落盘（SAF + 64KB 缓冲）
    if (window.HXNative && HXNative.cxDownloadFile) {
      const res = await nativeDownload({
        url, cookie: sess.cookie, referer, fileName: safeName, mime: finalMime, batchId: batch?.batchId
      }, onProgress);
      if (fileKey) markDownloaded(fileKey, res.name || safeName);
      return res;
    }

    // 2) Windows / 浏览器：先换取 60 秒单次流式票据
    const tkRes = await fetch('/cx_download_ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, cookie: sess.cookie, referer, fileName: safeName })
    });
    if (!tkRes.ok) throw new Error(`下载准备失败（${tkRes.status}）`);
    const { ticket } = await tkRes.json();
    if (!ticket) throw new Error('未能获取下载票据');

    // 2a) Windows WebView2：宿主原生 SaveFileDialog + 64KB 流式写盘
    if (batch?.directory || (window.HXDesktop && window.chrome?.webview)) {
      const res = batch?.directory
        ? await saveToDirectory(batch.directory, ticket, safeName, onProgress)
        : await nativeDownload({ ticket, fileName: safeName, batchId: batch?.batchId }, onProgress);
      if (fileKey) markDownloaded(fileKey, res.name || safeName);
      return res;
    }

    // 2b) 普通浏览器：触发浏览器原生流式下载
    const a = document.createElement('a');
    a.href = `/cx_download?ticket=${encodeURIComponent(ticket)}`;
    a.download = safeName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (batch?.browser) return { state: 'requested', name: safeName };
    onProgress?.({ percent: 100, state: 'done' });
    if (fileKey) markDownloaded(fileKey, safeName);
    return { state: 'done', name: safeName };
  }

  /* 仅预览文档：优先走 status 返回的直链/PDF；若仅开放预览图，则端侧合成 PDF */
  async function bytesToJpeg(bytes, mime = 'image/png') {
    const blob = new Blob([bytes], { type: mime || 'image/png' });
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error('预览页解码失败'));
        im.src = url;
      });
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
      return { width: w, height: h, bytes: b64ToBytes(dataUrl.split(',')[1]) };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function buildPdfFromJpegs(images) {
    const chunks = [];
    let offset = 0;
    const pushStr = s => { const b = utf8Bytes(s); chunks.push(b); offset += b.length; };
    const pushBytes = b => { chunks.push(b); offset += b.length; };
    const n = images.length;
    const count = 2 + n * 3;
    const xref = new Array(count + 1).fill(0);
    pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    xref[1] = offset;
    pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    const kids = [];
    for (let i = 0; i < n; i++) kids.push(`${3 + i * 3} 0 R`);
    xref[2] = offset;
    pushStr(`2 0 obj\n<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${n} >>\nendobj\n`);
    images.forEach((im, i) => {
      const pg = 3 + i * 3, ct = pg + 1, xo = pg + 2;
      const wPt = +(im.width * 0.75).toFixed(2), hPt = +(im.height * 0.75).toFixed(2);
      const stream = `q\n${wPt} 0 0 ${hPt} 0 0 cm\n/Im0 Do\nQ\n`;
      xref[pg] = offset;
      pushStr(`${pg} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] /Resources << /XObject << /Im0 ${xo} 0 R >> >> /Contents ${ct} 0 R >>\nendobj\n`);
      xref[ct] = offset;
      pushStr(`${ct} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}endstream\nendobj\n`);
      xref[xo] = offset;
      pushStr(`${xo} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`);
      pushBytes(im.bytes);
      pushStr('\nendstream\nendobj\n');
    });
    const startXref = offset;
    pushStr(`xref\n0 ${count + 1}\n0000000000 65535 f \n`);
    for (let i = 1; i <= count; i++) pushStr(String(xref[i]).padStart(10, '0') + ' 00000 n \n');
    pushStr(`trailer\n<< /Size ${count + 1} /Root 1 0 R >>\nstartxref\n${startXref}\n%%EOF\n`);
    const out = new Uint8Array(offset);
    let pos = 0;
    chunks.forEach(c => { out.set(c, pos); pos += c.length; });
    return out;
  }

  async function downloadCoursewareItem(item, { referer, onProgress, cancelToken = { cancelled: false }, batch } = {}) {
    if (batch && item.allowDownload === false) throw new Error('仅支持单份预览');
    const fileKey = item.fileKey || `${item.courseId || ''}:${item.objectId || item.id}`;
    // 允许下载且有直接下载地址 -> 直接流式保存原文件
    if (item.allowDownload !== false && item.downloadUrl) {
      return await downloadFile({
        url: item.downloadUrl,
        fileName: item.name,
        referer: referer || 'https://mooc2-ans.chaoxing.com/',
        fileKey,
        batch,
        onProgress
      });
    }
    // 章节课件或仅预览文件 -> 通过 objectId 查询 ananas/status
    if (!item.objectId) throw new Error('该条目缺少文件标识，无法导出');
    onProgress?.({ percent: 5, message: '查询课件资源' });
    const st = await getAnanasStatus(item.objectId);
    const directUrl = (item.allowDownload !== false && st.download) ? st.download : (st.pdf || st.download);
    if (directUrl) {
      const baseName = item.name || st.filename || `课件_${item.objectId.slice(0, 8)}`;
      const finalName = (directUrl === st.pdf && !/\.pdf$/i.test(baseName))
        ? baseName.replace(/\.[^.]+$/, '') + '.pdf' : baseName;
      return await downloadFile({
        url: directUrl,
        fileName: finalName,
        referer: 'https://pan-yz.chaoxing.com/',
        fileKey,
        batch,
        onProgress
      });
    }
    // 兜底：仅有逐页预览图 -> 拉取预览图合并为 PDF
    if (batch) throw new Error('未提供下载链接');
    if (!st.thumb || !st.pagenum) throw new Error('暂不支持导出此受限课件');
    const total = Math.min(300, st.pagenum);
    const pages = new Array(total).fill(null);
    let done = 0, cursor = 0;
    const worker = async () => {
      while (!cancelToken.cancelled) {
        const idx = cursor++;
        if (idx >= total) return;
        const pageUrl = `${st.thumb}${idx + 1}.png`;
        try {
          const r = await rawRequest({
            url: pageUrl,
            binary: true,
            headers: { Referer: 'https://mooc1.chaoxing.com/' },
            timeout: 25000
          });
          if (r.status >= 200 && r.status < 300 && r.b64) {
            pages[idx] = await bytesToJpeg(b64ToBytes(r.b64), r.headers?.['content-type']);
          }
        } catch {}
        done++;
        onProgress?.({ percent: Math.round(done / total * 92), message: `抓取预览页 ${done}/${total}` });
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, total) }, worker));
    if (cancelToken.cancelled) throw Object.assign(new Error('已取消'), { cancelled: true });
    const valid = pages.filter(Boolean);
    if (!valid.length) throw new Error('预览页获取失败，请稍后重试');
    onProgress?.({ percent: 96, message: `合成 PDF (${valid.length} 页)` });
    const pdfBytes = buildPdfFromJpegs(valid);
    const safeName = sanitizeFileName((item.name || '超星课件').replace(/\.[^.]+$/, '') + '.pdf');
    if (window.HXNative && HXNative.exportFile) {
      HXNative.exportFile(bytesToB64(pdfBytes), safeName, 'application/pdf');
    } else {
      const blob = new Blob([pdfBytes], { type: 'application/pdf' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = safeName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
    markDownloaded(fileKey, safeName);
    onProgress?.({ percent: 100, message: '完成' });
    return { state: 'done', name: safeName, pageCount: valid.length };
  }

  /* =========================================================
   * 9. 作业、考试与截止时间解析
   * ========================================================= */
  const pad2 = n => String(n).padStart(2, '0');
  function toLocalIso(ts) {
    if (!ts || !Number.isFinite(ts)) return '';
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function parseDeadlineText(text, nowMs = Date.now()) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    if (!s) return { dueTs: 0, dueIso: '', label: '' };
    // 1) 相对剩余：剩余X天Y小时Z分钟
    const rel = s.match(/剩余\s*(?:(\d+)\s*天)?\s*(?:(\d+)\s*小时)?\s*(?:(\d+)\s*分(?:钟)?)?/);
    if (rel && (rel[1] || rel[2] || rel[3])) {
      const ms = ((Number(rel[1] || 0) * 24 + Number(rel[2] || 0)) * 60 + Number(rel[3] || 0)) * 60 * 1000;
      const dueTs = Math.round((nowMs + ms) / 60000) * 60000;
      return { dueTs, dueIso: toLocalIso(dueTs), label: s };
    }
    // 2) 绝对时间：2026-12-31 23:59 / 2026.12.28 23:59:59 / 2026年12月28日23:59
    const full = s.match(/(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})日?\s*(\d{1,2}):(\d{2})/);
    if (full) {
      const d = new Date(+full[1], +full[2] - 1, +full[3], +full[4], +full[5]);
      return { dueTs: d.getTime(), dueIso: toLocalIso(d.getTime()), label: s };
    }
    // 3) 无年份月日：12-31 23:59 或 12月3日23:59（仅在跨年邻近月做 ±1 年校正，不把上学期 3 月误算到明年）
    const md = s.match(/(?:至|截止[^0-9]*)?(\d{1,2})(?:[-/.]|月)(\d{1,2})日?\s*(\d{1,2}):(\d{2})/);
    if (md) {
      const now = new Date(nowMs);
      let yr = now.getFullYear();
      const mon = +md[1];
      if (now.getMonth() >= 10 && mon <= 2) yr += 1;
      else if (now.getMonth() <= 1 && mon >= 11) yr -= 1;
      const d = new Date(yr, mon - 1, +md[2], +md[3], +md[4]);
      return { dueTs: d.getTime(), dueIso: toLocalIso(d.getTime()), label: s };
    }
    return { dueTs: 0, dueIso: '', label: s };
  }

  function normalizeWorkState(statusText) {
    const s = String(statusText || '').trim();
    if (/未交|待做|未提交|退回|重做|未完成/.test(s)) return 'todo';
    if (/待批阅|批阅中/.test(s)) return 'pending';
    if (/已完成|已交|已提交/.test(s)) return 'done';
    if (/已过期|已截止|已结束|错过/.test(s)) return 'expired';
    return 'other';
  }

  function parseWorksHtml(htmlStr, course, nowMs = Date.now()) {
    const doc = parseDom(htmlStr);
    const items = [];
    doc.querySelectorAll('.bottomList ul li').forEach((li, idx) => {
      const title = (li.querySelector('.overHidden2, .right-content p:first-child')?.textContent || '').replace(/\s+/g, ' ').trim();
      if (!title) return;
      const statusText = (li.querySelector('.status')?.textContent || '').trim();
      const timeEl = li.querySelector('.time');
      const timeText = (timeEl?.textContent || '').replace(/\s+/g, ' ').trim();
      const ariaLabel = (li.getAttribute('aria-label') || '').trim();
      const dataUrl = (li.getAttribute('data') || '').trim();
      const workIdMatch = dataUrl.match(/workId=(\d+)/i);
      const workId = (workIdMatch && workIdMatch[1]) || `w_${idx}_${title.slice(0, 12)}`;
      const hasNotOver = !!(timeEl && timeEl.classList.contains('notOver'));
      const isGrayIcon = !!li.querySelector('.icon-zy-g');
      const isTimeOver = !!(timeEl && ((timeEl.classList.contains('over') && !hasNotOver) || /已过期|已截止|已结束|超时/.test(timeText)));

      let parsedDue = parseDeadlineText(timeText, nowMs);
      if (!parsedDue.dueTs) {
        const hint = (ariaLabel + ' ' + title).match(/截止[^\n;；]{0,28}/);
        if (hint) parsedDue = parseDeadlineText(hint[0], nowMs);
      }

      let state = normalizeWorkState(statusText);
      if (state === 'todo') {
        if (isTimeOver) state = 'expired';
        else if (parsedDue.dueTs > 0 && parsedDue.dueTs <= nowMs && !hasNotOver) state = 'expired';
        else if (isGrayIcon && !hasNotOver) state = 'expired';
      }

      items.push({
        id: `${course.courseId}:${workId}`,
        workId,
        courseKey: course.key || `${course.courseId}:${course.clazzId}`,
        courseId: course.courseId,
        clazzId: course.clazzId,
        courseName: course.name,
        teacher: course.teacher,
        title,
        statusText: statusText || '未知',
        state,
        timeText,
        hasNotOver,
        dueTs: parsedDue.dueTs,
        dueIso: parsedDue.dueIso,
        detailUrl: dataUrl ? dataUrl.replace(/^http:\/\//i, 'https://') : ''
      });
    });
    return items;
  }

  async function getCourseWorks(course) {
    const tok = await getCourseTokens(course);
    const url = `https://mooc1.chaoxing.com/mooc2/work/list`
      + `?courseId=${encodeURIComponent(course.courseId)}`
      + `&classId=${encodeURIComponent(course.clazzId)}`
      + `&cpi=${encodeURIComponent(course.cpi || '')}&ut=s&t=${encodeURIComponent(tok.t)}`
      + `&stuenc=${encodeURIComponent(tok.enc)}&enc=${encodeURIComponent(tok.workEnc)}`;
    const res = await authedRequest({ url, method: 'GET', headers: { Referer: tok.referer } });
    const htmlStr = res.body || '';
    const items = parseWorksHtml(htmlStr, course);
    if (!items.length && !/bottomList|has-content|no-content|task-list|暂无|没有|作业/.test(htmlStr)) {
      throw new Error('作业列表解析异常');
    }
    const cache = getCache() || {};
    const prevList = (cache.worksByCourse && cache.worksByCourse[course.key]) || [];
    const prevById = new Map(prevList.map(x => [String(x.id), x]));
    const nowMs = Date.now();

    // 复用历史详情探测结果（满分/不计分/真实截止时间），避免重复请求
    items.forEach(w => {
      const old = prevById.get(String(w.id));
      if (!old || !old.inspected) return;
      w.inspected = true;
      if (old.fullScore != null) w.fullScore = old.fullScore;
      if (old.zeroScore) w.zeroScore = true;
      if (!w.dueTs && old.dueTs) { w.dueTs = old.dueTs; w.dueIso = old.dueIso || ''; }
      if (w.state === 'todo') {
        if (w.zeroScore) w.state = 'info';
        else if (w.dueTs > 0 && w.dueTs <= nowMs && !w.hasNotOver) w.state = 'expired';
        else if (old.detailEnded && !w.hasNotOver) w.state = 'expired';
      }
    });

    // 对无倒计时、无截止时间且标记为「未交」的模糊作业，补查一次详情核验是否已过期或 0 分不计分（如纸质作业进度标记）
    if (!course.archived) {
      const ambiguous = items.filter(w => w.state === 'todo' && !w.hasNotOver && !w.dueTs && w.detailUrl && !w.inspected).slice(0, 6);
      for (const w of ambiguous) {
        try {
          const detail = await getWorkDetail(w, { persist: false });
          w.inspected = true;
          w.fullScore = detail.fullScore || '';
          w.zeroScore = !!detail.zeroScore;
          if (detail.dueTs > 0) {
            w.dueTs = detail.dueTs;
            w.dueIso = detail.dueIso || '';
            if (detail.dueTs <= Date.now()) { w.state = 'expired'; w.detailEnded = true; }
          } else if (detail.startTs > 0 && Date.now() - detail.startTs > 120 * 86400 * 1000) {
            w.state = 'expired';
            w.detailEnded = true;
          }
          if (w.zeroScore && w.state === 'todo') w.state = 'info';
        } catch {}
      }
    }

    const latestCache = getCache() || {};
    const worksByCourse = { ...(latestCache.worksByCourse || {}), [course.key]: items };
    patchCache({ worksByCourse, updatedAt: Date.now() });
    return items;
  }

  function parseWorkDetailHtml(htmlStr, work) {
    const doc = parseDom(htmlStr);
    const title = (doc.querySelector('.mark_title')?.textContent || work.title || '').trim();
    const infoEl = doc.querySelector('.infoHead');
    const infoText = infoEl ? infoEl.textContent.replace(/\s+/g, ' ').trim() : '';
    const ems = infoEl ? [...infoEl.querySelectorAll('em')].map(e => e.textContent.trim()).filter(Boolean) : [];
    const startTime = ems[0] || '';
    const endTime = ems[1] || '';
    const parsedStart = startTime ? parseDeadlineText(startTime) : { dueTs: 0 };
    const parsedEnd = endTime ? parseDeadlineText(endTime) : { dueTs: work.dueTs || 0, dueIso: work.dueIso || '' };
    const qCount = (infoText.match(/题量[：:]\s*(\d+)/) || [])[1] || '';
    const fullScore = (infoText.match(/满分[：:]\s*([0-9.]+)/) || [])[1] || '';
    const zeroScore = (fullScore !== '' && Number(fullScore) === 0) || /不计分/.test(infoText);
    const myScore = (doc.querySelector('.resultNum')?.textContent || '').replace(/\s+/g, '').trim();

    const questions = [];
    const attachments = [];
    const seenObj = new Set();
    doc.querySelectorAll('.questionLi').forEach((qEl, i) => {
      const stem = (qEl.querySelector('.mark_name')?.textContent || '').replace(/\s+/g, ' ').trim();
      const myAns = (qEl.querySelector('.stuAnswerContent')?.textContent || '').replace(/\s+/g, ' ').trim();
      const rightAns = (qEl.querySelector('.rightAnswerContent')?.textContent || '').replace(/\s+/g, ' ').trim();
      if (stem) questions.push({ index: i + 1, stem: stem.slice(0, 260), myAns, rightAns });
      qEl.querySelectorAll('[objectid], [data-objectid], a[href*="download"]').forEach(aEl => {
        const oid = aEl.getAttribute('objectid') || aEl.getAttribute('data-objectid') || '';
        const href = aEl.getAttribute('href') || '';
        const name = (aEl.getAttribute('title') || aEl.textContent || '').trim() || `作业附件_${attachments.length + 1}`;
        const key = oid || href;
        if (!key || seenObj.has(key)) return;
        seenObj.add(key);
        attachments.push({
          id: key,
          objectId: oid,
          name,
          allowDownload: true,
          downloadUrl: href && /^https?:\/\//i.test(href) ? href.replace(/^http:\/\//i, 'https://') : ''
        });
      });
    });

    return {
      title,
      startTime,
      startTs: parsedStart.dueTs || 0,
      endTime,
      dueTs: parsedEnd.dueTs || work.dueTs || 0,
      dueIso: parsedEnd.dueIso || work.dueIso || '',
      questionCount: qCount ? Number(qCount) : questions.length,
      fullScore,
      zeroScore,
      myScore,
      questions: questions.slice(0, 30),
      attachments,
      openUrl: work.detailUrl
    };
  }

  async function getWorkDetail(work, { persist = true } = {}) {
    if (!work || !work.detailUrl) throw new Error('该作业暂不支持查看详情');
    const res = await authedRequest({
      url: work.detailUrl,
      method: 'GET',
      headers: { Referer: 'https://mooc1.chaoxing.com/' }
    });
    const detail = parseWorkDetailHtml(res.body || '', work);
    if (persist && work.courseKey && work.id) {
      const cache = getCache();
      const arr = cache?.worksByCourse?.[work.courseKey];
      if (Array.isArray(arr)) {
        let dirty = false;
        const next = arr.map(w => {
          if (String(w.id) !== String(work.id)) return w;
          dirty = true;
          const updated = {
            ...w,
            inspected: true,
            fullScore: detail.fullScore || w.fullScore || '',
            zeroScore: Boolean(detail.zeroScore || w.zeroScore)
          };
          if (detail.dueTs > 0 && !w.dueTs) {
            updated.dueTs = detail.dueTs;
            updated.dueIso = detail.dueIso || '';
          }
          if (updated.state === 'todo') {
            if (updated.zeroScore) updated.state = 'info';
            else if (updated.dueTs > 0 && updated.dueTs <= Date.now() && !updated.hasNotOver) {
              updated.state = 'expired';
              updated.detailEnded = true;
            }
          }
          return updated;
        });
        if (dirty) {
          patchCache({ worksByCourse: { ...(cache.worksByCourse || {}), [work.courseKey]: next } });
          if (detail.zeroScore || (detail.dueTs > 0 && detail.dueTs <= Date.now())) {
            reconcileLocalTasks();
          }
        }
      }
    }
    return detail;
  }

  function normalizeExamState(statusText) {
    const s = String(statusText || '').trim();
    if (/未开始/.test(s)) return 'upcoming';
    if (/进行中|待考试|待测验|未交|未完成/.test(s)) return 'todo';
    if (/待批阅/.test(s)) return 'pending';
    if (/已完成|已提交/.test(s)) return 'done';
    if (/已过期|已结束|错过/.test(s)) return 'expired';
    return 'other';
  }

  function parseExamsHtml(htmlStr, course, nowMs = Date.now()) {
    const doc = parseDom(htmlStr);
    const items = [];
    doc.querySelectorAll('.bottomList ul li').forEach((li, idx) => {
      const title = (li.querySelector('.overHidden2, .right-content p:first-child')?.textContent || '').replace(/\s+/g, ' ').trim();
      if (!title) return;
      const statusText = (li.querySelector('.status')?.textContent || '').trim();
      const timeText = (li.querySelector('.time')?.textContent || '').replace(/\s+/g, ' ').trim();
      const scoreText = (li.querySelector('.numspan')?.textContent || '').replace(/\s+/g, '').trim();
      const clickAttr = li.querySelector('[onclick]')?.getAttribute('onclick') || li.getAttribute('onclick') || '';
      const idMatch = clickAttr.match(/['"](\d+)['"]/);
      const examId = (idMatch && idMatch[1]) || `e_${idx}_${title.slice(0, 12)}`;
      const parsedDue = parseDeadlineText(timeText, nowMs);
      items.push({
        id: `${course.courseId}:exam:${examId}`,
        examId,
        courseKey: course.key || `${course.courseId}:${course.clazzId}`,
        courseId: course.courseId,
        clazzId: course.clazzId,
        courseName: course.name,
        teacher: course.teacher,
        title,
        statusText: statusText || '未知',
        state: normalizeExamState(statusText),
        timeText,
        scoreText,
        dueTs: parsedDue.dueTs,
        dueIso: parsedDue.dueIso
      });
    });
    return items;
  }

  async function getCourseExams(course) {
    const tok = await getCourseTokens(course);
    const url = `https://mooc1.chaoxing.com/exam-ans/mooc2/exam/exam-list`
      + `?courseid=${encodeURIComponent(course.courseId)}`
      + `&clazzid=${encodeURIComponent(course.clazzId)}`
      + `&cpi=${encodeURIComponent(course.cpi || '')}&ut=s&t=${encodeURIComponent(tok.t)}`
      + `&userId=${encodeURIComponent(tok.userId)}`
      + `&enc2=${encodeURIComponent(tok.enc2)}&stuenc=${encodeURIComponent(tok.enc)}`
      + `&enc=${encodeURIComponent(tok.examEnc)}&openc=${encodeURIComponent(tok.openc)}`;
    const res = await authedRequest({ url, method: 'GET', headers: { Referer: tok.referer } });
    const htmlStr = res.body || '';
    const items = parseExamsHtml(htmlStr, course);
    if (!items.length && !/bottomList|has-content|no-content|exam|暂无|没有|考试|测验/.test(htmlStr)) {
      throw new Error('考试列表解析异常');
    }
    const cache = getCache() || {};
    const examsByCourse = { ...(cache.examsByCourse || {}), [course.key]: items };
    patchCache({ examsByCourse, updatedAt: Date.now() });
    return items;
  }

  /* =========================================================
   * 10. 全局通知中心（notice.chaoxing.com/pc/notice/getNoticeList）
   * ========================================================= */
  function parseNoticeAttachments(raw) {
    if (!raw) return [];
    let arr = raw;
    if (typeof raw === 'string') {
      try { arr = JSON.parse(raw); } catch { return []; }
    }
    if (!Array.isArray(arr)) return [];
    const out = [];
    arr.forEach((a, idx) => {
      if (!a || typeof a !== 'object') return;
      if (a.att_web && typeof a.att_web === 'object') {
        const w = a.att_web;
        out.push({
          kind: w.examOrWork === 'exam' ? 'exam' : (w.examOrWork === 'work' ? 'work' : 'link'),
          title: String(w.title || '相关任务').trim(),
          sub: String(w.content || '').trim(),
          courseId: String(w.courseId || ''),
          clazzId: String(w.clazzId || ''),
          url: String(w.url || '').replace(/^http:\/\//i, 'https://')
        });
      } else if (a.att_clouddisk && typeof a.att_clouddisk === 'object') {
        const f = a.att_clouddisk;
        out.push({
          kind: 'file',
          title: String(f.name || f.fileName || `附件_${idx + 1}`).trim(),
          objectId: String(f.fileId || f.objectId || ''),
          sizeText: formatBytes(f.size || 0)
        });
      }
    });
    return out;
  }

  function noticeFields(n) {
    return [n.title, n.content, n.sender, ...(n.attachments || []).flatMap(a => [a.title, a.sub])];
  }

  function setNoticeSaved(notice, saved) {
    const cache = getCache();
    if (!cache) return false;
    const rest = (cache.savedNoticeIds || []).filter(id => id !== notice.id);
    const notices = cache.notices || [];
    // 弹层打开时可能刚好刷新了首页。
    if (saved && !notices.some(n => n.id === notice.id)) notices.push({ ...notice, isRead: true });
    return !!patchCache({ notices, savedNoticeIds: saved ? [notice.id, ...rest] : rest });
  }

  function noticeTaskDraft(notice) {
    const uid = activeUid();
    const sourceId = `cx:notice:${uid}:${notice.id}`;
    const legacy = `cx:notice:notice:${notice.id}`;
    const existing = readCampusTasks().find(t => t.sourceId === sourceId || t.sourceId === legacy);
    if (existing) return { task: existing, existing: true };
    const hints = [...(notice.attachments || []).map(a => a.sub), notice.content, notice.title];
    const published = parseDateTimeMs(notice.time) || Date.now();
    const deadline = hints.map(text => parseDeadlineText(text, published)).find(d => d.dueIso);
    const task = {
      source: 'cx', sourceId, cxKind: 'notice', cxNoticeId: notice.id, cxUid: uid,
      text: notice.title, course: notice.sender || '学习通通知', due: deadline?.dueIso || ''
    };
    return { task, existing: false };
  }

  function noticeIdForTask(task, uid) {
    if (task.cxKind !== 'notice' || (task.cxUid && task.cxUid !== uid)) return '';
    return task.cxNoticeId || String(task.cxWorkId || '').replace(/^notice:/, '');
  }

  function findNoticeForTask(task) {
    const uid = getSession()?.uid;
    const id = noticeIdForTask(task, uid);
    return uid && id ? getCache(uid)?.notices?.find(n => n.id === id) : null;
  }

  const noticeFlag = value => value === true || value === 1 || value === '1' || value === 'true';
  async function getNotices({ lastValue = '', append = false } = {}) {
    const uid = getSession()?.uid;
    const res = await authedRequest({
      url: 'https://notice.chaoxing.com/pc/notice/getNoticeList',
      method: 'POST',
      form: { type: '2', notice_type: '', lastValue: String(lastValue || ''), sort: '' },
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        Origin: 'https://notice.chaoxing.com',
        Referer: 'https://notice.chaoxing.com/pc/notice/myNotice'
      }
    });
    let json = {};
    try { json = JSON.parse(res.body || '{}'); } catch { throw new Error('通知列表解析失败'); }
    if (json.status === false || !json.notices || !Array.isArray(json.notices.list)) {
      throw new Error(json.msg || '通知列表获取失败');
    }
    const wrap = json.notices;
    const rawList = wrap.list;
    if (getSession()?.uid !== uid) throw new Error('学习通账号已切换');
    const cache = getCache() || {};
    const read = new Set(cache.readNoticeIds || []);
    const savedIds = new Set(cache.savedNoticeIds || []);
    const mapped = rawList.map(n => {
      const id = String(n.uuid || n.idCode || n.id || JSON.stringify([n.createrName, n.completeTime || n.sendTime, n.title]));
      const serverRead = noticeFlag(n.isread);
      return {
        id, serverRead,
        title: String(n.title || '课程通知').trim(),
        content: String(n.content || '').trim(),
        sender: String(n.createrName || '').trim(),
        time: String(n.completeTime || n.sendTime || '').trim(),
        isRead: serverRead || read.has(id) || savedIds.has(id),
        attachments: parseNoticeAttachments(n.attachment)
      };
    });
    // 首页刷新时保留收藏和待办引用的旧通知。正文与附件信息只在账号缓存中存一份。
    const rows = new Map();
    const previous = cache.notices || [];
    if (append) previous.forEach(n => rows.set(n.id, n));
    mapped.forEach(n => rows.set(n.id, n));
    if (!append) {
      const linked = new Set(readCampusTasks().map(t => noticeIdForTask(t, uid)).filter(Boolean));
      previous.forEach(n => {
        if (!rows.has(n.id) && (savedIds.has(n.id) || linked.has(n.id))) rows.set(n.id, n);
      });
    }
    const list = [...rows.values()];
    const lastGetId = String(wrap.lastGetId || '');
    const lastPage = noticeFlag(wrap.lastPage) || !rawList.length || !lastGetId || lastGetId === String(lastValue);
    if (!patchCache({
      notices: list,
      noticesLastId: lastGetId, noticesLastPage: lastPage, updatedAt: Date.now()
    })) throw new Error('通知缓存保存失败');
    return { list, lastGetId, lastPage };
  }

  /* =========================================================
   * 11. 聚合同步 + 待办清单 (campus.tasks.v1) + 原生提醒
   * ========================================================= */
  let activeSyncPromise = null;

  function isWorkIgnored(workOrId) {
    const id = typeof workOrId === 'string' ? workOrId : String(workOrId?.id || '');
    if (!id) return false;
    return getPrefs().ignoredWorks.includes(id);
  }
  function ignoreWork(work) {
    const id = typeof work === 'string' ? work : String(work?.id || '');
    if (!id) return false;
    const p = getPrefs();
    if (!p.ignoredWorks.includes(id)) {
      updatePrefs({ ignoredWorks: [...p.ignoredWorks, id].slice(-300) });
    }
    if (typeof work === 'object' && work) removeTaskItem(work, 'work');
    else {
      const sid = `cx:work:${id}`;
      const tasks = readCampusTasks();
      const next = tasks.filter(t => t.sourceId !== sid);
      if (next.length !== tasks.length) writeCampusTasks(next);
      dismissTaskSource(sid);
    }
    scheduleReminders();
    return true;
  }
  function unignoreWork(workOrId) {
    const id = typeof workOrId === 'string' ? workOrId : String(workOrId?.id || '');
    if (!id) return false;
    const p = getPrefs();
    if (p.ignoredWorks.includes(id)) {
      updatePrefs({ ignoredWorks: p.ignoredWorks.filter(x => x !== id) });
    }
    undismissTaskSource(`cx:work:${id}`);
    scheduleReminders();
    return true;
  }
  function isTaskDismissed(sid) {
    if (!sid) return false;
    return getPrefs().dismissedTasks.includes(String(sid));
  }
  function dismissTaskSource(sid) {
    if (!sid) return;
    const s = String(sid);
    const p = getPrefs();
    if (!p.dismissedTasks.includes(s)) {
      updatePrefs({ dismissedTasks: [...p.dismissedTasks, s].slice(-400) });
    }
  }
  function undismissTaskSource(sid) {
    if (!sid) return;
    const s = String(sid);
    const p = getPrefs();
    if (p.dismissedTasks.includes(s)) {
      updatePrefs({ dismissedTasks: p.dismissedTasks.filter(x => x !== s) });
    }
  }

  async function syncAll({ force = true, onProgress } = {}) {
    if (activeSyncPromise && !force) return activeSyncPromise;
    if (activeSyncPromise && force) {
      try { await activeSyncPromise; } catch {}
    }
    const run = (async () => {
      const courses = await getCourses({ force });
      const active = courses.filter(c => !c.archived);
      const failed = [];
      let done = 0;
      const total = active.length + 1;
      const report = msg => onProgress?.({ done, total, percent: Math.round(done / Math.max(1, total) * 100), message: msg });
      report(`正在同步 0/${active.length} 门在学课程`);

      // 通知中心与在学课程作业/考试并行节流拉取
      const noticePromise = getNotices({ lastValue: '', append: false })
        .catch(e => { failed.push({ name: '通知中心', error: e.message }); return null; })
        .finally(() => { done++; report(`已同步 ${Math.min(done, active.length)}/${active.length} 门课程`); });

      const prefs = getPrefs();
      const courseTasks = active.map(async c => {
        try {
          await getCourseWorks(c);
          if (prefs.includeExams) await getCourseExams(c);
        } catch (e) {
          if (e.code === 'EXPIRED' || e.code === 'NO_SESSION') throw e;
          failed.push({ courseKey: c.key, name: c.name, error: e.message });
        } finally {
          done++;
          report(`已同步 ${Math.min(done, active.length)}/${active.length} 门课程`);
        }
      });

      await Promise.all([noticePromise, ...courseTasks]);
      const cache = getCache() || {};
      const allWorks = flattenWorks(cache);
      const allExams = flattenExams(cache);
      if (prefs.autoSyncTasks) {
        syncToCampusTasks(allWorks, allExams);
      } else {
        pruneStaleCampusTasks(allWorks, allExams);
      }
      scheduleReminders(allWorks, allExams);
      emit('synced', { courses, works: allWorks, exams: allExams, failed });
      return { courses, works: allWorks, exams: allExams, notices: cache.notices || [], failed };
    })();
    activeSyncPromise = run;
    try { return await run; }
    finally { if (activeSyncPromise === run) activeSyncPromise = null; }
  }

  function effectiveWork(w, nowMs = Date.now()) {
    if (!w) return w;
    let state = w.state;
    if (w.zeroScore && state === 'todo') state = 'info';
    else if (state === 'todo' && w.dueTs > 0 && w.dueTs <= nowMs) state = 'expired';
    return state === w.state ? w : { ...w, state };
  }
  function effectiveExam(e, nowMs = Date.now()) {
    if (!e) return e;
    let state = e.state;
    if ((state === 'todo' || state === 'upcoming') && e.dueTs > 0 && e.dueTs <= nowMs) state = 'expired';
    return state === e.state ? e : { ...e, state };
  }

  function activeCourseKeySet(cache) {
    const raw = Array.isArray(cache?.courses) ? cache.courses : [];
    if (!raw.length) return null;
    const classified = classifyCourses(raw);
    return new Set(classified.filter(c => !c.archived).map(c => String(c.key)));
  }

  function flattenWorks(cache, opts = {}) {
    const { includeArchived = false, includeIgnored = false } = opts;
    const map = (cache && cache.worksByCourse) || {};
    const activeKeys = includeArchived ? null : activeCourseKeySet(cache);
    const ignoredSet = includeIgnored ? null : new Set(getPrefs().ignoredWorks);
    const nowMs = Date.now();
    const out = [];
    for (const [ck, arr] of Object.entries(map)) {
      if (activeKeys && !activeKeys.has(String(ck))) continue;
      if (!Array.isArray(arr)) continue;
      for (const raw of arr) {
        if (!raw) continue;
        if (ignoredSet && ignoredSet.has(String(raw.id))) continue;
        const w = effectiveWork(raw, nowMs);
        if (!includeIgnored && (w.zeroScore || w.state === 'info')) continue;
        out.push(w);
      }
    }
    return out.sort((a, b) => {
      const rank = s => s === 'todo' ? 0 : s === 'pending' ? 1 : s === 'expired' ? 2 : 3;
      const r = rank(a.state) - rank(b.state);
      if (r !== 0) return r;
      if (a.dueTs && b.dueTs) return a.dueTs - b.dueTs;
      if (a.dueTs) return -1;
      if (b.dueTs) return 1;
      return String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN');
    });
  }
  function flattenExams(cache, opts = {}) {
    const { includeArchived = false } = opts;
    const map = (cache && cache.examsByCourse) || {};
    const activeKeys = includeArchived ? null : activeCourseKeySet(cache);
    const nowMs = Date.now();
    const out = [];
    for (const [ck, arr] of Object.entries(map)) {
      if (activeKeys && !activeKeys.has(String(ck))) continue;
      if (!Array.isArray(arr)) continue;
      for (const raw of arr) {
        if (!raw) continue;
        out.push(effectiveExam(raw, nowMs));
      }
    }
    return out.sort((a, b) => {
      const rank = s => s === 'todo' ? 0 : s === 'upcoming' ? 1 : s === 'pending' ? 2 : 3;
      const r = rank(a.state) - rank(b.state);
      if (r !== 0) return r;
      if (a.dueTs && b.dueTs) return a.dueTs - b.dueTs;
      return String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN');
    });
  }

  /* 同步到工大盒子原生待办 (campus.tasks.v1)，保留用户手写待办并按 sourceId 去重 */
  function readCampusTasks() {
    const arr = readJson('campus.tasks.v1', []);
    return Array.isArray(arr) ? arr.filter(t => typeof t?.text === 'string') : [];
  }
  function writeCampusTasks(next) {
    writeJson('campus.tasks.v1', next);
    try { window.dispatchEvent(new CustomEvent('cx-tasks-updated')); } catch {}
  }

  function upsertTaskItem(item, { kind = 'work', dueIso, leadHours } = {}) {
    const tasks = readCampusTasks();
    const sid = `cx:${kind}:${item.id}`;
    undismissTaskSource(sid);
    const text = kind === 'exam' ? `[考试] ${item.title}` : item.title;
    const due = dueIso || item.dueIso || '';
    const idx = tasks.findIndex(t => t.sourceId === sid);
    const leads = Array.isArray(leadHours) ? leadHours : getPrefs().remindLeads;
    const ck = item.courseKey || (item.courseId && item.clazzId ? `${item.courseId}:${item.clazzId}` : '');
    if (idx >= 0) {
      tasks[idx] = {
        ...tasks[idx],
        text,
        course: item.courseName || tasks[idx].course || '',
        due: due || tasks[idx].due || '',
        done: item.state === 'done' || item.state === 'pending' ? true : tasks[idx].done,
        source: 'cx',
        sourceId: sid,
        cxKind: kind,
        cxWorkId: String(item.id || ''),
        cxCourseKey: ck || tasks[idx].cxCourseKey || '',
        remindLeads: leads
      };
    } else {
      tasks.unshift({
        done: false,
        text,
        course: item.courseName || '',
        due,
        source: 'cx',
        sourceId: sid,
        cxKind: kind,
        cxWorkId: String(item.id || ''),
        cxCourseKey: ck,
        remindLeads: leads
      });
    }
    writeCampusTasks(tasks);
    scheduleReminders();
    return { added: idx < 0, sourceId: sid };
  }

  function removeTaskItem(item, kind = 'work') {
    const tasks = readCampusTasks();
    const sid = `cx:${kind}:${item.id}`;
    dismissTaskSource(sid);
    const idx = tasks.findIndex(t => t.sourceId === sid);
    if (idx < 0) return null;
    const removed = tasks[idx];
    const next = tasks.filter((_, i) => i !== idx);
    writeCampusTasks(next);
    scheduleReminders();
    return removed;
  }

  function restoreTaskEntry(entry) {
    if (!entry || typeof entry.text !== 'string') return;
    if (entry.sourceId) undismissTaskSource(entry.sourceId);
    const tasks = readCampusTasks();
    if (entry.sourceId && tasks.some(t => t.sourceId === entry.sourceId)) return;
    tasks.unshift(entry);
    writeCampusTasks(tasks);
    scheduleReminders();
  }

  function markNoticesReadLocal(ids) {
    const cache = getCache();
    if (!cache?.notices) return [];
    const selected = new Set(ids);
    const changed = cache.notices.filter(n => !n.isRead && selected.has(n.id)).map(n => n.id);
    if (!changed.length) return [];
    const read = new Set([...(cache.readNoticeIds || []), ...changed]);
    const notices = cache.notices.map(n => selected.has(n.id) ? { ...n, isRead: true } : n);
    return patchCache({ notices, readNoticeIds: [...read].slice(-2000) }) ? changed : [];
  }

  function markNoticeReadLocal(noticeId) {
    return markNoticesReadLocal([String(noticeId)]).length > 0;
  }

  function undoNoticeRead(ids) {
    const cache = getCache();
    if (!cache?.notices) return;
    const undo = new Set(ids);
    for (const id of cache.savedNoticeIds || []) undo.delete(id);
    const notices = cache.notices.map(n => undo.has(n.id) && !n.serverRead ? { ...n, isRead: false } : n);
    patchCache({ notices, readNoticeIds: (cache.readNoticeIds || []).filter(id => !undo.has(id)) });
  }

  function restoreAccount(account) {
    if (!account || !account.uid || !account.cookie) return null;
    let list = getAccounts().filter(a => String(a.uid) !== String(account.uid));
    list.unshift({ ...account });
    if (list.length > 5) list = list.slice(0, 5);
    writeJson(KEYS.accounts, list);
    if (!getSession()) return saveSession(account);
    emit('session', getSession());
    return account;
  }

  function isInCampusTasks(item, kind = 'work') {
    const sid = `cx:${kind}:${item.id}`;
    return readCampusTasks().some(t => t.sourceId === sid);
  }

  function pruneStaleCampusTasks(works, exams) {
    const tasks = readCampusTasks();
    if (!tasks.length) return false;
    const activePending = new Set();
    const completedSet = new Set();
    (works || []).forEach(w => {
      const sid = `cx:work:${w.id}`;
      if (w.state === 'todo' && !w.zeroScore && !isWorkIgnored(w)) activePending.add(sid);
      else if (w.state === 'done' || w.state === 'pending') completedSet.add(sid);
    });
    if (getPrefs().includeExams) {
      (exams || []).forEach(e => {
        const sid = `cx:exam:${e.id}`;
        if (e.state === 'todo' || e.state === 'upcoming') activePending.add(sid);
        else if (e.state === 'done' || e.state === 'pending') completedSet.add(sid);
      });
    }
    let changed = false;
    const next = [];
    for (const t of tasks) {
      if (t.source === 'cx' && typeof t.sourceId === 'string' && /^cx:(work|exam):/.test(t.sourceId)) {
        if (completedSet.has(t.sourceId)) {
          if (!t.done) { next.push({ ...t, done: true }); changed = true; }
          else next.push(t);
          continue;
        }
        // 已结课课程、已过期或已忽略/0分作业不再停留在未完成待办清单中
        if (!t.done && !activePending.has(t.sourceId)) {
          changed = true;
          continue;
        }
      }
      next.push(t);
    }
    if (changed) writeCampusTasks(next);
    return changed;
  }

  function syncToCampusTasks(works, exams) {
    const tasks = readCampusTasks();
    let changed = false;
    const byId = new Map(tasks.map((t, i) => [t.sourceId, i]));
    const leads = getPrefs().remindLeads;
    const activePending = new Set();
    const completedSet = new Set();

    const apply = (item, kind) => {
      const sid = `cx:${kind}:${item.id}`;
      const idx = byId.get(sid);
      const isPendingWork = (item.state === 'todo' || (kind === 'exam' && item.state === 'upcoming'))
        && !item.zeroScore && !(kind === 'work' && isWorkIgnored(item));
      if (isPendingWork) {
        activePending.add(sid);
        if (isTaskDismissed(sid)) return;
        const text = kind === 'exam' ? `[考试] ${item.title}` : item.title;
        const ck = item.courseKey || (item.courseId && item.clazzId ? `${item.courseId}:${item.clazzId}` : '');
        if (idx == null) {
          tasks.unshift({
            done: false,
            text,
            course: item.courseName || '',
            due: item.dueIso || '',
            source: 'cx',
            sourceId: sid,
            cxKind: kind,
            cxWorkId: String(item.id || ''),
            cxCourseKey: ck,
            remindLeads: leads
          });
          changed = true;
        } else {
          const cur = tasks[idx];
          if ((item.dueIso && cur.due !== item.dueIso)
            || cur.course !== (item.courseName || '')
            || (ck && cur.cxCourseKey !== ck)
            || !cur.cxWorkId) {
            tasks[idx] = {
              ...cur,
              due: item.dueIso || cur.due,
              course: item.courseName || cur.course,
              cxKind: cur.cxKind || kind,
              cxWorkId: cur.cxWorkId || String(item.id || ''),
              cxCourseKey: ck || cur.cxCourseKey || ''
            };
            changed = true;
          }
        }
      } else if (item.state === 'done' || item.state === 'pending') {
        completedSet.add(sid);
        if (idx != null && !tasks[idx].done) {
          tasks[idx] = { ...tasks[idx], done: true };
          changed = true;
        }
      }
    };

    (works || []).forEach(w => apply(w, 'work'));
    if (getPrefs().includeExams) (exams || []).forEach(e => apply(e, 'exam'));

    // 清理往期归档课程、已过期、不计分或被忽略的未完成超星自动待办
    const cleaned = tasks.filter(t => {
      if (t.source === 'cx' && typeof t.sourceId === 'string' && /^cx:(work|exam):/.test(t.sourceId)) {
        if (!t.done && !activePending.has(t.sourceId) && !completedSet.has(t.sourceId)) {
          changed = true;
          return false;
        }
      }
      return true;
    });

    if (changed) writeCampusTasks(cleaned);
  }

  function reconcileLocalTasks() {
    const cache = getCache();
    if (!cache || !Array.isArray(cache.courses) || !cache.courses.length) return;
    const classified = classifyCourses(cache.courses);
    const courseChanged = classified.some((c, i) => !!c.archived !== !!cache.courses[i]?.archived);
    if (courseChanged) patchCache({ courses: classified });
    const nextCache = { ...cache, courses: classified };
    const works = flattenWorks(nextCache);
    const exams = flattenExams(nextCache);
    pruneStaleCampusTasks(works, exams);
    scheduleReminders(works, exams);
  }

  /* 统一调度 Android AlarmManager 与 Windows 桌面提醒 */
  function buildUpcomingReminders(works, exams) {
    const now = Date.now();
    const prefs = getPrefs();
    const defaultLeads = prefs.remindLeads && prefs.remindLeads.length ? prefs.remindLeads : [24, 2];
    const items = [];
    const seen = new Set();

    // 1) 来自待办清单中带截止时间且未完成的条目（优先覆盖用户手动加入的）
    readCampusTasks().forEach(t => {
      if (t.done || !t.due) return;
      const dueTs = Date.parse(t.due);
      if (!Number.isFinite(dueTs) || dueTs <= now) return;
      const leads = Array.isArray(t.remindLeads) && t.remindLeads.length ? t.remindLeads : defaultLeads;
      leads.forEach(h => {
        const triggerAt = dueTs - h * 3600 * 1000;
        const key = `${t.sourceId || t.text}:${h}`;
        if (seen.has(key)) return;
        seen.add(key);
        items.push({
          id: key,
          triggerAt,
          dueTs,
          leadHours: h,
          title: `${t.course ? t.course + ' · ' : ''}${t.cxKind === 'notice' ? '待办' : '作业'}即将截止`,
          body: `${t.text} 将于 ${t.due.replace('T', ' ')} 截止（剩余约 ${h} 小时）`,
          tab: t.source === 'cx' && t.cxKind !== 'notice'
            ? (t.cxWorkId && t.cxKind === 'work' ? `cxwork:${t.cxWorkId}` : 'cx:works')
            : 'tasks'
        });
      });
    });

    // 2) 未同步进待办但来自超星的待提交作业/考试
    const pushItem = (it, label) => {
      if (!it.dueTs || it.dueTs <= now) return;
      if (it.state !== 'todo' && it.state !== 'upcoming') return;
      defaultLeads.forEach(h => {
        const key = `cx:${label}:${it.id}:${h}`;
        if (seen.has(key)) return;
        seen.add(key);
        items.push({
          id: key,
          triggerAt: it.dueTs - h * 3600 * 1000,
          dueTs: it.dueTs,
          leadHours: h,
          title: `${it.courseName || '学习通'} · ${label === 'exam' ? '考试提醒' : '作业截止提醒'}`,
          body: `${it.title} 将于 ${(it.dueIso || '').replace('T', ' ')} 截止`,
          tab: label === 'work' && it.id ? `cxwork:${it.id}` : 'cx:works'
        });
      });
    };
    (works || []).forEach(w => pushItem(w, 'work'));
    if (prefs.includeExams) (exams || []).forEach(e => pushItem(e, 'exam'));

    return items.sort((a, b) => a.triggerAt - b.triggerAt);
  }

  function scheduleReminders(works, exams) {
    const cache = getCache() || {};
    const wList = works || flattenWorks(cache);
    const eList = exams || flattenExams(cache);
    const now = Date.now();
    const all = buildUpcomingReminders(wList, eList);
    const future = all.filter(r => r.triggerAt > now + 5000).slice(0, 24);
    writeJson(KEYS.reminders, future);

    // Android 原生闹钟同步
    if (window.HXNative && HXNative.syncDeadlineReminders) {
      try { HXNative.syncDeadlineReminders(JSON.stringify(future)); } catch {}
    }

    // Windows 桌面端：对已进入提醒窗口但尚未截止的项触发一次气泡通知
    if (window.HXDesktop && window.chrome?.webview) {
      const notified = readJson(KEYS.notified, {});
      let dirty = false;
      all.forEach(r => {
        if (r.triggerAt <= now && r.dueTs > now && !notified[r.id]) {
          notified[r.id] = now;
          dirty = true;
          try {
            window.chrome.webview.postMessage(JSON.stringify({
              cmd: 'notify', title: r.title, body: r.body
            }));
          } catch {}
        }
      });
      if (dirty) {
        // 清理 14 天前的去重记录
        for (const k of Object.keys(notified)) {
          if (now - notified[k] > 14 * 86400 * 1000) delete notified[k];
        }
        writeJson(KEYS.notified, notified);
      }
    }
    return future;
  }

  /* =========================================================
   * 11. 跨模块索引、课程映射与本地搜索（零额外网络请求）
   * ========================================================= */
  function recordMaterialsIndex(course, items, sourceKind = 'materials') {
    if (!course || !course.key || !Array.isArray(items) || !items.length) return;
    const files = items.filter(it => it && it.kind !== 'folder' && it.name);
    if (!files.length) return;
    const cache = getCache() || {};
    const prevMap = { ...(cache.materialsIndex || {}) };
    const existing = Array.isArray(prevMap[course.key]) ? prevMap[course.key] : [];
    const byId = new Map(existing.map(x => [String(x.id), x]));
    files.forEach(it => {
      byId.set(String(it.id), {
        id: String(it.id),
        objectId: String(it.objectId || ''),
        name: String(it.name),
        ext: String(it.ext || ''),
        sizeText: String(it.sizeText || ''),
        allowDownload: it.allowDownload !== false,
        sourceKind,
        courseKey: course.key,
        courseName: course.name || ''
      });
    });
    prevMap[course.key] = Array.from(byId.values()).slice(-60);
    patchCache({ materialsIndex: prevMap });
  }

  function normalizeCourseName(name) {
    return String(name || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[（(【\[][^）)\]】]*[）)\]】]/g, '')
      .replace(/[（(].*$/g, '')
      .replace(/[\s·•—\-_.,，、:：;；]+/g, '')
      .replace(/[ⅠⅡⅢⅣⅤⅥ123456]+$/g, '');
  }

  function getCourseMap() {
    return readJson(KEYS.courseMap, {});
  }

  function bindTimetableCourse(timetableName, courseKey) {
    const k = normalizeCourseName(timetableName);
    if (!k || !courseKey) return;
    const m = getCourseMap();
    m[k] = String(courseKey);
    writeJson(KEYS.courseMap, m);
  }

  function unbindTimetableCourse(timetableName) {
    const k = normalizeCourseName(timetableName);
    if (!k) return;
    const m = getCourseMap();
    if (k in m) {
      delete m[k];
      writeJson(KEYS.courseMap, m);
    }
  }

  function findCourseByKey(courseKey) {
    if (!courseKey) return null;
    const courses = getCache()?.courses || [];
    return courses.find(c => String(c.key) === String(courseKey)) || null;
  }

  function findCourseForTimetable(courseName, teacher = '') {
    const courses = getCache()?.courses || [];
    if (!courses.length || !courseName) return null;
    const norm = normalizeCourseName(courseName);
    if (!norm) return null;
    const mappedKey = getCourseMap()[norm];
    if (mappedKey) {
      const hit = courses.find(c => String(c.key) === String(mappedKey));
      if (hit) return { course: hit, exact: true, mapped: true };
    }
    const teachers = String(teacher || '').split(/[、,，/\s]+/).map(x => x.trim()).filter(Boolean);
    let best = null;
    let bestScore = 0;
    for (const c of courses) {
      const cn = normalizeCourseName(c.name);
      if (!cn) continue;
      let score = 0;
      if (cn === norm) score = 100;
      else if (cn.length >= 2 && norm.length >= 2 && (cn.includes(norm) || norm.includes(cn))) {
        score = 65 + Math.min(20, Math.round(20 * Math.min(cn.length, norm.length) / Math.max(cn.length, norm.length)));
      }
      if (!score) continue;
      if (!c.archived) score += 12;
      if (teachers.length && c.teacher && teachers.some(t => c.teacher.includes(t))) score += 18;
      if (score > bestScore) { bestScore = score; best = c; }
    }
    return best ? { course: best, exact: bestScore >= 100, mapped: false } : null;
  }

  function findWorkForTask(task) {
    if (!task) return null;
    const cache = getCache();
    if (!cache) return null;
    const sid = String(task.sourceId || '');
    const m = sid.match(/^cx:work:(.+)$/);
    const wid = String(task.cxWorkId || (m ? m[1] : ''));
    const works = flattenWorks(cache, { includeArchived: true, includeIgnored: true });
    if (wid) {
      const byId = works.find(w => String(w.id) === wid);
      if (byId) return byId;
    }
    if (task.course && task.text) {
      return works.find(w => w.title === task.text && w.courseName === task.course) || null;
    }
    return null;
  }

  function findWorkById(workId) {
    if (!workId) return null;
    const cache = getCache();
    if (!cache) return null;
    const q = String(workId);
    return flattenWorks(cache, { includeArchived: true, includeIgnored: true }).find(w => String(w.id) === q || String(w.workId) === q) || null;
  }

  function searchLocal(query) {
    const q = String(query || '').normalize('NFKC').trim().toLowerCase();
    if (!q || !getSession()) return { courses: [], files: [], notices: [] };
    const cache = getCache();
    if (!cache) return { courses: [], files: [], notices: [] };
    const words = q.split(/\s+/).filter(Boolean);
    const hit = (...fields) => {
      const hay = fields.join(' ').normalize('NFKC').toLowerCase();
      return words.every(w => hay.includes(w));
    };
    const courses = (cache.courses || [])
      .filter(c => hit(c.name, c.teacher, c.className))
      .sort((a, b) => Number(!!a.archived) - Number(!!b.archived))
      .slice(0, 5);
    const files = [];
    const idxMap = cache.materialsIndex || {};
    for (const arr of Object.values(idxMap)) {
      if (!Array.isArray(arr)) continue;
      for (const f of arr) {
        if (hit(f.name, f.ext, f.courseName)) {
          files.push(f);
          if (files.length >= 6) break;
        }
      }
      if (files.length >= 6) break;
    }
    const notices = (cache.notices || [])
      .filter(n => hit(...noticeFields(n)))
      .slice(0, 4);
    return { courses, files, notices };
  }

  return {
    subscribe,
    encryptAesCbc,
    encryptChaoxing,
    parseDeadlineText,
    formatBytes,
    getPrefs,
    updatePrefs,
    getSession,
    getAccounts,
    saveSession,
    switchAccount,
    logoutCurrent,
    removeAccount,
    markSessionExpired,
    clearAllData,
    getCache,
    isDownloaded,
    getDownloadedMap,
    markDownloaded,
    normalizeCourseName,
    bindTimetableCourse,
    unbindTimetableCourse,
    findCourseByKey,
    findCourseForTimetable,
    findWorkForTask,
    noticeTaskDraft,
    findNoticeForTask,
    findWorkById,
    searchLocal,
    initQrLogin,
    pollQrStatus,
    loginWithPassword,
    fetchProfile,
    getCourses,
    getCourseTokens,
    getMaterials,
    getChapters,
    getChapterDocs,
    getAnanasStatus,
    downloadFile,
    beginDownloadBatch,
    downloadCoursewareItem,
    getCourseWorks,
    getWorkDetail,
    getCourseExams,
    getNotices,
    syncAll,
    flattenWorks,
    flattenExams,
    classifyCourses,
    isWorkIgnored,
    ignoreWork,
    unignoreWork,
    dismissTaskSource,
    undismissTaskSource,
    reconcileLocalTasks,
    upsertTaskItem,
    removeTaskItem,
    restoreTaskEntry,
    markNoticeReadLocal,
    markNoticesReadLocal,
    undoNoticeRead,
    noticeFields,
    setNoticeSaved,
    restoreAccount,
    isInCampusTasks,
    scheduleReminders
  };
})();
