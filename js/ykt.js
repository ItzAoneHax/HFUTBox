/* =========================================================
 * 雨课堂协议与数据层（参考迁移自 工小湖 StalinDev54/gongxiaohu）
 *  - 官方直连：多节点、扫码/短信/密码登录、免扫码与动态码签到、
 *    WebSocket 实时课堂、全题型提交与超时补交、七牛配图直传、
 *    学生课程、课堂回放与签到记录、纯前端 PDF 合成导出、本地草稿与参考题库
 * ========================================================= */
window.YKT = (() => {
  'use strict';

  const SERVERS = [
    { id: 'changjiang', name: '长江雨课堂', short: '长江版', domain: 'changjiang.yuketang.cn' },
    { id: 'yuketang', name: '通用雨课堂', short: '通用版', domain: 'www.yuketang.cn' },
    { id: 'pro', name: '荷塘雨课堂', short: '荷塘 Pro', domain: 'pro.yuketang.cn' },
    { id: 'huanghe', name: '黄河雨课堂', short: '黄河版', domain: 'huanghe.yuketang.cn' }
  ];
  const CDN_BASE = 'https://qn-scd1.yuketang.cn';
  const TCAPTCHA_APPID = '2091064951';

  const KEYS = {
    session: 'ykt.session.v1',
    accounts: 'ykt.accounts.v1',
    server: 'ykt.server.v1',
    tokens: 'ykt.tokens.v1',
    prefs: 'ykt.prefs.v1',
    drafts: 'ykt.drafts.v1',
    refs: 'ykt.refs.v1',
    activities: 'ykt.activities.v1',
    reading: 'ykt.reading.v1',
    attendance: 'ykt.attendance.v1',
    marks: 'ykt.marks.v1',
    deviceId: 'ykt.device.v1',
    tempCookie: 'ykt.tmpcookie.v1',
    tempCaptcha: 'ykt.tmpcaptcha.v1'
  };

  const APP_HEADERS = {
    'user-agent': 'Android',
    brand: 'google Pixel 9 Pro',
    uuid: '',
    buildnumber: '1610',
    xtua: 'client=app&tag=1.3.7&platform=Android',
    systemversion: '16',
    incremental: '14624737',
    accept: 'application/json',
    isphysicaldevice: 'true',
    xtbz: 'ykt',
    'x-client': 'app'
  };

  const dynamicQrLessons = new Set();
  const listeners = new Set();

  function emit(ev, detail) {
    listeners.forEach(fn => { try { fn(ev, detail); } catch {} });
    try { window.dispatchEvent(new CustomEvent('ykt-' + ev, { detail })); } catch {}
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

  /* 64 位 ID 防精度丢失：15 位及以上整数字段先转字符串再 parse */
  function safeJson(raw) {
    if (raw && typeof raw === 'object') return raw;
    if (typeof raw !== 'string') return {};
    const s = raw.trim();
    if (!s) return {};
    try {
      const fixed = s.replace(/([:\[,]\s*)(\d{15,})(?=\s*[,\]}])/g, '$1"$2"');
      const obj = JSON.parse(fixed);
      return obj && typeof obj === 'object' ? obj : {};
    } catch {
      try {
        const obj = JSON.parse(s);
        return obj && typeof obj === 'object' ? obj : {};
      } catch { return {}; }
    }
  }

  function serverOf(id) {
    const k = String(id || '').toLowerCase();
    return SERVERS.find(s => s.id === k) || SERVERS[0];
  }
  function baseUrl(id) { return 'https://' + serverOf(id).domain; }

  function activeServer() {
    const sess = getSession();
    if (sess && sess.server) return serverOf(sess.server).id;
    return serverOf(localStorage.getItem(KEYS.server) || 'changjiang').id;
  }
  function setActiveServer(id) {
    const sid = serverOf(id).id;
    try { localStorage.setItem(KEYS.server, sid); } catch {}
    return sid;
  }

  function detectServerFromUrl(text, fallback) {
    const s = String(text || '').toLowerCase();
    if (s.includes('changjiang.yuketang.cn')) return 'changjiang';
    if (s.includes('pro.yuketang.cn')) return 'pro';
    if (s.includes('huanghe.yuketang.cn')) return 'huanghe';
    if (s.includes('www.yuketang.cn')) return 'yuketang';
    return serverOf(fallback || activeServer()).id;
  }

  function pushDeviceId() {
    let id = '';
    try { id = localStorage.getItem(KEYS.deviceId) || ''; } catch {}
    if (!id) {
      id = 'xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const r = Math.random() * 16 | 0;
        return (c === 'x' ? r : (r & 3 | 8)).toString(16);
      });
      try { localStorage.setItem(KEYS.deviceId, id); } catch {}
    }
    return id;
  }

  /* ---------- 偏好设置 ---------- */
  const DEFAULT_PREFS = {
    autoCheckin: false,
    allowOvertime: true,
    autoRef: false,
    refMode: 'fast',
    aiBaseUrl: '',
    aiApiKey: '',
    aiModel: ''
  };
  function getPrefs() {
    return Object.assign({}, DEFAULT_PREFS, readJson(KEYS.prefs, {}));
  }
  function updatePrefs(patch) {
    const next = Object.assign(getPrefs(), patch);
    writeJson(KEYS.prefs, next);
    emit('prefs', next);
    return next;
  }

  /* ---------- Cookie 工具 ---------- */
  function parseCookies(str) {
    const map = {};
    String(str || '').split(';').forEach(seg => {
      const s = seg.trim();
      const idx = s.indexOf('=');
      if (idx > 0) map[s.slice(0, idx).trim()] = s.slice(idx + 1).trim();
    });
    return map;
  }
  function extractSetCookies(headers) {
    const map = {};
    const skip = new Set(['path', 'domain', 'expires', 'max-age', 'samesite', 'secure', 'httponly']);
    const list = headers && Array.isArray(headers['set-cookie']) ? headers['set-cookie'] : [];
    list.forEach(line => {
      const first = String(line || '').split(';')[0].trim();
      const idx = first.indexOf('=');
      if (idx > 0) {
        const k = first.slice(0, idx).trim();
        if (!skip.has(k.toLowerCase())) map[k] = first.slice(idx + 1).trim();
      }
    });
    return map;
  }
  function mergeCookies(baseStr, extraMapOrStr) {
    const cur = parseCookies(baseStr);
    const add = typeof extraMapOrStr === 'string' ? parseCookies(extraMapOrStr) : (extraMapOrStr || {});
    Object.assign(cur, add);
    return Object.entries(cur).map(([k, v]) => `${k}=${v}`).join('; ');
  }

  /* ---------- 会话与多账号 ---------- */
  function getSession() {
    const s = readJson(KEYS.session, null);
    return s && s.cookie && s.user_id ? s : null;
  }
  function getAccounts() {
    const arr = readJson(KEYS.accounts, []);
    return Array.isArray(arr) ? arr.filter(a => a && a.user_id) : [];
  }
  function saveSession(data) {
    if (!data || !data.cookie) return null;
    const prev = getSession();
    const uid = String(data.user_id || data.userId || '');
    const same = prev && String(prev.user_id) === uid;
    const sess = Object.assign(same ? { ...prev } : {}, data, {
      user_id: uid,
      name: data.name || (same ? prev.name : '') || '雨课堂学员',
      avatar: String(data.avatar || (same ? prev.avatar : '') || '').replace(/^http:\/\//i, 'https://'),
      school: data.school || (same ? prev.school : '') || '',
      server: serverOf(data.server || activeServer()).id,
      cookie: data.cookie || (same ? prev.cookie : ''),
      isExpired: false,
      updatedAt: Date.now()
    });
    writeJson(KEYS.session, sess);
    setActiveServer(sess.server);
    let list = getAccounts().filter(a => String(a.user_id) !== uid);
    list.unshift({ ...sess });
    if (list.length > 5) list = list.slice(0, 5);
    writeJson(KEYS.accounts, list);
    emit('session', sess);
    return sess;
  }
  function switchAccount(uid) {
    const hit = getAccounts().find(a => String(a.user_id) === String(uid));
    if (!hit || hit.isExpired || !hit.cookie) return null;
    writeJson(KEYS.tokens, {});
    return saveSession(hit);
  }
  function logoutCurrent() {
    writeJson(KEYS.session, null);
    writeJson(KEYS.tokens, {});
    emit('session', null);
  }
  function removeAccount(uid) {
    const id = String(uid);
    const reading = readJson(KEYS.reading, {});
    const marks = readJson(KEYS.marks, {});
    SERVERS.forEach(s => {
      const owner = `${id}_${s.id}`;
      delete reading[owner];
      for (const k of Object.keys(marks)) if (k.startsWith(owner + ':')) delete marks[k];
    });
    writeJson(KEYS.reading, reading);
    writeJson(KEYS.marks, marks);
    const cur = getSession();
    const next = getAccounts().filter(a => String(a.user_id) !== id);
    writeJson(KEYS.accounts, next);
    if (cur && String(cur.user_id) === id) logoutCurrent();
  }
  function isExpiredError(data, status) {
    if (status === 401) return true;
    if (!data || typeof data !== 'object') return false;
    const code = Number(data.code ?? data.statusCode);
    if (code === 401 || code === 50000 || code === 10001) return true;
    const msg = String(data.message || data.msg || data.errMsg || '').toLowerCase();
    return /authorize failed|凭据已失效|凭证已失效|状态已过期|登录已过期|请先登录|请重新登录|invalid user/.test(msg);
  }
  function markSessionExpired(reason) {
    const cur = getSession();
    writeJson(KEYS.session, null);
    writeJson(KEYS.tokens, {});
    if (cur && cur.user_id) {
      const list = getAccounts().map(a =>
        String(a.user_id) === String(cur.user_id) ? { ...a, isExpired: true } : a
      );
      writeJson(KEYS.accounts, list);
    }
    emit('expired', { reason: reason || '登录已失效' });
    emit('session', null);
  }

  /* ---------- 课堂 Token 缓存（4 小时内复用） ---------- */
  function saveLessonToken(lessonId, info) {
    const map = readJson(KEYS.tokens, {});
    const now = Date.now();
    const kept = {};
    Object.entries(map)
      .filter(([, v]) => v && v.time && now - v.time < 4 * 3600 * 1000)
      .sort((a, b) => (b[1].time || 0) - (a[1].time || 0))
      .slice(0, 4)
      .forEach(([k, v]) => { kept[k] = v; });
    const sess = getSession();
    kept[String(lessonId)] = Object.assign({}, info, {
      userId: info.userId || (sess && sess.user_id) || '',
      time: info.time || now,
      checkedIn: info.checkedIn !== false
    });
    writeJson(KEYS.tokens, kept);
  }
  function getLessonToken(lessonId) {
    const rec = readJson(KEYS.tokens, {})[String(lessonId)];
    if (!rec || !rec.time || Date.now() - rec.time >= 4 * 3600 * 1000) return null;
    const sess = getSession();
    if (sess && rec.userId && String(rec.userId) !== String(sess.user_id)) return null;
    return rec;
  }
  function forgetLessonToken(lessonId, token) {
    const map = readJson(KEYS.tokens, {});
    const rec = map[String(lessonId)];
    if (!rec || rec.lesson_token !== token) return;
    delete map[String(lessonId)];
    writeJson(KEYS.tokens, map);
  }
  function isLessonCheckedIn(lessonOrId) {
    if (!lessonOrId) return false;
    let id = '';
    if (typeof lessonOrId === 'object') {
      if (lessonOrId.joined || lessonOrId.isJoined || lessonOrId.is_joined ||
          lessonOrId.checkedIn || lessonOrId.isCheckedIn || lessonOrId.hasCheckedIn) return true;
      id = String(lessonOrId.lessonId || lessonOrId.lesson_id || lessonOrId.id || '');
    } else {
      id = String(lessonOrId);
    }
    if (!id || dynamicQrLessons.has(id)) return false;
    const tok = getLessonToken(id);
    return Boolean(tok && tok.lesson_token && tok.checkedIn);
  }

  /* ---------- 原生 / 代理传输 ---------- */
  let cbSeq = 0;
  const cbWait = {};
  window.__yktCB = (id, out) => {
    const fn = cbWait[id];
    if (fn) { delete cbWait[id]; fn(out); }
  };

  async function rawRequest(opts) {
    const payload = JSON.stringify({
      url: opts.url,
      method: opts.method || 'GET',
      headers: opts.headers || {},
      body: opts.body !== undefined ? opts.body : null,
      binary: !!opts.binary,
      multipart: opts.multipart || null,
      timeout: opts.timeout || 20000,
      aiProxy: !!opts.aiProxy
    });
    if (window.HXNative && HXNative.yktRequestAsync) {
      return await new Promise((resolve, reject) => {
        const id = 'yk' + (++cbSeq);
        const timer = setTimeout(() => {
          delete cbWait[id];
          reject(new Error('请求超时'));
        }, (opts.timeout || 20000) + 5000);
        cbWait[id] = out => {
          clearTimeout(timer);
          resolve(typeof out === 'string' ? JSON.parse(out) : out);
        };
        try { HXNative.yktRequestAsync(payload, `window.__yktCB('${id}',`); }
        catch (e) { clearTimeout(timer); delete cbWait[id]; reject(e); }
      });
    }
    const res = await fetch('/ykt_proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      signal: opts.signal
    });
    if (!res.ok) return { status: res.status, body: '', headers: { 'set-cookie': [] } };
    return await res.json();
  }

  /* ---------- 用户资料提取 ---------- */
  function extractProfile(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const d1 = raw.data !== undefined ? raw.data : raw;
    const d = d1 && typeof d1 === 'object' && d1.data !== undefined ? d1.data : d1;
    if (!d || typeof d !== 'object') return null;
    const cands = [d.user_profile, d.user_info, d.user, d.profile, d.userInfo, d.userProfile, d.member, d]
      .filter(x => x && typeof x === 'object');
    let uid = '', name = '', avatar = '', school = '';
    for (const c of cands) {
      if (!uid) {
        const v = c.user_id || c.userId || c.id || c.uid;
        if (v && String(v).trim() && !String(v).startsWith('u_')) uid = String(v).trim();
      }
      if (!name) {
        const v = c.name || c.nickname || c.nick_name || c.real_name || c.realname || c.userName || c.username;
        if (typeof v === 'string' && v.trim() && !/^(雨课堂学员|雨课堂用户|undefined|null)$/.test(v.trim())) {
          name = v.trim();
        }
      }
      if (!avatar) {
        const v = c.avatar || c.avatar_96 || c.avatar_url || c.headimgurl || c.head_img;
        if (typeof v === 'string' && v.trim()) avatar = v.trim().replace(/^http:\/\//i, 'https://');
      }
      if (!school) {
        const v = c.school || c.school_name || c.schoolName || c.university || c.department || c.college;
        if (typeof v === 'string' && v.trim()) school = v.trim();
      }
    }
    return uid || name ? { user_id: uid, name, avatar, school } : null;
  }

  async function fetchProfile(cookie, server) {
    const base = baseUrl(server);
    const headers = {
      ...APP_HEADERS,
      Cookie: cookie,
      Accept: 'application/json, text/plain, */*',
      Referer: base + '/'
    };
    let extra = {};
    let best = null;
    for (const path of ['/v/course_meta/user_info', '/api/v3/user/profile', '/v2/api/web/userinfo']) {
      try {
        const r = await rawRequest({ url: base + path, headers, timeout: 7000 });
        Object.assign(extra, extractSetCookies(r.headers));
        const prof = extractProfile(safeJson(r.body));
        if (prof) {
          best = best ? {
            user_id: best.user_id || prof.user_id,
            name: best.name || prof.name,
            avatar: best.avatar || prof.avatar,
            school: best.school || prof.school
          } : prof;
          if (best.name && best.user_id) break;
        }
      } catch {}
    }
    return { profile: best, extraCookies: extra };
  }

  /* ---------- 1. 微信扫码登录 ---------- */
  async function fetchQrLogin(server) {
    const srv = serverOf(server).id;
    const base = baseUrl(srv);
    const r = await rawRequest({
      url: base + '/api/v3/user/login/pre-info',
      headers: { Accept: 'application/json', Referer: base + '/' },
      timeout: 8000
    });
    const d = safeJson(r.body);
    if (r.status === 200 && Number(d.code) === 0 && d.data) {
      return {
        token: d.data.token || '',
        qrUrl: d.data.qrContent || '',
        qrImage: d.data.qrImage || ''
      };
    }
    throw new Error(d.msg || d.message || '获取二维码失败');
  }

  async function pollQrLogin(token, server, signal) {
    const srv = serverOf(server).id;
    const base = baseUrl(srv);
    const r = await rawRequest({
      url: base + '/api/v3/user/login',
      method: 'POST',
      headers: { ...APP_HEADERS, 'Content-Type': 'application/json', Referer: base + '/' },
      body: { token },
      timeout: 38000,
      signal
    });
    // 原生桥接请求无法中途撤回，切换登录方式后丢弃迟到的结果。
    if (signal?.aborted) return;
    const d = safeJson(r.body);
    if (r.status === 200 && d && d.code !== undefined) {
      const code = Number(d.code);
      if (code === 0) {
        const ckMap = extractSetCookies(r.headers);
        let ck = mergeCookies('', ckMap);
        const bodyProf = extractProfile(d);
        const { profile, extraCookies } = await fetchProfile(ck, srv);
        if (signal?.aborted) return;
        ck = mergeCookies(ck, extraCookies);
        const rawD = d.data || {};
        const uid = (profile && profile.user_id) || (bodyProf && bodyProf.user_id) ||
          String(rawD.user_id || rawD.id || rawD.userId || '') ||
          (ckMap.sessionid ? 'u_' + ckMap.sessionid.slice(0, 8) : 'u_' + Date.now());
        const sess = saveSession({
          user_id: uid,
          name: (profile && profile.name) || (bodyProf && bodyProf.name) || rawD.name || '雨课堂学员',
          avatar: (profile && profile.avatar) || (bodyProf && bodyProf.avatar) || rawD.avatar || '',
          school: (profile && profile.school) || (bodyProf && bodyProf.school) || rawD.school || '',
          server: srv,
          cookie: ck
        });
        return { code: 0, data: sess };
      }
      if (code === 50400) return { code: 50400, message: '二维码已过期' };
      return { code: 50002, message: '等待扫码' };
    }
    return { code: 50002, message: '等待扫码' };
  }

  /* ---------- 2. 腾讯防水墙 + 短信 / 密码登录 ---------- */
  let tcaptchaPromise = null;
  function loadTCaptchaSdk() {
    if (typeof window.TencentCaptcha === 'function') return Promise.resolve();
    if (tcaptchaPromise) return tcaptchaPromise;
    tcaptchaPromise = new Promise((resolve, reject) => {
      const sc = document.createElement('script');
      sc.src = 'https://turing.captcha.qcloud.com/TCaptcha.js';
      sc.onload = () => typeof window.TencentCaptcha === 'function' ? resolve() : reject(new Error('安全验证脚本不可用'));
      sc.onerror = () => { tcaptchaPromise = null; reject(new Error('安全验证加载失败')); };
      document.head.appendChild(sc);
    });
    return tcaptchaPromise;
  }

  async function runTencentCaptcha(appId = TCAPTCHA_APPID) {
    await loadTCaptchaSdk();
    return await new Promise((resolve, reject) => {
      try {
        const cap = new window.TencentCaptcha(String(appId), res => {
          if (res && res.ret === 0) resolve({ ticket: res.ticket || '', randstr: res.randstr || '' });
          else if (res && res.ret === 2) reject(Object.assign(new Error('已取消验证'), { cancelled: true }));
          else reject(new Error((res && res.errMsg) || '安全验证未通过'));
        }, { needFeedBack: false });
        cap.show();
      } catch (e) {
        reject(new Error(e.message || '安全验证调起失败'));
      }
    });
  }

  function saveTempCookie(headers) {
    const ck = extractSetCookies(headers);
    if (!Object.keys(ck).length) return;
    const prev = localStorage.getItem(KEYS.tempCookie) || '';
    try { localStorage.setItem(KEYS.tempCookie, mergeCookies(prev, ck)); } catch {}
  }
  function getTempCookie() {
    try { return localStorage.getItem(KEYS.tempCookie) || ''; } catch { return ''; }
  }
  function clearTempLogin() {
    try { localStorage.removeItem(KEYS.tempCookie); localStorage.removeItem(KEYS.tempCaptcha); } catch {}
  }

  async function sendSmsCode({ phone, ticket = '', rand = '', server }) {
    const srv = serverOf(server).id;
    const base = baseUrl(srv);
    const p = String(phone || '').trim();
    if (ticket && rand) writeJson(KEYS.tempCaptcha, { phone: p, ticket, rand, time: Date.now() });
    try {
      const r = await rawRequest({
        url: base + '/api/v3/user/code/send',
        method: 'POST',
        headers: { ...APP_HEADERS, 'Content-Type': 'application/json', Referer: base + '/' },
        body: { phoneNumber: p, email: '', ticket, rand },
        timeout: 12000
      });
      saveTempCookie(r.headers);
      const d = safeJson(r.body);
      if (r.status === 200 && (Number(d.code) === 0 || Number(d.status_code) === 0 || d.success === true)) {
        return { ok: true, msg: d.msg || '验证码已发送' };
      }
    } catch {}
    const r2 = await rawRequest({
      url: base + '/pc/login/send_sms_login_code/',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Referer: base + '/web' },
      body: { mobile: p, login: true, hcaptcha_token: '', randstr: rand, ticket },
      timeout: 12000
    });
    saveTempCookie(r2.headers);
    const d2 = safeJson(r2.body);
    if (r2.status === 200 && (d2.success === true || Number(d2.code) === 0 || Number(d2.status_code) === 0)) {
      return { ok: true, msg: d2.msg || '验证码已发送' };
    }
    throw new Error(d2.msg || d2.message || '发送验证码失败');
  }

  async function finishAppLogin(r, srv, phoneOrEmail) {
    const d = safeJson(r.body);
    if (r.status !== 200 || !d || Number(d.code) !== 0) {
      throw new Error(d.msg || d.message || '登录失败');
    }
    const ckMap = extractSetCookies(r.headers);
    let ck = mergeCookies(getTempCookie(), ckMap);
    const bodyProf = extractProfile(d);
    const { profile, extraCookies } = await fetchProfile(ck, srv);
    ck = mergeCookies(ck, extraCookies);
    const rawD = d.data || {};
    const uid = (profile && profile.user_id) || (bodyProf && bodyProf.user_id) ||
      String(rawD.user_id || rawD.id || rawD.userId || '') ||
      (ckMap.sessionid ? 'u_' + ckMap.sessionid.slice(0, 8) : 'u_' + Date.now());
    const sess = saveSession({
      user_id: uid,
      name: (profile && profile.name) || (bodyProf && bodyProf.name) || '雨课堂学员',
      avatar: (profile && profile.avatar) || (bodyProf && bodyProf.avatar) || '',
      school: (profile && profile.school) || (bodyProf && bodyProf.school) || '',
      server: srv,
      cookie: ck,
      phone_number: phoneOrEmail
    });
    clearTempLogin();
    return sess;
  }

  async function loginBySms({ phone, code, ticket = '', rand = '', server }) {
    const srv = serverOf(server).id;
    const base = baseUrl(srv);
    const p = String(phone || '').trim();
    const c = String(code || '').trim();
    if (!ticket || !rand) {
      const cap = readJson(KEYS.tempCaptcha, null);
      if (cap && cap.phone === p && Date.now() - (cap.time || 0) < 600000) {
        ticket = cap.ticket || '';
        rand = cap.rand || '';
      }
    }
    const tmpCk = getTempCookie();
    const hVerify = { ...APP_HEADERS, 'Content-Type': 'application/json', Referer: base + '/' };
    if (tmpCk) hVerify.Cookie = tmpCk;
    const vr = await rawRequest({
      url: base + '/api/v3/user/code/verify',
      method: 'POST',
      headers: hVerify,
      body: { phoneNumber: p, email: '', code: c },
      timeout: 10000
    });
    saveTempCookie(vr.headers);
    const vd = safeJson(vr.body);
    if (vr.status !== 200 || (Number(vd.code) !== 0 && Number(vd.status_code) !== 0 && vd.success !== true)) {
      throw new Error(vd.msg || vd.message || '验证码错误');
    }
    const hLogin = { ...APP_HEADERS, 'Content-Type': 'application/json', Referer: base + '/' };
    const ck2 = getTempCookie();
    if (ck2) hLogin.Cookie = ck2;
    const lr = await rawRequest({
      url: base + '/api/v3/user/login/app',
      method: 'POST',
      headers: hLogin,
      body: { type: 3, phoneNumber: p, password: '', email: '', code: c, pushDeviceId: pushDeviceId(), ticket, rand },
      timeout: 15000
    });
    return await finishAppLogin(lr, srv, p);
  }

  async function loginByPassword({ account, password, ticket = '', rand = '', server }) {
    const srv = serverOf(server).id;
    const base = baseUrl(srv);
    const acc = String(account || '').trim();
    const isEmail = acc.includes('@');
    const h = { ...APP_HEADERS, 'Content-Type': 'application/json', Referer: base + '/' };
    const tmpCk = getTempCookie();
    if (tmpCk) h.Cookie = tmpCk;
    const r = await rawRequest({
      url: base + '/api/v3/user/login/app',
      method: 'POST',
      headers: h,
      body: {
        type: isEmail ? 2 : 1,
        phoneNumber: isEmail ? '' : acc,
        password: String(password || ''),
        email: isEmail ? acc : '',
        code: '',
        pushDeviceId: pushDeviceId(),
        ticket,
        rand
      },
      timeout: 15000
    });
    return await finishAppLogin(r, srv, acc);
  }

  async function verifySession() {
    const sess = getSession();
    if (!sess) return { valid: false, data: null };
    const base = baseUrl(sess.server);
    try {
      const r = await rawRequest({
        url: base + '/v/course_meta/user_info',
        headers: { Cookie: sess.cookie, Accept: 'application/json', Referer: base + '/' },
        timeout: 7000
      });
      const d = safeJson(r.body);
      if (isExpiredError(d, r.status)) {
        markSessionExpired('雨课堂登录已过期');
        return { valid: false, data: null };
      }
      if (r.status === 200) {
        const prof = extractProfile(d);
        if (prof && (prof.user_id || prof.name)) {
          const updated = saveSession({ ...sess, ...prof });
          return { valid: true, data: updated };
        }
      }
      return { valid: true, data: sess };
    } catch {
      return { valid: true, data: sess };
    }
  }

  /* ---------- 3. 在授课堂、免扫码进班与动态码进班 ---------- */
  async function getOnLesson(server) {
    const sess = getSession();
    if (!sess) return [];
    const srv = serverOf(server || sess.server).id;
    const base = baseUrl(srv);
    const r = await rawRequest({
      url: base + '/api/v3/classroom/on-lesson',
      headers: { Cookie: sess.cookie, Accept: 'application/json', Referer: base + '/lesson/fullscreen/v3/' },
      timeout: 9000
    });
    if (!sameSession(sess)) throw new Error('雨课堂账号已切换');
    const d = safeJson(r.body);
    if (isExpiredError(d, r.status)) {
      markSessionExpired('雨课堂登录已过期');
      return [];
    }
    if (r.status === 200 && Number(d.code) === 0) {
      const list = (d.data && Array.isArray(d.data.onLessonClassrooms)) ? d.data.onLessonClassrooms : [];
      return list.map(item => {
        const lid = String(item.lessonId || item.lesson_id || item.id || '');
        return {
          ...item,
          lessonId: lid,
          isCheckedIn: isLessonCheckedIn(item),
          requiresDynamicCode: item.requiresDynamicCode === true || dynamicQrLessons.has(lid)
        };
      });
    }
    return [];
  }

  async function getLessonInfo(lessonId, server) {
    const sess = getSession();
    const base = baseUrl(server || (sess && sess.server));
    const headers = { Accept: 'application/json', Referer: base + '/lesson/fullscreen/v3/' + lessonId };
    if (sess && sess.cookie) headers.Cookie = sess.cookie;
    try {
      const r = await rawRequest({
        url: base + '/v/lesson/lesson_info_v2?lesson_id=' + encodeURIComponent(lessonId),
        headers,
        timeout: 8000
      });
      const d = safeJson(r.body);
      const rawList = (d.data && Array.isArray(d.data.presentationList)) ? d.data.presentationList : [];
      const presList = rawList.map(p => ({
        id: String(p.id || p.presentationId || p.presentationID || p.presentation_id || ''),
        title: p.Title || p.title || '课堂课件',
        slide_count: Array.isArray(p.slides) ? p.slides.length : 0
      })).filter(p => p.id);
      return { activePresId: presList[0] ? presList[0].id : '', presList };
    } catch {
      return { activePresId: '', presList: [] };
    }
  }

  async function checkinLesson(lessonId, server) {
    const sess = getSession();
    if (!sess) return { code: 401, message: '请先登录雨课堂' };
    const srv = serverOf(server || sess.server).id;
    const base = baseUrl(srv);
    const ck = parseCookies(sess.cookie);
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Cookie: sess.cookie,
      xtbz: 'ykt',
      'X-Client': 'miniprogram'
    };
    if (ck.csrftoken) headers['x-csrftoken'] = ck.csrftoken;
    if (ck.sessionid) headers.sessionid = ck.sessionid;
    const r = await rawRequest({
      url: base + '/api/v3/lesson/checkin',
      method: 'POST',
      headers,
      body: { source: 91, lessonId: String(lessonId), joinIfNotIn: true },
      timeout: 10000
    });
    if (!sameSession(sess)) return { code: -1, message: '雨课堂账号已切换' };
    const d = safeJson(r.body);
    const code = d.code !== undefined && d.code !== null ? Number(d.code) : -1;
    if (r.status === 200 && code === 0) {
      const bearer = (r.headers && r.headers['set-auth']) || '';
      const lessonToken = (d.data && d.data.lessonToken) || '';
      const identityId = String((d.data && d.data.identityId) || '');
      const { activePresId, presList } = await getLessonInfo(lessonId, srv);
      if (!sameSession(sess)) return { code: -1, message: '雨课堂账号已切换' };
      const info = {
        bearer_token: bearer,
        lesson_token: lessonToken,
        identity_id: identityId,
        lesson_id: String(lessonId),
        active_presentation_id: activePresId,
        presentation_list: presList,
        server: srv
      };
      saveLessonToken(lessonId, info);
      dynamicQrLessons.delete(String(lessonId));
      emit('checkin', { lessonId: String(lessonId) });
      return { code: 0, message: '已进入课堂', data: info };
    }
    const msg = String(d.msg || d.message || '');
    if (code === 50070 || msg.includes('DYNAMIC_QR')) {
      dynamicQrLessons.add(String(lessonId));
      return { code: 50070, message: '该课堂已开启动态二维码签到' };
    }
    if (isExpiredError(d, r.status)) {
      markSessionExpired('雨课堂登录已过期');
      return { code: 50000, message: '登录已过期，请重新登录' };
    }
    return { code: code || -1, message: msg || `进班失败 (${r.status})` };
  }

  function parseDynamicQr(text) {
    const s = String(text || '').trim();
    if (!s || !/yuketang\.cn/i.test(s)) return null;
    return { qrContent: s, server: detectServerFromUrl(s) };
  }

  async function checkinByDynamicQr(qrContent, server) {
    const sess = getSession();
    if (!sess) return { code: 401, message: '请先登录雨课堂' };
    const srv = detectServerFromUrl(qrContent, server || sess.server);
    const base = baseUrl(srv);
    const ck = parseCookies(sess.cookie);
    const headers = {
      'Content-Type': 'application/json',
      Accept: '*/*',
      Cookie: sess.cookie,
      xtbz: 'ykt',
      'X-Client': 'miniprogram',
      'X-UID': String(sess.user_id),
      xweb_xhr: '1'
    };
    if (ck.csrftoken) headers['x-csrftoken'] = ck.csrftoken;
    const vr = await rawRequest({
      url: base + '/api/v3/mini-program/qr-code/verify',
      method: 'POST',
      headers,
      body: { qrContent: String(qrContent).trim(), qrTime: Date.now() },
      timeout: 10000
    });
    const vd = safeJson(vr.body);
    const vc = Number(vd.code);
    if (vr.status !== 200 || vc !== 0) {
      if (vc === 51203) return { code: 51203, message: '动态二维码已过期，请重新扫码' };
      if (isExpiredError(vd, vr.status)) {
        markSessionExpired('登录已过期');
        return { code: 50000, message: '登录已过期，请重新登录' };
      }
      return { code: vc || -1, message: vd.msg || '动态码校验失败' };
    }
    const lessonId = String((vd.data && vd.data.lessonId) || '');
    const ticket = String((vd.data && vd.data.ticket) || '');
    if (!lessonId || !ticket) return { code: -1, message: '二维码缺少课堂票据' };
    const cr = await rawRequest({
      url: base + '/api/v3/lesson/checkin',
      method: 'POST',
      headers,
      body: { source: 1, lessonId, ticket },
      timeout: 10000
    });
    const cd = safeJson(cr.body);
    const cc = Number(cd.code);
    if (cr.status !== 200 || cc !== 0) {
      if (isExpiredError(cd, cr.status)) {
        markSessionExpired('登录已过期');
        return { code: 50000, message: '登录已过期，请重新登录' };
      }
      return { code: cc || -1, message: cd.msg || '扫码签到失败' };
    }
    const bearer = (cr.headers && cr.headers['set-auth']) || '';
    const lessonToken = String((cd.data && cd.data.lessonToken) || '');
    const identityId = String((cd.data && cd.data.identityId) || '');
    const { activePresId, presList } = await getLessonInfo(lessonId, srv);
    const info = {
      bearer_token: bearer,
      lesson_token: lessonToken,
      identity_id: identityId,
      lesson_id: lessonId,
      server: srv,
      active_presentation_id: activePresId,
      presentation_list: presList
    };
    saveLessonToken(lessonId, info);
    dynamicQrLessons.delete(lessonId);
    emit('checkin', { lessonId });
    return { code: 0, message: '扫码签到成功', data: info };
  }

  async function autoCheckinAll(lessons, server) {
    if (!getPrefs().autoCheckin) return lessons;
    const sess = getSession();
    if (!sess || !Array.isArray(lessons) || !lessons.length) return lessons;
    for (const item of lessons) {
      if (!sameSession(sess)) break;
      const lid = String(item.lessonId || item.lesson_id || item.id || '');
      if (!lid) continue;
      if (isLessonCheckedIn(item)) { item.isCheckedIn = true; continue; }
      if (item.requiresDynamicCode || dynamicQrLessons.has(lid)) continue;
      try {
        const res = await checkinLesson(lid, server || sess.server);
        if (res.code === 0) { item.isCheckedIn = true; item.requiresDynamicCode = false; }
        else if (res.code === 50070) { item.isCheckedIn = false; item.requiresDynamicCode = true; }
      } catch {}
    }
    return lessons;
  }

  /* ---------- 4. 课件拉取 ---------- */
  function normalizeSlideUrl(s) {
    const u = String(s || '').trim();
    if (!u) return '';
    if (u.startsWith('//')) return 'https:' + u;
    if (/^https?:\/\//i.test(u)) return u.replace(/^http:\/\//i, 'https://');
    return CDN_BASE + '/' + u.replace(/^\/+/, '');
  }

  function normalizeSlides(list) {
    return (Array.isArray(list) ? list : []).map((sl, idx) => {
      const cover = sl.cover || sl.Cover || sl.cover_url;
      const alt = sl.coverAlt || sl.CoverAlt || sl.cover_alt;
      const direct = [cover, alt].find(url => /^(?:https?:)?\/\//i.test(String(url || '').trim()));
      return {
        ...sl,
        id: String(sl.id || sl.slide_id || idx),
        cover_url: normalizeSlideUrl(direct || cover || alt || sl.thumbnail)
      };
    });
  }

  async function fetchPresentation(presId, lessonId, server, bearerToken) {
    const sess = getSession();
    const srv = serverOf(server || (sess && sess.server)).id;
    let pid = String(presId || '');
    if (!pid && lessonId) {
      const info = await getLessonInfo(lessonId, srv);
      pid = info.activePresId || '';
    }
    if (!pid) return { presentation_id: '', slides: [], title: '课堂课件', empty: true };
    const tok = lessonId ? getLessonToken(lessonId) : null;
    const bearer = bearerToken || (tok && tok.bearer_token) || '';
    const base = baseUrl(srv);
    const headers = { Accept: 'application/json', Referer: base + '/lesson/fullscreen/v3/' };
    if (bearer) headers.Authorization = 'Bearer ' + bearer;
    if (sess && sess.cookie) headers.Cookie = sess.cookie;
    const r = await rawRequest({
      url: base + '/api/v3/lesson/presentation/fetch?presentation_id=' + encodeURIComponent(pid),
      headers,
      timeout: 10000
    });
    const d = safeJson(r.body);
    if (r.status === 200 && Number(d.code) === 0 && d.data) {
      return {
        presentation_id: pid,
        title: d.data.title || d.data.Title || '课堂课件',
        slides: normalizeSlides(d.data.slides)
      };
    }
    return { presentation_id: pid, slides: [], title: '课堂课件', empty: true };
  }

  /* ---------- 5. 答题提交与超时补交 ---------- */
  function hasAnswerValue(v) {
    if (v == null) return false;
    if (typeof v === 'string') return v.trim().length > 0;
    if (Array.isArray(v)) return v.some(x => x != null && String(x).trim().length > 0);
    if (typeof v === 'object') {
      const txt = typeof v.content === 'string' ? v.content.trim() : '';
      const pics = Array.isArray(v.pics) && v.pics.some(p => p && (p.pic || p.thumb));
      return Boolean(txt || pics || (Array.isArray(v.videos) && v.videos.length));
    }
    return Boolean(v);
  }

  async function submitAnswer({ problemId, lessonId, problemType = 1, result, problemDt, retry = false, server, bearerToken }) {
    const sess = getSession();
    const tok = lessonId ? getLessonToken(lessonId) : null;
    const bearer = bearerToken || (tok && tok.bearer_token) || '';
    if (!bearer) return { ok: false, code: -1, message: '缺少课堂会话凭证，请刷新课堂' };
    const srv = serverOf(server || (sess && sess.server)).id;
    const base = baseUrl(srv);
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: 'Bearer ' + bearer,
      Referer: base + '/'
    };
    if (sess && sess.cookie) headers.Cookie = sess.cookie;
    const pType = Number(problemType) || 1;
    const normResult = pType === 5 && typeof result === 'string'
      ? { content: result, pics: [{ pic: '', thumb: '' }], videos: [] }
      : result;
    const dt = problemDt
      ? (Number(problemDt) > 1e10 ? Math.floor(Number(problemDt) / 1000) : Number(problemDt))
      : Math.floor(Date.now() / 1000);

    const parseSubmit = (r, isRetry) => {
      const d = safeJson(r.body);
      const code = d.code !== undefined ? Number(d.code) : -1;
      const rawStr = String(r.body || '');
      const already = code === 50028 || /50028|ALREADY_ANSWERED|已作答|已提交/.test(rawStr);
      if (r.status === 200 && code === 0) {
        return { ok: true, code: 0, message: isRetry ? '补交成功' : '已提交', data: d };
      }
      if (already) {
        return { ok: false, code: 50028, alreadySubmitted: true, message: '该题已在其他端作答', data: d };
      }
      return { ok: false, code, closed: code === 50026 || /50026|CLOSED|FINISHED/.test(rawStr) || r.status === 500, message: d.msg || d.message || '提交失败', data: d };
    };

    const doRetry = async () => {
      const r = await rawRequest({
        url: base + '/api/v3/lesson/problem/retry',
        method: 'POST',
        headers,
        body: { problems: [{ problemId: String(problemId), dt, problemType: pType, result: normResult, retry_times: null }] },
        timeout: 10000
      });
      return parseSubmit(r, true);
    };

    if (retry) {
      if (!getPrefs().allowOvertime) return { ok: false, code: 50026, message: '已截止，请在设置中开启超时补交' };
      return await doRetry();
    }

    const r = await rawRequest({
      url: base + '/api/v3/lesson/problem/answer',
      method: 'POST',
      headers,
      body: { problemId: String(problemId), dt, problemType: pType, result: normResult },
      timeout: 10000
    });
    const out = parseSubmit(r, false);
    if (!out.ok && out.closed && getPrefs().allowOvertime) {
      return await doRetry();
    }
    return out;
  }

  /* ---------- 5b. 课堂实时弹幕发送 ---------- */
  const DANMU_MAX_LEN = 50;
  const DANMU_ERROR_MAP = {
    50000: '课堂凭证已失效，请重新进班',
    50002: '当前课堂不存在或无权发送弹幕',
    50003: '当前课堂不存在或无权发送弹幕',
    50004: '已经下课了',
    50024: '当前暂不支持发送弹幕',
    50025: '发送过于频繁，请稍后再试',
    50027: '未加入该班级',
    50029: '发送过于频繁，请稍后再试',
    50094: '弹幕内容含有不合规用语，请调整文字再次发送',
    60000: '服务异常，请稍后再试',
    60001: '服务异常，请稍后再试',
    60100: '服务异常，请稍后再试',
    60101: '服务异常，请稍后再试'
  };

  function normalizeDanmuText(text) {
    return String(text == null ? '' : text)
      .replace(/(\r\n|\n|\r)/gm, ' ')
      .trim();
  }

  async function sendDanmu({
    lessonId,
    message,
    server,
    bearerToken,
    identityId = '',
    target = '',
    userName = '',
    extra = '',
    fromStart = '50'
  } = {}) {
    const sess = getSession();
    if (!sess) return { ok: false, code: 401, unauthorized: true, message: '请先登录雨课堂' };
    const lid = String(lessonId || '').trim();
    if (!lid) return { ok: false, code: -1, message: '缺少课堂信息' };
    const cleanMsg = normalizeDanmuText(message);
    if (!cleanMsg) return { ok: false, code: -1, message: '请输入弹幕内容' };
    if (cleanMsg.length > DANMU_MAX_LEN) {
      return { ok: false, code: -1, message: `弹幕最多 ${DANMU_MAX_LEN} 字` };
    }
    const tok = getLessonToken(lid);
    const bearer = bearerToken || (tok && tok.bearer_token) || '';
    if (!bearer) {
      return { ok: false, code: 50000, unauthorized: true, message: '缺少课堂会话凭证，请重新进班' };
    }
    const srv = serverOf(server || (tok && tok.server) || sess.server).id;
    const base = baseUrl(srv);
    const ck = parseCookies(sess.cookie);
    const uid = String(identityId || (tok && tok.identity_id) || sess.user_id || '');
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: 'Bearer ' + bearer,
      Cookie: sess.cookie,
      xtbz: 'ykt',
      'X-Client': 'h5',
      Referer: `${base}/lesson/fullscreen/v3/${encodeURIComponent(lid)}`
    };
    if (uid) headers['X-UID'] = uid;
    if (ck.csrftoken) headers['x-csrftoken'] = ck.csrftoken;

    let r;
    try {
      r = await rawRequest({
        url: base + '/api/v3/lesson/danmu/send',
        method: 'POST',
        headers,
        body: {
          lessonId: lid,
          target: String(target || ''),
          userName: String(userName || ''),
          message: cleanMsg,
          extra: String(extra || ''),
          requiredCensor: false,
          wordCloud: true,
          showStatus: true,
          fromStart: String(fromStart || '50')
        },
        timeout: 10000
      });
    } catch (err) {
      return { ok: false, code: 0, message: (err && err.message) || '发送失败，请稍后重试' };
    }

    const nextBearer = (r.headers && r.headers['set-auth']) || '';
    if (nextBearer && tok) {
      saveLessonToken(lid, { ...tok, bearer_token: nextBearer });
    }
    if (!r || r.status === 0) {
      return { ok: false, code: 0, message: (r && r.error) || '网络连接失败，请稍后重试' };
    }
    const d = safeJson(r.body);
    const code = d.code !== undefined && d.code !== null ? Number(d.code) : -1;
    if (r.status === 200 && code === 0) {
      return {
        ok: true,
        code: 0,
        message: '弹幕已发送',
        text: cleanMsg,
        bearerToken: nextBearer || bearer,
        data: d.data !== undefined ? d.data : d
      };
    }
    const rawMsg = String(d.msg || d.message || '').trim();
    if (r.status === 401 || code === 50000) {
      return { ok: false, code: code === 50000 ? 50000 : 401, unauthorized: true, message: DANMU_ERROR_MAP[50000], data: d };
    }
    if (code === 50004) {
      return { ok: false, code, lessonEnded: true, message: DANMU_ERROR_MAP[50004], data: d };
    }
    const mapped = DANMU_ERROR_MAP[code] || rawMsg || (r.status >= 500 ? '发送失败，老师可能未开启弹幕' : `发送失败 (${r.status})`);
    return {
      ok: false,
      code,
      rateLimited: code === 50025 || code === 50029,
      censored: code === 50094,
      message: mapped,
      data: d
    };
  }

  /* ---------- 6. 主观题配图直传七牛云 ---------- */
  async function compressImageToBase64(file) {
    const bmp = await createImageBitmap(file);
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(bmp.width * scale));
    cv.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(bmp, 0, 0, cv.width, cv.height);
    if (bmp.close) bmp.close();
    const dataUrl = cv.toDataURL('image/jpeg', 0.86);
    return dataUrl.split(',')[1] || '';
  }

  async function uploadSubjectiveImage(file, server, lessonId, bearerToken) {
    const sess = getSession();
    const tok = lessonId ? getLessonToken(lessonId) : null;
    const bearer = bearerToken || (tok && tok.bearer_token) || '';
    const srv = serverOf(server || (sess && sess.server)).id;
    const base = baseUrl(srv);
    const ck = parseCookies((sess && sess.cookie) || '');
    const mkHdr = origin => {
      const h = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Referer: origin + '/',
        Origin: origin,
        'X-Requested-With': 'XMLHttpRequest',
        xtbz: 'ykt'
      };
      if (sess && sess.cookie) h.Cookie = sess.cookie;
      if (ck.csrftoken) h['x-csrftoken'] = ck.csrftoken;
      if (ck.sessionid) h.sessionid = ck.sessionid;
      if (bearer) h.Authorization = 'Bearer ' + bearer;
      return h;
    };
    const parseToken = raw => {
      const d = safeJson(raw);
      const inner = d.data && typeof d.data === 'object' ? d.data : d;
      const t = inner.token || inner.uptoken || inner.upload_token || d.token || d.uptoken || '';
      return t ? { token: t, domain: inner.domain || inner.host || CDN_BASE } : null;
    };

    let qn = null;
    const attempts = [
      ['POST', base + '/pc/generate_qiniu_token', base, { bucket_name: 'cms-attachment', expired_time: 3600 }],
      ['GET', base + '/v/course_meta/get_uptoken', base, null],
      ...(base !== 'https://www.yuketang.cn'
        ? [['POST', 'https://www.yuketang.cn/pc/generate_qiniu_token', 'https://www.yuketang.cn', { bucket_name: 'cms-attachment', expired_time: 3600 }]]
        : [])
    ];
    for (const [m, u, org, body] of attempts) {
      try {
        const r = await rawRequest({ url: u, method: m, headers: mkHdr(org), body, timeout: 9000 });
        if (r.status === 200) {
          qn = parseToken(r.body);
          if (qn) break;
        }
      } catch {}
    }
    if (!qn || !qn.token) throw new Error('获取上传凭证失败');
    const b64 = await compressImageToBase64(file);
    const key = `${Date.now()}_${Math.random().toString(36).slice(-6)}.jpg`;
    const up = await rawRequest({
      url: 'https://upload.qiniup.com/',
      method: 'POST',
      multipart: {
        fields: { token: qn.token, key, fname: key },
        fileField: 'file',
        fileName: key,
        fileB64: b64,
        mime: 'image/jpeg'
      },
      timeout: 30000
    });
    const ud = safeJson(up.body);
    if (!ud || !ud.key) throw new Error((ud && ud.error) || '图片上传失败');
    const dom = String(qn.domain || CDN_BASE).replace(/\/+$/, '');
    const pic = `${/^https?:\/\//i.test(dom) ? dom : 'https://' + dom}/${ud.key}`;
    return { pic, thumb: `${pic}?imageView2/2/w/568` };
  }

  /* ---------- 7. 课堂 WebSocket 通道 ---------- */
  let wsSeq = 0;
  const wsHandlers = {};
  window.__yktWsCB = (id, type, data) => {
    const h = wsHandlers[id];
    if (!h) return;
    if (type === 'open') h.onOpen && h.onOpen();
    else if (type === 'message') h.onMessage && h.onMessage(data);
    else if (type === 'error') h.onError && h.onError(data);
    else if (type === 'close') { delete wsHandlers[id]; h.onClose && h.onClose(); }
  };

  async function openLessonSocket(server, { onOpen, onMessage, onError, onClose, signal }) {
    const sess = getSession();
    const srv = serverOf(server || (sess && sess.server)).id;
    const cookie = (sess && sess.cookie) || '';

    if (window.HXNative && HXNative.yktWsOpen) {
      const id = 'ws' + (++wsSeq);
      const socket = {
        send(obj) {
          try { HXNative.yktWsSend(id, typeof obj === 'string' ? obj : JSON.stringify(obj)); } catch {}
        },
        close() {
          delete wsHandlers[id];
          try { HXNative.yktWsClose(id); } catch {}
        }
      };
      wsHandlers[id] = { onOpen: () => onOpen?.(socket), onMessage, onError, onClose };
      try { HXNative.yktWsOpen(id, srv, cookie); }
      catch (err) { delete wsHandlers[id]; throw err; }
      return socket;
    }

    let ticket;
    try {
      const tkRes = await fetch('/ykt_ws_ticket', {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ server: srv, cookie })
      });
      if (tkRes.ok) ticket = (await tkRes.json()).ticket;
    } catch (err) {
      if (signal?.aborted || window.HXDesktop) throw err;
    }
    if (signal?.aborted) throw new Error('已取消连接');
    if (!ticket && window.HXDesktop) throw new Error('课堂连接票据获取失败');

    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.HXDesktop ? `ws://127.0.0.1:${HXDesktop.port}` : `${proto}//${location.host}`;
    const wsUrl = ticket ? `${host}/ykt_ws?ticket=${encodeURIComponent(ticket)}` : `wss://${serverOf(srv).domain}/wsapp/`;
    const ws = new WebSocket(wsUrl);
    const socket = {
      send(obj) {
        if (ws.readyState === 1) {
          ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj));
        }
      },
      close() {
        ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
        try { ws.close(1000, 'normal'); } catch {}
      }
    };
    ws.onopen = () => onOpen?.(socket);
    ws.onmessage = e => onMessage?.(e.data);
    ws.onerror = e => onError?.(e);
    ws.onclose = () => onClose?.();
    return socket;
  }

  /* ---------- 8. 我的课程、签到记录与课堂回放 ---------- */
  function toMs(v) {
    if (!v) return 0;
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return n > 1e12 ? n : n * 1000;
    const p = Date.parse(String(v));
    return Number.isNaN(p) ? 0 : p;
  }
  function fmtTime(v) {
    const ms = toMs(v);
    if (!ms) return '—';
    const d = new Date(ms);
    const p2 = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
  }

  function activityHeaders(sess, base, withJson) {
    const h = {
      ...APP_HEADERS,
      Cookie: sess.cookie,
      'x-app-flow': 'v3',
      version: '1.3.7',
      Referer: base + '/'
    };
    if (sess.user_id) h['x-uid'] = String(sess.user_id);
    if (withJson) h['Content-Type'] = 'application/json';
    return h;
  }

  function sameSession(sess) {
    const current = getSession();
    return !!current && current.user_id === sess.user_id && current.server === sess.server && current.cookie === sess.cookie;
  }

  // 学生端课程、日志和单发课件走 Web v2，课堂报告走 v3。两者返回的错误码不同。
  async function studentGet(path, classroomId = '') {
    const sess = getSession();
    if (!sess || sess.isExpired) throw new Error('请重新登录雨课堂');
    const base = baseUrl(sess.server);
    const headers = path.startsWith('/v2/') ? {
      Cookie: sess.cookie, Accept: 'application/json', xtbz: 'ykt', 'x-client': 'web',
      Referer: base + '/v2/web/' + (classroomId ? 'studentLog/' + encodeURIComponent(classroomId) : 'index')
    } : activityHeaders(sess, base, false);
    if (classroomId) headers['classroom-id'] = String(classroomId);
    const r = await rawRequest({ url: base + path, headers, timeout: 12000 });
    if (!sameSession(sess)) throw new Error('雨课堂账号已切换');
    const d = safeJson(r.body);
    const code = Number(d.errcode ?? d.code ?? 0);
    const message = String(d.errmsg || d.msg || d.message || '');
    if (isExpiredError({ code, message }, r.status)) {
      markSessionExpired('雨课堂登录已过期');
      throw new Error('请重新登录雨课堂');
    }
    if (r.status !== 200 || code !== 0 || d.success === false || !d.data) {
      throw new Error(message || '雨课堂暂时无法读取');
    }
    return d.data;
  }

  async function fetchCourses(archived = false) {
    const path = archived ? '/v2/api/web/classroom_archive?user_id=' + encodeURIComponent(getSession()?.user_id || '')
      : '/v2/api/web/courses/list?identity=2';
    const data = await studentGet(path);
    // 归档中的 courses 是授课班级，学生班级在 classrooms，且用 id 代替 classroom_id。
    const rows = archived ? data.classrooms : data.list;
    if (!Array.isArray(rows)) throw new Error('课程列表格式异常');
    const courses = new Map();
    for (const row of rows) {
      const id = String(row?.classroom_id || row?.classroomId || row?.id || '').trim();
      if (!id || courses.has(id)) continue;
      const name = String(row.course?.name || row.course_name || row.courseName || row.name || '未命名课程').trim();
      const classroom = String(row.name || row.classroom_name || row.classroomName || '').trim();
      courses.set(id, {
        id, name, classroom: classroom !== name ? classroom : '',
        teacher: String(row.teacher?.name || row.teacher_name || row.teacherName ||
          (typeof row.teacher === 'string' ? row.teacher : '')).trim()
      });
    }
    if (rows.length && !courses.size) throw new Error('未能识别课程');
    return [...courses.values()];
  }

  async function fetchCourseLog(classroomId, page = 0) {
    const size = 50;
    const data = await studentGet(`/v2/api/web/logs/learn/${encodeURIComponent(classroomId)}?actype=-1&page=${page}&offset=${size}&sort=-1`, classroomId);
    const rows = data.activities;
    if (!Array.isArray(rows)) throw new Error('课程记录格式异常');
    const items = [];
    for (const row of rows) {
      const type = Number(row?.type);
      if (![14, 3, 2].includes(type)) continue;
      const live = [false, 0, '0'].includes(row.is_finished);
      if (type === 3 && live) continue;
      // id 是日志 ID，不能拿它请求课堂报告。两类资源的 courseware_id 也可能重号。
      const id = String(row.courseware_id || row.coursewareId || row.lesson_id || row.lessonId || '').trim();
      if (!id) continue;
      items.push({
        id, type, title: String(row.title || row.courseware_title || '').trim() || (type === 2 ? '课程课件' : '课堂回放'),
        time: toMs(row.create_time || row.createTime || row.start_time),
        live: type === 14 && live
      });
    }
    const more = data.has_more ?? data.hasMore;
    return { items, hasMore: rows.length > 0 && (more == null ? rows.length >= size : more === true || Number(more) === 1),
      pageKey: rows.map(x => x?.id || x?.courseware_id).join(',') };
  }

  async function fetchCourseware(classroomId, id) {
    const data = await studentGet(`/v2/api/web/cards/detlist/${encodeURIComponent(id)}?classroom_id=${encodeURIComponent(classroomId)}`, classroomId);
    if (!Array.isArray(data.Slides)) throw new Error('课件格式异常');
    return { title: data.Title, slides: normalizeSlides(data.Slides.filter(visibleSlide)), allowCopy: Number(data.allow_copy) !== 0 };
  }

  function visibleSlide(slide) {
    return slide && ![false, 0, '0', 'false'].includes(slide.visible ?? slide.Visible)
      && ![true, 1, '1', 'true'].includes(slide.hidden) && ![true, 1, '1', 'true'].includes(slide.hiddenStatus);
  }

  // 老版课堂（日志 type=3）在课件目录上标注整份和逐页的可见性。
  async function fetchLegacyPpt(classroomId, pres) {
    const data = await studentGet(`/v2/api/web/lessonafter/presentation/${encodeURIComponent(pres.id)}?classroom_id=${encodeURIComponent(classroomId)}`, classroomId);
    if (!Array.isArray(data.slides)) throw new Error('课件格式异常');
    const hidden = new Set(pres.hidden);
    const slides = data.slides.filter(sl => visibleSlide(sl) && sl.Cover && !hidden.has(String(sl.lessonSlideID)));
    return { title: data.title, slides: normalizeSlides(slides), allowCopy: Number(data.allow_copy) !== 0 };
  }

  function presentationsOf(data) {
    const list = new Map();
    for (const rows of [data.presentation, data.presentationIds, data.presentationList]) {
      if (!Array.isArray(rows)) continue;
      for (const row of rows) {
        if (!row) continue;
        const id = String(typeof row === 'object' ? row.presentationId || row.presentationID || row.presentation_id || row.id || '' : row).trim();
        if (!id || list.has(id)) continue;
        list.set(id, { id, title: String(row.title || `课件 ${list.size + 1}`).trim(),
          slideCount: Number(row.totalCount || row.slide_count || 0), problemCount: Number(row.problemCount || 0) });
      }
    }
    return [...list.values()];
  }

  // 未签到也能读取学生可见的课堂信息。仅在节点不提供该接口时兼容旧的个人报告。
  async function fetchReplayInfo(lessonId, legacyClassroomId) {
    if (legacyClassroomId) {
      const rows = await studentGet(`/v2/api/web/lessonafter/${encodeURIComponent(lessonId)}/presentation?classroom_id=${encodeURIComponent(legacyClassroomId)}`, legacyClassroomId);
      if (!Array.isArray(rows)) throw new Error('课件目录格式异常');
      return { presentations: rows.filter(pr => pr?.id && pr.show_presentation !== 'all_not' &&
          (pr.show_presentation !== 'part' || Array.isArray(pr.hide_slides)))
        .map((pr, i) => ({ id: String(pr.id), title: pr.title || `课件 ${i + 1}`,
          hidden: Array.isArray(pr.hide_slides) ? pr.hide_slides.map(String) : [] })) };
    }
    const sess = getSession();
    const query = `?lesson_id=${encodeURIComponent(lessonId)}&front_time=${Date.now()}`;
    let data;
    try {
      data = await studentGet('/api/v3/classroom-report/student/lesson-info' + query);
      if (![data.presentationIds, data.presentation, data.presentationList].some(Array.isArray)) {
        throw new Error('缺少课件目录');
      }
    } catch (e) {
      if (!sess || !sameSession(sess)) throw e;
      data = await studentGet('/api/v3/classroom-report/student/detail' + query);
    }
    return { title: data.lessonName || data.title, presentations: presentationsOf(data) };
  }

  async function fetchRecordings(lessonId) {
    const data = await studentGet(`/api/v3/classroom-report/replay?lesson_id=${encodeURIComponent(lessonId)}&canFakeLive=1`);
    const live = Array.isArray(data.live) ? data.live : [];
    const record = data.record?.length === 1 && data.record[0]?.mp4;
    return live.map((part, i) => {
      if (!visibleSlide(part)) return '';
      const url = String((i === 0 && record) || part.url || '').trim();
      return /^(https:)?\/\//i.test(url) ? normalizeSlideUrl(url) : '';
    }).filter(Boolean);
  }

  // 只保存进度和重新打开所需的标识，不保存带签名的资源地址。
  function getReading() {
    const sess = getSession();
    if (!sess) return [];
    const list = readJson(KEYS.reading, {})[`${sess.user_id}_${sess.server}`];
    return Array.isArray(list) ? list : [];
  }
  function saveReading(entry) {
    const sess = getSession();
    if (!sess) return;
    const data = readJson(KEYS.reading, {});
    data[`${sess.user_id}_${sess.server}`] = [entry, ...getReading().filter(x => x.lessonId !== entry.lessonId)].slice(0, 30);
    writeJson(KEYS.reading, data);
  }

  function getCachedActivities() {
    const sess = getSession();
    if (!sess) return [];
    const all = readJson(KEYS.activities, {});
    const rec = all[`${sess.user_id}_${sess.server}`];
    return rec && Array.isArray(rec.records) ? rec.records : [];
  }

  function getCachedAttendanceMap() {
    const sess = getSession();
    if (!sess) return {};
    const all = readJson(KEYS.attendance, {});
    return all[`${sess.user_id}_${sess.server}`] || {};
  }

  async function fetchActivities({ size = 10, searchAfter = '', server } = {}) {
    const sess = getSession();
    if (!sess) return { code: 401, message: '请先登录雨课堂', records: [], nextCursor: '', hasMore: false };
    const srv = serverOf(server || sess.server).id;
    const base = baseUrl(srv);
    const body = { size, type: [14], beginTime: null, endTime: null };
    if (searchAfter) body.searchAfter = searchAfter;
    const r = await rawRequest({
      url: base + '/api/v3/activities/received/',
      method: 'POST',
      headers: activityHeaders(sess, base, true),
      body,
      timeout: 12000
    });
    if (!sameSession(sess)) throw new Error('雨课堂账号已切换');
    const d = safeJson(r.body);
    if (isExpiredError(d, r.status)) {
      markSessionExpired('登录已过期');
      return { code: 50000, message: '登录已过期', records: [], nextCursor: '', hasMore: false };
    }
    const code = d.code !== undefined ? Number(d.code) : -1;
    if (r.status !== 200 || (d.code != null && code !== 0) || !d.data) {
      return { code: code || r.status, message: d.msg || '获取记录失败', records: [], nextCursor: '', hasMore: false };
    }
    const raw = Array.isArray(d.data) ? d.data
      : Array.isArray(d.data && d.data.records) ? d.data.records
      : Array.isArray(d.data && d.data.list) ? d.data.list : [];
    const records = raw.map((x, idx) => {
      const cType = Number(x.coursewareType ?? x.type ?? 0);
      const lid = String(x.coursewareId ?? x.courseware_id ?? x.lessonId ?? x.lesson_id ?? '').trim();
      const ct = toMs(x.createTime || x.create_time || 0);
      return {
        id: String(x.id || `${cType}_${lid}_${ct}_${idx}`),
        coursewareType: cType,
        lessonId: lid,
        title: String(x.coursewareTitle || x.title || x.lessonName || x.courseName || '未命名课堂').trim(),
        sort: String(x.sort ?? ''),
        courseName: String(x.courseName || '').trim(),
        classroomName: String(x.classroomName || '').trim(),
        teacherName: String(x.teacher || x.teacherName || '').trim(),
        createTime: ct,
        timeText: fmtTime(ct)
      };
    });
    if (!searchAfter) {
      const cache = readJson(KEYS.activities, {});
      cache[`${sess.user_id}_${srv}`] = { records: records.slice(0, 80), updatedAt: Date.now() };
      writeJson(KEYS.activities, cache);
    }
    const lastSort = records.length >= size ? (records[records.length - 1].sort || '') : '';
    return { code: 0, records, nextCursor: lastSort, hasMore: Boolean(lastSort) };
  }

  async function fetchLessonDetail(lessonId, { server, forceRefresh = false } = {}) {
    const sess = getSession();
    const lid = String(lessonId || '').trim();
    if (!lid || !sess) return { code: 401, data: null };
    const cachedMap = getCachedAttendanceMap();
    const cached = cachedMap[lid];
    if (!forceRefresh && cached && (cached.status === 'checked_in' || cached.status === 'not_checked_in')) {
      if (cached.isEnded || (cached.updatedAt && Date.now() - cached.updatedAt < 600000)) {
        return { code: 0, data: cached };
      }
    }
    const srv = serverOf(server || sess.server).id;
    const base = baseUrl(srv);
    const hdr = activityHeaders(sess, base, false);
    let r = await rawRequest({
      url: `${base}/api/v3/classroom-report/student/detail?lesson_id=${encodeURIComponent(lid)}&front_time=${Date.now()}`,
      headers: hdr,
      timeout: 10000
    });
    let d = safeJson(r.body);
    let fallbackInfo = false;
    if (r.status >= 500) {
      const r2 = await rawRequest({
        url: `${base}/api/v3/classroom-report/student/lesson-info?lesson_id=${encodeURIComponent(lid)}&front_time=${Date.now()}`,
        headers: hdr,
        timeout: 10000
      });
      const d2 = safeJson(r2.body);
      if (r2.status === 200 && d2.data) { r = r2; d = d2; fallbackInfo = true; }
    }
    if (r.status !== 200 || !d.data) {
      return {
        code: r.status || -1,
        data: cached || { lessonId: lid, status: isLessonCheckedIn(lid) ? 'checked_in' : 'unknown', presentations: [] }
      };
    }
    const k = d.data;
    const det = !fallbackInfo && k.detail && typeof k.detail === 'object' ? k.detail : {};
    let status = 'unknown';
    if (det.valid === 1 || det.valid === '1' || det.valid === true) status = 'checked_in';
    else if (det.valid != null) status = isLessonCheckedIn(lid) ? 'checked_in' : 'not_checked_in';
    else if (isLessonCheckedIn(lid)) status = 'checked_in';

    const presentations = presentationsOf(k);

    const endMs = toMs(k.end || k.endTime || 0);
    const out = {
      lessonId: String(k.lessonId || lid),
      title: String(k.lessonName || k.title || '').trim(),
      courseName: String(k.courseName || '').trim(),
      classroomName: String(k.classroomName || '').trim(),
      teacherName: String(k.teacherName || '').trim(),
      startTime: toMs(k.start || k.startTime || 0),
      endTime: endMs,
      isEnded: Boolean(endMs > 0 && Date.now() > endMs),
      status,
      checkinTime: toMs(det.checkInTime || 0),
      checkInName: String(det.checkInName || '').trim(),
      presentations,
      updatedAt: Date.now()
    };
    if (status === 'checked_in' || status === 'not_checked_in') {
      const all = readJson(KEYS.attendance, {});
      const key = `${sess.user_id}_${srv}`;
      all[key] = Object.assign({}, all[key], { [lid]: out });
      writeJson(KEYS.attendance, all);
    }
    return { code: 0, data: out };
  }

  async function fetchHistoryPpt(lessonId, presId, server) {
    const sess = getSession();
    if (!sess || !lessonId || !presId) return null;
    if (server && sess.server !== server) return null;
    const data = await studentGet(`/api/v3/classroom-report/student/ppt?lesson_id=${encodeURIComponent(lessonId)}&presentationId=${encodeURIComponent(presId)}`);
    if (!Array.isArray(data.slideList)) return null;
    const slides = normalizeSlides(data.slideList.filter(visibleSlide));
    return { presentation_id: String(presId), title: String(data.title || '').trim(), slides };
  }

  /* ---------- 9. 课件导出高清 PDF（零三方依赖） ---------- */
  function b64ToBytes(b64) {
    const bin = atob(String(b64 || '').replace(/^data:[^;]+;base64,/, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesToB64(bytes) {
    let s = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(s);
  }
  function parseJpegInfo(bytes) {
    if (!bytes || bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) return null;
    let i = 2;
    while (i < bytes.length - 1) {
      if (bytes[i] !== 0xFF) { i++; continue; }
      while (i < bytes.length && bytes[i] === 0xFF) i++;
      if (i >= bytes.length) break;
      const marker = bytes[i++];
      if (marker === 0xD9 || marker === 0xDA) break;
      if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) continue;
      if (i + 2 > bytes.length) break;
      const segLen = (bytes[i] << 8) | bytes[i + 1];
      if (segLen < 2 || i + segLen > bytes.length) break;
      if (marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC && i + 8 <= bytes.length) {
        const height = (bytes[i + 3] << 8) | bytes[i + 4];
        const width = (bytes[i + 5] << 8) | bytes[i + 6];
        const components = bytes[i + 7];
        if (width > 0 && height > 0) return { width, height, components };
      }
      i += segLen;
    }
    return null;
  }
  async function bytesToJpeg(bytes, mime) {
    const direct = parseJpegInfo(bytes);
    if (direct) return { bytes, ...direct };
    const blob = new Blob([bytes], { type: mime || 'image/png' });
    const bmp = await createImageBitmap(blob);
    const w = Math.min(1920, bmp.width || 1280);
    const h = Math.max(1, Math.round(w * (bmp.height || 720) / (bmp.width || 1280)));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    const jpg = b64ToBytes(cv.toDataURL('image/jpeg', 0.9));
    const info = parseJpegInfo(jpg);
    if (!info) throw new Error('图片转码失败');
    return { bytes: jpg, ...info };
  }
  function buildPdfFromJpegs(images) {
    const chunks = [];
    let offset = 0;
    const pushBytes = b => { chunks.push(b); offset += b.length; };
    const pushStr = s => {
      const b = new Uint8Array(s.length);
      for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
      pushBytes(b);
    };
    pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2D, 0x31, 0x2E, 0x34, 0x0A, 0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));
    const count = 2 + 3 * images.length;
    const xref = new Array(count + 1).fill(0);
    xref[1] = offset;
    pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
    const kids = images.map((_, i) => `${3 + 3 * i} 0 R`).join(' ');
    xref[2] = offset;
    pushStr(`2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${images.length} >>\nendobj\n`);
    images.forEach((im, i) => {
      const pg = 3 + 3 * i, ct = 4 + 3 * i, xo = 5 + 3 * i;
      const w = 792, h = Number((w * im.height / im.width).toFixed(2));
      const cs = im.components === 1 ? '/DeviceGray' : im.components === 4 ? '/DeviceCMYK' : '/DeviceRGB';
      xref[pg] = offset;
      pushStr(`${pg} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${xo} 0 R >> >> /Contents ${ct} 0 R >>\nendobj\n`);
      const stream = `q\n${w} 0 0 ${h} 0 0 cm\n/Im0 Do\nQ\n`;
      xref[ct] = offset;
      pushStr(`${ct} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}endstream\nendobj\n`);
      xref[xo] = offset;
      pushStr(`${xo} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`);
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

  async function exportSlidesPdf({ slides = [], title = '雨课堂课件', onProgress, cancelToken = { cancelled: false } }) {
    const urls = slides.map(s => normalizeSlideUrl(s && (s.cover_url || s.cover || s.coverAlt))).filter(Boolean);
    if (!urls.length) throw new Error('暂无可导出的课件页面');
    const total = urls.length;
    const results = new Array(total).fill(null);
    let done = 0, cursor = 0;
    const report = (pct, msg) => onProgress && !cancelToken.cancelled && onProgress({ percent: pct, message: msg });
    report(0, `下载中 0/${total}`);

    const worker = async () => {
      while (!cancelToken.cancelled) {
        const idx = cursor++;
        if (idx >= total) return;
        try {
          const r = await rawRequest({
            url: urls[idx],
            binary: true,
            headers: { Referer: 'https://www.yuketang.cn/' },
            timeout: 25000
          });
          if (r.status >= 200 && r.status < 300 && r.b64) {
            results[idx] = await bytesToJpeg(b64ToBytes(r.b64), r.headers && r.headers['content-type']);
          }
        } catch {}
        done++;
        report(Math.round(done / total * 92), `下载中 ${done}/${total}`);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, total) }, worker));
    if (cancelToken.cancelled) throw Object.assign(new Error('已取消'), { cancelled: true });
    const valid = results.filter(Boolean);
    if (!valid.length) throw new Error('课件图片下载失败');
    report(96, `合成 PDF (${valid.length} 页)`);
    const pdfBytes = buildPdfFromJpegs(valid);
    const safeName = (String(title || '雨课堂课件').replace(/[\\/:*?"<>|\r\n\t]+/g, '_').trim().slice(0, 48) || '雨课堂课件') + '.pdf';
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
    report(100, '完成');
    return { pageCount: valid.length, skipped: total - valid.length, fileName: safeName };
  }

  /* ---------- 10. 习题规范化、选项解析、倒计时与点名检测 ---------- */
  function cleanText(v) {
    if (v == null) return '';
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (Array.isArray(v)) return v.map(cleanText).filter(Boolean).join(' ').trim();
    if (typeof v === 'object') {
      return cleanText(v.value ?? v.Value ?? v.content ?? v.Content ?? v.text ?? v.Text ?? v.body ?? v.Body ?? v.title ?? v.Title ?? '');
    }
    return String(v)
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
      .replace(/\r\n/g, '\n').replace(/[ \t\f\v]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
  }

  function isMeaningfulOption(txt, label) {
    const s = String(txt || '').trim();
    if (!s) return false;
    const l = String(label || '').trim().toUpperCase();
    return !l || !new RegExp(`^选项\\s*${l}$`, 'i').test(s);
  }

  function parseOptionList(raw) {
    if (!raw) return [];
    if (!Array.isArray(raw) && typeof raw === 'object') {
      return Object.entries(raw)
        .filter(([k]) => /^[A-Za-z]$|^\d+$/.test(k.trim()))
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([k, v], i) => ({
          label: /^\d+$/.test(k) ? String.fromCharCode(65 + Number(k)) : k.toUpperCase(),
          content: cleanText(v)
        }));
    }
    if (!Array.isArray(raw)) return [];
    return raw.map((item, idx) => {
      const def = String.fromCharCode(65 + idx);
      if (item == null) return null;
      if (typeof item === 'string') {
        const t = cleanText(item);
        if (!t) return null;
        if (/^[A-J]$/i.test(t)) return { label: t.toUpperCase(), content: '' };
        const m = t.match(/^(?:\(|（)?([A-J])(?:\)|）)?[.．、:：)）\s]+([\s\S]+)$/i);
        return m ? { label: m[1].toUpperCase(), content: m[2].trim() } : { label: def, content: t };
      }
      if (typeof item === 'object') {
        const rawKey = item.key ?? item.Key ?? item.label ?? item.Label ?? item.option ?? item.Option ?? item.letter ?? item.index;
        let label = def;
        if (rawKey != null && String(rawKey).trim() !== '') {
          const s = cleanText(rawKey);
          label = /^\d+$/.test(s) ? String.fromCharCode(65 + (Number(s) < 26 ? Number(s) : idx)) : s;
        }
        let content = cleanText(item.value ?? item.Value ?? item.content ?? item.Content ?? item.text ?? item.Text ?? item.body ?? item.Body ?? '');
        if (label.length === 1 && /^[a-z]$/i.test(label)) label = label.toUpperCase();
        if (content && /^[A-J]$/.test(label)) {
          content = content.replace(new RegExp(`^(?:\\(|（)?${label}(?:\\)|）)?[.．、:：)）]\\s*`, 'i'), '').trim();
        }
        return { label: label || def, content: isMeaningfulOption(content, label) ? content : '' };
      }
      return null;
    }).filter(Boolean);
  }

  function extractOptions(prob, slide, pType) {
    const t = Number(pType || detectProblemType(prob));
    if (![1, 2, 3].includes(t)) return [];
    const srcs = [prob, prob && prob.problemData, prob && prob.problem, slide && slide.problem].filter(x => x && typeof x === 'object');
    const fields = ['options', 'Options', 'bullets', 'Bullets', 'choices', 'Choices', 'items', 'Items'];
    const map = new Map();
    const order = [];
    srcs.forEach(src => fields.forEach(f => {
      parseOptionList(src[f]).forEach(opt => {
        const l = opt.label.toUpperCase();
        if (!map.has(l)) { order.push(l); map.set(l, opt.content); }
        else if (!isMeaningfulOption(map.get(l), l) && isMeaningfulOption(opt.content, l)) map.set(l, opt.content);
      });
    }));
    const list = order.map(l => ({ label: l, content: map.get(l) || '' }));
    return list.length ? list : ['A', 'B', 'C', 'D'].map(label => ({ label, content: '' }));
  }

  function detectProblemType(prob) {
    if (!prob) return 1;
    const inner = prob.problemData || prob.problem || prob.Problem || {};
    const body = String(prob.rawBody || prob.body || prob.Body || inner.body || '');
    const title = String(prob.title || prob.Title || inner.title || '');
    let raw = prob.problemType ?? prob.problemtype ?? prob.problem_type ?? inner.problemType ?? inner.problemtype;
    if (raw == null && prob.type && !['problem', 'embedded_problem', 'slide'].includes(String(prob.type))) raw = prob.type;
    const s = String(raw ?? '').toLowerCase().trim();
    if (raw == 5 || s === 'subjective' || s === 'shortanswer' || /主观|简答/.test(title + body)) return 5;
    if (raw == 4 || s === 'fill' || s === 'fillblank' || /\[填空|【填空|填空/.test(title + body)) return 4;
    if (raw == 2 || s === 'multi' || s === 'multiple' || /多选/.test(title)) return 2;
    if (raw == 3 || s === 'vote' || s === 'polling' || /投票/.test(title)) return 3;
    return Number(raw) || 1;
  }

  function problemTypeLabel(prob) {
    const t = detectProblemType(prob);
    if (t === 1) return '单选题';
    if (t === 2) return '多选题';
    if (t === 3) return isMultipleVote(prob) ? '多选投票' : '投票';
    if (t === 4) return '填空题';
    if (t === 5) return '主观题';
    return '随堂题';
  }

  function voteMaxCount(prob) {
    if (!prob) return 0;
    const inner = prob.problemData || prob.problem || {};
    const v = prob.pollingCount ?? prob.polling_count ?? prob.pollingLimit ?? inner.pollingCount ?? inner.polling_count;
    if (v != null && Number(v) > 1) return Number(v);
    const m = (String(prob.title || '') + ' ' + String(prob.body || '')).match(/最多(?:可)?选\s*(\d+)\s*项/);
    return m ? Number(m[1]) : 0;
  }

  function isMultipleVote(prob) {
    if (!prob || detectProblemType(prob) !== 3) return false;
    if (voteMaxCount(prob) > 1) return true;
    const inner = prob.problemData || prob.problem || {};
    const v = prob.pollingCount ?? prob.polling_count ?? inner.pollingCount;
    if (Number(v) === -1) return true;
    return /多选|多项|可选多项|不定项/.test(String(prob.title || '') + ' ' + String(prob.body || ''));
  }

  function pickLimit(...vals) {
    let sawZero = false;
    for (const v of vals) {
      if (v != null && v !== '') {
        const n = Number(v);
        if (!Number.isNaN(n)) {
          if (n === -1 || n > 0) return n;
          if (n === 0) sawZero = true;
        }
      }
    }
    return sawZero ? 0 : null;
  }

  function fmtCountdown(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  function calcCountdown(item, nowMs = Date.now()) {
    if (!item) return { limit: 0, remaining: 0, isUnlimited: false, isOverdue: false, isClosed: false, formatted: '00:00' };
    const p = item.problemData || item;
    const st = String(p.status ?? item.status ?? '').toLowerCase();
    const closed = Boolean(p.isClosed || item.isClosed || st === 'closed' || st === 'finished');
    const leave = p.leaveTime ?? p.leavetime ?? item.leaveTime ?? item.leavetime;
    if (leave != null && leave !== '' && !Number.isNaN(Number(leave))) {
      const lv = Number(leave);
      if (lv === -1) return { limit: -1, remaining: -1, isUnlimited: true, isOverdue: closed, isClosed: closed, formatted: '不限时' };
      if (lv <= 0 || closed) return { limit: 0, remaining: 0, isUnlimited: false, isOverdue: true, isClosed: true, formatted: '00:00' };
      const rx = Number(p._receivedLocalTime ?? item._receivedLocalTime ?? nowMs);
      const rem = Math.max(0, Math.floor(lv) - Math.max(0, Math.floor((nowMs - rx) / 1000)));
      return { limit: Number(pickLimit(p.limit, item.limit) || lv), remaining: rem, isUnlimited: false, isOverdue: rem <= 0, isClosed: false, formatted: fmtCountdown(rem) };
    }
    const lim = pickLimit(p.limit, p.timelimit, item.limit);
    if (lim === -1) return { limit: -1, remaining: -1, isUnlimited: true, isOverdue: closed, isClosed: closed, formatted: '不限时' };
    if (closed || lim === 0) return { limit: 0, remaining: 0, isUnlimited: false, isOverdue: true, isClosed: true, formatted: '00:00' };
    if (!lim || lim < 0) return { limit: 0, remaining: 0, isUnlimited: false, isOverdue: false, isClosed: false, formatted: '00:00' };
    const rawDt = p.dt ?? p.sendTime ?? item.dt ?? item.timestamp ?? 0;
    const dt = rawDt && Number(rawDt) < 1e10 ? Number(rawDt) * 1000 : Number(rawDt || 0);
    if (!dt) return { limit: lim, remaining: lim, isUnlimited: false, isOverdue: false, isClosed: false, formatted: fmtCountdown(lim) };
    let adjNow = nowMs;
    const srvNow = p.serverNow ?? item.serverNow;
    if (srvNow) {
      adjNow += (Number(srvNow) < 1e10 ? Number(srvNow) * 1000 : Number(srvNow)) - Number(p._receivedLocalTime ?? item._receivedLocalTime ?? nowMs);
    }
    const rem = Math.max(0, lim - Math.max(0, Math.floor((adjNow - dt) / 1000)));
    return { limit: lim, remaining: rem, isUnlimited: false, isOverdue: rem <= 0, isClosed: false, formatted: fmtCountdown(rem) };
  }

  function problemPhase(item, { isPublished, isCompleted, allowOvertime = getPrefs().allowOvertime, nowMs = Date.now() } = {}) {
    const p = (item && item.problemData) || item || {};
    const pub = isPublished !== undefined ? Boolean(isPublished) : (item && item.isPublished !== undefined ? Boolean(item.isPublished) : (item && item.type !== 'embedded_problem'));
    const done = isCompleted !== undefined ? Boolean(isCompleted) : Boolean(item?.isSubmitted || item?.isCompleted ||
      p.isSubmitted || p.isCompleted || p.answered || hasAnswerValue(p.user_answer ?? p.result));
    const cd = calcCountdown(!pub || done ? null : item, nowMs);
    if (done) return { phase: 'completed', countdown: cd, label: '已作答', btnText: '已作答', disabled: true, isRetry: false };
    if (!pub) return { phase: 'unreleased', countdown: cd, label: '未发布', btnText: '未发布', disabled: true, isRetry: false };
    if (cd.isOverdue || cd.isClosed) {
      return allowOvertime
        ? { phase: 'overtime', countdown: cd, label: '可补交', btnText: '补交答案', disabled: false, isRetry: true }
        : { phase: 'closed', countdown: cd, label: '已截止', btnText: '已截止', disabled: true, isRetry: true };
    }
    if (cd.isUnlimited) return { phase: 'unlimited', countdown: cd, label: '不限时', btnText: '提交答案', disabled: false, isRetry: false };
    if (cd.limit > 0 && cd.remaining > 0) return { phase: 'countdown', countdown: cd, label: cd.formatted, btnText: '提交答案', disabled: false, isRetry: false };
    return { phase: 'active', countdown: cd, label: '去作答', btnText: '提交答案', disabled: false, isRetry: false };
  }

  function isSelfRollcall(ev, identityId) {
    if (!ev) return false;
    if (ev.isSelf) return true;
    const sess = getSession();
    const uids = new Set(), names = new Set(), nos = new Set();
    if (identityId) uids.add(String(identityId));
    if (sess) {
      if (sess.user_id) uids.add(String(sess.user_id));
      if (sess.name && sess.name.length >= 2 && sess.name !== '雨课堂学员') names.add(sess.name);
    }
    if (window.Store && Store.state && Store.state.real && Store.state.real.studentId) {
      nos.add(String(Store.state.real.studentId));
    }
    const euid = String(ev.uid || ev.user_id || ev.userid || ev.userId || ev.identityId || '').trim();
    if (euid && uids.has(euid)) return true;
    const hay = [ev.name, ev.title, ev.desc, ev.student_name, ev.user_name, ev.username].filter(Boolean).join(' ');
    for (const n of nos) if (n.length >= 4 && hay.includes(n)) return true;
    for (const n of names) if (hay.includes(n)) return true;
    return false;
  }

  /* ---------- 11. 草稿防丢、课件标记、参考题库与 AI 解析 ---------- */
  function getDraft(problemId) {
    if (!problemId) return null;
    return readJson(KEYS.drafts, {})[String(problemId)] || null;
  }
  function saveDraft(problemId, patch) {
    if (!problemId) return;
    const all = readJson(KEYS.drafts, {});
    all[String(problemId)] = Object.assign({}, all[String(problemId)], patch, { ts: Date.now() });
    const entries = Object.entries(all).sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0)).slice(0, 60);
    writeJson(KEYS.drafts, Object.fromEntries(entries));
  }
  function clearDraft(problemId) {
    if (!problemId) return;
    const all = readJson(KEYS.drafts, {});
    delete all[String(problemId)];
    writeJson(KEYS.drafts, all);
  }

  function slideMarkKey(lessonId) {
    const sess = getSession();
    return sess ? `${sess.user_id}_${sess.server}:${lessonId}` : '';
  }
  function getSlideMarks(lessonId) {
    const key = slideMarkKey(lessonId);
    if (!key) return {};
    const all = readJson(KEYS.marks, {});
    // 旧标记没有账号字段，只在本机单账号时归入对应课堂。
    if (!all[key] && Object.prototype.hasOwnProperty.call(all, lessonId) && getAccounts().length === 1) {
      all[key] = all[lessonId];
      delete all[lessonId];
      writeJson(KEYS.marks, all);
    }
    return all[key] || {};
  }
  function toggleSlideMark(lessonId, pageKey, field) {
    const key = slideMarkKey(lessonId);
    if (!key) return false;
    const lm = getSlideMarks(lessonId);
    const all = readJson(KEYS.marks, {});
    const rec = Object.assign({}, lm[pageKey]);
    rec[field] = !rec[field];
    lm[pageKey] = rec;
    all[key] = lm;
    writeJson(KEYS.marks, all);
    return rec[field];
  }

  function getRefs() {
    const list = readJson(KEYS.refs, []);
    return Array.isArray(list) ? list : [];
  }
  function saveRef(entry) {
    const list = getRefs();
    const normTitle = String(entry.questionText || entry.title || '').replace(/\s+/g, '').toLowerCase();
    const idx = list.findIndex(x =>
      (entry.id && x.id === entry.id) ||
      (entry.problemId && x.problemId && String(x.problemId) === String(entry.problemId)) ||
      (normTitle.length >= 8 && String(x.questionText || x.title || '').replace(/\s+/g, '').toLowerCase() === normTitle)
    );
    const rec = Object.assign(idx >= 0 ? { ...list[idx] } : {}, entry, {
      id: (idx >= 0 ? list[idx].id : '') || entry.id || ('ref_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)),
      createdAt: entry.createdAt || (idx >= 0 ? list[idx].createdAt : new Date().toISOString())
    });
    if (idx >= 0) list.splice(idx, 1);
    list.unshift(rec);
    writeJson(KEYS.refs, list.slice(0, 200));
    return rec;
  }
  function deleteRefs(ids) {
    const set = new Set((Array.isArray(ids) ? ids : [ids]).map(String));
    writeJson(KEYS.refs, getRefs().filter(x => !set.has(String(x.id))));
  }
  function updateRefStandard(id, patch) {
    const list = getRefs().map(x => String(x.id) === String(id) ? { ...x, ...patch, isUserCorrected: true } : x);
    writeJson(KEYS.refs, list);
  }
  function markRefWrong(id, isWrong) {
    const list = getRefs().map(x => {
      if (String(x.id) !== String(id)) return x;
      const wc = Number(x.wrongCount || 0);
      return { ...x, wrongCount: isWrong ? wc + 1 : 0, lastWrong: isWrong ? Date.now() : 0 };
    });
    writeJson(KEYS.refs, list);
  }

  function parseAiJson(raw, pType, options, blankCount) {
    const text = String(raw || '').trim();
    let obj = null;
    const m = text.match(/\{[\s\S]*\}/);
    if (m) { try { obj = JSON.parse(m[0]); } catch {} }
    const validLabels = new Set((options || []).map(o => String(o.label || '').toUpperCase()));
    const out = { options: [], blanks: [], text: '', analysis: String((obj && obj.analysis) || '').trim(), summary: '' };
    if ([1, 2, 3].includes(pType)) {
      let picks = [];
      if (obj && Array.isArray(obj.options)) picks = obj.options.map(x => String(x).trim().toUpperCase());
      else if (obj && typeof obj.options === 'string') picks = obj.options.toUpperCase().match(/[A-J]/g) || [];
      else if (obj && typeof obj.answer === 'string') picks = obj.answer.toUpperCase().match(/[A-J]/g) || [];
      else {
        const mm = text.match(/(?:答案|选项|选择)[:：\s*]*([A-J](?:[\s,，、]*[A-J])*)/i);
        picks = mm ? (mm[1].toUpperCase().match(/[A-J]/g) || []) : ((text.match(/\b([A-F])\b/) || [])[1] ? [text.match(/\b([A-F])\b/)[1]] : []);
      }
      const dedup = [];
      picks.forEach(c => { if ((!validLabels.size || validLabels.has(c)) && !dedup.includes(c)) dedup.push(c); });
      out.options = pType === 1 ? dedup.slice(0, 1) : dedup;
      out.summary = out.options.join('、') || '未识别';
      if (!out.analysis) out.analysis = text.slice(0, 200);
    } else if (pType === 4) {
      let arr = [];
      if (obj && Array.isArray(obj.blanks)) arr = obj.blanks.map(x => String(x ?? '').trim());
      else if (obj && typeof obj.answer === 'string') arr = [obj.answer.trim()];
      else if (text) arr = [text.split('\n')[0].trim()];
      while (arr.length < Math.max(1, blankCount || 1)) arr.push('');
      out.blanks = arr;
      out.summary = arr.filter(Boolean).join('；') || '已生成';
      if (!out.analysis) out.analysis = text.slice(0, 200);
    } else {
      out.text = String((obj && (obj.text || obj.answer)) || text).trim().slice(0, 1000);
      out.summary = out.text.slice(0, 24) || '已生成';
    }
    return out;
  }

  async function askAiReference({ problem, options = [], slideCover = '', problemType = 1, blankCount = 1, mode }) {
    const prefs = getPrefs();
    const base = String(prefs.aiBaseUrl || '').trim().replace(/\/+$/, '');
    const apiKey = String(prefs.aiApiKey || '').trim();
    const model = String(prefs.aiModel || '').trim();
    if (!base || !apiKey || !model) {
      throw Object.assign(new Error('请先配置 AI 接口'), { code: 'NEED_AI_CONFIG' });
    }
    const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
    const refMode = mode || prefs.refMode || 'fast';
    const typeLabel = problemTypeLabel(problem);
    const stem = cleanText((problem && (problem.rawBody || problem.body || problem.title)) || '');
    const optText = [1, 2, 3].includes(problemType) && options.length
      ? '选项：\n' + options.map(o => `${o.label}. ${o.content || '(见图)'}`).join('\n') : '';
    const fmt = [1, 2, 3].includes(problemType)
      ? '{"options":["A"],"analysis":"简明解析"}'
      : problemType === 4
      ? `{"blanks":["第1空"],"analysis":"简明解析"}（共 ${Math.max(1, blankCount)} 空）`
      : '{"text":"参考简答","analysis":"要点"}';
    const prompt = [
      `解答这道【${typeLabel}】${refMode === 'deep' ? '，请严谨推导' : '，简洁直接'}。`,
      stem ? '题干：' + stem : '',
      optText,
      '只输出合法 JSON：' + fmt
    ].filter(Boolean).join('\n');

    let imgDataUrl = '';
    const coverUrl = normalizeSlideUrl(slideCover || (problem && (problem.cover_url || problem.cover)));
    if (coverUrl) {
      try {
        const ir = await rawRequest({ url: coverUrl, binary: true, headers: { Referer: 'https://www.yuketang.cn/' }, timeout: 12000 });
        if (ir.status === 200 && ir.b64) {
          const ct = (ir.headers && ir.headers['content-type']) || 'image/jpeg';
          imgDataUrl = `data:${ct.split(';')[0]};base64,${ir.b64}`;
        }
      } catch {}
    }

    const content = imgDataUrl
      ? [{ type: 'image_url', image_url: { url: imgDataUrl } }, { type: 'text', text: prompt }]
      : prompt;
    const body = {
      model,
      messages: [{ role: 'user', content }],
      temperature: refMode === 'deep' ? 0.2 : 0.1
    };
    const r = await rawRequest({
      url,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body,
      timeout: 45000,
      aiProxy: true
    });
    const d = safeJson(r.body);
    if (r.status < 200 || r.status >= 300) {
      throw new Error((d.error && d.error.message) || d.message || `接口错误 (${r.status})`);
    }
    const reply = (d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content) || '';
    if (!reply) throw new Error('模型未返回内容');
    const parsed = parseAiJson(reply, problemType, options, blankCount);
    const saved = saveRef({
      problemId: String((problem && problem.id) || ''),
      problemType,
      multipleVote: problemType === 3 && isMultipleVote(problem),
      typeLabel,
      title: stem || `${typeLabel}`,
      questionText: stem || `${typeLabel}`,
      options,
      imageUrl: coverUrl,
      selectedOptions: parsed.options,
      blanks: parsed.blanks,
      text: parsed.text,
      summary: parsed.summary,
      analysis: parsed.analysis,
      model
    });
    return { ...parsed, refId: saved.id, model };
  }

  /* ---------- 12. 节点测速 ---------- */
  async function pingServer(id) {
    const srv = serverOf(id);
    const t0 = performance.now();
    try {
      const r = await rawRequest({
        url: 'https://' + srv.domain + '/api/v3/user/login/pre-info',
        headers: { Accept: 'application/json' },
        timeout: 5000
      });
      return { id: srv.id, ok: r.status >= 200 && r.status < 500, ms: Math.round(performance.now() - t0) };
    } catch {
      return { id: srv.id, ok: false, ms: 0 };
    }
  }

  function clearAllData() {
    Object.values(KEYS).forEach(k => { try { localStorage.removeItem(k); } catch {} });
    dynamicQrLessons.clear();
    emit('session', null);
  }

  return {
    SERVERS, KEYS, TCAPTCHA_APPID, safeJson,
    serverOf, baseUrl, activeServer, setActiveServer, detectServerFromUrl,
    subscribe, getPrefs, updatePrefs,
    getSession, getAccounts, saveSession, switchAccount, logoutCurrent, removeAccount, verifySession,
    getLessonToken, saveLessonToken, forgetLessonToken, isLessonCheckedIn, dynamicQrLessons,
    fetchQrLogin, pollQrLogin, runTencentCaptcha, sendSmsCode, loginBySms, loginByPassword,
    getOnLesson, getLessonInfo, checkinLesson, parseDynamicQr, checkinByDynamicQr, autoCheckinAll,
    fetchPresentation, normalizeSlideUrl, normalizeSlides,
    hasAnswerValue, submitAnswer, DANMU_MAX_LEN, normalizeDanmuText, sendDanmu, uploadSubjectiveImage, openLessonSocket,
    fetchActivities, getCachedActivities, fetchLessonDetail, getCachedAttendanceMap, fetchHistoryPpt, fmtTime,
    fetchCourses, fetchCourseLog, fetchCourseware, fetchReplayInfo, fetchLegacyPpt, fetchRecordings, getReading, saveReading,
    exportSlidesPdf,
    cleanText, extractOptions, detectProblemType, problemTypeLabel, voteMaxCount, isMultipleVote,
    pickLimit, calcCountdown, problemPhase, isSelfRollcall,
    getDraft, saveDraft, clearDraft, getSlideMarks, toggleSlideMark,
    getRefs, saveRef, deleteRefs, updateRefStandard, markRefWrong, askAiReference,
    pingServer, clearAllData
  };
})();
