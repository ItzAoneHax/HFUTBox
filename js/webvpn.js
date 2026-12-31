/* =========================================================
 * 信息门户层：webvpn 会话管理 + 教务/学工/图书馆数据
 *  - PC 网页：经 server.py 的 /webvpn_proxy（HTTPS 上游 + 服务端 cookie jar）
 *  - APK：经 HXNative.wvRequestAsync（原生 WebVpn 同构实现）
 *  - 协议全部来自 2026-09-30 真实抓包（见 memory/huixin-webvpn-portal-api.md）
 * ========================================================= */
(function () {
  'use strict';

  /* webvpn 改写前缀（资源清单经 /user/portal_groups 实测；
   * 尾段 2f367d44300d8db9d6562d 为 .hfut.edu.cn 域名的通用加密尾） */
  const CIPHER = {
    cas: '/http/77726476706e69737468656265737421f3f652d22f367d44300d8db9d6562d',
    e5: '/http-80/77726476706e69737468656265737421faef469034247d1e760e9cb8d6502720ede479',
    stu: '/https/77726476706e69737468656265737421e3e354d22f367d44300d8db9d6562d',
    lib: '/https/77726476706e69737468656265737421fcfe43d22f367d44300d8db9d6562d',
    one: '/https/77726476706e69737468656265737421fff944d22f367d44300d8db9d6562d',
    ehall: '/https/77726476706e69737468656265737421f5ff40902b7e60566b1cc7a99c406d367f'
  };
  const E5_BASE = CIPHER.e5 + '/eams5-student';
  const STU_BASE = CIPHER.stu + '/xsfw/sys/xggzptapp';

  /* ---------- 传输层 ---------- */
  let cbSeq = 0;
  const cbWaiting = {};
  window.__wvCb = (id, out) => {
    const fn = cbWaiting[id];
    if (fn) { delete cbWaiting[id]; fn(out); }
  };

  async function call(payload) {
    if (window.HXNative && HXNative.wvRequestAsync) {
      return new Promise((resolve, reject) => {
        const id = 'wv' + (++cbSeq);
        const timer = setTimeout(() => {
          delete cbWaiting[id];
          reject(new Error('门户请求超时（60s）'));
        }, 60000);
        cbWaiting[id] = out => { clearTimeout(timer); resolve(out); };
        try {
          HXNative.wvRequestAsync(JSON.stringify(payload), `window.__wvCb('${id}',`);
        } catch (e) {
          clearTimeout(timer); delete cbWaiting[id]; reject(e);
        }
      });
    }
    const res = await fetch('/webvpn_proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error('门户连接服务不可用（' + res.status + '）' +
      (window.HXDesktop ? '，请重启工大盒子' : '，请先启动 server.py'));
    return res.json();
  }

  /* ---------- 会话管理 ---------- */
  let loginPromise = null;
  let loginIsQuiet = false;
  let silentFailedKey = '';

  async function check() {
    /* 未登录时 webvpn 将 /user/info 302 到 /login（代理手动逐跳后 url 可见） */
    try {
      const r = await call({ action: 'req', path: '/user/info', maxHops: 4 });
      if (r.error) return { ok: false, error: r.error };
      const info = safeJson(r.body);
      const ok = r.status === 200 && !/\/login(\?|$)/.test(r.url || '') &&
        (info?.success === true || (info?.success == null && !!info?.username));
      if (ok) silentFailedKey = '';
      return { ok, body: ok ? info : null };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  function safeJson(t) {
    try { return JSON.parse(t); } catch (e) { return null; }
  }
  /* HTML 型响应(403/掉应用角色)的错误标记，XGjj._jjCall 据此重放角色链后重试 */
  function staleErr(msg) {
    const e = new Error(msg);
    e.stale = true;
    return e;
  }

  /* 登录（含验证码交互）。UI 钩子由 app.js 注入：
   * WebVpn.hooks.captchaPrompt(b64, refreshFn) -> Promise<code>
   *   refreshFn(): 就地换一张验证码（不关弹层），返回新 b64
   * WebVpn.hooks.passwordPrompt() -> Promise<{user,pwd}|null>
   * quiet=true（启动/后台刷新用）：已保存凭据且可免交互完成（无验证码或端侧 OCR 识别成功）
   * 时自动登录；仅在缺少凭据、需手动输验证码或同一凭据静默失败过时才抛错不弹窗 */
  async function ensureLogin(opts = {}) {
    const quiet = !!opts.quiet;
    if (!quiet) silentFailedKey = '';
    const st0 = opts.credentials ? {} : await check();
    if (st0.ok) return true;
    if (st0.error) throw new Error(st0.error);
    if (loginPromise) {
      if (quiet || !loginIsQuiet) return loginPromise;
      try {
        await loginPromise;
        return true;
      } catch {
        // 静默自动登录未完成（如需要手动输入验证码），当前为交互式请求，继续走人工流程
      }
    }
    const s0 = Store.state.settings;
    const savedUser = opts.credentials?.user || s0.webvpnUser || '';
    const savedPwd = opts.credentials?.pwd || s0.webvpnPwd || '';
    const credKey = `${savedUser}\0${savedPwd}`;
    if (quiet) {
      if (!savedUser || !savedPwd) throw new Error('门户会话已失效，需要重新登录');
      if (silentFailedKey === credKey) throw new Error('门户会话已失效，需要重新登录');
    }
    loginIsQuiet = quiet;
    loginPromise = (async () => {
      try {
        const s = Store.state.settings;
        let user = opts.credentials?.user || s.webvpnUser || (Store.state.real.studentId || '');
        let pwd = opts.credentials?.pwd || s.webvpnPwd || '';
        if (!user || !pwd) {
          if (quiet || !WebVpn.hooks.passwordPrompt) throw new Error('未设置统一认证账号密码');
          const p = await WebVpn.hooks.passwordPrompt();
          if (!p || !p.user || !p.pwd) throw new Error('未设置统一认证账号密码');
          user = p.user; pwd = p.pwd;
        }
        async function getCaptcha() {
          const next = await call({ action: 'captcha' });
          if (next.error) throw new Error(next.error);
          if (!next.captcha && next.requiresCaptcha !== false) throw new Error('未获取到验证码图片');
          return next;
        }
        let cap = await getCaptcha();
        let code = cap.ocr || '';
        if (!code && cap.requiresCaptcha !== false) {
          if (quiet) {
            silentFailedKey = credKey;
            throw new Error('门户会话已失效，需要重新登录');
          }
          if (!WebVpn.hooks.captchaPrompt) throw new Error('验证码组件未就绪');
          code = await WebVpn.hooks.captchaPrompt(cap.captcha, async () => {
            const next = await getCaptcha();
            if (!next.captcha) throw new Error('验证方式已改变，请重新登录');
            cap = next;
            return next.captcha;
          });
        }
        // 拒绝登录也可能是密码、账号状态或网络问题，不自动换图重复提交同一份密码。
        const r = await call({
          action: 'login', username: user, password: pwd,
          execution: cap.execution, challenge: cap.challenge, capcha: code
        });
        if (!r.ok) {
          if (quiet) silentFailedKey = credKey;
          throw new Error(r.error || '统一认证未通过，请核对学号、密码和验证码');
        }
        silentFailedKey = '';
        if (s.webvpnUser && s.webvpnUser!==user) {
          // 学期编号全校通用，账号变更后旧课表不能作为新账号的离线结果。
          e5Cache.meta = null;
          e5Cache.table = {};
          e5Cache.generation++;
          for (const key of Object.keys(localStorage)) {
            if (/^portal\.e5\.(meta$|exams$|table\.|failed\.|grades\.)/.test(key)) localStorage.removeItem(key);
          }
        }
        Store.updateSettings({ webvpnUser: user, webvpnPwd: pwd });
        try { window.dispatchEvent(new CustomEvent('webvpn-login', { detail: { user, quiet } })); } catch {}
        return true;
      } finally {
        loginPromise = null;
        loginIsQuiet = false;
      }
    })();
    return loginPromise;
  }

  async function req(path, opt = {}) {
    await ensureLogin({ quiet: !!opt.quiet });
    const r = await call(Object.assign({ action: 'req', path }, opt));
    if (r.error) throw new Error(r.error);
    return r;
  }

  /* ---------- HTML 解析工具 ---------- */
  function dom(html) {
    return new DOMParser().parseFromString(html, 'text/html');
  }
  /* 页内 var x = JSON.parse('…') 的单引号 JS 串 -> 对象。
   * 真实页面 parse( 与引号间有换行缩进，串内含 \" 与 \\uXXXX 转义 */
  function pageJson(html, varName) {
    const re = new RegExp("var\\s+" + varName + "\\s*=\\s*JSON\\.parse\\(\\s*'((?:[^'\\\\]|\\\\.)*)'\\s*\\)");
    const m = html.match(re);
    if (!m) return null;
    try {
      return JSON.parse(JSON.parse('"' + m[1] + '"'));
    } catch (e) { return null; }
  }
  function pageVar(html, varName) {
    const re = new RegExp("var\\s+" + varName + "\\s*=\\s*(\\d+)");
    const m = html.match(re);
    return m ? +m[1] : null;
  }
  /* 简单表格 -> 二维数组 */
  function tableRows(doc, title) {
    const tables = Array.from(doc.querySelectorAll('table'));
    const tb = tables.find(t => title === undefined || t.textContent.includes(title)) || tables[0];
    if (!tb) return [];
    return Array.from(tb.querySelectorAll('tr')).map(tr =>
      Array.from(tr.querySelectorAll('td,th')).map(td => td.textContent.trim()));
  }

  /* =========================================================
   * 教务系统（EAMS5）
   * ========================================================= */
  const e5Cache = { meta: null, table: {}, generation: 0 };

  /* 课表本地缓存：结构瘦身（room/teacher 展开字段压平），读回时复活成
   * 与在线结构同形，渲染层不感知数据来源 */
  function slimTable(t) {
    return {
      verified: true,
      units: t.units || [],
      weeks: t.weeks || [],
      currentWeek: t.currentWeek || 0,
      scheduleList: (t.scheduleList || []).map(s => ({
        lessonId: s.lessonId, weekday: s.weekday,
        startTime: s.startTime, endTime: s.endTime,
        date: s.date || null, weekIndex: s.weekIndex != null ? +s.weekIndex : null,
        periods: s.periods != null ? s.periods : null,
        personName: s.personName || null, customPlace: s.customPlace || null,
        roomName: (s.room && s.room.nameZh) || null
      })),
      lessonMap: Object.fromEntries(Object.entries(t.lessonMap || {}).map(([k, v]) => [k, {
        courseName: v.courseName || v.nameZh || null,
        courseTypeName: v.courseTypeName || null,
        teachers: (v.teacherAssignmentList || []).map(x => x && x.name).filter(Boolean)
      }])),
      _ts: Date.now()
    };
  }
  function reviveTable(o) {
    // 已同步的空课表仍有学期和节次，离线时考试与本地日程也要能显示。
    if (!o || !Array.isArray(o.scheduleList) ||
        (!o.scheduleList.length && !(o._ts && (o.verified || (Array.isArray(o.weeks) && o.weeks.length))))) return null;
    return {
      units: o.units || [],
      weeks: o.weeks || [],
      currentWeek: o.currentWeek || 0,
      scheduleList: o.scheduleList.map(s => Object.assign({}, s, {
        room: s.roomName ? { nameZh: s.roomName } : null
      })),
      lessonMap: Object.fromEntries(Object.entries(o.lessonMap || {}).map(([k, v]) => [k, {
        courseName: v.courseName, courseTypeName: v.courseTypeName,
        teacherAssignmentList: (v.teachers || []).map(n => ({ name: n }))
      }])),
      _ts: o._ts || 0
    };
  }
  /* 教务会话票据失效时页面返回"登入页面"（200），据此自愈：走一次 SSO 再重试 */
  function looksE5Login(r) {
    if (!r || r.status !== 200) return false;
    const head = (r.body || '').slice(0, 6000);
    return /登入页面|name="username"/.test(head) || /\/eams5-student\/login(\?|$)/.test(r.url || '');
  }

  const E5 = {
    /* 课表元信息（dataId/studentId/学期表），localStorage 持久化。
     * quiet=true：会话失效不弹登录窗，直接抛错（后台校准用） */
    async meta(force, quiet) {
      if (!force && e5Cache.meta) return e5Cache.meta;
      const saved = localStorage.getItem('portal.e5.meta');
      if (!force && saved) {
        try { e5Cache.meta = JSON.parse(saved); return e5Cache.meta; } catch (e) { /* 重新拉取 */ }
      }
      const generation = e5Cache.generation;
      const options = { maxHops: 10, quiet };
      let r = await req(E5_BASE + '/for-std/course-table', options);
      let html = r.body || '';
      let dataId = pageVar(html, 'dataId');
      let studentId = pageVar(html, 'studentId');
      let semesters = pageJson(html, 'semesters');
      if (looksE5Login(r) || !dataId || !Array.isArray(semesters)) {
        /* 首次登录统一认证或教务票据失效时，先经 neusoft-sso 建立教务会话再重试 */
        await req(E5_BASE + '/neusoft-sso/login', options);
        r = await req(E5_BASE + '/for-std/course-table', options);
        html = r.body || '';
        dataId = pageVar(html, 'dataId');
        studentId = pageVar(html, 'studentId');
        semesters = pageJson(html, 'semesters');
      }
      if (!dataId || !Array.isArray(semesters)) throw new Error('课表页解析失败（会话可能已失效）');
      if (generation!==e5Cache.generation) throw new Error('账号已切换，请刷新课表');
      e5Cache.meta = { dataId, studentId, semesters };
      try { localStorage.setItem('portal.e5.meta', JSON.stringify(e5Cache.meta)); } catch (e) { /* 满 */ }
      return e5Cache.meta;
    },

    /* 本地缓存的课表（不发任何请求；无缓存返回 null） */
    cachedTable(semesterId) {
      if (e5Cache.table[semesterId]) return e5Cache.table[semesterId];
      try {
        const t = reviveTable(JSON.parse(localStorage.getItem('portal.e5.table.' + semesterId)));
        if (t) e5Cache.table[semesterId] = t;
        return t;
      } catch (e) { return null; }
    },

    /* 某学期完整课表。默认缓存优先（无请求）；{fresh:true} 强制走网络并回写缓存 */
    async courseTable(semesterId, opts = {}) {
      if (!opts.fresh) {
        const c = this.cachedTable(semesterId);
        if (c) return c;
      }
      const generation = e5Cache.generation;
      const meta = await this.meta(false, !!opts.quiet);
      await ensureLogin({ quiet: !!opts.quiet });
      const raw = (path, opt = {}) => call(Object.assign({ action: 'req', path }, opt));
      const getData = () => raw(E5_BASE + '/for-std/course-table/get-data?bizTypeId=2&semesterId=' +
        semesterId + '&dataId=' + meta.dataId, { maxHops: 10 });
      let ssoRetried = false;
      let data = safeJson((await getData()).body);
      if (!data || !Array.isArray(data.lessonIds)) {
        /* 教务侧票据失效：走一次 SSO 后重试 */
        ssoRetried = true;
        await raw(E5_BASE + '/neusoft-sso/login', { maxHops: 10 });
        data = safeJson((await getData()).body);
      }
      if (!data || !Array.isArray(data.lessonIds)) throw new Error('课表数据获取失败');
      let units = [];
      if (data.timeTableLayoutId) {
        try {
          const ly = await raw(E5_BASE + '/ws/schedule-table/timetable-layout', {
            method: 'POST',
            body: JSON.stringify({ timeTableLayoutId: data.timeTableLayoutId }),
            maxHops: 4
          });
          const lj = safeJson(ly.body);
          units = (lj && lj.result && lj.result.courseUnitList) || [];
        } catch (e) { /* 布局失败回退空表，由数据推导行 */ }
      }
      const fetchDatum = () => raw(E5_BASE + '/ws/schedule-table/datum', {
        method: 'POST',
        body: JSON.stringify({ lessonIds: data.lessonIds, studentId: meta.studentId, weekIndex: '' }),
        maxHops: 4
      });
      let dt = await fetchDatum();
      let dj = safeJson(dt.body);
      if ((!dj?.result || !Array.isArray(dj.result.scheduleList)) && !ssoRetried) {
        await raw(E5_BASE + '/neusoft-sso/login', { maxHops: 10 });
        dt = await fetchDatum();
        dj = safeJson(dt.body);
      }
      const result = dj?.result;
      if (!result || !Array.isArray(result.scheduleList)) throw new Error('课表数据不完整，请稍后重试');
      /* lessonList 为数组：转 id->lesson 映射（courseName 是真实课程名） */
      const lessonMap = {};
      (result.lessonList || []).forEach(l => { lessonMap[l.id] = l; });
      const out = {
        units,
        weeks: data.weekIndices || [],
        currentWeek: +(data.currentWeek || 0),
        lessons: data.lessons || [],
        scheduleList: result.scheduleList || [],
        lessonMap,
        _ts: Date.now()   // 拉取时间：页脚「更新于」与缓存同口径
      };
      if (generation!==e5Cache.generation) throw new Error('账号已切换，请刷新课表');
      e5Cache.table[semesterId] = out;
      try { localStorage.setItem('portal.e5.table.' + semesterId, JSON.stringify(slimTable(out))); } catch (e) { /* 满 */ }
      return out;
    },

    /* 成绩：可查学期列表（仅已出分学期） */
    async gradeSemesters({quiet=false}={}) {
      const options = {maxHops:10,quiet};
      let r = await req(E5_BASE + '/for-std/grade/sheet', options);
      if (looksE5Login(r)) {
        await req(E5_BASE + '/neusoft-sso/login', options);
        r = await req(E5_BASE + '/for-std/grade/sheet', options);
      }
      if (r.status!==200) throw new Error('成绩学期查询失败');
      const html = r.body || '';
      const semesters = pageJson(html, 'semester');
      if (!Array.isArray(semesters)) throw new Error('成绩学期解析失败');
      const dataId = ((r.url||'').match(/semester-index\/(\d+)/) || [])[1] || pageVar(html, 'dataId');
      if (semesters.length && (!dataId || semesters.some(s=>s?.id==null))) throw new Error('成绩学期信息不完整');
      return { dataId, semesters };
    },

    gradeExclusion(c,metric) {
      if (c.pending) return '成绩未出';
      if (!(c.credit>0)) return '无有效学分';
      if (metric==='credits') return '';
      if (!c.hasGp) return '不计绩点';
      if (metric==='avg' && !/^\d+(?:\.\d+)?$/.test(String(c.grade))) return '非数字成绩';
      return '';
    },

    /* 某学期成绩单（HTML 表格解析） */
    async gradeSheet(dataId, semesterId, {quiet=false}={}) {
      const url = E5_BASE + '/for-std/grade/sheet/info/' + dataId + '?semester=' + encodeURIComponent(semesterId);
      const options = {maxHops:10,quiet};
      let r = await req(url, options);
      if (looksE5Login(r)) {
        await req(E5_BASE + '/neusoft-sso/login', options);
        r = await req(url, options);
      }
      if (r.status!==200 || looksE5Login(r)) throw new Error('成绩查询失败，请重新登录或稍后重试');
      const rows = tableRows(dom(r.body || ''), '课程名称');
      const head = rows.shift() || [];
      if (!head.some(v=>v.includes('课程名称'))) throw new Error('未能读取成绩单，请稍后重试');
      const list = rows.filter(r2 => r2.length >= 6).map(r2 => ({
        name: r2[0], code: r2[1], clazz: r2[2],
        credit: parseFloat(r2[3]) || 0, gp: parseFloat(r2[4]) || 0,
        grade: !r2[5] || r2[5] === '--' ? null : r2[5],
        detail: r2[6] && r2[6] !== '--' ? r2[6] : '',
        pending: !r2[5] || r2[5] === '--',
        /* 绩点列为 '--'/空 = 该课不计绩点（不参与均分/绩点统计）；数字 0（挂科）仍有效 */
        hasGp: r2[4] != null && r2[4] !== '--' && !isNaN(parseFloat(r2[4]))
      }));
      /* 加权均分只算数字成绩且有绩点的课；平均绩点只算有绩点的课；
       * 总学分 = 全部已出分课程学分（含不计绩点课） */
      const graded = list.filter(x => !E5.gradeExclusion(x,'credits'));
      const gped = graded.filter(x => !E5.gradeExclusion(x,'gpa'));
      const scored = gped.filter(x => !E5.gradeExclusion(x,'avg'));
      const gw = gped.reduce((a, x) => a + x.credit, 0);
      const sw = scored.reduce((a, x) => a + x.credit, 0);
      const stat = {
        count: graded.length,
        pending: list.filter(x => x.pending).length,
        credits: +graded.reduce((a, x) => a + x.credit, 0).toFixed(1),
        avg: sw ? +(scored.reduce((a, x) => a + parseFloat(x.grade) * x.credit, 0) / sw).toFixed(1) : null,
        gpa: gw ? +(gped.reduce((a, x) => a + x.gp * x.credit, 0) / gw).toFixed(2) : null
      };
      return { list, stat };
    },

    /* 考试安排（当前批次，无学期参数）。
     * 成功后写 localStorage 缓存供课表叠加层秒显；quiet=true 供课表后台拉取（不弹登录） */
    async exams(opts = {}) {
      const generation = e5Cache.generation;
      await req(E5_BASE + '/neusoft-sso/login', { maxHops: 10, quiet: !!opts.quiet });
      const r = await req(E5_BASE + '/for-std/exam-arrange', { maxHops: 10, quiet: !!opts.quiet });
      const rows = tableRows(dom(r.body || ''), '课程名称');
      if (!rows.length || !rows[0].some(col=>col.includes('课程名称')))
        throw new Error('未能读取考试安排，请稍后重试');
      rows.shift();
      const list = rows.filter(r2 => r2.length >= 5).map(r2 => ({
        name: r2[0], time: r2[1], room: r2[2], building: r2[3], campus: r2[4]
      }));
      if (generation!==e5Cache.generation) throw new Error('账号已切换，请刷新考试安排');
      try { localStorage.setItem('portal.e5.exams', JSON.stringify({ ts: Date.now(), list })); } catch (e) { /* 满 */ }
      return list;
    },
    /* 本地缓存的考试安排（不发任何请求；无缓存返回 null，空列表也算有效缓存） */
    cachedExams() {
      try {
        const o = JSON.parse(localStorage.getItem('portal.e5.exams') || 'null');
        return o && Array.isArray(o.list) ? o.list : null;
      } catch (e) { return null; }
    }
  };

  /* =========================================================
   * 学工系统（正方 xsfw）
   * 两种请求包装并存（2026-09-30 从 xgjsutil.js 源码实锤）：
   *  - pubWork 系列（emap 标准）：表单字段 requestParamStr=<JSON>
   *  - xszm 卡片系列（XGJSUTIL.convertParam）：表单字段 data=<JSON>
   * 卡片接口路径（相对 ROOT_PATH=/xsfw/sys/xggzptapp）：
   *  /modules/tz/getTz.do（通知）、/modules/pubWork/getMsgList.do（消息，
   *  参数 pageNumber/pageSize）、/modules/xszm/getCyfw.do（常用服务）、
   *  /modules/xszm/getFzxx.do（分组）、/modules/xszm/getFxYy.do（应用）
   * ========================================================= */
  const XG = {
    async userInfo() {
      const r = await req(STU_BASE + '/modules/pubWork/getUserInfo.do', {
        method: 'POST',
        form: { requestParamStr: '{}' },
        maxHops: 10
      });
      const j = safeJson(r.body);
      if (j && j.code === '0' && j.data) return j.data;
      throw new Error('学工用户信息获取失败');
    },
    async photo(userId) {
      try {
        const r = await call({
          action: 'req', binary: true, maxHops: 6,
          path: STU_BASE + '/modules/pubWork/getUserPhoto.do?USERID=' + encodeURIComponent(userId)
        });
        if (r.status === 200 && r.b64 && r.b64.length > 200) return 'data:image/jpeg;base64,' + r.b64;
      } catch (e) { /* 头像可选 */ }
      return null;
    },
    /* xszm 卡片系列：data=<JSON> 表单字段；成功判据 code==0，querySyncAuto 语义返回 data 字段 */
    async _post(path, obj) {
      const r = await req(STU_BASE + path, {
        method: 'POST',
        form: { data: JSON.stringify(obj || {}) },
        maxHops: 10
      });
      const j = safeJson(r.body);
      if (!j) throw new Error('学工接口返回异常');
      if (j.code == 0 || j.code === '0') return j.data != null ? j.data : j;
      if (j.code == 404) throw new Error('该接口未对你开放');
      throw new Error(j.msg || j.description || '学工接口调用失败');
    },
    notices() { return this._post('/modules/tz/getTz.do', { PAGENUM: 1, PAGESIZE: 6 }); },
    messages() { return this._post('/modules/pubWork/getMsgList.do', { pageNumber: 1, pageSize: 6 }); },
    cyfw() { return this._post('/modules/xszm/getCyfw.do', {}); },
    groups() { return this._post('/modules/xszm/getFzxx.do', {}); },
    apps(fzdm, pageSize, pageNum) {
      return this._post('/modules/xszm/getFxYy.do',
        { FZDM: fzdm || 'SCYY', pageSize: pageSize || 16, pageNum: pageNum || 1 });
    },

    /* ---- 节假日离返校（jjrlfxapp，wisedu commoncall 协议，2026-09-30 真数据实锤）----
     * callQuery: POST /commoncall/callQuery/{model}-DATAMODEL-QUERY.do
     *            表单 requestParams/actionType=DATAMODEL/actionName/dataModelAction=QUERY
     * 结果 resultCode=='00000'，查询数据在 data 数组
     * 【2026-10-01】jjrlfxapp 启用应用功能授权(funauthapp)：会话未设应用角色时全部 .do 返回 403，
     * 须先走官方壳角色链 getAppConfig(HEADER.dropMenu)→changeAppRole→setXgCommonAppRole */
    JJ_BASE: CIPHER.stu + '/xsfw/sys/jjrlfxapp',
    JJ_APPID: '4646764215281018',
    _jjRoleReady: null,
    async _jjRole() {
      if (!this._jjRoleReady) {
        this._jjRoleReady = (async () => {
          const g = await req(CIPHER.stu + '/xsfw/sys/swpubapp/indexmenu/getAppConfig.do', {
            method: 'POST',
            form: { appId: this.JJ_APPID, appName: 'jjrlfxapp' }, maxHops: 10
          });
          const gj = safeJson(g.body);
          const role = gj && gj.HEADER && Array.isArray(gj.HEADER.dropMenu) && gj.HEADER.dropMenu[0];
          if (!role || !role.id) throw new Error('学工应用角色获取失败');
          await req(CIPHER.stu + '/xsfw/sys/funauthapp/api/changeAppRole/jjrlfxapp/' + role.id + '.do',
            { method: 'POST', maxHops: 10 });
          await req(CIPHER.stu + '/xsfw/sys/swpubapp/userinfo/setXgCommonAppRole.do', {
            method: 'POST',
            form: { requestParamStr: JSON.stringify({ ROLEID: role.id }) }, maxHops: 10
          });
        })().catch(e => { this._jjRoleReady = null; throw e; });
      }
      return this._jjRoleReady;
    },
    /* 先建角色链再调用；HTML 型响应(403/会话重建掉角色)标记 stale，重放角色链一次后重试 */
    async _jjCall(fn) {
      await this._jjRole();
      try {
        return await fn();
      } catch (e) {
        if (!e.stale) throw e;
        this._jjRoleReady = null;
        await this._jjRole();
        return fn();
      }
    },
    async _cq(model, params) {
      return this._jjCall(async () => {
        const r = await req(this.JJ_BASE + '/commoncall/callQuery/' + model + '-DATAMODEL-QUERY.do', {
          method: 'POST',
          form: {
            requestParams: JSON.stringify(params || {}),
            actionType: 'DATAMODEL', actionName: model, dataModelAction: 'QUERY'
          },
          maxHops: 10
        });
        const j = safeJson(r.body);
        if (!j) throw staleErr('节假日查询失败');
        if (j.resultCode !== '00000') throw new Error(j.msg || '节假日查询失败');
        return j.data || [];
      });
    },
    /* 当前启用的节假日设置（JJRMC/JJRDM/JJRKSRQ/JJRJSRQ/DJKSRQ/DJJSRQ/XN） */
    jjSettings() { return this._cq('T_JJR_SZ', { SFSY: 1 }); },
    /* 我的登记历史：POST /modules/register/xsdjlsjlbg.do → datas.xsdjlsjlbg.rows */
    async jjHistory() {
      return this._jjCall(async () => {
        const r = await req(this.JJ_BASE + '/modules/register/xsdjlsjlbg.do', {
          method: 'POST', form: { pageSize: '50' }, maxHops: 10
        });
        const j = safeJson(r.body);
        if (!j) throw staleErr('登记历史获取失败');
        const rows = j.datas && j.datas.xsdjlsjlbg && j.datas.xsdjlsjlbg.rows;
        if (!Array.isArray(rows)) throw new Error('登记历史获取失败');
        return rows;
      });
    },
    /* 申请详情：POST /modules/apply/getCurStuApply.do（data= 包装）
     * → data.DATA(主表 SHZT/SFTH/THYJ/SHYJ/LXRQ/YJFXRQ) + SZOBJ(设置) + MXDATA(去向明细) */
    async jjDetail(wid) {
      return this._jjCall(async () => {
        const r = await req(this.JJ_BASE + '/modules/apply/getCurStuApply.do', {
          method: 'POST',
          form: { data: JSON.stringify({ WID: wid }) },
          maxHops: 10
        });
        const j = safeJson(r.body);
        if (!j) throw staleErr('申请详情获取失败');
        if (j.code !== '0' || !j.data) throw new Error('申请详情获取失败');
        return j.data;
      });
    }
  };

  /* =========================================================
   * 图书馆（汇文 SPA）：物理借阅分块学校侧未部署、
   * /svc 检索接口需站内 token —— v1 以官方门户页（webvpn 会话）承载
   * ========================================================= */
  const LIB = {
    home() { return CIPHER.lib + '/portal'; },
    myBorrow() { return CIPHER.lib + '/portal/portal/myBorrow'; }
  };

  async function clearSession() {
    silentFailedKey = '';
    if (window.HXNative && HXNative.clearPortal) {
      try { HXNative.clearPortal(); } catch (e) {}
    } else {
      try { await call({ action: 'clear' }); } catch (e) {}
    }
    if (window.HXDesktop && window.chrome?.webview) {
      try { window.chrome.webview.postMessage('clearPortal'); } catch (e) {}
    }
  }

  window.WebVpn = {
    CIPHER, E5_BASE, STU_BASE,
    hooks: {},
    call, check, ensureLogin, req, clearSession,
    E5, XG, LIB,
    async logout() {
      Store.updateSettings({ webvpnPwd: '' });
      if (window.XgUI && XgUI.clearCache) XgUI.clearCache();
      await clearSession();
    }
  };
})();
