/* =========================================================
 * 数据层：宿舍电费数据的持久化与业务逻辑
 *  - 未绑定：空状态，不展示任何编造数据
 *  - 抄表模式：录入真实电表读数，自动计算每日用量
 *  - 账号模式：慧新易校真实数据 + 在线充值
 * ========================================================= */
(function () {
  'use strict';

  const KEY = 'hfutbox-v1';
  const LEGACY_KEY = 'huixin-dorm-power-v1';

  /* ---------- 工具 ---------- */
  const pad2 = n => String(n).padStart(2, '0');
  const fmtDate = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const todayStr = () => fmtDate(new Date());

  function addDays(str, delta) {
    const [y, m, d] = str.split('-').map(Number);
    const dt = new Date(y, m - 1, d + delta);
    return fmtDate(dt);
  }

  /* ---------- 默认数据（全部为空，未绑定时显示引导而非编造数据） ---------- */
  function defaultState() {
    return {
      version: 2,
      settings: {
        building: '',
        room: '',
        acPrice: 0.60,        // 空调电价 元/度
        lightPrice: 0.52,     // 照明电价 元/度
        lowThreshold: 20,     // 低余额提醒阈值（元）
        mode: 'demo',         // demo(未绑定) | manual | huixin
        roomName: '',
        washerPhone: '',      // 智慧笑联（洗衣机充值 feeitemid=416）绑定手机号
        bathPhone: '',        // 凯路水控（浴室充值 feeitemid=448/445）绑定手机号
        showNext: true, singleDay: false, recentServices: [],
        homeCards: ['agenda','cx','tasks','exam','power','focus'],
        quickbar: [],         // 自定义快捷栏（页面 key，最多 3 个；首页/我的固定）
        monthlyBudget: 0,
        hideBalances: false,
        autoCheckUpdate: true,
        onboardingDone: false, // 首次安装引导完成标记（旧版升级自动置 true）
        cxHomeMigrated: true,  // 学习通首页默认卡片与置顶迁移标记
        theme: 'auto',       // 外观：auto(跟随系统) | light | dark
        pinned: ['elec','ykt','cx','grades','washer']      // 首页置顶应用（act 顺序数组，见 renderHome 的 pinCatalog）
      },
      balances: { ac: null, light: null, room: null },   // 元
      meters: { ac: null, light: null },   // 最近一次电表读数（度）
      days: [],        // [{ date:'2026-09-20', ac: 3.6, light: 1.9, room: 2.1 }]
      readings: [],    // 抄表流水 [{ date, meter, reading }]
      transactions: [], // [{ id, ts, meter:'ac'|'light'|'room', amount, method, balanceAfter }]
      // 慧新易校真实账号（合肥工业大学）
      real: {
        auth: null, authTs: 0,        // 登录令牌
        studentId: '',
        campus: 'hf',                 // hf = 翡翠湖/屯溪路, xc = 宣城
        hf: null,                     // {base, acBuilding, acRoom, lightBuilding, lightRoom, roomName}
        xcBuilding: 5,                // 北1-5号楼 → 1-5, 南6-10号楼 → 6-10
        xcRoom: '',                   // 3 位寝室号
        ends: { light: null, ac: null },  // 宣城表尾号（11/21 照明, 12/22 空调）
        cardOnly: false, cardSyncedAt: 0, pendingCharges: [],
        cardYue: null,                // 校园卡余额
        cardPending: null,            // 校园卡待圈存（getCampusCards.unsettle_amount）
        snaps: [],                    // 电表余额快照 [{date, light, ac, room}]
        payloads: {},                 // 充值下单用的查询数据 {meter: dataObject}
        washer: null,                 // 洗衣账户最近查询 {yue, show, data, ts}
        bath: null,                   // 浴室账户最近查询 {yue, show, data, ts}
        codeCache: {},                // 付款/认证码离线缓存 {paycode|authcode: {account,paytype,expires,barcode,time}}
        paySort: null                 // 付款码排序镜像 {status, list:[{myTitle,myID}]}（服务端 redis 为准）
      },
      scans: [],       // 扫一扫历史 [{ts, text}]（最多 40 条）
      washerDevices: [], // 常用洗衣机 [{deviceNo, tag, name, location, campusName, deviceType, alias, pinned, lastUsed}]
      washerTimer: null  // 进行中洗衣倒计时 {id, deviceNo, label, modeName, orderId, startAt, endAt, mins, notified}
    };
  }

  /* ---------- 读写 ---------- */
  const EXISTING_DATA_KEYS = [
    'portal.e5.meta', 'portal.tt.notes.v1', 'ykt.session.v1', 'ykt.accounts.v1',
    'cx.session.v1', 'cx.accounts.v1',
    'hfutbox-xl-auth', 'huixin-xl-auth', 'campus.tasks.v1', 'campus.focus.v1',
    'campus.countdown.v1', 'campus.gpa.v1'
  ];
  function hasExistingUserData() {
    return EXISTING_DATA_KEYS.some(k => {
      try { return localStorage.getItem(k) != null; } catch { return false; }
    });
  }
  function load() {
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(KEY) || localStorage.getItem(LEGACY_KEY));
    } catch (e) { /* 损坏则重建 */ }
    if (!saved || !saved.settings) {
      const st = defaultState();
      if (hasExistingUserData()) st.settings.onboardingDone = true;
      save(st);
      return st;
    }
    // 版本升级迁移：老用户已有本机数据时不打断进入首次安装引导
    if (saved.settings.onboardingDone === undefined) {
      saved.settings.onboardingDone = true;
    }
    const hadCxHomeMigrated = saved.settings.cxHomeMigrated === true;
    // 版本升级迁移：补齐缺失字段
    const def = defaultState();
    saved.settings = Object.assign({}, def.settings, saved.settings);
    if (!hadCxHomeMigrated) {
      saved.settings.cxHomeMigrated = true;
      if (Array.isArray(saved.settings.homeCards) && !saved.settings.homeCards.includes('cx')) {
        const ai = saved.settings.homeCards.indexOf('agenda');
        saved.settings.homeCards.splice(ai >= 0 ? ai + 1 : 0, 0, 'cx');
      }
      if (Array.isArray(saved.settings.pinned) && saved.settings.pinned.join(',') === 'elec,ykt,grades,washer') {
        saved.settings.pinned = ['elec', 'ykt', 'cx', 'grades', 'washer'];
      }
    }
    saved.balances = Object.assign({}, def.balances, saved.balances);
    saved.meters = Object.assign({}, def.meters, saved.meters);
    saved.real = Object.assign(JSON.parse(JSON.stringify(def.real)), saved.real || {});
    if (!Array.isArray(saved.days)) saved.days = [];
    if (!Array.isArray(saved.readings)) saved.readings = [];
    if (!Array.isArray(saved.transactions)) saved.transactions = [];
    if (!Array.isArray(saved.real.snaps)) saved.real.snaps = [];
    if (!Array.isArray(saved.real.pendingCharges)) saved.real.pendingCharges = [];
    if (!Array.isArray(saved.scans)) saved.scans = [];
    if (!Array.isArray(saved.washerDevices)) saved.washerDevices = [];
    if (saved.washerTimer && typeof saved.washerTimer !== 'object') saved.washerTimer = null;
    saved.days.forEach(d => { if (d.room == null) d.room = 0; });
    // 绑定不完整时回退未绑定状态
    if (saved.settings.mode === 'huixin') {
      const r = saved.real;
      const ok = !!r.studentId && (r.cardOnly === true || (r.campus === 'xc' ? /^\d{3}$/.test(r.xcRoom || '') : !!(r.hf && r.hf.acRoom && r.hf.lightRoom)));
      if (!ok) saved.settings.mode = 'demo';
    }
    // 旧版 demo 可能含样例，真实抄表和解绑后的流水不能随模式切换丢失。
    if (saved.version !== 2 && saved.settings.mode === 'demo' &&
        !saved.days.length && !saved.readings.length && !saved.transactions.length) {
      saved.days = [];
      saved.balances = def.balances;
      saved.meters = def.meters;
    }
    if (saved.settings.mode === 'demo') saved.balances = def.balances;
    saved.version = 2;
    for (const key of ['quickbar', 'pinned', 'homeCards']) {
      saved.settings[key] = [...new Set(Array.isArray(saved.settings[key]) ? saved.settings[key] : [])];
    }
    save(saved);
    return saved;
  }

  function save(st) {
    try { localStorage.setItem(KEY, JSON.stringify(st)); }
    catch { setTimeout(() => window.dispatchEvent(new Event('storage-failed')), 0); }
  }

  /* ---------- Store 单例 ---------- */
  const state = load();

  const Store = {
    get state() { return state; },
    persist() { save(state); },

    /* ----- 基本查询 ----- */
    today() {
      return state.days.find(d => d.date === todayStr()) || null;
    },
    dayList() {
      return state.days.slice().sort((a, b) => a.date < b.date ? -1 : 1);
    },
    // 近 n 天（含今日，缺失的补 0）
    lastNDays(n) {
      const map = new Map(state.days.map(d => [d.date, d]));
      const out = [];
      for (let i = n - 1; i >= 0; i--) {
        const date = addDays(todayStr(), -i);
        const d = map.get(date);
        out.push(d ? { ...d } : { date, ac: 0, light: 0 });
      }
      return out;
    },
    rangeTotal(days) {
      return days.reduce((s, d) => ({
        ac: +(s.ac + d.ac).toFixed(2),
        light: +(s.light + d.light).toFixed(2)
      }), { ac: 0, light: 0 });
    },
    monthTotal() {
      const prefix = todayStr().slice(0, 7);
      const ds = state.days.filter(d => d.date.startsWith(prefix));
      return this.rangeTotal(ds);
    },
    costOf(day) {
      return +(day.ac * state.settings.acPrice + day.light * state.settings.lightPrice).toFixed(2);
    },

    /* ----- 抄表模式：录入读数 -----
     * 每次记录电表示数，与上一次读数相减得到区间用量，写入对应日期。
     * 同一天重复录入会覆盖当天用量（按新读数重新计算差值）。 */
    addReading(meter, reading, dateStr) {
      const date = dateStr || todayStr();
      if (!['ac','light'].includes(meter) || !Number.isFinite(reading) || reading < 0)
        return { ok: false, msg: '读数无效' };
      if (date > todayStr() || addDays(date, 0) !== date) return { ok: false, msg: '日期无效' };
      const records = state.readings.filter(r => r.meter === meter).sort((a,b) => a.date.localeCompare(b.date));
      const prior = records.filter(r => r.date < date).pop();
      const next = records.find(r => r.date > date);
      if (prior && reading < prior.reading) return { ok: false, msg: '不能低于上次读数 ' + prior.reading };
      if (next && reading > next.reading) return { ok: false, msg: '不能高于下次读数 ' + next.reading };
      state.readings = state.readings.filter(r => r.meter !== meter || r.date !== date);
      state.readings.push({ date, meter, reading });
      state.readings.sort((a, b) => a.date.localeCompare(b.date));
      const delta = prior ? +(reading - prior.reading).toFixed(2) : 0;
      const setUsage = (day, value) => {
        let rec = state.days.find(d => d.date === day);
        if (!rec) state.days.push(rec = { date: day, ac: 0, light: 0 });
        const diff = value - (rec[meter] || 0);
        rec[meter] = value;
        return diff;
      };
      let diff = setUsage(date, delta);
      if (next) diff += setUsage(next.date, +(next.reading - reading).toFixed(2));
      const price = meter === 'ac' ? state.settings.acPrice : state.settings.lightPrice;
      if (state.balances[meter] != null)
        state.balances[meter] = Math.max(0, +(state.balances[meter] - diff * price).toFixed(2));
      state.meters[meter] = next ? records[records.length - 1].reading : reading;
      save(state);
      return { ok: true, delta, first: !prior };
    },

    /* 绑定成功后启用真实数据，清除演示历史 */
    startRealHistory() {
      state.days = [];
      state.readings = [];
      state.meters = defaultState().meters;
      state.balances = defaultState().balances;
      state.real.snaps = [];
      state.real.lastSync = 0;
      state.real.units = {};
      state.real.payloads = {};
      state.transactions = [];
      save(state);
      // APK 模式：原生层的快照也一并清空，避免残留旧房间数据
      if (window.HuiXin && HuiXin.resetSnaps) HuiXin.resetSnaps();
    },

    /* ----- 设置 ----- */
    updateSettings(patch) {
      Object.assign(state.settings, patch);
      save(state);
    },

    /* ----- 慧新易校真实账号 ----- */
    real() { return state.real; },
    replaceBinding(patch,same) {
      const old = state.real;
      const account = old.studentId === patch.studentId;
      state.real = Object.assign(account ? {...old} : defaultState().real,patch);
      if (!same) {
        if (window.HXNative && HXNative.clearAuth) HXNative.clearAuth();
        this.startRealHistory();
      }
      state.settings.mode = 'huixin';
      save(state);
    },
    bindReal(patch) {
      Object.assign(state.real, patch);
      state.settings.mode = 'huixin';
      save(state);
    },
    unbindReal() {
      if (window.HXNative && HXNative.clearAuth) HXNative.clearAuth();
      if (window.HuiXin) HuiXin.resetSnaps();
      try { localStorage.removeItem('hfutbox-desktop-low-notify'); } catch {}
      state.real = defaultState().real;
      state.balances = defaultState().balances;
      state.settings.mode = 'demo';
      save(state);
    },
    /* 查询成功后写入快照：余额直接更新，日用量按相邻快照差额折算
     * units: {meter: 'yuan'|'kwh'}，合肥返回剩余电量(度)，宣城返回剩余金额(元) */
    applyRealSnapshot(bal, payloadMap, units) {
      const today = todayStr();
      const r = state.real;
      const lastTs = r.snaps[r.snaps.length - 1]?.ts || 0;
      const snap = { date: today, ts: Math.max(lastTs+1,Date.now()) };
      if (units) r.units = Object.assign(r.units || {}, units);
      if (payloadMap) Object.assign(r.payloads, payloadMap);
      for (const k of Object.keys(bal)) snap[k] = state.balances[k] = +Number(bal[k]).toFixed(2);
      const prev = r.snaps[r.snaps.length - 1];
      // 相同余额不占用历史容量。留住日内充值前后的每段消耗。
      if (prev && prev.date === today && prev.ac === snap.ac && prev.light === snap.light) {
        r.lastSync = snap.ts;
        save(state);
        return;
      }
      r.lastSync = snap.ts;
      r.snaps.push(snap);
      this.rebuildDaysFromSnaps();
      r.snaps = r.snaps.slice(-800);
      save(state);
      if (window.HuiXin && HuiXin.pushSnap) HuiXin.pushSnap(snap);
    },

    /* 拉取原生层（后台定时任务）落下的快照，与本地合并后按日重建用量。
     * 保留日内多个采样点（仅按 时间戳 去重），日用量按相邻快照区间累计。 */
    async pullServerSnaps() {
      if (state.settings.mode !== 'huixin') return false;
      if (!window.HuiXin || !HuiXin.fetchSnaps) return false;
      const account = state.real;
      const server = await HuiXin.fetchSnaps();
      if (account !== state.real) return false;
      if (!Array.isArray(server) || !server.length) return false;
      const seen = new Set();
      const merged = [...(state.real.snaps || []), ...server]
        .filter(s => s && s.date && s.ac != null && s.light != null)
        .map(s => ({ ...s, ts: s.ts || 0 }))
        .filter(s => {
          const k = s.date + '|' + s.ts;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .sort((a, b) => a.date.localeCompare(b.date) || a.ts - b.ts);
      const local = state.real.snaps || [];
      const same = merged.length === local.length && merged.every((s, i) =>
        s.date === local[i].date && s.ts === (local[i].ts || 0));
      if (same || !merged.length) return false;
      state.real.snaps = merged.slice(-800);
      this.rebuildDaysFromSnaps();
      const last = state.real.snaps[state.real.snaps.length - 1];
      state.real.lastSync = Math.max(state.real.lastSync || 0,last.ts);
      ['ac', 'light', 'room'].forEach(k => {
        if (last[k] != null) state.balances[k] = +(+last[k]).toFixed(2);
      });
      save(state);
      return true;
    },

    /* 以快照时间线重建每日用量：相邻快照之间的消耗记到较晚快照所在的日期，
     * 覆盖全天不间断（一天多个快照时逐段累计，不丢区间） */
    rebuildDaysFromSnaps() {
      const r = state.real;
      const unitOf = k => (r.units && r.units[k]) || 'yuan';
      const priceOf = k => k === 'light' ? state.settings.lightPrice : state.settings.acPrice;
      if (r.snaps.length < 2) return;
      // 快照滚动淘汰后，首日只剩部分区间，保留已汇总的历史。
      const byDate = new Map(state.days.map(d => [d.date, d]));
      const rebuilt = new Set();
      for (let i = 1; i < r.snaps.length; i++) {
        const prev = r.snaps[i - 1], cur = r.snaps[i];
        for (const k of ['ac', 'light']) {
          if (prev[k] == null || cur[k] == null) continue;
          const delta = +(prev[k] - cur[k]).toFixed(2);
          if (cur.date > r.snaps[0].date && !rebuilt.has(cur.date)) {
            byDate.delete(cur.date);
            rebuilt.add(cur.date);
          }
          if (!(delta > 0)) continue;
          const add = unitOf(k) === 'kwh' ? +delta.toFixed(2) : +(delta / priceOf(k)).toFixed(2);
          const rec = byDate.get(cur.date) || { date: cur.date, ac: 0, light: 0, room: 0 };
          if (cur.date === r.snaps[0].date) {
            // 首日无前一天基线，仅叠加本次新增的区间，由下方按时间戳去重。
            const stamp = 'until_' + k;
            if (rec[stamp] && cur.ts <= rec[stamp]) continue;
          }
          rec[k] = +((rec[k] || 0) + add).toFixed(2);
          rec['until_' + k] = cur.ts;
          byDate.set(cur.date, rec);
        }
      }
      state.days = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
    },
    addRealTx(meter, amount, balanceAfter, order) {
      if (order && state.transactions.some(t => t.order === order)) return;
      const tx = {
        id: 'tx' + Date.now(), ts: Date.now(), meter, amount, order,
        method: '校园卡', balanceAfter
      };
      state.transactions.unshift(tx);
      save(state);
      return tx;
    },

    /* ----- 付款/认证码离线缓存（官方付款页同款机制：批次码存本地，断网时出示未过期批次） ----- */
    setCodeCache(kind, batch) {
      state.real.codeCache = state.real.codeCache || {};
      state.real.codeCache[kind] = batch;
      save(state);
    },
    getCodeCache(kind) {
      return (state.real.codeCache || {})[kind] || null;
    },
    clearCodeCache() {
      state.real.codeCache = {};
      save(state);
    },

    /* ----- 扫一扫历史 ----- */
    addScan(text) {
      text = String(text || '').trim();
      if (!text) return;
      if (state.scans[0] && state.scans[0].text === text) {
        state.scans[0].ts = Date.now();
      } else {
        state.scans.unshift({ ts: Date.now(), text });
      }
      if (state.scans.length > 40) state.scans = state.scans.slice(0, 40);
      save(state);
    },
    clearScans() {
      state.scans = [];
      save(state);
    },

    /* ----- 常用洗衣机（自动记录扫过的设备，支持收藏置顶与改备注） ----- */
    washerDevices() {
      return (state.washerDevices || []).slice().sort((a, b) =>
        (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.lastUsed || 0) - (a.lastUsed || 0));
    },
    saveWasherDevice(info) {
      const deviceNo = String(info?.deviceNo || '').trim();
      if (!deviceNo) return null;
      const list = Array.isArray(state.washerDevices) ? state.washerDevices : (state.washerDevices = []);
      const idx = list.findIndex(x => x && x.deviceNo === deviceNo);
      const old = idx >= 0 ? list[idx] : null;
      const item = {
        deviceNo,
        tag: info.tag || old?.tag || 'ad',
        name: info.name || old?.name || '',
        location: info.location || old?.location || '',
        campusName: info.campusName || old?.campusName || '',
        deviceType: info.deviceType != null ? Number(info.deviceType) : (old?.deviceType ?? 4),
        alias: old?.alias || '',
        pinned: !!old?.pinned,
        lastUsed: Date.now()
      };
      if (idx >= 0) list[idx] = item;
      else list.unshift(item);
      list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.lastUsed || 0) - (a.lastUsed || 0));
      if (list.length > 12) {
        const pinned = list.filter(x => x.pinned);
        const rest = list.filter(x => !x.pinned).slice(0, Math.max(0, 12 - pinned.length));
        state.washerDevices = [...pinned, ...rest].slice(0, 12);
      }
      save(state);
      return item;
    },
    updateWasherDevice(deviceNo, patch) {
      const list = state.washerDevices || [];
      const item = list.find(x => x && x.deviceNo === deviceNo);
      if (!item || !patch) return null;
      if ('alias' in patch) item.alias = String(patch.alias || '').trim().slice(0, 20);
      if ('pinned' in patch) item.pinned = !!patch.pinned;
      list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.lastUsed || 0) - (a.lastUsed || 0));
      save(state);
      return item;
    },
    removeWasherDevice(deviceNo) {
      state.washerDevices = (state.washerDevices || []).filter(x => x && x.deviceNo !== deviceNo);
      save(state);
    },

    /* ----- 洗衣完成倒计时（结束后保留 30 分钟提示取衣，超时自动归零） ----- */
    getWasherTimer() {
      const t = state.washerTimer;
      if (!t || !Number.isFinite(t.endAt)) return null;
      if (Date.now() - t.endAt > 30 * 60 * 1000) {
        state.washerTimer = null;
        save(state);
        return null;
      }
      return t;
    },
    setWasherTimer(timer) {
      if (!timer || !(Number(timer.endAt) > Date.now())) return null;
      const startAt = Number(timer.startAt) || Date.now();
      const endAt = Number(timer.endAt);
      const mins = Math.max(1, Math.round(Number(timer.mins) || (endAt - startAt) / 60000));
      state.washerTimer = {
        id: String(timer.id || startAt),
        deviceNo: String(timer.deviceNo || ''),
        label: String(timer.label || '洗衣机').trim() || '洗衣机',
        modeName: String(timer.modeName || '').trim(),
        orderId: String(timer.orderId || ''),
        startAt, endAt, mins, notified: false
      };
      save(state);
      return state.washerTimer;
    },
    markWasherTimerNotified() {
      if (state.washerTimer && !state.washerTimer.notified) {
        state.washerTimer.notified = true;
        save(state);
      }
    },
    clearWasherTimer() {
      state.washerTimer = null;
      save(state);
      if (window.HXNative && HXNative.cancelWasherAlarm) {
        try { HXNative.cancelWasherAlarm(); } catch (e) {}
      }
    },

    /* ----- 付款码排序（本地镜像；服务端 redis 为准，见 HuiXin.paySortGet/Set） ----- */
    setPaySort(cfg) {
      state.real.paySort = cfg;
      save(state);
    },

    /* ----- 数据管理 ----- */
    exportCSV() {
      const p = state.settings;
      const rows = [['日期', '空调用电(度)', '空调电费(元)', '照明用电(度)', '照明电费(元)', '整室用电(度)', '整室电费(元)']];
      this.dayList().forEach(d => {
        const acCost = ((d.ac || 0) * p.acPrice).toFixed(2);
        const lCost = ((d.light || 0) * p.lightPrice).toFixed(2);
        const rCost = ((d.room || 0) * (p.acPrice + p.lightPrice) / 2).toFixed(2);
        rows.push([d.date, d.ac || 0, acCost, d.light || 0, lCost, d.room || 0, rCost]);
      });
      rows.push([]);
      rows.push(['交易时间', '充值项目', '金额(元)', '支付方式', '充值后余额(元)']);
      state.transactions.forEach(t => {
        rows.push([new Date(t.ts).toLocaleString('zh-CN'), t.meter === 'ac' ? '空调电费' : (t.meter === 'light' ? '照明电费' : '宿舍电费'), t.amount, t.method, t.balanceAfter]);
      });
      return rows.map(r => r.join(',')).join('\r\n');
    },
    async resetAll() {
      if (window.HXNative && HXNative.clearAuth) HXNative.clearAuth();
      if (window.HuiXin) HuiXin.resetSnaps();
      if (window.HXNative && HXNative.pushTimetable) HXNative.pushTimetable('{"days":[]}');
      if (window.HXNative && HXNative.cancelWasherAlarm) HXNative.cancelWasherAlarm();
      if (window.YKT) YKT.clearAllData();
      if (window.CX) CX.clearAllData();
      if (window.XgUI && XgUI.clearCache) XgUI.clearCache();
      if (window.AppUpdater) AppUpdater.clearCache();
      for (const k of Object.keys(localStorage)) {
        if (k === KEY || k === LEGACY_KEY || ['campus.tasks.v1','campus.focus.v1','campus.countdown.v1','campus.gpa.v1','campus.meals.v1','searchHist','hfutbox-xl-auth','hfutbox-xl-reg','huixin-xl-auth','huixin-xl-reg','hfutbox-desktop-low-notify','__jjwhy'].includes(k) ||
            /^portal\.(e5\.|tt\.|holidays\.|xg\.)/.test(k) || /^(ykt|cx)\./.test(k)) localStorage.removeItem(k);
      }
      if (window.WebVpn && WebVpn.clearSession) {
        await Promise.race([WebVpn.clearSession(), new Promise(r => setTimeout(r, 1200))]).catch(() => {});
      } else if (window.HXNative && HXNative.clearPortal) {
        HXNative.clearPortal();
      } else if (window.HXDesktop && window.chrome?.webview) {
        try { window.chrome.webview.postMessage('clearPortal'); } catch (e) {}
      }
      location.reload();
    }
  };

  window.Store = Store;
  window.fmtDate = fmtDate;
  window.addDays = addDays;
})();
