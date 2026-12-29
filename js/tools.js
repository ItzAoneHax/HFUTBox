/* =========================================================
 * 校园工具集：番茄专注 · 倒数日 · 绩点模拟 · 灵感签 · 每日一签
 * 全部纯本地持久化，零网络依赖，清空本机数据时统一清理。
 * ========================================================= */
window.CampusTools = (() => {
  'use strict';

  const FOCUS_KEY = 'campus.focus.v1';
  const CD_KEY = 'campus.countdown.v1';
  const GPA_KEY = 'campus.gpa.v1';
  const MEAL_KEY = 'campus.meals.v1';

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  function readJson(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(key));
      return v == null ? fallback : v;
    } catch { return fallback; }
  }
  function writeJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; }
    catch { window.dispatchEvent(new Event('storage-failed')); return false; }
  }

  /* ---------- 每日诗签（简洁短句，首条为合工大校训） ---------- */
  const QUOTES = [
    { text: '厚德 · 笃学 · 崇实 · 尚新', from: '合肥工业大学' },
    { text: '将逝的夜，醉了的星顷刻闪出了光亮', from: '泰戈尔' },
    { text: '星光不问赶路人，时光不负有心人', from: '' },
    { text: '凡是过往，皆为序章', from: '莎士比亚' },
    { text: '山高路远，看世界，也找自己', from: '' },
    { text: '知行合一，止于至善', from: '' },
    { text: '且将新火试新茶，诗酒趁年华', from: '苏轼' },
    { text: '行而不辍，未来可期', from: '' },
    { text: '心有所期，全力以赴，定有所成', from: '' },
    { text: '风起于青萍之末，浪成于微澜之间', from: '宋玉' },
    { text: '博观而约取，厚积而薄发', from: '苏轼' },
    { text: '今日事，今日毕，明朝自清风', from: '' }
  ];
  let quoteIdx = (() => {
    const d = new Date();
    return (d.getFullYear() * 31 + d.getMonth() * 13 + d.getDate()) % QUOTES.length;
  })();
  const currentQuote = () => QUOTES[quoteIdx % QUOTES.length];
  const nextQuote = () => {
    quoteIdx = (quoteIdx + 1) % QUOTES.length;
    return currentQuote();
  };

  /* ---------- 番茄专注引擎（跨页面持久化计时 + 本周 7 天进度） ---------- */
  const FOCUS_PRESETS = { focus: [15, 25, 45, 60], break: [5, 10, 15] };
  const DEFAULT_TAGS = ['自习', '复习', '作业', '阅读'];

  function loadFocus() {
    const raw = readJson(FOCUS_KEY, null);
    const base = {
      running: false, endAt: 0, leftSec: 25 * 60, totalSec: 25 * 60,
      phase: 'focus', tag: '自习', preset: 25, days: {}, logs: []
    };
    const st = Object.assign(base, raw && typeof raw === 'object' ? raw : {});
    if (!st.days || typeof st.days !== 'object') st.days = {};
    if (!Array.isArray(st.logs)) st.logs = [];
    if (!st.totalSec || st.totalSec < 60) st.totalSec = 25 * 60;
    if (st.running && st.endAt > 0) {
      const rem = Math.ceil((st.endAt - Date.now()) / 1000);
      if (rem <= 0) {
        completeSession(st, Math.max(1, Math.round(st.totalSec / 60)), false);
      } else {
        st.leftSec = rem;
      }
    }
    return st;
  }

  let focusState = loadFocus();
  let focusInterval = null;
  const focusListeners = new Set();

  function saveFocus() {
    writeJson(FOCUS_KEY, focusState);
  }
  function notifyFocus(done) {
    focusListeners.forEach(fn => { try { fn(focusState, done); } catch {} });
  }

  function completeSession(st, mins, notify = true) {
    const wasFocus = st.phase === 'focus';
    st.running = false;
    st.endAt = 0;
    if (wasFocus && mins >= 1) {
      const today = fmtDate(new Date());
      const cur = st.days[today] || { mins: 0, count: 0 };
      st.days[today] = { mins: cur.mins + mins, count: cur.count + 1 };
      st.logs.unshift({ ts: Date.now(), mins, tag: st.tag || '自习' });
      st.logs = st.logs.slice(0, 30);
    }
    st.phase = wasFocus ? 'break' : 'focus';
    const nextMin = wasFocus ? 5 : (st.preset || 25);
    st.totalSec = nextMin * 60;
    st.leftSec = st.totalSec;
    saveFocus();
    if (notify) {
      if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
      notifyFocus(wasFocus ? mins : 0);
    }
  }

  function ensureTicker() {
    if (focusInterval) return;
    focusInterval = setInterval(() => {
      if (!focusState.running) {
        clearInterval(focusInterval);
        focusInterval = null;
        return;
      }
      const rem = Math.ceil((focusState.endAt - Date.now()) / 1000);
      if (rem <= 0) {
        clearInterval(focusInterval);
        focusInterval = null;
        completeSession(focusState, Math.max(1, Math.round(focusState.totalSec / 60)), true);
        return;
      }
      focusState.leftSec = rem;
      notifyFocus(null);
    }, 500);
  }
  if (focusState.running) ensureTicker();

  function fmtTimer(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60), r = s % 60;
    return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
  }

  function focusWeekStats() {
    const today = fmtDate(new Date());
    const d = new Date(today + 'T12:00:00');
    const dow = d.getDay() || 7;
    const monday = addDays(today, 1 - dow);
    const wkNames = ['一', '二', '三', '四', '五', '六', '日'];
    const days = [];
    let doneDays = 0, weekMins = 0;
    for (let i = 0; i < 7; i++) {
      const date = addDays(monday, i);
      const rec = focusState.days[date];
      const mins = rec?.mins || 0;
      if (mins > 0) doneDays++;
      weekMins += mins;
      days.push({ date, wk: wkNames[i], mins, isToday: date === today });
    }
    const todayRec = focusState.days[today] || { mins: 0, count: 0 };
    return { doneDays, weekMins, todayMins: todayRec.mins, todayCount: todayRec.count, days };
  }

  const focusApi = {
    get state() { return focusState; },
    fmtTimer,
    weekStats: focusWeekStats,
    subscribe(fn) {
      focusListeners.add(fn);
      return () => focusListeners.delete(fn);
    },
    setTag(tag) {
      focusState.tag = String(tag || '自习').trim().slice(0, 14) || '自习';
      saveFocus();
      notifyFocus(null);
    },
    setPhase(phase) {
      if (focusState.running) return;
      focusState.phase = phase === 'break' ? 'break' : 'focus';
      const mins = focusState.phase === 'break' ? 5 : (focusState.preset || 25);
      focusState.totalSec = focusState.leftSec = mins * 60;
      saveFocus();
      notifyFocus(null);
    },
    setMinutes(mins) {
      if (focusState.running) return;
      const m = Math.max(1, Math.min(180, Math.round(mins)));
      if (focusState.phase === 'focus') focusState.preset = m;
      focusState.totalSec = focusState.leftSec = m * 60;
      saveFocus();
      notifyFocus(null);
    },
    toggle() {
      if (focusState.running) {
        focusState.leftSec = Math.max(1, Math.ceil((focusState.endAt - Date.now()) / 1000));
        focusState.running = false;
        focusState.endAt = 0;
        clearInterval(focusInterval);
        focusInterval = null;
      } else {
        focusState.running = true;
        focusState.endAt = Date.now() + focusState.leftSec * 1000;
        ensureTicker();
      }
      saveFocus();
      notifyFocus(null);
    },
    reset() {
      focusState.running = false;
      focusState.endAt = 0;
      clearInterval(focusInterval);
      focusInterval = null;
      const m = focusState.phase === 'break' ? 5 : (focusState.preset || 25);
      focusState.totalSec = focusState.leftSec = m * 60;
      saveFocus();
      notifyFocus(null);
    },
    finishEarly() {
      const elapsedSec = focusState.totalSec - focusState.leftSec;
      const mins = Math.floor(elapsedSec / 60);
      clearInterval(focusInterval);
      focusInterval = null;
      completeSession(focusState, mins, true);
      return mins;
    }
  };

  /* 首页「专注自习」进度卡片 */
  function renderFocusHomeCard(box, { switchTab, I, chevr }) {
    const ws = focusWeekStats();
    const st = focusState;
    const pct = Math.round((ws.doneDays / 7) * 100);
    box.classList.add('focus-widget');
    box.classList.toggle('unused',!st.running && !ws.doneDays);
    box.innerHTML = `
      <div class="fw-top">
        <div class="fw-title-wrap">
          <span class="fw-dot${st.running ? ' live' : ''}"></span>
          <b>${st.running ? (st.phase === 'break' ? '休息中' : '专注中 · ' + esc(st.tag)) : '专注自习'}</b>
        </div>
        <button class="fw-pill${st.running ? ' active' : ''}" id="fwToggle" aria-label="${st.running ? '暂停专注' : '开始专注'}">
          ${st.running ? `${I.pause} <span class="fw-time">${fmtTimer(st.leftSec)}</span>` : `${I.play} <span>${st.preset} 分钟</span>`}
        </button>
      </div>
      <div class="fw-progress-row">
        <span class="fw-label">${I.tick} 本周专注${ws.todayMins ? ` · 今日 ${ws.todayMins}m` : ''}</span>
        <strong class="fw-days">${ws.doneDays}/7 天</strong>
      </div>
      <div class="fw-track" aria-hidden="true"><i style="width:${Math.max(ws.doneDays ? 10 : 0, pct)}%"></i></div>
      <div class="fw-dots" aria-hidden="true">${ws.days.map(d =>
        `<span class="${d.mins > 0 ? 'done' : ''}${d.isToday ? ' today' : ''}">${d.wk}</span>`).join('')}</div>`;
    box.onclick = e => {
      if (e.target.closest('#fwToggle')) {
        e.stopPropagation();
        focusApi.toggle();
        renderFocusHomeCard(box, { switchTab, I, chevr });
        return;
      }
      switchTab('focus');
    };
  }

  /* 完整番茄专注页 */
  function renderFocusPage(p, { I, setupSeg, toast, todayCourses }) {
    const R = 98, C = +(2 * Math.PI * R).toFixed(2);
    const courseTags = (todayCourses || []).map(c => c.n.replace(/（.*）$/, '').slice(0, 10)).filter(Boolean);
    const allTags = [...new Set([...courseTags.slice(0, 3), ...DEFAULT_TAGS, focusState.tag])];

    function paint() {
      const st = focusState;
      const ws = focusWeekStats();
      const ratio = st.totalSec > 0 ? Math.max(0, Math.min(1, st.leftSec / st.totalSec)) : 1;
      const dashOffset = +(C * (1 - ratio)).toFixed(2);
      const presets = FOCUS_PRESETS[st.phase];
      const elapsedMin = Math.floor((st.totalSec - st.leftSec) / 60);

      p.innerHTML = `
        <div class="seg" id="fcPhase">
          <button class="seg-item ${st.phase === 'focus' ? 'active' : ''}" data-value="focus">番茄专注</button>
          <button class="seg-item ${st.phase === 'break' ? 'active' : ''}" data-value="break">课间休息</button>
        </div>
        <section class="card focus-stage${st.running ? ' running' : ''}${st.phase === 'break' ? ' resting' : ''}">
          <div class="focus-ring-wrap">
            <svg class="focus-ring" viewBox="0 0 220 220" aria-hidden="true">
              <circle class="fr-track" cx="110" cy="110" r="${R}"/>
              <circle class="fr-bar" cx="110" cy="110" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="${dashOffset}"/>
            </svg>
            <div class="focus-center">
              <span class="focus-badge">${st.phase === 'break' ? '休息' : esc(st.tag)}</span>
              <b class="focus-clock" id="fcClock">${fmtTimer(st.leftSec)}</b>
              <small>${st.running ? '进行中' : Math.round(st.totalSec / 60) + ' 分钟'}</small>
            </div>
          </div>
          <div class="focus-presets" role="group" aria-label="时长">
            ${presets.map(m => `<button class="chip-btn${Math.round(st.totalSec / 60) === m ? ' on' : ''}" data-min="${m}" ${st.running ? 'disabled' : ''}>${m} 分钟</button>`).join('')}
          </div>
          ${st.phase === 'focus' ? `<div class="focus-tags" role="group" aria-label="专注主题">
            ${allTags.map(t => `<button class="chip-btn small${st.tag === t ? ' on' : ''}" data-tag="${esc(t)}">${esc(t)}</button>`).join('')}
          </div>` : ''}
          <div class="focus-actions">
            <button class="btn primary focus-main-btn" id="fcToggle">
              ${st.running ? `${I.pause} 暂停` : `${I.play} ${st.leftSec < st.totalSec ? '继续' : '开始'}`}
            </button>
            ${st.running || st.leftSec < st.totalSec ? `<button class="btn ghost focus-sub-btn" id="fcReset" aria-label="重置">${I.refresh}</button>` : ''}
            ${st.phase === 'focus' && elapsedMin >= 1 ? `<button class="btn ghost focus-sub-btn" id="fcFinish">完成</button>` : ''}
          </div>
        </section>

        <section class="card focus-week-card">
          <div class="fw-progress-row">
            <span class="fw-label">${I.tick} 本周打卡</span>
            <strong class="fw-days">${ws.doneDays}/7 天</strong>
          </div>
          <div class="fw-track"><i style="width:${Math.max(ws.doneDays ? 10 : 0, Math.round(ws.doneDays / 7 * 100))}%"></i></div>
          <div class="focus-week-grid">
            ${ws.days.map(d => `<div class="fw-day${d.mins > 0 ? ' done' : ''}${d.isToday ? ' today' : ''}">
              <span>周${d.wk}</span><b>${d.mins > 0 ? d.mins + 'm' : '·'}</b></div>`).join('')}
          </div>
          <div class="stat-row focus-stats">
            <div class="stat-cell"><div class="sc-num">${ws.todayMins}<small>分</small></div><div class="sc-label">今日专注</div></div>
            <div class="stat-cell"><div class="sc-num">${ws.todayCount}<small>次</small></div><div class="sc-label">今日完成</div></div>
            <div class="stat-cell"><div class="sc-num">${ws.weekMins}<small>分</small></div><div class="sc-label">本周累计</div></div>
          </div>
        </section>

        ${st.logs.length ? `<div class="section-title">最近记录</div>
        <div class="group">${st.logs.slice(0, 6).map(l => `
          <div class="group-row">
            <span class="menu-icon">${I.focus}</span>
            <span class="row-main"><span class="row-title">${esc(l.tag)}</span>
              <span class="row-sub">${new Date(l.ts).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span></span>
            <span class="row-value strong">${l.mins} 分钟</span>
          </div>`).join('')}</div>` : ''}`;

      setupSeg(p, v => {
        if (focusState.running) return toast('请先暂停计时', false);
        focusApi.setPhase(v);
        paint();
      });
      p.querySelector('#fcToggle').onclick = () => { focusApi.toggle(); paint(); };
      const resetBtn = p.querySelector('#fcReset');
      if (resetBtn) resetBtn.onclick = () => { focusApi.reset(); paint(); };
      const finishBtn = p.querySelector('#fcFinish');
      if (finishBtn) finishBtn.onclick = () => {
        const m = focusApi.finishEarly();
        toast(m >= 1 ? `已记录 ${m} 分钟` : '已结束');
        paint();
      };
      p.querySelectorAll('[data-min]').forEach(b => b.onclick = () => {
        focusApi.setMinutes(+b.dataset.min);
        paint();
      });
      p.querySelectorAll('[data-tag]').forEach(b => b.onclick = () => {
        focusApi.setTag(b.dataset.tag);
        paint();
      });
    }

    paint();
    if (p._unsubFocus) p._unsubFocus();
    p._unsubFocus = focusApi.subscribe((st, doneMins) => {
      if (!p.isConnected || !p.classList.contains('active')) return;
      if (doneMins != null) {
        if (doneMins > 0) toast(`完成 ${doneMins} 分钟专注`);
        paint();
        return;
      }
      const clock = p.querySelector('#fcClock');
      const bar = p.querySelector('.fr-bar');
      if (clock) clock.textContent = fmtTimer(st.leftSec);
      if (bar && st.totalSec > 0) {
        const ratio = Math.max(0, Math.min(1, st.leftSec / st.totalSec));
        bar.style.strokeDashoffset = (C * (1 - ratio)).toFixed(2);
      }
    });
  }

  /* ---------- 倒数日（融合缓存考试 + 自定义重要节点） ---------- */
  const CD_COLORS = ['#2F6FED', '#12947F', '#E0701E', '#4F63B5', '#D6456B', '#1888BA'];
  const CD_PRESETS = [
    { title: '四六级考试', offset: 45, color: '#2F6FED' },
    { title: '期末复习', offset: 30, color: '#E0701E' },
    { title: '寒暑假', offset: 60, color: '#12947F' },
    { title: '论文答辩', offset: 21, color: '#4F63B5' }
  ];

  function readCountdowns() {
    const arr = readJson(CD_KEY, []);
    return Array.isArray(arr) ? arr.filter(x => x && x.title && x.date) : [];
  }
  function saveCountdowns(list) { return writeJson(CD_KEY, list); }

  function daysDiff(targetDate, today) {
    return Math.round((Date.parse(targetDate) - Date.parse(today)) / 86400000);
  }

  function nearestCountdown(today) {
    const items = readCountdowns()
      .map(x => ({ ...x, days: daysDiff(x.date, today) }))
      .filter(x => x.days >= 0)
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || a.days - b.days);
    return items[0] || null;
  }

  function renderCountdownPage(p, { I, openSheet, closeSheet, confirmAction, toast, exams, openAgenda }) {
    const today = fmtDate(new Date());

    function openEditor(existing) {
      const isNew = !existing;
      const item = existing ? { ...existing } : {
        id: 'cd' + Date.now(), title: '', date: addDays(today, 14),
        color: CD_COLORS[0], pinned: false, createdAt: today
      };
      const sheet = openSheet(`
        <div class="sheet-title">${isNew ? '新建倒数日' : '编辑倒数日'}</div>
        <form class="task-form" id="cdForm">
          <input class="ios-input" id="cdTitle" maxlength="24" required placeholder="名称（如：四六级、放假）" value="${esc(item.title)}">
          <input class="ios-input" id="cdDate" type="date" required aria-label="目标日期" value="${esc(item.date)}">
          <div class="cd-colors" role="group" aria-label="标记色">
            ${CD_COLORS.map(c => `<button type="button" class="cd-swatch${item.color === c ? ' on' : ''}" data-c="${c}" style="--c:${c}" aria-pressed="${item.color === c}"></button>`).join('')}
          </div>
          <label class="cd-pin-row"><span>置顶优先</span>
            <button type="button" class="ios-switch${item.pinned ? ' on' : ''}" id="cdPin" role="switch" aria-checked="${!!item.pinned}"></button>
          </label>
          <button class="btn primary" id="cdSave">${isNew ? '添加' : '保存'}</button>
        </form>
        ${isNew ? '' : '<button class="btn ghost task-delete" id="cdDel">删除</button>'}`);
      sheet.querySelector('#cdTitle').focus();
      sheet.querySelectorAll('.cd-swatch').forEach(b => b.onclick = () => {
        item.color = b.dataset.c;
        sheet.querySelectorAll('.cd-swatch').forEach(x => {
          x.classList.toggle('on', x === b);
          x.setAttribute('aria-pressed', x === b);
        });
      });
      const pinBtn = sheet.querySelector('#cdPin');
      pinBtn.onclick = () => {
        item.pinned = !item.pinned;
        pinBtn.classList.toggle('on', item.pinned);
        pinBtn.setAttribute('aria-checked', item.pinned);
      };
      sheet.querySelector('#cdForm').onsubmit = e => {
        e.preventDefault();
        const title = sheet.querySelector('#cdTitle').value.trim();
        const date = sheet.querySelector('#cdDate').value;
        if (!title || !date) return;
        const list = readCountdowns();
        const next = isNew ? [{ ...item, title, date }, ...list]
          : list.map(x => x.id === item.id ? { ...item, title, date } : x);
        if (saveCountdowns(next)) { closeSheet(); draw(); }
      };
      const delBtn = sheet.querySelector('#cdDel');
      if (delBtn) delBtn.onclick = () => confirmAction('删除倒数日', esc(item.title), () => {
        saveCountdowns(readCountdowns().filter(x => x.id !== item.id));
        draw();
      });
    }

    function draw() {
      const custom = readCountdowns().map(x => ({ ...x, days: daysDiff(x.date, today), kind: 'custom' }));
      const examItems = (exams || []).map(x => ({
        id: 'ex:' + x.ex.name + x.tm.date, title: x.ex.name, date: x.tm.date,
        sub: x.ex.room || x.ex.time, days: x.days, color: '#cb621b', kind: 'exam', pinned: false
      }));
      const all = [...custom, ...examItems];
      const upcoming = all.filter(x => x.days >= 0)
        .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || a.days - b.days);
      const passed = all.filter(x => x.days < 0).sort((a, b) => b.days - a.days);
      const top = upcoming[0];

      p.innerHTML = `
        ${top ? `<button class="cd-hero" data-open="${esc(top.id)}" style="--ink:${top.color}">
          <div class="cd-hero-top">
            <span class="cd-tag">${top.kind === 'exam' ? '考试' : top.pinned ? '置顶' : '最近'}</span>
            <span>${esc(top.date)}</span>
          </div>
          <div class="cd-hero-main">
            <div>
              <h2>${esc(top.title)}</h2>
              ${top.sub ? `<small>${esc(top.sub)}</small>` : ''}
            </div>
            <div class="cd-hero-num">${top.days === 0 ? '<b>今天</b>' : `<b>${top.days}</b><small>天</small>`}</div>
          </div>
        </button>` : `<div class="card cd-empty">
          <div class="cd-presets">
            ${CD_PRESETS.map((pr, i) => `<button class="chip-btn" data-preset="${i}">${I.plus} ${pr.title}</button>`).join('')}
          </div>
        </div>`}
        ${upcoming.length > 1 ? `<div class="group cd-list">${upcoming.slice(1).map(x => `
          <button class="group-row clickable cd-row" data-open="${esc(x.id)}">
            <span class="cd-dot" style="background:${x.color}"></span>
            <span class="row-main">
              <span class="row-title">${esc(x.title)}</span>
              <span class="row-sub">${esc(x.date)}${x.kind === 'exam' ? ' · 考试' : ''}${x.pinned ? ' · 置顶' : ''}</span>
            </span>
            <span class="cd-badge" style="--ink:${x.color}">${x.days === 0 ? '今天' : x.days + ' 天'}</span>
          </button>`).join('')}</div>` : ''}
        ${passed.length ? `<details class="exam-past"><summary>已过 · ${passed.length}</summary>
          <div class="group cd-list">${passed.map(x => `
            <button class="group-row clickable cd-row" data-open="${esc(x.id)}">
              <span class="cd-dot" style="background:var(--ios-label3)"></span>
              <span class="row-main">
                <span class="row-title">${esc(x.title)}</span>
                <span class="row-sub">${esc(x.date)}</span>
              </span>
              <span class="row-value">已过 ${Math.abs(x.days)} 天</span>
            </button>`).join('')}</div></details>` : ''}
        <button class="btn primary" id="cdAdd">${I.plus} 新建倒数日</button>`;

      p.querySelector('#cdAdd').onclick = () => openEditor(null);
      p.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => {
        const pr = CD_PRESETS[+b.dataset.preset];
        openEditor({
          id: 'cd' + Date.now(), title: pr.title, date: addDays(today, pr.offset),
          color: pr.color, pinned: false, createdAt: today
        });
      });
      p.querySelectorAll('[data-open]').forEach(b => b.onclick = () => {
        const hit = all.find(x => x.id === b.dataset.open);
        if (!hit) return;
        if (hit.kind === 'exam') return openAgenda(hit.date);
        openEditor(hit);
      });
    }

    draw();
  }

  /* ---------- 绩点模拟（合工大 4.3 制 / 标准 4.0 制） ---------- */
  function scoreToGp(score, scale) {
    const s = Number(score);
    if (!Number.isFinite(s) || s < 60) return 0;
    if (scale === '4.0') {
      if (s >= 90) return 4.0;
      if (s >= 85) return 3.7;
      if (s >= 82) return 3.3;
      if (s >= 78) return 3.0;
      if (s >= 75) return 2.7;
      if (s >= 72) return 2.3;
      if (s >= 68) return 2.0;
      if (s >= 64) return 1.5;
      return 1.0;
    }
    if (s >= 95) return 4.3;
    if (s >= 90) return 4.0;
    if (s >= 85) return 3.7;
    if (s >= 82) return 3.3;
    if (s >= 78) return 3.0;
    if (s >= 75) return 2.7;
    if (s >= 72) return 2.3;
    if (s >= 68) return 2.0;
    if (s >= 64) return 1.5;
    return 1.0;
  }

  function loadGpa() {
    const raw = readJson(GPA_KEY, null);
    if (raw && Array.isArray(raw.items)) return raw;
    return { scale: '4.3', items: [] };
  }
  function saveGpa(data) { return writeJson(GPA_KEY, data); }

  function importGradesToGpa(list) {
    const cur = loadGpa();
    const mapped = (list || [])
      .filter(c => !c.pending && c.credit && c.grade != null && Number.isFinite(Number(c.grade)))
      .map((c, i) => ({
        id: 'g' + Date.now() + '_' + i,
        name: c.name || '课程',
        credit: Number(c.credit),
        score: Number(c.grade)
      }));
    if (!mapped.length) return 0;
    cur.items = mapped;
    saveGpa(cur);
    return mapped.length;
  }

  function renderGpaPage(p, { I, setupSeg, toast }) {
    const state = loadGpa();

    function calc() {
      let credits = 0, wScore = 0, wGp = 0;
      for (const it of state.items) {
        const cr = Number(it.credit) || 0, sc = Number(it.score) || 0;
        if (cr <= 0) continue;
        credits += cr;
        wScore += cr * sc;
        wGp += cr * scoreToGp(sc, state.scale);
      }
      return {
        credits: +credits.toFixed(1),
        avg: credits ? (wScore / credits).toFixed(2) : '—',
        gpa: credits ? (wGp / credits).toFixed(3) : '—'
      };
    }

    function draw() {
      const stat = calc();
      p.innerHTML = `
        <div class="seg" id="gpaScale">
          <button class="seg-item ${state.scale === '4.3' ? 'active' : ''}" data-value="4.3">合工大 4.3</button>
          <button class="seg-item ${state.scale === '4.0' ? 'active' : ''}" data-value="4.0">标准 4.0</button>
        </div>
        <div class="stat-row">
          <div class="stat-cell"><div class="sc-num">${stat.avg}</div><div class="sc-label">加权均分</div></div>
          <div class="stat-cell"><div class="sc-num" style="color:var(--ios-blue)">${stat.gpa}</div><div class="sc-label">平均绩点</div></div>
          <div class="stat-cell"><div class="sc-num">${stat.credits}<small>分</small></div><div class="sc-label">总学分</div></div>
        </div>
        <form class="card gpa-form" id="gpaForm">
          <input class="ios-input" id="gpName" maxlength="24" placeholder="课程名称（可选）" aria-label="课程名称">
          <div class="gpa-pair">
            <input class="ios-input" id="gpCredit" type="number" inputmode="decimal" step="0.5" min="0.5" max="20" required placeholder="学分" aria-label="学分">
            <input class="ios-input" id="gpScore" type="number" inputmode="decimal" step="0.5" min="0" max="100" required placeholder="成绩 (0-100)" aria-label="成绩">
            <button class="btn primary gpa-add" type="submit">${I.plus}</button>
          </div>
        </form>
        ${state.items.length ? `
          <div class="ledger-total"><span>${state.items.length} 门课程</span>
            <button class="text-link" id="gpaClear">清空</button></div>
          <div class="group">${state.items.map((it, i) => {
            const gp = scoreToGp(it.score, state.scale);
            const col = it.score >= 85 ? 'var(--light-deep)' : it.score >= 60 ? 'var(--ac-deep)' : 'var(--danger-soft-text)';
            return `<div class="group-row gpa-row">
              <div class="row-main">
                <div class="row-title">${esc(it.name)}</div>
                <div class="row-sub">学分 ${it.credit} · 绩点 ${gp.toFixed(1)}</div>
              </div>
              <span class="row-value strong" style="color:${col}">${it.score}</span>
              <button class="gpa-del" data-del="${i}" aria-label="删除">${I.trash}</button>
            </div>`;
          }).join('')}</div>`
        : `<div class="empty-hint">${I.calc}<br>添加课程即可试算</div>`}`;

      setupSeg(p, v => {
        state.scale = v;
        saveGpa(state);
        draw();
      });
      p.querySelector('#gpaForm').onsubmit = e => {
        e.preventDefault();
        const credit = Number(p.querySelector('#gpCredit').value);
        const score = Number(p.querySelector('#gpScore').value);
        if (!(credit > 0) || !Number.isFinite(score) || score < 0 || score > 100) {
          return toast('请输入有效学分和成绩', false);
        }
        const name = p.querySelector('#gpName').value.trim() || `课程 ${state.items.length + 1}`;
        state.items.unshift({ id: 'g' + Date.now(), name, credit, score });
        saveGpa(state);
        draw();
      };
      const clearBtn = p.querySelector('#gpaClear');
      if (clearBtn) clearBtn.onclick = () => {
        state.items = [];
        saveGpa(state);
        draw();
      };
      p.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
        state.items.splice(+b.dataset.del, 1);
        saveGpa(state);
        draw();
      });
    }

    draw();
  }

  /* ---------- 灵感签（答案之书 3D 翻卡 + 今天吃什么） ---------- */
  const ANSWERS = [
    '就现在，别再犹豫', '放手去做，会有惊喜', '先停一停，答案在明天', '相信你的第一直觉',
    '换个角度，豁然开朗', '值得坚持下去', '把这件事排到最前面', '不必讨好所有人',
    '先完成，再完美', '结果会比预期更好', '今天适合早点休息', '去图书馆待一小时',
    '和信任的人聊聊', '再多查一份资料', '大胆迈出第一步', '给自己留点余地',
    '专注当下这一件小事', '顺其自然，不必焦虑', '好消息正在路上', '果断放弃消耗你的事',
    '现在就是最好的时机', '耐心等待三天', '别想太多，先写第一行', '出去走十分钟',
    '答案就在你心里', '去见想见的人', '保持节奏，稳步向前', '这次可以试着说不',
    '微小的进步也是突破', '相信积累的力量', '今晚早睡，明天更清醒', '一切都会迎刃而解'
  ];
  const DEFAULT_MEALS = ['一食堂', '二食堂', '三食堂', '美食广场', '小吃街', '面馆', '轻食沙拉', '饺子馄饨'];

  function loadMeals() {
    const arr = readJson(MEAL_KEY, null);
    return Array.isArray(arr) && arr.length ? arr : DEFAULT_MEALS.slice();
  }

  function renderOraclePage(p, { I, setupSeg, toast }) {
    let mode = 'book';
    let flipped = false;
    let answer = '';
    let spinning = false;
    let meals = loadMeals();
    let mealPick = '';

    function draw() {
      p.innerHTML = `
        <div class="seg" id="orSeg">
          <button class="seg-item ${mode === 'book' ? 'active' : ''}" data-value="book">答案之书</button>
          <button class="seg-item ${mode === 'meal' ? 'active' : ''}" data-value="meal">今天吃什么</button>
        </div>
        <div id="orStage"></div>`;
      setupSeg(p, v => { mode = v; drawStage(); });
      drawStage();
    }

    function drawStage() {
      const stage = p.querySelector('#orStage');
      if (mode === 'book') {
        stage.innerHTML = `
          <div class="oracle-scene">
            <button class="oracle-card${flipped ? ' flipped' : ''}" id="orFlip" aria-label="翻开答案之书">
              <span class="oc-face oc-front">
                <span class="oc-emblem">${I.book}</span>
                <strong>答案之书</strong>
                <small>轻触翻开</small>
              </span>
              <span class="oc-face oc-back">
                <span class="oc-emblem small">${I.book}</span>
                <b id="orAnswer">${esc(answer)}</b>
                <small>轻触合上</small>
              </span>
            </button>
          </div>
          <button class="btn primary oracle-cta" id="orDraw">${flipped ? '再翻一页' : '翻开指引'}</button>`;
        const flip = () => {
          if (!flipped) {
            let pick = ANSWERS[Math.floor(Math.random() * ANSWERS.length)];
            if (pick === answer && ANSWERS.length > 1) pick = ANSWERS[(ANSWERS.indexOf(pick) + 1) % ANSWERS.length];
            answer = pick;
            stage.querySelector('#orAnswer').textContent = answer;
            flipped = true;
          } else {
            flipped = false;
          }
          if (navigator.vibrate) navigator.vibrate(15);
          stage.querySelector('#orFlip').classList.toggle('flipped', flipped);
          stage.querySelector('#orDraw').textContent = flipped ? '再翻一页' : '翻开指引';
        };
        stage.querySelector('#orFlip').onclick = flip;
        stage.querySelector('#orDraw').onclick = () => {
          if (flipped) {
            flipped = false;
            stage.querySelector('#orFlip').classList.remove('flipped');
            setTimeout(() => { if (stage.isConnected && mode === 'book') flip(); }, 220);
          } else flip();
        };
      } else {
        stage.innerHTML = `
          <section class="card meal-stage">
            <span class="meal-ico">${I.utensils}</span>
            <div class="meal-result" id="mealOut">${esc(mealPick || '准备就绪')}</div>
            <button class="btn primary" id="mealSpin">${spinning ? '抽取中…' : mealPick ? '换一个' : '随机决定'}</button>
          </section>
          <div class="section-title">候选列表</div>
          <div class="meal-chips" id="mealChips">
            ${meals.map((m, i) => `<button class="chip-btn meal-chip" data-rm="${i}" title="点击移除">${esc(m)} <i>×</i></button>`).join('')}
          </div>
          <form class="srch-bar meal-add" id="mealForm">
            <input id="mealIn" maxlength="16" placeholder="添加食堂或菜品" autocomplete="off">
            <button class="text-link" type="submit">添加</button>
          </form>`;
        const out = stage.querySelector('#mealOut');
        const spinBtn = stage.querySelector('#mealSpin');
        spinBtn.onclick = () => {
          if (spinning || !meals.length) return toast('请先添加候选项', false);
          spinning = true;
          spinBtn.disabled = true;
          let step = 0, total = 16;
          const run = () => {
            if (!out.isConnected) { spinning = false; return; }
            const idx = Math.floor(Math.random() * meals.length);
            out.textContent = meals[idx];
            out.classList.toggle('tick');
            step++;
            if (step < total) {
              setTimeout(run, 45 + step * 14);
            } else {
              mealPick = meals[idx];
              spinning = false;
              spinBtn.disabled = false;
              spinBtn.textContent = '换一个';
              if (navigator.vibrate) navigator.vibrate(25);
            }
          };
          run();
        };
        stage.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => {
          if (meals.length <= 1) return toast('至少保留一项', false);
          meals.splice(+b.dataset.rm, 1);
          writeJson(MEAL_KEY, meals);
          drawStage();
        });
        stage.querySelector('#mealForm').onsubmit = e => {
          e.preventDefault();
          const v = stage.querySelector('#mealIn').value.trim();
          if (!v) return;
          if (!meals.includes(v)) {
            meals.push(v);
            writeJson(MEAL_KEY, meals);
          }
          drawStage();
        };
      }
    }

    draw();
  }

  return {
    quote: currentQuote,
    nextQuote,
    focus: focusApi,
    renderFocusHomeCard,
    renderFocusPage,
    nearestCountdown,
    renderCountdownPage,
    importGradesToGpa,
    renderGpaPage,
    renderOraclePage
  };
})();
