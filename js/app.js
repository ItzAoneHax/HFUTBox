/* =========================================================
 * 应用主体：路由、页面渲染与交互
 *  - 数据源：账号绑定（真实数据）/ 手动抄表；未绑定时显示引导，不展示编造数据
 * ========================================================= */
(function () {
  'use strict';

  /* 版本号唯一出处：改这里，build_apk.py 会解析后注入 APK 的 versionCode/Name */
  const APP_VERSION = '4.4.6';
  const APP_VERSION_CODE = 88;

  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const st = () => Store.state;
  const money = v => v.toFixed(2);

  /* ---------- 图标库 ---------- */
  const I = window.CampusIcons;

  /* ---------- 电表模型：三个校区均为 照明+空调 双表 ---------- */
  function isReal() {
    return st().settings.mode === 'huixin' && !!st().real.studentId;
  }
  function hasRoom() {
    const r = st().real;
    return isReal() && !r.cardOnly &&
      (r.campus === 'xc' ? /^\d{3}$/.test(r.xcRoom || '') : !!(r.hf && r.hf.acRoom && r.hf.lightRoom));
  }
  function campusName() {
    return st().real.campus === 'xc' ? '宣城校区' : '合肥校区（翡翠湖 / 屯溪路）';
  }
  function meters() {
    return [
      { key: 'light', name: '照明用电', icon: I.bulb, color: '#1FA94D' },
      { key: 'ac', name: '空调用电', icon: I.snow, color: '#F58A07' }
    ];
  }
  const meterName = k => (meters().find(m => m.key === k) || {}).name || k;
  const METER_UI = {
    light: { name: '照明用电', icon: I.bulb, color: '#1FA94D' },
    ac: { name: '空调用电', icon: I.snow, color: '#F58A07' },
    room: { name: '宿舍电费', icon: I.zap, color: '#2E6BE8' }
  };
  const meterInfo = k => METER_UI[k] || METER_UI.room;

  /* ---------- Toast（支持可选操作按钮，如撤销） ---------- */
  let toastTimer;
  function toast(msg, ok = true, action = null) {
    const t = $('#toast');
    t.innerHTML = (ok
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="#34C759" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12.5l5 5L19.5 7"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="#FF3B30" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="12" r="9" stroke-linejoin="round"/><path d="M12 7.5v5.5M12 16.4v.2"/></svg>')
      + `<span>${escHtml(msg)}</span>`
      + (action ? `<button class="toast-act" id="toastAct">${escHtml(action.label)}</button>` : '');
    if (action) {
      t.querySelector('#toastAct').onclick = () => {
        t.classList.remove('show');
        clearTimeout(toastTimer);
        action.fn();
      };
    }
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), action ? 4000 : 2600);
  }

  function skeletonHtml(rows = 3) {
    return `<div class="skel-stack" aria-busy="true" aria-label="加载中">${Array.from({ length: rows }, (_, i) =>
      `<div class="skel-row"><i class="skel-ico"></i><span class="skel-lines"><b style="width:${62 - (i % 3) * 11}%"></b><em style="width:${42 + (i % 2) * 14}%"></em></span></div>`
    ).join('')}</div>`;
  }

  /* ---------- 弹层 ---------- */
  window.addEventListener('storage-failed', () => toast('本机存储空间不足或不可用，修改未保存',false));
  const systemMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const reducedMotion = {
    get matches() {
      const m = st().settings.motion;
      return m === 'reduce' || (m !== 'on' && systemMotion.matches);
    }
  };
  const desktopBridge = () => (window.HXDesktop && window.chrome?.webview) || null;
  function desktopPost(payload) {
    const b = desktopBridge();
    if (!b) return false;
    try { b.postMessage(typeof payload === 'string' ? payload : JSON.stringify(payload)); return true; }
    catch { return false; }
  }
  function desktopNotify(title, body) {
    if (!window.HXDesktop) return false;
    return desktopPost({ cmd: 'notify', title: String(title || '工大盒子'), body: String(body || '') });
  }
  function checkDesktopLowPower() {
    if (!window.HXDesktop || !hasRoom()) return;
    const s = st(), r = s.real, th = Number(s.settings.lowThreshold || 0);
    if (!(th > 0)) return;
    const yuan = k => {
      const v = s.balances[k];
      if (v == null) return null;
      return ((r.units && r.units[k]) || 'yuan') === 'kwh'
        ? +(v * (k === 'light' ? s.settings.lightPrice : s.settings.acPrice)).toFixed(2) : +v;
    };
    const ac = yuan('ac'), lt = yuan('light');
    const acLow = ac != null && ac < th, ltLow = lt != null && lt < th;
    const key = 'hfutbox-desktop-low-notify';
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch {}
    if (!acLow && !ltLow) {
      if (saved.lowKey) try { localStorage.removeItem(key); } catch {}
      return;
    }
    const lowKey = (acLow ? 'ac' : '') + '|' + (ltLow ? 'light' : '');
    const now = Date.now();
    if (saved.lowKey === lowKey && now - (saved.ts || 0) < 12 * 60 * 60 * 1000) return;
    const title = acLow && ltLow ? '宿舍空调与照明电费偏低' : acLow ? '宿舍空调用电偏低' : '宿舍照明用电偏低';
    const parts = [];
    if (acLow) parts.push(`空调剩 ¥${money(ac)}`);
    if (ltLow) parts.push(`照明剩 ¥${money(lt)}`);
    desktopNotify(title, `${parts.join('，')}，已低于 ¥${th} 提醒阈值`);
    try { localStorage.setItem(key, JSON.stringify({ lowKey, ts: now })); } catch {}
  }
  if (desktopBridge()) {
    window.chrome.webview.addEventListener('message', e => {
      if (e.data?.type === 'downloadSaved') {
        toast(e.data.name ? `已保存 ${e.data.name}` : '文件已保存');
      }
    });
  }
  let sheetTrigger;
  function openSheet(html) {
    const root = $('#sheetRoot');
    const old = root.querySelector('.sheet');
    if (old) { old.onDismiss?.(); stopXlScanSession(); }
    const replacing = old && !old.inert;
    if (!replacing) sheetTrigger = document.activeElement;
    root.innerHTML = `<div class="sheet-mask"></div><div class="sheet" role="dialog" aria-modal="true" tabindex="-1">
      <button class="grab" aria-label="关闭"></button>${html}</div>`;
    const sheet = root.querySelector('.sheet'), mask = root.querySelector('.sheet-mask');
    if (replacing) {
      mask.classList.add('show');
      sheet.classList.add('show','replacing');
    }
    sheet.setAttribute('aria-label', sheet.querySelector('.sheet-title')?.textContent || '详情');
    sheet.focus({ preventScroll:true });
    for (const el of $$('#pages,#navbar,#tabbar')) el.inert = true;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (sheet.isConnected && !sheet.inert) {
        mask.classList.add('show');
        sheet.classList.add('show');
      }
    }));
    const grab = sheet.querySelector('.grab');
    grab.onclick = mask.onclick = closeSheet;
    let drag = null;
    grab.onpointerdown = e => {
      if (!e.isPrimary || drag) return;
      drag = { y: e.clientY, t: Date.now(), id: e.pointerId };
      grab.setPointerCapture(e.pointerId);
      sheet.style.transition = 'none';
    };
    grab.onpointermove = e => {
      if (!drag || drag.id !== e.pointerId || reducedMotion.matches) return;
      const raw = e.clientY - drag.y;
      const offset = raw < 0 ? -Math.pow(-raw, 0.52) : raw;
      sheet.style.transform = `translate(-50%,${offset.toFixed(1)}px)`;
    };
    grab.onpointercancel = grab.onpointerup = e => {
      if (!drag || drag.id !== e.pointerId) return;
      const dy = e.clientY - drag.y;
      const dt = Math.max(16, Date.now() - drag.t);
      const vy = dy / dt;
      drag = null;
      sheet.style.transition = sheet.style.transform = '';
      if (e.type === 'pointerup' && (dy > 64 || (vy > 0.35 && dy > 24))) closeSheet();
      else if (Math.abs(dy) > 5) {
        grab.onclick = null;
        setTimeout(() => grab.onclick = closeSheet, 100);
      }
    };
    return sheet;
  }
  function closeSheet() {
    const sheet = $('#sheetRoot .sheet');
    if (!sheet || sheet.inert) return;
    if (sheet.querySelector('#doFeePay:disabled,#doRealPay:disabled,#xlStart:disabled,#csOk:disabled')) {
      toast('正在确认操作结果');
      return;
    }
    stopXlScanSession();
    sheet.inert = true;
    sheet.onDismiss?.();
    sheet.onDismiss = null;
    const mask = $('#sheetRoot .sheet-mask');
    mask.classList.remove('show');
    sheet.classList.remove('show','replacing');
    for (const el of $$('#pages,#navbar,#tabbar')) el.inert = false;
    if (document.documentElement.classList.contains('keyboard')) sheetTrigger?.focus({preventScroll:true});
    setTimeout(() => { sheet.remove(); mask.remove(); }, reducedMotion.matches ? 0 : 320);
  }

  window.addEventListener('resize',()=>{
    const field = document.activeElement;
    if (!field?.matches('input,textarea,select')) return;
    requestAnimationFrame(()=>{
      if (document.activeElement!==field) return;
      const sheet = field.closest('.sheet');
      if (sheet && field.id==='evNote') sheet.scrollTop = sheet.scrollHeight;
      else field.scrollIntoView({block:'nearest',inline:'nearest'});
    });
  });
  document.addEventListener('pointerdown', () => document.documentElement.classList.remove('keyboard'),true);
  if (window.HXDesktop) document.addEventListener('mouseup', e=>{
    if (e.button===3 && window.HXBack()) e.preventDefault();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Tab') document.documentElement.classList.add('keyboard');
    const modal = $('#sheetRoot .sheet:not([inert])');
    if (window.HXDesktop && !modal && e.ctrlKey && /^[1-6]$/.test(e.key)) {
      e.preventDefault();
      document.querySelectorAll('#tabbar .tab-item')[Number(e.key)-1]?.click();
    }
    if (e.key === 'Tab' && modal) {
      const controls = Array.from(modal.querySelectorAll('button,input,select,textarea,a[href],[tabindex="0"]'))
        .filter(el => el.getClientRects().length && !el.disabled);
      const first = controls[0], last = controls[controls.length-1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === modal)) {
        e.preventDefault(); last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first?.focus();
      }
    }
    if (e.key === 'Escape' && window.HXBack()) e.preventDefault();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !$('#sheetRoot .sheet')) {
      e.preventDefault();
      switchTab('search');
      $('#srInput')?.focus();
    }
    if (['Enter', ' '].includes(e.key) && e.target.matches('div[role=button]')) {
      e.preventDefault();
      e.target.click();
    }
  });
  new MutationObserver(changes => {
    for (const change of changes) for (const node of change.addedNodes) {
      if (node.nodeType !== 1) continue;
      const sel = 'div.clickable,div.tt-day,div.tt-slot';
      for (const row of node.matches(sel) ? [node] : node.querySelectorAll(sel)) {
        row.tabIndex = 0;
        row.setAttribute('role', 'button');
      }
    }
  }).observe($('#screen'), { childList:true, subtree:true });

  /* ---------- 分段控件 ---------- */
  /* root 内可能有多个 .seg（如趋势页的电表选择 + 时间范围），每个都装滑块 */
  function setupSeg(root, onChange) {
    root.querySelectorAll('.seg').forEach(seg => {
      const items = Array.from(seg.querySelectorAll('.seg-item'));
      if (!items.length) return;
      const thumb = document.createElement('div');
      thumb.className = 'seg-thumb';
      seg.appendChild(thumb);
      const place = el => {
        thumb.style.width = 'calc((100% - 4px) / ' + items.length + ')';
        thumb.style.transform = 'translateX(' + items.indexOf(el) * 100 + '%)';
        items.forEach(x => {
          x.classList.toggle('active', x === el);
          x.setAttribute('aria-pressed', x === el);
        });
      };
      place(items.find(i => i.classList.contains('active')) || items[0]);
      items.forEach(it => it.onclick = () => {
        place(it);
        onChange && onChange(it.dataset.value);
      });
    });
  }

  /* =========================================================
   * 慧新易校：同步与支付
   * ========================================================= */
  /* 第三方缴费服务（feeitemid 于 2026-12-24 按 showFeeitem / getThirdData 重新验证）
   * 查询维度为 telPhone（level=0），支付复用 blade-pay 三步链路
   * 浴室由凯路水控（电话号码对接）提供，合肥/宣城分属不同收费项目 */
  const FEE_SVC = {
    washer: {
      key: 'washer', feeitemid: 416, name: '洗衣机充值', short: '洗衣机',
      provider: '智慧笑联', iconKey: 'washer', color: '#0E9DB8',
      phoneKey: 'washerPhone', cacheKey: 'washer',
      remark: '未在智慧笑联注册的同学，充值前需先在智慧笑联注册',
      parseYuan(data, show) {
        if (data && data.balance != null) return +Number(data.balance).toFixed(2);
        const m = String((show && show['账户余额']) || '').match(/-?[0-9][0-9.]*/);
        return m ? +m[0] : null;
      }
    },
    bath: {
      key: 'bath', feeitemids: { hf: 448, xc: 445 }, name: '浴室充值', short: '浴室热水',
      provider: '凯路水控', iconKey: 'droplet', color: '#F5527B',
      phoneKey: 'bathPhone', cacheKey: 'bath',
      remark: '未在凯路水控注册的同学，充值前需先在凯路水控注册',
      parseYuan(data, show) {
        // 兼容不同水控实现的 showData：现金+赠送优先，其次任一余额/剩余金额字段
        const num = v => { const m = String(v == null ? '' : v).match(/-?[0-9][0-9.]*/); return m ? +m[0] : null; };
        const cash = num(show && show['现金金额（单位：元）']);
        const given = num(show && show['赠送金额（单位：元）']);
        if (cash != null) return +(cash + (given || 0)).toFixed(2);
        if (show) {
          for (const k of Object.keys(show)) {
            if (/余额|剩余金额|可用金额|现金/.test(k) && !/电量|用量|单价/.test(k)) {
              const v = num(show[k]);
              if (v != null) return +v.toFixed(2);
            }
          }
        }
        if (data && data.balance != null) return +Number(data.balance).toFixed(2);
        if (data && data.accountMoney != null) {
          return +(((data.accountMoney || 0) + (data.accountGivenMoney || 0)) / 1000).toFixed(2);
        }
        return null;
      }
    }
  };
  function feeitemIdFor(kind) {
    const cfg = FEE_SVC[kind];
    return cfg.feeitemids ? (cfg.feeitemids[st().real.campus] || cfg.feeitemids.hf) : cfg.feeitemid;
  }

  /* 官方大厅真实服务中的"嵌入兜底"项（原生已实现的不在此列）：
   * 屯溪路研电控(2026-12 重建为 415，楼栋/房间仍无数据)、绑定/密码重置(短信·安全验证)、
   * 商户中心·统计·商户账单(商户端)、天气/日程(独立子系统)、搜索/信息查询/全部应用(导航类) */
  /* 仍以官方页打开的服务（均经实测确认无法原生化）：
   * - xdtf  屯溪路研电费：新收费项目 feeitemid=415（屯溪路研一研三电控缴费），
   *   级联 level=1/campus=11 能返回 11/13 号公寓，但下一层楼栋/房间 map.data 仍为空；
   *   官方入口带 paymentUrl 指向外部 plat 支付平台，缴费环节不在校内接口内。
   * - bindcard 校园卡绑定：需短信验证码（sendBindUserVerCode），无法用保存的账密自动登录
   * - weather 天气：数据源为高德第三方接口，官方页自带调用；本地化会把第三方依赖引入盒子
   * - schedule 日程：接口返回 4030「增值服务未授权」，学校未给账号开通，官方页同样打不开
   * （商户中心/统计/账单已并入原生「商户服务」页；搜索/信息查询/密码重置已原生） */
  const OFFICIALS = [
    { act: 'xdtf', name: '屯溪路研电费', icon: 'zap', color: '#5E5CE6', badge: '官方页',
      path: '/charge-app/?name=pays&appsourse=ydfwpt&id=415&paymentUrl=http://121.251.19.62/plat' },
    { act: 'bindcard', name: '校园卡绑定', icon: 'card', color: '#0E9DB8', badge: '官方页', path: '/campus-card/?name=bindCampusCard' },
    { act: 'weather', name: '天气', icon: 'cloud', color: '#32ADE6', badge: '官方页', path: '/weather/' },
    { act: 'schedule', name: '日程', icon: 'calendar', color: '#1FA94D', badge: '官方页', path: '/schedule/' }
  ];

  function sameBinding(patch) {
    const r = st().real;
    if (patch.cardOnly) return !hasRoom() && (!isReal() || r.studentId === patch.studentId);
    return hasRoom() && r.studentId === patch.studentId && r.campus === patch.campus &&
      (r.campus === 'xc' ? String(r.xcBuilding) === String(patch.xcBuilding) && r.xcRoom === patch.xcRoom :
        ['acBuilding','acRoom','lightBuilding','lightRoom'].every(k => r.hf[k] === patch.hf[k]));
  }
  function applyBinding(patch,snapshot) {
    Store.replaceBinding({...patch,cardOnly:!snapshot},sameBinding(patch));
    if (snapshot) Store.applyRealSnapshot(snapshot.bal,snapshot.payloads,snapshot.units);
    if (snapshot) Real.sync(true);
    Real.syncCard();
  }

  const Real = {
    tokenAgeOk() {
      const r = st().real;
      return r.auth && (Date.now() - r.authTs) < 30 * 60 * 1000;
    },
    async relogin() {
      const r = st().real;
      if (!r.studentId || !r.password) throw new Error('请先输入学号密码登录');
      if (this.signing?.account === r) return this.signing.request;
      const request = HuiXin.login(r.studentId,r.password).then(token => {
        if (r !== st().real) throw new Error('账号已变更');
        Store.bindReal({auth:token, authTs:Date.now()});
        return token;
      });
      this.signing = {account:r,request};
      try { return await request; }
      finally { if (this.signing?.request === request) this.signing = null; }
    },
    async ensureAuth() {
      return this.tokenAgeOk() ? st().real.auth : await this.relogin();
    },
    // 只有只读查询明确报告会话过期，才允许续期后再查一次。写入请求不重放。
    async attempt(fn, readOnly = true) {
      const account = st().real;
      const auth = await this.ensureAuth();
      if (account !== st().real) throw new Error('账号已变更');
      try {
        return await fn(auth);
      } catch (e) {
        if (account !== st().real || e.kind !== 'expired') throw e;
        if (account.auth === auth) Store.bindReal({auth:null, authTs:0});
        if (!readOnly) throw e;
        const next = await this.ensureAuth();
        if (account !== st().real) throw e;
        return await fn(next);
      }
    },
    submit(fn) { return this.attempt(fn,false); },
    async options(building, token) {
      const fetch = async auth => {
        const list = await HuiXin.hefeiOptions(auth, building);
        if (!Array.isArray(list) || !list.length) throw new Error('EMPTY');
        return list;
      };
      try { return token ? await fetch(token) : await this.attempt(fetch); }
      catch (e) {
        if (e && e.message === 'EMPTY') {
          throw new Error(building ? '未获取到房间列表' : '未获取到楼栋列表');
        }
        throw e;   // 密码错误/未登录等原因如实展示，不再误报为楼栋列表问题
      }
    },

    /* 查询全部电表（两校区均为 照明+空调 双表），返回 {meter: 余额} + 单位 */
    async queryAll(auth, r = st().real) {
      const out = {}, payloads = {}, units = {};
      const take = (mk, res) => {
        if (res.yuan != null) { out[mk] = res.yuan; units[mk] = 'yuan'; }
        else if (res.kwh != null) { out[mk] = res.kwh; units[mk] = 'kwh'; }
        else throw new Error(`${meterInfo(mk).name}：返回数据无法解析`);
        if (res.payload) payloads[mk] = res.payload;
      };
      if (r.campus === 'hf') {
        const h = r.hf;
        for (const [mk, bVal, rVal] of [['ac', h.acBuilding, h.acRoom], ['light', h.lightBuilding, h.lightRoom]]) {
          const res = await HuiXin.queryElec(auth, {
            feeitemid: 408, level: '1', campus: '1sh', building: bVal, room: rVal
          });
          if (!res.ok) throw new Error(`${meterInfo(mk).name}：${res.text || '查询失败'}`);
          take(mk, res);
        }
      } else {
        for (const mk of ['light', 'ac']) {
          const known = r.ends[mk];
          let res;
          if (known) {
            const code = '300' + r.xcBuilding + r.xcRoom + known;
            res = await HuiXin.queryElec(auth, { feeitemid: 414, room: code });
            if (res.ok) res.end = known;
          } else {
            res = await HuiXin.queryXuancheng(auth, r.xcBuilding, r.xcRoom, mk);
          }
          if (!res.ok) throw new Error(`${meterInfo(mk).name}：${res.text || '查询失败'}`);
          if (res.end) r.ends[mk] = res.end;
          take(mk, res);
        }
      }
      return { bal: out, payloads, units };
    },

    // 卡服务只依赖慧新登录。失败保留上次成功的金额与时间，不能用旧值表示请求成功。
    async syncCard() {
      const account = st().real;
      if (this.cardRequest?.account === account) return this.cardRequest.request;
      const request = this.attempt(a => HuiXin.cardInfo(a)).then(info => {
        if (account !== st().real) return false;
        const data = info?.data;
        const card = (Array.isArray(data) ? data : data?.card)?.[0];
        const raw = card?.dbBalance ?? card?.db_balance;
        if (raw == null || raw === '' || !Number.isFinite(+raw)) return false;
        const pending = card.unsettle_amount ?? card.unsettleAmount;
        Store.bindReal({
          cardYue: +(+raw / 100).toFixed(2), cardSyncedAt: Date.now(),
          cardPending: pending != null && Number.isFinite(+pending) ? +(+pending / 100).toFixed(2) : null
        });
        return true;
      }).catch(() => false);
      this.cardRequest = {account,request};
      try { return await request; }
      finally { if (this.cardRequest?.request === request) this.cardRequest = null; }
    },
    async sync(silent) {
      if (!hasRoom()) return false;
      const account = st().real;
      if (this.pending?.account === account) return this.pending.request;
      const request = this.syncOnce(silent);
      this.pending = { account, request };
      try { return await request; }
      finally { if (this.pending?.request === request) this.pending = null; }
    },
    async syncOnce(silent) {
      const r = st().real;
      this.problem = null;
      if (!r.studentId) { if (!silent) toast('请先绑定慧新易校账号', false); return false; }
      if (!silent) toast('正在同步…');
      try {
        const { bal, payloads, units } = await this.attempt(auth => this.queryAll(auth,r));
        if (r !== st().real || !isReal()) return false;
        Store.applyRealSnapshot(bal, payloads, units);
        checkDesktopLowPower();
        // APK 模式：把账号、房间绑定与低电费阈值交给原生层，供后台每 12 小时定时巡检与预警
        if (HuiXin.saveSchedule) {
          const cfg = st().settings;
          HuiXin.saveSchedule({
            studentId: r.studentId, password: r.password, campus: r.campus,
            lowThreshold: cfg.lowThreshold, acPrice: cfg.acPrice, lightPrice: cfg.lightPrice,
            hf: r.campus === 'hf' && r.hf ? {
              acBuilding: r.hf.acBuilding, acRoom: r.hf.acRoom,
              lightBuilding: r.hf.lightBuilding, lightRoom: r.hf.lightRoom
            } : null,
            xc: r.campus === 'xc' ? {
              building: r.xcBuilding, room: r.xcRoom, ends: r.ends || {}
            } : null
          });
        }
        if (r !== st().real) return false;
        if (!silent) {
          toast('已同步最新电费');
          if (currentTab === 'overview') renderOverview($('#page-overview'),false);
        }
        return true;
      } catch (e) {
        if (r === st().real) this.problem = e;
        if (!silent) toast(e.message || '同步失败', false);
        return false;
      }
    },

    /* 真实充值：三步校园卡支付（宣城 feeitemid=414，合肥=408） */
    async pay(meterKey, amount, psk) {
      const r = st().real;
      const auth = await this.ensureAuth();
      const payload = r.payloads[meterKey];
      if (!payload) throw new Error('缺少电表信息，请先同步一次');
      const feeitemid = r.campus === 'xc' ? 414 : 408;
      const thirdParty = JSON.stringify(payload);
      return this.cardPayment(auth, {feeitemid,tranamt:amount,thirdParty},psk);
    },

    /* 洗衣/浴室账户查询（按手机号，真实接口） */
    async queryFeeService(kind) {
      const account = st().real;
      const cfg = FEE_SVC[kind];
      const phone = (st().settings[cfg.phoneKey] || '').trim();
      if (!phone) throw new Error(`请先设置${cfg.provider}绑定的手机号`);
      return this.attempt(async auth => {
        const feeid = feeitemIdFor(kind);
        const res = await HuiXin.feeitemQuery(auth, { feeitemid: feeid, telPhone: phone });
        const map = (res && res.map) || {};
        if (!map.data) throw new Error(map.tipinfo || '未查询到账户信息');
        const yue = cfg.parseYuan(map.data, map.showData);
        if (!Number.isFinite(yue)) throw new Error('未能读取余额');
        if (account !== st().real || phone !== st().settings[cfg.phoneKey] || feeid !== feeitemIdFor(kind)) throw new Error('账号已变更');
        Store.bindReal({ [cfg.cacheKey]: { phone, feeitemid: feeid, yue, show: map.showData || null, data: map.data, ts: Date.now() } });
        return { yue, show: map.showData || null };
      });
    },

    /* 洗衣/浴室充值：与电费同款三步支付，third_party 为查询返回的账户数据 */
    async payFeeitem(kind, amount, psk) {
      const cfg = FEE_SVC[kind];
      const cache = st().real[cfg.cacheKey];
      const feeid = feeitemIdFor(kind);
      if (!cache || !cache.data || cache.phone !== st().settings[cfg.phoneKey] || cache.feeitemid !== feeid) throw new Error('请先查询一次余额');
      const auth = await this.ensureAuth();
      return this.cardPayment(auth, {
        feeitemid:feeid, tranamt:amount, thirdParty:JSON.stringify(cache.data)
      },psk);
    },

    async cardPayment(auth, item, psk) {
      const {orderId,payTypeId} = await HuiXin.payStep1(auth,item);
      const {uuid,passwordKey} = await HuiXin.payStep2(auth,orderId,payTypeId);
      try {
        await HuiXin.payStep3(auth,orderId,payTypeId,uuid,passwordKey,psk);
      } catch (e) {
        if (['network','server','unknown'].includes(e.kind)) e.pendingOrder = orderId;
        throw e;
      }
      return orderId;
    },

  };

  /* =========================================================
   * 导航与路由
   *  - 首页、课程表、我的为固定页，另可选择最多 3 个快捷应用
   *  - 其余为子页：进入时 navbar 左侧出现返回按钮，所属 tab 保持高亮
   * ========================================================= */
  const NAV = {
    services: { title:'全部服务', large:'全部服务' },
    home: { title: '工大盒子', large: '工大盒子' },
    tasks: { title:'待办清单', large:'待办清单' },
    agenda: { title: '日程', large: '日程' },
    overview: { title: '概览', large: '宿舍用电' },
    trend: { title: '用电趋势', large: '用电趋势' },
    records: { title: '用电记录', large: '用电记录' },
    recharge: { title: '充值', large: '电费充值' },
    appearance: { title: '外观', large: '外观' },
    settings: { title: '设置', large: '设置' },
    me: { title: '我的', large: '我的' },
    washer: { title: '洗衣机充值', large: '洗衣机' },
    bath: { title: '浴室充值', large: '浴室热水' },
    bills: { title: '缴费记录', large: '缴费记录' },
    paycode: { title: '付款码', large: '付款码' },
    authcode: { title: '认证码', large: '认证码' },
    cardbag: { title: '卡包', large: '卡包' },
    cardlost: { title: '挂失·解挂', large: '校园卡' },
    cbills: { title: '校园卡账单', large: '消费账单' },
    messages: { title: '我的消息', large: '我的消息' },
    feedback: { title: '意见反馈', large: '意见反馈' },
    search: { title: '搜索', large: '搜索' },
    profile: { title: '个人信息', large: '个人信息' },
    cardpwd: { title: '卡片密码', large: '卡片密码' },
    merc: { title: '商户服务', large: '商户服务' },
    scan: { title: '扫一扫', large: '扫一扫' },
    offlinecode: { title: '离线码', large: '离线码' },
    codesort: { title: '付款码排序', large: '付款码排序' },
    devices: { title: '设备管理', large: '设备管理' },
    logs: { title: '登录日志', large: '登录日志' },
    portal: { title: '信息门户', large: '信息门户' },
    timetable: { title: '课程表', large: '课程表' },
    grades: { title: '成绩单', large: '成绩单' },
    exams: { title: '考试安排', large: '考试安排' },
    lib: { title: '我的图书馆', large: '我的图书馆' },
    xg: { title: '学工桌面', large: '学工桌面' },
    xgjj: { title: '节假日离返校', large: '节假日离返校' },
    xgtz: { title: '通知公告', large: '通知公告' },
    xgxx: { title: '学工消息', large: '学工消息' },
    xgqj: { title: '学生请假', large: '学生请假' },
    xgzs: { title: '宿舍住宿', large: '宿舍住宿' },
    xgzc: { title: '综合测评', large: '综合测评' },
    xgjxj: { title: '奖学金', large: '奖学金' },
    xgry: { title: '荣誉称号', large: '荣誉称号' },
    xgkns: { title: '困难生认定', large: '困难生认定' },
    xgqgzx: { title: '勤工助学', large: '勤工助学' },
    xgdk: { title: '助学贷款', large: '助学贷款' },
    focus: { title: '番茄专注', large: '番茄专注' },
    countdown: { title: '倒数日', large: '倒数日' },
    gpa: { title: '绩点模拟', large: '绩点模拟' },
    oracle: { title: '灵感签', large: '灵感签' },
    nfc: { title: 'NFC 诊断', large: 'NFC 诊断' },
    ykt: { title: '雨课堂', large: '雨课堂' },
    yktcourse: { title: '课程回放', large: '课程回放' },
    yktclass: { title: '课堂', large: '课堂' },
    yktcheckin: { title: '签到记录', large: '签到记录' },
    yktrefs: { title: '题库重温', large: '题库重温' },
    yktstatus: { title: '节点测速', large: '节点测速' },
    cx: { title: '学习通', large: '学习通' },
    cxcourse: { title: '课程资料', large: '课程资料' },
    onboarding: { title: '新用户引导', large: '新用户引导' },
    obhuixin: { title: '慧新易校', large: '慧新易校' },
    obportal: { title: '统一认证', large: '统一认证' },
    obykt: { title: '雨课堂', large: '雨课堂' },
    obcx: { title: '超星学习通', large: '超星学习通' },
    oblife: { title: '生活服务', large: '生活服务' },
    obdone: { title: '配置完成', large: '配置完成' }
  };
  /* ============ 快捷栏（tabbar）：首页 / 课程表 / 我的 固定，中间最多 3 个自选 ============ */
  const QUICK_APPS = [
    { key: 'ykt', name: '雨课堂', icon: 'rain' },
    { key: 'cx', name: '学习通', icon: 'cx' },
    { key: 'grades', name: '成绩单', icon: 'trend' },
    { key: 'exams', name: '考试安排', icon: 'doc' },
    { key: 'lib', name: '图书馆', icon: 'book' },
    { key: 'authcode', name: '认证码', icon: 'identity' },
    { key: 'agenda', name: '日程', icon: 'records' },
    { key: 'focus', name: '番茄专注', icon: 'focus' },
    { key: 'countdown', name: '倒数日', icon: 'flag' },
    { key: 'gpa', name: '绩点模拟', icon: 'calc' },
    { key: 'oracle', name: '灵感签', icon: 'spark' },
    { key: 'overview', name: '宿舍用电', icon: 'zap' },
    { key: 'washer', name: '洗衣机', icon: 'washer' },
    { key: 'bath', name: '浴室', icon: 'droplet' },
    { key: 'paycode', name: '付款码', icon: 'qrcode' },
    { key: 'cardbag', name: '卡包', icon: 'card' },
    { key: 'cbills', name: '卡账单', icon: 'bill' },
    { key: 'bills', name: '缴费记录', icon: 'records' },
    { key: 'messages', name: '消息', icon: 'message' },
    { key: 'search', name: '搜索', icon: 'search' },
    { key: 'scan', name: '扫一扫', icon: 'scan' }
  ];
  const QUICK_MAX = 3;
  const quickbar = () => (st().settings.quickbar || []).filter(k => QUICK_APPS.some(a => a.key === k)).slice(0, QUICK_MAX);
  const isOnboardingRoute = t => !!(window.OnboardingUI && OnboardingUI.isRoute(t));
  const isRoot = t => t === 'home' || t === 'me' || t === 'timetable' || quickbar().includes(t);
  /* 页面 -> 快捷栏高亮：电费族在「用电概览」入栏时归属它，否则归属首页 */
  function ownerTab(t) {
    if (isRoot(t)) return t;
    if (trail.length && isRoot(trail[0].tab)) return trail[0].tab;
    if (['appearance','settings','devices','logs','profile','feedback'].includes(t)) return 'me';
    if (/^(overview|trend|records|recharge)$/.test(t) && quickbar().includes('overview')) return 'overview';
    if (/^ykt/.test(t) && quickbar().includes('ykt')) return 'ykt';
    if (/^cx/.test(t) && quickbar().includes('cx')) return 'cx';
    return 'home';
  }
  /* 深链直接进入子页时的默认返回目标。 */
  const DEFAULT_BACK = {
    trend: 'overview', records: 'overview', recharge: 'overview', settings: 'me', appearance: 'settings',
    washer: 'home', bath: 'home', bills: 'home',
    paycode: 'home', authcode: 'home', cardbag: 'home', cardlost: 'home',
    cbills: 'home', messages: 'home', feedback: 'home',
    search: 'home', profile: 'home', cardpwd: 'home', merc: 'home',
    scan: 'home', offlinecode: 'paycode', codesort: 'paycode',
    devices: 'me', logs: 'devices',
    portal: 'home', grades: 'portal',
    exams: 'portal', lib: 'portal', xg: 'portal',
    xgjj: 'xg', xgtz: 'xg', xgxx: 'xg', xgqj: 'xg', xgzs: 'xg',
    xgzc: 'xg', xgjxj: 'xg', xgry: 'xg', xgkns: 'xg', xgqgzx: 'xg', xgdk: 'xg',
    focus: 'home', countdown: 'home', gpa: 'home', oracle: 'home', nfc: 'home',
    ykt: 'home', yktcourse: 'ykt', yktclass: 'ykt', yktcheckin: 'ykt', yktrefs: 'ykt', yktstatus: 'ykt',
    cx: 'home', cxcourse: 'cx',
    onboarding: 'home', obhuixin: 'onboarding', obportal: 'obhuixin',
    obykt: 'obportal', obcx: 'obykt', oblife: 'obcx', obdone: 'oblife'
  };
  const fullRail = matchMedia('(min-width:1050px)');
  fullRail.addEventListener('change',()=>markActiveTab(currentTab));
  function renderTabbar() {
    const items = [
      { key: 'home', label: '首页', svg: I.home },
      { key: 'timetable', label: '课程表', svg: I.calendar },
      ...quickbar().map(k => {
        const a = QUICK_APPS.find(x => x.key === k);
        return { key: k, label: a.name, svg: I[a.icon] };
      }),
      { key: 'me', label: '我的', svg: I.user }
    ];
    $('#tabbar').innerHTML = '<div class="rail-brand"><img src="favicon.png" alt="">工大盒子</div>' + items.map(it => `
      <button class="tab-item" data-tab="${it.key}">
        <i class="tab-marker"></i>${it.svg}<span>${it.label}</span>
      </button>`).join('');
    renderRail();
  }

  function renderRail() {
    const bar = $('#tabbar');
    bar.querySelector('.rail-services')?.remove();
    const pins = [...homePins(), {act:'services',route:'services',name:'全部服务'}];
    bar.querySelector('[data-tab=me]').insertAdjacentHTML('beforebegin',`
      <div class="rail-services" aria-label="常用服务" role="group">
        <div class="rail-label">常用服务</div>
        ${pins.map(it=>`<button data-rail="${it.act}" data-route-key="${it.route}">
          ${CampusUI.icon(it.act==='services'?'all':it.act)}<span>${it.name}</span></button>`).join('')}
      </div>`);
    if (currentTab) markActiveTab(currentTab);
  }

  function markActiveTab(tab) {
    const pins = $$('#tabbar [data-rail]');
    const current = fullRail.matches && (pins.find(b=>b.dataset.routeKey===tab)
      || (!isRoot(tab) && pins.find(b=>b.dataset.routeKey===trail[0]?.tab)));
    pins.forEach(b=>{
      if (b===current) b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    });
    const activeTab = current ? null : ownerTab(tab);
    $$('.tab-item').forEach(b => {
      b.classList.toggle('active', b.dataset.tab === activeTab);
      if (b.dataset.tab === activeTab) b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    });
  }

  const trail = [];
  const pagesEl = $('#pages');
  let currentTab = null;
  function navigateBack() {
    const entry = trail.pop();
    switchTab(entry?.tab || DEFAULT_BACK[currentTab] || 'home', true, true);
    pagesEl.scrollTop = entry?.top || 0;
  }
  function finishOnboarding(destination='home') {
    if (window.OnboardingUI) OnboardingUI.resetDraft();
    if (!st().settings.onboardingDone) Store.updateSettings({ onboardingDone: true });
    trail.length = 0;
    switchTab(destination, true, false, true);
  }
  function setNav(tab) {
    const inOb = isOnboardingRoute(tab);
    $('#screen').dataset.route = tab;
    $('#screen').dataset.onboarding = inOb ? '1' : '';
    $('#navTitle').textContent = NAV[tab].large;
    const right = $('#navRight'), left = $('#navLeft');
    right.replaceChildren();
    left.replaceChildren();
    const action = (parent, id, title, icon, fn) => {
      const el = document.createElement('button');
      el.id = id;
      el.className = 'nav-btn';
      el.setAttribute('aria-label', title);
      el.title = title;
      el.innerHTML = icon;
      el.onclick = fn;
      parent.appendChild(el);
    };
    const hideObWelcomeBack = tab === 'onboarding' && !trail.length && !st().settings.onboardingDone;
    if (!hideObWelcomeBack && (trail.length || !isRoot(tab))) action(left,'navBack','返回',TT_CHEV_L,navigateBack);
    if (inOb && tab !== 'obdone') {
      const skip = document.createElement('button');
      skip.id = 'navObSkip';
      skip.className = 'nav-text-btn';
      skip.textContent = st().settings.onboardingDone ? '返回首页' : '跳过';
      skip.onclick = () => finishOnboarding();
      right.appendChild(skip);
    }
    if (tab==='services') action(right,'pinEdit','编辑首页',I.edit,()=>UI.openPinnedSheet());
    if (tab === 'home' || tab === 'services') {
      if (!quickbar().includes('search')) action(right,'navSearch','搜索',I.search,() => switchTab('search'));
      if (tab==='home' && !quickbar().includes('scan')) action(right,'navScan','扫一扫',I.scan,() => switchTab('scan'));
    }
    const spinAction = (parent, id, title, icon, fn) => action(parent, id, title, icon, async e => {
      const button = e.currentTarget;
      if (button.disabled) return;
      button.disabled = true;
      try { await fn(e); } finally { if (button.isConnected) button.disabled = false; }
    });
    if (tab === 'overview' && hasRoom()) spinAction(right,'navRefresh','同步电费',I.refresh,() => Real.sync(false));
    if (tab === 'agenda') action(right,'navAdd','新建日程',I.plus,() => editEvent({date:agendaDate}));
    if (tab === 'records') action(right,'navExport','导出 CSV',I.export,exportCSV);
    if (tab === 'devices' && isReal()) action(right,'navLogs','登录日志',I.clock||I.doc,()=>switchTab('logs'));
    if (tab === 'me') action(right,'meSettings','设置',I.settings,() => switchTab('settings'));
    if (tab === 'grades') action(right,'navGpa','绩点模拟',I.calc,() => {
      const n = lastGradeList?.length && gradeOwner===st().settings.webvpnUser ? CampusTools.importGradesToGpa(lastGradeList) : 0;
      switchTab('gpa');
      if (n) toast(`已导入 ${n} 门课程`);
    });
    if (tab === 'timetable') {
      action(right,'navFit','整周总览',I.expand,()=>toggleWeekFit?.());
      $('#navFit').setAttribute('aria-pressed',!!st().settings.weekFit);
      $('#navFit').hidden=!toggleWeekFit;
    }
    if (tab === 'timetable' && !quickbar().includes('agenda'))
      action(right,'navAgenda','日程',I.records,() => openService('agenda'));
    if (tab === 'ykt' && window.YktUI) {
      action(right,'navYktScan','动态码签到',I.scan,() => YktUI.openQrCheckinSheet(yktCtx(), info => {
        YktUI.openClassroom({ mode:'live', lessonId:info.lesson_id, server:info.server, lessonToken:info.lesson_token, bearerToken:info.bearer_token, identityId:info.identity_id, presId:info.active_presentation_id, presList:info.presentation_list }, yktCtx());
        switchTab('yktclass');
      }));
      spinAction(right,'navYktRefresh','刷新课程与课堂',I.refresh,() => YktUI.renderHub(ensurePage('ykt'), yktCtx(), { refresh:true, loud:true }));
    }
    if (tab === 'yktcourse' && window.YktUI) {
      spinAction(right,'navYktCourseRefresh','刷新课程回放',I.refresh,() => YktUI.renderCourse(ensurePage('yktcourse'), yktCtx(), true));
    }
    if (tab === 'yktclass' && window.YktUI) {
      spinAction(right,'navYktClsRefresh','刷新课件',I.refresh,() => YktUI.refreshClassroom());
      action(right,'navYktClsSet','随堂设置',I.settings,() => YktUI.openSettingsSheet(yktCtx()));
    }
    if (tab === 'yktcheckin' && window.YktUI) {
      spinAction(right,'navYktCkRefresh','刷新记录',I.refresh,() => YktUI.renderCheckin(ensurePage('yktcheckin'), yktCtx(), { refresh:true, forceRefresh:true }));
    }
    if (tab === 'yktrefs' && window.YktUI) {
      action(right,'navYktRefsBatch','批量管理',I.edit,() => YktUI.toggleRefsBatch());
    }
    if (tab === 'yktstatus' && window.YktUI) {
      spinAction(right,'navYktStRefresh','重新测速',I.refresh,() => YktUI.renderStatus(ensurePage('yktstatus'), yktCtx()));
    }
    if (tab === 'cx' && window.CxUI && window.CX && CX.getSession()) {
      action(right,'navCxPrefs','提醒设置',I.bell || I.settings,() => CxUI.openPrefsSheet(cxCtx(), () => CxUI.renderHub(ensurePage('cx'), cxCtx(), { offline:true })));
      spinAction(right,'navCxRefresh','同步学习通',I.refresh,() => CxUI.triggerSync(ensurePage('cx'), cxCtx()));
    }
    if (tab === 'cxcourse' && window.CxUI) {
      spinAction(right,'navCxCourseRefresh','刷新课程资料',I.refresh,() => CxUI.renderCourse(ensurePage('cxcourse'), cxCtx(), true));
    }
    if (tab === 'xg' && window.XgUI) {
      action(right,'navXgSearch','搜索学工',I.search,() => XgUI.openSearchSheet(xgCtx()));
      action(right,'navXgRefresh','刷新',I.refresh,() => XgUI.refresh('xg', ensurePage('xg'), xgCtx()));
    } else if (/^xg(jj|tz|xx|qj|zs|zc|jxj|ry|kns|qgzx|dk)$/.test(tab) && window.XgUI) {
      action(right,'navXgSubRefresh','刷新',I.refresh,() => XgUI.refresh(tab, ensurePage(tab), xgCtx()));
    }
  }

  function switchTab(tab, force, back, fromBar = false) {
    if (!Object.prototype.hasOwnProperty.call(NAV,tab)) tab = 'home';
    if (!back && tab === 'agenda' && !agendaTarget) agendaDate = fmtDate(new Date());
    if (tab === 'agenda' && agendaTarget) {
      agendaDate = agendaTarget;
      agendaTarget = '';
    }
    if (tab === currentTab && !force) {
      if (fromBar && trail.length) { trail.length = 0; setNav(tab); }
      if (tab === 'agenda') renderAgenda($('#page-agenda'));
      pagesEl.scrollTo({top:0,behavior:reducedMotion.matches ? 'auto' : 'smooth'});
      return;
    }
    if (tab === 'search' && !back) lastSearch = '';
    if (currentTab && tab !== currentTab) $('#toast').classList.remove('show');
    if (!back && tab !== currentTab) {
      if (fromBar || (isRoot(tab) && currentTab !== 'search' && tab !== 'agenda')) trail.length = 0;
      else if (currentTab) trail.push({ tab:currentTab, top:pagesEl.scrollTop });
    } else if (back && isOnboardingRoute(tab) && window.OnboardingUI) {
      const targetIdx = OnboardingUI.STEPS.findIndex(s => s.route === tab);
      while (trail.length && isOnboardingRoute(trail[trail.length - 1].tab)) {
        const idx = OnboardingUI.STEPS.findIndex(s => s.route === trail[trail.length - 1].tab);
        if (idx >= targetIdx) trail.pop();
        else break;
      }
    }
    $('#screen').classList.toggle('going-back', !!back);
    if (isOnboardingRoute(currentTab) && tab !== currentTab && window.OnboardingUI) {
      OnboardingUI.cleanup();
    }
    const isCodeTab = tab === 'paycode' || tab === 'authcode' || tab === 'offlinecode';
    if (window.HXNative && HXNative.setScreenBrightness) {
      try { HXNative.setScreenBrightness(isCodeTab); } catch (e) {}
    }
    if (tab !== 'paycode' && tab !== 'authcode') {
      clearInterval(codeTimer); clearInterval(codeTick);   // 离开动态码页即停轮换
    }
    if (tab !== 'timetable') ttRolloverStop();   // 离开课表页即停跨天跟随
    if (tab !== 'scan') stopScanSession();   // 离开扫一扫页即停相机与识别循环
    if (currentTab === 'nfc' && tab !== 'nfc' && window.HXNative) {
      if (HXNative.nfcStop) try { HXNative.nfcStop(); } catch (e) {}
      if (HXNative.hceStop) try { HXNative.hceStop(); } catch (e) {}
      hceActive = false;   // 离开 NFC 页即释放 HCE 组件，避免长期占用 AID 路由
    }
    if (tab !== 'yktclass' && window.YktUI) YktUI.cleanupClassroom();
    currentTab = tab;
    markActiveTab(tab);
    $$('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + tab));
    setNav(tab);
    render(tab);
    const pg = $('#page-' + tab);
    if (pg) pg.classList.add('active');
    pagesEl.scrollTop = 0;
    $('#navbar').classList.remove('scrolled');
  }

  $('#tabbar').addEventListener('click', e => {
    const pin = e.target.closest('[data-rail]');
    if (pin) return openService(pin.dataset.rail,true);
    const btn = e.target.closest('.tab-item');
    if (btn) {
      switchTab(btn.dataset.tab,false,false,true);
    }
  });
  pagesEl.addEventListener('scroll', () => {
    $('#navbar').classList.toggle('scrolled', pagesEl.scrollTop > 3);
  }, { passive:true });

  function ensurePage(tab) {
    let p = $('#page-' + tab);
    if (!p) {
      p = document.createElement('div');
      p.className = 'page' + (tab === currentTab ? ' active' : '');
      p.id = 'page-' + tab;
      pagesEl.appendChild(p);
    }
    return p;
  }

  function render(tab) {
    const p = ensurePage(tab);
    const map = {
      home: renderHome, services: renderServices, tasks: renderTasks, agenda: renderAgenda, overview: renderOverview, trend: renderTrend, records: renderRecords,
      recharge: renderRecharge, settings: renderSettings, me: renderMe,
      appearance: p => Appearance.render(p,{setupSeg,applyTheme,serviceGrid,confirmAction,toast}),
      washer: p2 => renderFeeService(p2, 'washer'), bath: p2 => renderFeeService(p2, 'bath'),
      bills: renderBills,
      paycode: p2 => renderCodePage(p2, 'paycode'),
      authcode: p2 => renderCodePage(p2, 'authcode'),
      cardbag: renderCardBag, cardlost: renderCardLost, cbills: renderCardBills,
      messages: renderMessages, feedback: renderFeedback,
      search: renderSearch, profile: renderProfile, cardpwd: renderCardPwd, merc: renderMerc,
      scan: renderScan, offlinecode: renderOfflineCode, codesort: renderCodeSort,
      devices: renderDevices, logs: renderLogs,
      portal: renderPortal, timetable: renderTimetable, grades: renderGrades,
      exams: renderExams, lib: renderLib,
      xg: p2 => XgUI.renderHub(p2, xgCtx()),
      xgjj: p2 => XgUI.renderJj(p2, xgCtx()),
      xgtz: p2 => XgUI.renderTz(p2, xgCtx()),
      xgxx: p2 => XgUI.renderXx(p2, xgCtx()),
      xgqj: p2 => XgUI.renderQj(p2, xgCtx()),
      xgzs: p2 => XgUI.renderZs(p2, xgCtx()),
      xgzc: p2 => XgUI.renderZc(p2, xgCtx()),
      xgjxj: p2 => XgUI.renderJxj(p2, xgCtx()),
      xgry: p2 => XgUI.renderRy(p2, xgCtx()),
      xgkns: p2 => XgUI.renderKns(p2, xgCtx()),
      xgqgzx: p2 => XgUI.renderQgzx(p2, xgCtx()),
      xgdk: p2 => XgUI.renderDk(p2, xgCtx()),
      focus: p2 => CampusTools.renderFocusPage(p2, {
        I, setupSeg, toast, todayCourses: scheduleDays(fmtDate(new Date()), 1)[0]?.courses || []
      }),
      countdown: p2 => CampusTools.renderCountdownPage(p2, {
        I, openSheet, closeSheet, confirmAction, toast, openAgenda,
        exams: examEntries(WebVpn.E5.cachedExams() || [], fmtDate(new Date()), new Date().getHours() * 100 + new Date().getMinutes()).filter(x => x.tm)
      }),
      gpa: p2 => CampusTools.renderGpaPage(p2, { I, setupSeg, toast }),
      oracle: p2 => CampusTools.renderOraclePage(p2, { I, setupSeg, toast }),
      nfc: renderNfc,
      ykt: p2 => YktUI.renderHub(p2, yktCtx()),
      yktcourse: p2 => YktUI.renderCourse(p2, yktCtx()),
      yktclass: p2 => YktUI.renderClassroom(p2, yktCtx()),
      yktcheckin: p2 => YktUI.renderCheckin(p2, yktCtx()),
      yktrefs: p2 => YktUI.renderRefs(p2, yktCtx()),
      yktstatus: p2 => YktUI.renderStatus(p2, yktCtx()),
      cx: p2 => CxUI.renderHub(p2, cxCtx()),
      cxcourse: p2 => CxUI.renderCourse(p2, cxCtx()),
      onboarding: p2 => OnboardingUI.renderWelcome(p2, obCtx()),
      obhuixin: p2 => OnboardingUI.renderHuixin(p2, obCtx()),
      obportal: p2 => OnboardingUI.renderPortal(p2, obCtx()),
      obykt: p2 => OnboardingUI.renderYkt(p2, obCtx()),
      obcx: p2 => OnboardingUI.renderCx(p2, obCtx()),
      oblife: p2 => OnboardingUI.renderLife(p2, obCtx()),
      obdone: p2 => OnboardingUI.renderDone(p2, obCtx())
    };
    (map[tab] || renderHome)(p);
  }

  function obCtx() {
    return {
      I, Real, isReal, hasRoom, prefetchSchedule, applyBinding, sameBinding, UI,
      openSheet, closeSheet, setupSeg, switchTab, toast, escHtml, money,
      applyTheme, ensureNativeNotifyPermission, yktCtx, cxCtx, exportCSV,
      TT_CHEV_R, TT_CHEV_L, finishOnboarding
    };
  }

  function yktCtx() {
    return { I, openSheet, closeSheet, setupSeg, switchTab, toast, copyText, skeletonHtml, decodeQrImage };
  }

  function cxCtx() {
    return { I, openSheet, closeSheet, setupSeg, switchTab, toast, skeletonHtml, ensureNativeNotifyPermission,
      editNoticeTask(draft) {
        const tasks = readTasks();
        const index = tasks.findIndex(t => t.sourceId === draft.sourceId);
        editTask(tasks, index, index < 0 ? draft : null);
      }
    };
  }

  function xgCtx() {
    return { I, openSheet, closeSheet, confirmAction, setupSeg, switchTab, toast, skeletonHtml, fmtDate, openWebVpnPage };
  }

  /* =========================================================
   * 概览
   * ========================================================= */
  let rechargeMeter = null;
  let lastGradeList = null, gradeOwner, showGradeChanges = false;

  // 缺测断线，零用量落在基线。两张卡共用纵轴，避免相同高度代表不同用量。
  function meterSpark(values, max) {
    if (!values.some(v=>v!=null)) return '';
    let line = '', dots = '';
    values.forEach((v,i)=>{
      if (v==null) return;
      const x = 4+i*22, y = +(29-25*v/max).toFixed(2);
      line += (values[i-1]==null?'M':'L')+x+' '+y;
      dots += `<circle cx="${x}" cy="${y}" r="${i===6?3:2}" fill="currentColor"/>`;
    });
    return `<svg class="meter-spark" viewBox="0 0 140 34" aria-hidden="true">
      <path d="M4 29H136" stroke="currentColor" opacity=".18"/>
      <path d="${line}" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/>${dots}</svg>`;
  }

  function renderOverview(p, auto = true) {
    const s = st(), r = s.real;
    const week = Store.lastNDays(7);
    const month = Store.monthTotal();
    const ms = meters();

    /* 未绑定时显示引导，不展示任何编造数据 */
    if (isReal() && !hasRoom()) return roomGuide(p);
    if (!isReal() && s.settings.mode === 'demo') {
      const guide = unboundGuide(p,'obBind');
      guide.insertAdjacentHTML('beforeend',
        '<button class="btn ghost" id="obManual">手动抄表</button>');
      p.querySelector('#obManual').onclick = () => {
        Store.updateSettings({ mode:'manual' });
        render(currentTab);
        if (!s.readings.length) UI.openMeterSheet();
      };
      if (s.days.length || s.transactions.length) {
        p.insertAdjacentHTML('beforeend',menuRow('priorRecords','records','历史记录'));
        $('#priorRecords').onclick = () => switchTab('records');
      }
      return;
    }

    const unitOf = k => (r.units && r.units[k]) || 'yuan';
    const balText = k => s.balances[k] == null ? '—'
      : (unitOf(k) === 'kwh'
        ? `${s.balances[k].toFixed(2)}<small style="margin-left:3px">度</small>`
        : `<small>¥</small>${money(s.balances[k])}`);
    const balYuan = k => s.balances[k] == null ? 0 : (unitOf(k) === 'kwh'
      ? s.balances[k] * (k === 'light' ? s.settings.lightPrice : s.settings.acPrice)
      : s.balances[k]);
    const monthCost = ms.reduce((sum, m) => {
      const v = month[m.key] || 0;
      const price = m.key === 'light' ? s.settings.lightPrice : s.settings.acPrice;
      return sum + v * price;
    }, 0);
    const budget = s.settings.monthlyBudget;
    const manual = !isReal();
    const room = manual ? '手动抄表' : r.campus === 'xc' ? r.xcBuilding + ' 号楼 · ' + r.xcRoom + ' 室' : r.hf.base + ' · ' + r.hf.roomName;
    const recorded = new Set(s.days.map(d=>d.date));
    const hasWeek = week.some(d=>recorded.has(d.date));
    // 余额快照只在发生扣费时写入 until_ 标记，另一表的缺测值不能用于估算。
    const measured = (d,key)=>recorded.has(d.date) && Number.isFinite(d[key]) &&
      (manual || d[key]>0 || (!d.until_ac && !d.until_light));
    const monthKnown = s.days.some(d=>d.date.startsWith(week[6].date.slice(0,7)));
    const max = Math.max(1,...week.flatMap(d=>[d.ac,d.light]));
    const step = max <= 2 ? Math.ceil(max) : Math.ceil(max / 4) * 4;
    const selected = p.querySelector('[data-day][aria-pressed=true]')?.dataset.day || week[6].date;
    const short = m=>m.name.replace('用电','');
    const usage = (d,m)=>`${short(m)} ${measured(d,m.key)?d[m.key]+' 度':'未记录'}`;
    p.innerHTML = `
      <section class="power-location"><h2>${escHtml(room)}</h2>
        ${!manual?`<small>${I.pin} ${campusName()} ${r.lastSync ? ' · ' + fmtTs(r.lastSync) + ' 更新' : ''}</small>`:''}
      </section>
      <div class="meter-grid">
        ${ms.map(m => {
          const low = !manual && s.balances[m.key]!=null && balYuan(m.key)<s.settings.lowThreshold;
          const values = week.map(d=>measured(d,m.key)?d[m.key]:null);
          const history = values.slice(0,-1).filter(v=>v!=null);
          const avg = history.length>=3 ? history.reduce((a,b)=>a+b,0)/history.length : 0;
          const price = unitOf(m.key)==='kwh' ? 1 : s.settings[m.key+'Price'];
          const remaining = !manual && s.balances[m.key]>0 && avg>0 && price>0
            ? s.balances[m.key]/(avg*price) : null;
          const estimate = remaining==null ? '' : remaining<1 ? '预计不足 1 天' : '约可用 '+Math.floor(remaining)+' 天';
          const reading = s.meters[m.key];
          return `<button type="button" class="meter-card ${m.key}${low?' low':''}" data-meter="${m.key}">
            <div class="mc-head">${m.icon}<span class="mc-name">${short(m)}</span>${low?'<span class="mc-warn">偏低</span>':''}</div>
            <div class="mc-balance">${manual ? reading==null?'—':reading+'<small> 度</small>' : balText(m.key)}</div>
            <div class="mc-sub">${values[6]!=null?`<span>今日 ${values[6]} 度</span>`:''}${estimate?`<strong>${estimate}</strong>`:''}</div>
            ${hasWeek ? meterSpark(values,max) : ''}
            <div class="meter-action">${manual?'抄表':'充'+short(m)} ${TT_CHEV_R}</div>
          </button>`;
        }).join('')}
      </div>
      <section class="weekly-usage">
        <div class="section-head"><h2>${hasWeek?'近 7 天用电':'近 7 天暂无记录'}</h2><button class="text-link" data-goto="trend">用电趋势 ${TT_CHEV_R}</button></div>
        ${hasWeek?`<div class="usage-key"><span>照明</span><span>空调</span><small>单位 · 度</small></div>
        <div class="power-bars">
          <div class="bar-scale">${[1,.75,.5,.25,0].map(k=>`<span>${+(step*k).toFixed(2)}</span>`).join('')}</div>
          ${week.map((d,i)=>`<button data-day="${d.date}" aria-label="${d.date} ${recorded.has(d.date)?ms.map(m=>usage(d,m)).join('，'):'未记录'}">
            <span>${recorded.has(d.date)?ms.map(m=>measured(d,m.key)?`<i style="height:${100*d[m.key]/step}%"></i>`:'<i class="missing"></i>').join(''):'—'}</span>${i===6?'今天':Number(d.date.slice(-2))+'日'}
          </button>`).join('')}
        </div>
        <output class="power-readout" aria-live="polite"></output>`:''}
      </section>
      <div class="month-usage">
        <div class="section-head"><h2>本月预估电费</h2><b>${monthKnown?'¥'+money(monthCost):'—'}</b></div>
        ${budget>0 ? `<div class="budget"><progress max="${budget}" value="${monthCost}"></progress>
          <span>预算 ¥${budget}</span> <strong>${budget < monthCost ? '已超出' : '剩余'} ¥${monthKnown?money(Math.abs(monthCost-budget)):'—'}</strong></div>` : ''}
        <div class="section-head"><span>本月 ${monthKnown?(month.ac+month.light).toFixed(1)+' 度':'—'}</span><button class="text-link" data-goto="records">用电记录 ${TT_CHEV_R}</button></div>
      </div>`;
    const buttons = p.querySelectorAll('[data-day]');
    const selectDay = d => {
      buttons.forEach(b=>b.setAttribute('aria-pressed',b.dataset.day===d.date));
      p.querySelector('.power-readout').textContent = d.date.slice(5).replace('-','月')+'日　'+
        (recorded.has(d.date) ? ms.map(m=>usage(d,m)).join('　')+(ms.every(m=>measured(d,m.key))?'　约 ¥'+money(Store.costOf(d)):'') : '未记录');
    };
    buttons.forEach((btn,i)=>btn.onclick=()=>selectDay(week[i]));
    if (hasWeek) selectDay(week.find(d=>d.date===selected)||week[6]);
    p.querySelectorAll('.meter-card[data-meter]').forEach(card => card.onclick = () => {
      if (manual) UI.openMeterSheet(card.dataset.meter);
      else { rechargeMeter = card.dataset.meter; switchTab('recharge'); }
    });
    p.querySelectorAll('[data-goto]').forEach(b => b.onclick = () => switchTab(b.dataset.goto));

    if (auto && isReal()) Real.sync(true).then(ok => {
      if (currentTab !== 'overview' || r !== st().real) return;
      if (ok) renderOverview(p,false);
      else if (Real.problem) {
        const note = document.createElement('div');
        note.className = 'sync-note';
        note.textContent = Real.problem.message;
        p.querySelector('.power-location')?.after(note);
      }
    });
  }

  function txRow(tx) {
    const m = meterInfo(tx.meter);
    return `
      <div class="group-row" style="padding:12px 16px">
        <div class="row-icon" style="background:${m.color};width:34px;height:34px;border-radius:10px">${m.icon}</div>
        <div class="row-main">
          <div class="row-title" style="font-size:0.9375rem">${m.name}充值</div>
          <div class="row-sub">${tx.method} · ${new Date(tx.ts).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })}</div>
        </div>
        <div class="row-value strong">+¥${tx.amount.toFixed(2)}</div>
      </div>`;
  }

  /* =========================================================
   * 趋势
   * ========================================================= */
  function renderTrend(p) {
    const ms = meters();
    const bothFirst = ms.length > 1;   // 多表时默认展示对比，对比按钮放最左
    p.innerHTML = `
      <div class="seg" id="trendMetric">
        ${bothFirst ? '<button class="seg-item active" data-value="both">对比</button>' : ''}
        ${ms.map((m, i) => `<button class="seg-item ${!bothFirst && i === 0 ? 'active' : ''}" data-value="${m.key}">${m.name.replace('用电', '').replace('电费', '')}</button>`).join('')}
      </div>
      <div class="seg" id="trendRange">
        <button class="seg-item active" data-value="7">近 7 天</button>
        <button class="seg-item" data-value="30">近 30 天</button>
        <button class="seg-item" data-value="90">近 90 天</button>
      </div>
      ${Store.dayList().length ? '' : '<div class="day-empty">暂无用电数据</div>'}
      <div class="card">
        <div class="chart-wrap">
          <canvas class="chart" id="trendChart"></canvas>
          <div class="chart-tip" id="trendTip"></div>
        </div>
        <div class="chart-legend" id="trendLegend"></div>
      </div>
      <div class="stat-row" id="trendStats"></div>
      <div class="card usage-split" id="trendSplit"></div>
    `;

    const metric = { v: bothFirst ? 'both' : ms[0].key }, range = { v: '7' };
    let chart = null;

    function priceOf(key) {
      const s = st().settings;
      return key === 'light' ? s.lightPrice : (key === 'ac' ? s.acPrice : (s.acPrice + s.lightPrice) / 2);
    }

    function update() {
      const days = Store.lastNDays(Number(range.v));
      let series;
      if (metric.v === 'both') {
        series = ms.map(m => ({
          key: m.key, label: m.name, color: m.color,
          data: days.map(d => ({ x: d.date.slice(5).replace('-', '/'), y: d[m.key] || 0 }))
        }));
      } else {
        const m = ms.find(x => x.key === metric.v) || ms[0];
        series = [{ key: m.key, label: m.name, color: m.color, data: days.map(d => ({ x: d.date.slice(5).replace('-', '/'), y: d[m.key] || 0 })) }];
      }
      if (!chart) {
        chart = new LineChart($('#trendChart'), $('#trendTip'), { height: 250, series: [] });
      }
      chart.opts.dates = days.map(d => d.date);
      chart.setData(series);

      $('#trendLegend').innerHTML = series.map(s =>
        `<span class="lg"><i style="background:${s.color}"></i>${s.label}</span>`).join('');

      const pick = d => metric.v === 'both' ? ms.reduce((a, m) => a + (d[m.key] || 0), 0) : (d[metric.v] || 0);
      const vals = days.map(pick);
      const total = vals.reduce((a,b)=>a+b,0);
      const avg = +(total/days.length).toFixed(2);
      const parts = series.map(s=>{
        const kwh = s.data.reduce((n,d)=>n+d.y,0);
        return {...s,kwh,fee:kwh*priceOf(s.key)};
      });
      const cost = money(parts.reduce((sum,x)=>sum+x.fee,0));
      $('#trendSplit').innerHTML = parts.map(m=>`<div class="usage-part">
        <div><b>${m.label}</b><small>¥${priceOf(m.key)}/度</small>
          <strong>${+m.kwh.toFixed(2)} 度 · ¥${money(m.fee)}</strong></div>
        <div class="usage-track"><i style="background:${m.color};width:${total?100*m.kwh/total:0}%"></i></div>
      </div>`).join('');
      const maxIdx = vals.indexOf(Math.max(...vals));
      $('#trendStats').innerHTML = `
        <div class="stat-cell"><div class="sc-num">${+total.toFixed(2)}<small>度</small></div><div class="sc-label">合计用电</div></div>
        <div class="stat-cell"><div class="sc-num">${avg}<small>度</small></div><div class="sc-label">日均用电</div></div>
        <div class="stat-cell"><div class="sc-num">¥${cost}</div><div class="sc-label">预估电费</div></div>
      `;
      if (vals[maxIdx] === 0) return;
      const peakDay = days[maxIdx];
      $('#trendStats').insertAdjacentHTML('beforeend',
        `<div style="grid-column:1/-1;text-align:center;margin-top:2px">
          <span class="peak-tag">用电峰值 ${peakDay.date.slice(5).replace('-', '/')} · ${+pick(peakDay).toFixed(2)} 度</span>
        </div>`);
    }

    setupSeg(p, () => {});
    p.querySelector('#trendMetric').onclick = e => {
      const it = e.target.closest('.seg-item'); if (!it) return;
      metric.v = it.dataset.value; update();
    };
    p.querySelector('#trendRange').onclick = e => {
      const it = e.target.closest('.seg-item'); if (!it) return;
      range.v = it.dataset.value; update();
    };
    update();
  }

  /* =========================================================
   * 记录
   * ========================================================= */
  function renderRecords(p, saved = {}) {
    p.innerHTML = `
      <div class="seg" id="recSeg">
        <button class="seg-item active" data-value="usage">每日用电</button>
        <button class="seg-item" data-value="tx">充值流水</button>
      </div>
      <div class="record-controls"></div>
      <div id="recBody"></div>
    `;

    const view = { v:'usage', month:'', ...saved };
    const months = [...new Set([
      ...st().days.map(d => d.date.slice(0,7)),
      ...st().transactions.map(t => fmtDate(new Date(t.ts)).slice(0,7))
    ])].sort().reverse();
    if (months.length > 1) {
      const filter = document.createElement('select');
      filter.setAttribute('aria-label','记录月份');
      filter.className = 'ios-input month-filter';
      filter.add(new Option('全部月份',''));
      months.forEach(m => filter.add(new Option(m,m)));
      filter.value = view.month;
      filter.onchange = () => { view.month = filter.value; update(); };
      p.querySelector('.record-controls').appendChild(filter);
    }

    function update() {
      const body = p.querySelector('#recBody');
      const manual = st().settings.mode==='manual';
      p.querySelector('.record-controls button')?.remove();
      if (manual && view.v==='usage') {
        const add = document.createElement('button');
        add.className = 'text-link';
        add.id = 'recMeterBtn';
        add.innerHTML = I.plus+' 抄表';
        add.onclick = ()=>UI.openMeterSheet();
        p.querySelector('.record-controls').appendChild(add);
      }
      if (view.v === 'usage') {
        const s = st(), ms = meters();
        const list = Store.dayList().filter(d => d.date.startsWith(view.month)).reverse();
        if (!list.length) {
          body.innerHTML = `<div class="empty-hint">${I.doc}<br>暂无用电记录</div>`;
          return;
        }
        const sum = Store.rangeTotal(list);
        const readings = new Map(s.readings.map(x=>[x.date+x.meter,x.reading]));
        body.innerHTML = `<div class="ledger-total"><span>${list.length} 天</span>
          <b>${+(sum.ac+sum.light).toFixed(2)} 度 · ¥${money(Store.costOf(sum))}</b></div>
          <div class="group reading-list">${list.map(d => {
            const total = d.ac + d.light;
            const today = d.date===fmtDate(new Date());
            return `<details class="reading-day" ${d.date===saved.expanded?'open':''}>
              <summary><span>${today?'今天':d.date}</span><b>${+total.toFixed(2)} 度</b>
                <strong>¥${money(Store.costOf(d))}</strong>${I.down}</summary>
              ${ms.map(m=>{
                const price = s.settings[m.key+'Price'];
                const reading = readings.get(d.date+m.key);
                const tag = manual?'button':'div';
                const hint = manual ? reading==null ? '补录' : '读数 '+reading : '¥'+price+'/度';
                return `<${tag} class="rec-line" data-date="${d.date}" data-meter="${m.key}">
                  <span class="rec-ico ${m.key}">${m.icon}</span>
                  <span class="rec-name"><span class="rn-t">${m.name}</span><span class="rn-s">${hint}</span></span>
                  <span class="rec-val"><span class="rv-kwh">${d[m.key]||0} 度</span>
                    <span class="rv-yuan">¥${money((d[m.key]||0)*price)}</span></span>
                  ${manual?I.edit:''}</${tag}>`;
              }).join('')}</details>`;
          }).join('')}</div>`;
        body.querySelectorAll('button.rec-line').forEach(btn=>btn.onclick=()=>{
          const {date,meter} = btn.dataset;
          UI.openMeterSheet(meter,date,day=>{
            const top = pagesEl.scrollTop;
            renderRecords(p,{month:view.month?day.slice(0,7):'',expanded:day});
            pagesEl.scrollTop = top;
          });
        });
      } else {
        const txs = st().transactions.filter(t => fmtDate(new Date(t.ts)).startsWith(view.month));
        body.innerHTML = txs.length
          ? `<div class="ledger-total"><span>${txs.length} 笔</span><b>合计 ¥${money(txs.reduce((sum,t)=>sum+t.amount,0))}</b></div><div class="group">${txs.map(txRow).join('')}</div>`
          : `<div class="empty-hint">${I.card}<br>暂无充值记录</div>`;
      }
    }

    setupSeg(p, () => {});
    p.querySelector('#recSeg').onclick = e => {
      const it = e.target.closest('.seg-item'); if (!it) return;
      view.v = it.dataset.value; update();
    };
    update();
  }

  /* =========================================================
   * 充值
   * ========================================================= */
  // 三类充值使用同一金额选择器。清空自填金额后保持未选，避免误用预设值。
  function amountPicker(presets,inputId) {
    return `<div class="section-title">充值金额</div>
      <div class="amt-grid">${presets.map(v=>`<button class="amt-item" data-amt="${v}">
        <span class="a-num"><small>¥</small>${v}</span></button>`).join('')}</div>
      <input class="ios-input custom-amount" id="${inputId}" inputmode="decimal" type="text"
        autocomplete="off" maxlength="12" placeholder="其他金额（元）" aria-label="其他金额（元）">
      <div class="amount-error" role="alert" hidden>金额为 1 至 500 元，最多两位小数</div>
      <button class="btn primary pay-action" id="${inputId==='customAmt'?'payBtn':'fsPay'}"></button>`;
  }
  function wireAmounts(p,sel,confirm,label=()=>'校园卡充值') {
    const input = p.querySelector('.custom-amount'), action = p.querySelector('.pay-action');
    const error = p.querySelector('.amount-error');
    input.value = sel.custom;
    const amount = () => sel.custom ? Number(sel.custom) : sel.amount;
    const valid = () => (!sel.custom || /^\d+(?:\.\d{1,2})?$/.test(sel.custom)) && amount()>=1 && amount()<=500;
    function paint() {
      p.querySelectorAll('[data-amt]').forEach(btn=>{
        const on = !sel.custom && +btn.dataset.amt===sel.amount;
        btn.classList.toggle('selected',on);
        btn.setAttribute('aria-pressed',on);
      });
      action.textContent = label() + (valid() ? '  ¥'+money(amount()) : '');
      error.hidden = true;
      input.setAttribute('aria-invalid',!!sel.custom && !valid());
    }
    p.querySelectorAll('[data-amt]').forEach(btn=>btn.onclick=()=>{
      sel.amount = +btn.dataset.amt;
      sel.custom = input.value = '';
      paint();
    });
    input.oninput = () => {
      sel.custom = input.value.trim();
      sel.amount = null;
      paint();
    };
    action.onclick = () => {
      if (!valid()) {
        error.hidden = false;
        input.setAttribute('aria-invalid','true');
        input.focus();
        return;
      }
      confirm(amount());
    };
    paint();
    return paint;
  }
  function renderRecharge(p) {
    const s = st(), r = s.real;

    if (!isReal()) return unboundGuide(p,'rcBind');
    if (!hasRoom()) return roomGuide(p);

    const ms = meters();
    const unitOfR = k => (r.units && r.units[k]) || 'yuan';
    const preferred = rechargeMeter && ms.some(m => m.key === rechargeMeter) ? rechargeMeter : ms[0].key;
    rechargeMeter = null;
    const sel = { meter: preferred, amount: 50, custom: '' };
    const h5PayUrl = () => {
      const id = r.campus === 'xc' ? 414 : 408;
      return `http://121.251.19.62/charge-app/?name=pays&appsourse=ydfwpt&id=${id}&paymentUrl=http://121.251.19.62/plat&token=${r.auth || ''}`;
    };

    p.innerHTML = `
      <section class="power-location"><h2>${escHtml(r.campus==='xc' ? r.xcBuilding+' 号楼 · '+r.xcRoom+' 室' : r.hf.base+' · '+r.hf.roomName)}</h2><small>${I.pin} ${campusName()}</small></section>
      <div class="section-title">充值电表</div>
      <div class="meter-pick" style="${ms.length === 1 ? 'grid-template-columns:1fr' : ''}">
        ${ms.map(m => `
          <button aria-pressed="${sel.meter === m.key}" class="mp-item ${sel.meter === m.key ? 'selected sel-' + m.key : ''}" data-meter="${m.key}">
            <svg class="mp-check" viewBox="0 0 24 24" fill="none" stroke="#007AFF" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>
            <div class="mp-dot" style="background:${m.color}">${m.icon}</div>
            <div class="mp-name">${m.name}</div>
            <div class="mp-bal">当前余额 ${s.balances[m.key] == null ? '—' : (unitOfR(m.key) === 'kwh' ? s.balances[m.key].toFixed(2) + ' 度' : '¥' + money(s.balances[m.key]))}</div>
          </button>`).join('')}
      </div>

      ${amountPicker([20,50,100,150,200,300],'customAmt')}
      <button class="text-link official-link" id="h5PayLink">学校缴费页 ›</button>
    `;

    p.querySelector('#payBtn').insertAdjacentHTML('beforebegin',`<div class="pay-source">${I.card} 校园卡支付<small>余额 ${s.settings.hideBalances?'••••':r.cardYue==null?'—':'¥'+money(r.cardYue)}</small></div>`);
    const paintAmount = wireAmounts(p,sel,amt=>UI.openRealPaySheet(sel.meter,amt),()=> '核对'+meterName(sel.meter).replace('用电','')+'充值');
    p.querySelectorAll('.mp-item').forEach(b => b.onclick = () => {
      sel.meter = b.dataset.meter;
      paintAmount();
      p.querySelectorAll('.mp-item').forEach(x => {
        x.classList.remove('selected', 'sel-ac', 'sel-light', 'sel-room');
        x.setAttribute('aria-pressed',x===b);
      });
      b.classList.add('selected', 'sel-' + sel.meter);
    });
    const h5 = $('#h5PayLink');
    if (h5) h5.onclick = e => {
      e.preventDefault();
      if (desktopBridge()) UI.openEmbedViewer('学校缴费页', h5PayUrl());
      else window.open(h5PayUrl(), '_blank');
    };
  }

  function renderSettings(p) {
    const s = st().settings;
    p.innerHTML = `
      <div class="settings-column">
        <div class="section-title">宿舍用电</div>
        <div class="group">
          ${!isReal() ? `<button class="menu-row group-row clickable" id="meModeSw" role="switch" aria-checked="${s.mode === 'manual'}">
            <span class="menu-icon">${I.meter}</span><span class="row-main">手动抄表</span><span class="ios-switch ${s.mode === 'manual' ? 'on' : ''}"></span></button>` : ''}
          ${menuRow('mePrice','zap','电价','¥' + s.acPrice + ' / ¥' + s.lightPrice)}
          ${menuRow('meBudget','trend','每月电费预算',s.monthlyBudget ? '¥' + s.monthlyBudget : '未设置')}
          ${menuRow('meThreshold','warn','低余额提醒',s.lowThreshold ? '¥' + s.lowThreshold : '关闭')}
        </div>
        <div class="section-title">学习平台与提醒</div>
        <div class="group">
          ${menuRow('meCxPrefs','bell','学习通同步与提醒',(() => {
            if (!window.CX) return '未启用';
            const pr = CX.getPrefs();
            if (!pr.autoSyncTasks && !(pr.remindLeads || []).length) return '已关闭';
            return (pr.remindLeads || []).length ? `提前 ${pr.remindLeads.join('/')}h` : '仅同步待办';
          })())}
          ${menuRow('meCxAcc','cx','超星学习通账号',(() => {
            const cs = window.CX && CX.getSession();
            return !cs ? '未登录' : cs.isExpired ? '会话已过期' : (cs.name || '已登录');
          })())}
        </div>
      </div>
      <div class="settings-column">
        <div class="section-title">版本与更新</div>
        <div class="group">
          <button class="menu-row group-row clickable" id="meAutoUpdSw" role="switch" aria-checked="${s.autoCheckUpdate !== false}">
            <span class="menu-icon">${I.refresh}</span><span class="row-main">${window.HXDesktop?'自动更新':'启动时自动检查更新'}</span><span class="ios-switch ${s.autoCheckUpdate !== false ? 'on' : ''}"></span>
          </button>
          ${menuRow('meCheckUpd','apps','检查更新',(() => { const u = window.AppUpdater?.getCached(APP_VERSION); return u ? '新版本 v' + u.version : 'v' + APP_VERSION; })())}
        </div>
        <div class="section-title">本机数据</div>
        <div class="group">
          ${menuRow('meReset','trash','清空本机数据','',true)}
        </div>
      </div>`;
    $('#meAutoUpdSw').onclick = () => {
      const next = st().settings.autoCheckUpdate === false;
      Store.updateSettings({ autoCheckUpdate: next });
      if (!next && window.HXDesktop) AppUpdater.cancel();
      const sw = p.querySelector('#meAutoUpdSw');
      sw.setAttribute('aria-checked', String(next));
      sw.querySelector('.ios-switch').classList.toggle('on', next);
    };
    $('#meCheckUpd').onclick = () => UI.checkForUpdate({ force: true });
    $('#meCxPrefs').onclick = () => {
      if (window.CxUI) CxUI.openPrefsSheet(cxCtx(), () => renderSettings(p));
    };
    $('#meCxAcc').onclick = () => switchTab('cx');
    $('#mePrice').onclick = () => UI.openPriceSheet();
    $('#meThreshold').onclick = () => UI.openThresholdSheet();
    $('#meBudget').onclick = () => {
      const sheet = openSheet(`<div class="sheet-title">每月电费预算</div>
        <div class="sheet-sub">按空调和照明用量估算</div>
        <input class="ios-input" type="number" inputmode="decimal" id="inBudget" min="0" step=".01" value="${s.monthlyBudget || ''}" placeholder="每月预算（元）">
        <button class="btn primary" id="saveBudget">保存</button>
        ${s.monthlyBudget ? '<button class="btn ghost" id="clearBudget">关闭预算</button>' : ''}`);
      const save = monthlyBudget => { Store.updateSettings({monthlyBudget}); closeSheet(); renderSettings(p); };
      sheet.querySelector('#saveBudget').onclick = () => {
        const input = sheet.querySelector('#inBudget');
        if (!(input.valueAsNumber > 0) || !input.validity.valid) return toast('请输入有效预算',false);
        save(input.valueAsNumber);
      };
      if (s.monthlyBudget) sheet.querySelector('#clearBudget').onclick = () => save(0);
    };
    const mode = p.querySelector('#meModeSw');
    if (mode) mode.onclick = () => {
      const manual = s.mode !== 'manual';
      Store.updateSettings({mode:manual ? 'manual' : 'demo'});
      mode.setAttribute('aria-checked',manual);
      mode.querySelector('.ios-switch').classList.toggle('on',manual);
    };
    $('#meReset').onclick = () => confirmAction('清空本机数据','删除本机账号、日程、待办、缓存、用电记录和设置，无法恢复。',() => Store.resetAll());
  }


  function exportCSV() {
    const csv = '\uFEFF' + Store.exportCSV();
    if (window.HXNative?.exportCsv) {
      HXNative.exportCsv(csv, `宿舍电费记录_${fmtDate(new Date())}.csv`);
      return;
    }
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `宿舍电费记录_${fmtDate(new Date())}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    if (!window.HXDesktop) toast('已导出 CSV');
  }

  /* =========================================================
   * 业务弹层
   * ========================================================= */
  const UI = {

    /* ---------- 慧新易校账号绑定 ---------- */
    openAccountSheet(roomOnly = false, preferCard = false) {
      const r = st().real;
      const XC_BUILDINGS = [];
      for (let i = 1; i <= 5; i++) XC_BUILDINGS.push({ v: String(i), n: `北${'一二三四五'[i - 1]}号楼` });
      for (let i = 6; i <= 10; i++) XC_BUILDINGS.push({ v: String(i), n: `南${'六七八九十'[i - 6]}号楼` });
      const hasFreshAuth = Real.tokenAgeOk();

      const sheet = openSheet(`
        <div id="accPick" style="display:none"></div>
        <div id="accForm">
        <div class="sheet-title">${roomOnly?(hasRoom()?'更换宿舍':'设置宿舍'):isReal()?'慧新易校账号':'绑定慧新易校账号'}</div>
        <div ${roomOnly?'hidden':''}>
          <input class="ios-input" id="accSid" style="margin-bottom:10px" placeholder="学号" aria-label="学号" autocomplete="username" value="${escHtml(r.studentId || '')}" inputmode="numeric">
          <div class="password-field">
            <input class="ios-input" id="accPwd" type="password" autocomplete="current-password" aria-label="密码" placeholder="${hasFreshAuth ? '密码（留空沿用）' : '密码'}">
            <button id="showPassword" aria-label="显示密码">${I.eye}</button>
          </div>
        </div>
        <div id="accDorm" ${preferCard?'hidden':''}>
        <div class="seg" id="campusSeg">
          <button class="seg-item ${r.campus !== 'xc' ? 'active' : ''}" data-value="hf">合肥校区</button>
          <button class="seg-item ${r.campus === 'xc' ? 'active' : ''}" data-value="xc">宣城校区</button>
        </div>
        <div id="hfPicker" style="display:${r.campus !== 'xc' ? 'block' : 'none'}; margin-bottom:10px">
          <div style="display:flex;gap:10px">
            <button class="btn ghost" id="hfBuilding" style="height:46px;font-size:0.9375rem">${r.hf ? escHtml(r.hf.base) : '选择楼栋'}</button>
            <button class="btn ghost" id="hfRoom" style="height:46px;font-size:0.9375rem">${r.hf ? escHtml(r.hf.roomName) : '选择房间'}</button>
          </div>
        </div>
        <div id="xcPicker" style="display:${r.campus === 'xc' ? 'block' : 'none'}; margin-bottom:10px">
          <div style="display:flex;gap:10px">
            <select class="ios-input" id="xcBuilding" aria-label="楼栋" style="flex:1">
              ${XC_BUILDINGS.map(b => `<option value="${b.v}" ${String(r.xcBuilding) === b.v ? 'selected' : ''}>${b.n}</option>`).join('')}
            </select>
            <input class="ios-input" id="xcRoom" aria-label="寝室号" style="flex:1" placeholder="寝室号（3位）" value="${r.xcRoom || ''}" inputmode="numeric" maxlength="3">
          </div>
        </div>
        </div>
        ${!roomOnly && !hasRoom() ? '<button type="button" class="text-link card-only" id="accCardOnly"></button>' : ''}
        <p id="accMsg" role="status"></p>
        <button class="btn primary" id="accLogin">${roomOnly?(hasRoom()?'确认更换':'确认宿舍'):isReal()?'保存':'登录并绑定'}</button>
        </div>`);

      const pwdField = sheet.querySelector('#accPwd');
      const reveal = sheet.querySelector('#showPassword');
      reveal.onclick = () => {
        const show = pwdField.type==='password';
        pwdField.type = show?'text':'password';
        reveal.innerHTML = show ? I.hidden : I.eye;
        reveal.setAttribute('aria-label',show?'隐藏密码':'显示密码');
      };
      const ctx = { campus: r.campus, hf: r.hf ? { ...r.hf } : null };
      const msg = (t, err) => { sheet.querySelector('#accMsg').textContent = t; sheet.querySelector('#accMsg').style.color = err ? 'var(--danger)' : 'var(--ios-label3)'; };

      const needAuth = async () => {
        if (roomOnly) return null; // 复用 Real.attempt 的只读续期逻辑

        const sid = sheet.querySelector('#accSid').value.trim();
        const pwd = sheet.querySelector('#accPwd').value;
        if (ctx.sid === sid && ctx.pwd === pwd) return ctx.token;
        if (sid === r.studentId && !pwd && hasFreshAuth && Real.tokenAgeOk()) return r.auth;
        if (!sid || !pwd) throw new Error('请先输入学号和密码登录');
        msg('登录中…');
        const token = await HuiXin.login(sid, pwd);
        Object.assign(ctx,{sid,pwd,token});
        return token;
      };

      setupSeg(sheet, v => {
        ctx.lookup = null;
        ctx.campus = v;
        msg('');
        sheet.querySelector('#hfPicker').style.display = v === 'hf' ? 'block' : 'none';
        sheet.querySelector('#xcPicker').style.display = v === 'xc' ? 'block' : 'none';
      });

      /* 楼栋：拉取级联列表，按「楼栋+表类型」分组配对出空调/照明两路 */
      sheet.querySelector('#hfBuilding').onclick = async () => {
        const request = ctx.lookup = Symbol();
        msg('正在获取楼栋…');
        try {
          const token = await needAuth();   // 尚未登录时，用表单输入的学号密码自动登录
          const list = await Real.options(null,token);
          if (!sheet.isConnected || sheet.inert || ctx.campus !== 'hf' || ctx.lookup !== request) return;
          const groups = Object.create(null);
          list.forEach(it => {
            const base = it.name.replace(/(空调|照明)$/, '');
            (groups[base] = groups[base] || {})[it.name.endsWith('空调') ? 'ac' : 'light'] = it.value;
          });
          const paired = Object.keys(groups)
            .filter(b => groups[b].ac && groups[b].light)
            .sort((a, b) => a.localeCompare(b, 'zh', { numeric: true }))
            .map(b => ({ name: b, ac: groups[b].ac, light: groups[b].light }));
          if (!paired.length) return msg('暂无可选楼栋',true);
          UI.inlinePicker(sheet.querySelector('#accPick'), '选择楼栋', paired, async item => {
            ctx.hf = { base: item.name, acBuilding: item.ac, lightBuilding: item.light, acRoom: null, lightRoom: null, roomName: '' };
            sheet.querySelector('#hfBuilding').textContent = item.name;
            sheet.querySelector('#hfRoom').textContent = '选择房间';
            sheet.querySelector('#hfRoom').click();
          }, sheet.querySelector('#accForm'));
          msg('');
        } catch (e) { if (ctx.lookup === request) msg(e.message, true); }
      };

      /* 房间：分别拉空调/照明房间列表，取交集，选择时记录两路编码 */
      sheet.querySelector('#hfRoom').onclick = async () => {
        if (!ctx.hf) return msg('请先选择楼栋', true);
        const request = ctx.lookup = Symbol();
        msg('正在获取房间列表…');
        try {
          const token = await needAuth();   // 兜底：楼栋步骤未走完时也能登录
          const [acList, lightList] = await Promise.all([
            Real.options(ctx.hf.acBuilding,token),
            Real.options(ctx.hf.lightBuilding,token)
          ]);
          if (!sheet.isConnected || sheet.inert || ctx.campus !== 'hf' || ctx.lookup !== request) return;
          const strip = n => n.replace(/(空调|照明)$/, '');
          const lightMap = new Map((lightList || []).map(it => [strip(it.name), it]));
          const rooms = (acList || [])
            .filter(it => lightMap.has(strip(it.name)))
            .map(it => ({ name: strip(it.name), ac: it.value, light: lightMap.get(strip(it.name)).value }))
            .sort((a, b) => a.name.localeCompare(b.name, 'zh', { numeric: true }));
          if (!rooms.length) return msg('该楼栋没有可用房间', true);
          UI.inlinePicker(sheet.querySelector('#accPick'), '选择房间', rooms, item => {
            ctx.hf.acRoom = item.ac;
            ctx.hf.lightRoom = item.light;
            ctx.hf.roomName = item.name;
            sheet.querySelector('#hfRoom').textContent = item.name;
            msg('');
          }, sheet.querySelector('#accForm'));
        } catch (e) { if (ctx.lookup === request) msg(e.message, true); }
      };

      const login = async (cardOnly = false) => {
        const sid = sheet.querySelector('#accSid').value.trim();
        const pwd = sheet.querySelector('#accPwd').value;
        if (!sid) return msg('请输入学号', true);
        const btn = sheet.querySelector('#accLogin');
        if (!cardOnly && ctx.campus==='xc' && !/^\d{3}$/.test(sheet.querySelector('#xcRoom').value.trim()))
          return msg('请输入 3 位寝室号',true);
        if (!cardOnly && ctx.campus==='hf' && (!ctx.hf?.acRoom || !ctx.hf?.lightRoom)) {
          sheet.querySelector(ctx.hf?.acBuilding?'#hfRoom':'#hfBuilding').click();
          return;
        }
        btn.disabled = true;
        ctx.lookup = null;
        sheet.querySelector('#accForm').inert = true;
        try {
          const auth = await needAuth();
          const patch = {
            studentId: sid, auth, authTs: pwd ? Date.now() : r.authTs,
            campus: ctx.campus, ends: {light:null,ac:null}
          };
          if (pwd) patch.password = pwd;
          if (cardOnly) Object.assign(patch,{cardOnly:true,hf:null,xcRoom:''});
          else if (ctx.campus === 'xc') {
            const room = sheet.querySelector('#xcRoom').value.trim();
            patch.xcBuilding = sheet.querySelector('#xcBuilding').value;
            patch.xcRoom = room;
          } else {
            patch.hf = ctx.hf;
          }
          if (!cardOnly) msg('正在验证宿舍电费…');
          const snapshot = cardOnly ? null : roomOnly ? await Real.attempt(a=>Real.queryAll(a,patch)) : await Real.queryAll(auth,patch);
          if (roomOnly) {
            delete patch.auth;
            delete patch.authTs;
            delete patch.password;
          }
          if (!sheet.isConnected || sheet.inert || r!==st().real) return;
          const commit = () => {
            applyBinding(patch,snapshot);
            closeSheet();
            switchTab(currentTab==='home' && !cardOnly?'overview':currentTab,true);
            toast(roomOnly?'宿舍已更新':'绑定成功');
          };
          if (!sameBinding(patch) && (st().days.length || st().transactions.length || st().readings.length)) {
            const form = sheet.querySelector('#accForm');
            form.hidden = true;
            const warning = sheet.querySelector('#accPick');
            warning.style.display = 'block';
            warning.innerHTML = `<div class="sheet-title">更换用电账户</div>
              <div class="sheet-sub">将清空本机用电记录和充值流水。</div>
              <button class="btn ghost" id="saveHistory">导出旧记录</button>
              <button class="btn destructive" id="replaceHistory" style="margin-top:10px">确认更换</button>
              <button class="btn ghost pick-back">返回</button>`;
            warning.querySelector('#saveHistory').onclick = exportCSV;
            warning.querySelector('#replaceHistory').onclick = commit;
            warning.querySelector('.pick-back').onclick = () => {
              warning.replaceChildren();
              warning.style.display = 'none';
              form.hidden = false;
              msg('');
            };
          } else commit();
        } catch (e) {
          msg(e.message || '绑定失败',true);
        } finally {
          sheet.querySelector('#accForm').inert = false;
          btn.disabled = false;
        }
      };
      const submit = sheet.querySelector('#accLogin');
      submit.onclick = () => login(preferCard);
      const cardOnlyBtn = sheet.querySelector('#accCardOnly');
      if (cardOnlyBtn) {
        const showMode = () => {
          ctx.lookup = null;
          sheet.querySelector('#accDorm').hidden = preferCard;
          if (!preferCard) window.dispatchEvent(new Event('resize'));
          cardOnlyBtn.textContent = preferCard ? '同时绑定宿舍' : '仅登录校园卡，暂不绑定宿舍';
          submit.textContent = preferCard ? '登录校园卡' : '登录并绑定';
          msg('');
        };
        cardOnlyBtn.onclick = () => { preferCard = !preferCard; showMode(); };
        showMode();
      }
    },

    /* ---------- 弹层内嵌选择器（在指定容器中切换视图，不销毁弹层） ---------- */
    inlinePicker(container, title, items, onPick, hideEl) {
      if (hideEl) hideEl.style.display = 'none';
      container.style.display = 'block';
      container.innerHTML = `
        <div class="sheet-title">${title}<button class="text-link pick-back">返回</button></div>
        ${items.length>6?`<div class="srch-bar">${I.search}<input type="search" aria-label="筛选" placeholder="输入名称或编号"></div>`:''}
        <div class="pick-results">
          ${items.map((it,i)=>`<button class="group-row clickable pick-item" data-i="${i}">
            <span class="row-main">${escHtml(it.name)}</span><span class="chev"></span>
          </button>`).join('')}
          <div class="empty-hint" hidden>无匹配项</div>
        </div>`;
      const input = container.querySelector('input');
      if (input) input.oninput = () => {
        const q = input.value.trim().toLowerCase();
        const rows = container.querySelectorAll('.pick-item');
        rows.forEach((row,i)=>row.hidden = !items[i].name.toLowerCase().includes(q));
        container.querySelector('.empty-hint').hidden = !!container.querySelector('.pick-item:not([hidden])');
      };
      const restore = () => {
        container.style.display = 'none';
        container.innerHTML = '';
        if (hideEl) hideEl.style.display = '';
      };
      container.querySelector('.pick-back').onclick = restore;
      container.querySelectorAll('.pick-item').forEach(el => el.onclick = () => {
        onPick(items[Number(el.dataset.i)]);
        restore();
      });
    },

    /* ---------- 真实充值（校园卡三步支付） ---------- */
    openRealPaySheet(meterKey, amount) {
      if (!(amount > 0)) return toast('请选择或输入充值金额', false);
      if (amount > 500) return toast('单笔充值不可超过 500 元', false);
      const r = st().real;
      if (!r.payloads[meterKey]) {
        return toast('请先回到概览页同步一次电费数据', false);
      }
      const m = meterInfo(meterKey);
      const room = r.campus === 'xc' ? `${r.xcBuilding} 号楼 ${r.xcRoom} 室` : `${r.hf.base} ${r.hf.roomName}`;
      UI.confirmCharge({
        amount, label:m.name, target:campusName()+' · '+room, icon:'zap',
        submit:psk=>Real.pay(meterKey,amount,psk),
        record:order=>Store.addRealTx(meterKey,amount,null,order),
        refresh:async()=>{
          const [ok] = await Promise.all([Real.sync(true),Real.syncCard()]);
          if (currentTab === 'recharge') render('recharge');
          return ok;
        }
      });
    },

    openPriceSheet() {
      const s = st().settings;
      const sheet = openSheet(`
        <div class="sheet-title">电价设置</div>
        <div style="display:flex;gap:10px;margin:12px 0 4px;align-items:center">
          <span style="width:64px;font-size:0.9375rem;font-weight:600;color:var(--ac-deep)">空调</span>
          <input class="ios-input" id="inAcPrice" type="number" step="0.01" min="0" value="${s.acPrice}">
          <span style="font-size:0.875rem;color:var(--ios-label3)">元/度</span>
        </div>
        <div style="display:flex;gap:10px;margin:10px 0 4px;align-items:center">
          <span style="width:64px;font-size:0.9375rem;font-weight:600;color:var(--light-deep)">照明</span>
          <input class="ios-input" id="inLPrice" type="number" step="0.01" min="0" value="${s.lightPrice}">
          <span style="font-size:0.875rem;color:var(--ios-label3)">元/度</span>
        </div>
        <button class="btn primary" id="savePrice" style="margin-top:16px">保存</button>
      `);
      sheet.querySelector('#savePrice').onclick = () => {
        const ac = Number(sheet.querySelector('#inAcPrice').value);
        const l = Number(sheet.querySelector('#inLPrice').value);
        if (!(ac > 0) || !(l > 0)) return toast('请输入有效电价', false);
        Store.updateSettings({ acPrice: ac, lightPrice: l });
        if (HuiXin.updateSyncConfig) HuiXin.updateSyncConfig({ acPrice: ac, lightPrice: l, lowThreshold: st().settings.lowThreshold });
        closeSheet(); toast('电价已更新');
        render(currentTab);
      };
    },

    openThresholdSheet() {
      const s = st().settings;
      const hasNativeNotify = !!(window.HXNative && HXNative.hasNotificationPermission);
      const granted = hasNativeNotify ? !!HXNative.hasNotificationPermission() : false;
      const sheet = openSheet(`
        <div class="sheet-title">低余额提醒（元）</div>
        <div class="sheet-sub">任一电表低于阈值时首页标红${hasNativeNotify ? '，后台巡检自动推送系统通知' : window.HXDesktop ? '，应用运行时低于阈值将推送桌面通知' : ''}（填 0 关闭）</div>
        <input class="ios-input" id="inTh" type="number" min="0" step="1" placeholder="填 0 关闭" value="${s.lowThreshold}" style="margin-top:8px">
        ${hasNativeNotify && !granted ? `<div class="notify-tip" id="thNotifyTip"><span>尚未开启系统通知权限，后台低电费无法弹窗提醒</span><button type="button" class="text-link" id="thGrantNotify">开启通知</button></div>` : ''}
        <button class="btn primary" id="saveTh" style="margin-top:16px">保存</button>
      `);
      const grantBtn = sheet.querySelector('#thGrantNotify');
      if (grantBtn) grantBtn.onclick = async () => {
        const ok = await ensureNativeNotifyPermission();
        const tip = sheet.querySelector('#thNotifyTip');
        if (ok && tip) tip.remove();
        toast(ok ? '已开启系统通知' : '未获得通知权限，可在系统设置中开启', ok);
      };
      sheet.querySelector('#saveTh').onclick = () => {
        const v = sheet.querySelector('#inTh').valueAsNumber;
        if (!(v >= 0)) return toast('请输入有效数值', false);
        Store.updateSettings({ lowThreshold: v });
        if (HuiXin.updateSyncConfig) HuiXin.updateSyncConfig({ lowThreshold: v, acPrice: st().settings.acPrice, lightPrice: st().settings.lightPrice });
        if (v > 0 && hasNativeNotify && !HXNative.hasNotificationPermission()) ensureNativeNotifyPermission();
        closeSheet(); toast('阈值已更新');
        render(currentTab);
      };
    },

    openMeterSheet(meter='ac',date=fmtDate(new Date()),saved) {
      const sheet = openSheet(`
        <div class="sheet-title">抄表</div>
        <div class="seg" id="meterSeg">
          ${meters().reverse().map(m=>`<button class="seg-item ${meter===m.key?'active':''}" data-value="${m.key}">${m.name}</button>`).join('')}
        </div>
        <input class="ios-input" aria-label="抄表日期" id="inDate" type="date" max="${fmtDate(new Date())}" value="${date}">
        <input class="ios-input" aria-label="电表读数" id="inReading" type="number" inputmode="decimal" min="0" step="any" placeholder="电表读数（度）">
        <div id="readingPreview" role="status"></div>
        <button class="btn primary" id="saveReading">保存读数</button>`);
      const input = sheet.querySelector('#inReading'), dateField = sheet.querySelector('#inDate');
      const preview = sheet.querySelector('#readingPreview'), button = sheet.querySelector('#saveReading');
      const drafts = new Map();
      const key = ()=>meter+date;
      function load() {
        const current = st().readings.find(r=>r.date===date && r.meter===meter);
        input.value = drafts.get(key()) ?? current?.reading ?? '';
        button.textContent = current ? '更新读数' : '保存读数';
        previewDelta();
      }
      function previewDelta() {
        const prior = st().readings.filter(r=>r.meter===meter && r.date<date).pop();
        const delta = input.valueAsNumber-(prior?.reading||0);
        const unit = st().settings[meter+'Price'];
        preview.textContent = !prior ? '首次抄表 · 基准读数' :
          '上次 '+prior.reading+' 度'+(Number.isFinite(delta) && delta>=0 ? '　+'+(+delta.toFixed(2))+' 度 · ¥'+money(delta*unit) : '');
      }
      setupSeg(sheet,v=>{meter=v;load();});
      dateField.onchange = ()=>{date=dateField.value;load();};
      input.oninput = ()=>{drafts.set(key(),input.value);previewDelta();};
      load();
      button.onclick = () => {
        if (!date || !dateField.validity.valid) return toast('请选择有效日期',false);
        const res = Store.addReading(meter,input.valueAsNumber,date);
        if (!res.ok) return toast(res.msg,false);
        closeSheet();
        if (saved) saved(date); else render(currentTab);
        toast(res.first ? '已保存基准读数' : `${meterName(meter)} +${res.delta} 度`);
      };
    },

    /* ---------- 洗衣/浴室：绑定手机号 ---------- */
    openPhoneSheet(kind) {
      const cfg = FEE_SVC[kind];
      const s = st();
      const sheet = openSheet(`
        <div class="sheet-title">${cfg.name} · 手机号</div>
        <input class="ios-input" id="inPhone" type="tel" maxlength="11" inputmode="numeric" placeholder="${cfg.provider}手机号" value="${s.settings[cfg.phoneKey] || ''}" style="margin-top:12px">
        <button class="btn primary" id="savePhone" style="margin-top:16px">保存</button>
        <button class="btn ghost" style="margin-top:10px" onclick="document.querySelector('.sheet-mask').click()">取消</button>
      `);
      sheet.querySelector('#savePhone').onclick = async () => {
        const v = sheet.querySelector('#inPhone').value.trim();
        if (!/^1\d{10}$/.test(v)) return toast('请输入 11 位手机号', false);
        if (v !== s.settings[cfg.phoneKey]) s.real[cfg.cacheKey] = null;
        Store.updateSettings({ [cfg.phoneKey]: v });
        closeSheet();
        toast('手机号已保存');
        render(currentTab);   // 当前页立即反映（我的行数值/首页角标/洗浴页自动重新查询）
      };
    },

    /* ---------- 洗衣/浴室：三步支付充值 ---------- */
    openFeePaySheet(kind, amount) {
      const cfg = FEE_SVC[kind];
      UI.confirmCharge({
        amount, label:cfg.name + ' · ' + cfg.provider,
        target:(st().settings[cfg.phoneKey] || '').trim(), icon:cfg.iconKey,
        submit:psk=>Real.payFeeitem(kind,amount,psk),
        refresh:async()=>{
          await Real.queryFeeService(kind);
          if (currentTab === cfg.key) renderFeeService($('#page-' + kind),kind,{auto:false});
          return true;
        }
      });
    },

    confirmCharge({amount,label,target,icon,submit,record,refresh}) {
      const r = st().real, price = '¥' + Number(amount).toFixed(2);
      const action = record ? 'doRealPay' : 'doFeePay';
      const sheet = openSheet(`
        <div class="sheet-title">确认充值</div>
        <div class="sheet-sub">${escHtml(label)} · ${escHtml(target)}</div>
        <div class="pay-summary">
          <span class="ps-l">充值金额</span><span class="ps-r">${price}</span>
        </div>
        <div class="pay-summary" style="margin-bottom:14px">
          <span class="ps-l">支付方式</span>
          <span class="ps-r" style="font-size:1.0625rem;color:var(--ios-label)">校园卡${(() => {
            if (st().settings.hideBalances) return '';
            const parts = [];
            if (r.cardYue != null) parts.push(`余额 ¥${money(r.cardYue)}`);
            if (r.cardPending != null) parts.push(`待圈存 ¥${money(r.cardPending)}`);
            return parts.length ? `（${parts.join(' · ')}）` : '';
          })()}</span>
        </div>
        <input class="ios-input psk-input" id="${record?'payPsk':'feePsk'}" type="password" maxlength="6" inputmode="numeric" aria-label="支付密码" placeholder="6 位支付密码" style="margin-bottom:14px">
        <button class="btn primary" id="${action}">${I[icon]} 支付 ${price}</button>
        <button class="btn ghost" style="margin-top:10px">取消</button>`);
      const field = sheet.querySelector('input'), btn = sheet.querySelector('#'+action);
      sheet.querySelector('.ghost').onclick = closeSheet;
      btn.onclick = async () => {
        if (btn.disabled || r !== st().real) return;
        if (!/^\d{6}$/.test(field.value)) {
          field.focus();
          return toast('请输入 6 位支付密码',false);
        }
        btn.disabled = true;
        btn.innerHTML = '<span class="spin"></span> 正在支付…';
        field.disabled = true;
        try {
          const order = await submit(field.value);
          if (st().real === r) record?.(order);
        } catch (e) {
          if (e.pendingOrder != null) {
            if (r !== st().real) return;
            const id = String(e.pendingOrder);
            const pending = r.pendingCharges || [];
            Store.bindReal({pendingCharges:[{id,label,price,ts:Date.now()},...pending.filter(x=>x.id!==id)]});
            sheet.innerHTML = `<div class="sheet-title">支付结果待确认</div>
              <div class="sheet-sub">${escHtml(label)} · ${price}<br>订单号 ${escHtml(String(e.pendingOrder))}</div>
              <button class="btn primary" id="checkCharge">查看缴费记录</button>
              <button class="btn ghost" style="margin-top:10px">关闭</button>`;
            sheet.querySelector('#checkCharge').onclick = () => { closeSheet(); switchTab('bills'); };
            sheet.querySelector('.ghost').onclick = closeSheet;
            return;
          }
          field.value = '';
          btn.disabled = field.disabled = false;
          btn.textContent = '支付 ' + price;
          return toast(e.message || '支付失败',false);
        }
        sheet.innerHTML = `
          <div class="pay-ok">
            <div class="ok-ring">${I.check}</div>
            <div class="ok-amount">+${price}</div>
            <h2>充值成功</h2>
            <p>${escHtml(label)} · 校园卡支付</p>
            <button class="btn primary" style="margin-top:20px" id="${record?'payDone':'feeDone'}">完成</button>
          </div>`;
        sheet.querySelector('button').onclick = async () => {
          closeSheet();
          if (st().real !== r) return;
          const ok = await refresh().catch(()=>false);
          toast(ok ? '余额已刷新' : '已充值，余额待同步',ok);
        };
      };
    },

    /* ---------- 校园卡余额 ---------- */
    openCardSheet() {
      const r = st().real;
      if (!isReal()) return UI.openAccountSheet(false,true);
      const sheet = openSheet(`
        <div class="sheet-title">校园卡余额</div>
        <div style="text-align:center;padding:8px 0 4px">
          <div style="font-size:2.75rem;font-weight:800;letter-spacing:-1px;font-variant-numeric:tabular-nums">
            <small style="font-size:1.125rem;font-weight:600;color:var(--ios-label3)">¥</small>${r.cardYue != null ? money(r.cardYue) : '—'}
          </div>
          ${r.cardPending != null ? `<div style="font-size:0.9375rem;font-weight:600;color:var(--ios-label2);margin-top:2px;font-variant-numeric:tabular-nums">待圈存 ¥${money(r.cardPending)}</div>` : ''}
          <div style="font-size:0.78125rem;color:var(--ios-label3);margin-top:4px">学号 ${escHtml(r.studentId)}</div>
        </div>
        <button class="btn ghost" id="cardRefresh" style="margin-top:10px">刷新余额</button>
        <button class="btn ghost" style="margin-top:10px" onclick="document.querySelector('.sheet-mask').click()">关闭</button>
      `);
      sheet.querySelector('#cardRefresh').onclick = async () => {
        const btn = sheet.querySelector('#cardRefresh');
        btn.innerHTML = '<span class="spin" style="border-color:rgba(0,122,255,.3);border-top-color:#007AFF"></span> 刷新中…';
        try {
          btn.disabled = true;
          const ok = await Real.syncCard();
          if (!sheet.isConnected || sheet.inert || r !== st().real) return;
          if (!ok) throw new Error('余额刷新失败');
          Real.homeStatus?.failed?.delete('card');
          if (currentTab === 'home') renderHome($('#page-home'),{auto:false});
          closeSheet();
          toast('余额已刷新');
        } catch (e) { toast(e.message || '刷新失败', false); btn.textContent = '刷新余额'; btn.disabled = false; }
      };
    },

    /* ---------- 内嵌官方 H5 服务页 ----------
     * 页面仍由学校服务器运行，本应用只负责装载与传登录态：
     *  - campus-card 族：官方支持 URL 参数 synjones-auth 免登（bundle 证实）
     *  - charge-app 族：URL 参数 token（电费官方页同款）
     *  - plat/merchant 族：附带 synjones-auth（页面不认时需在页面内登录一次，会话内保持） */
    openOfficial(name, path, opts = {}) {
      const r = st().real;
      const sep = path.includes('?') ? '&' : '?';
      const url = 'http://121.251.19.62' + path +
        (r.auth ? sep + (path.startsWith('/charge-app') ? 'token=' : 'synjones-auth=') + r.auth : '');
      const openEmbed = () => this.openEmbedViewer(name, url);
      if (!opts.confirm) { openEmbed(); return; }
      const sheet = openSheet(`
        <div class="sheet-title">${escHtml(name)}</div>
        <button class="btn primary" id="openOfficial" style="margin-top:14px">打开官方页</button>
        <button class="btn ghost" style="margin-top:10px" onclick="document.querySelector('.sheet-mask').click()">取消</button>
      `);
      sheet.querySelector('#openOfficial').onclick = () => {
        closeSheet();
        openEmbed();
      };
    },

    openEmbedViewer(name, url) {
      /* Windows 桌面端运行在 https://hfutbox.local，iframe 加载 http:// 校内页会触发混合内容拦截，
       * 改由宿主内嵌独立顶层 WebView2 覆盖层承载（免拦截、支持前进返回与另存为）。 */
      if (desktopBridge() && /^https?:\/\//i.test(url)) {
        desktopPost({ cmd: 'openOverlay', url, title: name || '官方页', webvpn: false });
        return;
      }
      /* 挂到 #screen 而非 #sheetRoot：closeSheet 会清空 sheetRoot，销毁确认弹层后打开的内嵌页 */
      const root = $('#screen') || document.body;
      const view = document.createElement('div');
      view.className = 'embed-view';
      view.innerHTML = `
        <div class="embed-head">
          <div class="embed-head-inner">
            <button class="embed-btn" id="embClose">‹ 关闭</button>
            <div class="embed-title">${escHtml(name)}</div>
            <button class="embed-btn" id="embExternal" title="在新窗口打开">↗</button>
          </div>
        </div>
        <div class="embed-frame-wrap">
          <iframe id="embFrame"></iframe>
          <div class="embed-loading" id="embLoading"><span class="spin"></span></div>
        </div>`;
      view.querySelector('#embFrame').src = url;
      root.appendChild(view);
      /* 用定时器而非 rAF 触发入场：rAF 在后台标签页/部分 WebView 会被节流导致弹层卡在屏外 */
      setTimeout(() => view.classList.add('show'), 30);
      view.querySelector('#embClose').onclick = () => {
        view.classList.remove('show');
        setTimeout(() => view.remove(), 340);
      };
      view.querySelector('#embExternal').onclick = () => window.open(url, '_blank');
      const frame = view.querySelector('#embFrame');
      const hideLoading = () => {
        const ld = view.querySelector('#embLoading');
        if (ld) { ld.classList.add('hide'); setTimeout(() => ld.remove(), 300); }
      };
      frame.addEventListener('load', hideLoading);
      setTimeout(hideLoading, 8000);   // 极慢或被拦截时也给出口（右上 ↗ 可换新窗口）
    },

    /* ---------- 首页置顶应用管理（开关 + 拖动排序） ---------- */
    openPinnedSheet() { editServices('pinned'); },

    /* ---------- 关于 ---------- */
    openAboutSheet() {
      const sheet = openSheet(`
        <img class="about-logo" src="favicon.png" alt="">
        <div class="sheet-title">工大盒子</div>
        <div class="sheet-sub">合肥工业大学校园服务工具 · v${APP_VERSION}</div>
        <div class="info-rows" style="margin-bottom:4px">
          <div class="info-row"><span class="ik">服务来源</span><span class="iv">慧新易校 · 信息门户 · 雨课堂 · 超星学习通 · 智慧笑联 · 凯路水控</span></div>
          <div class="info-row"><span class="ik">雨课堂致谢</span><span class="iv">工小湖 (StalinDev54/gongxiaohu)</span></div>
          <div class="info-row"><span class="ik">开源仓库</span><span class="iv"><button class="text-link" id="abRepo" style="padding:0;font-size:inherit">ItzAoneHax/HFUTBox</button></span></div>
          <div class="info-row"><span class="ik">隐私</span><span class="iv">账号与记录保存在本机</span></div>
          <div class="info-row"><span class="ik">性质</span><span class="iv">学生自制非官方工具</span></div>
        </div>
        <div class="license">Noto Sans SC · SIL OFL 1.1<br>工小湖 (gongxiaohu) · MIT License</div>
        <button class="btn ghost" style="margin-top:10px" onclick="document.querySelector('.sheet-mask').click()">完成</button>
      `);
      sheet.querySelector('#abRepo').onclick = () => AppUpdater?.openUrl(AppUpdater.REPO_URL);
    },

    /* ---------- 应用更新 ---------- */
    async checkForUpdate(opts = {}) {
      if (!window.AppUpdater) return;
      const { force = true } = opts;
      const rowBtn = $('#meCheckUpd');
      const valEl = rowBtn?.querySelector('.row-value');
      if (rowBtn) rowBtn.disabled = true;
      if (valEl) valEl.innerHTML = '<span class="spin"></span> 正在检查…';
      const res = await AppUpdater.check(APP_VERSION, { force });
      if (rowBtn && rowBtn.isConnected) rowBtn.disabled = false;
      if (valEl && valEl.isConnected) {
        valEl.textContent = res.hasUpdate ? `新版本 v${res.version}` : 'v' + APP_VERSION;
      }
      if (!res.ok) {
        if (!res.busy) toast(res.error || '检查更新失败', false);
        return;
      }
      if (res.hasUpdate) {
        UI.openUpdateSheet(res);
      } else if (res.empty) {
        toast('暂无已发布的线上版本');
      } else {
        toast(`当前已是最新版本 (v${APP_VERSION})`);
      }
      if (currentTab === 'me') renderMe($('#page-me'));
      if (currentTab === 'settings') renderSettings($('#page-settings'));
    },

    openUpdateSheet(info, event) {
      if (!window.AppUpdater || !info) return;
      const isNative = !!window.HXDesktop || !!window.HXNative?.downloadUpdate;
      const hasApk = !!info.assetUrl;
      const meta = [
        info.publishedAt ? '发布于 ' + AppUpdater.formatDate(info.publishedAt) : '',
        info.assetName ? info.assetName : '',
        info.assetSize ? AppUpdater.formatBytes(info.assetSize) : ''
      ].filter(Boolean).join(' · ');
      const notes = (info.body || '').trim();

      const render = (ev) => {
        const stUpd = AppUpdater.state;
        const unknownTotal = stUpd.percent < 0;
        const pct = unknownTotal ? 0 : Math.max(0, Math.min(100, stUpd.percent || 0));
        const progText = stUpd.total > 0
          ? `${AppUpdater.formatBytes(stUpd.loaded)} / ${AppUpdater.formatBytes(stUpd.total)}`
          : (AppUpdater.formatBytes(stUpd.loaded) || '准备下载…');
        const cur = $('#sheetRoot .sheet');
        if (ev?.state === 'progress' && cur?.dataset.upd === '1' && !cur.inert) {
          const bar = cur.querySelector('.upd-bar > i');
          const txt = cur.querySelector('.upd-prog-text');
          if (bar && txt) {
            bar.style.width = (unknownTotal ? 35 : pct) + '%';
            txt.innerHTML = `<span>${escHtml(progText)}</span><span>${unknownTotal ? '…' : pct + '%'}</span>`;
            return;
          }
        }
        const bodyHtml = `
          <div class="sheet-title">发现新版本</div>
          <div class="upd-ver">
            <span class="old">v${escHtml(APP_VERSION)}</span>
            <span>→</span>
            <span class="new">v${escHtml(info.version || info.tag || '')}</span>
          </div>
          ${meta ? `<div class="upd-meta">${escHtml(meta)}</div>` : ''}
          ${notes ? `<div class="upd-notes">${escHtml(notes)}</div>`:''}
          ${stUpd.downloading ? `
            <div class="upd-prog">
              <div class="upd-bar"><i style="width:${unknownTotal ? 35 : pct}%"></i></div>
              <div class="upd-prog-text"><span>${escHtml(progText)}</span><span>${unknownTotal ? '…' : pct + '%'}</span></div>
            </div>
            <button class="btn ghost" id="updCancel">取消下载</button>
          ` : stUpd.ready ? `
            ${stUpd.needPermission ? '<div class="upd-meta" style="color:var(--warm-deep)">请在系统设置中允许“安装未知应用”，返回后将自动继续安装。</div>' : ''}
            <button class="btn primary" id="updInstall">${window.HXDesktop?'重启并安装':'立即安装'}</button>
            <button class="btn ghost" id="updClose" style="margin-top:10px">${window.HXDesktop?'退出时安装':'稍后'}</button>
          ` : `
            ${stUpd.error ? `<div class="err-banner">${I.warn}<span>${escHtml(stUpd.error)}</span></div>` : ''}
            <button class="btn primary" id="updGo">${isNative && hasApk ? '立即下载更新' : (hasApk ? '下载新版本 APK' : '前往 GitHub 查看')}</button>
            <div class="upd-actions">
              ${hasApk ? '<button class="btn ghost" id="updBrowser">发布说明</button>':''}
              <button class="btn ghost" id="updSkip">忽略此版本</button>
            </div>
          `}`;
        const sheet = $('#sheetRoot .sheet');
        if (sheet && sheet.dataset.upd === '1' && !sheet.inert) {
          const grab = sheet.querySelector('.grab');
          sheet.innerHTML = '';
          if (grab) sheet.appendChild(grab);
          sheet.insertAdjacentHTML('beforeend', bodyHtml);
          bind(sheet);
        } else {
          const s = openSheet(bodyHtml);
          s.dataset.upd = '1';
          bind(s);
        }
      };

      const bind = sheet => {
        sheet.querySelector('#updGo')?.addEventListener('click', () => {
          if (!isNative || !hasApk) {
            AppUpdater.openUrl(hasApk ? info.assetUrl : (info.htmlUrl || AppUpdater.RELEASES_URL));
            return;
          }
          AppUpdater.download(info, ev => {
            const s = $('#sheetRoot .sheet');
            if (s && s.dataset.upd === '1' && !s.inert) render(ev);
          });
          render();
        });
        sheet.querySelector('#updCancel')?.addEventListener('click', () => AppUpdater.cancel());
        sheet.querySelector('#updInstall')?.addEventListener('click', () => AppUpdater.installPending());
        sheet.querySelector('#updClose')?.addEventListener('click', closeSheet);
        sheet.querySelector('#updBrowser')?.addEventListener('click', () => AppUpdater.openUrl(info.htmlUrl || AppUpdater.RELEASES_URL));
        sheet.querySelector('#updSkip')?.addEventListener('click', () => {
          AppUpdater.skipVersion(info.version);
          closeSheet();
          if (currentTab === 'me') renderMe($('#page-me'));
          if (currentTab === 'settings') renderSettings($('#page-settings'));
          toast(`已忽略 v${info.version}`);
        });
      };

      render(event);
    }
  };

  /* =========================================================
   * 首页（服务宫格 + 余额一览）
   * ========================================================= */
  const pinCatalog = () => Campus.catalog.filter(it => !['search','scan','me','timetable','agenda','cardyue'].includes(it.act));
  const HOME_CARDS = [
    {act:'agenda',name:'今日安排',icon:'calendar'},
    {act:'cx',name:'学习通课件与作业',icon:'cx'},
    {act:'tasks',name:'待办清单',icon:'tick'},
    {act:'exam',name:'考试倒计时',icon:'doc'},
    {act:'power',name:'近七天用电',icon:'zap'},
    {act:'focus',name:'专注自习',icon:'focus'}
  ];
  function editServices(mode) {
    const sheet = openSheet(`
      <div class="editor-head">
        <div class="seg" role="group" aria-label="编辑位置">
          <button class="seg-item ${mode==='pinned'?'active':''}" data-value="pinned">常用</button>
          <button class="seg-item" data-value="homeCards">卡片</button>
          <button class="seg-item ${mode==='quickbar'?'active':''}" data-value="quickbar">快捷栏</button>
        </div>
        <button class="text-link" id="serviceDone">完成</button>
      </div>
      <div class="srch-bar">${I.search}<input type="search" placeholder="查找服务" aria-label="查找服务" id="serviceFilter"></div>
      <button class="group-row" id="nextPref" role="switch" hidden><span class="row-main">顶部显示下一项</span><span class="ios-switch"></span></button>
      <div class="editor-list"></div>`);
    sheet.setAttribute('aria-label','编辑服务');
    const list = sheet.querySelector('.editor-list'), filter = sheet.querySelector('input');
    sheet.querySelector('#serviceDone').onclick = closeSheet;
    const selected = () => mode === 'quickbar' ? quickbar() : st().settings[mode].slice();
    let drag;
    function save(sel) {
      Store.updateSettings({[mode]:sel});
      if (mode === 'pinned') renderRail();
      if (mode === 'quickbar') {
        renderTabbar();
        setNav(currentTab);
      }
      if (currentTab === 'services') renderServices($('#page-services'));
      if (currentTab === 'home') renderHome($('#page-home'), {auto:false});
    }
    function paint(focusKey) {
      const quick = mode === 'quickbar', sel = selected();
      const cards = mode === 'homeCards';
      filter.closest('.srch-bar').hidden = cards;
      const pref = sheet.querySelector('#nextPref');
      pref.hidden = !cards;
      const enabled = st().settings.showNext !== false;
      pref.setAttribute('aria-checked',enabled);
      pref.lastElementChild.classList.toggle('on',enabled);
      pref.onclick = () => {
        Store.updateSettings({showNext:!enabled});
        if (currentTab==='home') renderHome($('#page-home'),{auto:false});
        paint();
      };
      const items = cards ? HOME_CARDS : quick ? QUICK_APPS.map(a => Campus.catalog.find(x => x.route === a.key)) :
        pinCatalog().filter(x => !quickbar().includes(x.route));
      const key = it => quick ? it.route : it.act;
      const matches = filter.value.trim() ? Campus.match(filter.value) : null;
      const visible = items.filter(it => cards || !matches || matches.includes(it) || it.name.includes(filter.value.trim()));
      const chosen = sel.map(k=>visible.find(it=>key(it)===k)).filter(Boolean);
      const rest = visible.filter(it=>!sel.includes(key(it)));
      const positions = new Map([...list.children].map(el=>[el.dataset.key,el.getBoundingClientRect().top]));
      const row = (it,on) => `<div class="choice-row" data-key="${key(it)}">
        <button class="group-row ${quick?'':'pin-row'}" data-act="${it.act}" data-k="${key(it)}" aria-pressed="${on}">
          <span class="menu-icon">${cards || quick ? I[it.icon] : CampusUI.icon(it.act)}</span>${it.name}
          <span class="choice-check">${on ? I.tick : I.plus}</span>
        </button>
        ${on && !matches && chosen.length>1 ? `<button class="sort-grip" aria-label="调整${it.name}顺序" title="拖动或用方向键排序">${I.grip}</button>` : ''}
      </div>`;
      list.id = cards ? 'homeCardList' : quick ? 'qbList' : 'pinList';
      list.innerHTML = (chosen.length || quick ? `<h3>已选 ${quick?sel.length:chosen.length}${quick?' / '+QUICK_MAX:''}</h3>` : '') +
        chosen.map(it=>row(it,true)).join('') + (rest.length && chosen.length ? (cards?'<h3>其他卡片</h3>':'<h3>其他服务</h3>') : '') +
        rest.map(it=>row(it,false)).join('') + (!visible.length ? '<div class="empty-hint">无匹配服务</div>' : '');
      for (const el of list.querySelectorAll('.choice-row')) {
        const y = positions.get(el.dataset.key);
        if (focusKey && !reducedMotion.matches && el.animate && y != null) {
          const dy = y - el.getBoundingClientRect().top;
          if (Math.abs(dy) <= 180 && dy) el.animate([{transform:`translateY(${dy}px)`},{transform:'none'}],
            {duration:180,easing:'ease-out'});
        }
        if (focusKey === el.dataset.key && document.documentElement.classList.contains('keyboard'))
          el.querySelector('.sort-grip, .group-row').focus();
      }
    }
    setupSeg(sheet,v=>{mode=v;filter.value='';sheet.scrollTop=0;paint();});
    filter.oninput = () => paint();
    list.onclick = e => {
      const btn = e.target.closest('[data-k]');
      if (!btn) return;
      const k = btn.dataset.k, sel = selected(), i = sel.indexOf(k);
      if (i >= 0) sel.splice(i,1);
      else if (mode === 'quickbar' && sel.length >= QUICK_MAX) return toast('快捷栏最多 3 个',false);
      else sel.push(k);
      save(sel);
      paint(k);
    };
    function move(row,offset) {
      const rows = [...list.querySelectorAll('.sort-grip')].map(b=>b.parentElement);
      const idx = rows.indexOf(row);
      const dest = Math.max(0, Math.min(rows.length-1,idx+offset));
      if (idx < 0 || dest === idx) return;
      const sel = selected(), k = row.dataset.key, to = sel.indexOf(rows[dest].dataset.key);
      sel.splice(sel.indexOf(k),1);
      sel.splice(to,0,k);
      save(sel);
      paint(k);
      if (document.documentElement.classList.contains('keyboard'))
        list.querySelector(`[data-key="${k}"] .sort-grip`)?.focus();
    }
    list.onkeydown = e => {
      if (!e.target.closest('.sort-grip') || !['ArrowUp','ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      move(e.target.parentElement,e.key==='ArrowUp'?-1:1);
    };
    list.onpointerdown = e => {
      const grip = e.target.closest('.sort-grip');
      if (!grip || !e.isPrimary) return;
      const row = grip.parentElement;
      drag = {row,y:e.clientY,id:e.pointerId};
      grip.setPointerCapture(e.pointerId);
      row.classList.add('moving');
    };
    list.onpointermove = e => {
      if (drag?.id === e.pointerId) drag.row.style.transform = `translateY(${e.clientY-drag.y}px)`;
    };
    list.onpointercancel = list.onpointerup = e => {
      if (drag?.id !== e.pointerId) return;
      const {row,y} = drag;
      drag = null;
      row.classList.remove('moving');
      row.style.transform = '';
      if (e.type === 'pointerup') move(row,Math.round((e.clientY-y)/row.offsetHeight));
    };
    paint();
  }
  function openService(act,fromRail=false) {
    const official = OFFICIALS.find(o => o.act === act);
    if (official) return UI.openOfficial(official.name, official.path, {});
    if (Campus.find(act) && !['search','settings','me','profile','onboarding'].includes(act)) {
      const recent = [act,...recentServices().filter(x=>x!==act)].slice(0,5);
      Store.updateSettings({recentServices:recent});
    }
    if (act === 'cardyue') return UI.openCardSheet();
    if (act === 'agenda') return openAgenda(fmtDate(new Date()));
    switchTab(Campus.find(act)?.route || act,false,false,fromRail);
  }
  function serviceGrid(items) {
    return `<div class="svc-grid">${items.map(it => `
      <button class="svc-item" data-act="${it.act}" style="--ink:${it.color}">
        <span class="svc-ico">${CampusUI.icon(it.act)}</span><span class="svc-name">${it.name}</span>
      </button>`).join('')}</div>`;
  }

  function homePins() {
    const catalog = pinCatalog(), quick = quickbar();
    return st().settings.pinned.map(Campus.find)
      .filter(x => x && catalog.includes(x) && !quick.includes(x.route));
  }
  function recentServices() {
    const recent = st().settings.recentServices;
    return Array.isArray(recent) ? recent.filter(x=>Campus.find(x)) : [];
  }
  function renderServices(p) {
    // 常用和快捷栏改变的是入口位置，分类目录始终完整。
    const more = new Set(['merc','nfc']);
    const groups = Campus.groups.filter(g=>g.title).map(g=>({
      title:g.title, items:g.items.filter(x=>!more.has(x.act))
    }));
    groups.push({title:'更多工具',items:[...more].map(Campus.find)});
    const recent = recentServices().map(Campus.find);
    if (recent.length) groups.unshift({title:'最近使用',items:recent});
    p.innerHTML = groups.map(g=>`<section class="service-section">
      <div class="section-head"><h2>${g.title}</h2></div>${serviceGrid(g.items)}
    </section>`).join('');
    wireServices(p);
  }

  function wireServices(p) {
    p.querySelectorAll('[data-act]').forEach(el => el.onclick = () => openService(el.dataset.act));
  }
  function readTasks() {
    let data;
    try { data = JSON.parse(localStorage.getItem('campus.tasks.v1')); } catch {}
    return Array.isArray(data) ? data.filter(t=>typeof t?.text === 'string') : [];
  }
  function taskDeadline(t) {
    if (!t.due) return '';
    const today = fmtDate(new Date()), date = t.due.slice(0,10);
    const label = date===today ? '今天' : date===addDays(today,1) ? '明天' :
      date.slice(0,4)===today.slice(0,4) ? date.slice(5) : date;
    return (!t.done && Date.parse(t.due)<Date.now() ? '已逾期 · ' : '') + label+' '+t.due.slice(11,16)+' 截止';
  }
  function taskRows(tasks,limit) {
    return tasks.map((t,i)=>({t,i})).sort((a,b)=>Number(!!a.t.done)-Number(!!b.t.done) ||
      (a.t.due || '9999').localeCompare(b.t.due || '9999'))
      .slice(0,limit).map(({t,i})=>`<div class="task-row">
      <button data-check="${i}" aria-label="${escHtml(t.text)}" aria-pressed="${!!t.done}">${I.tick}</button>
      <button data-task="${i}">${escHtml(t.text)}
        ${t.course || t.source === 'cx' ? `<small>${escHtml(t.course || '')}${t.source === 'cx' ? '<span class="cx-task-src">学习通</span>' : ''}</small>` : ''}
        ${t.due ? `<small class="${!t.done && Date.parse(t.due)<Date.now()?'late':''}">${escHtml(taskDeadline(t))}</small>` : ''}
      </button></div>`).join('');
  }
  function saveTasks(next) {
    try { localStorage.setItem('campus.tasks.v1',JSON.stringify(next)); }
    catch { toast('待办未保存，请检查本机存储',false); return false; }
    if (window.CX && CX.scheduleReminders) CX.scheduleReminders();
    const current = $('#page-home [data-widget="tasks"]');
    if (current) renderTasks(current);
    const page = $('#page-tasks');
    if (page) renderTasks(page);
    if (currentTab === 'search') renderSearch($('#page-search'));
    return true;
  }
  function editTask(tasks,index,source) {
    const task = tasks[index];
    const link = task || source;
    const isCxTask = !!(task && task.source === 'cx' && window.CX && window.CxUI);
    const isNotice = isCxTask && task.cxKind === 'notice';
    const cxNotice = isNotice ? CX.findNoticeForTask(task) : null;
    const cxWork = isCxTask && !isNotice ? CX.findWorkForTask(task) : null;
    const cxCourse = isCxTask ? CX.findCourseByKey(task.cxCourseKey || cxWork?.courseKey) : null;
    const sheet = openSheet(`<div class="sheet-title">${task?'编辑':'添加'}待办</div>
      ${link?.course ? `<div class="sheet-sub">${escHtml(link.course)}${isCxTask ? ' · 来自超星学习通' : ''}</div>` : (isCxTask ? '<div class="sheet-sub">来自超星学习通</div>' : '')}
      ${isCxTask ? `<div class="cx-task-links">
        ${cxWork ? '<button type="button" class="btn ghost" id="taskCxDetail">查看作业详情与附件</button>' : ''}
        <button type="button" class="btn ghost" id="taskCxCourse">${isNotice ? (cxNotice ? '查看原通知' : '前往课程通知') : cxCourse ? '打开课程资料' : '前往学习通'}</button>
      </div>` : ''}
      <form class="task-form"><input class="ios-input" maxlength="120" required aria-label="待办内容" placeholder="待办内容" value="${escHtml(link?.text||'')}">
      <label class="task-time">截止时间<input type="datetime-local" value="${escHtml(link?.due||'')}"></label>
      <div class="plan-choices"></div>
      <button class="btn primary" type="submit">${task?'保存':'添加'}</button></form>
      ${task?'<button class="btn ghost task-delete">删除</button>':''}`);
    const input = sheet.querySelector('input');
    const due = sheet.querySelector('[type=datetime-local]');
    const today = fmtDate(new Date());
    const presets = [['不限',''],['今晚',today+'T23:59'],['明晚',addDays(today,1)+'T23:59']];
    if (link?.lessonId != null) {
      const next = nextClassTime(link);
      if (next) presets.push(['下次课前',next]);
    }
    const choices = sheet.querySelector('.plan-choices');
    choices.innerHTML = presets.map(([label])=>`<button type="button">${label}</button>`).join('');
    const mark = () => presets.forEach(([,v],i)=>choices.children[i].setAttribute('aria-pressed',due.value===v));
    presets.forEach(([,v],i)=>choices.children[i].onclick=()=>{ due.value=v; mark(); });
    due.oninput=mark;
    mark();
    if (isCxTask) {
      sheet.querySelector('#taskCxDetail')?.addEventListener('click', () => {
        closeSheet();
        CxUI.openWorkDetailSheet(cxWork, cxCtx());
      });
      sheet.querySelector('#taskCxCourse')?.addEventListener('click', () => {
        if (cxNotice) return CxUI.openNoticeSheet(cxNotice, cxCtx());
        closeSheet();
        if (isNotice) return CxUI.openHubTab('notices', cxCtx());
        if (cxCourse) CxUI.openCourse(cxCourse, cxCtx(), { tab: 'materials' });
        else CxUI.openHubTab('works', cxCtx());
      });
    }
    input.focus();
    sheet.querySelector('form').onsubmit = e=>{
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return input.focus();
      const next = tasks.slice();
      const entry = {done:false,...link,text,due:due.value};
      if (task) next[index] = entry;
      else next.unshift(entry);
      if (saveTasks(next)) {
        closeSheet();
        if (source) toast('已加入待办',true,{label:'查看',fn:()=>switchTab('tasks')});
      }
    };
    if (task) sheet.querySelector('.task-delete').onclick = ()=>{
      const prev = tasks.slice();
      if (saveTasks(tasks.filter(t=>t!==task))) {
        if (task.source === 'cx' && task.sourceId && window.CX?.dismissTaskSource) {
          CX.dismissTaskSource(task.sourceId);
        }
        closeSheet();
        toast('已删除', true, {
          label: '撤销',
          fn: () => {
            if (task.source === 'cx' && task.sourceId && window.CX?.undismissTaskSource) {
              CX.undismissTaskSource(task.sourceId);
            }
            saveTasks(prev);
          }
        });
      }
    };
  }
  function renderTasks(box) {
    const standalone = box.id === 'page-tasks';
    const tasks = readTasks(), remaining = tasks.filter(t=>!t.done).length;
    const edit = index=>editTask(tasks,index);
    function all() {
      const doneCnt = tasks.filter(t => t.done).length;
      const sheet = openSheet(`<div class="sheet-title">待办清单</div>
        <div class="task-all"></div>
        ${doneCnt ? `<button class="btn ghost" id="clearDoneTasks" style="margin-top:12px">清除已完成（${doneCnt}）</button>` : ''}`);
      sheet.querySelector('.task-all').innerHTML = taskRows(tasks,tasks.length);
      const clearBtn = sheet.querySelector('#clearDoneTasks');
      if (clearBtn) clearBtn.onclick = () => clearCompleted(true);
      sheet.onclick = handle;
    }
    function clearCompleted(inSheet) {
      const prev = tasks.slice();
      if (saveTasks(tasks.filter(t=>!t.done))) {
        if (inSheet) closeSheet();
        toast('已清除已完成',true,{label:'撤销',fn:()=>saveTasks(prev)});
      }
    }
    function handle(e) {
      const b = e.target.closest('button');
      if (!b || b.id === 'clearDoneTasks') return;
      if (b.hasAttribute('data-all')) return tasks.length ? all() : edit();
      if (b.hasAttribute('data-task')) return edit(+b.dataset.task);
      if (!b.hasAttribute('data-check')) return;
      const index = +b.dataset.check;
      const next = tasks.slice();
      next[index] = {...next[index],done:!next[index].done};
      const panel = b.closest('.task-all');
      const container = panel||box;
      const positions = [...container.children].map(row=>[row.querySelector('[data-check]')?.dataset.check,row.getBoundingClientRect().top]);
      if (!saveTasks(next)) return;
      if (panel) {
        tasks[index] = next[index];
        panel.innerHTML = taskRows(tasks,tasks.length);
        const clr = panel.parentElement?.querySelector('#clearDoneTasks');
        const doneNow = tasks.filter(t => t.done).length;
        if (clr) {
          clr.hidden = !doneNow;
          clr.textContent = `清除已完成（${doneNow}）`;
        }
      }
      if (!reducedMotion.matches) for (const [i,top] of positions) {
        if (i==null) continue;
        const row = container.querySelector(`[data-check="${i}"]`)?.parentElement;
        if (!row) continue;
        const dy = top-row.getBoundingClientRect().top;
        if (dy) row.animate?.([{transform:`translateY(${dy}px)`},{transform:'none'}],{duration:200,easing:'ease-out'});
      }
      if (document.documentElement.classList.contains('keyboard'))
        container.querySelector(`[data-check="${index}"]`)?.focus({preventScroll:true});
    }
    if (standalone) {
      box.innerHTML = `<section class="home-widget">
        <div class="section-head"><h2>${remaining} 项未完成</h2>
        <button class="task-plus" data-task="-1" aria-label="添加待办">${I.plus}</button></div>
        ${tasks.length ? taskRows(tasks,tasks.length) : '<div class="empty-hint">暂无待办</div>'}
        ${tasks.length>remaining ? '<button class="btn ghost" data-clear>清除已完成</button>' : ''}</section>`;
      box.querySelector('[data-clear]')?.addEventListener('click',()=>clearCompleted(false));
      box.onclick = handle;
      return;
    }
    box.innerHTML = `<div class="section-head"><button data-all>待办清单 ${tasks.length?`<small>${tasks.length-remaining}/${tasks.length}</small> ${TT_CHEV_R}`:''}</button>
      <button class="task-plus" data-task="-1" aria-label="添加待办">${I.plus}</button></div>
      ${taskRows(tasks,3)}`;
    box.onclick = handle;
  }

  function renderHomeCards(p,today,time,shownExams) {
    const column = p.querySelector('.day-column'), agenda = column.querySelector('.day-preview');
    agenda.remove();
    for (const key of st().settings.homeCards) {
      if (key==='agenda') { column.append(agenda); continue; }
      if (key==='cx') {
        if (!window.CX || !window.CxUI || !CX.getSession()) continue;
        const box = document.createElement('section');
        box.className = 'home-widget';
        box.dataset.widget = key;
        column.append(box);
        CxUI.renderHomeCard(box, {
          ...cxCtx(),
          chevr: TT_CHEV_R,
          onHomeRefresh: () => { if (currentTab === 'home' && p.isConnected) renderHome(p, { auto: false }); }
        });
        continue;
      }
      if (key==='tasks') {
        const box = document.createElement('section');
        box.className = 'home-widget';
        box.dataset.widget = key;
        column.append(box);
        renderTasks(box);
        continue;
      }
      if (key==='focus') {
        const box = document.createElement('section');
        box.className = 'home-widget';
        box.dataset.widget = key;
        column.append(box);
        CampusTools.renderFocusHomeCard(box, { switchTab, I, chevr: TT_CHEV_R });
        continue;
      }
      const card = document.createElement('button');
      card.className = 'home-widget brief-card';
      card.dataset.widget = key;
      if (key==='exam') {
        const entry = examEntries(WebVpn.E5.cachedExams()||[],today,time)
          .find(x=>x.tm && !x.ended && !shownExams.has(x.tm.date+x.ex.name));
        if (entry) {
          const {ex,tm,days} = entry;
          card.innerHTML = `<span class="exam-count">${days===1?'明天':days?`<b>${days}</b>天后`:'今天'}</span>
            <span><small>考试 · ${days>1?tm.date.slice(5)+' ':''}${hhmm(tm.start)}</small><b>${escHtml(ex.name)}</b>
            ${examPlace(ex)?`<small>${escHtml(examPlace(ex))}</small>`:''}</span>${TT_CHEV_R}`;
          card.onclick = ()=>openAgenda(tm.date);
        } else {
          const cd = CampusTools.nearestCountdown(today);
          if (!cd) continue;
          card.innerHTML = `<span class="exam-count">${cd.days?`<b>${cd.days}</b>天后`:'今天'}</span>
            <span><small>倒数日 · ${cd.date.slice(5)}</small><b>${escHtml(cd.title)}</b></span>${TT_CHEV_R}`;
          card.onclick = ()=>switchTab('countdown');
        }
      } else if (key==='power') {
        if (!st().days.some(d=>d.date>=addDays(today,-6) && d.date<=today)) continue;
        const measured = new Set(st().days.map(d=>d.date));
        const data = Store.lastNDays(7).map(d=>measured.has(d.date)?d.ac+d.light:null);
        const max = Math.max(...data,0.01);
        card.innerHTML = `<span><small>近七天用电</small><b>${+data.reduce((a,b)=>a+b,0).toFixed(2)} 度</b></span>
          <span class="micro-bars" aria-hidden="true">${data.map(v=>v==null?'<i class="gap"></i>':`<i style="height:${Math.max(6,100*v/max)}%"></i>`).join('')}</span>${TT_CHEV_R}`;
        card.onclick = ()=>switchTab('trend');
      } else continue;
      column.append(card);
    }
  }
  function balanceRefreshButton(id, timeId, label = '') {
    return `<button id="${id}" class="balance-refresh" aria-label="刷新余额" aria-describedby="${timeId}">
      <small id="${timeId}">${label}</small>${I.refresh}</button>`;
  }

  function setBalanceRefreshing(button, busy, label = '') {
    button.disabled = busy;
    const time = button.querySelector('small');
    if (time) time.textContent = busy ? '更新中' : label;
  }

  function renderHome(p, opts = {}) {
    const s = st(), r = s.real, bound = isReal(), hidden = s.settings.hideBalances;
    const now = new Date(), today = fmtDate(now);
    const quick = quickbar();
    const pinned = homePins();
    const price = k => r.units?.[k] === 'kwh' ? s.settings[k + 'Price'] : 1;
    const acBalY = s.balances.ac == null ? null : s.balances.ac * price('ac');
    const lightBalY = s.balances.light == null ? null : s.balances.light * price('light');
    const balances = {
      elec: acBalY == null || lightBalY == null ? null : lightBalY + acBalY,
      washer:r.washer?.yue, bath:r.bath?.yue
    };
    const th = s.settings.lowThreshold;
    const acLow = hasRoom() && th > 0 && acBalY != null && acBalY < th;
    const lightLow = hasRoom() && th > 0 && lightBalY != null && lightBalY < th;
    const elecLow = acLow || lightLow;
    const amount = v => hidden ? '••••' : v == null ? '—' : '¥' + money(v);
    const showAgenda = s.settings.homeCards.includes('agenda');
    const days = scheduleDays(today,showAgenda ? 7 : 2);
    const [day,tomorrow] = days;
    const time = now.getHours() * 100 + now.getMinutes();
    const upcoming = day.courses.filter(c => c.t !== 'stop' && c.e > time);
    const preview = upcoming.length ? upcoming : tomorrow.courses.filter(c=>c.t !== 'stop');
    const showing = !upcoming.length && preview.length ? tomorrow : day;
    // 优先呈现正在进行或与当前安排冲突的考试。停课不计入占用。
    const exam = preview.find(c=>c.t==='exam' &&
      (ttMinutes(c.s)-ttMinutes(time)<=60 || c.s<preview[0].e));
    const first = showing===day && exam ? exam : preview[0];
    const lead = s.settings.showNext === false || !first ? [] : [first];
    const following = preview.find(c=>c!==first && c.s<first.e && c.e>first.s) || preview.find(c=>c!==first);
    if (lead.length && following && showing===day && (first.s<=time || first.conflict || first.t==='exam')) lead.push(following);
    const remaining = preview.filter(c=>!lead.includes(c));
    const visible = showAgenda ? remaining.slice(0,4-lead.length) : [];
    const fc = CampusTools.focus.state;
    const wash = Store.getWasherTimer();
    const washLeftMs = wash ? wash.endAt - Date.now() : 0;
    const yktLiveList = window.YktUI ? YktUI.getLiveLessons() : [];

    const eventLine = (c, leading) => {
      const live = showing===day && c.s<=time;
      const delta = ttMinutes(live?c.e:c.s)-ttMinutes(time);
      const progress = live ? 1-delta/Math.max(1,ttMinutes(c.e)-ttMinutes(c.s)) : 0;
      let when = showing!==day ? '明天' : live
        ? (['course','move'].includes(c.t)?'上课中':'进行中')+' · 剩 '+ttDuration(delta)
        : delta<=60 ? delta+' 分钟后' : '下一项';
      if (c===lead[1] && !c.conflict && c.s>=first.e && first.r && c.r && c.r!==first.r &&
          [first,c].every(x=>['course','move'].includes(x.t))) when = '换教室 · '+when;
      const urgent = c.t==='exam' || c.conflict;
      const note = lead.includes(c) || live ? when : '';
      return `<button class="campus-event${leading?' leading':''}${urgent?' urgent':''}" data-preview="${preview.indexOf(c)}"
        style="--dot:${urgent?'var(--warm-deep)':leading?'var(--ios-blue)':'var(--ios-label3)'};--elapsed:${progress*100}%">
        <span class="event-time">${hhmm(c.s)}<small>${hhmm(c.e)}</small></span><i></i>
        <span class="event-detail"><b>${escHtml(c.n)}</b>
          <small>${c.conflict?'<strong>时间重叠</strong> ':''}${c.r?`<span>${escHtml(c.r)}</span>`:''}${note?`<em>${note}</em>`:''}</small>
        </span>${TT_CHEV_R}</button>`;
    };
    const shortcut = act => pinned.some(x=>x.act===act) || quick.includes(Campus.find(act).route);
    const showPay = bound && !shortcut('paycode');
    const showTimer = fc.running && !s.settings.homeCards.includes('focus');
    p.innerHTML = `
      <div class="dash">
        <div class="campus-main">
          ${CampusUI.scene(now, day.week)}
          ${showAgenda || s.settings.showNext!==false ? syncLink(day.status==='ready'?showing:day) : ''}
          ${lead.map((c,i)=>eventLine(c,i===0)).join('')}
          ${wash ? `<button id="heroLivePill" class="campus-alert" data-wash-live="1">
            ${I.washer}<span class="hlp-text">${washLeftMs>0?'洗衣中 · 剩 '+fmtWashShort(washLeftMs):'预计已洗完'}</span>
            <span class="hlp-right">${escHtml(wash.label)} ${TT_CHEV_R}</span></button>` : ''}
          ${showTimer ? `<button id="focusLivePill" class="campus-alert">
            ${I.focus}<span class="hlp-text">专注中 ${CampusTools.focus.fmtTimer(fc.leftSec)}</span>
            <span class="hlp-right">${escHtml(fc.tag||'')} ${TT_CHEV_R}</span></button>` : ''}
          ${bound ? `<section class="campus-wallet">
            ${CampusUI.engraving()}
            <div class="wallet-head">
              <div class="wallet-label">校园卡余额<button id="maskBalance" aria-label="${hidden?'显示':'隐藏'}余额">${hidden ? I.hidden : I.eye}</button>
                ${balanceRefreshButton('hmRefresh','walletUpdated')}
              </div>
              <button class="wallet-money" data-act="cardyue">${amount(r.cardYue).replace('¥','<small>¥</small>')} ${TT_CHEV_R}
                ${r.cardPending>0 ? `<small>待圈存 ${amount(r.cardPending)}</small>` : ''}</button>
              ${showPay ? `<button class="wallet-pay" data-act="paycode">${I.qrcode} 付款码</button>`:''}
            </div>
            ${r.pendingCharges?.length ? `<button class="sync-note balance-retry" data-act="bills">${r.pendingCharges.length} 笔充值待核对 · 查看缴费记录 ${TT_CHEV_R}</button>` : ''}
            <div class="balance-strip">${Object.entries(balances).map(([act,v]) => {
              const power = act==='elec', low = power && elecLow;
              let label = Campus.find(act).name;
              if (power) {
                label = !hasRoom() ? '宿舍用电' : !low ? '电费合计' : acLow && lightLow ? '双表偏低' : acLow ? '空调偏低' : '照明偏低';
                if (low && acLow !== lightLow) v = acLow ? acBalY : lightBalY;
              }
              const value = power && !hasRoom() ? '设置宿舍' : power && acLow && lightLow
                ? `照明 ${amount(lightBalY)}<br>空调 ${amount(acBalY)}` : amount(v);
              return `<button class="bal-cell${low?' low':''}" data-bal-act="${act}">
                <small>${label}</small><strong>${value}</strong>
              </button>`;
            }).join('')}</div>
          </section>` : `<div class="home-account">
            <button id="hmCard">${I.card} 登录校园卡</button>
            <button id="hmBind">${I.zap} 绑定宿舍用电</button></div>`}
          <div class="campus-links"${pinned.length ? '' : ' data-empty'}>
            ${pinned.map(it=>`<button data-act="${it.act}">${CampusUI.icon(it.act)}<span>${it.name}</span></button>`).join('')}
            <button data-act="services">${CampusUI.icon('all')}<span>全部服务</span></button>
          </div>
        </div>
        <div class="day-column">
          <button id="homeGrades" hidden></button>
          ${yktLiveList.length ? `<section class="home-widget ykt-home-live" id="hmYktCard">
            <div class="section-head">
              <button id="hmYktHead"><i class="ykt-dot pulse" style="color:var(--light-deep)"></i>雨课堂 · 正在上课 ${TT_CHEV_R}</button>
              <span class="ykt-pill ok">${yktLiveList.length} 门</span>
            </div>
            <div class="ykt-hm-list">${yktLiveList.map((it, idx) => {
              const lid = String(it.lessonId || it.id || '');
              const checked = it.isCheckedIn || (window.YKT && YKT.isLessonCheckedIn(it));
              const needQr = !checked && (it.requiresDynamicCode || (window.YKT && YKT.dynamicQrLessons.has(lid)));
              const sub = [it.classroomName, it.teacherName].filter(Boolean).join(' · ');
              const badge = checked
                ? '<span class="ykt-pill ok">已签到</span>'
                : needQr
                ? '<span class="ykt-pill warn">需动态码</span>'
                : '<span class="ykt-pill">未签到</span>';
              return `<button class="ykt-hm-row" data-hmykt="${idx}">
                <span class="ykt-hm-main">
                  <div class="ykt-hm-title">${escHtml(it.courseName || it.title || '进行中课堂')}</div>
                  ${sub ? `<div class="ykt-hm-sub">${escHtml(sub)}</div>` : ''}
                </span>
                ${badge}
              </button>`;
            }).join('')}</div>
          </section>` : ''}
          <section class="day-preview" data-widget="agenda">
            <div class="section-head"><h2>${lead.length ? (remaining.length?'后续安排':'本周日程') : showing===day?'今日安排':'明日安排'}</h2>
              ${quick.includes('agenda')?'':`<button id="allAgenda" class="text-link">全部日程 ${TT_CHEV_R}</button>`}
            </div>
            <div class="home-week">
              ${days.map(d => `<button data-agenda-date="${d.date}" aria-label="${d.date} ${d.wk} ${d.courses.length}项"
                ${d === day ? 'aria-current="date"' : ''}>${d.wk}<strong>${+d.date.slice(-2)}</strong>${d.courses.length ? '<i></i>' : ''}</button>`).join('')}
            </div>
            ${visible.map(c=>eventLine(c,false)).join('')}
            ${!preview.length ? `<div class="campus-empty">
              ${day.status!=='ready' ? '本地日程' : day.holiday ? escHtml(day.holiday.label) : day.courses.length?'今天的安排已结束':'今天暂无安排'}
              <button id="newEvent" class="text-link">添加日程</button></div>` : ''}
          </section>
        </div>
      </div>`;
    wireServices(p);
    p.querySelectorAll('[data-bal-act]').forEach(b => b.onclick = () => {
      if (b.dataset.balAct === 'elec') {
        if (!hasRoom()) return UI.openAccountSheet(true);
        if (acLow !== lightLow && !Real.homeStatus?.failed.has('elec')) {
          rechargeMeter = acLow ? 'ac' : 'light';
          return switchTab('recharge');
        }
      }
      openService(b.dataset.balAct);
    });
    p.querySelector('[data-sync-table]')?.addEventListener('click',()=>switchTab('timetable'));
    p.querySelector('#allAgenda')?.addEventListener('click',()=>openAgenda(showing.date));
    p.querySelectorAll('[data-preview]').forEach(b=>b.onclick=()=>{
      const c = preview[+b.dataset.preview];
      if (c.lessonId!=null) {
        timetableTarget = {...c,date:showing.date};
        switchTab('timetable');
      } else if (c.t==='event') editEvent({},ttNotes().events.find(ev=>ev.id===c.id));
      else openAgenda(showing.date);
    });
    p.querySelectorAll('[data-agenda-date]').forEach(b=>b.onclick=()=>openAgenda(b.dataset.agendaDate));
    const add = p.querySelector('#newEvent');
    if (add) add.onclick = () => editEvent({date:showing.date});
    p.querySelector('#heroLivePill')?.addEventListener('click',()=>switchTab('washer'));
    p.querySelector('#focusLivePill')?.addEventListener('click',()=>switchTab('focus'));
    const shownExams = [...lead,...visible].filter(c=>c.t==='exam').map(c=>showing.date+c.n.replace(/（考试）$/,''));
    renderHomeCards(p,today,time,new Set(shownExams));
    const gradeNotice=p.querySelector('#homeGrades');
    const syncGrades=()=>{
      const n=GradeChanges.unread();
      gradeNotice.hidden=!n;
      gradeNotice.textContent=n ? n+' 门课程成绩有更新 ›' : '';
    };
    gradeNotice.onclick=()=>{ showGradeChanges=true; switchTab('grades'); };
    syncGrades();
    if (currentTab==='home') GradeChanges.check().then(()=>{
      if (currentTab==='home' && p.isConnected) syncGrades();
    });
    if (!visible.length && lead.length) {
      // 手机仅保留日程入口，桌面保留可选日期条。
      p.querySelector('.day-preview')?.classList.add('summary-only');
    }
    // 跨过双栏断点时移动原节点，保留监听器和用户选择的卡片顺序。
    p._timelineObserver?.disconnect();
    const main = p.querySelector('.campus-main'), column = p.querySelector('.day-column');
    const wallet = main.querySelector('.campus-wallet,.home-account');
    const agenda = column.querySelector('.day-preview');
    const links = main.querySelector('.campus-links');
    const agendaSlot = document.createComment('agenda');
    agenda?.before(agendaSlot);
    const mobileTitle = agenda?.querySelector('h2').textContent;
    const rows = agenda ? [...agenda.querySelectorAll('[data-preview]')] : [];
    const lastLead = [...main.querySelectorAll('[data-preview]')].pop();
    let split = false;
    function arrange() {
      if (!p.classList.contains('active')) return;
      const wide = getComputedStyle(main.parentElement).display==='grid';
      if (wide===split) return;
      split = wide;
      if (wide) column.prepend(wallet);
      else links.before(wallet);
      if (!agenda) return;
      agenda.querySelector('h2').textContent = wide ? '未来七天' : mobileTitle;
      if (wide) {
        main.querySelector('.campus-scene').after(agenda);
        if (lastLead) lastLead.after(...rows);
      } else {
        agendaSlot.after(agenda);
        agenda.append(...rows);
      }
    }
    if (window.ResizeObserver) {
      p._timelineObserver = new ResizeObserver(arrange);
      p._timelineObserver.observe(p);
      arrange();
    }
    const hmYktHead = p.querySelector('#hmYktHead');
    if (hmYktHead) hmYktHead.onclick = () => switchTab('ykt');
    p.querySelectorAll('[data-hmykt]').forEach(b => b.onclick = () => {
      const it = yktLiveList[+b.dataset.hmykt];
      if (it && window.YktUI) YktUI.enterLiveLesson(it, yktCtx());
    });
    if (washLeftMs > 0) ensureWasherTicker();
    if (opts.auto !== false && window.YKT && window.YktUI && YKT.getSession() && !YKT.getSession().isExpired && Date.now() - (renderHome._yktAt || 0) > 30000) {
      renderHome._yktAt = Date.now();
      YKT.getOnLesson().then(async list => {
        if (YKT.getPrefs().autoCheckin && list.length) await YKT.autoCheckinAll(list);
        const prevLen = YktUI.getLiveLessons().length;
        YktUI.setLiveLessons(list);
        if (currentTab === 'home' && p.isConnected && (list.length > 0 || prevLen > 0)) {
          renderHome(p, { auto: false });
        }
      }).catch(() => {});
    }
    if (opts.auto !== false && window.CX && window.CxUI && CX.getSession() && !CX.getSession().isExpired) {
      const cxUpdated = CX.getCache()?.updatedAt || 0;
      if (Date.now() - cxUpdated > 30 * 60 * 1000 && Date.now() - (renderHome._cxAt || 0) > 5 * 60 * 1000) {
        renderHome._cxAt = Date.now();
        CX.syncAll({ force: false }).then(() => {
          if (currentTab === 'home' && p.isConnected) {
            const cxBox = p.querySelector('[data-widget="cx"]');
            if (cxBox) CxUI.renderHomeCard(cxBox, { ...cxCtx(), chevr: TT_CHEV_R, onHomeRefresh: () => renderHome(p, { auto: false }) });
          }
        }).catch(() => {});
      }
    }
    if (p._unsubHomeFocus) p._unsubHomeFocus();
    p._unsubHomeFocus = CampusTools.focus.subscribe((fSt, doneMins) => {
      if (currentTab !== 'home' || !p.isConnected) return;
      if (doneMins != null) {
        if (doneMins > 0) toast(`完成 ${doneMins} 分钟专注`);
        renderHome(p, { auto: false });
        return;
      }
      const fwTime = p.querySelector('.fw-time');
      if (fwTime && fSt.running) fwTime.textContent = CampusTools.focus.fmtTimer(fSt.leftSec);
      const pill = p.querySelector('#focusLivePill .hlp-text');
      if (pill && showTimer && fSt.running) pill.textContent = `专注中 ${CampusTools.focus.fmtTimer(fSt.leftSec)}`;
    });
    if (!bound) {
      p.querySelector('#hmBind').onclick = () => UI.openAccountSheet();
      p.querySelector('#hmCard').onclick = () => UI.openAccountSheet(false,true);
      return;
    }
    p.querySelector('#maskBalance').onclick = () => {
      Store.updateSettings({hideBalances:!hidden});
      renderHome(p,{auto:false});
    };
    if (Real.homeStatus?.account !== r) Real.homeStatus = {account:r,failed:new Set()};
    const {failed} = Real.homeStatus;
    const labels = {card:'校园卡',elec:'电费',washer:'洗衣',bath:'热水'};
    const sources = {
      card: () => Real.syncCard(),
      ...(hasRoom() ? {elec: () => Real.sync(true)} : {})
    };
    for (const [key,cfg] of Object.entries(FEE_SVC)) {
      if (s.settings[cfg.phoneKey]?.trim()) sources[key] = () => Real.queryFeeService(key);
    }
    const activeKeys = Object.keys(sources);
    const failedKeys = activeKeys.filter(key => failed.has(key));
    const times = {card:r.cardSyncedAt,elec:r.lastSync,washer:r.washer?.ts,bath:r.bath?.ts};
    // 整卡共用已启用服务最近一次成功的时间，单项重试也会更新它。
    const updatedAt = Math.max(...activeKeys.map(key => times[key] || 0));
    let updateLabel = '';
    if (updatedAt) {
      const stamp = fmtTs(updatedAt);
      updateLabel = failedKeys.length === activeKeys.length ? '上次更新 '+stamp
        : stamp + (failedKeys.length ? ' 部分更新' : ' 更新');
    }
    const refBtn = p.querySelector('#hmRefresh');
    setBalanceRefreshing(refBtn,Real.homeRefreshing === r,updateLabel);
    const refresh = async (loud,keys=activeKeys) => {
      if (Real.homeRefreshing === r) return;
      Real.homeRefreshing = r;
      setBalanceRefreshing(refBtn,true);
      const live = () => currentTab === 'home' && r === st().real;
      try {
        await Promise.all(keys.map(async key => {
          let ok = false;
          try { ok = !!(await sources[key]()); } catch { /* 对应服务单独标记 */ }
          if (st().real !== r) return;
          if (ok) failed.delete(key); else failed.add(key);
          if (key === 'card' && live() && keys.length > 1) renderHome(p,{auto:false});
        }));
      } finally {
        if (Real.homeRefreshing === r) Real.homeRefreshing = null;
      }
      if (!live()) return;
      renderHome(p,{auto:false});
      if (loud && keys.every(k => !failed.has(k))) toast('余额已更新');
    };
    for (const key of failedKeys) {
      const retry = document.createElement('button');
      retry.className = 'sync-note balance-retry';
      retry.dataset.retry = key;
      retry.textContent = `${labels[key]}未更新 · 重试`;
      retry.onclick = () => refresh(true,[key]);
      retry.disabled = refBtn.disabled;
      p.querySelector('.campus-wallet').append(retry);
    }
    refBtn.onclick = () => {
      renderHome._yktAt = 0;
      if (window.YKT && window.YktUI && YKT.getSession() && !YKT.getSession().isExpired) {
        YKT.getOnLesson().then(async list => {
          if (YKT.getPrefs().autoCheckin && list.length) await YKT.autoCheckinAll(list);
          YktUI.setLiveLessons(list);
        }).catch(() => {});
      }
      refresh(true);
    };
    if (opts.auto !== false) refresh(false);
  }

  function menuRow(id, icon, name, value = '', danger = false) {
    return `<button class="group-row clickable menu-row ${danger?'destructive':''}" id="${id}">
      <span class="menu-icon">${I[icon]}</span>
      <span class="row-main">${name}</span><span class="row-value">${escHtml(value)}</span><span class="chev"></span>
    </button>`;
  }
  function renderMe(p) {
    const {real:r,settings:s} = st(), bound = isReal();
    const row = menuRow;
    const summary = window.OnboardingUI?.accountSummary(obCtx());
    p.innerHTML = `
      <section class="profile-block">
        <button id="meAccount"><span class="avatar">${I.user}</span><span>
          <b>${bound ? escHtml(r.studentId) : '绑定校园账号'}</b><small>${bound ? campusName() : '慧新易校'}</small></span><i class="chev"></i></button>
        ${bound ? row('meRoom','pin','宿舍',!hasRoom() ? '去设置' : r.campus === 'xc' ? r.xcBuilding + ' 号楼 ' + r.xcRoom : r.hf.base + ' ' + r.hf.roomName) : ''}
      </section>
      <div class="settings-column accounts">
        <div class="section-title">账号与服务</div>
        <div class="group">
          ${row('mePortal','portal','统一认证',s.webvpnUser || '未设置')}
          ${row('meYkt','rain','雨课堂',(() => { const ys = window.YKT && YKT.getSession(); return ys ? `${ys.name || ys.school_number || '已登录'} · ${YKT.serverOf(ys.server).short}` : '未登录'; })())}
          ${row('meCx','cx','超星学习通',(() => {
            const cs = window.CX && CX.getSession();
            if (!cs) return '未登录';
            if (cs.isExpired) return '会话已过期';
            const cnt = (CX.getCache()?.courses || []).filter(c => !c.archived).length;
            return `${cs.name || '已登录'}${cnt ? ` · ${cnt} 门课` : ''}`;
          })())}
          ${bound ? row('meProfile','user','个人信息') + row('meDevices','lock','设备管理') : ''}
          ${row('meWasherPhone','washer','洗衣机手机号',s.washerPhone || '未设置')}
          ${row('meBathPhone','droplet','浴室手机号',s.bathPhone || '未设置')}
          ${summary ? row('meGuide','flag','账号配置向导',`${summary.doneCount} / ${summary.total}${summary.doneCount===summary.total?' 已配置':''}`) : ''}
        </div>
      </div>
      <div class="settings-column">
        <div class="group">
          ${row('meLook','tune','外观与主题',Appearance.label())}
          ${!quickbar().includes('messages') ? row('meMessages','message','我的消息') : ''}
          ${row('meFeedback','doc','意见反馈')}
          ${row('meAbout','apps','关于工大盒子','v' + APP_VERSION)}
        </div>
        ${bound ? `<div class="group">${row('meUnbind','user','解除绑定','',true)}</div>` : ''}
      </div>`;
    const progress = p.querySelector('#meGuide .row-value');
    if (progress) {
      const {doneCount,total} = summary;
      progress.insertAdjacentHTML('afterbegin',`<span class="guide-steps" aria-hidden="true">${Array.from({length:total},(_,i)=>`<i class="${i<doneCount?'done':''}"></i>`).join('')}</span>`);
    }
    const cxVal = p.querySelector('#meCx .row-value');
    if (cxVal && window.CX && CX.getSession()?.isExpired) {
      cxVal.style.color = 'var(--danger-soft-text)';
    }
    const handlers = {
      meAccount:() => UI.openAccountSheet(false,!hasRoom()), meRoom:() => UI.openAccountSheet(true),
      mePortal:() => switchTab('portal'), meYkt:() => switchTab('ykt'), meCx:() => switchTab('cx'), meProfile:() => switchTab('profile'),
      meLook:() => switchTab('appearance'),
      meMessages:() => switchTab('messages'), meFeedback:() => switchTab('feedback'),
      meWasherPhone:() => UI.openPhoneSheet('washer'), meBathPhone:() => UI.openPhoneSheet('bath'),
      meGuide:() => switchTab('onboarding'),
      meDevices:() => switchTab('devices'), meAbout:() => UI.openAboutSheet(),
      meUnbind:() => confirmAction('解除绑定','停止电费同步，保留用电记录。',() => {
        Store.unbindReal();
        render('me');
        toast('已解除绑定');
      })
    };
    for (const [id,fn] of Object.entries(handlers)) {
      const el = p.querySelector('#' + id);
      if (el) el.onclick = fn;
    }
  }
  function confirmAction(label,detail,fn) {
    const sheet = openSheet(`<div class="sheet-title">${label}</div>
      <div class="sheet-sub">${detail}</div>
      <button class="btn destructive" id="confirmAction">${label}</button>
      <button class="btn ghost" id="cancelAction">取消</button>`);
    sheet.querySelector('#cancelAction').onclick = closeSheet;
    sheet.querySelector('#confirmAction').onclick = () => { closeSheet(); fn(); };
  }


  /* =========================================================
   * 系统通知权限 + 洗衣倒计时提醒 + 常用机位闲忙探测
   * ========================================================= */
  function ensureNativeNotifyPermission() {
    if (!window.HXNative || !HXNative.ensureNotification) return Promise.resolve(false);
    return new Promise(res => {
      let done = false;
      window.__notifyPerm = v => { if (!done) { done = true; res(v === true); } };
      try { HXNative.ensureNotification('window.__notifyPerm'); }
      catch { done = true; res(false); }
      setTimeout(() => { if (!done) { done = true; res(false); } }, 15000);
    });
  }

  function fmtWashClock(ts) {
    const d = new Date(ts);
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  function fmtWashShort(ms) {
    if (ms <= 0) return '已完成';
    if (ms >= 60000) return Math.ceil(ms / 60000) + 'm';
    return Math.max(1, Math.ceil(ms / 1000)) + 's';
  }
  function fmtWashCountdown(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  let washTickTimer = null;
  function syncWasherTick() {
    const t = Store.getWasherTimer();
    if (!t) {
      clearInterval(washTickTimer);
      washTickTimer = null;
      return;
    }
    const left = t.endAt - Date.now();
    if (left <= 0) {
      clearInterval(washTickTimer);
      washTickTimer = null;
      if (t.notified) return;
      Store.markWasherTimerNotified();
      if (navigator.vibrate) navigator.vibrate([80, 50, 80]);
      const modeTxt = t.modeName ? ` · ${t.modeName}` : '';
      desktopNotify('预计已洗完，记得去取衣', `${t.label || '洗衣机'}${modeTxt} 预计已洗完，记得及时前往取衣`);
      toast('预计已洗完，记得去取衣', true, { label: '查看', fn: () => switchTab('washer') });
      if (currentTab === 'washer') renderWasherExtras($('#page-washer'), false);
      if (currentTab === 'home') renderHome($('#page-home'), { auto: false });
      return;
    }
    const numEl = $('#washTimerNum');
    if (numEl && currentTab === 'washer') {
      numEl.textContent = fmtWashCountdown(left);
      const bar = $('#washTimerBar');
      if (bar) {
        const total = Math.max(1000, t.endAt - t.startAt);
        const pct = Math.max(2, Math.min(100, ((total - left) / total) * 100));
        bar.style.width = pct.toFixed(1) + '%';
      }
    }
    const pill = $('#heroLivePill[data-wash-live]');
    if (pill && currentTab === 'home') {
      const tx = pill.querySelector('.hlp-text');
      if (tx) tx.textContent = `洗衣中 · 剩 ${fmtWashShort(left)}`;
    }
  }
  function ensureWasherTicker() {
    const t = Store.getWasherTimer();
    if (!t) return;
    if (t.endAt <= Date.now()) {
      if (!t.notified) queueMicrotask(syncWasherTick);
      return;
    }
    if (!washTickTimer) washTickTimer = setInterval(syncWasherTick, 1000);
  }

  const xlStatusCache = new Map();   // deviceNo -> { state, text, ts }
  const XL_PROBE_TTL = 45000;

  async function probeOneWasher(dev) {
    try {
      const res = await Xiaolian.deviceInfo(dev.deviceNo, dev.tag);
      if (!res.ok) return { state: 'err', text: '查询失败', ts: Date.now() };
      const d = res.data || {};
      if (Number(d.openStatus) === 2) return { state: 'closed', text: '未开放', ts: Date.now() };
      if (!Xiaolian.isOnline(d.netType) && d.netType != null) return { state: 'offline', text: '离线', ts: Date.now() };
      if (!Xiaolian.auth() || !d.deviceId) return { state: 'online', text: '在线', ts: Date.now() };
      try {
        const m = await Xiaolian.useModes(d.deviceId);
        if (m.hasOrder && m.orderId) return { state: 'busy', text: '使用中', ts: Date.now() };
        return { state: 'idle', text: '空闲', ts: Date.now() };
      } catch {
        return { state: 'online', text: '在线', ts: Date.now() };
      }
    } catch {
      return { state: 'err', text: '网络异常', ts: Date.now() };
    }
  }

  function openWasherDeviceManageSheet(dev, onChanged) {
    const sheet = openSheet(`
      <div class="sheet-title">常用机位设置</div>
      <div class="sheet-sub">${escHtml(dev.location || dev.name || dev.deviceNo)} · ${escHtml(dev.deviceNo)}</div>
      <input class="ios-input" id="wdAlias" maxlength="20" placeholder="自定义备注（如 北三 1楼 左2）" value="${escHtml(dev.alias || '')}">
      <button class="btn primary" id="wdSave" style="margin-top:14px">保存备注</button>
      <button class="btn ghost" id="wdPin" style="margin-top:10px">${dev.pinned ? '取消置顶' : '置顶到最前'}</button>
      <button class="btn destructive" id="wdDel" style="margin-top:10px">移除此机位</button>
    `);
    sheet.querySelector('#wdSave').onclick = () => {
      Store.updateWasherDevice(dev.deviceNo, { alias: sheet.querySelector('#wdAlias').value });
      closeSheet();
      toast('机位备注已保存');
      if (onChanged) onChanged('save');
    };
    sheet.querySelector('#wdPin').onclick = () => {
      Store.updateWasherDevice(dev.deviceNo, { pinned: !dev.pinned });
      closeSheet();
      toast(dev.pinned ? '已取消置顶' : '已置顶机位');
      if (onChanged) onChanged('pin');
    };
    sheet.querySelector('#wdDel').onclick = () => {
      Store.removeWasherDevice(dev.deviceNo);
      xlStatusCache.delete(dev.deviceNo);
      closeSheet();
      toast('已移除常用机位');
      if (onChanged) onChanged('del');
    };
  }

  function renderWasherExtras(p, autoProbe = true) {
    if (!p || !p.isConnected) return;
    let host = p.querySelector('#washerExtras');
    if (!host) {
      host = document.createElement('div');
      host.id = 'washerExtras';
      p.appendChild(host);
    }
    const timer = Store.getWasherTimer();
    const devices = Store.washerDevices();
    let html = '';

    if (timer) {
      const left = timer.endAt - Date.now();
      const done = left <= 0;
      const total = Math.max(1000, timer.endAt - timer.startAt);
      const pct = done ? 100 : Math.max(2, Math.min(100, ((total - left) / total) * 100));
      html += `
        <section class="card wash-timer-card${done ? ' is-done' : ''}">
          <div class="wt-head">
            <span class="wt-title"><i class="wt-dot${done ? ' done' : ''}"></i>${done ? '预计已洗完，记得去取衣' : '正在洗衣'}</span>
            <strong class="wt-num" id="washTimerNum">${done ? '已到时' : fmtWashCountdown(left)}</strong>
          </div>
          <div class="wt-meta">${escHtml(timer.label)}${timer.modeName ? ' · ' + escHtml(timer.modeName) : ''} · 预计 ${fmtWashClock(timer.endAt)} 完成</div>
          <div class="wt-track" aria-hidden="true"><i id="washTimerBar" style="width:${pct.toFixed(1)}%"></i></div>
          <div class="wt-actions">
            <span class="wt-hint">${window.HXNative ? '到期将推送系统通知' : window.HXDesktop ? '保持应用打开将推送系统通知' : '保持页面打开将提示'}</span>
            <button type="button" class="text-link" id="washTimerDismiss">${done ? '已取衣' : '结束计时'}</button>
          </div>
        </section>`;
      if (!done) ensureWasherTicker();
    }

    if (devices.length) {
      const authed = !!(window.Xiaolian && Xiaolian.auth());
      html += `
        <div class="wash-fav-head">
          <span class="section-title" style="margin:0">常用机位</span>
          <button type="button" class="text-link wash-probe-btn" id="washProbeBtn">${I.refresh} 刷新闲忙</button>
        </div>
        ${!authed ? '<div class="wash-fav-note">登录笑联账号后可查看空闲 / 使用中状态</div>' : ''}
        <div class="group wash-fav-list">
          ${devices.map(d => {
            const stInfo = xlStatusCache.get(d.deviceNo);
            const title = d.alias || d.location || d.name || d.deviceNo;
            const tName = window.Xiaolian ? Xiaolian.deviceTypeName(d.deviceType) : '洗衣机';
            const subParts = [d.alias && d.location ? d.location : '', tName, d.deviceNo].filter(Boolean);
            const badgeCls = stInfo ? stInfo.state : 'idle-muted';
            const badgeText = stInfo ? stInfo.text : '点按使用';
            return `
            <div class="group-row wash-dev-row" data-wd-no="${escHtml(d.deviceNo)}">
              <button type="button" class="wash-dev-main" data-wd-open="${escHtml(d.deviceNo)}">
                <span class="wash-dev-title">${d.pinned ? `<i class="wd-star" aria-label="已置顶">${I.star}</i>` : ''}${escHtml(title)}</span>
                <span class="wash-dev-sub">${escHtml(subParts.join(' · '))}</span>
              </button>
              <span class="wash-status ${badgeCls}" data-wd-st="${escHtml(d.deviceNo)}">${escHtml(badgeText)}</span>
              <button type="button" class="wash-dev-edit" data-wd-edit="${escHtml(d.deviceNo)}" aria-label="编辑机位">${I.edit}</button>
            </div>`;
          }).join('')}
        </div>`;
    } else {
      html += '<p class="wash-fav-empty">扫码用过的洗衣机会自动记住，方便下次直接看闲忙与启动</p>';
    }

    host.innerHTML = html;

    const dismiss = host.querySelector('#washTimerDismiss');
    if (dismiss) dismiss.onclick = () => {
      Store.clearWasherTimer();
      renderWasherExtras(p, false);
      toast('已结束洗衣计时');
    };

    host.querySelectorAll('[data-wd-open]').forEach(btn => {
      btn.onclick = () => {
        const no = btn.dataset.wdOpen;
        const dev = devices.find(x => x.deviceNo === no);
        if (!dev) return;
        const tag = dev.tag || 'ad';
        openWasherDeviceSheet({ qrText: `https://www.xiaolianhb.com/${tag}/${no}`, deviceNo: no, tag });
      };
    });
    host.querySelectorAll('[data-wd-edit]').forEach(btn => {
      btn.onclick = e => {
        e.stopPropagation();
        const dev = devices.find(x => x.deviceNo === btn.dataset.wdEdit);
        if (dev) openWasherDeviceManageSheet(dev, () => renderWasherExtras(p, false));
      };
    });

    const probeAll = async force => {
      const btn = host.querySelector('#washProbeBtn');
      if (!devices.length || !window.Xiaolian) return;
      const now = Date.now();
      const targets = force ? devices : devices.filter(d => {
        const c = xlStatusCache.get(d.deviceNo);
        return !c || now - c.ts > XL_PROBE_TTL;
      });
      if (!targets.length) return;
      if (btn) btn.disabled = true;
      targets.forEach(d => {
        const el = host.querySelector(`[data-wd-st="${CSS.escape(d.deviceNo)}"]`);
        if (el) { el.className = 'wash-status loading'; el.textContent = '查询中'; }
      });
      let idx = 0;
      const worker = async () => {
        while (idx < targets.length) {
          const d = targets[idx++];
          const res = await probeOneWasher(d);
          xlStatusCache.set(d.deviceNo, res);
          if (!host.isConnected) return;
          const el = host.querySelector(`[data-wd-st="${CSS.escape(d.deviceNo)}"]`);
          if (el) { el.className = 'wash-status ' + res.state; el.textContent = res.text; }
        }
      };
      await Promise.all(Array.from({ length: Math.min(3, targets.length) }, worker));
      if (btn && btn.isConnected) btn.disabled = false;
    };

    const probeBtn = host.querySelector('#washProbeBtn');
    if (probeBtn) probeBtn.onclick = () => probeAll(true);
    if (autoProbe && devices.length) probeAll(false);
  }

  /* =========================================================
   * 洗衣 / 浴室（共用：第三方缴费服务页）
   * ========================================================= */
  function renderFeeService(p, kind, opts) {
    const cfg = FEE_SVC[kind];
    const s = st(), r = s.real;
    const iconSvg = I[cfg.iconKey];
    const phone = (s.settings[cfg.phoneKey] || '').trim();
    const cached = r[cfg.cacheKey];
    const cache = cached && cached.phone === phone && cached.feeitemid === feeitemIdFor(kind) ? cached : null;
    const sel = opts?.selection || { amount:50,custom:'' };
    const hero = (inner, action = '') => `
      <div class="svc-hero campus-balance ${kind}">
        ${CampusUI.servicePattern(kind)}
        <div class="sh-head">${iconSvg}<span>${cfg.name}</span>${action}</div>
        ${inner}
      </div>`;

    if (!isReal() || !phone) {
      const bind = !isReal();
      const id = bind ? 'fsBind' : 'fsPhone';
      p.innerHTML = hero(`<div class="sh-provider">${cfg.provider}</div>`) + `
        <button class="btn primary" id="${id}">${bind ? '绑定校园账号' : '设置手机号'}</button>
        ${kind === 'washer' ? `<button class="btn ghost scan-wash" id="fsScanUse">${I.scan} 扫码使用</button><div id="washerExtras"></div>` : ''}`;
      p.querySelector('#' + id).onclick = () => bind ? UI.openAccountSheet(false,true) : UI.openPhoneSheet(kind);
      if (kind === 'washer') {
        p.querySelector('#fsScanUse').onclick = openWasherScanSheet;
        renderWasherExtras(p, opts?.auto !== false);
      }
      return;
    }

    /* 查询失败且无缓存：错误态 */
    if (opts && opts.err && !cache) {
      p.innerHTML = hero(`<div class="sh-balance">—</div><div class="sh-sub">${phone}</div>`) + `
        <div class="err-banner">${I.warn.replace('<svg', '<svg width="18" height="18"')}
          <span>${escHtml(opts.err)}<br>请核对${cfg.provider}手机号</span></div>
        <div style="display:flex;gap:10px">
          <button class="btn ghost" id="fsRetry" style="flex:1">重新查询</button>
          <button class="btn ghost" id="fsFixPhone" style="flex:1">修改手机号</button>
        </div>
        ${kind === 'washer' ? `
        <button class="btn ghost" id="fsScanUse" style="margin-top:10px;width:100%">${I.scan.replace('<svg', '<svg width="18" height="18" style="vertical-align:-4px"')} 扫码使用</button>
        <div id="washerExtras"></div>` : ''}`;
      p.querySelector('#fsRetry').onclick = () => refresh(true);
      p.querySelector('#fsFixPhone').onclick = () => UI.openPhoneSheet(kind);
      const scanErrBtn = p.querySelector('#fsScanUse');
      if (scanErrBtn) scanErrBtn.onclick = () => openWasherScanSheet();
      if (kind === 'washer') renderWasherExtras(p, false);
      if (!opts || opts.auto !== false) refresh(false);
      return;
    }

    /* 主视图：余额 + 账户信息 + 充值 */
    const showRows = cache && cache.show
      ? Object.keys(cache.show).map(k => ({ k, v: String(cache.show[k]) })) : [];
    const updated = cache?.ts ? fmtTs(cache.ts) : '';
    const updateLabel = updated ? (opts?.err ? '上次更新 '+updated : updated+' 更新') : '';
    p.innerHTML = hero(`
        <div>
          <div class="sh-balance">${cache && cache.yue != null ? `<small>¥</small>${money(cache.yue)}` : '—'}</div>
          <div class="sh-sub">${phone}</div>
        </div>`, balanceRefreshButton('fsRefresh',kind+'Updated',updateLabel))
      + (showRows.length ? `
        <div class="info-rows">
          ${showRows.map(row2 => `<div class="info-row"><span class="ik">${escHtml(row2.k)}</span><span class="iv">${escHtml(row2.v)}</span></div>`).join('')}
        </div>` : '')
      + (opts && opts.err ? `<div class="err-banner">${I.warn.replace('<svg', '<svg width="18" height="18"')}<span>${escHtml(opts.err)}</span></div>` : '')
      + `
      ${kind === 'washer' ? `
      <button class="btn ghost scan-wash" id="fsScanUse">${I.scan} 扫码使用</button>
      <div id="washerExtras"></div>` : ''}
      ${amountPicker([10,50,100],'fsCustom')}`;
    wireAmounts(p,sel,amt=>UI.openFeePaySheet(kind,amt));
    p.querySelector('#fsRefresh').onclick = () => refresh(true);
    const scanUseBtn = p.querySelector('#fsScanUse');
    if (scanUseBtn) scanUseBtn.onclick = () => openWasherScanSheet();
    if (kind === 'washer') renderWasherExtras(p, opts?.auto !== false);
    if (!opts || opts.auto !== false) refresh(false);

    async function refresh(loud) {
      const marker = p.querySelector('.svc-hero');
      const button = p.querySelector('#fsRefresh,#fsRetry');
      if (button?.disabled) return;
      if (button) setBalanceRefreshing(button,true);
      try {
        await Real.queryFeeService(kind);
        if (currentTab !== cfg.key || !marker?.isConnected) return;
        const focused = document.activeElement === p.querySelector('#fsCustom');
        renderFeeService(p, kind, { auto:false,selection:sel });
        if (focused) p.querySelector('#fsCustom')?.focus({preventScroll:true});
        if (loud) toast('已刷新最新余额');
      } catch (e) {
        if (currentTab !== cfg.key || !marker?.isConnected) return;
        if (!cache && sel.custom) {
          if (button) setBalanceRefreshing(button,false);
          toast(e.message || '余额查询失败',false);
          return;
        }
        renderFeeService(p, kind, { auto:false,selection:sel,err:e.message || '查询失败' });
        if (loud) toast(e.message || '查询失败', false);
      }
    }
  }

  /* =========================================================
   * 缴费记录（真实充值流水：电费 / 洗衣 / 浴室）
   * ========================================================= */
  function renderBills(p) {
    const r = st().real;
    if (!isReal()) return unboundGuide(p,'blBind');
    const elecId = r.campus === 'xc' ? 414 : 408;
    const bathId = r.campus === 'xc' ? 445 : 448;
    const fees = [
      { feeitemid: elecId, name: r.campus === 'xc' ? '电费（宣城校区）' : '电费（合肥校区）', icon: 'zap', color: '#2E6BE8', filter: 'elec' },
      { feeitemid: 416, name: '洗衣机充值', icon: 'washer', color: '#0E9DB8', filter: 'washer' },
      { feeitemid: bathId, name: '浴室充值', icon: 'droplet', color: '#F5527B', filter: 'bath' }
    ];
    p.innerHTML = `
      <div class="seg" id="billSeg">
        <button class="seg-item active" data-value="all">全部</button>
        <button class="seg-item" data-value="elec">电费</button>
        <button class="seg-item" data-value="washer">洗衣</button>
        <button class="seg-item" data-value="bath">浴室</button>
      </div>
      <div id="billBody"><div class="empty-hint" style="padding:30px 0 10px">正在查询缴费记录…</div></div>
`;

    const state = { v:'all', list:[], loaded:false };
    const body = p.querySelector('#billBody');
    for (const item of r.pendingCharges || []) {
      const note = document.createElement('div');
      note.className = 'group pending-charge';
      note.innerHTML = `<div class="group-row"><div class="row-main">
        <b>待核对 · ${escHtml(item.label)} ${escHtml(item.price)}</b>
        <div class="row-sub">${fmtTs(item.ts)} · 订单号 ${escHtml(item.id)}</div>
        </div><button class="text-link">已核对</button></div>`;
      note.querySelector('button').onclick = ()=>{
        if (r !== st().real) return;
        Store.bindReal({pendingCharges:r.pendingCharges.filter(x=>x.id!==item.id)});
        note.remove();
        toast('已移除核对提示',true,{label:'撤销',fn:()=>{
          if (r!==st().real) return;
          Store.bindReal({pendingCharges:[item,...r.pendingCharges]});
          if (currentTab==='bills') renderBills(p);
        }});
      };
      body.before(note);
    }
    const filters = document.createElement('div');
    filters.className = 'srch-bar bill-filters';
    filters.innerHTML = `${I.search}<input type="search" aria-label="筛选缴费记录" placeholder="项目、房间或金额">
      <select aria-label="缴费月份"><option value="">全部月份</option></select>`;
    body.before(filters);
    const query = filters.querySelector('input'), month = filters.querySelector('select');
    query.oninput = month.onchange = update;

    async function load() {
      body.innerHTML = skeletonHtml(4);
      try {
        const results = await Real.attempt(async auth =>
          Promise.all(fees.map(async f => ({ f, list: await HuiXin.turnover(auth, f.feeitemid) })))
        );
        if (!body.isConnected || st().real!==r) return;
        state.list = [];
        results.forEach(({ f, list }) => list.forEach(t => state.list.push({ ...t, _fee: f })));
        state.list.sort((a,b)=>String(b.createdate).localeCompare(String(a.createdate)));
        for (const m of new Set(state.list.map(t=>t.createdate?.slice(0,7)).filter(Boolean))) month.add(new Option(m,m));
        month.hidden = month.length<3;
        state.loaded = true;
        update();
      } catch (e) {
        body.innerHTML = `<div class="empty-hint" style="padding:30px 0 10px">${I.warn}<br>查询失败：${escHtml(e.message || '请稍后重试')}</div><button class="btn ghost">重试</button>`;
        body.querySelector('button').onclick = load;
      }
    }

    function update() {
      if (!state.loaded) return;
      const kw = query.value.trim().toLowerCase();
      const list = state.list.filter(t=>(state.v==='all'||t._fee.filter===state.v) &&
        (!month.value || t.createdate?.startsWith(month.value)) &&
        [t._fee.name,t.createdate,t.abstracts,Number(t.tranamt).toFixed(2)].some(v=>String(v||'').toLowerCase().includes(kw)));
      if (!list.length) {
        body.innerHTML = `<div class="empty-hint">${I.bill}<br>暂无缴费记录</div>`;
        return;
      }
      const total = list.reduce((sum,t)=>sum+Math.round(Number(t.tranamt||0)*100),0)/100;
      body.innerHTML = `<div class="ledger-total"><span>${list.length} 笔</span><b>合计 ¥${money(total)}</b></div>
        <div class="group">${list.map(t => {
        const f = t._fee;
        // abstracts 形如 "校区-合肥工业大学;楼栋-翡翠湖8号北楼空调;房间-翡翠湖8北107空调"，
        // 校区段冗余、前缀无信息量，压缩后仍超宽由 CSS 两行截断兜底
        const desc = (t.abstracts || '').split(';')
          .filter(s => s && !s.startsWith('校区-'))
          .map(s => s.replace(/^(楼栋|房间)-/, ''))
          .join(' · ');
        return `
        <div class="group-row bill-row" style="padding:12px 16px">
          <div class="row-icon" style="background:${f.color};width:34px;height:34px;border-radius:10px">${I[f.icon]}</div>
          <div class="row-main">
            <div class="row-title" style="font-size:0.9375rem">${f.name}</div>
            <div class="row-sub">${escHtml((t.createdate || '').replace('T',' '))}${desc ? ' · '+escHtml(desc) : ''}</div>
          </div>
          <div class="row-value strong" style="color:var(--light-deep)">+¥${Number(t.tranamt || 0).toFixed(2)}</div>
        </div>`;
      }).join('')}</div>`;
    }

    setupSeg(p, () => {});
    p.querySelector('#billSeg').onclick = e => {
      const it = e.target.closest('.seg-item'); if (!it) return;
      state.v = it.dataset.value; update();
    };
    load();
  }

  /* =========================================================
   * 校园卡原生服务（付款码 / 认证码 / 卡包 / 挂失·解挂 / 消费账单 / 消息 / 反馈）
   * 全部直连学校接口，自动用已保存账号登录；失败 toast 并返回首页
   * ========================================================= */
  function serviceError(p,e) {
    const note = document.createElement('div');
    note.className = 'card empty-hint';
    note.setAttribute('role','status');
    note.textContent = e.message || '读取失败';
    p.replaceChildren(note);
  }
  async function svcAuth(p) {
    try { return await Real.ensureAuth(); }
    catch (e) {
      if (p) serviceError(p,e); else toast(e.message || '登录失败',false);
      return null;
    }
  }
  function roomGuide(p) {
    p.innerHTML = `<div class="campus-access">${CampusUI.accessHeader('overview','尚未设置宿舍')}
      <button class="btn primary" id="setRoom">选择宿舍</button></div>`;
    p.querySelector('#setRoom').onclick = () => UI.openAccountSheet(true);
  }
  function unboundGuide(p, btnId) {
    const service = Campus.catalog.find(it => it.route === p.id.slice(5));
    p.innerHTML = `<div class="campus-access">
      ${CampusUI.accessHeader(service?.act || 'cardbag','尚未绑定慧新易校')}
      <button class="btn primary" id="${btnId}">绑定校园账号</button>
    </div>`;
    p.querySelector('#' + btnId).onclick = () => UI.openAccountSheet(false,!['obBind','rcBind'].includes(btnId));
    return p.querySelector('.campus-access');
  }

  /* ---------- 付款码 / 认证码（动态码 + 二维码，自动轮换；离线时展示本地缓存批次） ---------- */
  let codeTimer = null, codeTick = null;
  function renderCodePage(p, kind) {
    if (!isReal()) {
      return unboundGuide(p,'cdBind');
    }
    const cfg = CODE_KIND[kind];
    p.innerHTML = `
      <div class="card code-card">
        <div class="qr-shell" id="qrShell" hidden><div id="qrBox"></div></div>
        <div class="code-num" id="codeNum" role="status">正在获取动态码…</div>
        <div class="code-balance">校园卡余额 <b id="codeYue">—</b></div>
        <div class="offline-chip" id="codeOfflineChip" style="display:none">离线缓存码</div>
      </div>
      <button class="btn ghost" id="codeRefresh">${I.refresh.replace('<svg', '<svg width="17" height="17" style="vertical-align:-3px"')} 立即刷新</button>
      <div class="group" style="margin-top:14px">
        ${menuRow('codeGoOffline','qrcode','离线码')}
        ${kind === 'paycode' ? menuRow('codeGoSort','apps','付款码排序') : ''}
      </div>`;

    const account = st().real;
    const live = () => currentTab === kind && marker.isConnected && account === st().real;
    const marker = p.querySelector('#qrBox');
    const state = { codes: [], idx: 0, offline: false, cache: null, busy:false };
    clearInterval(codeTimer); clearInterval(codeTick);
    p.querySelector('#codeGoOffline').onclick = () => switchTab('offlinecode');
    if (kind === 'paycode') p.querySelector('#codeGoSort').onclick = () => switchTab('codesort');

    /* 离线状态行：缓存条数 / 获取时间 / 批次有效期 */
    function renderOfflineStatus() {
      const chip = p.querySelector('#codeOfflineChip');
      if (!chip) return;
      if (state.offline && state.cache) chip.style.display = '';
      else chip.style.display = 'none';
    }

    /* 仅断网时回退到仍在有效期内的本机批次。 */
    function useCache() {
      const c = Store.getCodeCache(kind);
      if (!c || !Array.isArray(c.barcode) || !c.barcode.length) return false;
      const expireMs = (c.expires || 0) * 1000;
      if (!(expireMs > 0 && Date.now() >= c.time && Date.now() - c.time < expireMs)) return false;
      state.codes = c.barcode; state.idx = 0; state.offline = true; state.cache = c;
      showCode();
      renderOfflineStatus();
      return true;
    }

    async function fetchCodes() {
      if (!live() || state.busy) return;
      state.busy = true;
      clearInterval(codeTimer); clearInterval(codeTick);
      marker.replaceChildren();
      p.querySelector('#qrShell').hidden = true;
      state.offline = false;
      renderOfflineStatus();
      const refresh = p.querySelector('#codeRefresh');
      refresh.disabled = true;
      const label = p.querySelector('#codeNum');
      delete label.dataset.hint;
      label.textContent = '正在获取动态码…';
      try {
        const cards = await Real.attempt(a => HuiXin.cardList(a));
        if (!live()) return;
        const card = cards && cards[0];
        if (card) {
          p.querySelector('#codeYue').textContent = st().settings.hideBalances ? '••••'
            : '¥' + (card.balance != null ? money(card.balance) : '—') +
              (card.unsettle != null ? `（待圈存 ¥${money(card.unsettle)}）` : '');
          const data = await Real.submit(a => HuiXin.barcodes(a, card.account, cfg.paytype));
          if (!live()) return;
          if (data && data.retcode === '0' && Array.isArray(data.barcode) && data.barcode.length) {
            state.codes = data.barcode; state.idx = 0; state.offline = false; state.cache = null;
            Store.setCodeCache(kind, {
              account: card.account, paytype: cfg.paytype,
              expires: +(data.expires || 0), barcode: data.barcode, time: Date.now()
            });
            showCode();
            renderOfflineStatus();
            return;
          }
          p.querySelector('#codeNum').textContent = (data && data.errmsg) || '获取动态码失败';
        } else {
          p.querySelector('#codeNum').textContent = '未查询到校园卡';
        }
      } catch (e) {
        if (!live()) return;
        if (e.kind === 'denied' || e.kind === 'expired') Store.clearCodeCache();
        if (e.kind === 'network' && useCache()) {
          toast('网络不可用，已出示离线缓存码', false);
          return;
        }
        label.textContent = e.message || '获取失败';
      } finally {
        refresh.disabled = false;
        state.busy = false;
      }
    }
    function showCode() {
      if (!live()) return;
      if (state.offline && state.cache.expires && Date.now() >= state.cache.time + state.cache.expires * 1000) {
        marker.replaceChildren();
        p.querySelector('#qrShell').hidden = true;
        state.offline = false;
        renderOfflineStatus();
        delete p.querySelector('#codeNum').dataset.hint;
        p.querySelector('#codeNum').textContent = '离线码已过期';
        clearInterval(codeTimer); clearInterval(codeTick);
        return;
      }
      const code = state.codes[state.idx];
      const box = p.querySelector('#qrBox');
      const shell = p.querySelector('#qrShell');
      if (!box || !shell) return;   // 页面已切走
      box.innerHTML = '';
      shell.hidden = false;
      shell.classList.remove('err');
      try {
        new QRCode(box, { width: 186, height: 186, text: String(code), correctLevel: QRCode.CorrectLevel.M });
      } catch (e) { box.textContent = code; }
      p.querySelector('#codeNum').textContent = String(code).replace(/(.{5})/g, '$1 ').trim();
      clearInterval(codeTimer); clearInterval(codeTick);
      let left = 60;
      p.querySelector('#codeNum').dataset.hint = '60s 后自动刷新';
      codeTimer = setInterval(() => {
        state.idx++;
        if (state.idx >= state.codes.length) {
          // 离线时批次用尽：从头循环展示（未消费的码仍有效），联网后自动重新拉取
          if (state.offline) { state.idx = 0; showCode(); return; }
          fetchCodes();
          return;
        }
        showCode();
      }, 60000);
      codeTick = setInterval(() => {
        const el = p.querySelector('#codeNum');
        if (!live()) return;
        if (state.offline && Date.now() >= state.cache.time + state.cache.expires * 1000) {
          showCode();
          return;
        }
        if (el && left > 0) el.dataset.hint = `${--left}s 后自动刷新`;
      }, 1000);
    }
    p.querySelector('#codeRefresh').onclick = () => fetchCodes();
    fetchCodes();
  }

  /* =========================================================
   * 扫一扫（摄像头实时识别 + 相册图片识别 + 本地历史）
   * 官方首页 codeBar 同款入口；解码用 jsQR（本地库，无网络依赖）
   * ========================================================= */
  let scanSession = null;   // {stream, timer}

  function stopScanSession() {
    if (!scanSession) return;
    clearInterval(scanSession.timer);
    if (scanSession.stream) scanSession.stream.getTracks().forEach(t => t.stop());
    scanSession = null;
  }

  function escHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast('已复制');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { if (!document.execCommand('copy')) throw Error(); toast('已复制'); }
      catch (e2) { toast('复制失败，请手动选择', false); }
      ta.remove();
    }
  }

  function showScanResult(text) {
    stopScanSession();
    Store.addScan(text);
    $('#page-scan')?.refreshHistory?.();
    const isUrl = /^https?:\/\//i.test(text);
    /* 智慧笑联设备码（洗衣机/干衣机等机身二维码）→ 提供「去使用」直达 */
    const xl = window.Xiaolian ? Xiaolian.parseQr(text) : null;
    const yktQr = !xl && window.YKT ? YKT.parseDynamicQr(text) : null;
    const hasSpec = Boolean(xl || yktQr);
    const sheet = openSheet(`
      <div class="sheet-title">扫码结果</div>
      <div class="scan-result">${escHtml(text)}</div>
      ${xl ? `<button class="btn primary" id="xlUse">${I.washer.replace('<svg', '<svg width="19" height="19" style="vertical-align:-4px"')} 洗衣机设备 · 去使用</button>` : ''}
      ${yktQr ? `<button class="btn primary" id="yktQrUse">${I.rain.replace('<svg', '<svg width="19" height="19" style="vertical-align:-4px"')} 雨课堂 · 扫码签到</button>` : ''}
      ${isUrl ? `<button class="btn ${hasSpec ? 'ghost' : 'primary'}" id="scanOpen" ${hasSpec ? 'style="margin-top:10px"' : ''}>打开链接</button>` : ''}
      <button class="btn ghost" id="scanCopy" ${isUrl || hasSpec ? 'style="margin-top:10px"' : ''}>复制内容</button>
      <button class="btn ghost" id="scanAgain" style="margin-top:10px">继续扫描</button>`);
    if (xl) sheet.querySelector('#xlUse').onclick = () => openWasherDeviceSheet({ qrText: text, ...xl });
    if (yktQr) sheet.querySelector('#yktQrUse').onclick = async e => {
      if (!YKT.getSession()) {
        YktUI.openAuthSheet(yktCtx(), () => showScanResult(text), { forceLogin: true, server: yktQr.server });
        return;
      }
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const res = await YKT.checkinByDynamicQr(text, yktQr.server);
        if (res.code === 0) {
          toast('扫码签到成功');
          closeSheet();
          YktUI.openClassroom({ mode:'live', lessonId:res.data.lesson_id, server:res.data.server, lessonToken:res.data.lesson_token, bearerToken:res.data.bearer_token, identityId:res.data.identity_id, presId:res.data.active_presentation_id, presList:res.data.presentation_list }, yktCtx());
          switchTab('yktclass');
        } else {
          btn.disabled = false;
          toast(res.message || '扫码签到失败', false);
        }
      } catch (err) {
        btn.disabled = false;
        toast(err.message || '签到失败', false);
      }
    };
    if (isUrl) sheet.querySelector('#scanOpen').onclick = () => {
      closeSheet();
      // 学校服务器无 TLS（443 不通，官方 APP 亦走 http）：https 降级；plat 族附加登录态免登
      let url = text.replace(/^https:\/\/121\.251\.19\.62\//i, 'http://121.251.19.62/');
      const auth = st().real.auth;
      if (/^http:\/\/121\.251\.19\.62\/(plat|campus-card|merchant|charge-app)\//.test(url) && auth) {
        url += (url.includes('?') ? '&' : '?') +
          (url.includes('/charge-app/') ? 'token=' : 'synjones-auth=') + encodeURIComponent(auth);
      }
      UI.openEmbedViewer('扫码打开', url);
    };
    sheet.querySelector('#scanCopy').onclick = () => copyText(text);
    sheet.querySelector('#scanAgain').onclick = () => {
      closeSheet();
      if (currentTab === 'scan') render('scan', true);
    };
  }

  function renderScan(p) {
    stopScanSession();
    p.innerHTML = `
      <div class="scan-card">
        <div class="scan-view" id="scanView">
          <video id="scanVideo" playsinline muted></video>
          <div class="scan-frame"><i></i><i></i><i></i><i></i></div>
          <div class="scan-hint" id="scanHint">正在启动相机…</div>
        </div>
        <div style="display:flex;gap:10px;margin-top:12px">
          <button class="btn ghost" id="scanAlbum" style="flex:1">从相册识别</button>
          <button class="btn ghost" id="scanRestart" style="flex:1">重新扫描</button>
        </div>
        <input type="file" id="scanFile" accept="image/*" hidden>
      </div>
      <div id="scanHistWrap"></div>`;

    const video = p.querySelector('#scanVideo');
    const hint = p.querySelector('#scanHint');

    function renderHistory() {
      const wrap = p.querySelector('#scanHistWrap');
      if (!wrap) return;
      const list = st().scans || [];
      wrap.innerHTML = `
        <div class="section-title" style="display:flex;justify-content:space-between;align-items:baseline">
          <span>识别历史</span>
          ${list.length ? '<a href="javascript:void 0" id="scanClear" style="font-size:0.78125rem;color:var(--ios-blue)">清空</a>' : ''}
        </div>
        ${list.length ? `<div class="group">${list.map((s, i) => `
          <div class="group-row clickable scan-hist-row" data-i="${i}">
            <div class="row-main">
              <div class="row-title" style="font-size:0.875rem;word-break:break-all">${escHtml(s.text.length > 60 ? s.text.slice(0, 60) + '…' : s.text)}</div>
            </div>
            <div class="row-value" style="font-size:0.71875rem;flex:none">${new Date(s.ts).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
          </div>`).join('')}</div>`
        : '<div class="empty-hint" style="padding:14px 0">暂无识别记录</div>'}`;
      const clear = wrap.querySelector('#scanClear');
      if (clear) clear.onclick = () => { Store.clearScans(); renderHistory(); toast('已清空'); };
      wrap.querySelectorAll('.scan-hist-row').forEach(el => {
        el.onclick = () => showScanResult(list[+el.dataset.i].text);
      });
    }

    async function decodeImageFile(file) {
      /* 已由顶层 decodeQrImage 取代（与洗衣机扫码共用），保留占位避免外部误引用 */
      return decodeQrImage(file);
    }

    function decodeLoop() {
      const cv = document.createElement('canvas');
      const cx = cv.getContext('2d', { willReadFrequently: true });
      scanSession.timer = setInterval(() => {
        if (!scanSession || video.readyState < 2) return;
        const w = video.videoWidth, h = video.videoHeight;
        if (!w || !h) return;
        const scale = Math.min(1, 480 / w);
        cv.width = Math.round(w * scale); cv.height = Math.round(h * scale);
        cx.drawImage(video, 0, 0, cv.width, cv.height);
        const d = cx.getImageData(0, 0, cv.width, cv.height);
        let res = null;
        try { res = window.jsQR && jsQR(d.data, d.width, d.height, { inversionAttempts: 'dontInvert' }); }
        catch (e) { /* 单帧失败忽略 */ }
        if (res && res.data) {
          if (navigator.vibrate) navigator.vibrate(60);
          stopScanSession();
          showScanResult(res.data);
        }
      }, 130);
    }

    async function startCamera() {
      stopScanSession();
      hint.textContent = '正在启动相机…';
      try {
        if (window.HXNative && HXNative.ensureCamera) {
          const ok = await new Promise(res => {
            let done = false;
            window.__camPerm = v => { if (!done) { done = true; res(v === true); } };
            HXNative.ensureCamera('window.__camPerm');
            setTimeout(() => { if (!done) { done = true; res('timeout'); } }, 1500);
          });
          if (ok === false) { hint.textContent = '未获得相机权限，可在系统设置中开启，或用「从相册识别」'; return; }
          if (ok === 'timeout') { hint.textContent = '请在系统弹窗中允许相机权限，然后点「重新扫描」'; return; }
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false
        });
        if (currentTab !== 'scan' || !video.isConnected || scanSession || $('#sheetRoot .sheet:not([inert])')) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        scanSession = { stream, timer: null };
        video.srcObject = stream;
        await video.play();
        if (scanSession?.stream !== stream) return;
        hint.textContent = '对准二维码，自动识别';
        decodeLoop();
      } catch (e) {
        const insecure = location.protocol === 'http:' && !/^(127\.0\.0\.1|localhost)$/.test(location.hostname);
        hint.textContent = insecure
          ? '当前网络环境下浏览器不允许调用相机，请用「从相册识别」'
          : '相机不可用（' + (e.name === 'NotAllowedError' ? '权限被拒绝' : '无摄像头或被占用') + '），可用「从相册识别」';
      }
    }

    p.querySelector('#scanAlbum').onclick = () => p.querySelector('#scanFile').click();
    p.querySelector('#scanFile').onchange = e => {
      const f = e.target.files && e.target.files[0];
      if (f) decodeQrImage(f).then(t => {
        if (!video.isConnected || currentTab!=='scan') return;
        t ? showScanResult(t) : toast('未在图片中识别到二维码',false);
      }).catch(() => toast('图片读取失败', false));
      e.target.value = '';
    };
    p.querySelector('#scanRestart').onclick = () => startCamera();
    p.refreshHistory = renderHistory;
    renderHistory();
    startCamera();
  }

  /* =========================================================
   * 洗衣机扫码使用（智慧笑联设备，协议逆向见 js/huixin.js Xiaolian 注释）
   * 查询设备、选择程序、下单、支付与启动。
   * ========================================================= */

  /* 相册图片识别二维码（renderScan 与洗衣机扫码共用） */
  function decodeQrImage(file) {
    return createImageBitmap(file).then(img => {
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * scale); cv.height = Math.round(img.height * scale);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height);
      const res = window.jsQR && jsQR(d.data, d.width, d.height, { inversionAttempts: 'attemptBoth' });
      return res && res.data ? res.data : null;
    });
  }

  let xlScanSession = null;
  function stopXlScanSession() {
    if (!xlScanSession) return;
    if (xlScanSession.timer) clearInterval(xlScanSession.timer);
    if (xlScanSession.stream) xlScanSession.stream.getTracks().forEach(t => t.stop());
    xlScanSession = null;
  }

  /* 入口：扫码使用洗衣机（相机 / 相册 / 粘贴内容，PC 无摄像头走后两者） */
  function openWasherScanSheet() {
    stopXlScanSession();
    const sheet = openSheet(`
      <div class="sheet-title">扫描机身码</div>
      <div class="scan-view" id="xlScanView" style="display:none">
        <video id="xlScanVideo" playsinline muted></video>
        <div class="scan-frame"><i></i><i></i><i></i><i></i></div>
        <div class="scan-hint" id="xlScanHint">正在启动相机…</div>
      </div>
      <div id="xlScanMsg" style="font-size:0.78125rem;color:var(--ios-label3);line-height:1.6;margin:4px 0 2px;min-height:18px"></div>
      <button class="btn primary" id="xlScanCam">${I.scan} 相机扫码</button>
      <button class="btn ghost" id="xlScanAlbum">从相册识别</button>
      <form class="srch-bar" id="xlPasteForm">
        <input id="xlScanPaste" aria-label="二维码内容" placeholder="粘贴二维码内容" autocomplete="off">
        <button class="text-link" id="xlScanGo">识别</button>
      </form>
      <input type="file" id="xlScanFile" accept="image/*" hidden>`);

    const msg = t => { sheet.querySelector('#xlScanMsg').textContent = t; };

    function accept(text) {
      if (!sheet.isConnected || sheet.inert) return;
      const v = String(text || '').trim();
      if (!v) { msg(''); return toast('请先粘贴二维码内容', false); }
      Store.addScan(v);   // 与扫一扫共用识别历史
      const parsed = window.Xiaolian ? Xiaolian.parseQr(v) : null;
      if (!parsed) {
        msg('未识别到洗衣机设备码');
        stopXlScanSession();
        sheet.querySelector('#xlScanView').style.display = 'none';
        return;
      }
      stopXlScanSession();
      openWasherDeviceSheet({ qrText: v, ...parsed });
    }

    async function startCam() {
      const view = sheet.querySelector('#xlScanView');
      const video = sheet.querySelector('#xlScanVideo');
      const hint = sheet.querySelector('#xlScanHint');
      view.style.display = 'block';
      stopXlScanSession();
      hint.textContent = '正在启动相机…';
      try {
        if (window.HXNative && HXNative.ensureCamera) {
          const ok = await new Promise(res => {
            let done = false;
            window.__camPerm = v => { if (!done) { done = true; res(v === true); } };
            HXNative.ensureCamera('window.__camPerm');
            setTimeout(() => { if (!done) { done = true; res('timeout'); } }, 1500);
          });
          if (ok === false) { hint.textContent = '未获得相机权限，可在系统设置中开启，或用「上传图片识别」'; return; }
          if (ok === 'timeout') { hint.textContent = '请在系统弹窗中允许相机权限，然后重试'; return; }
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false
        });
        if (!video.isConnected || sheet.inert || xlScanSession) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        xlScanSession = { stream, timer: null };
        video.srcObject = stream;
        await video.play();
        if (xlScanSession?.stream !== stream) return;
        hint.textContent = '对准机身二维码，自动识别';
        const cv = document.createElement('canvas');
        const cx = cv.getContext('2d', { willReadFrequently: true });
        xlScanSession.timer = setInterval(() => {
          if (!xlScanSession || video.readyState < 2) return;
          const w = video.videoWidth, h = video.videoHeight;
          if (!w || !h) return;
          const scale = Math.min(1, 480 / w);
          cv.width = Math.round(w * scale); cv.height = Math.round(h * scale);
          cx.drawImage(video, 0, 0, cv.width, cv.height);
          const d = cx.getImageData(0, 0, cv.width, cv.height);
          let res = null;
          try { res = window.jsQR && jsQR(d.data, d.width, d.height, { inversionAttempts: 'dontInvert' }); }
          catch (e) { /* 单帧失败忽略 */ }
          if (res && res.data) {
            if (navigator.vibrate) navigator.vibrate(60);
            accept(res.data);
          }
        }, 130);
      } catch (e) {
        const insecure = location.protocol === 'http:' && !/^(127\.0\.0\.1|localhost)$/.test(location.hostname);
        hint.textContent = insecure
          ? '当前网络环境下浏览器不允许调用相机，请用「上传图片识别」或粘贴内容'
          : '相机不可用（' + (e.name === 'NotAllowedError' ? '权限被拒绝' : '无摄像头或被占用') + '），可用「上传图片识别」';
      }
    }

    sheet.querySelector('#xlScanCam').onclick = startCam;
    sheet.querySelector('#xlScanAlbum').onclick = () => sheet.querySelector('#xlScanFile').click();
    sheet.querySelector('#xlScanFile').onchange = e => {
      const f = e.target.files && e.target.files[0];
      if (f) decodeQrImage(f)
        .then(t => t ? accept(t) : (toast('未在图片中识别到二维码', false), msg('未在图片中识别到二维码，请确保二维码完整清晰')))
        .catch(() => toast('图片读取失败', false));
      e.target.value = '';
    };
    sheet.querySelector('#xlPasteForm').onsubmit = e=>{
      e.preventDefault();
      accept(sheet.querySelector('#xlScanPaste').value);
    };
  }

  /* 设备确认与使用流程：查询真实接口并按状态呈现 */
  function openWasherDeviceSheet({ qrText, deviceNo, tag }) {
    const sheet = openSheet(`
      <div class="sheet-title">洗衣机设备</div>
      <div id="xlDevBody">
        <div style="text-align:center;padding:26px 0 20px">
          <span class="spin" style="border-color:rgba(14,157,184,.3);border-top-color:#0E9DB8"></span>
          <div style="font-size:0.84375rem;color:var(--ios-label3);margin-top:12px">正在查询设备…</div>
        </div>
      </div>
      <button class="btn ghost" style="margin-top:10px" onclick="document.querySelector('.sheet-mask').click()">关闭</button>`);
    const body = sheet.querySelector('#xlDevBody');
    let dev = null;   // {data, campusId}

    const fail = (title, detail, retry) => {
      body.innerHTML = `
        <div class="err-banner">${I.warn.replace('<svg', '<svg width="18" height="18"')}<span><b>${escHtml(title)}</b><br>${escHtml(detail)}</span></div>
        <div class="info-rows" style="margin-top:4px">
          <div class="info-row"><span class="ik">设备号</span><span class="iv" style="font-family:var(--font-mono,monospace)">${escHtml(deviceNo)}</span></div>
          <div class="info-row"><span class="ik">来源</span><span class="iv">机身二维码（${tag === 'aid' ? 'aid' : 'ad'} 码）</span></div>
        </div>
        ${retry ? '<button class="btn primary" id="xlRetry" style="margin-top:14px">重新查询</button>' : ''}`;
      if (retry) body.querySelector('#xlRetry').onclick = () => openWasherDeviceSheet({ qrText, deviceNo, tag });
    };

    Xiaolian.deviceInfo(deviceNo, tag).then(res => {
      if (!sheet.isConnected || sheet.inert) return;
      if (!res.ok) return fail('设备查询失败', res.msg || '接口返回失败', true);
      const d = res.data || {};
      if (Number(d.openStatus) === 2) {
        return fail('设备暂不可用', d.closeMsg || '设备未开放', false);
      }
      const online = Xiaolian.isOnline(d.netType);
      if (!online && d.netType != null) {
        return fail('设备离线', '请换一台设备', false);
      }
      /* 校区 → campusId（官方 school/name/list：417 翡翠湖 / 894 屯溪路一号北楼） */
      const campusId = /屯溪路/.test(String(d.campusName || '') + String(d.location || '')) ? 894 : 417;
      dev = { data: d, campusId };
      Store.saveWasherDevice({
        deviceNo, tag, name: d.name, location: d.location,
        campusName: d.campusName, deviceType: d.deviceType
      });
      if (currentTab === 'washer') renderWasherExtras($('#page-washer'), false);
      renderDevice(d);
    }).catch(e => fail('网络错误', (e && e.message) || '无法连接智慧笑联服务器，请检查网络后重试', true));

    /* ---------- 主视图：设备信息 + 登录态 + 程序选择 ---------- */
    function renderDevice(d) {
      const auth = Xiaolian.auth();
      const tName = Xiaolian.deviceTypeName(d.deviceType);
      const isWash = [4, 6, 11].includes(Number(d.deviceType));   // 洗衣/干衣/洗鞋
      const savedDev = Store.washerDevices().find(x => x.deviceNo === deviceNo);
      const headTitle = savedDev?.alias || d.location || '位置待定';
      body.innerHTML = `
        <div class="svc-hero washer" style="margin-bottom:10px">
          <div class="sh-head">${I.washer}<span>${escHtml(d.name || tName)} · 智慧笑联</span></div>
          <div style="padding:4px 2px 2px">
            <div style="font-size:1.3125rem;font-weight:800;letter-spacing:-.3px">${escHtml(headTitle)}</div>
            <div class="sh-sub" style="margin-top:4px">${escHtml(savedDev?.alias && d.location ? d.location + ' · ' : '')}${escHtml(d.campusName || '')}${d.campusName ? ' · ' : ''}在线 · 设备号 ${escHtml(deviceNo)}</div>
          </div>
        </div>
        <div class="info-rows" style="margin-bottom:10px">
          <div class="info-row"><span class="ik">设备类型</span><span class="iv">${escHtml(tName)}</span></div>
          ${auth ? `<div class="info-row"><span class="ik">笑联账户</span><span class="iv">
            ${escHtml(auth.mobile)}${auth.name ? ' · '+escHtml(auth.name) : ''}
            <button class="text-link" id="xlLogout">退出</button></span></div>` : ''}
          <div class="info-row" id="xlBalRow" style="${auth ? '' : 'display:none'}"><span class="ik">账户余额</span><span class="iv" id="xlBal">查询中…</span></div>
        </div>
        <div id="xlModesBox">
          ${auth ? `
            <div class="section-title" style="margin-top:2px">选择洗衣程序</div>
            <div id="xlModes" style="text-align:center;padding:18px 0 8px">
              <span class="spin" style="border-color:rgba(14,157,184,.3);border-top-color:#0E9DB8"></span>
              <div style="font-size:0.78125rem;color:var(--ios-label3);margin-top:10px">正在获取程序与价格…</div>
            </div>` : `
            <button class="btn primary" id="xlLogin">登录或注册笑联账号</button>`}
        </div>
        <div class="xl-dev-actions">
          <button type="button" class="text-link" id="xlPinDev">${I.star} ${savedDev?.pinned ? '已置顶' : '置顶机位'}</button>
          <button type="button" class="text-link" id="xlRenameDev">${I.edit} 备注</button>
          <button type="button" class="text-link" id="xlCopyNo">${I.copy} 复制设备号</button>
        </div>`;
      const login = body.querySelector('#xlLogin');
      if (login) login.onclick = () => openXlLoginSheet(() => openWasherDeviceSheet({qrText,deviceNo,tag}));
      const logout = body.querySelector('#xlLogout');
      if (logout) logout.onclick = () => {
        Xiaolian.clearAuth();
        toast('已退出笑联登录');
        openWasherDeviceSheet({ qrText, deviceNo, tag });
      };
      body.querySelector('#xlPinDev').onclick = () => {
        const cur = Store.washerDevices().find(x => x.deviceNo === deviceNo);
        const next = !(cur && cur.pinned);
        Store.updateWasherDevice(deviceNo, { pinned: next });
        body.querySelector('#xlPinDev').innerHTML = `${I.star} ${next ? '已置顶' : '置顶机位'}`;
        if (currentTab === 'washer') renderWasherExtras($('#page-washer'), false);
        toast(next ? '已置顶到常用机位' : '已取消置顶');
      };
      body.querySelector('#xlRenameDev').onclick = () => {
        const cur = Store.washerDevices().find(x => x.deviceNo === deviceNo);
        if (cur) openWasherDeviceManageSheet(cur, action => {
          if (currentTab === 'washer') renderWasherExtras($('#page-washer'), false);
          if (action !== 'del') openWasherDeviceSheet({ qrText, deviceNo, tag });
        });
      };
      body.querySelector('#xlCopyNo').onclick = () => copyText(deviceNo);
      if (auth) {
        loadBalance();
        loadModes();
      }
    }

    async function loadBalance() {
      const el = body.querySelector('#xlBal');
      if (!el) return;
      try {
        const b = await Xiaolian.balance();
        if (!el.isConnected) return;
        const fen = b == null ? null : (b.balance != null ? b.balance : (typeof b === 'number' ? b : null));
        el.textContent = fen != null ? '¥' + (fen / 100).toFixed(2) : JSON.stringify(b).slice(0, 40);
      } catch (e) {
        if (el.isConnected) el.textContent = e.message || '查询失败';
      }
    }

    async function loadModes() {
      const box = body.querySelector('#xlModes');
      if (!box || !dev) return;
      try {
        const m = await Xiaolian.useModes(dev.data.deviceId);
        if (!box.isConnected) return;
        const modes = (m.deviceModeList || []).slice().sort((a, b) => (a.sorted || 0) - (b.sorted || 0));
        xlStatusCache.set(deviceNo, {
          state: m.hasOrder && m.orderId ? 'busy' : 'idle',
          text: m.hasOrder && m.orderId ? '使用中' : '空闲',
          ts: Date.now()
        });
        if (currentTab === 'washer') renderWasherExtras($('#page-washer'), false);
        if (m.hasOrder && m.orderId) {
          box.innerHTML = `
            <div class="err-banner" style="margin:0 0 10px">${I.warn.replace('<svg', '<svg width="18" height="18"')}
              <span>该设备已有进行中的订单（订单号 ${escHtml(String(m.orderId))}）。请先完成或稍后再用。</span></div>
            <button class="btn ghost" id="xlUsing" style="width:100%">查询进行中订单</button>`;
          box.querySelector('#xlUsing').onclick = async () => {
            try {
              const u = await Xiaolian.usingOrder(dev.data.deviceId);
              toast(u ? ('订单进行中 · ' + (u.orderStatus != null ? '状态 ' + u.orderStatus : '')) : '无进行中订单');
            } catch (e) { toast(e.message || '查询失败', false); }
          };
          return;
        }
        if (!modes.length) {
          box.innerHTML = '<div class="empty-hint" style="padding:12px 0">该设备未配置洗衣程序</div>';
          return;
        }
        box.innerHTML = '<div class="washer-modes">' + modes.map((mo, i) => `
          <button class="amt-item ${i === 0 ? 'selected' : ''}" data-mi="${i}" aria-pressed="${i===0}">
            <span class="a-num"><small>¥</small>${(+((mo.price || 0) / 100)).toFixed(mo.price % 100 ? 2 : 0)}</span>
            <span class="a-hint">${escHtml(mo.modeName || '程序')}${mo.modeTime ? ' · ' + Math.round(mo.modeTime) + ' 分钟' : ''}</span>
          </button>`).join('') + '</div>';
        let sel = 0;
        const start = document.createElement('button');
        start.className = 'btn primary';
        start.id = 'xlStart';
        start.style.cssText = 'margin-top:14px;width:100%';
        const syncBtn = () => {
          const mo = modes[sel];
          start.innerHTML = `${I.washer.replace('<svg', '<svg width="19" height="19" style="vertical-align:-4px"')} 启动 ${escHtml(mo.modeName || '')}（¥${(+((mo.price || 0) / 100)).toFixed(mo.price % 100 ? 2 : 0)}）`;
        };
        syncBtn();
        box.querySelectorAll('.amt-item').forEach(b2 => b2.onclick = () => {
          box.querySelectorAll('.amt-item').forEach(x => {
            x.classList.toggle('selected',x===b2);
            x.setAttribute('aria-pressed',x===b2);
          });
          sel = Number(b2.dataset.mi);
          syncBtn();
        });
        const tip = document.createElement('p');
        tip.style.cssText = 'text-align:center;font-size:0.75rem;color:var(--ios-label3);margin-top:10px';
        tip.textContent = '笑联余额支付';
        box.appendChild(start);
        box.appendChild(tip);
        start.onclick = () => startWash(modes[sel]);
      } catch (e) {
        if (box.isConnected) box.innerHTML = `
          <div class="err-banner">${I.warn.replace('<svg', '<svg width="18" height="18"')}<span>${escHtml(e.message || '获取程序失败')}</span></div>
          <button class="btn ghost" id="xlModesRetry" style="width:100%">重试</button>`;
        const r2 = body.querySelector('#xlModesRetry');
        if (r2) r2.onclick = () => { box.innerHTML = '<div style="text-align:center;padding:18px 0"><span class="spin" style="border-color:rgba(14,157,184,.3);border-top-color:#0E9DB8"></span></div>'; loadModes(); };
      }
    }

    /* ---------- 启动全链路：下单 → 余额支付 → 启动设备 ---------- */
    async function startWash(mode) {
      const btn = body.querySelector('#xlStart');
      if (!btn || !dev || btn.disabled) return;
      btn.disabled = true;
      body.querySelectorAll('[data-mi],#xlLogout').forEach(b=>b.disabled=true);
      const modeId = mode.washMode != null ? mode.washMode
        : (mode.id != null ? mode.id : mode.modeId);
      const steps = ['正在下单…', '正在支付…', '正在启动设备…'];
      btn.innerHTML = '<span class="spin"></span> ' + steps[0];
      try {
        let order;
        try {
          order = await Xiaolian.generateOrder(dev.data.deviceId, modeId, dev.campusId, mode.modeName);
        } catch (e) {
          /* /w 下单的 washMode 取设备模式 id；仅在接口校验失败时回退到 modeId 再试一次（失败不会生成订单） */
          const alt = mode.modeId != null && mode.modeId !== modeId ? mode.modeId : null;
          if (alt != null && /模式|参数异常/.test(e.message || ''))
            order = await Xiaolian.generateOrder(dev.data.deviceId, alt, dev.campusId, mode.modeName);
          else throw e;
        }
        btn.innerHTML = '<span class="spin"></span> ' + steps[1];
        const amount = order.price != null ? order.price : (order.consume != null ? order.consume : (mode.price || 0));
        await Xiaolian.balancePay(order.orderId, amount);
        btn.innerHTML = '<span class="spin"></span> ' + steps[2];
        const open = await Xiaolian.openDevice(order.orderId);
        if (order.price == null) order.price = amount;
        if (order.modeName == null) order.modeName = mode.modeName;
        if (order.modeTime == null) order.modeTime = mode.modeTime;
        renderSuccess(order, open, mode);
      } catch (e) {
        // 支付或启动结果未知时仅重新查询，不能直接重复下单。
        btn.disabled = false;
        btn.textContent = '重新查询设备';
        btn.onclick = () => openWasherDeviceSheet({qrText,deviceNo,tag});
        const err = document.createElement('div');
        err.id = 'xlStartErr';
        err.className = 'err-banner';
        err.textContent = e.message || '启动未确认，请核对订单';
        btn.after(err);
        loadBalance();
      }
    }

    function renderSuccess(order, open, mode) {
      const mins = Math.round(order.modeTime || mode.modeTime || 0);
      let timer = null;
      if (mins > 0) {
        const savedNow = Store.washerDevices().find(x => x.deviceNo === deviceNo);
        const label = savedNow?.alias || (dev?.data?.location) || (dev?.data?.name) || deviceNo;
        const startAt = Date.now(), endAt = startAt + mins * 60 * 1000;
        const modeName = order.modeName || mode.modeName || '洗衣';
        timer = Store.setWasherTimer({
          id: String(order.orderId || startAt),
          deviceNo, label, modeName, orderId: String(order.orderId || ''),
          startAt, endAt, mins
        });
        ensureWasherTicker();
        if (window.HXNative && HXNative.scheduleWasherAlarm) {
          try { HXNative.scheduleWasherAlarm(endAt, label, modeName, deviceNo); } catch (e) {}
          if (HXNative.hasNotificationPermission && !HXNative.hasNotificationPermission()) {
            ensureNativeNotifyPermission();
          }
        }
      }
      xlStatusCache.set(deviceNo, { state: 'busy', text: '使用中', ts: Date.now() });
      body.innerHTML = `
        <div class="pay-ok">
          <div class="ok-ring">${I.check}</div>
          <div class="ok-amount">¥${(+(((order.price != null ? order.price : order.consume) || 0) / 100)).toFixed(2)}</div>
          <h2>启动成功</h2>
          <p>${escHtml(order.modeName || mode.modeName || '')} · 约 ${mins} 分钟<br>订单号 ${escHtml(String(order.orderId || (open && open.orderId) || ''))}</p>
          ${timer ? `<p class="ok-timer-tip" id="xlTimerTip">已开启取衣倒计时 · 预计 <b>${fmtWashClock(timer.endAt)}</b> 完成 <button type="button" class="text-link" id="xlCancelTimer">取消</button></p>` : ''}
          ${open && open.qrCodeData ? `<p style="margin-top:6px">辅码：<b>${escHtml(String(open.qrCodeData))}</b></p>` : ''}
          <button class="btn ghost" id="xlDone" style="margin-top:18px">完成</button>
        </div>`;
      const cancelBtn = body.querySelector('#xlCancelTimer');
      if (cancelBtn) cancelBtn.onclick = () => {
        Store.clearWasherTimer();
        const tip = body.querySelector('#xlTimerTip');
        if (tip) tip.textContent = '已取消取衣提醒';
      };
      body.querySelector('#xlDone').onclick = () => {
        closeSheet();
        if (currentTab === 'washer') renderWasherExtras($('#page-washer'), false);
        if (currentTab === 'home') renderHome($('#page-home'), { auto: false });
      };
      if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
      loadBalanceRefresh();
    }
    async function loadBalanceRefresh() { try { await Xiaolian.balance(); } catch (e) { } }
  }

  /* =========================================================
   * 笑联账号登录 / 注册 / 找回
   * 密码登录：/mp/h5/login；短信 tab 智能路由：
   *   未注册 → /mp/h5/register（注册即登录，官方 H5 注册页同源）；
   *   已注册 → /mp/password/reset（带 miniSource/system/appVersion，
   *            服务端才会进入短信校验；缺字段会报 10042「验证码错误」）
   *            → /mp/h5/login 换取登录态。
   * 生产实测：register 与 reset 均先验码后查号，register 报「已注册」时
   * 验证码已被消耗，故首次需重发一次；号码记住后直走重置（regHint）。
   * ========================================================= */
  function openXlLoginSheet(onDone) {
    const s = st();
    const prefill = (s.settings.washerPhone || '').trim();
    const sheet = openSheet(`
      <div class="sheet-title">登录智慧笑联</div>
      <div class="seg" style="margin:12px 0">
        <button class="seg-item active" data-value="pwd">密码登录</button>
        <button class="seg-item" data-value="sms">短信注册 / 找回</button>
      </div>
      <input class="ios-input" id="xlMobile" type="tel" maxlength="11" inputmode="numeric" placeholder="手机号（11 位）" value="${escHtml(prefill)}">
      <input class="ios-input" id="xlPwd" type="password" maxlength="20" placeholder="密码" style="margin-top:10px">
      <div id="xlSmsBox" style="display:none">
        <div style="display:flex;gap:8px;margin-top:10px">
          <input class="ios-input" id="xlCode" type="tel" maxlength="6" inputmode="numeric" placeholder="短信验证码" style="flex:1;min-width:0">
          <button class="btn ghost small" id="xlSend" style="flex:none;padding:0 14px">发送验证码</button>
        </div>
        <input class="ios-input" id="xlNewPwd" type="password" maxlength="20" placeholder="新密码（8-20 位含大小写与数字）" style="margin-top:10px">
        <div style="margin-top:8px;text-align:right"><button class="text-link" id="xlResetHint">已注册过笑联？直接重置密码</button></div>
      </div>
      <button class="btn primary" id="xlDoLogin" style="margin-top:14px">登录</button>
      <button class="btn ghost" style="margin-top:10px" onclick="document.querySelector('.sheet-mask').click()">取消</button>`);
    let mode = 'pwd';
    const mobInput = () => sheet.querySelector('#xlMobile').value.trim();
    const submitLabel = () => mode === 'pwd' ? '登录'
      : (Xiaolian.regHint.get(mobInput()) ? '重置密码并登录' : '注册并登录');
    const refreshHint = () => {
      const hint = sheet.querySelector('#xlResetHint');
      if (hint) hint.textContent = Xiaolian.regHint.get(mobInput()) ? '不是已注册？改为注册并设置新密码' : '已注册过笑联？直接重置密码';
    };
    const refreshBtn = () => { sheet.querySelector('#xlDoLogin').textContent = submitLabel(); refreshHint(); };
    const applyMode = v => {
      mode = v;
      sheet.querySelector('#xlSmsBox').style.display = v === 'sms' ? '' : 'none';
      sheet.querySelector('#xlPwd').style.display = v === 'pwd' ? '' : 'none';
      refreshBtn();
    };
    setupSeg(sheet, applyMode);   /* 带滑块的分段控件（与全站一致） */
    sheet.querySelector('#xlMobile').addEventListener('input', refreshBtn);
    sheet.querySelector('#xlResetHint').onclick = () => {
      const mob = mobInput();
      if (!/^1\d{10}$/.test(mob)) return toast('请输入 11 位手机号', false);
      if (Xiaolian.regHint.get(mob)) Xiaolian.regHint.clear(mob);
      else Xiaolian.regHint.set(mob);
      refreshBtn();
    };
    let smsCd = 0;
    sheet.querySelector('#xlSend').onclick = async () => {
      const mob = sheet.querySelector('#xlMobile').value.trim();
      if (!/^1\d{10}$/.test(mob)) return toast('请输入 11 位手机号', false);
      const btn = sheet.querySelector('#xlSend');
      btn.style.pointerEvents = 'none'; btn.textContent = '发送中…';
      try {
        await Xiaolian.sendSms(mob);
        toast('验证码已发送');
        smsCd = 60;
        const tick = setInterval(() => {
          smsCd--;
          if (smsCd <= 0 || !btn.isConnected) { clearInterval(tick); btn.textContent = '发送验证码'; btn.style.pointerEvents = ''; }
          else btn.textContent = smsCd + 's';
        }, 1000);
      } catch (e) {
        toast(e.message || '发送失败', false);
        btn.textContent = '发送验证码'; btn.style.pointerEvents = '';
      }
    };
    sheet.querySelector('#xlDoLogin').onclick = async () => {
      const mob = sheet.querySelector('#xlMobile').value.trim();
      if (!/^1\d{10}$/.test(mob)) return toast('请输入 11 位手机号', false);
      const btn = sheet.querySelector('#xlDoLogin');
      btn.innerHTML = '<span class="spin"></span> 正在登录…';
      btn.style.pointerEvents = 'none';
      let resetDone = false;
      try {
        let auth;
        if (mode === 'pwd') {
          const pwd = sheet.querySelector('#xlPwd').value;
          if (!pwd) { btn.innerHTML = '登录'; btn.style.pointerEvents = ''; return toast('请输入密码', false); }
          auth = await Xiaolian.login(mob, pwd);
        } else {
          const code = sheet.querySelector('#xlCode').value.trim();
          const npwd = sheet.querySelector('#xlNewPwd').value;
          if (!/^\d{4,6}$/.test(code)) { btn.innerHTML = submitLabel(); btn.style.pointerEvents = ''; return toast('请输入短信验证码', false); }
          if (!/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)^.{8,20}$/.test(npwd)) { btn.innerHTML = submitLabel(); btn.style.pointerEvents = ''; return toast('密码需 8-20 位，含大小写字母和数字', false); }
          if (Xiaolian.regHint.get(mob)) {
            /* 已注册号：验证码重置密码 → 换登录态（找回） */
            btn.innerHTML = '<span class="spin"></span> 正在重置密码…';
            await Xiaolian.resetPassword(mob, code, npwd);
            auth = await Xiaolian.login(mob, npwd);
            resetDone = true;
          } else {
            try {
              auth = await Xiaolian.register(mob, code, npwd);
              Xiaolian.regHint.clear(mob);
            } catch (err) {
              if (!/已.{0,3}注册|注册过|已存在/.test(err.message || '')) throw err;
              /* register 验码通过后才报已注册 → 该验证码已被消耗；
               * 先试一次重置（万一服务端未消耗），不成则引导重发，下次直走重置 */
              Xiaolian.regHint.set(mob);
              btn.innerHTML = '<span class="spin"></span> 已注册，正在重置密码…';
              try {
                await Xiaolian.resetPassword(mob, code, npwd);
                auth = await Xiaolian.login(mob, npwd);
                resetDone = true;
              } catch (e2) {
                if (!/验证码/.test(e2.message || '')) throw e2;
                throw new Error('该手机号已注册，刚才这条验证码已被注册流程消费——请重新点击「发送验证码」获取新验证码后再提交，之后会直接重置密码并登录');
              }
            }
          }
        }
        /* 手机号联动洗衣机充值绑定 */
        if (!(st().settings.washerPhone || '').trim()) Store.updateSettings({ washerPhone: mob });
        closeSheet();
        toast((resetDone ? '密码已重置并登录' : '笑联登录成功') + (auth.name ? ' · ' + auth.name : ''));
        onDone && onDone();
      } catch (e) {
        btn.innerHTML = submitLabel();
        btn.style.pointerEvents = '';
        toast(e.message || '登录失败', false);
      }
    };
  }

  /* =========================================================
   * 离线码：付款/认证码批次缓存状态（官方付款页将批次存本地以支持断网出示）
   * 说明：官方"离线码包"的签名验码由刷卡终端与原生 SDK 完成，
   *       盒子侧如实提供批次预取与断网出示，能否离线消费取决于终端校验。
   * ========================================================= */
  const CODE_KIND = {
    paycode: { name: '付款码', paytype: 2 },
    authcode: { name: '认证码', paytype: 1 }
  };

  async function prefetchCodeBatch(kind) {
    const owner = st().real;
    try {
      const cards = await Real.attempt(a => HuiXin.cardList(a));
      if (owner !== st().real) return false;
      const card = cards && cards[0];
      if (!card) { toast('未查询到校园卡', false); return false; }
      const data = await Real.submit(a => HuiXin.barcodes(a, card.account, CODE_KIND[kind].paytype));
      if (owner !== st().real) return false;
      if (data && data.retcode === '0' && Array.isArray(data.barcode) && data.barcode.length) {
        Store.setCodeCache(kind, {
          account: card.account, paytype: CODE_KIND[kind].paytype,
          expires: +(data.expires || 0), barcode: data.barcode, time: Date.now()
        });
        return true;
      }
      toast((data && data.errmsg) || '预取失败', false);
    } catch (e) {
      if (owner !== st().real) return false;
      if (e.kind === 'denied' || e.kind === 'expired') Store.clearCodeCache();
      toast(e.message || '预取失败', false);
    }
    return false;
  }

  function cacheDesc(kind) {
    const c = Store.getCodeCache(kind);
    if (!c || !Array.isArray(c.barcode) || !c.barcode.length) return null;
    const dt = new Date(c.time);
    const exp = c.expires ? new Date(c.time + c.expires * 1000) : null;
    const fmt = d => `${d.getMonth() + 1}-${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return { count: c.barcode.length, fetched: fmt(dt), expire: exp ? fmt(exp) : null };
  }

  function renderOfflineCode(p) {
    if (!isReal()) {
      return unboundGuide(p,'ocBind');
    }
    const cardOf = kind => {
      const d = cacheDesc(kind);
      if (!d) return '<div class="row-sub">未缓存</div>';
      return `<div class="row-sub">${d.expire ? '有效期至 ' + d.expire : '有效期未知'}</div>`;
    };
    p.innerHTML = `
      <div class="group">
        ${['paycode', 'authcode'].map(kind => `
        <div class="group-row">
          <div class="row-icon" style="background:${kind === 'paycode' ? '#1FA94D' : '#5856D6'}">${I.qrcode}</div>
          <div class="row-main"><div class="row-title">${CODE_KIND[kind].name}</div>${cardOf(kind)}</div>
          <button class="btn ghost small" id="pf_${kind}" style="flex:none">预取</button>
        </div>`).join('')}
      </div>
      <div style="display:flex;gap:10px;margin-top:2px">
        <button class="btn primary" id="pfAll" style="flex:1">全部预取</button>
        <button class="btn ghost" id="pfClear" style="flex:1">清除缓存</button>
      </div>`;

    async function doPrefetch(kinds) {
      const marker = p.querySelector('#pfAll');
      if (marker.disabled) return;
      p.querySelectorAll('button').forEach(btn=>btn.disabled = true);
      for (const kind of kinds) {
        const btn = p.querySelector('#pf_' + kind);
        btn.textContent = '预取中…';
        const ok = await prefetchCodeBatch(kind);
        if (!marker.isConnected || currentTab !== 'offlinecode') return;
        if (!ok) { renderOfflineCode(p); return; }
      }
      toast('已缓存');
      renderOfflineCode(p);
    }
    ['paycode','authcode'].forEach(k => { p.querySelector('#pf_' + k).onclick = () => doPrefetch([k]); });
    p.querySelector('#pfAll').onclick = () => doPrefetch(['paycode','authcode']);
    p.querySelector('#pfClear').onclick = () => {
      Store.clearCodeCache();
      toast('已清除本地码缓存');
      render('offlinecode', true);
    };
  }

  /* =========================================================
   * 付款码排序（官方协议：顺序存于服务端 redis，官方 APP 间通用）
   * 列表数据源与官方设置页一致：校园卡 + 各卡电子账户
   * ========================================================= */
  function renderCodeSort(p) {
    if (!isReal()) {
      return unboundGuide(p,'csBind');
    }
    p.innerHTML = `<div class="empty-hint" style="padding:30px 0 10px">正在读取排序配置…</div>`;

    (async () => {
      const auth = await svcAuth(p); if (!auth) return;
      let cards = [], remote = null;
      try {
        [cards, remote] = await Promise.all([
          Real.attempt(a => HuiXin.cardList(a)),
          Real.attempt(a => HuiXin.paySortGet(a))
        ]);
      } catch (e) {
        p.innerHTML = `<div class="empty-hint">${I.warn}<br>读取失败：${escHtml(e.message || '')}</div>`;
        return;
      }
      /* 默认顺序：卡片在前，电子账户按类型排后（官方同款构建规则） */
      const items = [];
      (cards || []).forEach(c => {
        items.push({
          myTitle: c.cardname || '校园卡', myID: String(c.account),
          sub: `卡账户 · ${c.balance != null ? '¥' + money(c.balance) : '余额—'}` +
            (c.unsettle != null ? ` · 待圈存 ¥${money(c.unsettle)}` : '') +
            (c.lostflag === 1 ? ' · 已挂失' : '')
        });
        const accs = (c.accinfo || []).slice().sort((a, b) => (a.type > b.type ? 1 : -1));
        accs.forEach(a => items.push({
          myTitle: (a && a.name) || '电子账户', myID: String(a.type),
          sub: `电子账户${a && a.balance != null ? ' · ¥' + (Number(a.balance) / 100).toFixed(2) : ''}`
        }));
      });
      /* 服务端已存的自定义顺序 */
      if (remote && remote.status && Array.isArray(remote.list) && remote.list.length) {
        const rank = new Map(remote.list.map((x, i) => [String(x.myID), i]));
        items.sort((a, b) => (rank.has(a.myID) ? rank.get(a.myID) : 999) - (rank.has(b.myID) ? rank.get(b.myID) : 999));
      }
      if (!items.length) {
        p.innerHTML = '<div class="empty-hint" style="padding:30px 0">未查询到可排序的账户</div>';
        return;
      }
      const st2 = { on: !!(remote && remote.status), items };

      function draw() {
        p.innerHTML = `
          <div class="group">
            <div class="group-row">
              <div class="row-icon" style="background:#FF9F0A">${I.apps}</div>
              <div class="row-main"><div class="row-title">自定义排序</div></div>
              <div class="ios-switch ${st2.on ? 'on' : ''}" id="sortSw"></div>
            </div>
          </div>
          <div class="section-title">账户顺序</div>
          <div class="group" id="sortList" style="padding:0">
            ${st2.items.map((it, i) => `
            <div class="group-row sort-row" data-id="${escHtml(it.myID)}" style="touch-action:pan-y">
              <div class="drag-handle" title="拖动排序">≡</div>
              <div class="row-main"><div class="row-title">${escHtml(it.myTitle)}</div><div class="row-sub">${escHtml(it.sub || '')}</div></div>
              <div class="row-value" style="font-size:0.71875rem;color:var(--ios-label3)">${i + 1}</div>
            </div>`).join('')}
          </div>`;

        p.querySelector('#sortSw').onclick = async e => {
          const control = e.currentTarget;
          if (control.getAttribute('aria-busy') === 'true') return;
          control.setAttribute('aria-busy','true');
          const to = !control.classList.contains('on');
          control.classList.toggle('on', to);
          toast(to ? '正在保存…' : '正在关闭…');
          const r = await Real.submit(a=>HuiXin.paySortSet(a, to, st2.items.map(x => ({ myTitle: x.myTitle, myID: x.myID }))))
            .catch(err => ({ msg: err.message }));
          control.removeAttribute('aria-busy');
          if (r && (r.code === 200 || r.success)) {
            st2.on = to;
            Store.setPaySort({ status: to, list: st2.items.map(x => ({ myTitle: x.myTitle, myID: x.myID })) });
            toast(to ? '自定义排序已开启' : '已恢复默认顺序');
          } else {
            control.classList.toggle('on', !to);
            toast((r && (r.msg || r.message)) || '保存失败', false);
          }
        };
        enableDragSort(p.querySelector('#sortList'), {
          onCommit: async () => {
            const r = await Real.submit(a=>HuiXin.paySortSet(a, true, st2.items.map(x => ({ myTitle: x.myTitle, myID: x.myID }))))
              .catch(err => ({ msg: err.message }));
            if (r && (r.code === 200 || r.success)) {
              if (!st2.on) { st2.on = true; const sw = p.querySelector('#sortSw'); if (sw) sw.classList.add('on'); }
              Store.setPaySort({ status: true, list: st2.items.map(x => ({ myTitle: x.myTitle, myID: x.myID })) });
              toast('顺序已保存');
            } else {
              toast((r && (r.msg || r.message)) || '保存失败', false);
              render('codesort', true);
            }
          }
        });
      }

      function enableDragSort(container, { onCommit }) {
        let row = null, startY = 0, fromIdx = 0, curIdx = 0, rowH = 0;
        container.addEventListener('pointerdown', e => {
          const h = e.target.closest('.drag-handle');
          if (!h) return;
          row = h.closest('.sort-row');
          rowH = row.offsetHeight || 56;
          startY = e.clientY;
          fromIdx = curIdx = Array.from(container.children).indexOf(row);
          row.classList.add('dragging');
          try { row.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
          e.preventDefault();
        });
        container.addEventListener('pointermove', e => {
          if (!row) return;
          const dy = e.clientY - startY;
          row.style.transform = `translateY(${dy}px)`;
          const to = Math.max(0, Math.min(container.children.length - 1, fromIdx + Math.round(dy / rowH)));
          if (to !== curIdx) {
            curIdx = to;
            Array.from(container.children).forEach((r, i) => {
              if (r === row) return;
              r.style.transition = 'transform .15s';
              r.style.transform = (i > fromIdx && i <= curIdx) ? `translateY(${-rowH}px)`
                : (i < fromIdx && i >= curIdx) ? `translateY(${rowH}px)` : '';
            });
          }
        });
        const finish = () => {
          if (!row) return;
          const moved = st2.items.splice(fromIdx, 1)[0];
          st2.items.splice(curIdx, 0, moved);
          row.classList.remove('dragging');
          row.style.transform = '';
          Array.from(container.children).forEach(r => { if (r !== row) r.style.transform = ''; });
          row = null;
          if (curIdx !== fromIdx) draw();
          if (curIdx !== fromIdx && onCommit) onCommit();
        };
        container.addEventListener('pointerup', finish);
        container.addEventListener('pointercancel', finish);
      }

      draw();
    })();
  }

  /* =========================================================
   * 设备管理 + 登录日志（berserker-base/equipment 与 logs 接口）
   * ========================================================= */
  function deviceRow(d, actionLabel, actionColor) {
    return `
      <div class="group-row" data-id="${escHtml(d.id)}">
        <div class="row-icon" style="background:#8E8E93">${I.card}</div>
        <div class="row-main">
          <div class="row-title">${escHtml(d.name || d.type || '未知设备')}</div>
          <div class="row-sub">${escHtml([d.type, d.sysVersion].filter(Boolean).join(' · ') || '型号未知')}<br>登录于 ${escHtml(d.createTime || d.updateTime || '—')}</div>
        </div>
        ${actionLabel ? `<button class="btn ghost small dev-act" style="flex:none;color:${actionColor}">${actionLabel}</button>` : ''}
      </div>`;
  }

  async function renderDevices(p) {
    if (!isReal()) {
      return unboundGuide(p,'dvBind');
    }
    p.innerHTML = skeletonHtml(3);
    const auth = await svcAuth(p); if (!auth) return;
    let logged = [], authed = [];
    try {
      [logged, authed] = await Promise.all([
        Real.attempt(a => HuiXin.devices(a, 1)),
        Real.attempt(a => HuiXin.devices(a, 0))
      ]);
    } catch (e) { return serviceError(p,e); }

    function draw() {
      p.innerHTML = `
        <div class="section-title">登录设备（${logged.length}）</div>
        <div class="group" data-devices="online">${logged.length ? logged.map(d => deviceRow(d, '下线', 'var(--danger)')).join('')
          : '<div class="empty-hint" style="padding:14px 0">暂无登录设备</div>'}</div>
        <div class="section-title">授权设备（${authed.length}）</div>
        <div class="group" data-devices="authorized">${authed.length ? authed.map(d => deviceRow(d, '移除', 'var(--ios-orange, #FF9F0A)')).join('')
          : '<div class="empty-hint" style="padding:14px 0">暂无授权设备</div>'}</div>`;

      p.querySelectorAll('.group-row[data-id]').forEach(rowEl => {
        const btn = rowEl.querySelector('.dev-act');
        if (!btn) return;
        const id = rowEl.dataset.id;
        const isLogged = rowEl.closest('.group').dataset.devices === 'online';
        btn.onclick = () => {
          const sheet = openSheet(`
            <div class="sheet-title">${isLogged ? '下线该设备？' : '移除该设备授权？'}</div>
            <div class="sheet-sub">${escHtml(rowEl.querySelector('.row-title').textContent)} · ${isLogged ? '下线后需重新登录' : '将清除授权记录'}</div>
            <button class="btn primary" id="devOk" style="background:var(--danger)">${isLogged ? '确认下线' : '确认移除'}</button>
            <button class="btn ghost" id="devCancel" style="margin-top:10px">取消</button>`);
          sheet.querySelector('#devCancel').onclick = closeSheet;
          sheet.querySelector('#devOk').onclick = async () => {
            closeSheet();
            btn.disabled = true;
            try {
              const r = isLogged
                ? await Real.submit(a => HuiXin.deviceOffline(a, id))
                : await Real.submit(a => HuiXin.deviceRemove(a, id));
              if (r && r.code === 200) {
                toast(r.msg || '操作成功');
                if (isLogged) logged = logged.filter(d => String(d.id) !== String(id));
                else authed = authed.filter(d => String(d.id) !== String(id));
                draw();
              } else toast((r && (r.msg || r.message)) || '操作失败', false);
            } catch (e) {
              toast(e.message || '操作失败', false);
            } finally { btn.disabled = false; }
          };
        };
      });
    }
    draw();
  }

  async function renderLogs(p) {
    if (!isReal()) {
      return unboundGuide(p,'lgBind');
    }
    p.innerHTML = `<div class="group login-list"></div><div role="status" class="day-empty"></div>
      <button class="btn ghost" id="logMore">加载更多</button>`;
    const list = p.querySelector('.login-list'), status = p.querySelector('[role=status]');
    const more = p.querySelector('#logMore'), owner = st().real;
    let page = 0;
    more.onclick = async ()=>{
      if (more.disabled) return;
      more.disabled = true;
      more.textContent = '正在查询…';
      try {
        const data = await Real.attempt(a=>HuiXin.loginLogs(a,{current:page+1,size:20}));
        if (!list.isConnected || owner!==st().real) return;
        const rows = data.records || [];
        page++;
        list.insertAdjacentHTML('beforeend',rows.map(l=>`<details>
          <summary>${escHtml(l.equipmentName||l.loginAgent||'未知设备')}<small>${escHtml(String(l.loginTime||'').slice(5,16))}</small></summary>
          <p>${escHtml(l.loginTime||'')}<br>IP ${escHtml(l.loginIp||'—')}${l.equipmentName && l.loginAgent?'<br>'+escHtml(l.loginAgent):''}</p>
        </details>`).join(''));
        status.textContent = list.children.length?'':'暂无登录记录';
        status.hidden = !!list.children.length;
        more.hidden = !rows.length || (data.pages>0?page>=data.pages:data.total>0?list.children.length>=data.total:rows.length<20);
        more.textContent = '加载更多';
      } catch(e) {
        status.hidden = false;
        status.textContent = e.message || '读取失败';
        more.textContent = '重试';
      } finally { more.disabled = false; }
    };
    await more.onclick();
  }

  let cardChoice;
  function selectedCard(cards) {
    return (cardChoice?.owner === st().real && cards.find(c=>String(c.account)===cardChoice.id)) || cards[0];
  }
  function cardSwitcher(p,cards,card,change) {
    if (cards.length<2) return;
    const select = document.createElement('select');
    select.className = 'ios-input card-selector';
    select.setAttribute('aria-label','选择校园卡');
    cards.forEach((c,i)=>select.add(new Option(`${c.cardname||'校园卡'} · ${String(c.account).slice(-4)}`,String(i),false,c===card)));
    select.onchange = ()=>{
      const next = cards[+select.value];
      cardChoice = {owner:st().real,id:String(next.account)};
      change(next);
    };
    p.prepend(select);
  }
  async function renderCardBag(p) { return renderCampusCards(p,false); }
  async function renderCardLost(p) { return renderCampusCards(p,true); }
  async function renderCampusCards(p,manage) {
    if (!isReal()) return unboundGuide(p,manage?'clBind':'cbBind');
    p.innerHTML = skeletonHtml(3);
    const marker = p.firstElementChild, owner = st().real;
    let cards;
    try { cards = await Real.attempt(a=>HuiXin.cardList(a)); }
    catch(e) { if (marker.isConnected) serviceError(p,e); return; }
    if (!marker.isConnected || owner!==st().real) return;
    if (!cards?.length) return serviceError(p,Error('未查询到校园卡'));
    draw(selectedCard(cards));

    function draw(c) {
      const lost = Number(c.lostflag)===1, hidden = st().settings.hideBalances;
      const amount = value=>hidden?'••••':value==null?'—':'¥'+money(value);
      const expiry = String(c.expdate||'—').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
      const num = String(c.account??'');
      p.innerHTML = `<div class="ccard ${lost?'lost':''}">
        <div class="cc-top"><span>${escHtml(c.cardname||'校园卡')}</span><span>${lost?'已挂失':c.accStatus!=null && Number(c.accStatus)!==0?'状态 '+escHtml(c.accStatus):'正常'}</span></div>
        <div class="cc-balance">${amount(c.balance)}</div>
        <div class="cc-name">${escHtml(c.name||'校园卡用户')}</div>
        <button class="cc-num" aria-label="复制卡号" ${num?'':'disabled'}>${escHtml(num.replace(/(.{4})/g,'$1 ').trim())} ${I.copy}</button>
      </div>
      ${manage ? `<button class="btn ${lost?'primary':'task-delete'}" id="${lost?'doUnlost':'doLost'}" ${num?'':'disabled'}>${lost?'解除挂失':'挂失此卡'}</button>
        <button class="btn ghost" style="margin-top:10px" id="clOfficial">学校官方页面</button>` :
        `<div class="bag-actions">
          ${!lost && cards.length===1?`<button id="cbPay">${I.qrcode}付款码</button>`:''}
          <button id="cbBills">${I.records}消费账单</button>
          <button id="cbLost">${I.lock}${lost?'解除挂失':'挂失管理'}</button>
        </div><div class="info-rows">
          ${c.unsettle!=null?`<div class="info-row"><span class="ik">待圈存</span><span class="iv">${amount(c.unsettle)}</span></div>`:''}
          <div class="info-row"><span class="ik">有效期至</span><span class="iv">${escHtml(expiry)}</span></div>
        </div>`}`;
      cardSwitcher(p,cards,c,draw);
      p.querySelector('.cc-num').onclick = ()=>copyText(num);
      if (!manage) {
        const pay = p.querySelector('#cbPay');
        if (pay) pay.onclick = ()=>switchTab('paycode');
        p.querySelector('#cbLost').onclick = ()=>switchTab('cardlost');
        p.querySelector('#cbBills').onclick = ()=>switchTab('cbills');
        return;
      }
      const doLost = p.querySelector('#doLost');
      if (doLost) doLost.onclick = () => confirmSheet(
        '挂失校园卡', `即将挂失卡号 ${c.account}，挂失后立即冻结消费。确认挂失？`, async () => {
          const res = await Real.submit(a => HuiXin.lostCard(a, c.account));
          if (res && res.code === 200 && res.data && (res.data.retcode === '0' || res.data.retcode === '60007')) {
            toast('已挂失'); c.lostflag = 1; draw(c);
          } else { toast((res && res.data && res.data.errmsg) || (res && res.msg) || '挂失失败', false); }
        });
      const doUnlost = p.querySelector('#doUnlost');
      if (doUnlost) doUnlost.onclick = () => confirmSheet(
        '解除挂失', `确认解除卡号 ${c.account} 的挂失？解挂后恢复消费功能。`, async () => {
          try {
            const res = await Real.submit(a => HuiXin.unlostCard(a, c.account));
            if (res && res.code === 200 && res.data && (res.data.retcode === '0' || res.data.retcode === '60007')) {
              toast('已解挂，恢复正常使用'); c.lostflag = 0; draw(c);
            } else { toast((res && res.data && res.data.errmsg) || (res && res.msg) || '解挂失败', false); }
          } catch (e) {
            toast(e.message || '解挂失败，请使用官方页面操作', false);
          }
        });
      p.querySelector('#clOfficial').onclick = () => UI.openOfficial('挂失·解挂',
        '/campus-card/?name=cardOperation', { confirm: false });
    }
    function confirmSheet(title, msg, fn) {
      const sheet = openSheet(`
        <div class="sheet-title" style="color:var(--danger)">${title}</div>
        <div class="sheet-sub">${escHtml(msg)}</div>
        <button class="btn" style="background:var(--danger-soft-bg);color:var(--danger)" id="csOk">确认</button>
        <button class="btn ghost" style="margin-top:10px" onclick="document.querySelector('.sheet-mask').click()">取消</button>`);
      sheet.querySelector('#csOk').onclick = async () => {
        const btn = sheet.querySelector('#csOk');
        if (btn.disabled || owner!==st().real) return;
        btn.disabled = true;
        btn.innerHTML = '<span class="spin"></span> 处理中…';
        btn.style.pointerEvents = 'none';
        try { await fn(); } catch (e) { toast(e.message || '操作失败', false); }
        btn.disabled = false;
        if (sheet.isConnected) closeSheet();
      };
    }
  }

  /* ---------- 校园卡消费账单（真实流水，分页 + 分类筛选 + 搜索 + 单笔详情） ---------- */
  async function renderCardBills(p) {
    if (!isReal()) {
      return unboundGuide(p,'cblBind');
    }
    p.innerHTML = `
      <div class="srch-bar">
        ${I.search.replace('<svg', '<svg width="18" height="18" style="color:var(--ios-label3);flex:none"')}
        <input id="cbSearch" type="search" placeholder="搜索消费描述 / 商户关键词" autocomplete="off">
      </div>
      <div class="seg" id="cbSeg">
        <button class="seg-item active" data-value="">全部</button>
        <button class="seg-item" data-value="2">消费</button>
        <button class="seg-item" data-value="1">充值</button>
      </div>
      <div id="cbStats"></div>
      <div id="cbBody"><div class="empty-hint" style="padding:30px 0 10px">正在查询…</div></div>
      <button class="btn ghost" id="cbMore" style="display:none">加载更早 7 天</button>`;
    const marker = p.querySelector('#cbBody');
    const active = () => marker.isConnected && currentTab==='cbills';
    const auth = await svcAuth(p); if (!auth || !active()) return;
    let cards;
    try { cards = await Real.attempt(a => HuiXin.cardList(a)); }
    catch (e) { if (active()) serviceError(p,e); return; }
    if (!active()) return;
    if (!cards?.length) return serviceError(p,Error('未查询到校园卡'));
    const card = selectedCard(cards);
    cardSwitcher(p,cards,card,()=>renderCardBills(p));
    /* 按 7 天分段加载：分页池往前拉原始记录，展示层按 [segStart, segEnd] 日期段过滤；
     * 「加载更早 7 天」= 段整体前移一周（池未覆盖段起点时自动续拉） */
    const dayOf = t => (t.jndatetimeStr || t.effectdateStr || '').slice(0, 10) || null;
    const addDays = (ds, n) => {
      const [y, m, d] = ds.split('-').map(Number);
      const dt = new Date(y, m - 1, d + n);
      return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
    };
    const state = {
      pool: [], page: 0, pages: 1,
      segEnd: fmtDate(new Date()), segStart: addDays(fmtDate(new Date()), -6),
      type: '', info: '', searched: false, reqId: 0
    };
    /* 累积展示：segStart 随「更早」前移，已加载的记录不被清空 */
    const segList = () => state.pool.filter(rec => {
      const ds = dayOf(rec) || state.segEnd;   // 缺日期的记录计入已加载范围
      return ds >= state.segStart;
    });
    const resetSeg = () => {
      state.pool = []; state.page = 0; state.pages = 1;
      state.segEnd = fmtDate(new Date());
      state.segStart = addDays(state.segEnd, -6);
    };

    /* 池未覆盖到段起点时继续翻页（服务端只按笔数分页，无日期参数） */
    async function ensurePool(needFrom, reqId) {
      while (state.page < state.pages && active() && reqId === state.reqId) {
        const earliest = state.pool.length ? (dayOf(state.pool[state.pool.length - 1]) || '9999') : '9999';
        if (earliest < needFrom) break;
        const d = await Real.attempt(a => HuiXin.turnoverPage(a, {
          size:50, current:state.page+1, type:state.type||null,
          info:state.info||null, account:card?.account
        }));
        if (reqId !== state.reqId || !active()) return false;
        const page = Number(d.current) || state.page+1;
        if (page<=state.page || !d.records?.length) { state.pages = state.page; break; }
        state.page = page;
        state.pages = Number(d.pages)||1;
        state.pool.push(...d.records);
      }
      return true;
    }

    async function load() {
      if (!active()) return;
      const reqId = ++state.reqId;
      p.querySelector('#cbMore').style.display = 'none';
      p.querySelector('#cbStats').replaceChildren();
      p.querySelector('#cbBody').innerHTML = skeletonHtml(4);
      try {
        let ok = await ensurePool(state.segStart, reqId);
        if (!ok || reqId !== state.reqId || !active()) return;
        /* 已加载范围为空（如最近 7 天无交易）：自动往前找有交易的 7 天段——
         * 池里已有更早记录时直接前移段起点；否则续拉；池尽仍无则停（上限约半年） */
        let guard = 0;
        while (!segList().length && guard++ < 26) {
          const earliest = state.pool.length ? (dayOf(state.pool[state.pool.length - 1]) || '9999') : '9999';
          if (earliest < state.segStart) { state.segStart = addDays(state.segStart, -7); continue; }
          if (state.page >= state.pages) break;
          ok = await ensurePool(addDays(state.segStart, -7), reqId);
          if (!ok || reqId !== state.reqId || !active()) return;
        }
        draw();
      } catch (e) {
        if (reqId !== state.reqId || !active()) return;
        toast(e.message || '查询失败', false);
        p.querySelector('#cbBody').innerHTML =
          `<div class="empty-hint">${I.warn}<br>查询失败，请稍后重试</div>`;
      }
    }

    function drawStats() {
      const el = p.querySelector('#cbStats');
      if (!el) return;
      let exp = 0, inc = 0;
      segList().forEach(t => {
        const amt = Math.abs((t.tranamt || 0) / 100);
        if (t.turnoverType === '消费' || (t.tranamt || 0) < 0) exp += amt;
        else inc += amt;
      });
      /* 消费/充值栏目下另一项必为 0，只显示对应合计；全部时三项齐展示 */
      const only = state.type === '2' ? 'exp' : state.type === '1' ? 'inc' : '';
      const cells = [
        only !== 'inc' ? `<div class="stat-cell"><div class="sc-num" style="color:var(--danger)">¥${money(exp)}</div><div class="sc-label">消费合计</div></div>` : '',
        only !== 'exp' ? `<div class="stat-cell"><div class="sc-num" style="color:var(--light-deep)">¥${money(inc)}</div><div class="sc-label">充值合计</div></div>` : '',
        `<div class="stat-cell"><div class="sc-num">${segList().length}</div><div class="sc-label">已加载笔数</div></div>`
      ].filter(Boolean);
      el.innerHTML = `
        <div class="stat-row" style="margin:8px 0 12px;grid-template-columns:repeat(${cells.length},1fr)">
          ${cells.join('')}
        </div>
        <div style="text-align:center;font-size:0.71875rem;color:var(--ios-label3);margin-top:4px">
          ${state.segStart.slice(5).replace('-', '/')} ~ ${state.segEnd.slice(5).replace('-', '/')}${state.searched ? ` · 关键词「${escHtml(state.info)}」` : ''}
        </div>`;
    }

    function draw() {
      drawStats();
      const body = p.querySelector('#cbBody');
      const list = segList();
      if (!list.length) {
        body.innerHTML = `<div class="empty-hint">${I.bill}<br>${state.info ? '未找到相关交易' : '暂无交易记录'}</div>`;
      } else {
        body.innerHTML = `<div class="group">${list.map((t, i) => {
        const amt = (t.tranamt || 0) / 100;
        const isIncome = amt > 0 && t.turnoverType !== '消费';
        const dt = t.effectdateStr || t.jndatetimeStr || '';
        const title = (t.resume || t.payName || t.turnoverType || '交易').trim();
        return `
        <div class="group-row clickable" data-i="${i}" style="padding:12px 16px">
          <div class="row-icon" style="background:${isIncome ? '#34C759' : (t.turnoverType === '消费' ? '#FF9F0A' : '#5856D6')};width:34px;height:34px;border-radius:10px">${t.turnoverType === '消费' ? I.recharge : I.bill}</div>
          <div class="row-main">
            <div class="row-title" style="font-size:0.90625rem">${escHtml(title.length > 22 ? title.slice(0, 22) + '…' : title)}</div>
            <div class="row-sub">${dt.slice(5, 16)}${t.cardBalance != null ? ' · 余额 ¥' + (t.cardBalance / 100).toFixed(2) : ''}</div>
          </div>
          <div class="row-value strong" style="color:${isIncome ? 'var(--light-deep)' : 'var(--ios-label)'}">${isIncome ? '+' : '-'}¥${Math.abs(amt).toFixed(2)}</div>
        </div>`;
      }).join('')}</div>`;
        body.querySelectorAll('[data-i]').forEach(el => el.onclick = () => showDetail(list[+el.dataset.i]));
      }
      const more = p.querySelector('#cbMore');
      const earlier = state.pool.some(t=>dayOf(t) && dayOf(t)<state.segStart);
      more.style.display = earlier || state.page<state.pages ? '' : 'none';
    }

    async function showDetail(t) {
      const amt = (t.tranamt || 0) / 100;
      const isIncome = amt > 0 && t.turnoverType !== '消费';
      const detail = openSheet(`
        <div class="sheet-title">交易详情</div>
        <div style="text-align:center;padding:6px 0 10px">
          <div style="font-size:2.25rem;font-weight:800;color:${isIncome ? 'var(--light-deep)' : 'var(--ios-label)'};font-variant-numeric:tabular-nums">
            ${isIncome ? '+' : '-'}¥${Math.abs(amt).toFixed(2)}</div>
          <div style="font-size:0.78125rem;color:var(--ios-label3);margin-top:2px">${escHtml(t.turnoverType || '')}</div>
        </div>
        <div class="info-rows">
          <div class="info-row"><span class="ik">描述</span><span class="iv">${escHtml(t.resume || t.payName || '—')}</span></div>
          <div class="info-row"><span class="ik">入账时间</span><span class="iv">${escHtml(t.effectdateStr || '—')}</span></div>
          <div class="info-row"><span class="ik">交易时间</span><span class="iv">${escHtml(t.jndatetimeStr || '—')}</span></div>
          ${t.cardBalance != null ? `<div class="info-row"><span class="ik">交易后余额</span><span class="iv">¥${(t.cardBalance / 100).toFixed(2)}</span></div>` : ''}
          ${t.labelName ? `<div class="info-row"><span class="ik">分类</span><span class="iv">${escHtml(t.labelName)}${t.labelRemark ? '（' + escHtml(t.labelRemark) + '）' : ''}</span></div>` : ''}
          ${t.mercname ? `<div class="info-row"><span class="ik">商户</span><span class="iv">${escHtml(t.mercname)}</span></div>` : ''}
        </div>
        <div id="cbDetailExtra"></div>
        <button class="btn ghost" style="margin-top:14px" onclick="document.querySelector('.sheet-mask').click()">关闭</button>`);
      if (t.orderId) {
        /* 单笔详情增强：icon/typeFrom±/标签 等（官方 campus-card-pc 同参数） */
        try {
          const d = await Real.attempt(a => HuiXin.billDetail(a, t.orderId));
          const rec = d && d.data && (Array.isArray(d.data) ? d.data[0] : d.data);
          if (rec && rec.labelName && !t.labelName) {
            if (detail.isConnected && !detail.inert) detail.querySelector('.info-rows').insertAdjacentHTML('beforeend',
              `<div class="info-row"><span class="ik">分类</span><span class="iv">${escHtml(rec.labelName)}</span></div>`);
          }
        } catch (e) { /* 详情增强失败静默 */ }
      }
    }

    let searchTimer = null;
    p.querySelector('#cbSearch').oninput = e => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.info = e.target.value.trim();
        state.searched = !!state.info;
        resetSeg();
        load();
      }, 500);
    };
    setupSeg(p, () => {});
    p.querySelector('#cbSeg').onclick = e => {
      const it = e.target.closest('.seg-item'); if (!it) return;
      state.type = it.dataset.value;
      resetSeg();
      load();
    };
    p.querySelector('#cbMore').onclick = () => {
      state.segStart = addDays(state.segStart, -7);   // 累积：只前移起点，旧记录保留
      load();
    };
    load();
  }

  /* ---------- 我的消息 ---------- */
  async function renderMessages(p) {
    if (!isReal()) {
      return unboundGuide(p,'msgBind');
    }
    p.innerHTML = `<div class="srch-bar">${I.search}<input type="search" placeholder="搜索已加载消息" aria-label="搜索消息"></div>
      <div class="inbox-top"><span role="status"></span><button class="text-link" id="msgReadAll" hidden>全部标为已读</button></div>
      <div id="msgBody"></div><button class="btn ghost" id="msgMore">正在查询…</button>`;
    const field = p.querySelector('input'), body = p.querySelector('#msgBody');
    const read = p.querySelector('#msgReadAll'), more = p.querySelector('#msgMore');
    const count = p.querySelector('[role=status]'), account = st().real;
    const list = [], size = 30;
    let page = 0, marked = false;
    const live = ()=>body.isConnected && account===st().real;
    const format = m=>({
      title:String(m.title || m.msgTitle || m.articleTitle || '通知').trim(),
      content:String(m.content || m.message || m.outstr || '').trim(),
      date:String(m.createDate || m.createtime || m.time || m.sendTime || '')
    });
    function draw() {
      const q = field.value.trim().toLowerCase();
      const hits = list.filter(m=>[m.title,m.content,m.date].some(t=>t.toLowerCase().includes(q)));
      count.textContent = hits.length + ' 条';
      read.hidden = marked || !list.length;
      body.innerHTML = hits.length ? `<div class="group">${hits.map(m=>`
        <button class="message-row" data-message="${m.index}">
          <strong>${escHtml(m.title)}</strong><small>${escHtml(m.date.slice(0,16))}</small>
          ${m.content?`<span>${escHtml(m.content)}</span>`:''}</button>`).join('')}</div>` :
        `<div class="empty-hint">${q?'无匹配消息':'暂无消息'}</div>`;
    }
    body.onclick = e=>{
      const row = e.target.closest('[data-message]');
      if (!row) return;
      const m = list[+row.dataset.message];
      const sheet = openSheet(`<div class="sheet-title">${escHtml(m.title)}</div>
        <div class="sheet-sub">${escHtml(m.date)}</div><div class="message-full">${escHtml(m.content)}</div>
        <button class="btn ghost">复制</button>`);
      sheet.querySelector('.ghost').onclick = ()=>copyText(m.content||m.title);
    };
    field.oninput = draw;
    read.onclick = async ()=>{
      read.disabled = true;
      try {
        const result = await Real.submit(a=>HuiXin.readAllMessages(a));
        if (result?.success===false || (result?.success!==true && Number(result?.code)!==200))
          throw Error(result?.msg || '未能标记已读');
        marked = read.hidden = true;
        toast('已全部标为已读');
      } catch (e) { toast(e.message,false); }
      finally { read.disabled = false; }
    };
    more.onclick = async ()=>{
      if (more.disabled) return;
      more.disabled = true;
      more.textContent = '正在查询…';
      try {
        const data = await Real.attempt(a=>HuiXin.messages(a,{current:page+1,size}));
        if (!live()) return;
        const items = data.records || [];
        for (const item of items) list.push({...format(item),index:list.length});
        page++;
        more.hidden = !items.length || (data.pages>0 ? page>=data.pages : data.total>0 ? list.length>=data.total : items.length<size);
        more.textContent = '加载更多';
        draw();
      } catch (e) {
        if (!live()) return;
        count.textContent = e.message || '查询失败';
        more.textContent = '重试';
      } finally { more.disabled = false; }
    };
    await more.onclick();
  }

  /* ---------- 意见反馈 ---------- */
  const drafts = new WeakMap(), sending = new WeakSet();
  function renderFeedback(p) {
    if (!isReal()) {
      return unboundGuide(p,'fbBind');
    }
    const owner = st().real;
    p.innerHTML = `<div class="card">
      <textarea class="ios-input fb-text" id="fbContent" maxlength="500" aria-label="意见反馈" placeholder="写下意见或建议，至少 5 个字"></textarea>
      <div class="fb-count"></div><button class="btn primary" id="fbSubmit">提交至学校意见箱</button>
    </div>`;
    const input=p.querySelector('#fbContent'), btn=p.querySelector('#fbSubmit');
    const count=p.querySelector('.fb-count');
    input.value = drafts.get(owner)||'';
    input.oninput = ()=>{
      count.textContent = input.value.length+' / 500';
      btn.disabled = input.value.trim().length<5 || sending.has(owner);
      drafts.set(owner,input.value);
    };
    input.oninput();
    btn.onclick = async ()=>{
      if (btn.disabled || owner!==st().real) return;
      const original = input.value;
      sending.add(owner);
      btn.disabled = true;
      btn.textContent = '提交中…';
      try {
        const res = await Real.submit(a=>HuiXin.feedback(a,original.trim()));
        if (Number(res?.code)!==200 || res?.success===false) throw Error(res?.msg||'提交失败');
        if (drafts.get(owner)===original) drafts.delete(owner);
        if (owner===st().real) toast('已提交');
      } catch (e) { toast(e.message || '提交失败',false); }
      finally {
        sending.delete(owner);
        if (owner===st().real) {
          const field = p.querySelector('#fbContent');
          if (field) {
            field.value = drafts.get(owner)||'';
            field.oninput();
            p.querySelector('#fbSubmit').textContent = '提交至学校意见箱';
          }
        }
      }
    };
  }

  /* ---------- 搜索（berserker-search/search/global，应用/资讯/消息） ---------- */
  let lastSearch = '';
  function renderSearch(p) {
    // 本地索引仅在此次搜索期间复用，校内搜索只在用户提交时请求。
    let entries;
    function dateQuery(kw) {
      const today = fmtDate(new Date());
      const q = kw.normalize('NFKC').replace(/\s/g,'');
      const offset = ['今天','明天','后天'].findIndex(k => q.startsWith(k));
      const weekday = q.match(/^(本|下)?(?:星期|周)([一二三四五六日天])/);
      let date, rest;
      if (offset>=0) {
        date = addDays(today,offset);
        rest = q.slice(2);
      } else if (weekday) {
        const n = '一二三四五六日'.indexOf(weekday[2].replace('天','日'))+1;
        const diff = n-ttWeekday(today);
        date = addDays(today,diff+(weekday[1]==='下' || (!weekday[1] && diff<0) ? 7 : 0));
        rest = q.slice(weekday[0].length);
      } else return null;
      return {date,rest:rest.replace(/^的/,'').replace(/^(课|课程|课表|安排|有什么课|上什么课)$/,'')};
    }
    function matchesInAgenda(kw,query) {
      if (!kw) return [];
      if (!entries) {
        const today = fmtDate(new Date());
        entries = scheduleDays(today,31).flatMap(day=>day.courses.filter(c=>c.t!=='stop')
          .map(c=>({date:day.date,when:day.wk+' '+hhmm(c.s),title:c.n,place:c.r})));
      }
      const needle = (query?.rest ?? kw).normalize('NFKC').toLowerCase();
      return entries.filter(x=>(!query || x.date===query.date) && [x.title,x.place,x.date].some(v=>String(v).normalize('NFKC').toLowerCase().includes(needle))).slice(0,6);
    }
    let history = [];
    try {
      const h = JSON.parse(localStorage.getItem('searchHist'));
      if (Array.isArray(h)) history = h.filter(x => typeof x === 'string').slice(0,8);
    } catch {}
    p.innerHTML = `<form class="srch-bar">
      ${I.search.replace('<svg','<svg width="20" height="20"')}
      <input id="srInput" type="search" aria-label="搜索" placeholder="搜索服务、课程、课件、日程、待办"  autocomplete="off" maxlength="80" value="${escHtml(lastSearch)}">
      ${isReal()?'<button class="nav-btn" id="srGo">校内搜索</button>':''}</form>
      <div id="srHist"></div><div id="srLocal"></div><div id="srBody"></div>`;
    const input = p.querySelector('#srInput'), local = p.querySelector('#srLocal');
    const hist = p.querySelector('#srHist'), body = p.querySelector('#srBody');
    function saveHistory(list) {
      history = list.slice(0,8);
      try { localStorage.setItem('searchHist',JSON.stringify(history)); } catch {}
    }
    const remember = q => { if (q) saveHistory([q,...history.filter(x => x !== q)]); };
    let request = 0;
    function search(submit = false) {
      const kw = lastSearch = input.value.trim();
      const id = ++request;
      if (submit) remember(kw);
      hist.innerHTML = !kw && history.length ? `<div class="section-title">最近搜索</div>
        <div class="hist-chips">${history.map(h => `<button class="hist-chip">${escHtml(h)}</button>`).join('')}
        <button class="hist-chip plain" id="srClearHist">清空</button></div>` : '';
      hist.querySelectorAll('button').forEach(b => b.onclick = () => {
        if (b.id === 'srClearHist') saveHistory([]);
        else input.value = b.textContent;
        search();
      });
      const items = kw ? Campus.match(kw) : ['timetable','agenda','cx','ykt','overview','grades','exams','paycode'].map(k => Campus.find(k === 'overview' ? 'elec' : k));
      const query = dateQuery(kw);
      const matches = matchesInAgenda(kw,query);
      const needle = kw.normalize('NFKC').toLowerCase();
      const tasks = kw ? readTasks().map((t,index)=>({...t,index}))
        .filter(t=>[t.text,t.course].some(v=>v?.normalize('NFKC').toLowerCase().includes(needle))).slice(0,8) : [];
      const cxHits = kw && window.CX ? CX.searchLocal(kw) : { courses: [], files: [], notices: [] };
      const hasCxHits = cxHits.courses.length || cxHits.files.length || cxHits.notices.length;
      const remote = isReal() && submit && kw.length >= 1;
      local.innerHTML = items.length ? `<div class="section-title">${kw ? '服务' : '快捷搜索'}</div>${serviceGrid(items)}` :
        remote || matches.length || query || tasks.length || hasCxHits ? '' : '<div class="empty-hint">没有搜索结果</div>';
      if (query) {
        local.insertAdjacentHTML('beforeend',`<button class="group-row" id="searchDate">${I.calendar} ${query.date} · 查看日程 ${TT_CHEV_R}</button>`);
        local.querySelector('#searchDate').onclick=()=>openAgenda(query.date);
      }
      if (cxHits.courses.length) {
        local.insertAdjacentHTML('beforeend',`<div class="section-title">学习通课程</div><div class="group">${cxHits.courses.map((c,i)=>
          `<button class="group-row agenda-result" data-cx-course-hit="${i}">
            <span class="menu-icon">${I.folder || I.cx}</span><span class="row-main">
              <span class="row-title">${escHtml(c.name)}</span>
              <span class="row-sub">${escHtml([c.teacher, c.archived ? '归档' : '在学'].filter(Boolean).join(' · '))}</span>
            </span><i class="chev"></i></button>`).join('')}</div>`);
        local.querySelectorAll('[data-cx-course-hit]').forEach(b=>b.onclick=()=>{
          remember(kw);
          if (window.CxUI) CxUI.openCourse(cxHits.courses[+b.dataset.cxCourseHit], cxCtx(), { tab: 'materials' });
        });
      }
      if (cxHits.files.length) {
        local.insertAdjacentHTML('beforeend',`<div class="section-title">学习通课件</div><div class="group">${cxHits.files.map((f,i)=>
          `<button class="group-row agenda-result" data-cx-file-hit="${i}">
            <span class="menu-icon">${I.doc || I.folder}</span><span class="row-main">
              <span class="row-title">${escHtml(f.name)}</span>
              <span class="row-sub">${escHtml([f.courseName, f.ext ? f.ext.toUpperCase() : '', f.sizeText].filter(Boolean).join(' · '))}</span>
            </span><i class="chev"></i></button>`).join('')}</div>`);
        local.querySelectorAll('[data-cx-file-hit]').forEach(b=>b.onclick=()=>{
          remember(kw);
          const f = cxHits.files[+b.dataset.cxFileHit];
          const c = f && CX.findCourseByKey(f.courseKey);
          if (c && window.CxUI) {
            CxUI.openCourse(c, cxCtx(), { tab: f.sourceKind === 'chapters' ? 'chapters' : 'materials', query: f.sourceKind === 'chapters' ? '' : f.name });
          }
        });
      }
      if (cxHits.notices.length) {
        local.insertAdjacentHTML('beforeend',`<div class="section-title">学习通通知</div><div class="group">${cxHits.notices.map((n,i)=>
          `<button class="group-row agenda-result" data-cx-notice-hit="${i}">
            <span class="menu-icon">${I.message}</span><span class="row-main">
              <span class="row-title">${escHtml(n.title)}</span>
              <span class="row-sub">${escHtml([n.sender, n.time].filter(Boolean).join(' · '))}</span>
            </span><i class="chev"></i></button>`).join('')}</div>`);
        local.querySelectorAll('[data-cx-notice-hit]').forEach(b=>b.onclick=()=>{
          remember(kw);
          const n = cxHits.notices[+b.dataset.cxNoticeHit];
          if (n && window.CxUI) {
            CX.markNoticeReadLocal(n.id);
            CxUI.openNoticeSheet(n, cxCtx());
          }
        });
      }
      if (tasks.length) {
        local.insertAdjacentHTML('beforeend',`<div class="section-title">待办清单</div><div class="group">${tasks.map(t=>
          `<button class="group-row" data-task-hit="${t.index}"><span class="row-main">${escHtml(t.text)}</span><small>${t.done?'已完成':escHtml(taskDeadline(t)||'未完成')}</small>${TT_CHEV_R}</button>`).join('')}</div>`);
        local.querySelectorAll('[data-task-hit]').forEach(b=>b.onclick=()=>{
          switchTab('tasks');
          $('#page-tasks [data-task="'+b.dataset.taskHit+'"]')?.click();
        });
      }
      if (matches.length) {
        local.insertAdjacentHTML('beforeend',`<div class="section-title">未来 31 天</div>
          <div class="group">${matches.map((x,i)=>`<button class="group-row agenda-result" data-match="${i}">
            <span class="menu-icon">${I.calendar}</span><span class="row-main">
              <span class="row-title">${escHtml(x.title)}</span>
              <span class="row-sub">${x.date.slice(5)} ${x.when} ${escHtml(x.place)}</span>
            </span><i class="chev"></i></button>`).join('')}</div>`);
        local.querySelectorAll('[data-match]').forEach(b=>b.onclick=()=>openAgenda(matches[+b.dataset.match].date));
      }
      local.querySelectorAll('[data-act]').forEach(b => b.onclick = () => { remember(kw);
        if (b.dataset.act==='recharge') rechargeMeter = kw.includes('空调')?'ac':kw.includes('照明')?'light':null;
        openService(b.dataset.act); });
      body.replaceChildren();
      if (!remote) return;
      (async () => {
        const live = () => id === request && body.isConnected && currentTab === 'search';
        if (!live()) return;
        body.innerHTML = '<div class="empty-hint">搜索中…</div>';
        try {
          const result = await Real.attempt(a => HuiXin.globalSearch(a,kw));
          if (!live()) return;
          const rows = (result?.records || []).slice(0,30).map(it => {
            let data;
            try { data = JSON.parse(it.info || '{}'); } catch {}
            const title = String(data?.title || it.title || it.info || '无标题');
            const match = it.type === 'app' && Campus.catalog.find(x => title.includes(x.name) || x.keywords.split(' ').includes(title));
            return {data,title,match,it};
          }).filter(row => !items.includes(row.match));
          body.innerHTML = rows.length ? `<div class="section-title">校园搜索</div><div class="group">${rows.map((row,i) =>
            menuRow('result' + i,row.match?.icon || 'doc',escHtml(row.title),row.it.typeName || '')).join('')}</div>` :
            items.length || matches.length || tasks.length || query ? '' : '<div class="empty-hint">没有搜索结果</div>';
          body.querySelectorAll('button').forEach((b,i) => b.onclick = () => {
            remember(kw);
            const {title,match,data} = rows[i];
            if (match) return openService(match.act);
            const kv = Array.isArray(data?.content_map) ? data.content_map : [];
            const sheet = openSheet(`<div class="sheet-title">${escHtml(title)}</div>
              <div class="sheet-sub">${escHtml(data?.subTitle || '')}</div>
              ${kv.map(x => `<div class="info-row"><span class="ik">${escHtml(x.key)}</span><span class="iv">${escHtml(x.value)}</span></div>`).join('')}
              <button class="btn ghost">关闭</button>`);
            sheet.querySelector('.btn').onclick = closeSheet;
          });
        } catch {
          if (live()) body.innerHTML = '<div class="empty-hint">校园搜索暂不可用</div>';
        }
      })();
    }
    input.oninput = e => { if (!e.isComposing) search(); };
    input.oncompositionend = () => search();
    p.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const hits = local.querySelectorAll('button');
      if (!isReal() && hits.length===1) return hits[0].click();
      search(true);
      input.blur();
    };
    p.onkeydown = e => {
      if (e.isComposing || !['ArrowUp','ArrowDown'].includes(e.key)) return;
      const options = [input,...local.querySelectorAll('button'),...body.querySelectorAll('button')];
      const index = options.indexOf(e.target);
      if (index < 0) return;
      e.preventDefault();
      options[(index+(e.key==='ArrowUp'?-1:1)+options.length)%options.length].focus();
    };
    search();
    if (!lastSearch) input.focus({preventScroll:true});
  }

  /* ---------- 个人信息（berserker-base/user + 校园卡） ---------- */
  async function renderProfile(p) {
    if (!isReal()) {
      return unboundGuide(p,'pfBind');
    }
    p.innerHTML = `<div class="empty-hint" style="padding:30px 0 10px">正在查询…</div>`;
    const auth = await svcAuth(p); if (!auth) return;
    try {
      const u = await Real.attempt(a => HuiXin.userInfo(a));
      if (!u) throw new Error('未获取到用户信息');
      const person = [
        ['姓名',u.name],['学号',u.sno||u.account],['性别',({1:'男',2:'女'})[u.sex]],
        ['身份',u.identityName],['院系',u.departmentName],['班级',u.className]
      ];
      function group(rows) {
        return rows.filter(([,v])=>v!=null && v!=='').map(([label,v])=>{
          const copy = ['学号','手机号','邮箱'].includes(label);
          const tag = copy?'button':'div';
          return `<${tag} class="info-row${copy?' contact-copy':''}"><span class="ik">${label}</span>
            <span class="iv">${escHtml(v)}</span>${copy?I.copy:''}</${tag}>`;
        }).join('');
      }
      const contact = group([['手机号',u.mobile],['邮箱',u.email]]);
      p.innerHTML = `<div class="info-rows">${group(person)}</div>
        ${contact?`<div class="section-title">联系方式</div><div class="info-rows">${contact}</div>`:''}`;
      p.querySelectorAll('.contact-copy').forEach(b=>b.onclick=()=>copyText(b.querySelector('.iv').textContent));
    } catch (e) { serviceError(p,e); }
  }

  /* ---------- 卡片密码（官方同款安全键盘，点按键图输入） ---------- */
  function renderCardPwd(p) {
    if (!isReal()) {
      return unboundGuide(p,'cpBind');
    }
    const FIELDS = [
      { key: 'old', label: '当前密码' },
      { key: 'new', label: '新密码（6 位数字）' },
      { key: 'renew', label: '确认新密码' }
    ];
    p.innerHTML = `
      <div class="card">
        <div class="mini-card-head"><span class="mch-title">修改消费密码</span></div>
        <div class="pwd-fields" id="cpFields">
          ${FIELDS.map(fd => `
          <button class="pwd-cell" data-f="${fd.key}"><span class="pc-label">${fd.label}</span>
            <span class="pc-dots" id="cpDots_${fd.key}"></span></button>`).join('')}
        </div>
        <button class="btn primary" id="cpSubmit" style="margin-top:14px">确认修改</button>
      </div>
      <div class="kb-panel" id="cpKb">${skeletonHtml(2)}</div>`;

    const state = { active: 'old', chars: { old: '', new: '', renew: '' }, account: null, kb: null };
    const paintDots = () => FIELDS.forEach(fd => {
      const el = p.querySelector('#cpDots_' + fd.key);
      if (el) el.textContent = '●'.repeat(state.chars[fd.key].length);
      const cell = p.querySelector(`.pwd-cell[data-f="${fd.key}"]`);
      if (cell) cell.classList.toggle('active', state.active === fd.key);
    });
    p.querySelectorAll('.pwd-cell').forEach(c => c.onclick = () => { state.active = c.dataset.f; paintDots(); });

    const buildKb = () => {
      const kb = p.querySelector('#cpKb');
      const imgs = state.kb.numberKeyboardImage || [];
      const map = String(state.kb.numberKeyboard || '');
      kb.innerHTML = `
        <div class="kb-tiles">
          ${imgs.map((im, i) => `<button class="kb-tile" data-i="${i}">
            <img src="data:image/png;base64,${im}" alt="键${i}" draggable="false"></button>`).join('')}
          <button class="kb-tile fn" id="kbDel">删除</button>
        </div>`;
      kb.querySelectorAll('.kb-tile[data-i]').forEach(t => t.onclick = () => {
        const i = +t.dataset.i;
        if (!map[i]) return;
        if (state.chars[state.active].length >= 6) return;
        state.chars[state.active] += map[i];
        if (state.chars[state.active].length >= 6) {
          const idx = FIELDS.findIndex(fd => fd.key === state.active);
          if (idx < FIELDS.length - 1) state.active = FIELDS[idx + 1].key;
        }
        paintDots();
      });
      p.querySelector('#kbDel').onclick = () => {
        state.chars[state.active] = state.chars[state.active].slice(0, -1);
        paintDots();
      };
      paintDots();
    };

    (async () => {
      const auth = await svcAuth(); if (!auth) return;
      try {
        const cards = await Real.attempt(a => HuiXin.cardList(a));
        state.account = cards && cards[0] && cards[0].account;
        if (!state.account) throw new Error('未查询到校园卡');
        const kb = await Real.attempt(a => HuiXin.secureKeyboard(a));
        if (!kb || !kb.numberKeyboard || !Array.isArray(kb.numberKeyboardImage) || !kb.numberKeyboardImage.length) {
          throw new Error('学校服务器未返回安全键盘');
        }
        state.kb = kb;
        buildKb();
      } catch (e) {
        p.querySelector('#cpKb').innerHTML = `<div class="err-banner">${I.warn.replace('<svg', '<svg width="18" height="18"')}<span>${escHtml(e.message)}</span></div>`;
      }
    })();

    p.querySelector('#cpSubmit').onclick = () => {
      const { old: o, new: n, renew: rn } = state.chars;
      if (!o || !n || !rn) return toast('请用安全键盘完整输入三组密码', false);
      if (n.length !== 6) return toast('新密码需为 6 位', false);
      if (n !== rn) return toast('两次新密码不一致', false);
      if (n === o) return toast('新密码与当前密码相同', false);
      const sheet = openSheet(`
        <div class="sheet-title" style="color:var(--danger)">确认修改卡片密码？</div>
        <div class="sheet-sub">将修改校园卡 ${String(state.account)} 的消费密码，<br>修改后刷卡消费与新充值支付均使用新密码</div>
        <button class="btn" style="background:var(--danger-soft-bg);color:var(--danger)" id="cpGo">确认修改</button>
        <button class="btn ghost" style="margin-top:10px" onclick="document.querySelector('.sheet-mask').click()">再想想</button>`);
      sheet.querySelector('#cpGo').onclick = async () => {
        closeSheet();
        const btn = p.querySelector('#cpSubmit');
        btn.innerHTML = '<span class="spin"></span> 提交中…';
        btn.style.pointerEvents = 'none';
        const auth = await svcAuth();
        if (!auth) { btn.innerHTML = '确认修改'; btn.style.pointerEvents = ''; return; }
        try {
          const res = await Real.submit(a => HuiXin.modifyCardPwd(a, {
            account: state.account,
            oldChars: state.chars.old, newChars: state.chars.new, renewChars: state.chars.renew,
            kbUuid: state.kb.uuid
          }));
          const rd = res && res.data || {};
          if (res && res.code === 200 && (rd.retcode === '0' || rd.retcode === '60007')) {
            toast('卡片密码修改成功');
            switchTab('home');
          } else {
            toast((rd.errmsg || (res && res.msg) || '修改失败，请重试') + '', false);
            state.chars = { old: '', new: '', renew: '' };
            state.active = 'old';
            paintDots();
          }
        } catch (e) { toast(e.message || '修改失败', false); }
        btn.innerHTML = '确认修改';
        btn.style.pointerEvents = '';
      };
    };
  }

  /* ---------- 商户服务（原 商户中心/统计查询/商户账单 三合一） ---------- */
  async function renderMerc(p) {
    if (!isReal()) {
      return unboundGuide(p,'mcBind');
    }
    p.innerHTML = `<div class="empty-hint" style="padding:30px 0 10px">正在查询商户账户…</div>`;
    const auth = await svcAuth(p); if (!auth) return;
    try {
      const res = await Real.attempt(a => HuiXin.mercTurnover(a, { size: 20, current: 1 }));
      const records = res && res.data && Array.isArray(res.data.records) ? res.data.records : null;
      if (records) {
        p.innerHTML = `
          <div class="section-title">商户流水（近 20 条）</div>
          <div class="group">${records.map(t2 => `
            <div class="group-row" style="align-items:flex-start;padding:13px 16px">
              <div class="row-main">
                <div class="row-title" style="font-size:0.9375rem">${escHtml(t2.mercname || t2.mercName || t2.name || '商户')}</div>
                <div class="row-sub" style="margin-top:2px">${escHtml(t2.createdate || t2.createtime || '')}</div>
              </div>
              <div class="row-value strong" style="color:var(--light-deep)">${t2.tranamt != null ? '+' + money(t2.tranamt / 100) : ''}</div>
            </div>`).join('')}</div>`;
        return;
      }
      const msg = (res && (res.msg || res.message)) || '未绑定商户一卡通号';
      p.innerHTML = `
        <div class="card bind-prompt">
          <span class="avatar" style="background:linear-gradient(140deg,#FF9F0A,#FF6B22)">${I.shop}</span>
          <h2>${escHtml(msg)}</h2>
          <button class="btn ghost" id="mcOpen">官方商户中心 ↗</button>
        </div>`;
      p.querySelector('#mcOpen').onclick = () => UI.openOfficial('商户中心', '/merchant/', {});
    } catch (e) {
      p.innerHTML = `<div class="empty-hint">${I.warn}<br>查询失败：${escHtml(e.message)}</div>`;
    }
  }

  /* =========================================================
   * 信息门户（webvpn）：入口页 + 课程表 + 成绩单 + 考试 + 图书馆 + 学工
   * 协议与降级策略见 js/webvpn.js 头注与 memory
   * ========================================================= */
  function openWebVpnPage(name, path) {
    const url = /^https?:\/\//i.test(path) ? path : 'https://webvpn.hfut.edu.cn' + path;
    if (window.HXNative && HXNative.openWebVpnPage) {
      HXNative.openWebVpnPage(url);
    } else if (desktopBridge()) {
      desktopPost({ cmd: 'openOverlay', url, title: name || '学校门户', webvpn: true });
    } else {
      window.open(url, '_blank');
      toast('已打开学校门户');
    }
  }

  /* 统一认证密码设置弹层（WebVpn 自动登录用，仅存本机） */
  WebVpn.hooks.passwordPrompt = () => new Promise(resolve => {
    const s = Store.state.settings;
    const sheet = openSheet(`
      <div class="sheet-title">统一认证账号</div>
      <div class="sheet-sub">密码保存在本机，用于自动登录</div>
      <input class="ios-input" id="wvUser" placeholder="学号（统一认证账号）" value="${escHtml(s.webvpnUser || st().real.studentId || '')}">
      <input class="ios-input" id="wvPwd" type="password" placeholder="统一认证密码" style="margin-top:10px">
      <button class="btn primary" id="wvSave" style="margin-top:14px">保存并登录</button>
      <button class="btn ghost" style="margin-top:10px" id="wvCancel">取消</button>`);
    sheet.onDismiss = () => resolve(null);
    sheet.querySelector('#wvSave').onclick = () => {
      const user = sheet.querySelector('#wvUser').value.trim();
      const pwd = sheet.querySelector('#wvPwd').value;
      if (!user || !pwd) return toast('请输入账号与密码', false);
      resolve({ user, pwd });
      closeSheet();
    };
    sheet.querySelector('#wvCancel').onclick = () => { closeSheet(); resolve(null); };
  });

  /* 验证码弹层：图 + 输入框；点图就地换一张（不关弹层，execution 由调用方同步） */
  WebVpn.hooks.captchaPrompt = (b64, refresh) => new Promise((resolve, reject) => {
    const sheet = openSheet(`
      <div class="sheet-title">验证码</div>
      <div class="sheet-sub">统一认证要求输入图形验证码</div>
      <div style="text-align:center;margin:6px 0 12px">
        <button id="wvCapRefresh" aria-label="更换验证码">
          <img id="wvCapImg" alt="验证码" style="display:block;width:180px;height:64px;object-fit:contain;border-radius:10px;background:#fff">
          <span hidden>重新获取验证码</span>
        </button>
        <div id="wvCapHint" role="status" style="font-size:0.8125rem;color:var(--ios-label3);margin-top:6px">看不清？点击图片换一张</div>
      </div>
      <form id="wvCapForm">
        <input class="ios-input" id="wvCapCode" placeholder="输入图片验证码" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="8" inputmode="text">
        <button class="btn primary" id="wvCapGo" style="margin-top:14px">确定</button>
      </form>`);
    sheet.onDismiss = () => reject(new Error('已取消登录'));
    const img = sheet.querySelector('#wvCapImg');
    const input = sheet.querySelector('#wvCapCode');
    const change = sheet.querySelector('#wvCapRefresh');
    const hint = sheet.querySelector('#wvCapHint');
    const submit = sheet.querySelector('#wvCapGo');
    sheet.querySelector('#wvCapForm').onsubmit = event => {
      event.preventDefault();
      if (submit.disabled || sheet.inert) return;
      const code = input.value.normalize('NFKC').trim();
      if (!code) return toast('请输入验证码', false);
      submit.disabled = true;
      resolve(code);
      closeSheet();
    };
    async function showImage(first) {
      change.disabled = input.disabled = submit.disabled = true;
      change.querySelector('span').hidden = true;
      img.style.display = 'block';
      img.style.visibility = 'hidden';
      input.value = '';
      hint.textContent = '正在获取验证码…';
      try {
        const data = first || await refresh();
        img.src = 'data:image/jpeg;base64,' + data;
        await img.decode();
        if (!sheet.isConnected || sheet.inert) return;
        img.style.visibility = '';
        input.disabled = submit.disabled = false;
        hint.textContent = '看不清？点击图片换一张';
        input.focus({ preventScroll:true });
      } catch (err) {
        hint.textContent = (err.name === 'EncodingError' ? '验证码图片加载失败' : err.message) + '，点击重试';
        img.style.display = 'none';
        img.removeAttribute('src');
        change.querySelector('span').hidden = false;
      } finally {
        change.disabled = false;
      }
    }
    change.onclick = () => showImage();
    showImage(b64);
  });
  WebVpn.hooks.toast = toast;

  /* ---------- 门户专用列表选择弹层（项多、需滚动） ---------- */
  function portalPicker(title, items, onPick) {
    const sheet = openSheet(`
      <div class="sheet-title">${title}</div>
      <div style="max-height:420px;overflow-y:auto">
        <div class="group" style="box-shadow:none">
          ${items.map((it, i) => `
            <div class="group-row clickable pk-item" data-i="${i}">
              <div class="row-main"><div class="row-title" style="font-size:0.96875rem">${escHtml(it.name)}</div></div>
              <span class="chev"></span>
            </div>`).join('')}
        </div>
      </div>
      <button class="btn ghost" style="margin-top:10px" onclick="document.querySelector('.sheet-mask').click()">取消</button>`);
    sheet.querySelectorAll('.pk-item').forEach(el => el.onclick = () => {
      closeSheet();
      onPick(items[+el.dataset.i]);
    });
  }

  /* =========================================================
   * NFC 贴卡协议诊断（仅 Android 原生只读探针）
   * + HCE 食堂 POS 嗅探探针（HostApduService：真卡档案应答 + 原始 APDU 抓包）
   * ========================================================= */
  let lastNfcScan = null;
  let hceLog = [];
  let hceActive = false;
  let hceDrawTimer = null;

  function hexSpaced(s) {
    const h = String(s || '').replace(/\s+/g, '').toUpperCase();
    return h ? h.replace(/(..)/g, '$1 ').trim() : '';
  }

  function hceStatusInfo() {
    if (!(window.HXNative && HXNative.hceStatus)) return null;
    try { return JSON.parse(HXNative.hceStatus() || '{}'); } catch (e) { return null; }
  }

  function loadHceLog() {
    hceLog = [];
    if (!(window.HXNative && HXNative.hceGetLog)) return;
    try {
      const arr = JSON.parse(HXNative.hceGetLog() || '[]');
      if (Array.isArray(arr)) hceLog = arr;
    } catch (e) { hceLog = []; }
  }

  /** 根据 POS 发来的 APDU 序列判断联机只读型（分支 A）还是硬件加密认证型（分支 B） */
  function hceBranchOf(entries) {
    const cmds = (entries || []).map(e => String(e.cmd || '').replace(/\s+/g, '').toUpperCase());
    const authNames = {
      '0088': '00 88 内部认证', '0082': '00 82 外部认证', '0084': '00 84 取随机数',
      '8050': '80 50 消费初始化', '80A8': '80 A8 应用初始化', '8052': '80 52 消费扣款',
      '805C': '80 5C 读余额'
    };
    const hit = cmds.find(c => Object.prototype.hasOwnProperty.call(authNames, c.slice(0, 4)));
    if (hit) {
      const label = authNames[hit.slice(0, 4)];
      return {
        branch: 'B',
        headline: '分支 B：PSAM / 硬件加密认证型 POS',
        detail: `已捕获「${label}」指令：密文/报文由真卡安全芯片内部密钥实时计算，单机 HCE 无法离线伪造；下一步应改为「宿舍副机贴真卡 + 主力机 HCE 实时中继 APDU」。`
      };
    }
    if (cmds.some(c => /^(00A4|00B0|00B2)/.test(c))) {
      return {
        branch: 'A',
        headline: '暂只捕获到 SELECT / READ 指令',
        detail: '尚未出现 00 88 / 80 50 等加密指令。若多次贴卡始终只有公开文件读取，则接近分支 A（联机只读卡号型 POS），可直接用真卡公开文件 HCE 单机应答。'
      };
    }
    return null;
  }

  function formatHceReport() {
    const lines = ['=== HFUTBox HCE 食堂 POS 嗅探日志 ==='];
    const info = hceStatusInfo();
    const profile = info && info.profile;
    if (profile) {
      const labels = Array.from(new Set((profile.aids || []).map(a => a.label))).join(' / ');
      lines.push(`真卡档案: ${profile.updatedAt ? new Date(profile.updatedAt).toLocaleString() : '—'} · AID ${labels || '—'} · SFI ${(profile.sfis || []).join(', ') || '—'}`);
    }
    lines.push(`捕获 APDU: ${hceLog.length} 条`);
    const p2 = n => String(n).padStart(2, '0');
    hceLog.forEach((e, i) => {
      const t = new Date(e.ts || Date.now());
      const ts = `${p2(t.getHours())}:${p2(t.getMinutes())}:${p2(t.getSeconds())}.${String(t.getMilliseconds()).padStart(3, '0')}`;
      lines.push(`[${i + 1}] ${ts}  ${e.kind || 'APDU'}`);
      lines.push(`  POS > ${hexSpaced(e.cmd)}`);
      lines.push(`  HCE < ${hexSpaced(e.resp)}`);
      if (e.note) lines.push(`  说明: ${e.note}`);
    });
    const br = hceBranchOf(hceLog);
    if (br) lines.push(`\n--- 判定 ---\n${br.headline}\n${br.detail}`);
    return lines.join('\n');
  }

  function hceSectionHtml() {
    const info = hceStatusInfo();
    if (!info) return '';
    const profile = info.profile || null;
    const aidLabels = profile ? Array.from(new Set((profile.aids || []).map(a => a.label))) : [];
    const profileTxt = info.hasProfile
      ? `${aidLabels.join(' / ') || '真卡'}${profile && (profile.sfis || []).length ? ` · SFI ${profile.sfis.join(', ')}` : ''}${profile && profile.recordCount ? ` · 记录 ${profile.recordCount}` : ''}`
      : '未载入';
    const br = hceBranchOf(hceLog);
    const shown = hceLog.slice(-40).reverse();
    const p2 = n => String(n).padStart(2, '0');
    const timeStr = ts => {
      const t = new Date(ts || Date.now());
      return `${p2(t.getHours())}:${p2(t.getMinutes())}:${p2(t.getSeconds())}.${String(t.getMilliseconds()).padStart(3, '0')}`;
    };
    return `
      <div class="section-title">HCE 食堂 POS 嗅探探针</div>
      <section class="card nfc-hce">
        <div class="nfc-hce-head">
          <div>
            <h3>${hceActive ? '嗅探已开启' : '抓取食堂 POS 的原始 APDU'}</h3>
            <p>${hceActive
              ? '现在请把手机背面贴近食堂刷卡机：本机用真卡 FCI 与公开文件应答，并实时记录 POS 发来的每一条 APDU。'
              : '使用上次贴卡诊断导出的真卡应答档案模拟 SYNJONES / 1PAY；只做协议应答与记录，不发起也不完成扣款。'}</p>
          </div>
          <span class="nfc-hce-state ${hceActive ? 'on' : ''}">${hceActive ? 'ON' : 'OFF'}</span>
        </div>
        <div class="info-rows">
          <div class="info-row"><span class="ik">真卡应答档案</span><span class="iv">${info.hasProfile ? escHtml(profileTxt) : '未载入 · 请先在上方贴一次实体卡'}</span></div>
          <div class="info-row"><span class="ik">HCE 与 NFC</span><span class="iv">${info.supported ? '支持 HCE' : '不支持 HCE'}${info.nfcEnabled === false ? ' · NFC 未开启' : ''}</span></div>
          <div class="info-row"><span class="ik">已捕获 APDU</span><span class="iv"><b>${hceLog.length}</b> 条</span></div>
        </div>
        ${hceLog.length ? `
          <div class="nfc-hce-log">
            ${shown.map(e => `<div class="nfc-hce-item">
              <div class="nfc-hce-item-head"><span class="nfc-hce-kind">${escHtml(e.kind || 'APDU')}</span><span class="nfc-hce-time">${timeStr(e.ts)}</span></div>
              <div class="nfc-hce-line"><span>POS</span><code>${escHtml(hexSpaced(e.cmd))}</code></div>
              <div class="nfc-hce-line"><span>HCE</span><code>${escHtml(hexSpaced(e.resp))}</code></div>
              ${e.note ? `<div class="nfc-hce-note">${escHtml(e.note)}</div>` : ''}
            </div>`).join('')}
          </div>
          ${hceLog.length > 40 ? `<div class="nfc-hce-more">仅展示最近 40 条，完整日志请点“复制 APDU 日志”。</div>` : ''}` : `
          <div class="nfc-hce-empty">尚未捕获 APDU。开启嗅探后把手机贴近食堂 POS 刷卡机，即可看到 POS 发来的原始指令。</div>`}
        ${br ? `<div class="nfc-hce-verdict is-${br.branch === 'B' ? 'b' : 'a'}">
          <b>${escHtml(br.headline)}</b>
          <p>${escHtml(br.detail)}</p>
        </div>` : ''}
        <div class="nfc-hce-actions">
          <button type="button" class="btn primary" id="hceToggle">${hceActive ? '停止 HCE 嗅探' : '开启 HCE 嗅探'}</button>
          <button type="button" class="btn ghost" id="hceCopyLog">${I.copy} 复制 APDU 日志</button>
          <button type="button" class="btn ghost" id="hceClearLog">清空日志</button>
        </div>
        ${info.hasProfile ? '' : `<div class="nfc-hce-tip">提示：先在上方完成一次贴卡诊断，原生探针会自动扫描 SYNJONES 全 SFI 并把真卡 FCI / 公开文件存成应答档案。</div>`}
      </section>`;
  }

  function formatNfcReport(d) {
    if (!d) return '';
    const lines = [
      '=== HFUTBox NFC 卡片诊断报告 ===',
      `卡型判定: ${d.kindLabel || d.cardKind || '未知'}`,
      `UID: ${d.uidHex || '—'} (${d.uidLen || 0}B)`
    ];
    if (d.uidDecBe) lines.push(`物理卡号: BE=${d.uidDecBe} / LE=${d.uidDecLe}`);
    if (d.atqa || d.sakHex) lines.push(`ATQA: ${d.atqa || '—'}  SAK: ${d.sakHex || '—'}`);
    if (Array.isArray(d.techs)) lines.push(`TechList: ${d.techs.join(', ')}`);
    if (d.isoDep) {
      const iso = d.isoDep;
      lines.push('--- CPU / ISO-DEP ---');
      if (iso.historical) lines.push(`HistoricalBytes: ${iso.historical}`);
      if (iso.epBalance != null) lines.push(`电子钱包余额(EP): ¥${Number(iso.epBalance).toFixed(2)} (${iso.balanceSource || ''})`);
      if (iso.edBalance != null) lines.push(`电子存折余额(ED): ¥${Number(iso.edBalance).toFixed(2)}`);
      const hits = iso.hits || [];
      lines.push(`命中目录/AID (${hits.length}): ${hits.map(h => h.name).join(' | ') || '无'}`);
      hits.forEach(h => { if (h.fci) lines.push(`  [${h.name}] FCI=${h.fci.slice(0, 80)}`); });
      (iso.efReads || []).forEach(e => lines.push(`  EF ${e.sfi} (${e.adf}): ${e.len}B head=${e.headHex}`));
      if (iso.sfiScan) {
        const s = iso.sfiScan;
        lines.push(`--- SYNJONES 全 SFI 扫描 (${s.from || '0x01'}–${s.to || '0x1E'}，共探测 ${s.probed || 0} 个) ---`);
        (s.hits || []).forEach(x => lines.push(`  SFI ${x.sfi} ${x.method} ${x.len}B head=${x.headHex}`));
        if (!(s.hits || []).length) lines.push('  0x01–0x1E 未发现免密可读文件');
        if (s.partial) lines.push('  （贴卡中断，仅完成部分扫描）');
      }
      if (iso.hceProfileSaved) lines.push('HCE 真卡应答档案: 已更新');
      if ((iso.txList || []).length) {
        lines.push(`最近脱机交易 (${iso.txList.length}笔):`);
        iso.txList.forEach(t => lines.push(`  #${t.seq} ${t.time || ''} ${t.type} ¥${Number(t.yuan).toFixed(2)} term=${t.terminal}`));
      }
      if (iso.error) lines.push(`ISO-DEP 提示: ${iso.error}`);
    }
    if (d.mifare) {
      const m = d.mifare;
      lines.push('--- MIFARE Classic (M1) ---');
      if (!m.hardwareSupported) {
        lines.push(`硬件说明: ${m.note || '当前机型不支持 M1 扇区读写'}`);
      } else {
        lines.push(`扇区统计: 共 ${m.sectorCount || 0} 扇区 | 默认密钥 ${m.openSectors || 0} | 自定义加密 ${m.lockedSectors || 0}${m.partial ? ' (贴卡中断，仅部分扫描)' : ''}`);
        if (m.block0) lines.push(`Block 0: ${m.block0}`);
        const lockedIds = (m.sectors || []).filter(s => !s.open).map(s => s.s);
        const openIds = (m.sectors || []).filter(s => s.open).map(s => `${s.s}(${s.keyA || s.keyB})`);
        if (openIds.length) lines.push(`开放扇区: ${openIds.join(', ')}`);
        if (lockedIds.length) lines.push(`加密扇区: ${lockedIds.join(', ')}`);
      }
      if (m.error) lines.push(`M1 提示: ${m.error}`);
    }
    if (d.verdict) {
      lines.push('--- 结论 ---');
      lines.push(d.verdict.headline || '');
      if (d.verdict.summary) lines.push(d.verdict.summary);
      if (d.verdict.nextStep) lines.push('可行路线: ' + d.verdict.nextStep);
    }
    return lines.join('\n');
  }

  function renderNfc(p) {
    const native = !!(window.HXNative && HXNative.nfcStatus);
    let stInfo = { supported: false, enabled: false };
    if (native) {
      try { stInfo = JSON.parse(HXNative.nfcStatus() || '{}'); } catch {}
    }

    const heroHtml = () => {
      if (!native) {
        return `<section class="card nfc-hero is-off">
          <div class="nfc-icon">${I.nfc}</div>
          <h2>仅支持 Android 客户端</h2>
          <p>请在手机端安装并打开工大盒子 APK，再将实体校园卡贴在手机背面 NFC 感应区进行协议诊断。</p>
        </section>`;
      }
      if (!stInfo.supported) {
        return `<section class="card nfc-hero is-off">
          <div class="nfc-icon">${I.nfc}</div>
          <h2>当前设备未配备 NFC</h2>
          <p>系统未检测到可用的 NFC 硬件模块。</p>
        </section>`;
      }
      if (!stInfo.enabled) {
        return `<section class="card nfc-hero is-warn">
          <div class="nfc-icon">${I.nfc}</div>
          <h2>手机 NFC 未开启</h2>
          <p>请先开启系统 NFC，再返回本页将实体校园卡贴在手机背面。</p>
          <button type="button" class="btn primary" id="nfcOpenSet" style="margin-top:12px">前往开启 NFC</button>
        </section>`;
      }
      return `<section class="card nfc-hero is-ready">
        <div class="nfc-icon">${I.nfc}</div>
        <h2>请将校园卡贴近手机背面</h2>
        <p>保持不动约 2 秒以完成 CPU 全 SFI 与 M1 扇区探测 · 严格只读，绝不改动卡内数据</p>
      </section>`;
    };

    const resultHtml = d => {
      if (!d) return '';
      const v = d.verdict || {};
      const iso = d.isoDep || null;
      const m1 = d.mifare || null;
      const hits = iso && Array.isArray(iso.hits) ? iso.hits : [];
      const efReads = iso && Array.isArray(iso.efReads) ? iso.efReads : [];
      const txList = iso && Array.isArray(iso.txList) ? iso.txList : [];
      const sfiScan = iso && iso.sfiScan ? iso.sfiScan : null;
      const sectors = m1 && Array.isArray(m1.sectors) ? m1.sectors : [];
      return `
        <section class="card nfc-verdict nfc-lv-${escHtml(v.level || 'other')}">
          <div class="nfc-v-badge">${escHtml(d.kindLabel || '卡片诊断')}</div>
          <h3>${escHtml(v.headline || '已完成贴卡读取')}</h3>
          ${v.summary ? `<p class="nfc-v-sum">${escHtml(v.summary).replace(/\n/g, '<br>')}</p>` : ''}
          ${v.nextStep ? `<div class="nfc-v-next"><b>技术路径：</b>${escHtml(v.nextStep)}</div>` : ''}
        </section>

        <div class="section-title">物理层参数</div>
        <div class="info-rows">
          <div class="info-row"><span class="ik">卡型</span><span class="iv">${escHtml(d.kindLabel || '—')}</span></div>
          <div class="info-row"><span class="ik">UID (Hex)</span><span class="iv mono">${escHtml(d.uidHex || '—')}</span></div>
          ${d.uidDecBe ? `<div class="info-row"><span class="ik">10位卡号</span><span class="iv mono">正 ${escHtml(d.uidDecBe)} / 反 ${escHtml(d.uidDecLe)}</span></div>` : ''}
          ${d.atqa ? `<div class="info-row"><span class="ik">ATQA / SAK</span><span class="iv mono">${escHtml(d.atqa)} / ${escHtml(d.sakHex || '—')}</span></div>` : ''}
          <div class="info-row"><span class="ik">协议栈</span><span class="iv mono">${escHtml((d.techs || []).join(', ') || '—')}</span></div>
        </div>

        ${iso ? `
          <div class="section-title">CPU / ISO-DEP 探测</div>
          <div class="info-rows">
            <div class="info-row"><span class="ik">电子钱包 (EP)</span><span class="iv">${iso.epBalance != null ? `<b>¥${Number(iso.epBalance).toFixed(2)}</b>` : '未读到或需密钥'}</span></div>
            ${iso.edBalance != null ? `<div class="info-row"><span class="ik">电子存折 (ED)</span><span class="iv"><b>¥${Number(iso.edBalance).toFixed(2)}</b></span></div>` : ''}
            <div class="info-row"><span class="ik">命中目录/AID</span><span class="iv">${hits.length ? escHtml(hits.map(h => h.name).join('、')) : '无标准目录命中'}</span></div>
            ${iso.historical ? `<div class="info-row"><span class="ik">历史字节</span><span class="iv mono">${escHtml(iso.historical)}</span></div>` : ''}
            ${efReads.length ? `<div class="info-row"><span class="ik">免密公开文件</span><span class="iv mono">${escHtml(efReads.map(e => `${e.sfi}(${e.len}B)`).join(', '))}</span></div>` : ''}
            ${iso.hceProfileSaved ? `<div class="info-row"><span class="ik">HCE 应答档案</span><span class="iv">已更新（可用于下方嗅探探针）</span></div>` : ''}
          </div>
          ${sfiScan ? `
            <div class="section-title">SYNJONES 全 SFI 免密扫描</div>
            <div class="card nfc-sfi-card">
              <div class="info-rows">
                <div class="info-row"><span class="ik">范围 / 命中</span><span class="iv mono">${escHtml(`${sfiScan.from || '0x01'}–${sfiScan.to || '0x1E'}`)} · 探测 ${sfiScan.probed || 0} 个 · 命中 <b>${(sfiScan.hits || []).length}</b>${sfiScan.partial ? '（贴卡中断）' : ''}</span></div>
              </div>
              ${(sfiScan.hits || []).length ? `<div class="nfc-sfi-list">${(sfiScan.hits || []).map(x => `<div class="nfc-sfi-row">
                <span class="nfc-sfi-tag">SFI ${escHtml(x.sfi)}</span>
                <span class="nfc-sfi-method">${escHtml(x.method)}</span>
                <span class="nfc-sfi-len">${x.len}B</span>
                <code class="nfc-sfi-hex">${escHtml(x.headHex)}</code>
              </div>`).join('')}</div>` : `<div class="nfc-hce-tip">0x01–0x1E 均未返回免密文件（6A82 / 6A83）。</div>`}
            </div>` : ''}
          ${txList.length ? `
            <div class="section-title">芯片内脱机交易记录（证实 CPU 扣款）</div>
            <div class="info-rows">
              ${txList.map(t => `<div class="info-row">
                <span class="ik">${escHtml(t.time || ('#' + t.seq))} · ${escHtml(t.type)}</span>
                <span class="iv mono"><b>¥${Number(t.yuan).toFixed(2)}</b></span>
              </div>`).join('')}
            </div>` : ''}
          ${iso.error ? `<div class="err-banner">${I.warn}<span>${escHtml(iso.error)}</span></div>` : ''}
        ` : ''}

        ${m1 ? `
          <div class="section-title">MIFARE Classic (M1) 扇区审计</div>
          ${!m1.hardwareSupported ? `<div class="card nfc-note">${escHtml(m1.note || '当前机型不支持 M1 扇区检测')}</div>` : `
            <div class="info-rows">
              <div class="info-row"><span class="ik">容量 / 扇区</span><span class="iv">${m1.size || 0} B · ${m1.sectorCount || 0} 扇区</span></div>
              <div class="info-row"><span class="ik">密钥分布</span><span class="iv">默认密钥 <b>${m1.openSectors || 0}</b> · 自定义加密 <b>${m1.lockedSectors || 0}</b>${m1.partial ? '（中断）' : ''}</span></div>
              ${m1.block0 ? `<div class="info-row"><span class="ik">Block 0</span><span class="iv mono">${escHtml(m1.block0)}</span></div>` : ''}
            </div>
            ${sectors.length ? `<div class="card nfc-sec-card">
              <div class="nfc-sec-legend"><span><i class="open"></i>默认密钥</span><span><i class="lock"></i>自定义加密</span></div>
              <div class="nfc-sec-grid">${sectors.map(s => `<span class="nfc-sec ${s.open ? 'open' : 'lock'}">S${s.s}</span>`).join('')}</div>
            </div>` : ''}`}
          ${m1.error ? `<div class="err-banner">${I.warn}<span>${escHtml(m1.error)}</span></div>` : ''}
        ` : ''}

        ${d.error ? `<div class="err-banner">${I.warn}<span>${escHtml(d.error)}</span></div>` : ''}
        <button type="button" class="btn primary" id="nfcCopyReport">${I.copy} 复制诊断报告</button>
        <button type="button" class="btn ghost" id="nfcClearReport" style="margin-top:10px">清空结果</button>`;
    };

    const drawHce = () => {
      if (currentTab !== 'nfc' || !p.isConnected) return;
      const root = p.querySelector('#hceRoot');
      if (!root) return;
      root.innerHTML = hceSectionHtml();
      wireHce();
    };

    const scheduleHceDraw = () => {
      if (hceDrawTimer) return;
      hceDrawTimer = setTimeout(() => { hceDrawTimer = null; drawHce(); }, 30);
    };

    const toggleHce = () => {
      if (!window.HXNative || !HXNative.hceStart) return;
      if (hceActive) {
        try { HXNative.hceStop(); } catch (e) {}
        hceActive = false;
        try { HXNative.nfcStart('window.__nfcTagCB('); } catch (e) {}
        drawHce();
        toast('已停止 HCE 嗅探');
        return;
      }
      if (!stInfo.supported || !stInfo.enabled) { toast('请先开启系统 NFC', false); return; }
      const info = hceStatusInfo() || {};
      if (!info.supported) { toast('当前机型不支持 HCE 卡模拟', false); return; }
      if (!info.hasProfile) { toast('请先贴一次实体卡完成诊断，载入真卡应答档案', false); return; }
      try { HXNative.nfcStop(); } catch (e) {}   // 停止 ReaderMode，避免与 HCE 争用 NFC
      let ok = false;
      try { ok = !!HXNative.hceStart('window.__hceApduCB('); } catch (e) {}
      if (!ok) {
        toast('HCE 启动失败，请确认 NFC 已开启', false);
        try { HXNative.nfcStart('window.__nfcTagCB('); } catch (e) {}
        return;
      }
      hceActive = true;
      drawHce();
      toast('HCE 嗅探已开启，请贴近食堂 POS 刷卡机');
    };

    const wireHce = () => {
      const root = p.querySelector('#hceRoot');
      if (!root) return;
      const toggle = root.querySelector('#hceToggle');
      if (toggle) toggle.onclick = toggleHce;
      const copyLog = root.querySelector('#hceCopyLog');
      if (copyLog) copyLog.onclick = () => copyText(formatHceReport());
      const clear = root.querySelector('#hceClearLog');
      if (clear) clear.onclick = () => {
        try { HXNative.hceClearLog && HXNative.hceClearLog(); } catch (e) {}
        hceLog = [];
        drawHce();
        toast('已清空 HCE 日志');
      };
    };

    const draw = () => {
      if (currentTab !== 'nfc' || !p.isConnected) return;
      p.innerHTML = heroHtml() + `<div id="nfcResult">${resultHtml(lastNfcScan)}</div><div id="hceRoot">${hceSectionHtml()}</div>`;
      const openSet = p.querySelector('#nfcOpenSet');
      if (openSet) openSet.onclick = () => HXNative.openNfcSettings();
      const copyBtn = p.querySelector('#nfcCopyReport');
      if (copyBtn) copyBtn.onclick = () => copyText(formatNfcReport(lastNfcScan));
      const clrBtn = p.querySelector('#nfcClearReport');
      if (clrBtn) clrBtn.onclick = () => { lastNfcScan = null; draw(); };
      wireHce();
    };

    window.__nfcTagCB = data => {
      if (currentTab !== 'nfc') return;
      lastNfcScan = data;
      if (navigator.vibrate) navigator.vibrate(50);
      draw();
      toast('已读取卡片：' + (data.kindLabel || data.uidHex || '完成'));
    };
    window.__nfcStatusCB = s => {
      if (currentTab !== 'nfc') return;
      stInfo = s || stInfo;
      draw();
    };
    window.__hceApduCB = entry => {
      if (!entry) return;
      hceLog.push(entry);
      if (hceLog.length > 200) hceLog.shift();
      if (currentTab === 'nfc') scheduleHceDraw();
    };
    window.__hceStatusCB = () => {
      if (currentTab !== 'nfc') return;
      loadHceLog();
      draw();
    };

    loadHceLog();
    const hceSt = hceStatusInfo();
    if (hceSt && hceSt.active && !hceActive && window.HXNative && HXNative.hceStop) {
      try { HXNative.hceStop(); } catch (e) {}   // 清理上次异常退出残留的 HCE 路由
    }
    draw();
    if (native && stInfo.supported && stInfo.enabled && !hceActive) {
      try { HXNative.nfcStart('window.__nfcTagCB('); } catch (e) {}
    }
  }

  /* ---------- 门户入口页 ---------- */
  async function renderPortal(p) {
    p.innerHTML = `<div class="group">
      ${menuRow('wvSetPwd','portal','统一认证',st().settings.webvpnUser || '登录')}
      <div class="info-row"><span class="ik">连接状态</span><span id="vpnStatus" class="iv" role="status">检查中…</span></div>
      </div>${serviceGrid(['grades','exams','lib','xg'].map(Campus.find))}`;
    wireServices(p);
    const status = p.querySelector('#vpnStatus');
    const btn = p.querySelector('#wvSetPwd');
    let loginStarted = false;
    btn.onclick = async () => {
      const credentials = await WebVpn.hooks.passwordPrompt();
      if (!credentials) return;
      loginStarted = true;
      btn.disabled = true;
      status.textContent = '登录中…';
      try {
        await WebVpn.ensureLogin({credentials});
        if (window.XgUI && XgUI.clearCache) XgUI.clearCache();
        prefetchSchedule();
        if (currentTab === 'portal') renderPortal(p);
      } catch (e) {
        status.textContent = e.message;
      } finally { btn.disabled = false; }
    };
    try {
      const result = await WebVpn.check();
      if (loginStarted) return;
      if (result.ok) {
        status.textContent = '已登录';
      } else if (result.error) {
        status.textContent = '暂不可用';
      } else if (st().settings.webvpnUser && st().settings.webvpnPwd) {
        status.textContent = '自动登录中…';
        try {
          await WebVpn.ensureLogin({ quiet: true });
          if (!loginStarted && status.isConnected) {
            status.textContent = '已登录';
            prefetchSchedule();
          }
        } catch {
          if (!loginStarted && status.isConnected) status.textContent = '未登录';
        }
      } else {
        status.textContent = '未登录';
      }
    } catch { if (!loginStarted) status.textContent = '暂不可用'; }
  }

  /* ---------- 课程表（原生周视图） ---------- */
  /* 课表与桌面小组件共享课程色，周视图按主题生成底色和文字色。 */
  const TT_COLORS = [
    '#F27BAD', '#F8924C', '#E9BC37', '#A6CF4D', '#2FC9AE', '#38C2DA', '#3D9DF2',
    '#7D8CF5', '#AD85F0', '#F58282', '#3FCF74', '#CE9260', '#FB8E6C', '#D973C9'
  ];
  const WEEKDAY_CN = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const TT_CHEV_L = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 5.5 8 12l6.5 6.5"/></svg>';
  const TT_CHEV_R = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 5.5 16 12l-6.5 6.5"/></svg>';
  const ttWeekDates = (startDate, week) => {
    const [y, m, d] = startDate.split('-').map(Number);
    const base = new Date(y, m - 1, d + (week - 1) * 7);
    return Array.from({ length: 7 }, (_, i) => {
      const dt = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    });
  };
  /* 考试时间解析："2026-09-19 19:00~21:00" → 日期/起止(hhmm 数字)/周几(1=周一…7=周日) */
  function ttParseExamTime(s) {
    const m = /^(20\d{2}-\d{2}-\d{2})\s+(\d{1,2}):(\d{2})\s*[~～–—至-]\s*(\d{1,2}):(\d{2})/.exec(s || '');
    if (!m) return null;
    const dt = new Date(+m[1].slice(0, 4), +m[1].slice(5, 7) - 1, +m[1].slice(8, 10));
    if (isNaN(dt.getTime()) || fmtDate(dt)!==m[1] || +m[2]>23 || +m[4]>23 ||
        +m[3]>59 || +m[5]>59 || +m[2]*100+ +m[3]>=+m[4]*100+ +m[5]) return null;
    return { date: m[1], start: +m[2] * 100 + +m[3], end: +m[4] * 100 + +m[5], weekday: dt.getDay() || 7 };
  }
  /* 日期串 → 周几(1=周一…7=周日) */
  function ttWeekday(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d).getDay() || 7;
  }
  /* 课表注释与自定义日程（localStorage 独立存储，与教务缓存无关）：
   * lesson:  课程通用注释 { [lessonId]: text }
   * once:    单次课注释 { [date|lessonId]: text }
   * exam:    考试注释 { [date|start-end]: text }
   * events:  自定义日程 [ { id, date, start, end, title, note } ]
   * adjust:  本地调课（只影响"这一次"，教务只读不动）
   *          cancels: [ { date, weekIndex, weekday, lessonId } ]   停课一次
   *          moves:   [ { date, weekIndex, weekday, lessonId, startTime, endTime,
   *                        newDate, newStart, newEnd, room, createdAt, keep } ]  本次挪课
   * 旧版的 daymap / reminded 字段已迁入 portal.tt.calendar.v1（见 ttCal），
   * 此处不再读写，留在原地仅作历史数据 */
  function ttNotes() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem('portal.tt.notes.v1')); } catch (e) { /* 重建 */ }
    if (!d || typeof d !== 'object') d = {};
    d.lesson = d.lesson || {}; d.once = d.once || {}; d.exam = d.exam || {};
    if (!Array.isArray(d.events)) d.events = [];
    if (!d.adjust || typeof d.adjust !== 'object') d.adjust = { cancels: [], moves: [] };
    if (!Array.isArray(d.adjust.cancels)) d.adjust.cancels = [];
    if (!Array.isArray(d.adjust.moves)) d.adjust.moves = [];
    return d;
  }
  function ttNotesSave(d) {
    try { localStorage.setItem('portal.tt.notes.v1', JSON.stringify(d)); return true; }
    catch { toast('本机存储不足，修改未保存',false); return false; }
  }

  /* ---------- 用户日历（休息日覆盖 + 学校通知）：portal.tt.calendar.v1 ----------
   * 只存用户写过的例外；自然星期、官方放假、官方补班都不进这张表——官方数据
   * 更新后，没被用户碰过的日子自动跟上。
   * rest:   { [date]: { name } }                     用户标记的休息日
   * notice: { [date]: { asWeekday:1..7, note, at } }  学校通知（按周几上课）
   * 首次读取时把旧 notes.v1 的 daymap 一次性映射进来（旧字段留在原地不再读）：
   * {off:true,name} → rest；{asWeekday:≠自然星期} → notice；等于自然星期与 reminded 丢弃。
   * 迁移失败静默当没有用户覆盖，官方数据足够画课表 */
  function ttCal() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem('portal.tt.calendar.v1')); } catch (e) { /* 重建 */ }
    if (!d || typeof d !== 'object') d = {};
    if (!d.rest || typeof d.rest !== 'object') d.rest = {};
    if (!d.notice || typeof d.notice !== 'object') d.notice = {};
    if (!d.migAt) {
      d.migAt = Date.now();
      let notes = null;
      try { notes = JSON.parse(localStorage.getItem('portal.tt.notes.v1')); } catch (e) { /* 无旧数据 */ }
      const dm = notes && notes.daymap;
      if (dm && typeof dm === 'object') {
        Object.keys(dm).forEach(ds => {
          const it = dm[ds];
          if (!it || typeof it !== 'object') return;
          if (it.off) {
            if (!d.rest[ds]) d.rest[ds] = { name: it.name || '假期' };
          } else if (it.asWeekday && +it.asWeekday !== ttWeekday(ds)) {
            if (!d.notice[ds]) d.notice[ds] = { asWeekday: +it.asWeekday, note: '', at: d.migAt };
          }
        });
      }
      ttCalSave(d);
    }
    return d;
  }
  function ttCalSave(d) {
    try { localStorage.setItem('portal.tt.calendar.v1', JSON.stringify(d)); return true; }
    catch { toast('本机存储不足，日历未保存',false); return false; }
  }

  /* iOS 风格时间滚轮（scroll-snap 双列 时:分）：自绘 UI，替代原生 time input。
   * 滚动停稳后 onChange 回调 hhmm 数字；set() 平移到指定值 */
  function timeWheel(value, onChange) {
    const ROW = 40;
    const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
    const mins = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));
    const col = vals => {
      const el = document.createElement('div');
      el.className = 'tp-col';
      el.innerHTML = '<div class="tp-pad"></div>'
        + vals.map(v => `<div class="tp-opt">${v}</div>`).join('')
        + '<div class="tp-pad"></div>';
      return el;
    };
    const root = document.createElement('div');
    root.className = 'tp-wheel';
    const hCol = col(hours), mCol = col(mins);
    root.appendChild(hCol);
    root.appendChild(mCol);
    root.insertAdjacentHTML('beforeend', '<div class="tp-band"></div><div class="tp-colon">:</div>');
    const read = () => Math.round(hCol.scrollTop/ROW)*100 + Math.round(mCol.scrollTop/ROW);
    let last = value;
    function commit() {
      const v = read();
      if (v === last) return;
      last = v;
      onChange(v);
    }
    for (const el of [hCol,mCol]) {
      el.tabIndex = 0;
      el.setAttribute('aria-label',el===hCol?'小时':'分钟');
      el.addEventListener('scroll',commit,{passive:true});
      el.onclick = e => {
        const opt = e.target.closest('.tp-opt');
        if (opt) { el.scrollTop = +opt.textContent*ROW; commit(); }
      };
      el.onkeydown = e => {
        if (!['ArrowUp','ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        el.scrollTop += e.key === 'ArrowUp' ? -ROW : ROW;
        commit();
      };
    }
    return {
      el:root, commit,
      set(v) {
        last = v;
        hCol.scrollTop = Math.floor(v/100)*ROW;
        mCol.scrollTop = v%100*ROW;
      }
    };
  }

  /* ---------- 节假日（国务院办公厅公告；holiday-cn 社区同步，非编造） ----------
   * 内置为离线兜底（发版时打包当年公告数据）；在线校准静默进行（jsdelivr →
   * raw.githubusercontent，均带 Access-Control-Allow-Origin:*），失败仅缺角标不影响课表。
   * days: { [date]: { name, off } }，off=false 为调休补班日（周六/周日上班） */
  const TT_HOLIDAY_BUILTIN = {
    2026: {
      papers: ['https://www.gov.cn/zhengce/zhengceku/202511/content_7047091.htm'],
      days: {
        '2026-01-01': { name: '元旦', off: true }, '2026-01-02': { name: '元旦', off: true },
        '2026-01-03': { name: '元旦', off: true }, '2026-01-04': { name: '元旦', off: false },
        '2026-02-14': { name: '春节', off: false }, '2026-02-15': { name: '春节', off: true },
        '2026-02-16': { name: '春节', off: true }, '2026-02-17': { name: '春节', off: true },
        '2026-02-18': { name: '春节', off: true }, '2026-02-19': { name: '春节', off: true },
        '2026-02-20': { name: '春节', off: true }, '2026-02-21': { name: '春节', off: true },
        '2026-02-22': { name: '春节', off: true }, '2026-02-23': { name: '春节', off: true },
        '2026-02-28': { name: '春节', off: false },
        '2026-04-04': { name: '清明节', off: true }, '2026-04-05': { name: '清明节', off: true },
        '2026-04-06': { name: '清明节', off: true },
        '2026-05-01': { name: '劳动节', off: true }, '2026-05-02': { name: '劳动节', off: true },
        '2026-05-03': { name: '劳动节', off: true }, '2026-05-04': { name: '劳动节', off: true },
        '2026-05-05': { name: '劳动节', off: true }, '2026-05-09': { name: '劳动节', off: false },
        '2026-06-19': { name: '端午节', off: true }, '2026-06-20': { name: '端午节', off: true },
        '2026-06-21': { name: '端午节', off: true },
        '2026-09-20': { name: '中秋节', off: false },
        '2026-09-25': { name: '中秋节', off: true }, '2026-09-26': { name: '中秋节', off: true },
        '2026-09-27': { name: '中秋节', off: true },
        '2026-10-01': { name: '国庆节', off: true }, '2026-10-02': { name: '国庆节', off: true },
        '2026-10-03': { name: '国庆节', off: true }, '2026-10-04': { name: '国庆节', off: true },
        '2026-10-05': { name: '国庆节', off: true }, '2026-10-06': { name: '国庆节', off: true },
        '2026-10-07': { name: '国庆节', off: true }, '2026-10-10': { name: '国庆节', off: false }
      }
    }
  };
  let ttHolidayYears = null;   // 年份库：内置 ⊕ 在线数据（在线优先），懒加载
  function ttHolidays() {
    if (ttHolidayYears) return ttHolidayYears;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem('portal.holidays.v1')); } catch (e) { /* 重建 */ }
    ttHolidayYears = {};
    Object.keys(TT_HOLIDAY_BUILTIN).forEach(y => { ttHolidayYears[y] = TT_HOLIDAY_BUILTIN[y]; });
    if (saved && saved.years) Object.keys(saved.years).forEach(y => { ttHolidayYears[y] = saved.years[y]; });
    return ttHolidayYears;
  }
  function ttHolidayInfo(dateStr) {
    const y = ttHolidays()[dateStr.slice(0, 4)];
    return y ? (y.days[dateStr] || null) : null;
  }
  /* 在线校准：TTL 7 天；每年并行、双源串行；结果（含失败时的 fetchedAt）都落盘，
   * 避免断网时每次进页面都重试。失败静默，内置数据继续兜底 */
  let ttHolidaySyncing = false;
  function ttHolidaySync(years) {
    const key = 'portal.holidays.v1';
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(key)); } catch (e) { /* 重建 */ }
    if (saved && saved.fetchedAt && Date.now() - saved.fetchedAt < 7 * 864e5) return Promise.resolve();
    if (ttHolidaySyncing) return Promise.resolve();
    ttHolidaySyncing = true;
    const fetchYear = y => Promise.resolve().then(async () => {
      for (const base of ['https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/',
                          'https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/']) {
        try {
          const ctl = new AbortController();
          const to = setTimeout(() => ctl.abort(), 8000);
          const r = await fetch(base + y + '.json', { signal: ctl.signal });
          clearTimeout(to);
          if (!r.ok) continue;
          const j = await r.json();
          if (j && Array.isArray(j.days) && j.days.length) {
            const days = {};
            j.days.forEach(d2 => { if (d2.date) days[d2.date] = { name: d2.name || '假日', off: !!d2.isOffDay }; });
            return { papers: j.papers || [], days };
          }
        } catch (e) { /* 换下一个源 */ }
      }
      return null;
    });
    return Promise.all(years.map(fetchYear)).then(got => {
      const out = { fetchedAt: Date.now(), years: (saved && saved.years) || {} };
      years.forEach((y, i) => { if (got[i]) out.years[y] = got[i]; });
      try { localStorage.setItem(key, JSON.stringify(out)); } catch (e) { /* 满 */ }
      ttHolidayYears = null;   // 下次读取时重新合并
      return years.some((y, i) => !!got[i]);
    }).finally(() => { ttHolidaySyncing = false; });
  }

  /* ---------- 日历层（休息日/上课日/学校通知）与本地调课：页内周视图与桌面小组件共用的纯函数层 ----------
   * 一天三个独立事实，不合并成一个枚举：休息不决定上课，上课不决定显示。 */
  /* 休息日解析（纯）：官方放假为底 + 用户休息覆盖在上；补班日不是休息日。
   * 返回 { name, source:'official'|'user' } 或 null */
  function ttRestOf(dateStr) {
    const u = ttCal().rest[dateStr];
    if (u) return { name: u.name || '假期', source: 'user' };
    const hol = ttHolidayInfo(dateStr);
    return hol && hol.off ? { name: hol.name, source: 'official' } : null;
  }
  /* 上课日解析（纯）：这一天的课按星期几的课表上，永远有值。
   * 学校通知 > 自然星期；官方补班不改值，只把来源标成 official-workday
   * （sheet 据此写明「国务院安排的补班日，默认按当天星期上课」） */
  function ttSchoolOf(dateStr) {
    const n = ttCal().notice[dateStr];
    if (n && n.asWeekday >= 1 && n.asWeekday <= 7) return { asWeekday: +n.asWeekday, source: 'school' };
    const hol = ttHolidayInfo(dateStr);
    if (hol && !hol.off) return { asWeekday: ttWeekday(dateStr), source: 'official-workday' };
    return { asWeekday: ttWeekday(dateStr), source: 'natural' };
  }
  /* 小组件日期行后缀（与页内同一份日视图，不另写文案）：
   * 学校通知 → 按周X；休息 → 名称；官方补班 → 补班；普通日 → null */
  function ttDayLabel(dv) {
    if (dv.notice) return '按' + WEEKDAY_CN[dv.school.asWeekday];
    if (dv.rest) return dv.rest.name;
    if (dv.school.source === 'official-workday') return '补班';
    return null;
  }
  /* 教学周号：距学期开学日的整周数 + 1（周一为周首；与桌面小组件同口径） */
  function ttWeekNo(semStartDate, dateStr) {
    const diff = Math.round((new Date(dateStr) - new Date(semStartDate)) / 86400000);
    return Math.floor(diff / 7) + 1;
  }
  /* 「本周」以当前日期本地推算为准，不依赖线上返回的 currentWeek——
   * 线上值只是拉取那一刻的快照，离线/挂机跨周后就过期了，不刷新就永远停在旧周。
   * 今天不在教学周范围内（开学前/结课后/假期）时才退回线上值，再退最后一周 */
  function ttNowWeek(table, sem) {
    const weeks = (table && table.weeks) || [];
    const calc = ttWeekNo(sem.startDate, fmtDate(new Date()));
    if (weeks.includes(calc)) return calc;
    const online = table && +table.currentWeek;
    if (online && weeks.includes(online)) return online;
    return weeks.length ? weeks[weeks.length - 1] : 1;
  }
  /* 调课条目与教务记录的"同一天同一门课"匹配：
   * 周课按 weekIndex+weekday；缺 weekIndex 的单次课按显式日期 */
  function ttSameDay(sc, e) {
    if (sc.semStart && e.semStart && sc.semStart!==e.semStart) return false;
    if (sc.weekIndex != null) return +sc.weekIndex === +e.weekIndex && +sc.weekday === +e.weekday;
    return e.weekIndex == null && sc.date === e.date;
  }
  // 旧版停课记录没有起始时间，继续按当天匹配。
  function ttCancelled(sc,c) {
    return c.lessonId===sc.lessonId && ttSameDay(sc,c) && (c.startTime==null || +c.startTime===+sc.startTime);
  }
  function ttSemesterAdjustments(start) {
    const {moves,cancels}=ttNotes().adjust;
    const inTerm=it=>!it.semStart || it.semStart===start;
    return {moves:moves.filter(inTerm),cancels:cancels.filter(inTerm)};
  }
  /* 挪课原记录是否已从教务消失（教务删课/改时段/正式调课）→ 该条调整失效待核对 */
  function ttMoveStale(list, m) {
    return !list.some(sc => sc.lessonId === m.lessonId
      && +sc.startTime === +m.startTime && ttSameDay(sc, m));
  }
  /* 教务是否已把该课正式排到挪入位置（与教务同步，本地条目可清理） */
  function ttMoveSynced(list, semStartDate, m) {
    const wk = ttWeekNo(semStartDate, m.newDate), wd = ttWeekday(m.newDate);
    if (m.roomOnly) return list.some(sc=>sc.lessonId===m.lessonId && ttSameDay(sc,m) &&
      +sc.startTime===+m.startTime && ttRoom(sc)===m.room);
    return list.some(sc => sc.lessonId === m.lessonId && +sc.startTime === +m.newStart
      && sc.weekIndex != null && +sc.weekIndex === wk && +sc.weekday === wd);
  }
  /* 某日最终视图（纯函数）：渲染只读它，不再自己拼条件。
   * rest:    休息卡 null | { name, source }
   * school:  上课卡 { asWeekday:1..7, source }（永远有值）
   * notice:  学校通知记录 null | { asWeekday, note, at }
   * courses/stops/movedIn 正常课/停课/挪入。课程永远收集照排（v2：假期不藏课），
   * 放不放假由列级标记表达，不用"格子里有没有课"表达；挪入不受放假影响。
   * 课程过滤沿用周号口径：weekIndex + 上课卡的 asWeekday；缺 weekIndex 的单次
   * 记录按显式日期 */
  function ttAdjust(table, semStartDate, dateStr) {
    const cal = ttCal();
    const rest = ttRestOf(dateStr);
    const notice = cal.notice[dateStr] || null;
    const school = ttSchoolOf(dateStr);
    const adj = ttSemesterAdjustments(semStartDate);
    const list = (table && table.scheduleList) || [];
    const week = ttWeekNo(semStartDate, dateStr);
    const courses = [], stops = [];
    list.forEach(sc => {
      if (sc.weekIndex != null) {
        if (+sc.weekIndex !== week || sc.weekday == null || +sc.weekday !== school.asWeekday) return;
      } else if (sc.date !== dateStr) return;
      if (adj.moves.some(m => m.lessonId === sc.lessonId && +m.startTime === +sc.startTime && ttSameDay(sc, m)
        && !(m.roomOnly && ttRoom(sc)===m.room)))
        return;   // 本地已挪走：原位不显示
      if (adj.cancels.some(c => ttCancelled(sc,c)))
        stops.push(sc);   // 停课一次：灰显保留位置
      else courses.push(sc);
    });
    const movedIn = adj.moves.filter(m => m.newDate === dateStr
      && !(m.keep !== true && ttMoveStale(list, m))    // 失效（未确认保留）不显示，待页内核对
      && !ttMoveSynced(list, semStartDate, m));        // 教务已同步不重复显示
    return { rest, school, notice, week, courses, stops, movedIn };
  }
  /* 教务刷新后的调整健康度：synced=教务已做同样调整（可清理）；
   * stale=原记录已消失（待用户核对，keep=true 后不再报） */
  function ttAdjustHealth(table, semStartDate) {
    const list = (table && table.scheduleList) || [];
    const adj = ttSemesterAdjustments(semStartDate);
    const synced = [], stale = [];
    adj.moves.forEach(m => {
      if (m.keep === true) return;
      if (ttMoveStale(list, m)) stale.push(Object.assign({ _k: 'move' }, m));
      else if (ttMoveSynced(list, semStartDate, m)) synced.push(Object.assign({ _k: 'move' }, m));
    });
    adj.cancels.forEach(c => {
      if (c.keep === true) return;
      if (!list.some(sc => ttCancelled(sc,c)))
        stale.push(Object.assign({ _k: 'cancel' }, c));
    });
    return { synced, stale };
  }

  /* 通用 iOS 滚轮（scroll-snap 多列）：与 timeWheel 同骨架，列内容任意。
   * cols = [{ vals: [...] }, ...]；onChange 收到各列下标；set() 平移定位 */
  function ttWheel(cols, onChange) {
    const ROW = 40;
    const root = document.createElement('div');
    root.className = 'tp-wheel';
    const wheels = cols.map(col => {
      const el = document.createElement('div');
      el.className = 'tp-col';
      el.innerHTML = '<div class="tp-pad"></div>'
        + col.vals.map(v => `<div class="tp-opt">${v}</div>`).join('')
        + '<div class="tp-pad"></div>';
      root.appendChild(el);
      return el;
    });
    if (cols.length === 2) root.insertAdjacentHTML('beforeend', '<div class="tp-band"></div>');
    const idx = cols.map(() => 0);
    const commit = () => {
      const next = wheels.map((el,i)=>Math.max(0,Math.min(cols[i].vals.length-1,Math.round(el.scrollTop/ROW))));
      if (next.every((v,i)=>v===idx[i])) return;
      next.forEach((v,i)=>idx[i]=v);
      onChange?.(next);
    };
    wheels.forEach((el,ci)=>{
      el.tabIndex=0;
      el.setAttribute('aria-label',cols[ci].label);
      el.addEventListener('scroll',commit,{passive:true});
      el.onclick = e=>{
        const opt = e.target.closest('.tp-opt');
        if (opt) { el.scrollTop=([...el.children].indexOf(opt)-1)*ROW; commit(); }
      };
      el.onkeydown = e=>{
        if (!['ArrowUp','ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        el.scrollTop+=e.key==='ArrowUp'?-ROW:ROW;
        commit();
      };
    });
    return {
      el:root,commit,
      set: vals => vals.forEach((v, ci) => {
        idx[ci] = v;
        wheels[ci].scrollTop = v*ROW;
      })
    };
  }

  /* 课程着色（区间语义）：每门课占一种颜色；只要两门课在同一学期内并存
   * （上课周区间重叠，无论星期/节次是否相邻）就绝不共用颜色；一门课的周区间
   * 结束后，它的颜色即可复用给后开的课。周区间取自 scheduleList 的 weekIndex
   * 最小/最大值；缺 weekIndex 的旧数据按整学期并存保守处理
   * （页内周视图与桌面小组件共用） */
  function ttAssignColors(table) {
    const span = {};
    (table.scheduleList || []).forEach(sc => {
      if (sc.weekIndex == null) return;
      const w = +sc.weekIndex;
      const sp = span[sc.lessonId] || (span[sc.lessonId] = [w, w]);
      if (w < sp[0]) sp[0] = w;
      if (w > sp[1]) sp[1] = w;
    });
    const ids = [...new Set((table.scheduleList || []).map(sc => sc.lessonId))];
    ids.forEach(id => { if (!span[id]) span[id] = [1, 999]; });
    /* 按开课周排序，逐课取「所有未结束课程都没用过」的最小色号 */
    ids.sort((a, b) => span[a][0] - span[b][0] || span[a][1] - span[b][1] || a - b);
    const color = {};
    const actives = [];   // [结束周, 色号]：已着色且可能仍存活的课程
    ids.forEach(id => {
      const [s, e] = span[id];
      const used = new Set();
      actives.forEach(([e2, c2]) => { if (e2 >= s) used.add(c2); });   // 仍存活的占色
      let pick = 0;
      while (pick < TT_COLORS.length && used.has(pick)) pick++;
      if (pick >= TT_COLORS.length) {
        /* 并行课程数超出色板（极少见）：退到占用最少的颜色 */
        const counts = new Array(TT_COLORS.length).fill(0);
        actives.forEach(([, c2]) => { if (c2 < TT_COLORS.length) counts[c2]++; });
        pick = counts.indexOf(Math.min(...counts));
      }
      color[id] = pick;
      actives.push([e, pick]);
    });
    return color;
  }

  const ttMinutes = t => Math.floor(t/100)*60 + t%100;
  const ttShortDate = date => `${+date.slice(5,7)}/${+date.slice(8)}`;
  const ttDuration = minutes => minutes<60 ? `${minutes} 分钟` :
    `${Math.floor(minutes/60)} 小时${minutes%60?' '+minutes%60+' 分':''}`;
  const ttRoom = sc => sc.customPlace || sc.room?.nameZh || sc.roomName || '';
  const ttTeachers = (sc,lesson) => [...new Set([sc.personName,...(lesson?.teacherAssignmentList || []).map(t=>t?.name)].filter(Boolean))].join('、');

  // 教务节次是时间轴的锚点。仅在早晚或课间确实有安排时才加入对应的时段。
  function ttTimeAxis(units, entries, rowHeight) {
    const rows = [];
    function gap(startTime,endTime) {
      if (startTime >= endTime) return;
      const used = entries.filter(e=>e.start<endTime && e.end>startTime &&
        (e.start>=startTime || e.end<=endTime));
      if (!used.length) return;
      rows.push({
        startTime: Math.max(startTime,Math.min(...used.map(e=>e.start))),
        endTime: Math.min(endTime,Math.max(...used.map(e=>e.end))),
        extra:true
      });
    }
    let prev = 0;
    units.forEach((u,i)=>{
      gap(prev,u.startTime);
      rows.push({...u,number:i+1});
      prev = u.endTime;
    });
    if (units.length) gap(prev,2359);
    else {
      // 无学校节次的空课表使用真实起止时间，不虚构节次或把全天压成一行。
      const starts = [...new Set(entries.map(e=>e.start))].sort((a,b)=>a-b);
      const last = Math.max(...entries.map(e=>e.end));
      starts.forEach((s,i)=>gap(s,starts[i+1] ?? last));
    }
    let top = 0;
    rows.forEach(row=>{
      row.top=top;
      row.height=row.extra && ttMinutes(row.endTime)-ttMinutes(row.startTime)<45 ? Math.min(54,rowHeight) : rowHeight;
      top+=row.height;
    });
    return rows;
  }

  function ttY(rows,time) {
    for (const row of rows) {
      if (time<=row.startTime) return row.top;
      if (time<row.endTime) return row.top+row.height*(ttMinutes(time)-ttMinutes(row.startTime))/
        (ttMinutes(row.endTime)-ttMinutes(row.startTime));
    }
    const last=rows.at(-1);
    return last ? last.top+last.height : 0;
  }

  // 分开处理真实冲突与短日程最小点击高度造成的视觉重叠。
  function ttPlaceDay(items,rows) {
    const groups = [];
    const maxTop = Math.max(0,ttY(rows,2400)-30);
    for (const item of items) {
      item.conflict = !item.stopped && items.some(o=>o!==item && !o.stopped && o.start<item.end && item.start<o.end);
      const top = Math.min(ttY(rows,item.start),maxTop);
      const bottom = Math.max(ttY(rows,item.end),top+30);
      const last = groups.at(-1);
      if (last && top<last.bottom) {
        last.bottom = Math.max(bottom,last.bottom);
        last.items.push(item);
      } else groups.push({top,bottom,items:[item]});
    }
    return groups;
  }

  // 合并占用区间，避免连堂、嵌套冲突和已经停掉的课产生虚假空档。
  function ttFreeTimes(items,start,end) {
    const result = [];
    const add = until => {
      const minutes = ttMinutes(until)-ttMinutes(start);
      if (minutes>=30) result.push({start,end:until,minutes});
    };
    for (const item of items) {
      if (item.stopped || item.end<=start || item.start>=end) continue;
      add(item.start);
      start = Math.max(start,item.end);
    }
    add(end);
    return result;
  }

  /* ---------- 桌面小组件（APK）：推送今日起 21 天课表 ----------
   * 纯离线计算：只读 localStorage 缓存（学期元信息 / 课表 / 考试 / 自定义日程），
   * 不发任何网络请求；原生侧按当天日期现取现渲染，跨天翻转不依赖应用存活。
   * 条目结构与页内周视图同源：TT_COLORS 配色 + ttAssignColors + 考试/日程叠加。 */
  let ttWidgetTimer = null;
  // 课表、首页和小组件共用相同的课程、考试与本地日程。
  let agendaDate = fmtDate(new Date()), agendaTarget = '', monthView = false;
  function openAgenda(date) {
    agendaTarget = date;
    switchTab('agenda');
  }
  const DAY_MS = 86400000;
  // 记录失败对应的缓存版本。失败后即使重启，也不能将旧的空课表当成实时结果。
  const failureKey = id => 'portal.e5.failed.'+id;
  function lastSyncFailed(id,updated) {
    try { return localStorage.getItem(failureKey(id))===String(updated); }
    catch { return false; }
  }
  function examPlace(ex) {
    const parts = [...new Set([ex.campus,ex.building,ex.room].map(v=>String(v||'').trim()).filter(Boolean))];
    return parts.filter(x=>!parts.some(y=>x!==y && y.includes(x))).join(' · ');
  }
  function timetableError(e) {
    const message = e?.message || '';
    return !message || /failed to fetch|network|timeout|load failed|无法连接|连接失败/i.test(message)
      ? '暂时连不上教务系统，请检查网络后重试' : message;
  }
  function scheduleStatus(day) {
    if (day.status==='outside') return '当前日期不在已同步学期内';
    if (day.status==='missing') return st().settings.webvpnUser ? '课表尚未同步' : '登录信息门户查课表';
    if (day.status==='stale') return '本地课表' + (day.updated ? ' · '+fmtTs(day.updated)+' 更新' : '');
    return '';
  }
  function syncLink(day) {
    const status = scheduleStatus(day);
    return status ? `<button class="schedule-sync" data-sync-table="${day.status}">${I.calendar}<span>${escHtml(status)}</span>${TT_CHEV_R}</button>` : '';
  }
  async function prefetchSchedule() {
    const today = fmtDate(new Date());
    let synced = false;
    try {
      const meta = await WebVpn.E5.meta(true,true);
      const sem = meta.semesters.find(x=>x.startDate<=today && x.endDate>=today);
      if (sem) {
        await fetchTable(sem.id,true);
        synced = true;
      }
    } catch { /* 登录独立于教务服务，缓存状态由首页显示 */ }
    try { await WebVpn.E5.exams({quiet:true}); } catch {}
    ttWidgetPush();
    if (currentTab==='home') renderHome($('#page-home'),{auto:false});
    if (currentTab==='agenda') renderAgenda($('#page-agenda'));
    if (synced && currentTab==='timetable' && !$('#sheetRoot .sheet:not([inert])')
        && (!$('#page-timetable .tt-grid') || $('#page-timetable #ttRetry'))) renderTimetable($('#page-timetable'));
  }
  async function fetchTable(semId,quiet) {
    try {
      const table = await WebVpn.E5.courseTable(semId,{fresh:true,quiet});
      try { localStorage.removeItem(failureKey(semId)); } catch {}
      return table;
    } catch (e) {
      const updated = WebVpn.E5.cachedTable(semId)?._ts;
      if (updated) try { localStorage.setItem(failureKey(semId),String(updated)); } catch {}
      throw e;
    } finally { ttWidgetPush(); }
  }
  let timetableTarget = null;
  function nextClassTime({lessonId,date,end}) {
    let meta;
    try { meta=JSON.parse(localStorage.getItem('portal.e5.meta')); } catch { return; }
    const sem=meta?.semesters?.find(s=>s.startDate<=date && s.endDate>=date);
    if (!sem) return;
    const now=new Date(), today=fmtDate(now);
    const from=date>today ? date : today;
    if (from>sem.endDate) return;
    const count=1+Math.round((Date.parse(sem.endDate)-Date.parse(from))/DAY_MS);
    for (let i=0;i<count;i+=14) {
      for (const day of scheduleDays(addDays(from,i),Math.min(14,count-i))) {
        const match=day.courses.find(c=>c.lessonId===lessonId && ['course','move'].includes(c.t) &&
          (day.date!==date || c.s>=end) && (day.date!==today || c.s>now.getHours()*100+now.getMinutes()));
        if (match) return day.date+'T'+hhmm(match.s);
      }
    }
  }
  function scheduleDays(start, count) {
    let meta;
    try { meta = JSON.parse(localStorage.getItem('portal.e5.meta')); } catch {}
    const semesters = Array.isArray(meta?.semesters) ? meta.semesters : [];
    const exams = WebVpn.E5.cachedExams() || [];
    const events = ttNotes().events;
    const cache = new Map();
    return Array.from({length:count}, (_,i) => {
      const date = addDays(start,i), wk = WEEKDAY_CN[ttWeekday(date)];
      const sem = semesters.find(s => s.startDate <= date && s.endDate >= date);
      const courses = [];
      let week = '', label = '';
      if (sem && !cache.has(sem.id)) {
        const table = WebVpn.E5.cachedTable(sem.id);
        cache.set(sem.id,table?.scheduleList ? {table,colors:ttAssignColors(table)} : null);
      }
      const cached = sem && cache.get(sem.id);
      const updated = Number(cached?.table._ts) || 0;
      const status = !sem && semesters.length ? 'outside' : !cached ? 'missing' :
        !updated || lastSyncFailed(sem.id,updated) || Date.now()-updated >= DAY_MS ? 'stale' : 'ready';
      if (cached) {
        const {table,colors} = cache.get(sem.id);
        const dv = ttAdjust(table,sem.startDate,date);
        label = ttDayLabel(dv);
        week = dv.week >= 1 ? '第' + dv.week + '周' : '';
        function add(sc,t) {
          const moved = t === 'move', stop = t === 'stop';
          const lesson = table.lessonMap?.[sc.lessonId];
          courses.push({
            lessonId:sc.lessonId, n:(lesson?.courseName || '课程') + (moved ? (sc.roomOnly?'（换教室）':'（调入）') : stop ? '（停课）' : ''),
            s:+(moved ? sc.newStart : sc.startTime), e:+(moved ? sc.newEnd : sc.endTime) || ttAddMin(+sc.startTime,45),
            r:stop ? '' : moved ? sc.room || '' : ttRoom(sc),
            c:stop ? '#8E8E93' : TT_COLORS[(colors[sc.lessonId] || 0) % TT_COLORS.length], t
          });
        }
        if (!dv.rest || dv.notice) dv.courses.forEach(sc => add(sc,'course'));
        dv.stops.forEach(sc => add(sc,'stop'));
        dv.movedIn.forEach(sc => add(sc,'move'));
      }
      for (const ex of exams) {
        const tm = ttParseExamTime(ex.time);
        if (tm?.date === date) courses.push({n:ex.name + '（考试）',s:tm.start,e:tm.end,r:examPlace(ex),c:'#ef8652',t:'exam'});
      }
      for (const ev of events) if (ev.date === date)
        courses.push({id:ev.id,n:ev.title,s:+ev.start,e:+ev.end,r:ev.note || '',c:'#36a69e',t:'event'});
      courses.sort((a,b) => a.s - b.s);
      for (const c of courses)
        c.conflict = c.t!=='stop' && courses.some(o=>o!==c && o.t!=='stop' && c.s<o.e && c.e>o.s);
      return {date,wk,week,status,updated,holiday:label ? {label} : null,courses};
    });
  }
  function ttWidgetPush() {
    if (!window.HXNative || !HXNative.pushTimetable || ttWidgetTimer) return;
    ttWidgetTimer = setTimeout(() => {
      ttWidgetTimer = null;
      try {
        const days = scheduleDays(fmtDate(new Date()),21);
        HXNative.pushTimetable(JSON.stringify({v:2,updated:days[0].updated,days}));
      } catch {}
    },400);
  }
  function renderAgenda(p, dir = 0) {
    const now = new Date(), today = fmtDate(now), time = now.getHours()*100+now.getMinutes();
    const month = agendaDate.slice(0,7), first = month+'-01';
    const anchor = monthView ? first : agendaDate;
    const start = addDays(anchor,1-ttWeekday(anchor));
    const monthEnd = new Date(+first.slice(0,4),+first.slice(5,7),0).getDate();
    const days = scheduleDays(start,monthView ? 7*Math.ceil((ttWeekday(first)-1+monthEnd)/7) : 7);
    const day = days.find(d => d.date === agendaDate) || days[0];
    const go = (date,slide = 0) => {
      if (date < '1900-01-01' || date > '2100-12-31') return;
      const focused = document.activeElement.id;
      agendaDate = date;
      renderAgenda(p,slide);
      if (document.documentElement.classList.contains('keyboard'))
        (document.getElementById(focused) || p.querySelector('[aria-pressed=true]'))?.focus({preventScroll:true});
    };
    function step(dir) {
      if (!monthView) return go(addDays(agendaDate,dir*7),dir);
      const target = new Date(+first.slice(0,4),+first.slice(5,7)-1+dir,1);
      const end = new Date(target.getFullYear(),target.getMonth()+1,0).getDate();
      target.setDate(Math.min(+agendaDate.slice(-2),end));
      go(fmtDate(target),dir);
    }
    const period = monthView ? '月' : '周';
    const lines = day.courses.map((c,i) => {
      const live = c.t !== 'stop' && today===day.date && c.s<=time && time<c.e;
      const conflict = c.conflict;
      return `<button class="agenda-line${live?' live':''}" data-entry="${i}" style="--stripe:${c.c}">
        <span>${hhmm(c.s)}<small>${hhmm(c.e)}</small></span>
        <span>${escHtml(c.n)}${c.r ? `<small>${escHtml(c.r)}</small>` : ''}
        ${live || conflict ? `<span class="event-flags">${live ? '<em>进行中</em>' : ''}${conflict?'<em class="conflict">时间重叠</em>':''}</span>` : ''}</span>
        <i class="chev"></i></button>`;
    }).join('');
    p.innerHTML = `<div class="agenda-layout"><section class="week-strip">
      <div class="week-heading">
        <button id="agPrev" aria-label="上一${period}">${TT_CHEV_L}</button>
        <button id="agExpand" aria-expanded="${monthView}" aria-label="${monthView?'收起月历':'展开月历'}">
          ${+agendaDate.slice(0,4)} 年 ${+agendaDate.slice(5,7)} 月 ${I.down}</button>
        <button id="agNext" aria-label="下一${period}">${TT_CHEV_R}</button>
        <button id="agTasks" class="text-link">待办</button><button id="agToday" class="text-link">今天</button>
      </div>
      <div class="day-list${monthView?' month':''}">
        ${days.slice(0,7).map(d=>`<span>${d.wk.slice(1)}</span>`).join('')}
        ${days.map(d => `<button data-date="${d.date}" aria-label="${d.date} ${d.wk} ${d.courses.length}项"
          class="${d.date===today?'today':''} ${monthView && !d.date.startsWith(month)?'other':''}" aria-pressed="${d.date === agendaDate}">
          <strong>${+d.date.slice(-2)}</strong>${d.courses.length ? '<i></i>' : ''}</button>`).join('')}
      </div>
    </section>
    <section class="day-detail">
      <div class="section-head">
        <h2><label class="date-jump">${+day.date.slice(5,7)} 月 ${+day.date.slice(-2)} 日 ${I.calendar}
          <input type="date" aria-label="选择日期" id="agDate" value="${day.date}" min="1900-01-01" max="2100-12-31"></label>　${day.wk}${day.week ? ' · ' + day.week : ''}</h2>
        <small>${escHtml(day.holiday?.label || '')}</small>
      </div>
      ${syncLink(day)}
      ${lines ? `<div class="group">${lines}</div>` : day.status!=='ready' ? '' : `<div class="empty-hint">${I.calendar}<br>暂无安排</div>`}
    </section></div>`;
    p.querySelector('[data-sync-table]')?.addEventListener('click',()=>switchTab('timetable'));
    p.querySelector('#agPrev').onclick = () => step(-1);
    p.querySelector('#agNext').onclick = () => step(1);
    p.querySelector('#agDate').onchange = e=>{ if (e.target.value && e.target.validity.valid) go(e.target.value); };
    p.querySelector('#agExpand').onclick = () => { monthView = !monthView; go(agendaDate); };
    p.querySelector('#agTasks').onclick = () => switchTab('tasks');
    p.querySelector('#agToday').onclick = () => go(today,Math.sign(today.localeCompare(agendaDate)));
    p.querySelectorAll('[data-date]').forEach(el => el.onclick = () => go(el.dataset.date));
    const strip = p.querySelector('.day-list');
    let origin;
    strip.onpointerdown = e => { if (e.isPrimary) origin = [e.clientX,e.clientY]; };
    strip.onpointercancel = () => { origin = null; };
    strip.onpointerup = e => {
      if (!origin || !e.isPrimary) return;
      const dx = e.clientX-origin[0], dy = e.clientY-origin[1];
      origin = null;
      if (Math.abs(dx)>Math.max(42,Math.abs(dy)*1.5)) step(dx<0?1:-1);
    };
    if (dir && !reducedMotion.matches && strip.animate) strip.animate(
      [{transform:`translateX(${dir*34}px)`,opacity:.5},{transform:'none',opacity:1}],
      {duration:190,easing:'cubic-bezier(.22,1,.36,1)'});
    p.querySelectorAll('[data-entry]').forEach(el => el.onclick = () => {
      const c = day.courses[+el.dataset.entry];
      if (c.t === 'event') return editEvent({},ttNotes().events.find(e => e.id === c.id));
      const sheet = openSheet(`<div class="sheet-title">${escHtml(c.n)}</div>
        <div class="sheet-sub">${day.date} · ${hhmm(c.s)} – ${hhmm(c.e)}</div>
        ${c.r ? `<button class="copy-place" id="copyRoom">${I.pin} ${escHtml(c.r)} ${I.copy}</button>` : ''}
        <div class="event-actions" style="margin-bottom:10px">
          <button id="agFocus">${I.focus} 专注</button>
          <button id="agToTask">${I.tick} 加为待办</button>
        </div>
        <button class="btn ghost" id="agClose">关闭</button>`);
      sheet.querySelector('#agClose').onclick = closeSheet;
      const copy = sheet.querySelector('#copyRoom');
      if (copy) copy.onclick = () => copyText(c.r);
      sheet.querySelector('#agFocus').onclick = () => {
        CampusTools.focus.setTag(c.n.replace(/（.*）$/, ''));
        closeSheet();
        switchTab('focus');
      };
      sheet.querySelector('#agToTask').onclick = () => editTask(readTasks(),-1,{course:c.n,lessonId:c.lessonId,date:day.date,end:c.e});
    });
  }
  function editEvent(preset, existing) {
    const now = new Date();
    const start = preset.date === fmtDate(now) && now.getHours()>=9 ?
      Math.min(2300,ttAddMin(now.getHours()*100,Math.ceil((now.getMinutes()+1)/15)*15)) : 900;
    openEventEditor({start,end:Math.min(2359,ttAddMin(start,60)),...preset},existing,() => {
      if (currentTab === 'home') renderHome($('#page-home'),{auto:false});
      else if (currentTab === 'agenda') render('agenda');
      ttWidgetPush();
    });
  }


  /* 跨天自动跟随（页内「今天/本周」随日期翻转，不依赖网络刷新）：全局一份 */
  let ttRolloverTimer = null, ttResize = null, toggleWeekFit = null;
  function ttRolloverStop() {
    ttResize?.disconnect();
    ttResize = toggleWeekFit = null;
    clearInterval(ttRolloverTimer); ttRolloverTimer = null;
    if (window.__ttMouseUp) {
      window.removeEventListener('mouseup',window.__ttMouseUp);
      window.__ttMouseUp = null;
    }
    if (window.__ttDayVis) {
      document.removeEventListener('visibilitychange', window.__ttDayVis);
      window.__ttDayVis = null;
    }
  }

  async function renderTimetable(p) {
    ttRolloverStop();   // 重新进入先停掉上一份监听，避免旧闭包盖掉新界面
    const normalHeight = st().settings.density==='compact' ? 70 : 84;
    const generation = p.generation = (p.generation || 0) + 1;
    const active = () => currentTab === 'timetable' && p.generation === generation;
    $('#navFit').hidden=true;
    const target = timetableTarget;
    timetableTarget = null;
    const state = { semId: null, week: null, weekPinned: false, semPinned: false, followToday:true, single:!!st().settings.singleDay,
                    table: null, meta: null, refreshing: false, refreshFailed: false,
                    exams: WebVpn.E5.cachedExams(), examsLoading: false, weekExamCount: 0 };

    p.innerHTML = `<div class="empty-hint" style="padding:30px 0 10px">正在获取课表…</div>`;
    try {
      state.meta = await WebVpn.E5.meta();
      if (!state.meta?.semesters?.length) throw new Error('暂无学期数据');
    } catch (e) {
      if (!active()) return;
      p.innerHTML = `<div class="empty-hint">${I.warn}<br>${escHtml(timetableError(e))}</div>
        <div class="event-actions"><button id="ttRetryTop">${I.refresh}重试</button>
          <button id="ttLocal">${I.calendar}日程</button></div>`;
      p.querySelector('#ttRetryTop').onclick = () => renderTimetable(p);
      p.querySelector('#ttLocal').onclick = () => openAgenda(fmtDate(new Date()));
      return;
    }

    if (!active()) return;
    /* 默认学期 = 今天所在的学期，否则最后一个 */
    const today = fmtDate(new Date());
    const hit = state.meta.semesters.find(s => s.startDate <= today && s.endDate >= today);
    const selected = target && state.meta.semesters.find(s=>s.startDate<=target.date && s.endDate>=target.date);
    state.semId = (selected || hit || state.meta.semesters[0]).id;
    if (selected) {
      state.week = ttWeekNo(selected.startDate,target.date);
      state.day = ttWeekday(target.date)-1;
      state.weekPinned = state.semPinned = true;
      state.followToday = false;
    }
    loadExams();
    await loadAndDraw();
    if (!active()) return;
    if (selected && state.table) {
      const item = state.perDay[state.day]?.find(it=>it.sc?.lessonId===target.lessonId && it.start===target.s);
      if (item) showBlockSheet(item);
    }

    /* 跨天自动跟随：日期一变就重算「今天/本周」并重绘，全程本地计算——
     * 挂机跨周、Android 后台切回（visibilitychange 补上被节流的定时器）都自动
     * 翻到新一周，不再需要手动刷新课表；手动翻过周（weekPinned）不打扰 */
    let lastDay = fmtDate(new Date());
    const dayTick = () => {
      const d = fmtDate(new Date());
      if (d === lastDay) return clockLine();
      lastDay = d;
      if (currentTab !== 'timetable' || !state.table) return;
      const sem = state.meta.semesters.find(s => s.id === state.semId);
      if (!sem) return;
      const w = ttNowWeek(state.table, sem);
      if (!state.weekPinned && state.table.weeks.includes(w)) {
        state.week = w;
        state.followToday = true;
      }
      draw();
    };
    ttRolloverTimer = setInterval(dayTick, 30000);
    window.__ttDayVis = () => { if (!document.hidden) dayTick(); };
    document.addEventListener('visibilitychange', window.__ttDayVis);

    /* 考试安排后台拉取（quiet：会话失效不弹窗，叠加层静默缺省）；
     * 有缓存时也照样刷新一次，与课表"每次进入都校准"保持一致 */
    function loadExams() {
      if (state.examsLoading) return;
      state.examsLoading = true;
      WebVpn.E5.exams({ quiet: true })
        .then(list => { state.exams = list; if (active() && state.table) draw(); })
        .catch(() => { /* 考试叠加层缺省即可 */ })
        .finally(() => { state.examsLoading = false; });
    }

    function pickSemester() {
      portalPicker('选择学期',state.meta.semesters.map(s=>({name:s.nameZh || s.nameEn,id:s.id})),it=>{
        if (it.id===state.semId) return;
        state.semPinned=true;
        state.weekPinned=false;
        changeSemester(it.id);
      });
    }

    function changeSemester(id) {
      $('#navFit').hidden=true;
      state.semId=id;
      state.table=state.rows=state.day=null;
      state.followToday=true;
      p.innerHTML='<div class="tt-empty">正在获取课表…</div>';
      loadAndDraw();
    }

    function setTable(table) {
      // 教务可能只下发有课的周，考试周和自建日程仍要可以到达。
      const sem = state.meta.semesters.find(s=>s.id===state.semId);
      const total = ttWeekNo(sem.startDate,sem.endDate);
      const range = new Set((table.weeks || []).map(Number).filter(Number.isInteger));
      for (let i=1;i<=Math.min(total,54);i++) range.add(i);
      if (!range.size) range.add(1);
      const weeks = [...range].sort((a,b)=>a-b);
      state.table = {...table,weeks,currentWeek:+table.currentWeek};
      if (!state.weekPinned || !weeks.includes(state.week)) pickDefaultWeek();
    }

    function pickDefaultWeek() {
      const t = state.table;
      const sem = state.meta.semesters.find(s => s.id === state.semId);
      state.week = sem ? ttNowWeek(t, sem)
        : (t.weeks.length ? t.weeks[t.weeks.length - 1] : 1);
    }

    /* 缓存优先：本地有则秒出，网络只在后台刷新；无缓存则等一次在线拉取 */
    async function loadAndDraw() {
      /* 节假日在线校准（TTL 7 天，静默失败）：拿到新数据后重绘并复查调休提醒 */
      const sem0 = state.meta.semesters.find(s => s.id === state.semId);
      if (sem0) {
        const yrs = [...new Set([sem0.startDate.slice(0, 4), sem0.endDate.slice(0, 4),
          String(new Date().getFullYear())])];
        ttHolidaySync(yrs).then(got => {
          if (got && active() && state.table) draw();
        });
      }
      const semId = state.semId;
      state.refreshing = false;
      const cached = WebVpn.E5.cachedTable(semId);
      if (cached) {
        setTable(cached);
        state.refreshFailed = false;
        draw();
        refresh(true);
        return;
      }
      try {
        const loaded = await fetchTable(semId,false);
        if (!active() || state.semId !== semId) return;
        setTable(loaded);
        state.refreshFailed = false;
        draw();
        refreshMetaQuietly();
      } catch (e) {
        if (!active() || state.semId !== semId) return;
        const el = p;
        el.innerHTML = `<div class="empty-hint">${I.warn}<br>${escHtml(timetableError(e))}</div>
          <button class="btn ghost" style="margin-top:10px" id="ttRetry0">重试</button>
          <button class="btn ghost" id="ttOtherSem">选择学期</button>`;
        el.querySelector('#ttOtherSem').onclick = pickSemester;
        const local = document.createElement('button');
        local.className = 'btn ghost';
        local.textContent = '查看本地日程';
        local.onclick = () => openAgenda(fmtDate(new Date()));
        el.append(local);
        const rb = p.querySelector('#ttRetry0');
        if (rb) rb.onclick = () => loadAndDraw();
      }
    }

    /* 每次进入页面都后台刷新（quiet：会话失效不弹登录窗，页内提示即可）；
     * 失败且有缓存时给出可重试提示条，点重试才走交互式登录 */
    async function refresh(quiet) {
      if (state.refreshing) return;
      const semId = state.semId;
      state.refreshing = true; state.refreshFailed = false;
      drawFooter();
      try {
        const t = await fetchTable(semId,!!quiet);
        if (!active() || state.semId !== semId) return;
        state.refreshing = false;
        if (currentTab !== 'timetable') return;
        setTable(t);
        draw();
        refreshMetaQuietly();
      } catch (e) {
        if (!active() || state.semId !== semId) return;
        state.refreshing = false; state.refreshFailed = true;
        if (currentTab === 'timetable') {
          drawFooter();
          if (!quiet) toast(timetableError(e),false);
        }
      }
    }

    /* 学期表后台校准：学校开出新学期时自动切换（用户手动选过学期则不动） */
    function refreshMetaQuietly() {
      WebVpn.E5.meta(true, true).then(m => {
        if (!active() || state.semPinned || !m || !Array.isArray(m.semesters) || !m.semesters.length) return;
        state.meta = m;
        const t2 = fmtDate(new Date());
        const hit2 = m.semesters.find(s => s.startDate <= t2 && s.endDate >= t2) || m.semesters[0];
        if (hit2 && hit2.id !== state.semId) { changeSemester(hit2.id); return; }
        if (currentTab === 'timetable') draw();
      }).catch(() => { /* 元信息刷新失败不影响课表展示 */ });
    }

    function lessonName(lid) {
      const l = (state.table.lessonMap || {})[lid];
      return l ? (l.courseName || l.nameZh || l.name || ('课程' + lid)) : ('课程' + lid);
    }

    function fitHeight(count) {
      if (!st().settings.weekFit || !count) return normalHeight;
      const tabbar=$('#tabbar').getBoundingClientRect(), pages=pagesEl.getBoundingClientRect();
      const bottom=tabbar.top>pages.top ? Math.min(pages.bottom,tabbar.top) : pages.bottom;
      const sideRail=tabbar.top<=pages.top;
      // 学期栏会随字号换行，整周总览按实际控件高度分配每节课的空间。
      const toolbar=p.querySelector('.tt-toolbar'), header=p.querySelector('.tt-head');
      const controls=toolbar?.offsetHeight && header?.offsetHeight
        ? toolbar.offsetHeight+header.offsetHeight+12
        : sideRail && pages.width>=540 ? 118 : 148;
      return Math.max(30,Math.min(normalHeight,Math.floor((bottom-pages.top-controls)/count)));
    }

    function weekItems(t,dates,views) {
      const nd = ttNotes(), colors = ttAssignColors(t);
      const perDay = views.map((dv,i)=>{
        const date = dates[i], items = [];
        function course(sc,stopped=false) {
          const id = sc.lessonId, start = +sc.startTime, end = +sc.endTime || ttAddMin(start,45);
          const key = sc.__move?.date || sc.date || date;
          items.push({sc,stopped,date,start,end,name:lessonName(id),room:ttRoom(sc),
            teacher:ttTeachers(sc,t.lessonMap?.[id]), note:nd.once[`${key}|${id}`] || nd.lesson[id] || '',
            color:stopped ? '#8E8E93' : TT_COLORS[colors[id] ?? 0],
            type:stopped ? '停课' : sc.__move?.roomOnly ? '换教室' : sc.__move ? '调入' : ''});
        }
        dv.courses.forEach(sc=>course(sc));
        dv.stops.forEach(sc=>course(sc,true));
        dv.movedIn.forEach(m=>course({lessonId:m.lessonId,weekday:i+1,startTime:m.newStart,endTime:m.newEnd,
          date:m.date,weekIndex:m.weekIndex,roomName:m.room || '',__move:m}));
        for (const ev of nd.events) if (ev.date===date)
          items.push({ev,date,start:+ev.start,end:+ev.end,name:ev.title,room:ev.note || '',color:'#00b5aa',type:'日程'});
        return items;
      });
      for (const ex of state.exams || []) {
        const tm = ttParseExamTime(ex.time);
        const day = tm && perDay[dates.indexOf(tm.date)];
        if (day) day.push({ex,tm,date:tm.date,start:tm.start,end:tm.end,name:ex.name,room:examPlace(ex),
          note:nd.exam[`${tm.date}|${tm.start}-${tm.end}`] || '',color:'#ff9f0a',type:'考试'});
      }
      return perDay.map(items=>items.sort((a,b)=>a.start-b.start || b.end-a.end));
    }

    function openItem(item) {
      if (item.ev) return openEventEditor(null,item.ev,afterEvent);
      if (item.ex) return showExamSheet(item);
      showBlockSheet(item);
    }

    function afterEvent(date) {
      if (date) {
        const sem=state.meta.semesters.find(s=>s.id===state.semId);
        const w=ttWeekNo(sem.startDate,date);
        if (state.table.weeks.includes(w)) {
          state.week=w;
          state.day=ttWeekDates(sem.startDate,w).indexOf(date);
          state.followToday=false;
          state.weekPinned=!state.dates.includes(date) || state.weekPinned;
        } else {
          toast('日程已保存',true,{label:'查看',fn:()=>openAgenda(date)});
        }
      }
      draw();
    }

    function entryLine(item,time,lead=false) {
      const {start,end,name,room,note,teacher,type,color,conflict} = item;
      const live = !item.stopped && start<=time && time<end;
      const progress = live ? 100*(ttMinutes(time)-ttMinutes(start))/(ttMinutes(end)-ttMinutes(start)) : 0;
      const left = ttMinutes(live ? end : start)-ttMinutes(time);
      const when = live ? `剩 ${ttDuration(left)}` : lead ? (left<=60 ? `${left} 分钟后` : '下一项') : '';
      const detail = [room,teacher].filter(Boolean).map(v=>`<span>${escHtml(v)}</span>`).join(' ');
      return `<button class="campus-event tt-entry${lead?' leading':''}" data-item="${item.index}"
        style="--dot:${color};--elapsed:${progress}%">
        <span class="event-time">${hhmm(start)}<small>${hhmm(end)}</small></span><i></i>
        <span class="event-detail"><b>${type ? `<em>${type}</em> `:''}${escHtml(name)}</b>
          <small>${conflict?'<strong>时间重叠</strong> ':''}${detail}${when ? ` <em>${when}</em>`:''}</small>
          ${note ? `<small>${escHtml(note)}</small>` : ''}</span>${TT_CHEV_R}</button>`;
    }

    function dayStatus(day) {
      const {rest,notice,school} = state.views[day];
      if (notice) return `按${WEEKDAY_CN[school.asWeekday]}`;
      if (rest) return rest.name;
      return school.source==='official-workday' ? '补班' : '';
    }

    function dayPanel(time) {
      const {day,dates,perDay,units,views} = state;
      const date = dates[day], items = perDay[day], status = dayStatus(day);
      const isToday = date===fmtDate(new Date());
      const now = isToday ? time : -1;
      const first = units[0]?.startTime || 800, last = units.at(-1)?.endTime || 2200;
      const isRest = views[day].rest && !views[day].notice;
      const busy = isRest ? items.filter(item=>!item.sc || item.sc.__move) : items;
      const next = isToday && busy.find(item=>!item.stopped && item.end>now);
      const gaps = ttFreeTimes(busy,Math.max(first,now),last);
      const selected = p.querySelector('.tt-panel');
      const active = selected.querySelector(':focus');
      const focusKey = active && (active.id ? '#'+active.id : active.matches('summary,[data-from]') ?
        'summary' : `[data-item="${active.dataset.item}"]`);
      selected.innerHTML = `<div class="tt-panel-head">
        <h2>${+date.slice(5,7)}月${+date.slice(8)}日 <small>${WEEKDAY_CN[day+1]}</small></h2>
        <button id="ttAdjust" aria-label="假期与调休">${escHtml(status || '调休')}${I.down}</button>
        <button id="ttAdd" aria-label="新建日程">${I.plus}</button>
      </div>
      ${items.length ? `<div class="tt-lines">${items.map(item=>entryLine(item,busy.includes(item)?now:-1,item===next)).join('')}</div>` :
        `<div class="tt-empty">${I.calendar}当天暂无安排</div>`}
      ${gaps.length && date>=fmtDate(new Date()) ? `<details class="tt-free"${state.free?' open':''}>
        <summary>空闲时段 <small>${gaps.length}</small>${I.down}</summary>
        ${gaps.map(g=>`<button data-from="${g.start}" data-until="${g.end}">
          ${hhmm(g.start)} – ${hhmm(g.end)}<small>${ttDuration(g.minutes)}</small>${I.plus}</button>`).join('')}
      </details>`:''}`;
      if (focusKey) selected.querySelector(focusKey)?.focus({preventScroll:true});
      const add = (start,end)=>openEventEditor({date,start,end},null,afterEvent);
      selected.querySelector('#ttAdjust').onclick = ()=>showDaySheet(date);
      selected.querySelector('#ttAdd').onclick = ()=>{
        const next = ttAddMin(time,15-(time%100)%15);
        const s = isToday ? Math.min(2300,Math.max(first,next)) : first;
        add(s, Math.min(2359,ttAddMin(s,60)));
      };
      selected.querySelectorAll('[data-from]').forEach(b=>b.onclick=()=>add(+b.dataset.from,+b.dataset.until));
      const free = selected.querySelector('.tt-free');
      if (free) free.ontoggle = ()=>{ if (free.isConnected) state.free=free.open; };
    }

    function clockLine(force=false) {
      if (!active() || !state.rows) return;
      const now = new Date(), time = now.getHours()*100+now.getMinutes();
      if (!force && time===state.time) return;
      state.time = time;
      const line = p.querySelector('.tt-grid:not(.out) .tt-clock'), rows = state.rows;
      if (line && rows.length) {
        line.hidden = time<rows[0].startTime || time>=rows.at(-1).endTime;
        if (!line.hidden) line.style.top = ttY(rows,time)+'px';
      }
      const day = state.dates.indexOf(fmtDate(now));
      const current = state.views[day];
      const upcoming = state.perDay[day]?.filter(it=>!it.stopped && it.end>time &&
        !(it.sc && !it.sc.__move && current.rest && !current.notice)) || [];
      const next = upcoming.find(it=>it.ex && (it.start<upcoming[0].end || ttMinutes(it.start)-ttMinutes(time)<=60)) || upcoming[0];
      const lead = p.querySelector('.tt-lead');
      const html = next ? entryLine(next,time,true) : '';
      if (lead.innerHTML || html) lead.innerHTML = html;
      if (force || state.day===day) dayPanel(time);
    }

    function block(item,style) {
      const {sc,ev,ex,type,name,room,note,start,end} = item;
      const cls = ev ? 'tt-event' : ex ? 'tt-exam' : item.stopped ? 'tt-stop' : sc.__move ? 'tt-moved' : '';
      const sub = item.stopped ? '停课一次' : [ex?'考试':'',room].filter(Boolean).join(' ');
      const title=escHtml([type,name,hhmm(start)+'–'+hhmm(end),room,note].filter(Boolean).join(' '));
      return `<button class="tt-block ${cls}" data-item="${item.index}" style="--tt-color:${item.color};${style}"
        aria-label="${title}" title="${title}">
        ${sc?.__move ? `<i class="tt-mv">${sc.__move.roomOnly?'换教室':'调入'}</i>`:''}
        <b>${escHtml(name)}</b><span>${escHtml(sub).replace(/([A-Za-z]?\d{2,4}[A-Za-z]?)$/,'<wbr><em>$1</em>')}</span>${note && !item.stopped?`<span>${escHtml(note)}</span>`:''}</button>`;
    }

    function weekBlocks() {
      const {perDay,rows} = state;
      const regular = [], overlays = [];
      perDay.forEach((day,col)=>{
        for (const {top,bottom,items} of ttPlaceDay(day,rows)) {
          const h = bottom-top, item = items[0];
          const style = `grid-column:${col+1} / span 1;top:${top}px;--duration:${h}px`;
          if (items.length===1) {
            const startRow = rows.findIndex(r=>r.top===top);
            const endRow = rows.findIndex(r=>r.top+r.height===bottom);
            if (item.sc && startRow>=0 && endRow>=startRow) {
              regular.push(block(item,`grid-column:${col+2};grid-row:${startRow+1} / ${endRow+2}`));
            } else overlays.push(block(item,style));
          } else if (items.length===2 && h>=68 && !items.some(it=>it.sc?.__move)) {
            overlays.push(`<div class="tt-stack${item.conflict?' clash':''}" style="${style}">${items.map(it=>block(it,'')).join('')}</div>`);
          } else {
            const conflict = items.some(it=>it.conflict);
            const exam = items.find(it=>it.ex);
            const name = (exam || item).name;
            const title = escHtml(items.map(it=>hhmm(it.start)+' '+it.name).join('、'));
            overlays.push(`<button class="tt-block tt-bundle" data-bundle="${items.map(it=>it.index).join(',')}"
              title="${title}" style="${style};--tt-color:${conflict?'#e98d48':item.color}">
              <b>${escHtml(name)}</b><span>${exam?'考试 ':''}${items.length} 项${conflict?'重叠':''}</span></button>`);
          }
        }
      });
      return {regular:regular.join(''),overlays:overlays.join('')};
    }

    function updateSelection() {
      const {day,single} = state;
      p.querySelector('.tt-workspace').classList.toggle('single',single);
      const mode = p.querySelector('#ttMode');
      mode.innerHTML = single ? `${I.calendar}周表` : `${I.records}单日`;
      mode.setAttribute('aria-label',single?'切换到周表':'切换到单日');
      p.querySelectorAll('.tt-day').forEach((el,i)=>el.setAttribute('aria-pressed',i===day));
      p.querySelectorAll('.tt-slot').forEach(el=>el.classList.toggle('selected',el.dataset.date===state.dates[day]));
    }

    function chooseDay(i,single) {
      state.day = i;
      state.single = single;
      if (getComputedStyle(p.querySelector('#ttMode')).display!=='none') Store.updateSettings({singleDay:single});
      state.followToday = false;
      updateSelection();
      dayPanel(state.time);
      if (getComputedStyle(p.querySelector('.tt-wrap')).display==='none')
        pagesEl.scrollTop=0;
    }

    function weekPicker() {
      const sem = state.meta.semesters.find(s=>s.id===state.semId);
      const today = fmtDate(new Date());
      const sheet = openSheet(`<div class="sheet-title">选择周次</div>
        <div class="tt-weeks">${state.table.weeks.map(w=>{
          const ds = ttWeekDates(sem.startDate,w);
          return `<button data-week="${w}" aria-pressed="${w===state.week}">
            第 ${w} 周${ds.includes(today)?' · 本周':''}<small>${ttShortDate(ds[0])} – ${ttShortDate(ds[6])}</small></button>`;
        }).join('')}</div>`);
      sheet.querySelectorAll('[data-week]').forEach(btn=>btn.onclick=()=>{
        const target = +btn.dataset.week;
        closeSheet();
        if (target===state.week) return;
        const dir = Math.sign(target-state.week);
        state.week=target;
        state.weekPinned=true;
        drawSliding(dir);
      });
      const current = sheet.querySelector('[aria-pressed=true]');
      if (current) sheet.scrollTop = current.offsetTop - (sheet.clientHeight-current.offsetHeight)/2;
    }

    function draw() {
      if (!active() || !state.table) return;
      const sem = state.meta.semesters.find(s=>s.id===state.semId);
      const t = state.table, todayStr = fmtDate(new Date());
      const dates = state.dates = ttWeekDates(sem.startDate,state.week);
      const views = state.views = dates.map(d=>ttAdjust(t,sem.startDate,d));
      const perDay = state.perDay = weekItems(t,dates,views);
      const items = perDay.flat();
      const current = dates.indexOf(todayStr);
      if (state.followToday && current>=0) state.day = current;
      if (state.day==null) state.day=Math.max(0,perDay.findIndex(day=>day.length));
      const units = (t.units || []).map(u=>({...u,startTime:+u.startTime,endTime:+u.endTime || ttAddMin(+u.startTime,45)}))
        .sort((a,b)=>a.startTime-b.startTime);
      if (!units.length) {
        const starts = [...new Set((t.scheduleList || []).map(sc=>+sc.startTime).filter(Number.isFinite))].sort((a,b)=>a-b);
        starts.forEach((s,i)=>units.push({startTime:s,endTime:Math.min(starts[i+1] || 2359,ttAddMin(s,45))}));
      }
      state.units = units;
      items.forEach((it,index)=>{
        it.index=index;
        if (!it.sc) return;
        it.si = units.findIndex(u=>u.startTime===it.start);
        const ei = units.findIndex(u=>u.endTime===it.end);
        it.span = it.si>=0 && ei>=it.si ? ei-it.si+1 : 1;
        it.standard = it.si>=0 && ei>=it.si;
      });
      const axis = ttTimeAxis(units,items,normalHeight);
      state.height=fitHeight(axis.length);
      const rows = state.rows = state.height===normalHeight ? axis : ttTimeAxis(units,items,state.height);
      const {regular,overlays} = weekBlocks();
      state.weekExamCount = items.filter(it=>it.ex).length;
      state.weekSchedCount = items.filter(it=>it.ev).length;
      const holCols = views.map(dv=>!!(dv.rest && !dv.notice));
      const bands = [];
      holCols.forEach((on,i)=>{
        if (!on) return;
        const last = bands.at(-1), name = views[i].rest.name;
        if (last?.end===i-1) { last.end=i; last.names.add(name); }
        else bands.push({start:i,end:i,names:new Set([name])});
      });
      const thisSem = state.meta.semesters.find(s=>s.startDate<=todayStr && todayStr<=s.endDate);
      const canReset = thisSem && (thisSem.id!==state.semId ||
        (current<0 && t.weeks.includes(ttWeekNo(sem.startDate,todayStr))));
      p.innerHTML = `
        <div class="tt-toolbar">
          <button class="tt-semester" id="ttSemBtn" title="${escHtml(sem.nameZh || sem.nameEn)}"><span>${escHtml(sem.nameZh || sem.nameEn).replace(/^(\d{4})-(\d{4})学年/,'$1–$2<wbr>学年')}</span>${I.down}</button>
          <div class="tt-bar">
            <button class="tt-nav" id="ttPrev" ${state.week===t.weeks[0]?'disabled':''} aria-label="上一周">${TT_CHEV_L}</button>
            <button class="tt-weekbtn" id="ttWeekBtn">第 ${state.week} 周${current>=0?' · 本周':''}${I.down}</button>
            <button class="tt-nav" id="ttNext" ${state.week===t.weeks.at(-1)?'disabled':''} aria-label="下一周">${TT_CHEV_R}</button>
            ${canReset ? '<button id="ttToday">本周</button>' : ''}
          </div>
        </div>
        <div class="tt-workspace${st().settings.weekFit?' fit':''}">
          <div class="tt-main">
            <div class="tt-lead"></div>
            <div class="tt-head">
              <button id="ttMode"></button><span class="tt-month">${+dates[0].slice(5,7)}月</span>
              ${dates.map((d,i)=>{
                const dv=views[i];
                let st='', stc='';
                if (dv.school.source==='school') {
                  if (dv.school.asWeekday!==i+1) { st=WEEKDAY_CN[dv.school.asWeekday].slice(1); stc='wd'; }
                } else if (dv.rest) { st='休'; stc='rest'; }
                else if (dv.school.source==='official-workday') { st='班'; stc='work'; }
                const count = perDay[i].filter(it=>!it.stopped).length;
                return `<button class="tt-day${i===current?' today':''}${holCols[i]?' hol':''}" data-date="${d}"
                  aria-label="${d} ${WEEKDAY_CN[i+1]} ${escHtml(dayStatus(i))} ${count}项">
                  ${st?`<i class="tt-st ${stc}">${st}</i>`:''}
                  <span>${WEEKDAY_CN[i+1]}</span><small>${ttShortDate(d)}</small>
                  <i class="tt-load${perDay[i].some(it=>it.conflict)?' clash':''}">${'<i></i>'.repeat(Math.min(4,count))}</i>
                </button>`;
              }).join('')}
            </div>
            <div class="tt-wrap">
              <div class="tt-grid" style="grid-template-rows:${rows.map(row=>row.height+'px').join(' ') || 'none'}">
                ${rows.map((u,i)=>`
                  <div class="tt-time${u.extra?' extra':''}" style="grid-row:${i+1}" aria-label="${hhmm(u.startTime)} – ${hhmm(u.endTime)}">${u.extra ? I.clock : `<span>${u.number}</span>`}
                    <small>${hhmm(u.startTime)}</small><small>${hhmm(u.endTime)}</small></div>
                  ${dates.map((d,j)=>`<div class="tt-slot${j===current?' today':''}${holCols[j]?' hol':''}"
                    data-date="${d}" data-start="${u.startTime}" data-end="${u.endTime}" aria-label="${d} ${hhmm(u.startTime)} 新建日程"
                    style="grid-column:${j+2};grid-row:${i+1}"></div>`).join('')}`).join('')}
                ${regular}
                ${rows.length?`<div class="tt-overlay">
                  ${current>=0 ? `<i class="tt-clock" hidden style="grid-column:${current+1} / span 1"></i>`:''}
                  ${bands.map(r=>`<div class="tt-holband" style="grid-column:${r.start+1} / ${r.end+2}"><span>${escHtml([...r.names].join('·'))}</span></div>`).join('')}
                  ${overlays}
                </div>`:''}
              </div>
              ${items.length?'':'<div class="tt-empty">本周暂无安排</div>'}
            </div>
          </div>
          <aside class="tt-panel"></aside>
        </div>
        <div id="ttFoot"></div>`;

      updateSelection();
      $('#navFit').hidden=false;
      toggleWeekFit=()=>{
        if (!active() || !state.table) return;
        const weekFit=getComputedStyle(p.querySelector('.tt-wrap')).display==='none' || !st().settings.weekFit;
        Store.updateSettings({weekFit,singleDay:false});
        $('#navFit').setAttribute('aria-pressed',weekFit);
        state.single=false;
        draw();
        pagesEl.scrollTop=0;
      };
      if (!ttResize) {
        ttResize=new ResizeObserver(()=>{
          if (active() && state.rows && state.height!==fitHeight(state.rows.length)) draw();
        });
        ttResize.observe(pagesEl);
      }
      drawFooter();
      function shiftWeek(dir) {
        const i = t.weeks.indexOf(state.week), j=i+dir;
        if (i<0 || j<0 || j>=t.weeks.length) return false;
        state.week=t.weeks[j]; state.weekPinned=true;
        drawSliding(dir);
        return true;
      }
      const todayButton = p.querySelector('#ttToday');
      if (todayButton) todayButton.onclick = ()=>{
        state.followToday=true;
        state.weekPinned=state.semPinned=false;
        if (thisSem.id!==state.semId) return changeSemester(thisSem.id);
        const before=state.week;
        pickDefaultWeek();
        drawSliding(Math.sign(state.week-before));
      };
      p.querySelector('#ttPrev').onclick = ()=>shiftWeek(-1);
      p.querySelector('#ttNext').onclick = ()=>shiftWeek(1);
      p.querySelector('#ttWeekBtn').onclick = weekPicker;
      p.querySelector('#ttSemBtn').onclick = pickSemester;
      const grid = p.querySelector('.tt-grid');
      p.querySelector('#ttMode').onclick = ()=>chooseDay(state.day,!state.single);
      p.querySelectorAll('.tt-day').forEach((el,i)=>el.onclick = ()=>{
        const wide = getComputedStyle(p.querySelector('#ttMode')).display==='none';
        chooseDay(i,!wide);
      });
      p.querySelector('.tt-workspace').onclick = e=>{
        const btn=e.target.closest('[data-item],[data-bundle],.tt-slot');
        if (!btn || grid.dataset.swiped) return;
        if (btn.dataset.bundle) {
          const list=btn.dataset.bundle.split(',').map(k=>items[k]);
          const sheet=openSheet(`<div class="sheet-title">${ttShortDate(list[0].date)} · ${list.length} 项安排</div>
            ${list.map(it=>entryLine(it,-1)).join('')}`);
          sheet.querySelectorAll('[data-item]').forEach(b=>b.onclick=()=>openItem(items[b.dataset.item]));
        } else if (btn.dataset.item) openItem(items[btn.dataset.item]);
        else openEventEditor({date:btn.dataset.date,start:+btn.dataset.start,end:+btn.dataset.end},null,afterEvent);
      };
      clockLine(true);
      bindSwipe(shiftWeek);
      ttWidgetPush();
    }

    /* 左右滑动翻周：dx 超阈值且近乎水平才触发；窄屏课表横向可滚时，
     * 滚动未到边缘优先滚动；学期首尾周停住（不跨学期） */
    function bindSwipe(shiftWeek) {
      const grid = p.querySelector('.tt-grid');
      const wrap = p.querySelector('.tt-wrap');
      if (!grid || !wrap) return;
      const TH = 50;
      let sx = 0, sy = 0, down = false, moved = false;
      const atEdge = dx => {
        if (wrap.scrollWidth <= wrap.clientWidth) return true;   // 无横向滚动条
        return dx < 0 ? wrap.scrollLeft + wrap.clientWidth >= wrap.scrollWidth - 2
                      : wrap.scrollLeft <= 2;
      };
      const trySwipe = (dx, dy) => {
        if (!down || moved || Math.abs(dx) < TH || Math.abs(dy) > 45 || !atEdge(dx)) return;
        moved = true;
        grid.dataset.swiped = '1';
        setTimeout(() => { delete grid.dataset.swiped; }, 50);
        shiftWeek(dx < 0 ? 1 : -1);
      };
      grid.addEventListener('touchstart', e => {
        const t0 = e.touches[0]; sx = t0.clientX; sy = t0.clientY; down = true; moved = false;
      }, { passive: true });
      grid.addEventListener('touchend', e => {
        const t0 = e.changedTouches[0];
        trySwipe(t0.clientX - sx, t0.clientY - sy); down = false;
      }, { passive: true });
      /* PC：鼠标拖拽（mouseup 挂 window 以覆盖拖出网格的松手；重复绘制只留一份） */
      grid.addEventListener('mousedown', e => { sx = e.clientX; sy = e.clientY; down = true; moved = false; });
      if (window.__ttMouseUp) window.removeEventListener('mouseup', window.__ttMouseUp);
      window.__ttMouseUp = e => {
        if (!down) return;
        trySwipe(e.clientX - sx, e.clientY - sy); down = false;
      };
      window.addEventListener('mouseup', window.__ttMouseUp);
    }

    /* 切周滑动动画：重绘前抓下旧网格节点，重绘后作为绝对定位层与新网格一起平移
     * （dir=1 下一周：新页从右侧滑入、旧页向左滑出；dir=-1 反向） */
    function drawSliding(dir) {
      const wrapOld = p.querySelector('.tt-wrap');
      const oldGrid = wrapOld?.querySelector('.tt-grid:not(.out)');
      draw();
      const wrap = p.querySelector('.tt-wrap');
      if (reducedMotion.matches) return;
      const fresh = wrap && wrap.firstElementChild;
      if (!wrap || !oldGrid || !fresh || !oldGrid.classList.contains('tt-grid')) return;
      oldGrid.inert = true;
      oldGrid.classList.add('tt-slide', 'out');
      oldGrid.style.setProperty('--dx', dir > 0 ? '-100%' : '100%');
      wrap.insertBefore(oldGrid, fresh);
      fresh.classList.add('tt-slide', 'in');
      fresh.style.setProperty('--dx', dir > 0 ? '100%' : '-100%');
      setTimeout(() => {
        if (oldGrid.parentNode) oldGrid.remove();
        fresh.classList.remove('tt-slide', 'in');
        fresh.style.removeProperty('--dx');
      }, 340);
    }

    /* 底部状态行：缓存更新时间 / 后台刷新中 / 更新失败可重试 / 本地调整待核对 */
    function drawFooter() {
      const el = p.querySelector('#ttFoot');
      if (!el) return;
      const t = state.table;
      const upd = t && t._ts ? fmtTs(t._ts) : null;
      const sem = state.meta.semesters.find(s => s.id === state.semId);
      const health = sem && t ? ttAdjustHealth(t, sem.startDate) : { synced: [], stale: [] };
      const adjCnt = health.synced.length + health.stale.length;
      el.innerHTML = `
        ${state.refreshFailed ? `<div class="tt-hint">本地课表${upd ? ' · ' + escHtml(upd) : ''} · <a href="javascript:void 0" id="ttRetry">重试同步</a></div>` : ''}
        ${adjCnt ? `<div class="tt-hint">教务课表已更新：${adjCnt} 条本地调整待核对 · <a href="javascript:void 0" id="ttAdjReview">去处理</a></div>` : ''}
        <p style="text-align:center;font-size:0.71875rem;color:var(--ios-label3);margin:8px 0 4px">
          共 ${t.weeks.length} 教学周${state.weekExamCount ? ` · 本周 ${state.weekExamCount} 场考试` : ''}${state.weekSchedCount ? ` · ${state.weekSchedCount} 个日程` : ''}${state.refreshing ? ' · 正在更新…' : (!state.refreshFailed && upd ? ' · 更新于 ' + escHtml(upd) : '')}
        </p>`;
      const rb = p.querySelector('#ttRetry');
      if (rb) rb.onclick = () => refresh(false);   // 重试 = 交互式（允许弹登录/验证码）
      const ab = p.querySelector('#ttAdjReview');
      if (ab) ab.onclick = () => openAdjustReview();
    }

    function showBlockSheet(b) {
      const sc = b.sc;
      const mv = sc.__move;   // 挪入块：携带本地 move 记录
      const sem = state.meta.semesters.find(s => s.id === state.semId);
      const les = (state.table.lessonMap || {})[sc.lessonId] || {};
      const time = `${hhmm(b.start)} – ${hhmm(b.end)}`;
      const teachers = b.teacher;
      const noteDate = mv?.date || sc.date || b.date;
      const nd = ttNotes();
      const onceKey = `${noteDate}|${sc.lessonId}`;
      const onceText = nd.once[onceKey] || '';
      const allText = nd.lesson[sc.lessonId] || '';
      /* 时间/日期行：挪入块显示 教务原时间 → 新时间 */
      const timeRow = mv && !mv.roomOnly
        ? `${WEEKDAY_CN[mv.weekday]} ${hhmm(mv.startTime)}~${hhmm(mv.endTime)} → ${WEEKDAY_CN[ttWeekday(mv.newDate)]} ${hhmm(mv.newStart)}~${hhmm(mv.newEnd)}`
        : `${WEEKDAY_CN[ttWeekday(b.date)]} ${time}${b.standard ? `（第${b.si + 1}${b.span > 1 ? '-' + (b.si + b.span) : ''}节）` : ''}`;
      const dateRow = mv && !mv.roomOnly
        ? `${mv.date || '第' + mv.weekIndex + '周'} → ${mv.newDate}（第 ${ttWeekNo(sem.startDate, mv.newDate)} 周）`
        : `${b.date} · 第 ${state.week} 周`;
      const roomStr = b.room;
      const ttCourseTitle = les.courseName || lessonName(sc.lessonId);
      const cxAuthed = !!(window.CX && window.CxUI && CX.getSession());
      const cxHit = cxAuthed ? CX.findCourseForTimetable(ttCourseTitle, teachers) : null;
      const cxTodoN = cxHit
        ? ((CX.getCache()?.worksByCourse || {})[cxHit.course.key] || []).filter(w => w.state === 'todo').length
        : 0;
      openSheet(`
        <div class="sheet-title">${escHtml(ttCourseTitle)}</div>
        ${mv || b.stopped ? `<div class="sheet-sub">${mv ? '本地调课' : '停课一次'}</div>` : ''}
        <div class="info-rows" style="margin-top:4px">
          ${les.courseTypeName ? `<div class="info-row"><span class="ik">课程类型</span><span class="iv">${escHtml(les.courseTypeName)}</span></div>` : ''}
          <div class="info-row"><span class="ik">时间</span><span class="iv">${escHtml(timeRow)}</span></div>
          <div class="info-row"><span class="ik">日期</span><span class="iv">${escHtml(dateRow)}</span></div>
          ${roomStr ? `<button class="info-row contact-copy" id="nbCopyRoom"><span class="ik">教室</span><span class="iv">${escHtml(roomStr)}</span>${I.copy}</button>`
            : `<div class="info-row"><span class="ik">教室</span><span class="iv">—</span></div>`}
          <div class="info-row"><span class="ik">教师</span><span class="iv">${escHtml(teachers || '—')}</span></div>
          ${!mv && !b.stopped ? `<div class="info-row"><span class="ik">学时</span><span class="iv">${sc.periods != null ? sc.periods : '—'}</span></div>` : ''}
        </div>
        <div class="section-title">本次调整</div>
        <div class="info-rows">
          ${b.stopped
            ? `<button class="info-row clickable" id="nbUndoStop"><span class="ik">停课一次</span><span class="iv" style="color:var(--ios-blue)">恢复教务</span></button>`
            : mv
              ? `<button class="info-row clickable" id="nbUndoMove"><span class="ik">本地调课</span><span class="iv" style="color:var(--ios-blue)">恢复教务</span></button>`
              : `<button class="info-row clickable" id="nbStop"><span class="ik">停课一次</span></button>
                 <button class="info-row clickable" id="nbMove"><span class="ik">调整时间或教室</span><i class="chev"></i></button>`}
        </div>
        <div class="section-title">注释</div>
        <div class="info-rows">
          <button class="info-row clickable" id="nbOnce"><span class="ik">本次（${b.date.slice(5)}）</span><span class="iv">${onceText ? escHtml(onceText) : '添加'}</span></button>
          <button class="info-row clickable" id="nbAll"><span class="ik">通用（每周）</span><span class="iv">${allText ? escHtml(allText) : '添加'}</span></button>
        </div>
        ${cxAuthed ? `<div class="section-title">学习通课件</div>
        <div class="info-rows">
          ${cxHit
            ? `<button class="info-row clickable" id="nbCxCourse"><span class="ik">${escHtml(cxHit.course.name)}</span><span class="iv" style="color:var(--ios-blue)">${cxTodoN ? `${cxTodoN} 项待交 · ` : ''}查看课件</span><i class="chev"></i></button>
               <button class="info-row clickable" id="nbCxRemap"><span class="ik">更换关联课程</span><span class="iv">${cxHit.mapped ? '已手动关联' : '自动匹配'}</span><i class="chev" aria-hidden="true"></i></button>`
            : `<button class="info-row clickable" id="nbCxRemap"><span class="ik">关联学习通课程</span><span class="iv" style="color:var(--ios-blue)">选择课程</span><i class="chev"></i></button>`}
        </div>` : ''}
        <div class="event-actions" style="margin-top:10px">
          <button id="nbToTask">${I.tick} 加为待办</button>
          <button id="nbFocus">${I.focus} 专注这门课</button>
        </div>
        <button class="btn ghost" style="margin-top:8px" onclick="document.querySelector('.sheet-mask').click()">关闭</button>`);
      const sheet = document.querySelector('#sheetRoot .sheet');
      const copyRoomBtn = sheet.querySelector('#nbCopyRoom');
      if (copyRoomBtn) copyRoomBtn.onclick = () => copyText(roomStr);
      const nbCxCourse = sheet.querySelector('#nbCxCourse');
      if (nbCxCourse && cxHit) nbCxCourse.onclick = () => {
        closeSheet();
        CxUI.openCourse(cxHit.course, cxCtx(), { tab: 'materials' });
      };
      const nbCxRemap = sheet.querySelector('#nbCxRemap');
      if (nbCxRemap) nbCxRemap.onclick = () => {
        CxUI.openCoursePickerSheet(ttCourseTitle, cxCtx(), picked => {
          if (picked) CxUI.openCourse(picked, cxCtx(), { tab: 'materials' });
          else showBlockSheet(b);
        });
      };
      sheet.querySelector('#nbToTask').onclick = () => editTask(readTasks(),-1,{course:b.name,lessonId:sc.lessonId,date:b.date,end:b.end});
      sheet.querySelector('#nbFocus').onclick = () => {
        CampusTools.focus.setTag(les.courseName || lessonName(sc.lessonId));
        closeSheet();
        switchTab('focus');
      };
      sheet.querySelector('#nbOnce').onclick = () => openNoteEditor(`本次注释 · ${b.date}`,
        onceText, v => { const d2 = ttNotes(); if (v) d2.once[onceKey] = v; else delete d2.once[onceKey]; if (!ttNotesSave(d2)) return false; draw(); });
      sheet.querySelector('#nbAll').onclick = () => openNoteEditor('课程通用注释（每周生效）',
        allText, v => { const d2 = ttNotes(); if (v) d2.lesson[sc.lessonId] = v; else delete d2.lesson[sc.lessonId]; if (!ttNotesSave(d2)) return false; draw(); });
      /* 本次调整：停课 / 挪课 / 恢复（教务数据永远只读，全部只动本地叠加层） */
      const nbStop = sheet.querySelector('#nbStop');
      if (nbStop) nbStop.onclick = () => {
        const d2 = ttNotes();
        const exists = d2.adjust.cancels.some(c => ttCancelled({...sc,semStart:sem.startDate},c));
        if (!exists) d2.adjust.cancels.push({ date: sc.date || null,semStart:sem.startDate,startTime:sc.startTime,
          weekIndex: sc.weekIndex != null ? +sc.weekIndex : null,
          weekday: sc.weekday != null ? +sc.weekday : null, lessonId: sc.lessonId });
        if (!ttNotesSave(d2)) return;
        closeSheet(); draw();
        toast('已停课一次（仅本次）');
      };
      const nbMove = sheet.querySelector('#nbMove');
      if (nbMove) nbMove.onclick = () => { closeSheet(); openMoveEditor(b); };
      const nbUndoStop = sheet.querySelector('#nbUndoStop');
      if (nbUndoStop) nbUndoStop.onclick = () => {
        const d2 = ttNotes();
        d2.adjust.cancels = d2.adjust.cancels.filter(c => !ttCancelled({...sc,semStart:sem.startDate},c));
        if (!ttNotesSave(d2)) return;
        closeSheet(); draw();
        toast('已恢复教务安排');
      };
      const nbUndoMove = sheet.querySelector('#nbUndoMove');
      if (nbUndoMove) nbUndoMove.onclick = () => {
        const d2 = ttNotes();
        /* 用 mv（原始 move 记录）匹配：合成 sc 的 weekday 是目标列序，与原记录
         * 的 weekday 不同（周三课挪到周五列 3≠5），拿 sc 匹配会永远 miss */
        d2.adjust.moves = d2.adjust.moves.filter(m => !(m.lessonId === mv.lessonId
          && +m.startTime === +mv.startTime && ttSameDay(mv, m)));
        if (!ttNotesSave(d2)) return;
        closeSheet(); draw();
        toast('已恢复教务安排');
      };
    }

    /* 挪课编辑器（本次）：日期 + 起始节次 双列 iOS 滚轮，跨节数保持原块；
     * 目标冲突时首次保存提示、再次点击确认（数据仍允许落盘，现实里就是冲突的） */
    function openMoveEditor(b) {
      const sc = b.sc;
      const sem = state.meta.semesters.find(s => s.id === state.semId);
      const units = state.units || [];
      if (!units.length) { toast('暂无节次数据', false); return; }
      /* 学期内全部日期（目标不限本周；挪到别的周也只影响这一次课） */
      const dayList = [];
      for (let dt = new Date(sem.startDate + 'T00:00:00');
           fmtDate(dt) <= sem.endDate; dt.setDate(dt.getDate() + 1)) {
        dayList.push(fmtDate(dt));
      }
      const dayLabels = dayList.map(d =>
        `${+d.slice(5, 7)}/${+d.slice(8)} ${WEEKDAY_CN[ttWeekday(d)]}`);
      const unitLabels = units.slice(0,units.length-b.span+1).map((u, i) => `第${i + 1}节 ${hhmm(u.startTime)}`);
      /* 默认定位：目标 = 原课日期（本周该列），起节 = 原节 */
      const defDate = b.date;
      let dIdx = Math.max(0, dayList.indexOf(defDate));
      let uIdx = Math.max(0,b.si);
      let armed = false;   // 冲突确认：第一次点保存提示，第二次放行
      const sheet = openSheet(`
        <div class="sheet-title">${escHtml(lessonName(sc.lessonId))}</div>
        <div class="sheet-sub">${defDate} · ${hhmm(b.start)} – ${hhmm(b.end)}</div>
        <input class="ios-input" id="mvRoom" aria-label="调整后的教室" placeholder="教室" value="${escHtml(b.room)}">
        <div id="mvWheel" style="margin-top:8px"></div>
        <div class="tt-move-preview" id="mvPrev"></div>
        <button class="btn primary" id="mvSave" style="margin-top:12px">保存调整</button>
        <button class="btn ghost" style="margin-top:10px" onclick="document.querySelector('.sheet-mask').click()">取消</button>`);
      const newEndTime = () => b.standard ? units[uIdx+b.span-1].endTime :
        ttAddMin(units[uIdx].startTime,ttMinutes(b.end)-ttMinutes(b.start));
      const preview = () => {
        const d = dayList[dIdx];
        const u1 = units[uIdx];
        /* 选中日放假或不按自然星期上课时补一句话（滚轮标签里不再拼休/班） */
        const dv2 = ttAdjust(state.table, sem.startDate, d);
        let extra = '';
        if (dv2.notice && dv2.school.asWeekday !== ttWeekday(d))
          extra = `<br>当天按${WEEKDAY_CN[dv2.school.asWeekday]}课表`;
        else if (dv2.rest && !dv2.notice)
          extra = `<br>当天为${escHtml(dv2.rest.name)}放假`;
        sheet.querySelector('#mvPrev').innerHTML =
          `挪至 <b>${+d.slice(5, 7)}/${+d.slice(8)} ${WEEKDAY_CN[ttWeekday(d)]}</b> · 第${uIdx + 1}`
          + (b.span > 1 ? '-' + (Math.min(uIdx + b.span, units.length)) : '')
          + `节 · ${hhmm(u1.startTime)} – ${hhmm(newEndTime())}` + extra;
      };
      const wheel = ttWheel([{ vals:dayLabels,label:'日期' }, { vals:unitLabels,label:'节次' }], idx => {
        dIdx = idx[0]; uIdx = idx[1]; armed = false; preview();
      });
      sheet.querySelector('#mvWheel').appendChild(wheel.el);
      wheel.set([dIdx, uIdx]);
      preview();
      sheet.querySelector('#mvSave').onclick = () => {
        wheel.commit();
        const newDate = dayList[dIdx];
        const newStart = units[uIdx].startTime;
        const newEnd = newEndTime();
        const room = sheet.querySelector('#mvRoom').value.trim();
        if (newEnd>2359) return toast('结束时间超出当天',false);
        if (newDate===defDate && newStart===b.start && room===b.room) {
          toast('时间和教室未改变', false); return;
        }
        if (!armed) {
          const dv = ttAdjust(state.table, sem.startDate, newDate);
          const clash = weekItems(state.table,[newDate],[dv])[0].find(it=>
            !it.stopped && it.sc!==sc && it.start<newEnd && it.end>newStart);
          if (clash) {
            armed = true;
            toast(`与「${clash.name}」时间重叠，再点一次保存确认`, false);
            return;
          }
        }
        const d2 = ttNotes();
        d2.adjust.moves.push({
          date: sc.date || b.date,semStart:sem.startDate,roomOnly:newDate===defDate && newStart===b.start,
          weekIndex: sc.weekIndex != null ? +sc.weekIndex : null,
          weekday: sc.weekday != null ? +sc.weekday : null,
          lessonId: sc.lessonId,
          startTime: sc.startTime, endTime: sc.endTime,
          newDate, newStart: +newStart, newEnd: +newEnd,
          room,
          createdAt: Date.now()
        });
        if (!ttNotesSave(d2)) return;
        closeSheet();
        state.week=ttWeekNo(sem.startDate,newDate);
        state.day=ttWeekDates(sem.startDate,state.week).indexOf(newDate);
        state.weekPinned=true;
        state.followToday=false;
        draw();
        toast('已调整');
      };
    }

    /* 「这一天」sheet：休息日与学校通知是两张独立的卡，分开写、分开删。
     * 不做三选一互斥——「放假但仍按周四上课」是合法组合：先标假期、再写通知，
     * 结论行显示「按周四课表上课」，依据行同时有官方和学校两条。
     * 操作三条始终都在：按学校通知上课 / 标为假期 / 恢复默认（无用户数据时隐藏） */
    function showDaySheet(dateStr) {
      const sem = state.meta.semesters.find(s => s.id === state.semId);
      const dv = ttAdjust(state.table, sem.startDate, dateStr);
      const wd = ttWeekday(dateStr);
      const cal = ttCal();
      const hol = ttHolidayInfo(dateStr);
      const papers = (ttHolidays()[dateStr.slice(0, 4)] || {}).papers;
      const hasUser = !!(cal.rest[dateStr] || cal.notice[dateStr]);
      /* 结论行：一句话说明今天怎么显示（v2 假期列课程照排，只说结论不说排布） */
      const conclusion = dv.rest && !dv.notice ? '放假，不上课（列内为本来课表）'
        : (dv.school.source === 'official-workday' && !dv.notice)
          ? `补班，按${WEEKDAY_CN[wd]}课表`
        : `按${WEEKDAY_CN[dv.school.asWeekday]}课表上课`;
      /* 依据行：官方公告 / 学校通知，有则显示 */
      const basisRows = [];
      if (hol) basisRows.push(`<div class="info-row"><span class="ik">官方公告</span><span class="iv">${escHtml(hol.name)} · ${hol.off ? '放假' : '调休补班'}${papers && papers[0] ? ` · <a href="${papers[0]}" target="_blank" rel="noopener">国务院公告</a>` : ''}</span></div>`);
      if (dv.notice) basisRows.push(`<div class="info-row"><span class="ik">学校通知</span><span class="iv">按${WEEKDAY_CN[dv.notice.asWeekday]}上课${dv.notice.note ? ' · ' + escHtml(dv.notice.note) : ''}</span></div>`);
      const curRest = cal.rest[dateStr];
      let days = 1;
      const sheet = openSheet(`
        <div class="sheet-title">${+dateStr.slice(5, 7)}月${+dateStr.slice(8)}日 ${WEEKDAY_CN[wd]}</div>
        ${basisRows.length ? `<div class="info-rows" style="margin-top:8px">${basisRows.join('')}</div>` : ''}
        <div class="info-rows" style="margin-top:${basisRows.length ? 10 : 4}px">
          <div class="info-row"><span class="ik">今天怎么显示</span><span class="iv" id="dpConclusion">${conclusion}</span></div>
        </div>
        <div class="section-title">操作</div>
        <div class="info-rows">
          <div class="info-row clickable" id="dpNotice"><span class="ik">按学校通知上课</span><span class="iv">${dv.notice ? `按${WEEKDAY_CN[dv.notice.asWeekday]} · 点击修改` : '按另一个星期的课表上'}</span></div>
          <div class="info-row clickable" id="dpRest"><span class="ik">标为假期</span><span class="iv">${curRest ? '已标记 · 点击修改' : '这一天不上课'}</span></div>
          ${hasUser ? `<div class="info-row clickable" id="dpReset"><span class="ik">恢复默认</span><span class="iv" style="color:var(--danger)">删掉这一天的假期标记和学校通知</span></div>` : ''}
        </div>
        <div id="dpNoticeBox" hidden>
          <div class="tt-pill7" id="dpPills">${[1, 2, 3, 4, 5, 6, 7].map(w =>
            `<button data-w="${w}"${dv.notice && +dv.notice.asWeekday === w ? ' class="on"' : ''}>${WEEKDAY_CN[w].slice(1)}${w === wd ? '<small>当天</small>' : ''}</button>`).join('')}</div>
          <input class="ios-input" id="dpNote" maxlength="20" placeholder="备注（可选，如：教务处 10 月 8 日通知）" style="margin-top:8px">
        </div>
        <div id="dpRestBox" hidden>
          <input class="ios-input" id="dpName" maxlength="6" placeholder="假期名称" style="margin-top:10px" value="${escHtml(curRest ? curRest.name : (hol && hol.off ? hol.name : '假期'))}">
          <div class="tt-step-row">
            <span style="font-size:0.84375rem">连续天数</span>
            <div class="tt-stepper">
              <button id="dpMinus">−</button><span id="dpDays">1 天</span><button id="dpPlus">＋</button>
            </div>
          </div>
          <button class="btn primary" id="dpRestSave" style="margin-top:12px">标记为假期</button>
        </div>
        <button class="btn ghost" style="margin-top:12px" onclick="document.querySelector('.sheet-mask').click()">关闭</button>`);
      const noticeBox = sheet.querySelector('#dpNoticeBox');
      const restBox = sheet.querySelector('#dpRestBox');
      sheet.querySelector('#dpNotice').onclick = () => {
        noticeBox.hidden = !noticeBox.hidden; restBox.hidden = true;
      };
      sheet.querySelector('#dpRest').onclick = () => {
        restBox.hidden = !restBox.hidden; noticeBox.hidden = true;
      };
      /* 选定即写一条学校通知（备注先填后选；改选时输入为空则保留旧备注） */
      sheet.querySelectorAll('#dpPills button').forEach(btn => btn.onclick = () => {
        const w = +btn.dataset.w;
        const d2 = ttCal();
        const old = d2.notice[dateStr];
        const note = sheet.querySelector('#dpNote').value.trim() || (old && old.note) || '';
        d2.notice[dateStr] = { asWeekday: w, note, at: Date.now() };
        if (!ttCalSave(d2)) return;
        closeSheet(); draw();
        toast(`已按${WEEKDAY_CN[w]}课表上课`);
      });
      sheet.querySelector('#dpMinus').onclick = () => { if (days > 1) days--; sheet.querySelector('#dpDays').textContent = days + ' 天'; };
      sheet.querySelector('#dpPlus').onclick = () => { if (days < 14) days++; sheet.querySelector('#dpDays').textContent = days + ' 天'; };
      sheet.querySelector('#dpRestSave').onclick = () => {
        const nm = sheet.querySelector('#dpName').value.trim() || '假期';
        const d2 = ttCal();
        for (let i = 0; i < days; i++) d2.rest[addDays(dateStr, i)] = { name: nm };
        if (!ttCalSave(d2)) return;
        closeSheet(); draw();
        toast(`已标记${days > 1 ? days + ' 天' : ''}为${nm}`);
      };
      const reset = sheet.querySelector('#dpReset');
      if (reset) reset.onclick = () => {
        const d2 = ttCal();
        delete d2.rest[dateStr];
        delete d2.notice[dateStr];
        if (!ttCalSave(d2)) return;
        closeSheet(); draw();
        toast('已恢复默认');
      };
    }

    /* 教务刷新后的本地调整核对：synced（教务已同步，可删）/ stale（原记录已变）。
     * 永不自动修改，只在此由用户裁决 */
    function openAdjustReview() {
      const sem = state.meta.semesters.find(s => s.id === state.semId);
      const health = ttAdjustHealth(state.table, sem.startDate);
      const items = health.synced.map(m => ({ k: 'synced', m }))
        .concat(health.stale.map(m => ({ k: 'stale', m })));
      if (!items.length) { toast('所有本地调整均有效'); return; }
      /* 匹配谓词与数据同源（同一棵 ttNotes 树）：跨树按引用删除永远 miss */
      const matchMove = (x, d) => x.lessonId === d.lessonId
        && +x.startTime === +d.startTime && ttSameDay(d, x);
      const matchCancel = (x, d) => ttCancelled(d,x);
      const sheet = openSheet(`
        <div class="sheet-title">本地调课核对</div>
        <div class="sheet-sub">教务课表更新后以下调整需确认（不会自动修改）</div>
        ${items.map((it, i) => `
          <div class="info-rows" style="margin-top:10px">
            <div class="info-row"><span class="ik" style="color:${it.k === 'synced' ? 'var(--ios-blue)' : 'var(--warm-deep)'}">${it.k === 'synced' ? '已同步' : '已失效'}</span>
              <span class="iv">${escHtml(lessonName(it.m.lessonId))}：${it.k === 'synced'
                ? '教务已做同样调整，本地记录可删除'
                : (it.m._k === 'move'
                  ? `教务原记录（${WEEKDAY_CN[it.m.weekday] || ''} ${hhmm(it.m.startTime)}）已变化`
                  : '该课在教务已不存在')}</span></div>
          </div>
          <div style="display:flex;gap:8px;margin-top:8px">
            <button class="btn ghost" data-i="${i}" data-act="del" style="flex:1;margin-top:0">删除本地记录</button>
            ${it.k === 'stale' ? `<button class="btn ghost" data-i="${i}" data-act="keep" style="flex:1;margin-top:0">保留调整</button>` : ''}
          </div>`).join('')}
        <button class="btn ghost" style="margin-top:14px" onclick="document.querySelector('.sheet-mask').click()">关闭</button>`);
      sheet.querySelectorAll('button[data-act]').forEach(btn => btn.onclick = () => {
        const it = items[+btn.dataset.i];
        const d2 = ttNotes();
        if (it.m._k === 'move') {
          if (btn.dataset.act === 'del') d2.adjust.moves = d2.adjust.moves.filter(x => !matchMove(x, it.m));
          else { const hit = d2.adjust.moves.find(x => matchMove(x, it.m)); if (hit) hit.keep = true; }
        } else {
          if (btn.dataset.act === 'del') d2.adjust.cancels = d2.adjust.cancels.filter(x => !matchCancel(x, it.m));
          else { const hit = d2.adjust.cancels.find(x => matchCancel(x, it.m)); if (hit) hit.keep = true; }
        }
        if (!ttNotesSave(d2)) return;
        draw();
        closeSheet();
        openAdjustReview();   // 刷新列表
      });
    }

    function showExamSheet(x) {
      const ex = x.ex;
      const place = examPlace(ex);
      const examKey = `${x.tm.date}|${x.tm.start}-${x.tm.end}`;
      const noteText = ttNotes().exam[examKey] || '';
      openSheet(`
        <div class="sheet-title">${escHtml(ex.name)}</div>
        <div class="sheet-sub">考试安排</div>
        <div class="info-rows" style="margin-top:4px">
          <div class="info-row"><span class="ik">时间</span><span class="iv">${escHtml(ex.time)}</span></div>
          <div class="info-row"><span class="ik">日期</span><span class="iv">${escHtml(x.tm.date)} · 第 ${state.week} 周</span></div>
          ${place ? `<button class="info-row contact-copy" id="nbCopyExam"><span class="ik">考场</span><span class="iv">${escHtml(place)}</span>${I.copy}</button>` : ''}
        </div>
        <div class="section-title">注释</div>
        <div class="info-rows">
          <div class="info-row clickable" id="nbExam"><span class="ik">本场考试</span><span class="iv">${noteText ? escHtml(noteText) : '添加'}</span></div>
        </div>
        <button class="btn ghost" style="margin-top:14px" onclick="document.querySelector('.sheet-mask').click()">关闭</button>`);
      const sheet = document.querySelector('#sheetRoot .sheet');
      const copyExam = sheet.querySelector('#nbCopyExam');
      if (copyExam) copyExam.onclick = ()=>copyText(place);
      sheet.querySelector('#nbExam').onclick = () => openNoteEditor('考试注释',
        noteText, v => { const d2 = ttNotes(); if (v) d2.exam[examKey] = v; else delete d2.exam[examKey]; if (!ttNotesSave(d2)) return false; draw(); });
    }

    /* 注释编辑弹层：text 为空时无删除按钮；保存回调收到 trim 后的文本（空串 = 删除） */
    function openNoteEditor(title, text, onSave) {
      const sheet = openSheet(`
        <div class="sheet-title">${escHtml(title)}</div>
        <textarea class="ios-input" id="neText" style="height:110px;resize:none;padding:12px;margin-top:12px" placeholder="输入注释…">${escHtml(text || '')}</textarea>
        <button class="btn primary" id="neSave" style="margin-top:12px">保存</button>
        ${text ? `<button class="btn ghost" id="neDel" style="margin-top:10px;color:var(--danger)">删除注释</button>` : ''}
        <button class="btn ghost" style="margin-top:10px" onclick="document.querySelector('.sheet-mask').click()">取消</button>`);
      sheet.querySelector('#neSave').onclick = () => { if (onSave(sheet.querySelector('#neText').value.trim()) !== false) closeSheet(); };
      const del = sheet.querySelector('#neDel');
      if (del) del.onclick = () => { if (onSave('') !== false) closeSheet(); };
    }

  }

  /* 日程编辑/新建：preset = {date,start,end}（来自点击的空白格），existing = 编辑已有 */
  // 每次安排都存为独立日程，搜索和小组件沿用现有读取路径。
  function repeatPlanner(panel,ev,dateInput) {
    const until=panel.querySelector('#evUntil'), step=panel.querySelector('select');
    const days=Array.from(panel.querySelectorAll('[data-day]'));
    const status=panel.querySelector('[role=status]'), list=panel.querySelector('.repeat-dates');
    const skipped=new Set();
    let cacheKey='', calendar=[];
    function selected() {
      return panel.open ? Array.from(list.querySelectorAll('input:checked'),b=>b.value) : [dateInput.value];
    }
    function count() {
      const n=list.querySelectorAll('input:checked[data-conflict]').length;
      status.textContent='已选 '+selected().length+' 次'+(n?' · '+n+' 次冲突':'');
    }
    function refresh() {
      panel.closest('.sheet').querySelector('#evOverlap').hidden=panel.open && ev.end>ev.start;
      if (!panel.open) return;
      const start=dateInput.value, top=list.scrollTop;
      list.replaceChildren();
      if (!start || !dateInput.validity.valid || !until.value || !until.validity.valid) {
        status.textContent='请选择有效的起止日期';
        return;
      }
      const length=1+Math.round((Date.parse(until.value)-Date.parse(start))/DAY_MS);
      if (length>182) { status.textContent='每次最多安排 26 周'; return; }
      const key=start+'|'+until.value;
      if (cacheKey!==key) {
        calendar=scheduleDays(start,length);
        cacheKey=key;
      }
      const offset=ttWeekday(start)-1;
      list.innerHTML=calendar.map(({date,wk,courses,holiday},i)=>{
        if (Math.floor((i+offset)/7)%Number(step.value) ||
            days[(offset+i)%7].getAttribute('aria-pressed')!=='true') return '';
        const clash=courses.find(c=>c.t!=='stop' && ev.start<c.e && ev.end>c.s);
        const hint=[holiday?.label,clash && '冲突 · '+clash.n].filter(Boolean).join(' · ');
        return `<label><input type="checkbox" value="${date}" ${skipped.has(date)?'':'checked'} ${clash?'data-conflict':''}>
          ${date.slice(5)} ${wk}<small>${escHtml(hint)}</small></label>`;
      }).join('');
      list.scrollTop=top;
      count();
    }
    function reset() {
      if (!dateInput.value || !dateInput.validity.valid) return refresh();
      skipped.clear();
      until.min=dateInput.value;
      if (!until.value || until.value<dateInput.value) {
        const last=addDays(dateInput.value,27);
        until.value=last<'2101' ? last : '2100-12-31';
      }
      days.forEach(b=>b.setAttribute('aria-pressed',+b.dataset.day===ttWeekday(dateInput.value)));
      refresh();
    }
    days.forEach(b=>b.onclick=()=>{
      b.setAttribute('aria-pressed',b.getAttribute('aria-pressed')!=='true');
      refresh();
    });
    list.onchange=({target})=>{
      if (target.checked) skipped.delete(target.value);
      else skipped.add(target.value);
      count();
    };
    panel.ontoggle=until.onchange=step.onchange=refresh;
    dateInput.addEventListener('change',reset);
    reset();
    return {refresh,selected};
  }
  function openEventEditor(preset, existing, draw) {
    const isNew = !existing;
    const ev = existing ? {...existing} : Object.assign({ id: 'ev' + Date.now(), title: '', note: '' }, preset);
    const sheet = openSheet(`
      <div class="sheet-title">${isNew ? '新建日程' : '编辑日程'}</div>
      <div class="info-rows" style="margin-top:4px">
        <div class="info-row"><span class="ik">日期</span><input id="evDate" type="date" min="1900-01-01" max="2100-12-31" aria-label="日程日期" value="${escHtml(ev.date)}"></div>
      </div>
      <input class="ios-input" id="evTitle" style="margin-top:12px" maxlength="30" aria-label="日程标题" placeholder="日程标题" value="${escHtml(ev.title)}">
      <div class="seg" id="evEndSel" style="margin:12px 0 0">
        <button class="seg-item active" data-value="start">开始 ${hhmm(+ev.start)}</button>
        <button class="seg-item" data-value="end">结束 ${hhmm(+ev.end)}</button>
      </div>
      <div id="evWheel"></div>
      <div class="duration-options">${[30,45,60,90].map(n=>`<button data-min="${n}">${n} 分钟</button>`).join('')}</div>
      <div id="evOverlap" role="status"></div>
      <textarea class="ios-input" id="evNote" aria-label="备注" placeholder="地点或备注">${escHtml(ev.note || '')}</textarea>
      ${isNew ? `<details id="evRepeat">
        <summary>重复安排</summary>
        <div class="repeat-range"><select aria-label="重复频率"><option value="1">每周</option><option value="2">隔周</option></select>
          <label>至 <input type="date" id="evUntil" max="2100-12-31"></label></div>
        <div class="plan-choices">${WEEKDAY_CN.slice(1).map((d,i)=>`<button data-day="${i+1}" aria-label="${d}">${d.slice(1)}</button>`).join('')}</div>
        <div role="status"></div><div class="repeat-dates"></div>
      </details>` : ev.series ? `<label class="task-time">应用范围<select id="evScope">
        <option value="one">仅本次</option><option value="future">本次及以后</option><option value="all">整组</option>
      </select></label>` : ''}
      <button class="btn primary" id="evSave" style="margin-top:12px">${isNew ? '创建' : '保存'}</button>
      ${isNew ? '' : `<div class="event-actions"><button id="evCopy">${I.copy} 复制日程</button>
        <button id="evDel">${I.trash} 删除</button></div>`}`);
    let checkDate, others;
    const dateInput = sheet.querySelector('#evDate');
    const plan=isNew ? repeatPlanner(sheet.querySelector('#evRepeat'),ev,dateInput) : null;
    const scope=sheet.querySelector('#evScope');
    if (scope) scope.onchange=()=>{
      dateInput.disabled=scope.value!=='one';
      if (dateInput.disabled) dateInput.value=ev.date;
      updateEventInfo();
    };
    const inScope=x=>x.id===ev.id || (scope && scope.value!=='one' && x.series===ev.series &&
      (scope.value==='all' || x.date>=ev.date));
    function updateEventInfo() {
      plan?.refresh();
      if (checkDate !== dateInput.value) {
        checkDate = dateInput.value;
        others = checkDate && dateInput.validity.valid ? scheduleDays(checkDate,1)[0].courses.filter(c=>c.id!==ev.id && c.t!=='stop') : [];
      }
      const conflict = others.find(c=>c.s<ev.end && c.e>ev.start);
      sheet.querySelector('#evOverlap').textContent = ev.end<=ev.start ? '结束时间需晚于开始时间' :
        conflict ? '时间重叠 · '+conflict.n : '';
      sheet.querySelectorAll('[data-min]').forEach(btn=>{
        const end = ttAddMin(ev.start,+btn.dataset.min);
        btn.disabled = end>2359;
        btn.setAttribute('aria-pressed',end===ev.end);
      });
    }
    dateInput.onchange = updateEventInfo;
    /* 自绘时间滚轮：编辑"开始/结束"中当前选中的那个；滚动即回写并刷新 seg 标签 */
    const markSeg = () => {
      sheet.querySelector('#evEndSel [data-value="start"]').textContent = '开始 ' + hhmm(ev.start);
      sheet.querySelector('#evEndSel [data-value="end"]').textContent = '结束 ' + hhmm(ev.end);
    };
    let editing = 'start';
    const wheel = timeWheel(ev.start, v => {
      if (editing === 'start') {
        const minutes = n => Math.floor(n/100)*60+n%100;
        const duration = minutes(ev.end)-minutes(ev.start);
        ev.start = v;
        ev.end = Math.min(2359,ttAddMin(v,Math.max(1,duration)));
      } else ev.end = v;
      updateEventInfo();
      markSeg();
    });
    sheet.querySelector('#evWheel').appendChild(wheel.el);
    wheel.set(ev.start);   /* 挂载后再定位（滚动初值） */
    setupSeg(sheet,v=>{wheel.commit(); editing=v; wheel.set(ev[v]);});
    sheet.querySelectorAll('[data-min]').forEach(btn=>btn.onclick=()=>{
      wheel.commit();
      const end = ttAddMin(ev.start,+btn.dataset.min);
      if (end>2359) return;
      ev.end = end;
      if (editing==='end') wheel.set(end);
      markSeg();
      updateEventInfo();
    });
    updateEventInfo();
    const readEv = () => ({
      id: ev.id, date: sheet.querySelector('#evDate').value, start: ev.start, end: ev.end,
      title: sheet.querySelector('#evTitle').value.trim(),
      note: sheet.querySelector('#evNote').value.trim()
    });
    const copy = sheet.querySelector('#evCopy');
    if (copy) copy.onclick = () => {
      wheel.commit();
      const {id,...draft} = readEv();
      if (!draft.date || !dateInput.validity.valid) return toast('请选择日期',false);
      openEventEditor({...draft,date:addDays(draft.date,1)},null,draw);
    };
    sheet.querySelector('#evSave').onclick = () => {
      wheel.commit();
      const ne = readEv();
      if (!ne.date || !dateInput.validity.valid) return toast('请选择日期',false);
      if (!ne.title) { toast('请填写日程标题', false); return; }
      if (ne.end <= ne.start) { toast('结束时间需晚于开始时间', false); return; }
      const d2 = ttNotes();
      if (isNew) {
        plan.refresh();
        const dates=plan.selected();
        if (!dates.length) return toast('请选择要创建的日期',false);
        if (dates.length===1) d2.events.push({...ne,date:dates[0]});
        else dates.forEach((date,i)=>d2.events.push({...ne,date,id:ne.id+'-'+i,series:ne.id}));
        ne.date=dates[0];
      } else {
        const changes={};
        for (const k of ['title','note','start','end']) if (existing[k]!==ne[k]) changes[k]=ne[k];
        if (scope && scope.value!=='one' && d2.events.some(x=>inScope(x) && (changes.end??x.end)<=(changes.start??x.start)))
          return toast('部分日程结束时间过早，请调整时间',false);
        d2.events=d2.events.map(x=>x.id===ne.id ? {...x,...ne} : inScope(x) ? {...x,...changes} : x);
      }
      if (!ttNotesSave(d2)) return;
      agendaDate = ne.date;
      closeSheet();
      draw(ne.date);
    };
    const del = sheet.querySelector('#evDel');
    if (del) del.onclick = () => confirmAction('删除日程',escHtml(ev.title)+(scope?' · '+ttNotes().events.filter(inScope).length+' 次':''),() => {
      const d2 = ttNotes();
      d2.events = d2.events.filter(x => !inScope(x));
      if (!ttNotesSave(d2)) return;
      closeSheet();
      draw();
    });
  }
  function hhmm(v) {
    return String(Math.floor(v / 100)).padStart(2, '0') + ':' + String(v % 100).padStart(2, '0');
  }
  /* hhmm 数字 + 分钟（跨小时进位）；节次结束时间未知时按 45 分钟/小节推算 */
  function ttAddMin(v, min) {
    let h = Math.floor(v / 100), m = v % 100 + min;
    h += Math.floor(m / 60); m %= 60;
    return h * 100 + m;
  }
  function fmtTs(ts) {
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, '0');
    return fmtDate(d) === fmtDate(new Date())
      ? `${pad(d.getHours())}:${pad(d.getMinutes())}`
      : `${d.getMonth() + 1}-${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  /* ---------- 成绩单 ---------- */
  async function renderGrades(p) {
    GradeChanges.cancel();
    lastGradeList=null;
    const focusChanges=showGradeChanges;
    showGradeChanges=false;
    p.innerHTML = `<div class="empty-hint" style="padding:30px 0 10px">正在获取成绩…</div>`;
    const generation = p.generation = (p.generation||0)+1;
    const active = () => currentTab==='grades' && p.generation===generation;
    let gs;
    try { gs = await WebVpn.E5.gradeSemesters(); if (!active()) return; }
    catch (e) {
      if (!active()) return;
      p.innerHTML = `<div class="empty-hint">${I.warn}<br>${escHtml(e.message || '成绩获取失败')}</div>
        <button class="btn ghost">重试</button>`;
      p.querySelector('button').onclick=()=>renderGrades(p);
      return;
    }
    if (!gs.semesters.length) {
      p.innerHTML = `<div class="empty-hint">${I.doc}<br>暂无已出分的学期</div>`;
      return;
    }
    const state = { semId: gs.semesters[0].id };

    function gradeColor(g) {
      if (g == null) return 'var(--ios-label3)';
      if (/^[0-9.]+$/.test(g)) {
        const v = parseFloat(g);
        return v >= 80 ? 'var(--light-deep)' : v >= 60 ? 'var(--ac-deep)' : 'var(--danger-soft-text)';
      }
      return 'var(--ios-blue)';   // 优/良/中/及格 等文字等级
    }

    const owner=st().settings.webvpnUser;
    async function draw(onlyUpdates=false) {
      lastGradeList=null;
      const sem = gs.semesters.find(s => s.id === state.semId);
      p.innerHTML = `
        <button class="btn ghost" id="gdSem" style="width:100%;font-size:0.9375rem;margin-bottom:12px">${escHtml(sem.nameZh || sem.nameEn)} ▾</button>
        <div id="gdBody">${skeletonHtml(4)}</div>`;
      p.querySelector('#gdSem').onclick = () => {
        portalPicker('选择学期',
          gs.semesters.map(s => ({ name: s.nameZh || s.nameEn, id: s.id })),
          it => { state.semId = it.id; draw(false); });
      };
      const body = p.querySelector('#gdBody');
      try {
        const { list, stat } = await WebVpn.E5.gradeSheet(gs.dataId, sem.id);
        if (!active() || !body.isConnected) return;
        if (owner!==st().settings.webvpnUser) return renderGrades(p);
        gradeOwner=owner;
        lastGradeList = list;
        const latest=sem===gs.semesters[0];
        const changes=GradeChanges.record(gs.dataId,sem.id,list,latest);
        const updated=changes.filter(Boolean).length;
        const previous=gs.semesters[gs.semesters.indexOf(sem)+1];
        const names=new Map();
        for (const c of list) names.set(c.name,(names.get(c.name)||0)+1);
        const nameOf=c=>names.get(c.name)>1 && (c.clazz || c.code)
          ? c.name+' · '+(c.clazz ? '教学班 '+c.clazz : c.code) : c.name;
        const metrics={avg:'加权均分',gpa:'平均绩点',credits:'总学分'};
        body.innerHTML = `
          <div class="grade-actions">
            <button class="text-link" id="gradeRefresh">刷新成绩</button>
            ${latest && owner ? `<label><input id="gradeWatch" type="checkbox" ${GradeChanges.enabled()?'checked':''}>首页查新</label>` : ''}
            ${previous && !stat.count ? '<button class="text-link" id="gradePrevious">查看上学期</button>' : ''}
          </div>
          ${updated ? `<div class="grade-actions grade-notice">
            <button id="gradeChanged" aria-pressed="false">${updated} 门有更新 · 只看更新</button>
            <button id="gradeRead">标为已读</button></div>` : ''}
          <div class="stat-row" style="margin:0 0 12px">
            ${Object.entries(metrics).map(([key,name])=>`<button class="stat-cell" data-metric="${key}">
              <span class="sc-num">${stat[key]??'—'}${key==='credits'?'<small>分</small>':''}</span>
              <span class="sc-label">${name} ›</span></button>`).join('')}
          </div>
          ${list.length > 1 ? `<div class="srch-bar">${I.search.replace('<svg','<svg width="18" height="18"')}
            <input type="search" id="gradeQuery" placeholder="课程名称或代码" aria-label="筛选课程">
            <select id="gradeOrder" aria-label="成绩排序"><option value="default">默认排序</option>
              <option value="grade">成绩从高到低</option><option value="low">成绩从低到高</option><option value="credit">学分从高到低</option></select></div>` : ''}
          ${stat.pending ? `<div id="gradeStatus" class="seg">
            <button class="seg-item active" data-value="all">全部 ${list.length}</button>
            <button class="seg-item" data-value="graded">已出分 ${list.length-stat.pending}</button>
            <button class="seg-item" data-value="pending">未出分 ${stat.pending}</button></div>` : ''}
          ${!list.length ? '<div class="empty-hint">本学期暂无成绩</div>' : ''}
          <div class="group">${list.map((c, i) => `
            <div class="group-row clickable" data-i="${i}">
              <div class="row-main">
                <div class="row-title" style="font-size:0.90625rem">${escHtml(nameOf(c))}${changes[i]?`<small class="grade-mark">${changes[i]}</small>`:''}</div>
                <div class="row-sub">${c.credit ? '学分 ' + c.credit : '学分—'}${!c.pending && c.hasGp ? ' · 绩点 ' + c.gp : ''}${c.pending ? ' · 成绩未出' : ''}</div>
              </div>
              <div class="row-value strong" style="font-size:1.1875rem;color:${gradeColor(c.grade)}">${c.grade != null ? escHtml(c.grade) : '—'}</div>
            </div>`).join('')}</div>
          <div class="empty-hint" id="gradeEmpty" hidden>没有匹配的课程</div>`;
        body.querySelector('#gradeRefresh').onclick=()=>draw();
        body.querySelectorAll('[data-metric]').forEach(btn=>btn.onclick=()=>{
          const key=btn.dataset.metric;
          const included=[], excluded=[];
          for (const c of list) {
            const reason=WebVpn.E5.gradeExclusion(c,key);
            const factor=key==='avg' ? c.grade : c.gp;
            const detail=reason || (key==='credits' ? c.credit+' 学分' : factor+' × '+c.credit+' 学分');
            (reason ? excluded : included).push(`<div class="info-row">
              <span class="ik">${escHtml(nameOf(c))}</span><span class="iv">${escHtml(detail)}</span></div>`);
          }
          const section=(title,rows)=>rows.length ? `<div class="section-title">${title} · ${rows.length} 门</div>
            <div class="info-rows">${rows.join('')}</div>` : '';
          const rule=key==='credits' ? '已出分课程学分之和，含未通过课程' :
            '各门'+(key==='avg'?'成绩':'绩点')+'与学分相乘后求和，除以计入的学分之和';
          openSheet(`<div class="sheet-title">${metrics[key]} · ${stat[key]??'—'}</div>
            <div class="sheet-sub">${rule}</div>${section('已计入',included)}${section('未计入',excluded)}`);
        });
        const watch=body.querySelector('#gradeWatch');
        if (watch) watch.onchange=()=>{
          if (!GradeChanges.setWatch(watch.checked)) {
            watch.checked=!watch.checked;
            toast('设置未保存，请检查本机存储',false);
          } else if (watch.checked) toast('首页每 30 分钟检查最新学期，仅显示变化数量');
        };
        const prev=body.querySelector('#gradePrevious');
        if (prev) prev.onclick=()=>{state.semId=previous.id; draw();};
        const rows = [...body.querySelectorAll('[data-i]')];
        rows.forEach(el => el.onclick = () => showDetail(list[+el.dataset.i]));
        if (rows.length) {
          const group = body.querySelector('.group');
          const query = body.querySelector('#gradeQuery'), order = body.querySelector('#gradeOrder');
          const changed=body.querySelector('#gradeChanged');
          const filter = () => {
            const text = query?.value.trim().toLowerCase() || '';
            const status = body.querySelector('#gradeStatus .active')?.dataset.value;
            const sort = order?.value || 'default';
            const matched = rows.filter(el => {
              if (changed?.getAttribute('aria-pressed')==='true' && !changes[+el.dataset.i]) return false;
              const c = list[+el.dataset.i];
              if (status==='graded' && c.pending || status==='pending' && !c.pending) return false;
              return [c.name,c.code].some(s => String(s || '').toLowerCase().includes(text));
            });
            const score = el => {
              const v = list[+el.dataset.i][sort==='low'?'grade':sort];
              return v!=null && Number.isFinite(+v) ? (sort==='low'?-v:+v) : -Infinity;
            };
            if (sort !== 'default') matched.sort((a,b) => score(b)-score(a));
            group.replaceChildren(...matched);
            body.querySelector('#gradeEmpty').hidden = !!matched.length;
          };
          if (query) query.oninput = order.onchange = filter;
          setupSeg(body,filter);
          if (changed) {
            changed.onclick=()=>{
              const pressed=changed.getAttribute('aria-pressed')!=='true';
              changed.setAttribute('aria-pressed',pressed);
              changed.textContent=updated+' 门有更新 · '+(pressed?'显示全部':'只看更新');
              filter();
            };
            if (onlyUpdates) changed.click();
            body.querySelector('#gradeRead').onclick=()=>{
              if (owner!==st().settings.webvpnUser || !GradeChanges.acknowledge(gs.dataId,sem.id))
                return toast('未能保存已读状态',false);
              changed.setAttribute('aria-pressed','false');
              changed.parentElement.remove();
              rows.forEach(row=>row.querySelector('.grade-mark')?.remove());
              filter();
            };
          }
        }
      } catch (e) {
        if (!active() || !body.isConnected) return;
        p.querySelector('#gdBody').innerHTML =
          `<div class="empty-hint">${I.warn}<br>${escHtml(e.message || '加载失败')}</div>
          <button class="btn ghost">重试</button>`;
        body.querySelector('button').onclick = () => draw(false);
      }
    }

    function showDetail(c) {
      const parts = [];
      const re = /([^:：]+)[:：]([0-9.]+)/g;
      let m;
      while ((m = re.exec(c.detail || ''))) parts.push({ k: m[1], v: m[2] });
      openSheet(`
        <div class="sheet-title">${escHtml(c.name)}</div>
        <div class="sheet-sub">教学班 ${escHtml(c.clazz || '—')} · 课程代码 ${escHtml(c.code || '—')}</div>
        <div class="info-rows" style="margin-top:4px">
          <div class="info-row"><span class="ik">总评成绩</span><span class="iv" style="font-weight:700;color:${gradeColor(c.grade)}">${c.grade != null ? escHtml(c.grade) : '未出'}</span></div>
          <div class="info-row"><span class="ik">学分 / 绩点</span><span class="iv">${c.credit || '—'} / ${!c.pending && c.hasGp ? c.gp : '—'}</span></div>
        </div>
        ${parts.length ? `<div class="section-title">成绩构成</div>
        <div class="info-rows">${parts.map(pt => `
          <div class="info-row"><span class="ik">${escHtml(pt.k)}</span><span class="iv">${escHtml(pt.v)}</span></div>`).join('')}
        </div>` : (c.detail ? `<div class="sheet-sub" style="margin-top:8px">${escHtml(c.detail)}</div>` : '')}
        <button class="btn ghost" style="margin-top:14px" onclick="document.querySelector('.sheet-mask').click()">关闭</button>`);
    }

    draw(focusChanges);
  }

  /* ---------- 考试安排 ---------- */
  function examEntries(list,today,time) {
    return list.map(ex=>{
      const tm = ttParseExamTime(ex.time);
      const days = tm && (Date.parse(tm.date)-Date.parse(today))/86400000;
      return {ex,tm,days,ended:!!tm && (days<0 || (days===0 && tm.end<=time))};
    }).sort((a,b)=>(a.days??Infinity)-(b.days??Infinity) || (a.tm?.start||0)-(b.tm?.start||0));
  }
  async function renderExams(p, retryLogin = false) {
    const cached = WebVpn.E5.cachedExams();
    function draw(list, status) {
      const today = fmtDate(new Date());
      const now = new Date();
      const entries = examEntries(list,today,now.getHours()*100+now.getMinutes());
      const upcoming = entries.filter(x=>!x.ended), past = entries.filter(x=>x.ended);
      const daysByDate = new Map();
      const rows = entries => entries.map(({ex,tm}) => {
        const place = examPlace(ex);
        if (tm && !daysByDate.has(tm.date)) daysByDate.set(tm.date,scheduleDays(tm.date,1)[0]);
        const clash = tm && daysByDate.get(tm.date).courses.some(c=>
          c.t==='exam' && c.n===ex.name+'（考试）' && c.s===tm.start && c.conflict);
        const days = tm && (Date.parse(tm.date)-Date.parse(today)) / 86400000;
        const when = !tm ? '' : days === 0 ? '今天' : days === 1 ? '明天' : days > 0 ? days + ' 天后' : tm.date.slice(5);
        return `<button class="exam-line" ${tm ? `data-exam="${tm.date}"` : 'disabled'}>
          <b>${escHtml(ex.name)}</b><strong>${clash?'时间重叠 · ':''}${when}</strong>
          <span>${escHtml(ex.time)}</span><span>${escHtml(place)}</span>
        </button>`;
      }).join('');
      p.innerHTML = `
        ${status ? `<div class="exam-status">${escHtml(status)} ${status !== '更新中…' ? '<button class="text-link" id="examRetry">重试</button>' : ''}</div>` : ''}
        ${upcoming.length ? `<div class="group">${rows(upcoming)}</div>` : ''}
        ${past.length ? `<details class="exam-past" ${upcoming.length ? '' : 'open'}><summary>已结束 · ${past.length}</summary>
         <div class="group">${rows(past.reverse())}</div></details>` : ''}
        ${!list.length && !status ? `<div class="empty-hint">${I.doc}<br>暂无考试安排</div>` : ''}`;
      p.querySelectorAll('[data-exam]').forEach(b => b.onclick = () => {
        openAgenda(b.dataset.exam);
      });
    }
    draw(cached || [],'更新中…');
    const marker = p.firstElementChild;
    try {
      const list = await WebVpn.E5.exams({quiet:!!cached?.length && !retryLogin});
      if (marker.isConnected) draw(list);
      ttWidgetPush();
    } catch (e) {
      if (!marker.isConnected) return;
      draw(cached || [],cached?.length ? '本地缓存' : '考试安排暂不可用');
      p.querySelector('#examRetry').onclick = () => renderExams(p,true);
    }
  }

  function renderLib(p) {
    p.innerHTML = `<div class="group">
      ${menuRow('libBorrow','book','我的借阅','续借')}
      ${menuRow('libHome','search','图书馆门户','馆藏检索')}
    </div>`;
    p.querySelector('#libBorrow').onclick = () => openWebVpnPage('我的借阅',WebVpn.LIB.myBorrow());
    p.querySelector('#libHome').onclick = () => openWebVpnPage('图书馆门户',WebVpn.LIB.home());
  }

  /* ---------- 学工桌面及各内置子页已拆分至 js/xg.js 与 js/xg-ui.js ---------- */

  /* ---------- 安卓物理返回键 ----------
   * MainActivity.onBackPressed 调用本函数决定去向：
   *   有弹层/内嵌页 -> 逐层关闭；在子页 -> 退回上一级（与左上角"‹ 返回"同路）；
   *   已在根页面 -> 返回 false，由原生 finish 退出应用。
   * 返回值经 !! 确保为布尔，PC 端无物理返回键，此函数不会被调用 */
  window.HXBack = function () {
    if (window.YktUI && YktUI.closeLightbox()) return true;
    const picker = $('#sheetRoot .sheet:not([inert]) #accPick .pick-back');
    if (picker) { picker.click(); return true; }
    if ($('#sheetRoot .sheet:not([inert])')) { closeSheet(); return true; }
    const emb = $('.embed-view.show');
    if (emb) {
      emb.classList.remove('show');
      setTimeout(() => emb.remove(), 340);
      return true;
    }
    if (currentTab === 'onboarding' && !trail.length && !st().settings.onboardingDone) {
      return false;
    }
    if (trail.length || !isRoot(currentTab)) {
      navigateBack();
      return true;
    }
    return false;
  };

  /* ---------- 外观主题 ----------
   * settings.theme = auto(默认) | light | dark；auto 跟随系统并监听变化。
   * CSS 变量层在 app.css 的 html[data-theme="dark"]，切换后重绘当前页（图表 canvas 需重画） */
  function applyTheme() {
    const iconStyle = document.documentElement.dataset.iconStyle;
    const dark = Appearance.apply();
    if (iconStyle !== document.documentElement.dataset.iconStyle && $('#tabbar .rail-services')) renderRail();
    /* APK 内（edge-to-edge）：注入真实系统栏高度覆盖 CSS 默认值，
     * 状态栏图标明暗随主题切换（浅色主题→深色图标） */
    if (window.HXNative && HXNative.statusBarCss) {
      try {
        const st = +HXNative.statusBarCss(), sb = +HXNative.navBarCss();
        if (st > 0) document.documentElement.style.setProperty('--safe-top', st + 'px');
        if (sb > 0) document.documentElement.style.setProperty('--safe-inset-b', sb + 'px');
        HXNative.setStatusBarIcons(!dark);
      } catch (e) { /* 原生桥未就绪时用 CSS 默认值 */ }
    }
    $('.page.active canvas.chart')?.chartInstance?.draw();
  }
  try {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onSysTheme = () => {
      if ((Store.state.settings.theme || 'auto') !== 'auto') return;
      applyTheme();
      $('.page.active canvas.chart')?.chartInstance?.draw();
    };
    mq.addEventListener ? mq.addEventListener('change', onSysTheme) : mq.addListener(onSysTheme);
  } catch (e) { /* 老内核无此 API */ }

  // 跨分钟更新下一项，避免后台恢复后仍显示已结束的课程；同步校验洗衣倒计时到期。
  let homeMinute = Math.floor(Date.now()/60000);
  function updateDay() {
    if (!document.hidden) syncWasherTick();
    const now = Math.floor(Date.now()/60000);
    if (now === homeMinute || document.hidden || $('#sheetRoot .sheet')) return;
    const lastDate = fmtDate(new Date(homeMinute*60000));
    homeMinute = now;
    if (currentTab==='tasks' && readTasks().some(t=>t.due)) renderTasks($('#page-tasks'));
    if (currentTab === 'agenda' && !document.activeElement.matches('input,textarea')) {
      if (agendaDate === lastDate) agendaDate = fmtDate(new Date());
      renderAgenda($('#page-agenda'));
    }
    if (currentTab === 'home' && !document.activeElement.matches('input,textarea')) renderHome($('#page-home'),{auto:false});
  }
  setInterval(updateDay,15000);
  document.addEventListener('visibilitychange',updateDay);

  /* ---------- 统一深链分发（支持冷启动 hash 与 Android 热启动 onNewIntent） ---------- */
  function openDeepLink(raw, cold = false) {
    const link = String(raw || '').replace(/^#/, '').trim();
    if (!cold && $('#sheetRoot .sheet:not([inert])')) closeSheet();
    if (!link) {
      if (cold && !st().settings.onboardingDone && window.OnboardingUI) {
        switchTab('onboarding', false, false, true);
        return;
      }
      switchTab('home', !cold, false, true);
      return;
    }
    if (link === 'washeruse') {
      switchTab(cold ? 'home' : 'washer', !cold, false, true);
      setTimeout(() => openWasherScanSheet(), cold ? 400 : 120);
      return;
    }
    if (link.startsWith('washerdev=')) {
      let no;
      try { no = decodeURIComponent(link.slice(10)); } catch { toast('设备号无效', false); return; }
      if (cold) switchTab('home');
      if (no) setTimeout(() => openWasherDeviceSheet({
        qrText: 'https://www.xiaolianhb.com/ad/' + no, deviceNo: no, tag: 'ad'
      }), cold ? 400 : 120);
      return;
    }
    if (link.startsWith('recharge:')) {
      const mk = link.slice(9);
      if (mk === 'ac' || mk === 'light') rechargeMeter = mk;
      switchTab('recharge', true, false, true);
      return;
    }
    if ((link === 'cx:works' || link === 'cx:courses' || link === 'cx:notices') && window.CxUI) {
      CxUI.openHubTab(link.slice(3), cxCtx());
      return;
    }
    if (link.startsWith('cxcourse:') && window.CX && window.CxUI) {
      let key = '';
      try { key = decodeURIComponent(link.slice(9)); } catch {}
      const course = key ? CX.findCourseByKey(key) : null;
      if (course) {
        if (cold) switchTab('cx', false, false, true);
        CxUI.openCourse(course, cxCtx(), { tab: 'materials' });
        return;
      }
      switchTab('cx', !cold && currentTab === 'cx', false, true);
      return;
    }
    if (link.startsWith('cxwork:') && window.CX && window.CxUI) {
      let wid = '';
      try { wid = decodeURIComponent(link.slice(7)); } catch {}
      CxUI.openHubTab('works', cxCtx());
      const w = wid ? CX.findWorkById(wid) : null;
      if (w) setTimeout(() => CxUI.openWorkDetailSheet(w, cxCtx()), cold ? 300 : 100);
      return;
    }
    switchTab(link, !cold && currentTab === link, false, true);
  }
  window.HXOpenTab = raw => openDeepLink(raw, false);

  /* ---------- 启动 ---------- */
  applyTheme();
  if (window.HXNative) document.body.classList.add('native');   // APK 内隐藏模拟状态栏
  renderTabbar();
  openDeepLink(location.hash || '', true);
  ensureWasherTicker();
  /* 桌面小组件（仅 APK）：启动即用缓存课表刷新一帧，不进课表页也能更新 */
  ttWidgetPush();
  if (hasRoom()) {
    // 合并后台快照。仅在首页和用电页请求电表，深链打开其他页面不触发无关的认证请求。
    Store.pullServerSnaps().then(changed => {
      if (changed && currentTab === 'overview') renderOverview($('#page-overview'),false);
      if (changed && currentTab === 'home') renderHome($('#page-home'),{auto:false});
    });
  }
  if (window.HXDesktop) {
    setInterval(() => {
      if (hasRoom() && !document.hidden) Real.sync(true);
    }, 2 * 60 * 60 * 1000);
  }
  window.addEventListener('cx-tasks-updated', () => {
    const current = $('#page-home [data-widget="tasks"]');
    if (current) renderTasks(current);
    const cxCard = $('#page-home [data-widget="cx"]');
    if (cxCard && window.CxUI) CxUI.renderHomeCard(cxCard, { ...cxCtx(), chevr: TT_CHEV_R, onHomeRefresh: () => renderHome($('#page-home'), { auto: false }) });
    const page = $('#page-tasks');
    if (page) renderTasks(page);
    if (currentTab === 'search') renderSearch($('#page-search'));
  });
  window.addEventListener('cx-session', () => {
    if (currentTab === 'cx') setNav('cx');
    if (currentTab === 'me') renderMe($('#page-me'));
    if (currentTab === 'settings') renderSettings($('#page-settings'));
    if (currentTab === 'home') renderHome($('#page-home'), { auto: false });
  });
  window.addEventListener('webvpn-login', () => {
    const vs = $('#page-portal #vpnStatus');
    if (vs && currentTab === 'portal') vs.textContent = '已登录';
  });
  /* 每次启动自动静默恢复统一认证会话并刷新课表与考试缓存（免弹窗，需手动验证码时不打扰） */
  if (window.WebVpn && st().settings.webvpnUser && st().settings.webvpnPwd && !isOnboardingRoute(currentTab)
      && (window.HXNative?.wvRequestAsync || location.protocol !== 'file:')) {
    WebVpn.ensureLogin({ quiet: true }).then(() => prefetchSchedule()).catch(() => {});
  }
  if (window.CX && CX.reconcileLocalTasks) {
    CX.reconcileLocalTasks();
  }
  if (window.CX && CX.scheduleReminders) {
    CX.scheduleReminders();
    if (window.HXDesktop) setInterval(() => { if (!document.hidden) CX.scheduleReminders(); }, 15 * 60 * 1000);
  }
  /* 启动时自动检查新版本（每次冷启动主动向线上核验；已忽略版本仍静默抑制） */
  if (window.AppUpdater && st().settings.autoCheckUpdate !== false) {
    setTimeout(() => {
      AppUpdater.check(APP_VERSION, { silent: true, force: true }).then(res => {
        if (!res?.ok || !res.hasUpdate || res.suppressed) return;
        if (currentTab === 'me') renderMe($('#page-me'));
        if (currentTab === 'settings') renderSettings($('#page-settings'));
        const canPresentSheet = () => !isOnboardingRoute(currentTab) && !$('#sheetRoot .sheet:not([inert])');
        if (window.HXDesktop) {
          if (st().settings.autoCheckUpdate===false || AppUpdater.state.downloading || AppUpdater.state.ready) return;
          if (!isOnboardingRoute(currentTab)) {
            toast(`发现新版本 v${res.version}，正在后台下载`, true, {
              label: '查看', fn: () => UI.openUpdateSheet(res)
            });
          }
          AppUpdater.download(res,ev=>{
            const sheet = $('#sheetRoot .sheet');
            if (sheet?.dataset.upd==='1' && !sheet.inert) UI.openUpdateSheet(res,ev);
            else if (ev.state==='ready') {
              if (canPresentSheet()) UI.openUpdateSheet(res, ev);
              else toast(`退出时更新至 v${res.version}`,true,{
                label:'查看',fn:()=>UI.openUpdateSheet(res)
              });
            } else if (ev.state==='error' && !isOnboardingRoute(currentTab)) {
              toast(`发现新版本 v${res.version}（下载失败）`,false,{
                label:'查看',fn:()=>UI.openUpdateSheet(res)
              });
            }
          });
          return;
        }
        if (canPresentSheet()) {
          UI.openUpdateSheet(res);
        } else {
          toast(`发现新版本 v${res.version}`, true, {
            label: '查看',
            fn: () => UI.openUpdateSheet(res)
          });
        }
      }).catch(() => {});
    }, 1200);
  }
})();
