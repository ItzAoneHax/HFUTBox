/* =========================================================
 * 新用户引导模块（7 个独立步骤页面）
 *  - onboarding : 欢迎、校区选择与账号清单总览
 *  - obhuixin   : 慧新易校与宿舍双表电费绑定
 *  - obportal   : 信息门户（WebVPN 统一认证）登录
 *  - obykt      : 雨课堂（节点 + 微信扫码/短信/密码 + 自动签到）
 *  - obcx       : 超星学习通（扫码/手机号密码 + 课件与作业提醒）
 *  - oblife     : 宿舍生活服务（智慧笑联洗衣机 + 凯路水控浴室）
 *  - obdone     : 配置汇总、外观速配与进入首页
 * ========================================================= */
window.OnboardingUI = (() => {
  'use strict';

  const STEPS = [
    { route: 'onboarding', key: 'welcome', title: '欢迎使用', short: '欢迎', sub: '选择校区与账号清单' },
    { route: 'obhuixin',   key: 'huixin',  title: '慧新易校', short: '慧新易校', sub: '校园卡与宿舍电费' },
    { route: 'obportal',   key: 'portal',  title: '统一认证', short: '信息门户', sub: '课表、成绩与学工' },
    { route: 'obykt',      key: 'ykt',     title: '雨课堂',   short: '雨课堂', sub: '上课提醒与自动签到' },
    { route: 'obcx',       key: 'cx',      title: '学习通',   short: '学习通', sub: '课件下载与作业提醒' },
    { route: 'oblife',     key: 'life',    title: '生活服务', short: '洗衣与浴室', sub: '笑联洗衣与热水充值' },
    { route: 'obdone',     key: 'done',    title: '配置完成', short: '配置完成', sub: '外观速配与汇总' }
  ];

  const ROUTES = new Set(STEPS.map(s => s.route));
  const XC_BUILDINGS = Array.from({ length: 10 }, (_, idx) => {
    const i = idx + 1;
    return { v: String(i), n: i <= 5 ? `北${'一二三四五'[i - 1]}号楼` : `南${'六七八九十'[i - 6]}号楼` };
  });

  /* 仅存内存的跨步骤联动草稿（不落盘密码） */
  const draft = {
    campus: '',
    studentId: '',
    phone: '',
    editHuixin: false, cardOnly:false, goal:null,
    editPortal: false,
    editYkt: false,
    yktTab: 'qr',
    editCx: false,
    cxTab: 'qr',
    xlTab: 'pwd'
  };

  /* 异步轮询与倒计时句柄（切页时统一清理，防内存/回调泄漏） */
  let yktQrAbort = null;
  let yktSmsTimer = null;
  let cxQrTimer = null;
  let cxLogin = null;
  let cxQrGen = 0;
  let xlSmsTimer = null;

  function cleanup() {
    if (yktQrAbort) { yktQrAbort.abort(); yktQrAbort = null; }
    if (yktSmsTimer) { clearInterval(yktSmsTimer); yktSmsTimer = null; }
    if (cxQrTimer) { clearTimeout(cxQrTimer); cxQrTimer = null; }
    cxLogin?.abort();
    cxLogin = null;
    cxQrGen++;
    if (xlSmsTimer) { clearInterval(xlSmsTimer); xlSmsTimer = null; }
  }

  function resetDraft() {
    cleanup();
    draft.goal = null;
    draft.studentId = '';
    draft.phone = '';
    draft.editHuixin = false;
    draft.cardOnly = false;
    draft.editPortal = false;
    draft.editYkt = false;
    draft.editCx = false;
  }

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  function isRoute(tab) {
    return ROUTES.has(tab);
  }

  function dormLabel(r) {
    if (!r) return '';
    if (r.cardOnly) return '未设置宿舍';
    if (r.campus === 'xc') {
      const b = XC_BUILDINGS.find(x => x.v === String(r.xcBuilding));
      return `${b ? b.n : r.xcBuilding + ' 号楼'} ${r.xcRoom || ''}`.trim();
    }
    return r.hf ? `${r.hf.base || ''} ${r.hf.roomName || ''}`.trim() : '';
  }

  function accountSummary(ctx) {
    const s = Store.state.settings;
    const r = Store.state.real;
    const hxOk = ctx ? ctx.isReal() : (s.mode === 'huixin' && !!r.studentId && (r.cardOnly ||
      (r.campus === 'xc' ? /^\d{3}$/.test(r.xcRoom || '') : !!(r.hf && r.hf.acRoom && r.hf.lightRoom))));
    const ptOk = !!(s.webvpnUser || '').trim();
    const yktSess = window.YKT ? YKT.getSession() : null;
    const yktOk = !!(yktSess && !yktSess.isExpired);
    const cxSess = window.CX ? CX.getSession() : null;
    const cxOk = !!(cxSess && !cxSess.isExpired);
    const cxCourses = cxOk && window.CX ? (CX.getCache()?.courses || []).filter(c => !c.archived).length : 0;
    const xlAuth = window.Xiaolian ? Xiaolian.auth() : null;
    const hasWPhone = /^1\d{10}$/.test((s.washerPhone || '').trim());
    const hasBPhone = /^1\d{10}$/.test((s.bathPhone || '').trim());
    const lifeOk = !!(xlAuth || hasWPhone || hasBPhone);

    const lifeParts = [];
    if (xlAuth) lifeParts.push('笑联已登录');
    if (hasWPhone) lifeParts.push('洗衣机号');
    if (hasBPhone) lifeParts.push('浴室号');

    const items = [
      {
        key: 'huixin', route: 'obhuixin', name: '慧新易校', icon: 'zap', ink: '#E0701E',
        ok: hxOk,
        badge: hxOk ? '已绑定' : '未绑定',
        desc: '校园卡余额、付款码、宿舍空调/照明电费查询与充值',
        detail: hxOk ? `${r.studentId} · ${dormLabel(r)}` : '登录校园卡后可另行设置宿舍'
      },
      {
        key: 'portal', route: 'obportal', name: '信息门户（统一认证）', icon: 'portal', ink: '#1888BA',
        ok: ptOk,
        badge: ptOk ? '已登录' : '未登录',
        desc: '教务课程表、成绩单、考试倒计时、图书馆与学工桌面',
        detail: ptOk ? `学号 ${s.webvpnUser}` : '使用统一身份认证学号密码'
      },
      {
        key: 'ykt', route: 'obykt', name: '雨课堂', icon: 'rain', ink: '#2F6FED',
        ok: yktOk,
        badge: yktOk ? '已登录' : '未登录',
        desc: '实时上课提醒、自动签到、随堂课件同步与题库重温',
        detail: yktOk ? `${yktSess.name || '已登录'} · ${YKT.serverOf(yktSess.server).short}` : '支持微信扫码、短信或密码登录'
      },
      {
        key: 'cx', route: 'obcx', name: '超星学习通', icon: 'cx', ink: '#1888BA',
        ok: cxOk,
        badge: cxOk ? '已登录' : (cxSess?.isExpired ? '已过期' : '未登录'),
        desc: '课程资料与章节课件下载、作业截止提醒与课程通知',
        detail: cxOk ? `${cxSess.name || '已登录'}${cxCourses ? ` · ${cxCourses} 门在学` : ''}` : '支持学习通扫码（可存图相册扫码）或手机号密码登录'
      },
      {
        key: 'life', route: 'oblife', name: '洗衣机与浴室热水', icon: 'washer', ink: '#12947F',
        ok: lifeOk,
        badge: lifeOk ? '已配置' : '未配置',
        desc: '智慧笑联扫码洗衣与校园卡充值、凯路水控浴室充值',
        detail: lifeOk ? lifeParts.join(' · ') : '登录笑联或填写绑定的手机号'
      }
    ];
    const doneCount = items.filter(x => x.ok).length;
    return { items, doneCount, total: items.length, byKey: Object.fromEntries(items.map(x => [x.key, x])) };
  }

  function nextUnconfiguredRoute(summary) {
    const first = summary.items.find(x => !x.ok);
    return first ? first.route : 'obhuixin';
  }

  /* 公共框架：移动端 6 段进度条 + 宽屏左侧步骤导航栏 */
  function wrapShell(stepIdx, ctx, bodyHtml) {
    const summary = accountSummary(ctx);
    const cur = STEPS[stepIdx];
    const I = ctx.I;
    const isLinked = key => !!(summary.byKey[key] && summary.byKey[key].ok);
    const railSteps = STEPS.map((st, idx) => {
      const linked = isLinked(st.key);
      const active = idx === stepIdx;
      const statusText = summary.byKey[st.key]
        ? (linked ? summary.byKey[st.key].badge : st.sub)
        : st.sub;
      return `
        <button class="ob-rail-step${active ? ' active' : ''}${linked ? ' linked' : ''}" data-ob-jump="${st.route}" ${active ? 'aria-current="step"' : ''}>
          <span class="ob-rail-num">${linked ? I.tick : (idx + 1)}</span>
          <span class="ob-rail-meta">
            <b>${esc(st.title)}</b>
            <small>${esc(statusText)}</small>
          </span>
        </button>`;
    }).join('');

    const segs = STEPS.map((st, idx) => {
      const linked = isLinked(st.key);
      const cls = ['ob-prog-seg'];
      if (idx < stepIdx) cls.push('done');
      if (idx === stepIdx) cls.push('current');
      if (linked) cls.push('linked');
      return `<button class="${cls.join(' ')}" data-ob-jump="${st.route}" aria-label="前往第 ${idx + 1} 步：${esc(st.title)}"><i></i></button>`;
    }).join('');

    return `
      <div class="ob-shell">
        <aside class="ob-rail" aria-label="引导步骤">
          <div class="ob-rail-brand">
            <img src="favicon.png" alt="">
            <div><b>工大盒子</b><small>新用户引导 · ${summary.doneCount}/${summary.total} 已配置</small></div>
          </div>
          <div class="ob-rail-steps">${railSteps}</div>
          <div class="ob-rail-foot">所有账号凭据均仅保存在设备本地，任一步骤均可跳过。</div>
        </aside>
        <div class="ob-main">
          <div class="ob-progress" aria-label="步骤进度">
            <div class="ob-prog-head">
              <span><b>步骤 ${stepIdx + 1} / ${STEPS.length}</b> · ${esc(cur.title)}</span>
              <span>已配置 ${summary.doneCount}/${summary.total}</span>
            </div>
            <div class="ob-prog-track">${segs}</div>
          </div>
          ${bodyHtml}
        </div>
      </div>`;
  }

  function wireShell(p, stepIdx, ctx) {
    p.querySelectorAll('[data-ob-jump]').forEach(btn => {
      btn.onclick = () => {
        const target = btn.dataset.obJump;
        const targetIdx = STEPS.findIndex(s => s.route === target);
        if (targetIdx < 0 || targetIdx === stepIdx) return;
        ctx.switchTab(target, true, targetIdx < stepIdx);
      };
    });
  }

  function wireNext(button, ctx, next) {
    const goal = draft.goal;
    if (goal && goal.route===button.closest('.page').id.slice(5)) {
      button.textContent = goal.label;
      button.onclick = () => ctx.finishOnboarding(goal.tab);
    } else button.onclick = () => ctx.switchTab(next,true,false);
  }

  function wireEye(btn, input, I) {
    if (!btn || !input) return;
    btn.onclick = () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.innerHTML = show ? I.hidden : I.eye;
      btn.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
    };
  }

  function setStatus(el, text, kind = '') {
    if (!el) return;
    el.textContent = text || '';
    el.className = 'ob-status' + (kind ? ' ' + kind : '');
  }

  function activeCampus(ctx) {
    if (ctx.isReal()) return Store.state.real.campus || 'hf';
    return draft.campus || Store.state.real.campus || 'hf';
  }

  function accountChecklistHtml(summary, ctx, actionLabel = '') {
    const I = ctx.I;
    return `
      <div class="group ob-acc-list">${summary.items.map(it => `
        <button class="group-row clickable" data-ob-go="${it.route}">
          <span class="ob-acc-ico" style="--ob-ink:${it.ink}">${I[it.icon]}</span>
          <span class="row-main">
            <div class="row-title">${esc(it.name)}</div>
            <div class="row-sub">${esc(it.ok ? it.detail : it.desc)}</div>
          </span>
          <span class="ykt-pill ${it.ok ? 'ok' : 'muted'}">${esc(it.ok ? it.badge : (actionLabel || it.badge))}</span>
          <span class="chev"></span>
        </button>`).join('')}
      </div>`;
  }

  /* =========================================================
   * 1. 欢迎页 (#onboarding)
   * ========================================================= */
  function renderWelcome(p, ctx) {
    cleanup();
    const I = ctx.I;
    const summary = accountSummary(ctx);
    const curCampus = activeCampus(ctx);
    draft.cardOnly = false;
    const primaryLabel = summary.doneCount > 0 ? '继续配置账号' : '开始配置账号';

    p.innerHTML = wrapShell(0, ctx, `
      <section class="scene-preview welcome-cover">
        ${CampusUI.scene(new Date())}<b><img src="favicon.png" alt="">工大盒子</b>
      </section>

      <section class="card">
        <div class="ob-label" style="margin-bottom:10px"><span>所在校区</span></div>
        <div class="ob-campus-grid" role="group" aria-label="选择所在校区">
          <button class="ob-campus-btn" data-ob-campus="hf" aria-pressed="${curCampus !== 'xc'}">
            <b>合肥校区</b>
            <small>翡翠湖 / 屯溪路校区</small>
          </button>
          <button class="ob-campus-btn" data-ob-campus="xc" aria-pressed="${curCampus === 'xc'}">
            <b>宣城校区</b>
            <small>北 1-5 / 南 6-10 号楼</small>
          </button>
        </div>
      </section>

      <div class="ob-goals">
        <button data-ob-go="obportal">${I.calendar}查课表</button>
        <button data-ob-go="obhuixin" id="obCardGoal">${I.card}用校园卡</button>
        <button data-ob-go="obhuixin">${I.zap}交电费</button>
        <button data-ob-go="obykt">${I.rain}进雨课堂</button>
        <button data-ob-go="obcx">${I.cx}学习通课件</button>
        <button data-ob-go="oblife">${I.washer}洗衣与热水</button>
      </div>
      <div class="ob-actions">
        <button class="btn primary" id="obStart">${esc(primaryLabel)} ${ctx.TT_CHEV_R}</button>
      </div>
      <div class="ob-privacy">${I.lock}<span>账号与密码仅保存在本机。</span></div>`);

    wireShell(p, 0, ctx);
    p.querySelectorAll('[data-ob-campus]').forEach(btn => {
      btn.onclick = () => {
        const next = btn.dataset.obCampus;
        draft.campus = next;
        if (!ctx.isReal()) {
          Store.state.real.campus = next;
          Store.persist();
        } else if (Store.state.real.campus !== next) {
          ctx.toast('可在慧新易校设置中修改校区与房间');
        }
        p.querySelectorAll('[data-ob-campus]').forEach(b =>
          b.setAttribute('aria-pressed', String(b.dataset.obCampus === next))
        );
      };
    });
    p.querySelectorAll('[data-ob-go]').forEach(btn => {
      btn.onclick = () => {
        const [tab,label] = ({
          obportal:['timetable','打开课表'], obhuixin:btn.id==='obCardGoal' ? ['home','查看校园卡余额'] : ['overview','查看宿舍用电'],
          obykt:['ykt','进入雨课堂'], obcx:['cx','进入学习通'], oblife:['home','保存并进入首页']
        })[btn.dataset.obGo];
        draft.goal = {route:btn.dataset.obGo,tab,label};
        draft.cardOnly = btn.id === 'obCardGoal' && !ctx.isReal();
        draft.editHuixin = btn.dataset.obGo === 'obhuixin' && ctx.isReal() && !ctx.hasRoom() && btn.id !== 'obCardGoal';
        ctx.switchTab(btn.dataset.obGo, true, false);
      };
    });
    p.querySelector('#obStart').onclick = () => {
      draft.goal = null;
      draft.cardOnly = draft.editHuixin = false;
      ctx.switchTab(nextUnconfiguredRoute(summary), true, false);
    };
  }

  /* =========================================================
   * 2. 慧新易校与宿舍电费 (#obhuixin)
   * ========================================================= */
  function renderHuixin(p, ctx) {
    cleanup();
    const I = ctx.I;
    const s = Store.state;
    const r = s.real;
    const bound = ctx.isReal();
    const showForm = !bound || draft.editHuixin;
    const initCampus = showForm && draft.campus ? draft.campus : (r.campus || 'hf');
    const hasFreshAuth = ctx.Real.tokenAgeOk();

    const unitText = mk => {
      const v = s.balances[mk];
      if (v == null) return '—';
      return r.units?.[mk] === 'kwh' ? `${v.toFixed(2)} 度` : `¥${ctx.money(v)}`;
    };

    const boundHtml = `
      <div class="ob-bound-card">
        <div class="ob-bound-top">
          <span class="ob-bound-badge">${I.tick}</span>
          <div class="ob-bound-info">
            <b>已绑定 · ${esc(r.studentId)}</b>
            <small>${r.campus === 'xc' ? '宣城校区' : '合肥校区'} · ${ctx.hasRoom()?esc(dormLabel(r)):'校园卡'}</small>
          </div>
          <span class="ykt-pill ok">已连接</span>
        </div>
        <div class="ob-bound-metrics">
          <div class="ob-metric"><small>校园卡</small><strong>${r.cardYue != null ? '¥' + ctx.money(r.cardYue) : '—'}</strong></div>
          ${ctx.hasRoom()?`<div class="ob-metric"><small>照明电表</small><strong>${esc(unitText('light'))}</strong></div>
          <div class="ob-metric"><small>空调电表</small><strong>${esc(unitText('ac'))}</strong></div>` : ''}
        </div>
        <div class="ob-bound-foot">
          <button class="text-link" id="obHxEdit">修改账号 / 宿舍</button>
        </div>
      </div>
      <div class="ob-actions">
        <button class="btn primary" id="obHxNext">下一步：信息门户 ${ctx.TT_CHEV_R}</button>
        <div class="ob-actions-row">
          <button class="btn ghost" id="obHxPrev">上一步</button>
        </div>
      </div>`;

    const formHtml = `
      <section class="card">
        <div class="ob-form" id="obHxForm">
          <div class="ob-field">
            <label class="ob-label" for="obHxSid"><span>慧新易校账号</span><span>一卡通学号</span></label>
            <input class="ios-input" id="obHxSid" placeholder="请输入学号" autocomplete="username" inputmode="numeric" value="${esc(r.studentId || draft.studentId || '')}">
          </div>
          <div class="ob-field">
            <label class="ob-label" for="obHxPwd"><span>登录密码</span><span>慧新易校密码</span></label>
            <div class="password-field">
              <input class="ios-input" id="obHxPwd" type="password" autocomplete="current-password" placeholder="${hasFreshAuth && bound ? '留空沿用当前会话' : '请输入密码'}">
              <button type="button" id="obHxEye" aria-label="显示密码">${I.eye}</button>
            </div>
          </div>
          <div id="obDormFields" ${draft.cardOnly ? 'hidden' : ''}>
          <div class="ob-field">
            <div class="ob-label"><span>宿舍校区与房间</span><span>同时验证空调与照明双表</span></div>
            <div class="seg" id="obHxCampusSeg" role="group" aria-label="宿舍校区">
              <button type="button" class="seg-item ${initCampus !== 'xc' ? 'active' : ''}" data-value="hf">合肥校区</button>
              <button type="button" class="seg-item ${initCampus === 'xc' ? 'active' : ''}" data-value="xc">宣城校区</button>
            </div>
          </div>
          <div id="obHxHfBox" style="display:${initCampus !== 'xc' ? 'block' : 'none'}">
            <div class="ob-row-2">
              <button type="button" class="btn ghost ob-pick-btn" id="obHxBld">${r.hf?.base ? esc(r.hf.base) : '选择楼栋'}</button>
              <button type="button" class="btn ghost ob-pick-btn" id="obHxRoom">${r.hf?.roomName ? esc(r.hf.roomName) : '选择房间'}</button>
            </div>
            <div class="ob-hint" style="margin-top:6px">点击「选择楼栋」时将自动校验学号密码并拉取楼栋房间列表。</div>
          </div>
          <div id="obHxXcBox" style="display:${initCampus === 'xc' ? 'block' : 'none'}">
            <div class="ob-row-2">
              <select class="ios-input" id="obHxXcBld" aria-label="宣城楼栋">
                ${XC_BUILDINGS.map(b => `<option value="${b.v}" ${String(r.xcBuilding || 5) === b.v ? 'selected' : ''}>${b.n}</option>`).join('')}
              </select>
              <input class="ios-input" id="obHxXcRoom" aria-label="寝室号" placeholder="3 位寝室号" inputmode="numeric" maxlength="3" value="${esc(r.xcRoom || '')}">
            </div>
          </div>
          </div>
          ${!ctx.hasRoom() ? `<button type="button" class="text-link card-only" id="obCardOnly">${draft.cardOnly?'同时绑定宿舍':'仅登录校园卡'}</button>` : ''}
          <div class="ob-status" id="obHxMsg" role="status"></div>
          <button type="button" class="btn primary" id="obHxSubmit">${draft.cardOnly?"登录校园卡":"登录并绑定"}</button>
          ${bound ? '<button type="button" class="btn ghost" id="obHxCancelEdit">取消修改</button>' : ''}
        </div>
      </section>
      <div class="ob-actions">
        <div class="ob-actions-row">
          <button class="btn ghost" id="obHxPrev">上一步</button>
          <button class="btn ghost" id="obHxSkip">跳过此步</button>
        </div>
      </div>`;

    p.innerHTML = wrapShell(1, ctx, `
      <div class="ob-step-head">
        <span class="ob-step-ico" style="--ob-ink:#cb621b">${I.zap}</span>
        <div class="ob-step-txt">
          <h2>慧新易校与宿舍电费</h2>
          <p>用于校园卡付款码、账单查询，以及空调与照明双表电费同步与在线充值。</p>
        </div>
      </div>
      <div class="ob-cap-list">
        <span class="ob-cap">${I.card}校园卡余额</span>
        <span class="ob-cap">${I.qrcode}付款/认证码</span>
        <span class="ob-cap">${I.zap}双表电费</span>
        <span class="ob-cap">${I.records}消费账单</span>
      </div>
      ${showForm ? formHtml : boundHtml}`);

    wireShell(p, 1, ctx);
    p.querySelector('#obHxPrev').onclick = () => {
      draft.editHuixin = false;
      ctx.switchTab('onboarding', true, true);
    };

    if (!showForm) {
      p.querySelector('#obHxEdit').onclick = () => {
        draft.editHuixin = true;
        renderHuixin(p, ctx);
      };
      wireNext(p.querySelector('#obHxNext'),ctx,'obportal');
      return;
    }

    p.querySelector('#obHxSkip').onclick = () => {
      const sidVal = p.querySelector('#obHxSid').value.trim();
      if (sidVal) draft.studentId = sidVal;
      draft.editHuixin = false;
      ctx.switchTab('obportal', true, false);
    };
    const cancelBtn = p.querySelector('#obHxCancelEdit');
    if (cancelBtn) cancelBtn.onclick = () => {
      draft.editHuixin = false;
      renderHuixin(p, ctx);
    };

    const sidInput = p.querySelector('#obHxSid');
    const pwdInput = p.querySelector('#obHxPwd');
    const msgEl = p.querySelector('#obHxMsg');
    wireEye(p.querySelector('#obHxEye'), pwdInput, I);
    sidInput.addEventListener('input', () => {
      const v = sidInput.value.trim();
      if (v) draft.studentId = v;
    });

    const fctx = { campus: initCampus, hf: r.hf ? { ...r.hf } : null, lookup: null };
    const needAuth = async () => {
      const sid = sidInput.value.trim();
      const pwd = pwdInput.value;
      if (fctx.sid === sid && fctx.pwd === pwd && fctx.token) return fctx.token;
      if (sid === r.studentId && !pwd && hasFreshAuth && ctx.Real.tokenAgeOk()) return r.auth;
      if (!sid || !pwd) throw new Error('请先输入学号和慧新易校密码');
      setStatus(msgEl, '正在登录慧新易校…');
      const token = await HuiXin.login(sid, pwd);
      Object.assign(fctx, { sid, pwd, token });
      return token;
    };

    const openPickerSheet = (title, items, onPick) => {
      const sheet = ctx.openSheet('<div id="obPickBox"></div>');
      const box = sheet.querySelector('#obPickBox');
      ctx.UI.inlinePicker(box, title, items, item => {
        ctx.closeSheet();
        onPick(item);
      });
      const backBtn = box.querySelector('.pick-back');
      if (backBtn) backBtn.onclick = ctx.closeSheet;
    };

    ctx.setupSeg(p.querySelector('#obHxForm'), v => {
      fctx.lookup = null;
      fctx.campus = v;
      draft.campus = v;
      setStatus(msgEl, '');
      p.querySelector('#obHxHfBox').style.display = v === 'hf' ? 'block' : 'none';
      p.querySelector('#obHxXcBox').style.display = v === 'xc' ? 'block' : 'none';
    });

    p.querySelector('#obHxBld').onclick = async () => {
      const req = fctx.lookup = Symbol();
      setStatus(msgEl, '正在获取楼栋列表…');
      try {
        const token = await needAuth();
        const list = await ctx.Real.options(null, token);
        if (!p.isConnected || fctx.campus !== 'hf' || fctx.lookup !== req) return;
        const groups = Object.create(null);
        list.forEach(it => {
          const base = it.name.replace(/(空调|照明)$/, '');
          (groups[base] = groups[base] || {})[it.name.endsWith('空调') ? 'ac' : 'light'] = it.value;
        });
        const paired = Object.keys(groups)
          .filter(b => groups[b].ac && groups[b].light)
          .sort((a, b) => a.localeCompare(b, 'zh', { numeric: true }))
          .map(b => ({ name: b, ac: groups[b].ac, light: groups[b].light }));
        if (!paired.length) return setStatus(msgEl, '暂无可选楼栋', 'err');
        setStatus(msgEl, '');
        openPickerSheet('选择楼栋', paired, item => {
          fctx.hf = { base: item.name, acBuilding: item.ac, lightBuilding: item.light, acRoom: null, lightRoom: null, roomName: '' };
          p.querySelector('#obHxBld').textContent = item.name;
          p.querySelector('#obHxRoom').textContent = '选择房间';
          setTimeout(() => { if (p.isConnected) p.querySelector('#obHxRoom')?.click(); }, 260);
        });
      } catch (e) {
        if (fctx.lookup === req) setStatus(msgEl, e.message || '获取楼栋失败', 'err');
      }
    };

    p.querySelector('#obHxRoom').onclick = async () => {
      if (!fctx.hf) return setStatus(msgEl, '请先选择楼栋', 'err');
      const req = fctx.lookup = Symbol();
      setStatus(msgEl, '正在获取房间列表…');
      try {
        const token = await needAuth();
        const [acList, lightList] = await Promise.all([
          ctx.Real.options(fctx.hf.acBuilding, token),
          ctx.Real.options(fctx.hf.lightBuilding, token)
        ]);
        if (!p.isConnected || fctx.campus !== 'hf' || fctx.lookup !== req) return;
        const strip = n => n.replace(/(空调|照明)$/, '');
        const lightMap = new Map((lightList || []).map(it => [strip(it.name), it]));
        const rooms = (acList || [])
          .filter(it => lightMap.has(strip(it.name)))
          .map(it => ({ name: strip(it.name), ac: it.value, light: lightMap.get(strip(it.name)).value }))
          .sort((a, b) => a.name.localeCompare(b.name, 'zh', { numeric: true }));
        if (!rooms.length) return setStatus(msgEl, '该楼栋暂无可用房间', 'err');
        setStatus(msgEl, '');
        openPickerSheet('选择房间', rooms, item => {
          fctx.hf.acRoom = item.ac;
          fctx.hf.lightRoom = item.light;
          fctx.hf.roomName = item.name;
          p.querySelector('#obHxRoom').textContent = item.name;
          setStatus(msgEl, '');
        });
      } catch (e) {
        if (fctx.lookup === req) setStatus(msgEl, e.message || '获取房间失败', 'err');
      }
    };

    const toggle = p.querySelector('#obCardOnly');
    if (toggle) toggle.onclick = () => {
      draft.cardOnly = !draft.cardOnly;
      fctx.lookup = null;
      p.querySelector('#obDormFields').hidden = draft.cardOnly;
      toggle.textContent = draft.cardOnly ? '同时绑定宿舍' : '仅登录校园卡';
      p.querySelector('#obHxSubmit').textContent = draft.cardOnly ? '登录校园卡' : '登录并绑定';
      msgEl.textContent = '';
      if (draft.goal?.route==='obhuixin') {
        draft.goal.tab = draft.cardOnly?'home':'overview';
        draft.goal.label = draft.cardOnly?'查看校园卡余额':'查看宿舍用电';
      }
      if (!draft.cardOnly) window.dispatchEvent(new Event('resize'));
    };
    p.querySelector('#obHxSubmit').onclick = async () => {
      const cardOnly = draft.cardOnly;
      const sid = sidInput.value.trim();
      const pwd = pwdInput.value;
      if (!sid) return setStatus(msgEl, '请输入学号', 'err');
      if (!cardOnly && fctx.campus === 'xc' && !/^\d{3}$/.test(p.querySelector('#obHxXcRoom').value.trim())) {
        return setStatus(msgEl, '请输入 3 位宣城寝室号', 'err');
      }
      if (!cardOnly && fctx.campus === 'hf' && (!fctx.hf?.acRoom || !fctx.hf?.lightRoom)) {
        p.querySelector(fctx.hf?.acBuilding ? '#obHxRoom' : '#obHxBld').click();
        return;
      }
      const btn = p.querySelector('#obHxSubmit');
      const formEl = p.querySelector('#obHxForm');
      btn.disabled = true;
      btn.innerHTML = '<span class="spin"></span> 正在验证…';
      formEl.inert = true;
      fctx.lookup = null;
      try {
        const auth = await needAuth();
        const patch = {
          studentId: sid,
          auth,
          authTs: pwd ? Date.now() : r.authTs,
          campus: fctx.campus,
          ends: { light: null, ac: null }
        };
        if (pwd) patch.password = pwd;
        if (cardOnly) Object.assign(patch,{cardOnly:true,hf:null,xcRoom:''});
        else if (fctx.campus === 'xc') {
          patch.xcBuilding = p.querySelector('#obHxXcBld').value;
          patch.xcRoom = p.querySelector('#obHxXcRoom').value.trim();
        } else {
          patch.hf = fctx.hf;
        }
        if (!cardOnly) setStatus(msgEl, '正在验证宿舍电费…');
        const snapshot = cardOnly ? null : await ctx.Real.queryAll(auth, patch);
        if (!formEl.isConnected || !p.classList.contains('active') || Store.state.real!==r) return;

        const commit = () => {
          draft.studentId = sid;
          draft.campus = fctx.campus;
          draft.editHuixin = false;
          draft.cardOnly = false;
          ctx.applyBinding(patch, snapshot);
          ctx.toast('慧新易校绑定成功');
          renderHuixin(p, ctx);
        };

        if (!ctx.sameBinding(patch) && (Store.state.days.length || Store.state.transactions.length || Store.state.readings.length)) {
          const warn = ctx.openSheet(`
            <div class="sheet-title">更换用电账户</div>
            <div class="sheet-sub">将清空本机原有宿舍用电记录与充值流水。</div>
            <button class="btn ghost" id="obSaveCsv">导出旧记录</button>
            <button class="btn destructive" id="obConfirmReplace" style="margin-top:10px">确认更换</button>
            <button class="btn ghost" id="obCancelReplace">取消</button>`);
          warn.querySelector('#obSaveCsv').onclick = ctx.exportCSV;
          warn.querySelector('#obConfirmReplace').onclick = () => { ctx.closeSheet(); commit(); };
          warn.querySelector('#obCancelReplace').onclick = ctx.closeSheet;
        } else {
          commit();
        }
      } catch (e) {
        setStatus(msgEl, e.message || '绑定失败，请检查账号或网络', 'err');
      } finally {
        if (formEl.isConnected) formEl.inert = false;
        if (btn.isConnected) {
          btn.disabled = false;
          btn.textContent = draft.cardOnly ? '登录校园卡' : '登录并绑定';
        }
      }
    };
  }

  /* =========================================================
   * 3. 信息门户 / 统一认证 (#obportal)
   * ========================================================= */
  function renderPortal(p, ctx) {
    cleanup();
    const I = ctx.I;
    const s = Store.state.settings;
    const hasPortal = !!(s.webvpnUser || '').trim();
    const showForm = !hasPortal || draft.editPortal;
    const prefillUser = s.webvpnUser || Store.state.real.studentId || draft.studentId || '';
    const hasCachedTt = (() => { try { return !!localStorage.getItem('portal.e5.meta'); } catch { return false; } })();

    const boundHtml = `
      <div class="ob-bound-card">
        <div class="ob-bound-top">
          <span class="ob-bound-badge">${I.tick}</span>
          <div class="ob-bound-info">
            <b>已登录统一认证</b>
            <small>学号 ${esc(s.webvpnUser)}${hasCachedTt ? ' · 课表缓存就绪' : ''}</small>
          </div>
          <span class="ykt-pill ok">已保存</span>
        </div>
        <div class="ob-bound-foot">
          <button class="text-link" id="obPtEdit">切换账号</button>
        </div>
      </div>
      <div class="ob-actions">
        <button class="btn primary" id="obPtNext">下一步：雨课堂 ${ctx.TT_CHEV_R}</button>
        <div class="ob-actions-row">
          <button class="btn ghost" id="obPtPrev">上一步</button>
        </div>
      </div>`;

    const formHtml = `
      <section class="card">
        <div class="ob-form" id="obPtForm">
          <div class="ob-field">
            <label class="ob-label" for="obPtUser"><span>统一认证学号</span><span>与信息门户一致</span></label>
            <input class="ios-input" id="obPtUser" placeholder="请输入学号" autocomplete="username" inputmode="numeric" value="${esc(prefillUser)}">
          </div>
          <div class="ob-field">
            <label class="ob-label" for="obPtPwd"><span>统一认证密码</span><span>本机自动续期</span></label>
            <div class="password-field">
              <input class="ios-input" id="obPtPwd" type="password" autocomplete="current-password" placeholder="请输入信息门户密码">
              <button type="button" id="obPtEye" aria-label="显示密码">${I.eye}</button>
            </div>
          </div>
          <div class="ob-hint">登录时若学校认证触发图形验证码，将自动识别或弹出验证码窗口。</div>
          <div class="ob-status" id="obPtMsg" role="status"></div>
          <button type="button" class="btn primary" id="obPtSubmit">登录信息门户</button>
          ${hasPortal ? '<button type="button" class="btn ghost" id="obPtCancelEdit">取消修改</button>' : ''}
        </div>
      </section>
      <div class="ob-actions">
        <div class="ob-actions-row">
          <button class="btn ghost" id="obPtPrev">上一步</button>
          <button class="btn ghost" id="obPtSkip">跳过此步</button>
        </div>
      </div>`;

    p.innerHTML = wrapShell(2, ctx, `
      <div class="ob-step-head">
        <span class="ob-step-ico" style="--ob-ink:#2479ae">${I.portal}</span>
        <div class="ob-step-txt">
          <h2>信息门户 · 统一认证</h2>
          <p>登录 WebVPN 统一身份认证，解锁课表同步、成绩单、考试倒计时与内置学工系统。</p>
        </div>
      </div>
      <div class="ob-cap-list">
        <span class="ob-cap">${I.calendar}原生课表</span>
        <span class="ob-cap">${I.trend}成绩与 GPA</span>
        <span class="ob-cap">${I.doc}考试安排</span>
        <span class="ob-cap">${I.apps}学工桌面</span>
      </div>
      ${showForm ? formHtml : boundHtml}`);

    wireShell(p, 2, ctx);
    p.querySelector('#obPtPrev').onclick = () => {
      draft.editPortal = false;
      ctx.switchTab('obhuixin', true, true);
    };

    if (!showForm) {
      p.querySelector('#obPtEdit').onclick = () => {
        draft.editPortal = true;
        renderPortal(p, ctx);
      };
      wireNext(p.querySelector('#obPtNext'),ctx,'obykt');
      return;
    }

    p.querySelector('#obPtSkip').onclick = () => {
      draft.editPortal = false;
      ctx.switchTab('obykt', true, false);
    };
    const cancelBtn = p.querySelector('#obPtCancelEdit');
    if (cancelBtn) cancelBtn.onclick = () => {
      draft.editPortal = false;
      renderPortal(p, ctx);
    };

    const userInput = p.querySelector('#obPtUser');
    const pwdInput = p.querySelector('#obPtPwd');
    const msgEl = p.querySelector('#obPtMsg');
    wireEye(p.querySelector('#obPtEye'), pwdInput, I);

    p.querySelector('#obPtSubmit').onclick = async () => {
      const user = userInput.value.trim();
      const pwd = pwdInput.value;
      if (!user || !pwd) return setStatus(msgEl, '请输入统一认证学号与密码', 'err');
      const btn = p.querySelector('#obPtSubmit');
      btn.disabled = true;
      btn.innerHTML = '<span class="spin"></span> 正在登录…';
      setStatus(msgEl, '正在连接信息门户统一认证…');
      try {
        await WebVpn.ensureLogin({ credentials: { user, pwd } });
        if (window.XgUI && XgUI.clearCache) XgUI.clearCache();
        draft.studentId = user;
        draft.editPortal = false;
        ctx.toast('统一认证登录成功');
        // 静默预拉课表与考试缓存（失败不影响登录结果）
        if (window.WebVpn && WebVpn.E5) {
          ctx.prefetchSchedule();
        }
        if (p.isConnected) renderPortal(p, ctx);
      } catch (e) {
        if (p.isConnected) {
          setStatus(msgEl, e.message || '统一认证登录失败', 'err');
          btn.disabled = false;
          btn.textContent = '登录信息门户';
        }
      }
    };
  }

  /* =========================================================
   * 4. 雨课堂 (#obykt)
   * ========================================================= */
  function renderYkt(p, ctx) {
    cleanup();
    const I = ctx.I;
    const sess = window.YKT ? YKT.getSession() : null;
    const loggedIn = !!(sess && !sess.isExpired);
    const prefs = window.YKT ? YKT.getPrefs() : { autoCheckin: false };
    const showForm = !loggedIn || draft.editYkt;
    let selServer = (sess && sess.server) || (window.YKT ? YKT.activeServer() : 'changjiang');
    let loginTab = draft.yktTab || 'qr';
    const savedCount = window.YKT ? YKT.getAccounts().length : 0;

    const autoRowHtml = `
      <div class="ob-switch-row" style="margin-bottom:14px">
        <div class="ob-switch-txt">
          <b>上课时自动免扫码签到</b>
          <small>打开首页或雨课堂检测到进行中课堂时自动完成签到</small>
        </div>
        <button type="button" class="ios-switch${prefs.autoCheckin ? ' on' : ''}" id="obYktAutoSw" role="switch" aria-checked="${!!prefs.autoCheckin}" aria-label="自动签到"></button>
      </div>`;

    const boundHtml = !loggedIn ? '' : `
      <div class="ob-bound-card">
        <div class="ob-bound-top">
          <span class="ob-bound-badge">${I.tick}</span>
          <div class="ob-bound-info">
            <b>${esc(sess.name || '雨课堂已登录')}</b>
            <small>${esc(window.YKT ? YKT.serverOf(sess.server).name : '')}${sess.school ? ' · ' + esc(sess.school) : ''}</small>
          </div>
          <span class="cx-tag ok">在线</span>
        </div>
        <div class="ob-bound-foot">
          <span>支持多节点切换与多账号管理</span>
          <button class="text-link" id="obYktEdit">切换 / 添加账号</button>
        </div>
      </div>
      ${autoRowHtml}
      <div class="ob-actions">
        <button class="btn primary" id="obYktNext">下一步：超星学习通 ${ctx.TT_CHEV_R}</button>
        <div class="ob-actions-row">
          <button class="btn ghost" id="obYktPrev">上一步</button>
        </div>
      </div>`;

    const formHtml = `
      <section class="card">
        <div class="ob-form" id="obYktForm">
          <div class="ob-field">
            <div class="ob-label"><span>选择雨课堂节点</span><span>合工大通常为长江版</span></div>
            <div class="ykt-node-chips" id="obYktNodes" style="justify-content:flex-start;margin-bottom:0">${(window.YKT ? YKT.SERVERS : []).map(n => `
              <button type="button" class="chip-btn small${n.id === selServer ? ' on' : ''}" data-srv="${n.id}">${esc(n.short)}</button>`).join('')}
            </div>
          </div>
          <div class="seg" id="obYktSeg" role="group" aria-label="雨课堂登录方式">
            <button type="button" class="seg-item${loginTab === 'qr' ? ' active' : ''}" data-value="qr">微信</button>
            <button type="button" class="seg-item${loginTab === 'sms' ? ' active' : ''}" data-value="sms">短信</button>
            <button type="button" class="seg-item${loginTab === 'pwd' ? ' active' : ''}" data-value="pwd">密码</button>
          </div>
          <div id="obYktTabBody"></div>
          ${savedCount > 0 ? `<button type="button" class="btn ghost" id="obYktSavedBtn">选择已有账号 (${savedCount})</button>` : ''}
          ${loggedIn ? '<button type="button" class="btn ghost" id="obYktCancelEdit">取消切换</button>' : ''}
        </div>
      </section>
      ${autoRowHtml}
      <div class="ob-actions">
        <div class="ob-actions-row">
          <button class="btn ghost" id="obYktPrev">上一步</button>
          <button class="btn ghost" id="obYktSkip">跳过此步</button>
        </div>
      </div>`;

    p.innerHTML = wrapShell(3, ctx, `
      <div class="ob-step-head">
        <span class="ob-step-ico" style="--ob-ink:#3866db">${I.rain}</span>
        <div class="ob-step-txt">
          <h2>雨课堂</h2>
        </div>
      </div>
      <div class="ob-cap-list">
        <span class="ob-cap">${I.rain}实时课堂</span>
        <span class="ob-cap">${I.tick}自动签到</span>
        <span class="ob-cap">${I.slides}课件导出</span>
        <span class="ob-cap">${I.book}题库重温</span>
      </div>
      ${showForm ? formHtml : boundHtml}`);

    wireShell(p, 3, ctx);

    const autoSw = p.querySelector('#obYktAutoSw');
    if (autoSw && window.YKT) {
      autoSw.onclick = () => {
        const next = !YKT.getPrefs().autoCheckin;
        YKT.updatePrefs({ autoCheckin: next });
        autoSw.classList.toggle('on', next);
        autoSw.setAttribute('aria-checked', String(next));
      };
    }

    p.querySelector('#obYktPrev').onclick = () => {
      cleanup();
      draft.editYkt = false;
      ctx.switchTab('obportal', true, true);
    };

    if (!showForm) {
      p.querySelector('#obYktEdit').onclick = () => {
        draft.editYkt = true;
        renderYkt(p, ctx);
      };
      wireNext(p.querySelector('#obYktNext'),ctx,'obcx');
      return;
    }

    p.querySelector('#obYktSkip').onclick = () => {
      cleanup();
      draft.editYkt = false;
      ctx.switchTab('obcx', true, false);
    };
    const cancelBtn = p.querySelector('#obYktCancelEdit');
    if (cancelBtn) cancelBtn.onclick = () => {
      cleanup();
      draft.editYkt = false;
      renderYkt(p, ctx);
    };
    const savedBtn = p.querySelector('#obYktSavedBtn');
    if (savedBtn && window.YktUI) {
      savedBtn.onclick = () => YktUI.openAuthSheet(ctx.yktCtx(), () => {
        draft.editYkt = false;
        if (p.isConnected) renderYkt(p, ctx);
      });
    }

    const tabBody = p.querySelector('#obYktTabBody');

    const renderTab = () => {
      cleanup();
      if (!window.YKT || !tabBody.isConnected) return;
      if (loginTab === 'qr') {
        tabBody.innerHTML = `
          <div class="ykt-qr-box">
            <div class="ykt-qr-frame" id="obYktQrBox"><span class="ykt-pill muted">获取中…</span></div>
            <span class="ykt-pill muted" id="obYktQrStatus">微信扫码登录</span>
            <button type="button" class="btn ghost" id="obYktQrRefresh">刷新二维码</button>
          </div>`;
        const loadQr = async () => {
          cleanup();
          const token = new AbortController();
          yktQrAbort = token;
          const box = tabBody.querySelector('#obYktQrBox');
          const stEl = tabBody.querySelector('#obYktQrStatus');
          if (!box || !stEl) return;
          box.innerHTML = '<span class="ykt-pill muted">获取中…</span>';
          stEl.className = 'ykt-pill muted';
          stEl.textContent = '获取二维码…';
          try {
            const qr = await YKT.fetchQrLogin(selServer);
            if (token.signal.aborted || !box.isConnected) return;
            if (qr.qrImage) {
              box.innerHTML = `<img src="${esc(qr.qrImage)}" alt="微信登录二维码">`;
            } else if (qr.qrUrl && window.QRCode) {
              box.innerHTML = '';
              new QRCode(box, { width: 164, height: 164, text: String(qr.qrUrl), correctLevel: QRCode.CorrectLevel.M });
            }
            stEl.textContent = '使用微信扫一扫登录';
            for (let round = 0; round < 5 && !token.signal.aborted; round++) {
              const res = await YKT.pollQrLogin(qr.token || qr.sceneId, selServer, token.signal);
              if (token.signal.aborted || !box.isConnected) return;
              if (res && (res.code === 0 || res.status === 'success')) {
                draft.editYkt = false;
                ctx.toast('雨课堂登录成功');
                renderYkt(p, ctx);
                return;
              }
              if (res && (res.code === 50400 || res.status === 'expired')) {
                stEl.className = 'ykt-pill warn';
                stEl.textContent = '二维码已过期，请刷新';
                return;
              }
              if (res && res.status === 'scanned') {
                stEl.className = 'ykt-pill ok';
                stEl.textContent = '已扫码，请在手机上确认';
              }
            }
          } catch (e) {
            if (!token.signal.aborted && stEl.isConnected) {
              box.innerHTML = '<span class="ykt-pill muted">暂未获取</span>';
              stEl.className = 'ykt-pill warn';
              const raw = (e && e.message) || '';
              stEl.textContent = /failed to fetch|network/i.test(raw) ? '网络暂不可用，请检查连接后刷新' : (raw || '获取二维码失败');
            }
          }
        };
        tabBody.querySelector('#obYktQrRefresh').onclick = loadQr;
        loadQr();
      } else if (loginTab === 'sms') {
        const prePhone = draft.phone || Store.state.settings.washerPhone || Store.state.settings.bathPhone || '';
        tabBody.innerHTML = `
          <div class="ykt-form-stack">
            <input class="ios-input" id="obYktPhone" type="tel" inputmode="numeric" maxlength="11" placeholder="11 位手机号" aria-label="手机号" value="${esc(prePhone)}">
            <div class="ykt-sms-row">
              <input class="ios-input" id="obYktCode" type="text" inputmode="numeric" maxlength="6" placeholder="短信验证码" aria-label="验证码">
              <button type="button" class="btn ghost" id="obYktSendSms">获取验证码</button>
            </div>
            <div class="ob-status" id="obYktSmsMsg" role="status"></div>
            <button type="button" class="btn primary" id="obYktSmsGo">验证码登录</button>
          </div>`;
        const sendBtn = tabBody.querySelector('#obYktSendSms');
        const msgEl = tabBody.querySelector('#obYktSmsMsg');
        sendBtn.onclick = async () => {
          const phone = tabBody.querySelector('#obYktPhone').value.trim();
          if (!/^1\d{10}$/.test(phone)) return setStatus(msgEl, '请输入 11 位手机号', 'err');
          sendBtn.disabled = true;
          setStatus(msgEl, '');
          try {
            const cap = await YKT.runTencentCaptcha();
            await YKT.sendSmsCode({ phone, server: selServer, ticket: cap.ticket, rand: cap.randstr });
            draft.phone = phone;
            ctx.toast('验证码已发送');
            let cd = 60;
            sendBtn.textContent = cd + 's';
            yktSmsTimer = setInterval(() => {
              cd--;
              if (!sendBtn.isConnected || cd <= 0) {
                clearInterval(yktSmsTimer); yktSmsTimer = null;
                if (sendBtn.isConnected) { sendBtn.disabled = false; sendBtn.textContent = '获取验证码'; }
              } else {
                sendBtn.textContent = cd + 's';
              }
            }, 1000);
          } catch (e) {
            sendBtn.disabled = false;
            if (!e.cancelled) setStatus(msgEl, e.message || '发送失败', 'err');
          }
        };
        tabBody.querySelector('#obYktSmsGo').onclick = async e => {
          const phone = tabBody.querySelector('#obYktPhone').value.trim();
          const code = tabBody.querySelector('#obYktCode').value.trim();
          if (!/^1\d{10}$/.test(phone) || !code) return setStatus(msgEl, '请填写手机号与验证码', 'err');
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.innerHTML = '<span class="spin"></span> 登录中…';
          try {
            await YKT.loginBySms({ phone, code, server: selServer });
            draft.phone = phone;
            draft.editYkt = false;
            ctx.toast('雨课堂登录成功');
            if (p.isConnected) renderYkt(p, ctx);
          } catch (err) {
            btn.disabled = false;
            btn.textContent = '验证码登录';
            setStatus(msgEl, err.message || '登录失败', 'err');
          }
        };
      } else {
        tabBody.innerHTML = `
          <div class="ykt-form-stack">
            <input class="ios-input" id="obYktUser" type="text" placeholder="手机号或邮箱" aria-label="手机号或邮箱" value="${esc(draft.phone || '')}">
            <div class="password-field">
              <input class="ios-input" id="obYktPwd" type="password" placeholder="密码" aria-label="密码">
              <button type="button" id="obYktEye" aria-label="显示密码">${I.eye}</button>
            </div>
            <div class="ob-status" id="obYktPwdMsg" role="status"></div>
            <button type="button" class="btn primary" id="obYktPwdGo">密码登录</button>
          </div>`;
        wireEye(tabBody.querySelector('#obYktEye'), tabBody.querySelector('#obYktPwd'), I);
        const msgEl = tabBody.querySelector('#obYktPwdMsg');
        tabBody.querySelector('#obYktPwdGo').onclick = async e => {
          const u = tabBody.querySelector('#obYktUser').value.trim();
          const pw = tabBody.querySelector('#obYktPwd').value;
          if (!u || !pw) return setStatus(msgEl, '请填写账号与密码', 'err');
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.innerHTML = '<span class="spin"></span> 登录中…';
          try {
            const cap = await YKT.runTencentCaptcha();
            await YKT.loginByPassword({ account: u, password: pw, server: selServer, ticket: cap.ticket, rand: cap.randstr });
            if (/^1\d{10}$/.test(u)) draft.phone = u;
            draft.editYkt = false;
            ctx.toast('雨课堂登录成功');
            if (p.isConnected) renderYkt(p, ctx);
          } catch (err) {
            btn.disabled = false;
            btn.textContent = '密码登录';
            if (!err.cancelled) setStatus(msgEl, err.message || '登录失败', 'err');
          }
        };
      }
    };

    p.querySelectorAll('#obYktNodes [data-srv]').forEach(b => {
      b.onclick = () => {
        selServer = b.dataset.srv;
        if (window.YKT) YKT.setActiveServer(selServer);
        p.querySelectorAll('#obYktNodes [data-srv]').forEach(x => x.classList.toggle('on', x === b));
        if (loginTab === 'qr') renderTab();
      };
    });
    ctx.setupSeg(p.querySelector('#obYktForm'), val => {
      loginTab = val;
      draft.yktTab = val;
      renderTab();
    });
    renderTab();
  }

  /* =========================================================
   * 5. 超星学习通（扫码 / 手机号密码 + 自动作业提醒） (#obcx)
   * ========================================================= */
  function renderCx(p, ctx) {
    cleanup();
    const I = ctx.I;
    const sess = window.CX ? CX.getSession() : null;
    const loggedIn = !!(sess && !sess.isExpired);
    const showForm = !loggedIn || draft.editCx;
    const prefs = window.CX ? CX.getPrefs() : { autoSyncTasks: true };
    const savedCount = window.CX ? CX.getAccounts().length : 0;
    const activeCourses = loggedIn && window.CX ? (CX.getCache()?.courses || []).filter(c => !c.archived).length : 0;
    let loginTab = draft.cxTab || 'qr';

    const autoRowHtml = `
      <div class="ob-switch-row" style="margin-bottom:14px">
        <div class="ob-switch-txt">
          <b>自动同步待交作业到待办清单</b>
          <small>登录与刷新后自动汇总截止时间并开启截止前本机提醒</small>
        </div>
        <button type="button" class="ios-switch${prefs.autoSyncTasks ? ' on' : ''}" id="obCxAutoSw" role="switch" aria-checked="${!!prefs.autoSyncTasks}" aria-label="自动同步待交作业到待办清单"></button>
      </div>`;

    const boundHtml = !loggedIn ? '' : `
      <div class="ob-bound-card">
        <div class="ob-bound-top">
          <span class="ob-bound-badge">${I.tick}</span>
          <div class="ob-bound-info">
            <b>${esc(sess.name || '学习通已登录')}</b>
            <small>${esc([sess.school || '超星学习通', activeCourses ? `${activeCourses} 门在学课程` : ''].filter(Boolean).join(' · '))}</small>
          </div>
          <span class="cx-tag ok">在线</span>
        </div>
        <div class="ob-bound-foot">
          <span>支持多账号切换与课程课件离线索引</span>
          <button class="text-link" id="obCxEdit">切换 / 添加账号</button>
        </div>
      </div>
      ${autoRowHtml}
      <div class="ob-actions">
        <button class="btn primary" id="obCxNext">下一步：洗衣机与浴室 ${ctx.TT_CHEV_R}</button>
        <div class="ob-actions-row">
          <button class="btn ghost" id="obCxPrev">上一步</button>
        </div>
      </div>`;

    const formHtml = `
      <section class="card">
        <div class="ob-form" id="obCxForm">
          <div class="seg" id="obCxSeg" role="group" aria-label="学习通登录方式">
            <button type="button" class="seg-item${loginTab === 'qr' ? ' active' : ''}" data-value="qr">学习通扫码</button>
            <button type="button" class="seg-item${loginTab === 'pwd' ? ' active' : ''}" data-value="pwd">手机号密码</button>
          </div>
          <div id="obCxTabBody"></div>
          ${savedCount > 0 ? `<button type="button" class="btn ghost" id="obCxSavedBtn">选择已有账号 (${savedCount})</button>` : ''}
          ${loggedIn ? '<button type="button" class="btn ghost" id="obCxCancelEdit">取消切换</button>' : ''}
        </div>
      </section>
      ${autoRowHtml}
      <div class="ob-actions">
        <div class="ob-actions-row">
          <button class="btn ghost" id="obCxPrev">上一步</button>
          <button class="btn ghost" id="obCxSkip">跳过此步</button>
        </div>
      </div>`;

    p.innerHTML = wrapShell(4, ctx, `
      <div class="ob-step-head">
        <span class="ob-step-ico" style="--ob-ink:#1888BA">${I.cx}</span>
        <div class="ob-step-txt">
          <h2>超星学习通</h2>
          <p>用于查阅下载课程资料与章节课件、汇总作业与考试截止提醒及课程通知。</p>
        </div>
      </div>
      <div class="ob-cap-list">
        <span class="ob-cap">${I.download || I.export}课件下载</span>
        <span class="ob-cap">${I.folder || I.book}章节资料</span>
        <span class="ob-cap">${I.bell || I.tick}作业提醒</span>
        <span class="ob-cap">${I.message}课程通知</span>
      </div>
      ${showForm ? formHtml : boundHtml}`);

    wireShell(p, 4, ctx);

    const autoSw = p.querySelector('#obCxAutoSw');
    if (autoSw && window.CX) {
      autoSw.onclick = () => {
        const next = !CX.getPrefs().autoSyncTasks;
        CX.updatePrefs({ autoSyncTasks: next });
        autoSw.classList.toggle('on', next);
        autoSw.setAttribute('aria-checked', String(next));
      };
    }

    p.querySelector('#obCxPrev').onclick = () => {
      cleanup();
      draft.editCx = false;
      ctx.switchTab('obykt', true, true);
    };

    if (!showForm) {
      p.querySelector('#obCxEdit').onclick = () => {
        draft.editCx = true;
        renderCx(p, ctx);
      };
      wireNext(p.querySelector('#obCxNext'), ctx, 'oblife');
      return;
    }

    p.querySelector('#obCxSkip').onclick = () => {
      cleanup();
      draft.editCx = false;
      ctx.switchTab('oblife', true, false);
    };
    const cancelBtn = p.querySelector('#obCxCancelEdit');
    if (cancelBtn) cancelBtn.onclick = () => {
      cleanup();
      draft.editCx = false;
      renderCx(p, ctx);
    };
    const savedBtn = p.querySelector('#obCxSavedBtn');
    if (savedBtn && window.CxUI && ctx.cxCtx) {
      savedBtn.onclick = () => CxUI.openAuthSheet(ctx.cxCtx(), () => {
        draft.editCx = false;
        if (p.isConnected) renderCx(p, ctx);
      });
    }

    const tabBody = p.querySelector('#obCxTabBody');
    const isCoarse = (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) || window.innerWidth <= 600;

    const afterCxLogin = () => {
      draft.editCx = false;
      if (window.CX) CX.getCourses({ force: true }).catch(() => {});
      if (p.isConnected) renderCx(p, ctx);
    };

    const renderTab = () => {
      cleanup();
      if (!window.CX || !tabBody.isConnected) return;
      if (loginTab === 'qr') {
        const myGen = ++cxQrGen;
        let qrState = null;
        tabBody.innerHTML = `
          <div class="cx-qr-box">
            <div class="cx-qr-frame" id="obCxQrBox"><span class="cx-qr-status">加载二维码...</span></div>
            <div class="cx-qr-status" id="obCxQrStatus" aria-live="polite">正在获取学习通登录二维码</div>
          </div>`;
        const loadQr = async () => {
          if (cxQrTimer) { clearTimeout(cxQrTimer); cxQrTimer = null; }
          cxLogin?.abort();
          cxLogin = new AbortController();
          const { signal } = cxLogin;
          const gen = ++cxQrGen;
          tabBody.innerHTML = `
            <div class="cx-qr-box">
              <div class="cx-qr-frame"><span class="cx-qr-status">加载二维码...</span></div>
              <div class="cx-qr-status" id="obCxQrStatus" aria-live="polite">正在获取学习通登录二维码</div>
            </div>`;
          try {
            const nextQr = await CX.initQrLogin(signal);
            if (!tabBody.isConnected || loginTab !== 'qr' || gen !== cxQrGen) return;
            qrState = nextQr;
            tabBody.innerHTML = `
              <div class="cx-qr-box">
                <div class="cx-qr-frame"><img id="obCxQrImg" src="${qrState.qrDataUrl}" alt="学习通登录二维码"></div>
                <div class="cx-qr-status" id="obCxQrStatus" aria-live="polite">请使用学习通 App 扫码确认</div>
                <div class="cx-qr-tip">本机单设备登录可先保存图片，再打开学习通「扫一扫 → 相册」识别</div>
                <div class="cx-qr-actions">
                  <button type="button" class="btn ghost" id="obCxQrRefresh">刷新二维码</button>
                  <button type="button" class="btn ${isCoarse ? 'primary' : 'ghost'}" id="obCxQrSave">保存图片</button>
                </div>
              </div>`;
            tabBody.querySelector('#obCxQrRefresh').onclick = loadQr;
            tabBody.querySelector('#obCxQrSave').onclick = () => {
              const b64 = qrState.qrDataUrl.split(',')[1] || '';
              if (window.HXNative && HXNative.exportFile) {
                HXNative.exportFile(b64, '学习通登录二维码.png', 'image/png');
              } else {
                const a = document.createElement('a');
                a.href = qrState.qrDataUrl;
                a.download = '学习通登录二维码.png';
                a.click();
              }
              ctx.toast('已保存二维码，可在学习通相册扫码');
            };
            const poll = async () => {
              if (!tabBody.isConnected || loginTab !== 'qr' || gen !== cxQrGen || !qrState) return;
              try {
                const st = await CX.pollQrStatus(qrState, signal);
                if (!tabBody.isConnected || loginTab !== 'qr' || gen !== cxQrGen) return;
                if (st.cookie) qrState.cookie = st.cookie;
                const stEl = tabBody.querySelector('#obCxQrStatus');
                if (st.state === 'confirmed') {
                  if (cxQrTimer) { clearTimeout(cxQrTimer); cxQrTimer = null; }
                  ctx.toast(`已登录 ${st.session.name}`);
                  afterCxLogin();
                  return;
                }
                if (st.state === 'expired') {
                  if (stEl) stEl.textContent = '二维码已过期，请点击刷新';
                  return;
                }
                if (stEl && st.message) stEl.textContent = st.message;
              } catch (e) {
                if (signal.aborted || gen !== cxQrGen) return;
                tabBody.querySelector('#obCxQrStatus').textContent = e.message || '暂时无法获取扫码状态';
              }
              if (tabBody.isConnected && loginTab === 'qr' && gen === cxQrGen) {
                cxQrTimer = setTimeout(poll, 2000);
              }
            };
            cxQrTimer = setTimeout(poll, 2000);
          } catch (e) {
            if (!tabBody.isConnected || loginTab !== 'qr' || gen !== cxQrGen) return;
            tabBody.innerHTML = `<div class="cx-empty">${esc(e.message || '二维码获取失败')}<br><button type="button" class="btn ghost" id="obCxQrRetry">重试</button></div>`;
            tabBody.querySelector('#obCxQrRetry').onclick = loadQr;
          }
        };
        if (myGen === cxQrGen) loadQr();
      } else {
        const prePhone = draft.phone || Store.state.settings.washerPhone || Store.state.settings.bathPhone || '';
        tabBody.innerHTML = `
          <form class="cx-form-stack" id="obCxPwdForm">
            <label class="cx-sr" for="obCxPhone">学习通绑定手机号</label>
            <input class="ios-input" id="obCxPhone" type="tel" inputmode="numeric" autocomplete="username" aria-label="学习通绑定手机号" placeholder="学习通绑定手机号" value="${esc(prePhone)}">
            <div class="password-field">
              <label class="cx-sr" for="obCxPwd">学习通登录密码</label>
              <input class="ios-input" id="obCxPwd" type="password" autocomplete="current-password" aria-label="学习通登录密码" placeholder="登录密码">
              <button type="button" id="obCxEye" aria-label="显示密码">${I.eye}</button>
            </div>
            <div class="ob-status" id="obCxPwdMsg" role="status"></div>
            <button type="submit" class="btn primary" id="obCxPwdGo">登录学习通</button>
          </form>`;
        wireEye(tabBody.querySelector('#obCxEye'), tabBody.querySelector('#obCxPwd'), I);
        const msgEl = tabBody.querySelector('#obCxPwdMsg');
        tabBody.querySelector('#obCxPwdForm').onsubmit = async e => {
          e.preventDefault();
          const phone = tabBody.querySelector('#obCxPhone').value.trim();
          const pwd = tabBody.querySelector('#obCxPwd').value;
          if (!phone || !pwd) return setStatus(msgEl, '请填写手机号与密码', 'err');
          const btn = tabBody.querySelector('#obCxPwdGo');
          if (btn.disabled) return;
          cxLogin = new AbortController();
          const { signal } = cxLogin;
          btn.disabled = true;
          btn.innerHTML = '<span class="spin"></span> 登录中…';
          setStatus(msgEl, '');
          try {
            const s = await CX.loginWithPassword(phone, pwd, signal);
            if (signal.aborted || !btn.isConnected) return;
            if (/^1\d{10}$/.test(phone)) draft.phone = phone;
            ctx.toast(`已登录 ${s.name}`);
            afterCxLogin();
          } catch (err) {
            if (signal.aborted || !btn.isConnected) return;
            btn.disabled = false;
            btn.textContent = '登录学习通';
            setStatus(msgEl, err.message || '登录失败', 'err');
          }
        };
      }
    };

    ctx.setupSeg(p.querySelector('#obCxForm'), val => {
      loginTab = val;
      draft.cxTab = val;
      renderTab();
    });
    renderTab();
  }

  /* =========================================================
   * 6. 洗衣机（智慧笑联）与浴室热水（凯路水控） (#oblife)
   * ========================================================= */
  function renderLife(p, ctx) {
    cleanup();
    const I = ctx.I;
    const s = Store.state.settings;
    const xlAuth = window.Xiaolian ? Xiaolian.auth() : null;
    const curCampus = activeCampus(ctx);
    const washerPrefill = (s.washerPhone || '').trim() || (xlAuth?.mobile || '') || draft.phone || '';
    const bathPrefill = (s.bathPhone || '').trim();
    let xlMode = draft.xlTab || 'pwd';

    p.innerHTML = wrapShell(5, ctx, `
      <div class="ob-step-head">
        <span class="ob-step-ico" style="--ob-ink:#078579">${I.washer}</span>
        <div class="ob-step-txt">
          <h2>洗衣机与浴室热水</h2>
          <p>登录智慧笑联即可扫码选模式启动洗衣机；填写手机号即可用校园卡给洗衣与浴室充值。</p>
        </div>
      </div>

      <section class="card">
        <div class="ob-subcard-head">
          <div class="ob-subcard-title">
            <span class="ob-acc-ico" style="--ob-ink:#2479ae">${I.washer}</span>
            <div>
              <h3>洗衣机 · 智慧笑联</h3>
              <small>扫码启动洗衣机与校园卡充值</small>
            </div>
          </div>
          <span class="ykt-pill ${xlAuth ? 'ok' : 'muted'}">${xlAuth ? '已登录' : '未登录'}</span>
        </div>

        ${xlAuth ? `
          <div class="ob-bound-card" style="margin-bottom:12px">
            <div class="ob-bound-top">
              <span class="ob-bound-badge">${I.tick}</span>
              <div class="ob-bound-info">
                <b>${esc(xlAuth.name || '智慧笑联账号')}</b>
                <small>${esc(xlAuth.mobile || '已登录笑联')}</small>
              </div>
              <button type="button" class="text-link" id="obXlLogout">切换账号</button>
            </div>
          </div>
        ` : `
          <div class="ob-form" id="obXlForm" style="margin-bottom:14px">
            <div class="seg" id="obXlSeg" role="group" aria-label="智慧笑联登录方式">
              <button type="button" class="seg-item ${xlMode === 'pwd' ? 'active' : ''}" data-value="pwd">密码登录</button>
              <button type="button" class="seg-item ${xlMode === 'sms' ? 'active' : ''}" data-value="sms">短信注册</button>
            </div>
            <input class="ios-input" id="obXlMobile" type="tel" maxlength="11" inputmode="numeric" placeholder="笑联手机号（11 位）" value="${esc(washerPrefill)}">
            <div class="password-field" id="obXlPwdWrap" style="display:${xlMode === 'pwd' ? 'flex' : 'none'}">
              <input class="ios-input" id="obXlPwd" type="password" maxlength="20" placeholder="笑联密码">
              <button type="button" id="obXlEye" aria-label="显示密码">${I.eye}</button>
            </div>
            <div id="obXlSmsBox" style="display:${xlMode === 'sms' ? 'grid' : 'none'};gap:10px">
              <div class="ykt-sms-row">
                <input class="ios-input" id="obXlCode" type="tel" maxlength="6" inputmode="numeric" placeholder="短信验证码">
                <button type="button" class="btn ghost" id="obXlSend">发送验证码</button>
              </div>
              <input class="ios-input" id="obXlNewPwd" type="password" maxlength="20" placeholder="新密码（8-20 位含大小写与数字）">
              <div style="text-align:right"><button type="button" class="text-link" id="obXlResetHint">已注册过笑联？直接重置密码</button></div>
            </div>
            <div class="ob-status" id="obXlMsg" role="status"></div>
            <button type="button" class="btn ghost" id="obXlSubmit">登录智慧笑联</button>
          </div>
        `}

        <div class="ob-divider"></div>
        <div class="ob-field" style="margin-top:12px">
          <label class="ob-label" for="obWasherPhone"><span>洗衣机充值手机号</span><span>慧新易校代充</span></label>
          <input class="ios-input" id="obWasherPhone" type="tel" maxlength="11" inputmode="numeric" placeholder="11 位智慧笑联手机号（选填）" value="${esc((s.washerPhone || '').trim())}">
        </div>
      </section>

      <section class="card">
        <div class="ob-subcard-head">
          <div class="ob-subcard-title">
            <span class="ob-acc-ico" style="--ob-ink:#078579">${I.droplet}</span>
            <div>
              <h3>浴室热水 · 凯路水控</h3>
              <small>${curCampus === 'xc' ? '宣城校区水控账户' : '合肥校区水控账户'}</small>
            </div>
          </div>
          <span class="ykt-pill ${/^1\d{10}$/.test(bathPrefill) ? 'ok' : 'muted'}">${/^1\d{10}$/.test(bathPrefill) ? '已填写' : '选填'}</span>
        </div>
        <div class="ob-form">
          <div class="ob-field">
            <label class="ob-label" for="obBathPhone"><span>浴室绑定手机号</span><span>用于余额查询与充值</span></label>
            <input class="ios-input" id="obBathPhone" type="tel" maxlength="11" inputmode="numeric" placeholder="11 位凯路水控手机号（选填）" value="${esc(bathPrefill)}">
          </div>
          <div class="ob-inline-chip">
            <button type="button" class="chip-btn small" id="obCopyPhone">同洗衣机手机号</button>
          </div>
        </div>
      </section>

      <div class="ob-status" id="obLifeMsg" role="status"></div>

      <div class="ob-actions">
        <button class="btn primary" id="obLifeSave">保存并继续 ${ctx.TT_CHEV_R}</button>
        <div class="ob-actions-row">
          <button class="btn ghost" id="obLifePrev">上一步</button>
          <button class="btn ghost" id="obLifeSkip">跳过此步</button>
        </div>
      </div>`);

    wireShell(p, 5, ctx);

    const wInput = p.querySelector('#obWasherPhone');
    const bInput = p.querySelector('#obBathPhone');
    const lifeMsg = p.querySelector('#obLifeMsg');

    const logoutBtn = p.querySelector('#obXlLogout');
    if (logoutBtn && window.Xiaolian) {
      logoutBtn.onclick = () => {
        Xiaolian.clearAuth();
        ctx.toast('已退出智慧笑联');
        renderLife(p, ctx);
      };
    }

    const xlForm = p.querySelector('#obXlForm');
    if (xlForm && window.Xiaolian) {
      const mobEl = p.querySelector('#obXlMobile');
      const pwdEl = p.querySelector('#obXlPwd');
      const xlMsg = p.querySelector('#obXlMsg');
      const submitBtn = p.querySelector('#obXlSubmit');
      const resetHint = p.querySelector('#obXlResetHint');
      wireEye(p.querySelector('#obXlEye'), pwdEl, I);

      const mobVal = () => mobEl.value.trim();
      const submitLabel = () => xlMode === 'pwd'
        ? '登录智慧笑联'
        : (Xiaolian.regHint.get(mobVal()) ? '重置密码并登录' : '注册并登录笑联');
      const syncXlLabels = () => {
        submitBtn.textContent = submitLabel();
        if (resetHint) {
          resetHint.textContent = Xiaolian.regHint.get(mobVal())
            ? '未注册过？切换为新注册'
            : '已注册过笑联？直接重置密码';
        }
      };

      ctx.setupSeg(xlForm, v => {
        xlMode = v;
        draft.xlTab = v;
        p.querySelector('#obXlPwdWrap').style.display = v === 'pwd' ? 'flex' : 'none';
        p.querySelector('#obXlSmsBox').style.display = v === 'sms' ? 'grid' : 'none';
        setStatus(xlMsg, '');
        syncXlLabels();
      });
      mobEl.addEventListener('input', syncXlLabels);
      syncXlLabels();

      resetHint.onclick = () => {
        const mob = mobVal();
        if (!/^1\d{10}$/.test(mob)) return setStatus(xlMsg, '请先输入 11 位手机号', 'err');
        if (Xiaolian.regHint.get(mob)) Xiaolian.regHint.clear(mob);
        else Xiaolian.regHint.set(mob);
        syncXlLabels();
      };

      p.querySelector('#obXlSend').onclick = async () => {
        const mob = mobVal();
        if (!/^1\d{10}$/.test(mob)) return setStatus(xlMsg, '请输入 11 位手机号', 'err');
        const btn = p.querySelector('#obXlSend');
        btn.disabled = true;
        btn.textContent = '发送中…';
        setStatus(xlMsg, '');
        try {
          await Xiaolian.sendSms(mob);
          draft.phone = mob;
          ctx.toast('验证码已发送');
          let cd = 60;
          btn.textContent = cd + 's';
          xlSmsTimer = setInterval(() => {
            cd--;
            if (!btn.isConnected || cd <= 0) {
              clearInterval(xlSmsTimer); xlSmsTimer = null;
              if (btn.isConnected) { btn.disabled = false; btn.textContent = '发送验证码'; }
            } else {
              btn.textContent = cd + 's';
            }
          }, 1000);
        } catch (e) {
          btn.disabled = false;
          btn.textContent = '发送验证码';
          setStatus(xlMsg, e.message || '发送失败', 'err');
        }
      };

      submitBtn.onclick = async () => {
        const mob = mobVal();
        if (!/^1\d{10}$/.test(mob)) return setStatus(xlMsg, '请输入 11 位手机号', 'err');
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span class="spin"></span> 正在登录…';
        setStatus(xlMsg, '');
        let resetDone = false;
        try {
          let auth;
          if (xlMode === 'pwd') {
            const pwd = pwdEl.value;
            if (!pwd) throw new Error('请输入笑联密码');
            auth = await Xiaolian.login(mob, pwd);
          } else {
            const code = p.querySelector('#obXlCode').value.trim();
            const npwd = p.querySelector('#obXlNewPwd').value;
            if (!/^\d{4,6}$/.test(code)) throw new Error('请输入短信验证码');
            if (!/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)^.{8,20}$/.test(npwd)) {
              throw new Error('密码需 8-20 位，包含大小写字母和数字');
            }
            if (Xiaolian.regHint.get(mob)) {
              await Xiaolian.resetPassword(mob, code, npwd);
              auth = await Xiaolian.login(mob, npwd);
              resetDone = true;
            } else {
              try {
                auth = await Xiaolian.register(mob, code, npwd);
                Xiaolian.regHint.clear(mob);
              } catch (err) {
                if (!/已.{0,3}注册|注册过|已存在/.test(err.message || '')) throw err;
                Xiaolian.regHint.set(mob);
                try {
                  await Xiaolian.resetPassword(mob, code, npwd);
                  auth = await Xiaolian.login(mob, npwd);
                  resetDone = true;
                } catch (e2) {
                  if (!/验证码/.test(e2.message || '')) throw e2;
                  throw new Error('该手机号已注册，请重新点击「发送验证码」获取新验证码后再提交');
                }
              }
            }
          }
          draft.phone = mob;
          if (!(Store.state.settings.washerPhone || '').trim()) {
            Store.updateSettings({ washerPhone: mob });
          }
          ctx.toast((resetDone ? '密码已重置并登录' : '笑联登录成功') + (auth.name ? ' · ' + auth.name : ''));
          if (p.isConnected) renderLife(p, ctx);
        } catch (e) {
          if (p.isConnected) {
            setStatus(xlMsg, e.message || '登录失败', 'err');
            submitBtn.disabled = false;
            syncXlLabels();
          }
        }
      };
    }

    p.querySelector('#obCopyPhone').onclick = () => {
      const src = wInput.value.trim() || (p.querySelector('#obXlMobile')?.value || '').trim() || (xlAuth?.mobile || '') || draft.phone;
      if (!/^1\d{10}$/.test(src)) return ctx.toast('请先填写 11 位洗衣机手机号', false);
      bInput.value = src;
      if (!wInput.value.trim()) wInput.value = src;
      ctx.toast('已填入手机号');
    };

    if (draft.goal?.route==='oblife') p.querySelector('#obLifeSave').textContent = draft.goal.label;
    p.querySelector('#obLifeSave').onclick = () => {
      const wp = wInput.value.trim();
      const bp = bInput.value.trim();
      if (wp && !/^1\d{10}$/.test(wp)) return setStatus(lifeMsg, '洗衣机手机号格式不正确（需 11 位数字）', 'err');
      if (bp && !/^1\d{10}$/.test(bp)) return setStatus(lifeMsg, '浴室手机号格式不正确（需 11 位数字）', 'err');
      const patch = {};
      if (wp !== (Store.state.settings.washerPhone || '')) {
        Store.state.real.washer = null;
        patch.washerPhone = wp;
      }
      if (bp !== (Store.state.settings.bathPhone || '')) {
        Store.state.real.bath = null;
        patch.bathPhone = bp;
      }
      const saved = Object.keys(patch).length > 0;
      if (saved) {
        Store.updateSettings(patch);
        if (wp) draft.phone = wp;
        else if (bp) draft.phone = bp;
      }
      if (draft.goal?.route==='oblife') return ctx.finishOnboarding(draft.goal.tab);
      ctx.switchTab('obdone', true, false);
      if (saved) ctx.toast('生活服务配置已保存');
    };

    p.querySelector('#obLifePrev').onclick = () => {
      cleanup();
      ctx.switchTab('obcx', true, true);
    };
    p.querySelector('#obLifeSkip').onclick = () => {
      cleanup();
      ctx.switchTab('obdone', true, false);
    };
  }

  /* =========================================================
   * 7. 外观速配与配置完成 (#obdone)
   * ========================================================= */
  function renderDone(p, ctx) {
    cleanup();
    const I = ctx.I;
    const summary = accountSummary(ctx);
    const prefs = window.Appearance?.get ? Appearance.get() : { theme: 'auto', accent: 'sky' };
    const {classicKeys, filmKeys} = Appearance;
    const themeChoices = window.Appearance?.choices?.theme || { auto: '跟随系统', light: '浅色', dark: '深色' };
    const hasNativeNotify = !!(window.HXNative && HXNative.hasNotificationPermission);
    const needNotify = hasNativeNotify && !HXNative.hasNotificationPermission();

    p.innerHTML = wrapShell(6, ctx, `
      <div class="section-title ob-done-count">校园账号　${summary.doneCount} / ${summary.total}</div>
      ${accountChecklistHtml(summary, ctx, '去配置')}

      <div class="section-title">外观</div>
      <section class="card ob-look-card">
        <div class="style-line">
          <span>模式</span>
          <div class="seg" id="obDoneTheme" role="group" aria-label="深浅模式">
            ${Object.entries(themeChoices).map(([v, label]) =>
              `<button type="button" class="seg-item ${prefs.theme === v ? 'active' : ''}" data-value="${v}">${esc(label)}</button>`
            ).join('')}
          </div>
        </div>
        <h3>经典校园</h3>
        <div class="theme-choices classics">${Appearance.samples(classicKeys,'data-ob-accent')}</div>
        <h3>电影光影</h3>
        <div class="theme-choices">${Appearance.samples(filmKeys,'data-ob-accent')}</div>
      </section>

      ${needNotify ? `
        <div class="notify-tip" id="obNotifyTip" style="margin:0 0 14px">
          <span>开启系统通知，可及时收到低电费预警、学习通作业截止与洗衣完成提醒</span>
          <button type="button" class="text-link" id="obGrantNotify">开启通知</button>
        </div>` : ''}

      <div class="ob-actions">
        <button class="btn primary" id="obEnterApp">进入工大盒子</button>
      </div>`);

    wireShell(p, 6, ctx);

    p.querySelectorAll('[data-ob-go]').forEach(btn => {
      btn.onclick = () => ctx.switchTab(btn.dataset.obGo, true, true);
    });

    ctx.setupSeg(p.querySelector('.ob-look-card'), v => {
      Store.updateSettings({ theme: v });
      ctx.applyTheme();
    });
    const swatches = p.querySelectorAll('[data-ob-accent]');
    swatches.forEach(btn => {
      btn.onclick = () => {
        swatches.forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
        Store.updateSettings({ accent: btn.dataset.obAccent });
        ctx.applyTheme();
      };
    });

    const grantBtn = p.querySelector('#obGrantNotify');
    if (grantBtn) {
      grantBtn.onclick = async () => {
        const ok = await ctx.ensureNativeNotifyPermission();
        if (ok) p.querySelector('#obNotifyTip')?.remove();
        ctx.toast(ok ? '已开启系统通知' : '未获得通知权限，可在系统设置中开启', ok);
      };
    }

    p.querySelector('#obEnterApp').onclick = () => ctx.finishOnboarding();
  }

  return {
    STEPS,
    isRoute,
    cleanup,
    resetDraft,
    accountSummary,
    renderWelcome,
    renderHuixin,
    renderPortal,
    renderYkt,
    renderCx,
    renderLife,
    renderDone
  };
})();
