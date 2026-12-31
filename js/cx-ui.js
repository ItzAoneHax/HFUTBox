/* =========================================================
 * 超星学习通 UI 模块
 *  - 总控页 (#page-cx)：统一账号与概览卡、待办作业与考试看板、课程列表、课程通知
 *  - 课程详情页 (#page-cxcourse)：资料目录与分页流式下载、章节手风琴课件、课程作业、课程考试
 *  - 弹层：扫码/密码登录与多账号管理、作业详情与待办提醒、通知全文、同步与提醒偏好
 * ========================================================= */
window.CxUI = (() => {
  'use strict';

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  const shortName = (s, max = 20) => {
    const t = String(s || '');
    return t.length <= max ? t : t.slice(0, max - 1).replace(/[（(【\[\s、，,:：-]+$/, '') + '…';
  };
  const fmtClassName = s => String(s || '').replace(/\s*,\s*/g, '、').trim();

  let hubState = {
    tab: 'works',         // works | courses | notices
    workFilter: 'todo',   // todo | all | done
    workQuery: '',
    courseArchive: false,
    courseQuery: '',
    noticeUnread: false,
    noticeQuery: '',
    syncing: false,
    syncText: '',
    syncPct: 0,
    syncFailed: []
  };

  let courseState = {
    course: null,
    tab: 'materials',     // materials | chapters | works | exams
    crumbs: [{ dataId: '', enc: '', name: '全部文件' }],
    materials: null,
    matPage: 1,
    matTotalPage: 1,
    matReferer: '',
    matQuery: '',
    matError: '',
    chapters: null,
    chapError: '',
    nodeDocs: {},         // knowledgeId -> { open, loading, error, docs }
    works: null,
    exams: null
  };

  // 模块级进行中下载表（跨页面切换保留，支持取消与局部原地进度更新）
  const activeDownloads = new Map(); // dlKey -> { percent, message, cancelToken }
  let courseViewSeq = 0;
  let noticeMoreSeq = 0;
  let qrTimer = null;
  let qrGen = 0;

  function stopQrPoll() {
    if (qrTimer) { clearTimeout(qrTimer); qrTimer = null; }
  }

  function formatRelativeTime(ts) {
    if (!ts) return '尚未同步';
    const diff = Date.now() - ts;
    if (diff < 60 * 1000) return '刚刚同步';
    if (diff < 3600 * 1000) return `${Math.floor(diff / 60000)} 分钟前同步`;
    const d = new Date(ts);
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())} 同步`;
  }

  function formatDueBadge(item) {
    if (window.CX && CX.isWorkIgnored && CX.isWorkIgnored(item)) return { text: '已忽略', cls: '' };
    if (item.zeroScore || item.state === 'info') return { text: '不计分', cls: '' };
    if (item.state === 'done') return { text: '已完成', cls: 'ok' };
    if (item.state === 'pending') return { text: '待批阅', cls: '' };
    if (item.state === 'expired') return { text: '已过期', cls: 'danger' };
    if (item.dueTs) {
      const rem = item.dueTs - Date.now();
      if (rem <= 0) return { text: '已截止', cls: 'danger' };
      const hrs = Math.floor(rem / 3600000);
      const mins = Math.floor((rem % 3600000) / 60000);
      if (hrs < 24) return { text: hrs > 0 ? `剩 ${hrs} 小时 ${mins} 分` : `剩 ${Math.max(1, mins)} 分钟`, cls: hrs < 6 ? 'danger' : 'warn' };
      const days = Math.floor(hrs / 24);
      const remH = hrs % 24;
      return { text: remH ? `剩 ${days} 天 ${remH} 小时` : `剩 ${days} 天`, cls: days <= 2 ? 'warn' : 'accent' };
    }
    return { text: item.timeText || item.statusText || '待提交', cls: item.state === 'todo' ? 'accent' : '' };
  }

  function matches(q, ...fields) {
    const s = String(q || '').trim().toLowerCase();
    if (!s) return true;
    const hay = fields.join(' ').toLowerCase();
    return s.split(/\s+/).every(w => hay.includes(w));
  }

  function loadAvatar(box, acc) {
    if (!box) return;
    box.textContent = Array.from(String(acc.name || '').trim())[0] || '学';
    if (!acc.avatar) return;
    const img = new Image();
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => box.replaceChildren(img);
    img.src = acc.avatar;
  }

  function openExternal(url) {
    if (!url) return;
    if (window.HXNative && HXNative.openUrl) {
      HXNative.openUrl(url);
    } else if (window.HXDesktop && window.chrome?.webview) {
      window.chrome.webview.postMessage(JSON.stringify({ cmd: 'openExternal', url }));
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  }

  /* 通用搜索框绑定：不销毁 <input>，兼容中文 IME 组合输入与清空按钮 */
  function wireSearchInput(input, clearBtn, initialVal, onValue) {
    if (!input) return;
    input.value = initialVal || '';
    const syncClear = () => { if (clearBtn) clearBtn.hidden = !input.value; };
    syncClear();
    let composing = false;
    input.addEventListener('compositionstart', () => { composing = true; });
    input.addEventListener('compositionend', () => {
      composing = false;
      syncClear();
      onValue(input.value);
    });
    input.addEventListener('input', e => {
      syncClear();
      if (composing || e.isComposing) return;
      onValue(input.value);
    });
    if (clearBtn) {
      clearBtn.onclick = () => {
        input.value = '';
        syncClear();
        onValue('');
        input.focus();
      };
    }
  }

  function updateSummaryCounts(p, cache) {
    const courses = Array.isArray(cache.courses) ? cache.courses : [];
    const activeCourses = courses.filter(c => !c.archived);
    const works = CX.flattenWorks(cache);
    const exams = CX.getPrefs().includeExams ? CX.flattenExams(cache) : [];
    const notices = Array.isArray(cache.notices) ? cache.notices : [];
    const todoCount = works.filter(w => w.state === 'todo').length
      + exams.filter(e => e.state === 'todo' || e.state === 'upcoming').length;
    const unreadNoticeCount = notices.filter(n => !n.isRead).length;
    const map = { works: todoCount, courses: activeCourses.length, notices: unreadNoticeCount };
    p.querySelectorAll('.cx-summary-cell[data-jump]').forEach(cell => {
      const k = cell.dataset.jump;
      const b = cell.querySelector('b');
      if (b && map[k] != null) b.textContent = String(map[k]);
      cell.classList.toggle('active', hubState.tab === k);
      cell.setAttribute('aria-current', hubState.tab === k ? 'true' : 'false');
    });
  }

  /* =========================================================
   * 1. 学习通总控页 (#page-cx)
   * ========================================================= */
  async function renderHub(p, ctx, opts = {}) {
    const { I } = ctx;
    const sess = CX.getSession();
    const accounts = CX.getAccounts();

    if (!sess) {
      p.innerHTML = `
        <div class="card cx-login-card">
          <div class="cx-acc-avatar">${I.cx || I.book}</div>
          <h2>学习通</h2>
          <p class="cx-login-desc">同步在学课程课件、作业截止提醒与课程通知</p>
          <button class="btn primary" id="cxGoLogin">登录学习通</button>
          ${accounts.length ? `<button class="btn ghost" id="cxPickSaved">已有账号（${accounts.length}）</button>` : ''}
          <p class="cx-login-hint">支持学习通扫码（手机端可存图相册扫码）与手机号密码登录</p>
        </div>`;
      p.querySelector('#cxGoLogin').onclick = () => openAuthSheet(ctx, () => renderHub(p, ctx, { refresh: true }), { forceLogin: true });
      const savedBtn = p.querySelector('#cxPickSaved');
      if (savedBtn) savedBtn.onclick = () => openAuthSheet(ctx, () => renderHub(p, ctx, { refresh: true }));
      return;
    }

    const cache = CX.getCache() || { courses: [], worksByCourse: {}, examsByCourse: {}, notices: [], updatedAt: 0 };
    const courses = Array.isArray(cache.courses) ? cache.courses : [];
    const activeCourses = courses.filter(c => !c.archived);
    const works = CX.flattenWorks(cache);
    const exams = CX.getPrefs().includeExams ? CX.flattenExams(cache) : [];
    const notices = Array.isArray(cache.notices) ? cache.notices : [];
    const todoCount = works.filter(w => w.state === 'todo').length
      + exams.filter(e => e.state === 'todo' || e.state === 'upcoming').length;
    const unreadNoticeCount = notices.filter(n => !n.isRead).length;
    const failNames = hubState.syncFailed.slice(0, 2).map(x => shortName(x.name, 16)).join('、');

    p.innerHTML = `
      <div class="cx-hub-grid">
        <div class="cx-hub-side">
          ${sess.isExpired ? `<div class="cx-banner danger" role="alert">
            <span class="cx-banner-text">登录态已失效，当前展示离线缓存</span>
            <button class="cx-banner-act" id="cxRelogin">重新登录</button>
          </div>` : ''}
          <section class="profile-block cx-account-card">
            <button class="cx-acc-btn" id="cxAccBtn" aria-label="管理或切换学习通账号">
              <span class="cx-acc-avatar" aria-hidden="true"></span>
              <span class="cx-acc-meta">
                <span class="cx-acc-name">${esc(sess.name)}</span>
                <span class="cx-acc-sub">${esc(sess.school ? `${sess.school} · ` : '')}${esc(formatRelativeTime(cache.updatedAt))}</span>
              </span>
              <i class="chev" aria-hidden="true"></i>
            </button>
            <div class="cx-summary-bar" role="group" aria-label="学习通数据概览">
              <button class="cx-summary-cell${hubState.tab === 'works' ? ' active' : ''}" data-jump="works" aria-current="${hubState.tab === 'works' ? 'true' : 'false'}">
                <b>${todoCount}</b><span>待办任务</span>
              </button>
              <button class="cx-summary-cell${hubState.tab === 'courses' ? ' active' : ''}" data-jump="courses" aria-current="${hubState.tab === 'courses' ? 'true' : 'false'}">
                <b>${activeCourses.length}</b><span>在学课程</span>
              </button>
              <button class="cx-summary-cell${hubState.tab === 'notices' ? ' active' : ''}" data-jump="notices" aria-current="${hubState.tab === 'notices' ? 'true' : 'false'}">
                <b>${unreadNoticeCount}</b><span>未读通知</span>
              </button>
            </div>
          </section>
          ${hubState.syncing ? `<div class="cx-progress-bar">
            <div class="cx-progress-head" aria-live="polite"><span>${esc(hubState.syncText || '正在同步课程数据')}</span><span>${hubState.syncPct}%</span></div>
            <div class="cx-track" role="progressbar" aria-label="同步进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${hubState.syncPct}"><div class="cx-fill" style="transform:scaleX(${(hubState.syncPct / 100).toFixed(3)})"></div></div>
          </div>` : ''}
          ${!hubState.syncing && hubState.syncFailed.length ? `<div class="cx-banner warn" role="status">
            <span class="cx-banner-text">${hubState.syncFailed.length} 项同步未完成：${esc(failNames)}${hubState.syncFailed.length > 2 ? ' 等' : ''}</span>
            <button class="cx-banner-act" id="cxRetrySync">重试</button>
          </div>` : ''}
        </div>
        <div class="cx-hub-main">
          <div class="seg cx-main-seg" id="cxMainSeg">
            <button class="seg-item${hubState.tab === 'works' ? ' active' : ''}" data-value="works">作业与考试</button>
            <button class="seg-item${hubState.tab === 'courses' ? ' active' : ''}" data-value="courses">课程课件</button>
            <button class="seg-item${hubState.tab === 'notices' ? ' active' : ''}" data-value="notices">课程通知</button>
          </div>
          <div id="cxMainBody"></div>
        </div>
      </div>`;

    loadAvatar(p.querySelector('.cx-acc-avatar'), sess);
    p.querySelector('#cxAccBtn').onclick = () => openAuthSheet(ctx, () => renderHub(p, ctx, { refresh: !!CX.getSession() && !(CX.getCache()?.courses?.length) }));
    const relogin = p.querySelector('#cxRelogin');
    if (relogin) relogin.onclick = () => openAuthSheet(ctx, () => renderHub(p, ctx, { refresh: true }), { forceLogin: true });
    const retryBtn = p.querySelector('#cxRetrySync');
    if (retryBtn) retryBtn.onclick = () => triggerFullSync(p, ctx, true);

    p.querySelectorAll('.cx-summary-cell[data-jump]').forEach(btn => {
      btn.onclick = () => {
        const target = btn.dataset.jump;
        const segItem = p.querySelector(`#cxMainSeg .seg-item[data-value="${target}"]`);
        if (segItem) segItem.click();
        else { hubState.tab = target; mountHubBody(p, ctx); }
        p.querySelector('#cxMainSeg')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      };
    });

    if (ctx.setupSeg) {
      ctx.setupSeg(p.querySelector('.cx-hub-main'), val => {
        hubState.tab = val;
        updateSummaryCounts(p, CX.getCache() || cache);
        mountHubBody(p, ctx);
      });
    } else {
      p.querySelectorAll('#cxMainSeg .seg-item').forEach(b => b.onclick = () => {
        hubState.tab = b.dataset.value;
        updateSummaryCounts(p, CX.getCache() || cache);
        mountHubBody(p, ctx);
      });
    }

    mountHubBody(p, ctx);

    if (!sess.isExpired && !hubState.syncing && (opts.refresh || (!courses.length && !opts.offline))) {
      await triggerFullSync(p, ctx, !!opts.loud);
    }
  }

  async function triggerFullSync(p, ctx, loud = false) {
    const sess = CX.getSession();
    if (!sess || hubState.syncing) return;
    if (sess.isExpired) {
      if (loud) ctx.toast('登录态已失效，请重新登录', false);
      openAuthSheet(ctx, () => renderHub(p, ctx, { refresh: true }), { forceLogin: true });
      return;
    }
    hubState.syncing = true;
    hubState.syncPct = 5;
    hubState.syncText = '正在读取课程列表';
    hubState.syncFailed = [];
    renderHub(p, ctx, { offline: true });
    try {
      const res = await CX.syncAll({
        force: true,
        onProgress: ev => {
          hubState.syncPct = ev.percent || 0;
          hubState.syncText = ev.message || '同步中';
          const bar = p.querySelector('.cx-progress-bar');
          if (bar) {
            const spans = bar.querySelectorAll('.cx-progress-head span');
            if (spans[0]) spans[0].textContent = hubState.syncText;
            if (spans[1]) spans[1].textContent = `${hubState.syncPct}%`;
            const track = bar.querySelector('.cx-track');
            if (track) track.setAttribute('aria-valuenow', String(hubState.syncPct));
            const fill = bar.querySelector('.cx-fill');
            if (fill) fill.style.transform = `scaleX(${(hubState.syncPct / 100).toFixed(3)})`;
          }
        }
      });
      hubState.syncFailed = res.failed || [];
      if (loud) {
        const todoN = res.works.filter(w => w.state === 'todo').length;
        ctx.toast(todoN ? `同步完成，${todoN} 项待交作业` : '同步完成');
      }
    } catch (e) {
      if (loud || e.code === 'EXPIRED') ctx.toast(e.message || '同步失败', false);
    } finally {
      hubState.syncing = false;
      if (p.isConnected) renderHub(p, ctx, { offline: true });
    }
  }

  function mountHubBody(p, ctx) {
    const body = p.querySelector('#cxMainBody');
    if (!body) return;
    if (hubState.tab === 'works') return mountHubWorks(body, p, ctx);
    if (hubState.tab === 'courses') return mountHubCourses(body, p, ctx);
    return mountHubNotices(body, p, ctx);
  }

  /* --- 子视图 1：作业与考试看板（工具栏与列表隔离，保护 IME） --- */
  function mountHubWorks(body, pageEl, ctx) {
    const { I } = ctx;
    const cache = CX.getCache() || { worksByCourse: {}, examsByCourse: {} };
    const works = CX.flattenWorks(cache);
    const todoWorks = works.filter(w => w.state === 'todo');
    const doneWorks = works.filter(w => w.state === 'done' || w.state === 'pending');

    body.innerHTML = `
      <div class="cx-toolbar">
        <div class="cx-chips" role="group" aria-label="作业状态筛选">
          <button class="cx-chip${hubState.workFilter === 'todo' ? ' on' : ''}" data-wf="todo" aria-pressed="${hubState.workFilter === 'todo'}">待处理 ${todoWorks.length}</button>
          <button class="cx-chip${hubState.workFilter === 'all' ? ' on' : ''}" data-wf="all" aria-pressed="${hubState.workFilter === 'all'}">全部 ${works.length}</button>
          <button class="cx-chip${hubState.workFilter === 'done' ? ' on' : ''}" data-wf="done" aria-pressed="${hubState.workFilter === 'done'}">已完成 ${doneWorks.length}</button>
        </div>
        <div class="cx-search-wrap">
          ${I.search}
          <input type="search" id="cxWorkSearch" aria-label="搜索作业或课程" placeholder="搜索作业或课程">
          <button type="button" class="cx-search-clear" id="cxWorkClear" aria-label="清空搜索" hidden>${I.close}</button>
        </div>
      </div>
      <div id="cxWorkListWrap"></div>`;

    const paintList = () => {
      const wrap = body.querySelector('#cxWorkListWrap');
      if (!wrap) return;
      const curCache = CX.getCache() || cache;
      const curWorks = CX.flattenWorks(curCache);
      const curExams = CX.getPrefs().includeExams ? CX.flattenExams(curCache) : [];
      const filteredWorks = curWorks.filter(w => {
        if (hubState.workFilter === 'todo' && w.state !== 'todo') return false;
        if (hubState.workFilter === 'done' && w.state !== 'done' && w.state !== 'pending') return false;
        return matches(hubState.workQuery, w.title, w.courseName, w.teacher, w.statusText);
      });
      const filteredExams = curExams.filter(e => {
        if (hubState.workFilter === 'todo' && e.state !== 'todo' && e.state !== 'upcoming') return false;
        if (hubState.workFilter === 'done' && e.state !== 'done' && e.state !== 'pending') return false;
        return matches(hubState.workQuery, e.title, e.courseName, e.teacher, e.statusText);
      });

      if (hubState.syncing && !curWorks.length) {
        wrap.innerHTML = ctx.skeletonHtml(3);
        return;
      }

      wrap.innerHTML = `
        <div class="cx-sec-head">
          <h2>课程作业</h2>
          <button class="cx-text-link" id="cxGotoTasks">查看待办清单</button>
        </div>
        <div class="group" id="cxWorkList">
          ${filteredWorks.length ? filteredWorks.map((w, idx) => {
            const badge = formatDueBadge(w);
            const inTask = CX.isInCampusTasks(w, 'work');
            if (w.state === 'todo') {
              return `<div class="cx-row-split">
                <button class="cx-row-main" data-open-work="${idx}">
                  <span class="cx-row-title">${esc(w.title)}</span>
                  <span class="cx-row-sub">
                    <span>${esc(w.courseName)}</span>
                    <span class="cx-tag ${badge.cls}">${esc(badge.text)}</span>
                    ${w.dueIso ? `<span>${esc(w.dueIso.replace('T', ' ').slice(5))} 截止</span>` : ''}
                  </span>
                </button>
                <div class="cx-row-side">
                  <button class="cx-act-btn${inTask ? ' done' : ''}" data-add-work="${idx}" aria-pressed="${inTask}" aria-label="${inTask ? `移出待办：${esc(w.title)}` : `加入待办：${esc(w.title)}`}">
                    ${inTask ? `${I.tick}<span>已加入</span>` : `${I.plus}<span>待办</span>`}
                  </button>
                </div>
              </div>`;
            }
            return `<button class="cx-row clickable" data-open-work="${idx}">
              <span class="cx-row-main">
                <span class="cx-row-title">${esc(w.title)}</span>
                <span class="cx-row-sub">
                  <span>${esc(w.courseName)}</span>
                  <span class="cx-tag ${badge.cls}">${esc(badge.text)}</span>
                </span>
              </span>
              <i class="chev" aria-hidden="true"></i>
            </button>`;
          }).join('') : `<div class="cx-empty">
            ${curWorks.length ? '当前筛选条件下暂无作业' : '暂未发现作业记录，点击右上角刷新按钮同步'}
            ${!curWorks.length && !hubState.syncing ? '<br><button class="btn ghost" id="cxEmptySync">立即同步</button>' : ''}
          </div>`}
        </div>
        ${filteredExams.length ? `
          <div class="cx-sec-head">
            <h2>在线考试与测验</h2>
            <span class="cx-sec-meta">${filteredExams.length} 场</span>
          </div>
          <div class="group" id="cxExamList">
            ${filteredExams.map((ex, idx) => {
              const badge = formatDueBadge(ex);
              const inTask = CX.isInCampusTasks(ex, 'exam');
              const needRemind = ex.state === 'todo' || ex.state === 'upcoming';
              return `<div class="cx-row">
                <div class="cx-row-main">
                  <span class="cx-row-title">${esc(ex.title)}</span>
                  <span class="cx-row-sub">
                    <span>${esc(ex.courseName)}</span>
                    <span class="cx-tag ${badge.cls}">${esc(badge.text)}</span>
                    ${ex.scoreText ? `<span>${esc(ex.scoreText)}</span>` : ''}
                  </span>
                </div>
                ${needRemind ? `<div class="cx-row-side">
                  <button class="cx-act-btn${inTask ? ' done' : ''}" data-add-exam="${idx}" aria-pressed="${inTask}" aria-label="${inTask ? `取消考试提醒：${esc(ex.title)}` : `添加考试提醒：${esc(ex.title)}`}">
                    ${inTask ? `${I.tick}<span>已提醒</span>` : `${I.bell || I.plus}<span>提醒</span>`}
                  </button>
                </div>` : ''}
              </div>`;
            }).join('')}
          </div>` : ''}`;

      wrap.querySelector('#cxGotoTasks').onclick = () => ctx.switchTab('tasks');
      const emptySync = wrap.querySelector('#cxEmptySync');
      if (emptySync) emptySync.onclick = () => triggerFullSync(pageEl, ctx, true);

      wrap.querySelectorAll('[data-open-work]').forEach(b => b.onclick = () => {
        openWorkDetailSheet(filteredWorks[+b.dataset.openWork], ctx, paintList);
      });
      wrap.querySelectorAll('[data-add-work]').forEach(b => b.onclick = () => {
        const idx = b.dataset.addWork;
        const w = filteredWorks[+idx];
        if (CX.isInCampusTasks(w, 'work')) {
          const removed = CX.removeTaskItem(w, 'work');
          if (removed) ctx.toast('已移出待办清单', true, { label: '撤销', fn: () => { CX.restoreTaskEntry(removed); paintList(); } });
        } else {
          CX.upsertTaskItem(w, { kind: 'work' });
          ctx.toast('已加入待办并开启截止提醒', true, { label: '查看待办', fn: () => ctx.switchTab('tasks') });
        }
        paintList();
        wrap.querySelector(`[data-add-work="${idx}"]`)?.focus({ preventScroll: true });
      });
      wrap.querySelectorAll('[data-add-exam]').forEach(b => b.onclick = () => {
        const idx = b.dataset.addExam;
        const ex = filteredExams[+idx];
        if (CX.isInCampusTasks(ex, 'exam')) {
          const removed = CX.removeTaskItem(ex, 'exam');
          if (removed) ctx.toast('已取消考试提醒', true, { label: '撤销', fn: () => { CX.restoreTaskEntry(removed); paintList(); } });
        } else {
          CX.upsertTaskItem(ex, { kind: 'exam' });
          ctx.toast('考试提醒已加入待办', true, { label: '查看待办', fn: () => ctx.switchTab('tasks') });
        }
        paintList();
        wrap.querySelector(`[data-add-exam="${idx}"]`)?.focus({ preventScroll: true });
      });
    };

    body.querySelectorAll('[data-wf]').forEach(b => b.onclick = () => {
      hubState.workFilter = b.dataset.wf;
      body.querySelectorAll('[data-wf]').forEach(x => {
        const on = x.dataset.wf === hubState.workFilter;
        x.classList.toggle('on', on);
        x.setAttribute('aria-pressed', String(on));
      });
      paintList();
    });
    wireSearchInput(body.querySelector('#cxWorkSearch'), body.querySelector('#cxWorkClear'), hubState.workQuery, val => {
      hubState.workQuery = val;
      paintList();
    });
    paintList();
  }

  /* --- 子视图 2：课程课件目录 --- */
  function mountHubCourses(body, pageEl, ctx) {
    const { I } = ctx;
    const cache = CX.getCache() || { courses: [], worksByCourse: {} };
    const all = Array.isArray(cache.courses) ? cache.courses : [];
    const activeCount = all.filter(c => !c.archived).length;
    const archivedCount = all.filter(c => c.archived).length;

    body.innerHTML = `
      <div class="cx-toolbar">
        <div class="cx-chips" role="group" aria-label="课程状态筛选">
          <button class="cx-chip${!hubState.courseArchive ? ' on' : ''}" data-ca="0" aria-pressed="${!hubState.courseArchive}">在学 ${activeCount}</button>
          <button class="cx-chip${hubState.courseArchive ? ' on' : ''}" data-ca="1" aria-pressed="${hubState.courseArchive}">归档 ${archivedCount}</button>
        </div>
        <div class="cx-search-wrap">
          ${I.search}
          <input type="search" id="cxCourseSearch" aria-label="搜索课程名或教师" placeholder="搜索课程名、教师或班级">
          <button type="button" class="cx-search-clear" id="cxCourseClear" aria-label="清空搜索" hidden>${I.close}</button>
        </div>
      </div>
      <div id="cxCourseListWrap"></div>`;

    const paintList = () => {
      const wrap = body.querySelector('#cxCourseListWrap');
      if (!wrap) return;
      const curCache = CX.getCache() || cache;
      const curAll = Array.isArray(curCache.courses) ? curCache.courses : [];
      if (hubState.syncing && !curAll.length) {
        wrap.innerHTML = ctx.skeletonHtml(4);
        return;
      }
      const list = curAll.filter(c => !!c.archived === !!hubState.courseArchive)
        .filter(c => matches(hubState.courseQuery, c.name, c.teacher, c.className, c.schools));

      wrap.innerHTML = `<div class="group">
        ${list.length ? list.map((c, idx) => {
          const cWorks = (curCache.worksByCourse && curCache.worksByCourse[c.key]) || [];
          const todoN = cWorks.filter(w => w.state === 'todo').length;
          return `<button class="cx-row clickable" data-cidx="${idx}">
            <span class="cx-ico accent" aria-hidden="true">${I.folder || I.book}</span>
            <span class="cx-row-main">
              <span class="cx-row-title">${esc(c.name)}</span>
              <span class="cx-row-sub">
                ${c.teacher ? `<span>${esc(c.teacher)}</span>` : ''}
                ${c.className ? `<span>${esc(fmtClassName(c.className))}</span>` : ''}
              </span>
            </span>
            <span class="cx-row-side">
              ${todoN ? `<span class="cx-tag warn">${todoN} 项待交</span>` : ''}
              <i class="chev" aria-hidden="true"></i>
            </span>
          </button>`;
        }).join('') : `<div class="cx-empty">
          ${curAll.length ? '未找到匹配课程' : '尚未加载课程列表'}
          ${!curAll.length && !hubState.syncing ? '<br><button class="btn ghost" id="cxLoadCourses">获取课程</button>' : ''}
        </div>`}
      </div>`;

      const loadBtn = wrap.querySelector('#cxLoadCourses');
      if (loadBtn) loadBtn.onclick = () => triggerFullSync(pageEl, ctx, true);
      wrap.querySelectorAll('[data-cidx]').forEach(b => b.onclick = () => openCourse(list[+b.dataset.cidx], ctx));
    };

    body.querySelectorAll('[data-ca]').forEach(b => b.onclick = () => {
      hubState.courseArchive = b.dataset.ca === '1';
      body.querySelectorAll('[data-ca]').forEach(x => {
        const on = (x.dataset.ca === '1') === hubState.courseArchive;
        x.classList.toggle('on', on);
        x.setAttribute('aria-pressed', String(on));
      });
      paintList();
    });
    wireSearchInput(body.querySelector('#cxCourseSearch'), body.querySelector('#cxCourseClear'), hubState.courseQuery, val => {
      hubState.courseQuery = val;
      paintList();
    });
    paintList();
  }

  /* --- 子视图 3：课程通知聚合 --- */
  function mountHubNotices(body, pageEl, ctx) {
    const { I } = ctx;
    const cache = CX.getCache() || { notices: [] };
    const notices = Array.isArray(cache.notices) ? cache.notices : [];
    const unreadCnt = notices.filter(n => !n.isRead).length;

    body.innerHTML = `
      <div class="cx-toolbar">
        <div class="cx-chips" role="group" aria-label="通知状态筛选">
          <button class="cx-chip${!hubState.noticeUnread ? ' on' : ''}" data-nu="0" aria-pressed="${!hubState.noticeUnread}">全部 ${notices.length}</button>
          <button class="cx-chip${hubState.noticeUnread ? ' on' : ''}" data-nu="1" aria-pressed="${hubState.noticeUnread}">未读 ${unreadCnt}</button>
        </div>
        <div class="cx-search-wrap">
          ${I.search}
          <input type="search" id="cxNoticeSearch" aria-label="搜索通知" placeholder="搜索标题、正文或发布人">
          <button type="button" class="cx-search-clear" id="cxNoticeClear" aria-label="清空搜索" hidden>${I.close}</button>
        </div>
      </div>
      <div id="cxNoticeListWrap"></div>`;

    const paintList = () => {
      const wrap = body.querySelector('#cxNoticeListWrap');
      if (!wrap) return;
      const curCache = CX.getCache() || cache;
      const curNotices = Array.isArray(curCache.notices) ? curCache.notices : [];
      const curUnread = curNotices.filter(n => !n.isRead).length;
      const chipAll = body.querySelector('[data-nu="0"]');
      const chipUn = body.querySelector('[data-nu="1"]');
      if (chipAll) chipAll.textContent = `全部 ${curNotices.length}`;
      if (chipUn) chipUn.textContent = `未读 ${curUnread}`;
      updateSummaryCounts(pageEl, curCache);

      if (hubState.syncing && !curNotices.length) {
        wrap.innerHTML = ctx.skeletonHtml(3);
        return;
      }
      const list = curNotices.filter(n => (!hubState.noticeUnread || !n.isRead))
        .filter(n => matches(hubState.noticeQuery, n.title, n.content, n.sender));

      wrap.innerHTML = `
        <div class="group">
          ${list.length ? list.map((n, idx) => `
            <button class="cx-row clickable" data-nidx="${idx}">
              <span class="cx-row-main">
                <span class="cx-row-title-line">
                  ${!n.isRead ? '<span class="cx-unread-dot" aria-hidden="true"></span><span class="cx-sr">未读，</span>' : ''}
                  <span class="cx-row-title">${esc(n.title)}</span>
                </span>
                <span class="cx-row-sub">
                  ${n.sender ? `<span>${esc(n.sender)}</span>` : ''}
                  ${n.time ? `<span>${esc(n.time)}</span>` : ''}
                  ${n.attachments?.length ? `<span class="cx-tag accent">${n.attachments[0].kind === 'work' ? '含作业提醒' : n.attachments[0].kind === 'exam' ? '含考试通知' : '含附件'}</span>` : ''}
                </span>
                ${n.content ? `<span class="cx-row-excerpt">${esc(n.content)}</span>` : ''}
              </span>
              <i class="chev" aria-hidden="true"></i>
            </button>`).join('') : `<div class="cx-empty">
              ${curNotices.length ? '没有匹配的通知' : '暂无课程通知，点击右上角刷新按钮同步'}
            </div>`}
        </div>
        ${curCache.noticesLastId && !curCache.noticesLastPage ? `
          <button class="cx-more-btn" id="cxMoreNotices">加载更早通知</button>` : ''}`;

      wrap.querySelectorAll('[data-nidx]').forEach(b => b.onclick = () => {
        const notice = list[+b.dataset.nidx];
        if (CX.markNoticeReadLocal(notice.id)) paintList();
        openNoticeSheet(notice, ctx);
      });
      const moreBtn = wrap.querySelector('#cxMoreNotices');
      if (moreBtn) moreBtn.onclick = async () => {
        const seq = ++noticeMoreSeq;
        moreBtn.disabled = true;
        moreBtn.textContent = '加载中...';
        try {
          await CX.getNotices({ lastValue: curCache.noticesLastId, append: true });
          if (seq === noticeMoreSeq && wrap.isConnected && hubState.tab === 'notices') paintList();
        } catch (e) {
          ctx.toast(e.message || '加载失败', false);
          if (moreBtn.isConnected) { moreBtn.disabled = false; moreBtn.textContent = '加载更早通知'; }
        }
      };
    };

    body.querySelectorAll('[data-nu]').forEach(b => b.onclick = () => {
      hubState.noticeUnread = b.dataset.nu === '1';
      body.querySelectorAll('[data-nu]').forEach(x => {
        const on = (x.dataset.nu === '1') === hubState.noticeUnread;
        x.classList.toggle('on', on);
        x.setAttribute('aria-pressed', String(on));
      });
      paintList();
    });
    wireSearchInput(body.querySelector('#cxNoticeSearch'), body.querySelector('#cxNoticeClear'), hubState.noticeQuery, val => {
      hubState.noticeQuery = val;
      paintList();
    });
    paintList();
  }

  /* =========================================================
   * 2. 课程详情与课件页 (#page-cxcourse)
   * ========================================================= */
  function openCourse(course, ctx, opts = {}) {
    if (!course) return;
    if (window.CX && CX.touchRecentCourse) CX.touchRecentCourse(course.key);
    courseViewSeq++;
    courseState = {
      course,
      tab: opts.tab || 'materials',
      crumbs: [{ dataId: '', enc: '', name: '全部文件' }],
      materials: null,
      matPage: 1,
      matTotalPage: 1,
      matReferer: '',
      matQuery: opts.query || '',
      matError: '',
      chapters: null,
      chapError: '',
      nodeDocs: {},
      works: (CX.getCache()?.worksByCourse || {})[course.key] || null,
      exams: (CX.getCache()?.examsByCourse || {})[course.key] || null
    };
    ctx.switchTab('cxcourse');
  }

  function openHubTab(tab, ctx) {
    if (tab === 'works' || tab === 'courses' || tab === 'notices') {
      hubState.tab = tab;
    }
    ctx.switchTab('cx');
  }

  async function renderCourse(p, ctx, force = false) {
    const c = courseState.course;
    if (!c) {
      p.innerHTML = `<div class="cx-empty">未选择课程<br><button class="btn ghost" id="cxBackHub">返回学习通</button></div>`;
      p.querySelector('#cxBackHub').onclick = () => ctx.switchTab('cx');
      return;
    }

    const navTitle = document.getElementById('navTitle');
    if (navTitle) navTitle.textContent = c.name;

    const subMeta = [c.teacher, fmtClassName(c.className), c.schools].filter(Boolean).join(' · ');
    p.innerHTML = `
      ${subMeta ? `<div class="cx-course-head"><p>${esc(subMeta)}</p></div>` : ''}
      <div class="seg cx-main-seg" id="cxCourseSeg">
        <button class="seg-item${courseState.tab === 'materials' ? ' active' : ''}" data-value="materials">资料</button>
        <button class="seg-item${courseState.tab === 'chapters' ? ' active' : ''}" data-value="chapters">章节课件</button>
        <button class="seg-item${courseState.tab === 'works' ? ' active' : ''}" data-value="works">作业</button>
        <button class="seg-item${courseState.tab === 'exams' ? ' active' : ''}" data-value="exams">考试</button>
      </div>
      <div id="cxCourseBody"></div>`;

    if (ctx.setupSeg) {
      ctx.setupSeg(p, val => {
        courseState.tab = val;
        mountCourseBody(p, ctx, false);
      });
    } else {
      p.querySelectorAll('#cxCourseSeg .seg-item').forEach(b => b.onclick = () => {
        courseState.tab = b.dataset.value;
        mountCourseBody(p, ctx, false);
      });
    }

    await mountCourseBody(p, ctx, force);
  }

  async function mountCourseBody(p, ctx, force) {
    const box = p.querySelector('#cxCourseBody');
    if (!box) return;
    courseViewSeq++;
    if (courseState.tab === 'materials') return mountCourseMaterials(box, p, ctx, force);
    if (courseState.tab === 'chapters') return renderCourseChapters(box, p, ctx, force);
    if (courseState.tab === 'works') return renderCourseWorks(box, p, ctx, force);
    return renderCourseExams(box, p, ctx, force);
  }

  /* 原地刷新单个课件下载行（不整页重建 DOM，保留滚动位置与搜索焦点） */
  function patchDownloadRow(dlKey) {
    const prog = activeDownloads.get(dlKey);
    document.querySelectorAll(`[data-dl-key="${CSS.escape(dlKey)}"]`).forEach(row => {
      const progBox = row.querySelector('.cx-row-progress');
      const btn = row.querySelector('[data-dl-btn]');
      const cancelBtn = row.querySelector('[data-dl-cancel]');
      if (prog) {
        if (progBox) {
          progBox.hidden = false;
          const pct = Math.max(4, prog.percent >= 0 ? prog.percent : 30);
          const track = progBox.querySelector('.cx-track');
          if (track) track.setAttribute('aria-valuenow', String(Math.max(0, prog.percent || 0)));
          const fill = progBox.querySelector('.cx-fill');
          if (fill) fill.style.transform = `scaleX(${(pct / 100).toFixed(3)})`;
          const txt = progBox.querySelector('.cx-row-progress-txt');
          if (txt) txt.textContent = prog.message || (prog.percent >= 0 ? `已下载 ${prog.percent}%` : '正在保存');
        }
        if (btn) {
          btn.disabled = true;
          const sp = btn.querySelector('span');
          if (sp) sp.textContent = prog.percent >= 0 ? `${prog.percent}%` : '下载中';
        }
        if (cancelBtn) cancelBtn.hidden = !prog.cancellable;
      } else {
        if (progBox) progBox.hidden = true;
        if (cancelBtn) cancelBtn.hidden = true;
        if (btn) {
          btn.disabled = false;
          const sp = btn.querySelector('span');
          if (sp) sp.textContent = btn.dataset.idleLabel || '下载';
        }
      }
    });
  }

  async function runItemDownload(item, referer, ctx, onFinished) {
    const dlKey = `${item.courseId || courseState.course?.courseId || ''}:${item.id}`;
    if (activeDownloads.has(dlKey)) return;
    const cancelToken = { cancelled: false };
    activeDownloads.set(dlKey, { percent: 0, message: '准备下载', cancelToken, cancellable: !item.allowDownload });
    patchDownloadRow(dlKey);
    try {
      const res = await CX.downloadCoursewareItem(item, {
        referer,
        cancelToken,
        onProgress: ev => {
          const cur = activeDownloads.get(dlKey);
          if (!cur) return;
          cur.percent = ev.percent != null ? ev.percent : 50;
          cur.message = ev.message || (cur.percent >= 0 ? `下载中 ${cur.percent}%` : '正在保存');
          patchDownloadRow(dlKey);
        }
      });
      ctx.toast(`已保存 ${shortName(res?.name || item.name)}`);
    } catch (e) {
      if (e.cancelled) ctx.toast('已取消下载');
      else ctx.toast(e.message || '课件下载失败', false);
    } finally {
      activeDownloads.delete(dlKey);
      patchDownloadRow(dlKey);
      onFinished?.();
    }
  }

  /* --- 课程详情子视图 1：课程资料区（多层目录 + 分页 + 隔离搜索 + 原地下载） --- */
  async function mountCourseMaterials(box, p, ctx, force) {
    const { I } = ctx;
    const c = courseState.course;
    const seq = ++courseViewSeq;
    const top = courseState.crumbs[courseState.crumbs.length - 1];

    if (force || !courseState.materials) {
      courseState.matError = '';
      box.innerHTML = ctx.skeletonHtml(4);
      try {
        const res = await CX.getMaterials(c, { dataId: top.dataId, folderEnc: top.enc, page: 1 });
        if (seq !== courseViewSeq || courseState.course?.key !== c.key || courseState.tab !== 'materials' || !box.isConnected) return;
        courseState.materials = res.items || [];
        courseState.matPage = res.currentPage || 1;
        courseState.matTotalPage = res.totalPage || 1;
        courseState.matReferer = res.referer || '';
      } catch (e) {
        if (seq !== courseViewSeq || courseState.course?.key !== c.key || courseState.tab !== 'materials' || !box.isConnected) return;
        courseState.matError = e.message || '课程资料加载失败';
        courseState.materials = [];
      }
    }

    box.innerHTML = `
      ${courseState.crumbs.length > 1 ? `<nav class="cx-crumbs" aria-label="目录路径">
        ${courseState.crumbs.map((cr, idx) => {
          const isLast = idx === courseState.crumbs.length - 1;
          return `${idx > 0 ? '<span class="cx-crumb-sep" aria-hidden="true">/</span>' : ''}
            ${isLast
              ? `<span class="cx-crumb cur" aria-current="location">${esc(cr.name)}</span>`
              : `<button class="cx-crumb" data-crumb="${idx}">${esc(cr.name)}</button>`}`;
        }).join('')}
      </nav>` : ''}
      <div class="cx-toolbar">
        <div class="cx-search-wrap">
          ${I.search}
          <input type="search" id="cxMatSearch" aria-label="搜索课件或文件夹" placeholder="搜索当前目录文件">
          <button type="button" class="cx-search-clear" id="cxMatClear" aria-label="清空搜索" hidden>${I.close}</button>
        </div>
      </div>
      <div id="cxMatListWrap"></div>`;

    box.querySelectorAll('[data-crumb]').forEach(b => b.onclick = () => {
      const i = +b.dataset.crumb;
      courseState.crumbs = courseState.crumbs.slice(0, i + 1);
      courseState.materials = null;
      courseState.matQuery = '';
      mountCourseMaterials(box, p, ctx, true);
    });

    const paintList = () => {
      const wrap = box.querySelector('#cxMatListWrap');
      if (!wrap) return;
      if (courseState.matError) {
        wrap.innerHTML = `<div class="cx-banner danger" role="alert">
          <span class="cx-banner-text">${esc(courseState.matError)}</span>
          <button class="cx-banner-act" id="cxMatRetry">重试</button>
        </div>`;
        wrap.querySelector('#cxMatRetry').onclick = () => { courseState.materials = null; mountCourseMaterials(box, p, ctx, true); };
        return;
      }

      const items = (courseState.materials || []).filter(it => matches(courseState.matQuery, it.name, it.ext, it.creator));
      wrap.innerHTML = `
        <div class="group">
          ${items.length ? items.map((it, idx) => {
            if (it.kind === 'folder') {
              return `<button class="cx-row clickable" data-dir="${idx}">
                <span class="cx-ico accent" aria-hidden="true">${I.folder || I.book}</span>
                <span class="cx-row-main">
                  <span class="cx-row-title">${esc(it.name)}</span>
                  <span class="cx-row-sub">
                    <span>文件夹</span>
                    ${it.creator ? `<span>${esc(it.creator)}</span>` : ''}
                    ${it.timeText ? `<span>${esc(it.timeText)}</span>` : ''}
                  </span>
                </span>
                <i class="chev" aria-hidden="true"></i>
              </button>`;
            }
            const fileKey = `${c.courseId}:${it.objectId || it.id}`;
            const dlKey = `${c.courseId}:${it.id}`;
            const saved = CX.isDownloaded(fileKey);
            const prog = activeDownloads.get(dlKey);
            const extLabel = (it.ext || 'FILE').toUpperCase().slice(0, 4);
            const idleLabel = it.allowDownload ? '下载' : '导出 PDF';
            return `<div class="cx-row" data-dl-key="${esc(dlKey)}">
              <span class="cx-ico" aria-hidden="true">${esc(extLabel)}</span>
              <div class="cx-row-main">
                <span class="cx-row-title">${esc(it.name)}</span>
                <span class="cx-row-sub">
                  ${it.sizeText ? `<span>${esc(it.sizeText)}</span>` : ''}
                  ${it.timeText ? `<span>${esc(it.timeText)}</span>` : ''}
                  ${it.isNew ? '<span class="cx-tag accent">新上传</span>' : ''}
                  ${!it.allowDownload ? '<span class="cx-tag warn">仅预览</span>' : ''}
                  ${saved ? '<span class="cx-tag ok">已下载</span>' : ''}
                </span>
                <div class="cx-row-progress" ${prog ? '' : 'hidden'}>
                  <div class="cx-track" role="progressbar" aria-label="下载进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${prog ? Math.max(0, prog.percent || 0) : 0}">
                    <div class="cx-fill" style="transform:scaleX(${((prog ? Math.max(4, prog.percent || 0) : 4) / 100).toFixed(3)})"></div>
                  </div>
                  <span class="cx-row-progress-txt" aria-live="polite">${esc(prog?.message || '')}</span>
                </div>
              </div>
              <div class="cx-row-side">
                <button class="cx-act-btn danger" data-dl-cancel="${esc(dlKey)}" ${prog && prog.cancellable ? '' : 'hidden'} aria-label="取消下载 ${esc(it.name)}">取消</button>
                <button class="cx-act-btn${saved ? ' ghost' : ''}" data-dl="${idx}" data-dl-btn="1" data-idle-label="${idleLabel}" ${prog ? 'disabled' : ''} aria-label="${idleLabel} ${esc(it.name)}">
                  ${I.download || I.export}<span>${prog ? (prog.percent >= 0 ? prog.percent + '%' : '下载中') : idleLabel}</span>
                </button>
              </div>
            </div>`;
          }).join('') : `<div class="cx-empty">${courseState.materials?.length ? '未找到匹配文件' : '该目录下暂无资料'}</div>`}
        </div>
        ${courseState.matPage < courseState.matTotalPage && !courseState.matQuery ? `
          <button class="cx-more-btn" id="cxMatMore">加载更多资料（第 ${courseState.matPage}/${courseState.matTotalPage} 页）</button>` : ''}`;

      wrap.querySelectorAll('[data-dir]').forEach(b => b.onclick = () => {
        const dir = items[+b.dataset.dir];
        courseState.crumbs.push({ dataId: dir.id, enc: dir.folderEnc || '', name: dir.name });
        courseState.materials = null;
        courseState.matQuery = '';
        mountCourseMaterials(box, p, ctx, true);
      });
      wrap.querySelectorAll('[data-dl]').forEach(b => b.onclick = () => {
        const it = items[+b.dataset.dl];
        runItemDownload(it, courseState.matReferer, ctx, () => {
          if (wrap.isConnected && courseState.tab === 'materials') paintList();
        });
      });
      wrap.querySelectorAll('[data-dl-cancel]').forEach(b => b.onclick = () => {
        const rec = activeDownloads.get(b.dataset.dlCancel);
        if (rec?.cancelToken) rec.cancelToken.cancelled = true;
      });
      const moreBtn = wrap.querySelector('#cxMatMore');
      if (moreBtn) moreBtn.onclick = async () => {
        const mSeq = ++courseViewSeq;
        moreBtn.disabled = true;
        moreBtn.textContent = '加载中...';
        try {
          const nextRes = await CX.getMaterials(c, { dataId: top.dataId, folderEnc: top.enc, page: courseState.matPage + 1 });
          if (mSeq !== courseViewSeq || courseState.course?.key !== c.key || courseState.tab !== 'materials' || !wrap.isConnected) return;
          const seen = new Set((courseState.materials || []).map(x => x.id));
          courseState.materials = [...(courseState.materials || []), ...(nextRes.items || []).filter(x => !seen.has(x.id))];
          courseState.matPage = nextRes.currentPage || (courseState.matPage + 1);
          courseState.matTotalPage = nextRes.totalPage || courseState.matTotalPage;
          paintList();
        } catch (e) {
          ctx.toast(e.message || '加载失败', false);
          if (moreBtn.isConnected) { moreBtn.disabled = false; moreBtn.textContent = '加载更多资料'; }
        }
      };
    };

    wireSearchInput(box.querySelector('#cxMatSearch'), box.querySelector('#cxMatClear'), courseState.matQuery, val => {
      courseState.matQuery = val;
      paintList();
    });
    paintList();
  }

  /* --- 课程详情子视图 2：章节手风琴课件（支持折叠且缓存免重复请求） --- */
  async function renderCourseChapters(box, p, ctx, force) {
    const { I } = ctx;
    const c = courseState.course;
    if (force || !courseState.chapters) {
      const seq = ++courseViewSeq;
      courseState.chapError = '';
      box.innerHTML = ctx.skeletonHtml(4);
      try {
        const units = await CX.getChapters(c);
        if (seq !== courseViewSeq || courseState.course?.key !== c.key || courseState.tab !== 'chapters' || !box.isConnected) return;
        courseState.chapters = units;
      } catch (e) {
        if (seq !== courseViewSeq || courseState.course?.key !== c.key || courseState.tab !== 'chapters' || !box.isConnected) return;
        courseState.chapError = e.message || '章节目录加载失败';
        courseState.chapters = [];
      }
    }

    if (courseState.chapError) {
      box.innerHTML = `<div class="cx-banner danger" role="alert">
        <span class="cx-banner-text">${esc(courseState.chapError)}</span>
        <button class="cx-banner-act" id="cxChapRetry">重试</button>
      </div>`;
      box.querySelector('#cxChapRetry').onclick = () => { courseState.chapters = null; renderCourseChapters(box, p, ctx, true); };
      return;
    }

    const units = courseState.chapters || [];
    box.innerHTML = units.length ? units.map(u => `
      <section class="group cx-unit">
        <div class="cx-unit-head">
          <span>${esc(u.title)}</span>
          <span class="cx-sec-meta">${u.nodes.length} 节</span>
        </div>
        ${u.nodes.map(nd => {
          const st = courseState.nodeDocs[nd.knowledgeId];
          const isOpen = !!(st && st.open && st.docs);
          return `<div class="cx-unit-node">
            <button class="cx-row clickable" data-kid="${esc(nd.knowledgeId)}" aria-expanded="${isOpen}">
              <span class="cx-row-main">
                <span class="cx-row-title">${esc(nd.title)}</span>
                <span class="cx-row-sub">
                  ${st?.loading ? '正在查看本节课件...' : st?.error ? esc(st.error)
                    : st?.docs ? (st.docs.length ? `包含 ${st.docs.length} 份课件` : '本节无文档课件')
                    : '点按查看本节课件'}
                </span>
              </span>
              <span class="cx-row-side">
                ${nd.pendingJobs ? `<span class="cx-tag accent">${nd.pendingJobs} 任务点</span>` : ''}
                <i class="chev" aria-hidden="true"></i>
              </span>
            </button>
            ${isOpen && st.docs.length ? `<div class="cx-node-docs">
              ${st.docs.map((doc, dIdx) => {
                const dlKey = `${c.courseId}:${doc.id}`;
                const prog = activeDownloads.get(dlKey);
                const saved = CX.isDownloaded(`${c.courseId}:${doc.objectId}`);
                const idleLabel = doc.allowDownload ? '下载' : '导出 PDF';
                return `<div class="cx-doc-item" data-dl-key="${esc(dlKey)}">
                  <div class="cx-doc-meta">
                    <span class="cx-doc-name">${esc(doc.name)}</span>
                    <span class="cx-doc-sub">${esc([doc.ext.toUpperCase(), doc.sizeText, saved ? '已下载' : ''].filter(Boolean).join(' · '))}</span>
                    <div class="cx-row-progress" ${prog ? '' : 'hidden'}>
                      <div class="cx-track" role="progressbar" aria-label="下载进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${prog ? Math.max(0, prog.percent || 0) : 0}">
                        <div class="cx-fill" style="transform:scaleX(${((prog ? Math.max(4, prog.percent || 0) : 4) / 100).toFixed(3)})"></div>
                      </div>
                      <span class="cx-row-progress-txt" aria-live="polite">${esc(prog?.message || '')}</span>
                    </div>
                  </div>
                  <div class="cx-row-side">
                    <button class="cx-act-btn danger" data-dl-cancel="${esc(dlKey)}" ${prog && prog.cancellable ? '' : 'hidden'} aria-label="取消下载 ${esc(doc.name)}">取消</button>
                    <button class="cx-act-btn${saved ? ' ghost' : ''}" data-cdoc="${esc(nd.knowledgeId)}:${dIdx}" data-dl-btn="1" data-idle-label="${idleLabel}" ${prog ? 'disabled' : ''} aria-label="${idleLabel} ${esc(doc.name)}">
                      ${I.download || I.export}<span>${prog ? (prog.percent >= 0 ? prog.percent + '%' : '导出中') : idleLabel}</span>
                    </button>
                  </div>
                </div>`;
              }).join('')}
            </div>` : ''}
          </div>`;
        }).join('')}
      </section>`).join('') : `<div class="cx-empty">该课程暂无章节目录</div>`;

    box.querySelectorAll('[data-kid]').forEach(b => b.onclick = async () => {
      const kid = b.dataset.kid;
      const cur = courseState.nodeDocs[kid];
      if (cur && cur.loading) return;
      if (cur && cur.docs && !cur.error) {
        cur.open = !cur.open;
        renderCourseChapters(box, p, ctx, false);
        box.querySelector(`[data-kid="${CSS.escape(kid)}"]`)?.focus({ preventScroll: true });
        return;
      }
      const tabSeq = courseViewSeq;
      const reqId = (cur?.reqId || 0) + 1;
      courseState.nodeDocs[kid] = { open: true, loading: true, error: '', docs: null, reqId };
      renderCourseChapters(box, p, ctx, false);
      try {
        const docs = await CX.getChapterDocs(c, kid);
        if (tabSeq !== courseViewSeq || courseState.nodeDocs[kid]?.reqId !== reqId || courseState.course?.key !== c.key || courseState.tab !== 'chapters' || !box.isConnected) return;
        courseState.nodeDocs[kid] = { open: true, loading: false, error: '', docs, reqId };
      } catch (e) {
        if (tabSeq !== courseViewSeq || courseState.nodeDocs[kid]?.reqId !== reqId || courseState.course?.key !== c.key || courseState.tab !== 'chapters' || !box.isConnected) return;
        courseState.nodeDocs[kid] = { open: false, loading: false, error: e.message || '读取失败，点按重试', docs: null, reqId };
      }
      renderCourseChapters(box, p, ctx, false);
      box.querySelector(`[data-kid="${CSS.escape(kid)}"]`)?.focus({ preventScroll: true });
    });

    box.querySelectorAll('[data-cdoc]').forEach(b => b.onclick = () => {
      const [kid, idxStr] = b.dataset.cdoc.split(':');
      const doc = courseState.nodeDocs[kid]?.docs?.[+idxStr];
      if (!doc) return;
      runItemDownload({ ...doc, courseId: c.courseId }, 'https://mooc1.chaoxing.com/', ctx, () => {
        if (box.isConnected && courseState.tab === 'chapters') renderCourseChapters(box, p, ctx, false);
      });
    });
    box.querySelectorAll('[data-dl-cancel]').forEach(b => b.onclick = () => {
      const rec = activeDownloads.get(b.dataset.dlCancel);
      if (rec?.cancelToken) rec.cancelToken.cancelled = true;
    });
  }

  /* --- 课程详情子视图 3：单课程作业 --- */
  async function renderCourseWorks(box, p, ctx, force) {
    const { I } = ctx;
    const c = courseState.course;
    const seq = ++courseViewSeq;
    if (force || !courseState.works) {
      box.innerHTML = ctx.skeletonHtml(3);
      try {
        const items = await CX.getCourseWorks(c);
        if (seq !== courseViewSeq || courseState.course?.key !== c.key || courseState.tab !== 'works' || !box.isConnected) return;
        courseState.works = items;
      } catch (e) {
        if (seq !== courseViewSeq || courseState.course?.key !== c.key || courseState.tab !== 'works' || !box.isConnected) return;
        box.innerHTML = `<div class="cx-banner danger" role="alert"><span class="cx-banner-text">${esc(e.message || '作业加载失败')}</span><button class="cx-banner-act" id="cxCwRetry">重试</button></div>`;
        box.querySelector('#cxCwRetry').onclick = () => renderCourseWorks(box, p, ctx, true);
        return;
      }
    }
    const list = courseState.works || [];
    box.innerHTML = `<div class="group">
      ${list.length ? list.map((w, idx) => {
        const eff = (w.state === 'todo' && w.dueTs > 0 && w.dueTs <= Date.now()) ? { ...w, state: 'expired' } : w;
        const badge = formatDueBadge(eff);
        const inTask = CX.isInCampusTasks(eff, 'work');
        const isIgnored = (window.CX && CX.isWorkIgnored && CX.isWorkIgnored(eff)) || eff.zeroScore || eff.state === 'info';
        if (eff.state === 'todo' && !isIgnored) {
          return `<div class="cx-row-split">
            <button class="cx-row-main" data-cw="${idx}">
              <span class="cx-row-title">${esc(eff.title)}</span>
              <span class="cx-row-sub">
                <span class="cx-tag ${badge.cls}">${esc(badge.text)}</span>
                ${eff.dueIso ? `<span>${esc(eff.dueIso.replace('T', ' ').slice(5))} 截止</span>` : ''}
              </span>
            </button>
            <div class="cx-row-side">
              <button class="cx-act-btn${inTask ? ' done' : ''}" data-cwadd="${idx}" aria-pressed="${inTask}" aria-label="${inTask ? `移出待办：${esc(eff.title)}` : `加入待办：${esc(eff.title)}`}">
                ${inTask ? `${I.tick}<span>已加入</span>` : `${I.plus}<span>待办</span>`}
              </button>
            </div>
          </div>`;
        }
        return `<button class="cx-row clickable" data-cw="${idx}">
          <span class="cx-row-main">
            <span class="cx-row-title">${esc(eff.title)}</span>
            <span class="cx-row-sub"><span class="cx-tag ${badge.cls}">${esc(badge.text)}</span></span>
          </span>
          <i class="chev" aria-hidden="true"></i>
        </button>`;
      }).join('') : '<div class="cx-empty">本课程暂无作业</div>'}
    </div>`;

    box.querySelectorAll('[data-cw]').forEach(b => b.onclick = () => {
      openWorkDetailSheet(list[+b.dataset.cw], ctx, () => renderCourseWorks(box, p, ctx, false));
    });
    box.querySelectorAll('[data-cwadd]').forEach(b => b.onclick = () => {
      const idx = b.dataset.cwadd;
      const w = list[+idx];
      if (CX.isInCampusTasks(w, 'work')) {
        const removed = CX.removeTaskItem(w, 'work');
        if (removed) ctx.toast('已移出待办清单', true, { label: '撤销', fn: () => { CX.restoreTaskEntry(removed); renderCourseWorks(box, p, ctx, false); } });
      } else {
        CX.upsertTaskItem(w, { kind: 'work' });
        ctx.toast('已加入待办并同步提醒', true, { label: '查看待办', fn: () => ctx.switchTab('tasks') });
      }
      renderCourseWorks(box, p, ctx, false);
      box.querySelector(`[data-cwadd="${idx}"]`)?.focus({ preventScroll: true });
    });
  }

  /* --- 课程详情子视图 4：单课程考试 --- */
  async function renderCourseExams(box, p, ctx, force) {
    const { I } = ctx;
    const c = courseState.course;
    const seq = ++courseViewSeq;
    if (force || !courseState.exams) {
      box.innerHTML = ctx.skeletonHtml(2);
      try {
        const items = await CX.getCourseExams(c);
        if (seq !== courseViewSeq || courseState.course?.key !== c.key || courseState.tab !== 'exams' || !box.isConnected) return;
        courseState.exams = items;
      } catch (e) {
        if (seq !== courseViewSeq || courseState.course?.key !== c.key || courseState.tab !== 'exams' || !box.isConnected) return;
        box.innerHTML = `<div class="cx-banner danger" role="alert"><span class="cx-banner-text">${esc(e.message || '考试列表加载失败')}</span><button class="cx-banner-act" id="cxCeRetry">重试</button></div>`;
        box.querySelector('#cxCeRetry').onclick = () => renderCourseExams(box, p, ctx, true);
        return;
      }
    }
    const list = courseState.exams || [];
    box.innerHTML = `<div class="group">
      ${list.length ? list.map((ex, idx) => {
        const badge = formatDueBadge(ex);
        const inTask = CX.isInCampusTasks(ex, 'exam');
        const active = ex.state === 'todo' || ex.state === 'upcoming';
        return `<div class="cx-row">
          <div class="cx-row-main">
            <span class="cx-row-title">${esc(ex.title)}</span>
            <span class="cx-row-sub">
              <span class="cx-tag ${badge.cls}">${esc(badge.text)}</span>
              ${ex.scoreText ? `<span>${esc(ex.scoreText)}</span>` : ''}
            </span>
          </div>
          ${active ? `<button class="cx-act-btn${inTask ? ' done' : ''}" data-ceadd="${idx}" aria-pressed="${inTask}" aria-label="${inTask ? `取消考试提醒：${esc(ex.title)}` : `添加考试提醒：${esc(ex.title)}`}">
            ${inTask ? `${I.tick}<span>已提醒</span>` : `${I.bell || I.plus}<span>提醒</span>`}
          </button>` : ''}
        </div>`;
      }).join('') : '<div class="cx-empty">本课程暂无在线考试或测验</div>'}
    </div>`;

    box.querySelectorAll('[data-ceadd]').forEach(b => b.onclick = () => {
      const idx = b.dataset.ceadd;
      const ex = list[+idx];
      if (CX.isInCampusTasks(ex, 'exam')) {
        const removed = CX.removeTaskItem(ex, 'exam');
        if (removed) ctx.toast('已取消考试提醒', true, { label: '撤销', fn: () => { CX.restoreTaskEntry(removed); renderCourseExams(box, p, ctx, false); } });
      } else {
        CX.upsertTaskItem(ex, { kind: 'exam' });
        ctx.toast('考试提醒已加入待办', true, { label: '查看待办', fn: () => ctx.switchTab('tasks') });
      }
      renderCourseExams(box, p, ctx, false);
      box.querySelector(`[data-ceadd="${idx}"]`)?.focus({ preventScroll: true });
    });
  }

  /* =========================================================
   * 3. 弹层：登录与多账号 / 作业详情 / 通知全文 / 提醒设置
   * ========================================================= */
  function openAuthSheet(ctx, onDone, opts = {}) {
    stopQrPoll();
    const { I, openSheet, closeSheet, setupSeg, toast } = ctx;
    const cur = CX.getSession();
    const accounts = CX.getAccounts();
    const showAccounts = accounts.length > 0 && !opts.forceLogin;

    if (showAccounts) {
      const sheet = openSheet(`
        <div class="sheet-title">学习通账号</div>
        <div class="sheet-sub">支持保存多个学习通账号并随时切换</div>
        <div class="cx-sheet-list">
          ${accounts.map((a, idx) => `
            <div class="cx-sheet-row">
              <button class="cx-row-main" data-pick="${idx}" aria-label="${a.isExpired ? `重新登录 ${esc(a.name)}` : `切换至 ${esc(a.name)}`}">
                <span class="cx-row-title">${esc(a.name)}${cur && cur.uid === a.uid ? '（当前）' : ''}</span>
                <span class="cx-row-sub">${a.isExpired ? '会话已失效，点按重新登录' : '已保存会话'}</span>
              </button>
              <button class="cx-act-btn ghost" data-rm="${idx}" aria-label="移除账号 ${esc(a.name)}">${I.trash}</button>
            </div>`).join('')}
        </div>
        <div class="cx-sheet-actions">
          <button class="btn primary" id="cxAddAcc">扫码或密码登录</button>
          ${cur ? '<button class="btn ghost" id="cxLogoutCur">退出当前账号</button>' : ''}
        </div>`);
      sheet.querySelector('#cxAddAcc').onclick = () => openAuthSheet(ctx, onDone, { forceLogin: true });
      const lo = sheet.querySelector('#cxLogoutCur');
      if (lo) lo.onclick = () => { CX.logoutCurrent(); closeSheet(); toast('已退出当前学习通账号'); onDone?.(); };
      sheet.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => {
        const a = accounts[+b.dataset.pick];
        if (a.isExpired) { openAuthSheet(ctx, onDone, { forceLogin: true }); return; }
        if (CX.switchAccount(a.uid)) { closeSheet(); toast(`已切换至 ${a.name}`); onDone?.(); }
      });
      sheet.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => {
        const a = accounts[+b.dataset.rm];
        const wasCurrent = cur && String(cur.uid) === String(a.uid);
        CX.removeAccount(a.uid);
        if (wasCurrent) onDone?.();
        toast(`已移除 ${a.name}`, true, {
          label: '撤销',
          fn: () => { CX.restoreAccount(a); onDone?.(); }
        });
        openAuthSheet(ctx, onDone);
      });
      return;
    }

    let mode = 'qr';
    let qrState = null;
    const isCoarse = (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) || window.innerWidth <= 600;
    const sheet = openSheet(`
      <div class="sheet-title">登录学习通</div>
      <div class="seg cx-main-seg" id="cxAuthSeg">
        <button class="seg-item active" data-value="qr">学习通扫码</button>
        <button class="seg-item" data-value="pwd">手机号密码</button>
      </div>
      <div id="cxAuthBody"></div>`);

    sheet.onDismiss = () => {
      mode = 'closed';
      qrGen++;
      stopQrPoll();
    };

    const body = sheet.querySelector('#cxAuthBody');

    const startQr = async () => {
      stopQrPoll();
      const myGen = ++qrGen;
      body.innerHTML = `<div class="cx-qr-box">
        <div class="cx-qr-frame"><span class="cx-qr-status">加载二维码...</span></div>
        <div class="cx-qr-status" id="cxQrStatus" aria-live="polite">正在获取学习通登录二维码</div>
      </div>`;
      try {
        const nextQr = await CX.initQrLogin();
        if (!sheet.isConnected || sheet.inert || mode !== 'qr' || myGen !== qrGen) return;
        qrState = nextQr;
        body.innerHTML = `<div class="cx-qr-box">
          <div class="cx-qr-frame"><img id="cxQrImg" src="${qrState.qrDataUrl}" alt="学习通登录二维码"></div>
          <div class="cx-qr-status" id="cxQrStatus" aria-live="polite">请使用学习通 App 扫码确认</div>
          <div class="cx-qr-tip">本机单设备登录可先保存图片，再打开学习通「扫一扫 → 相册」识别</div>
          <div class="cx-qr-actions">
            <button class="btn ghost" id="cxQrRefresh">刷新二维码</button>
            <button class="btn ${isCoarse ? 'primary' : 'ghost'}" id="cxQrSave">保存图片</button>
          </div>
        </div>`;
        body.querySelector('#cxQrRefresh').onclick = startQr;
        body.querySelector('#cxQrSave').onclick = () => {
          const b64 = qrState.qrDataUrl.split(',')[1] || '';
          if (window.HXNative && HXNative.exportFile) {
            HXNative.exportFile(b64, '学习通登录二维码.png', 'image/png');
          } else {
            const a = document.createElement('a');
            a.href = qrState.qrDataUrl;
            a.download = '学习通登录二维码.png';
            a.click();
          }
          toast('已保存二维码，可在学习通相册扫码');
        };
        const poll = async () => {
          if (!sheet.isConnected || sheet.inert || mode !== 'qr' || myGen !== qrGen || !qrState) return;
          try {
            const st = await CX.pollQrStatus(qrState);
            if (!sheet.isConnected || sheet.inert || mode !== 'qr' || myGen !== qrGen) return;
            if (st.cookie) qrState.cookie = st.cookie;
            const stEl = body.querySelector('#cxQrStatus');
            if (st.state === 'confirmed') {
              stopQrPoll();
              closeSheet();
              toast(`已登录 ${st.session.name}`);
              onDone?.();
              return;
            }
            if (st.state === 'expired') {
              if (stEl) stEl.textContent = '二维码已过期，请点击刷新';
              return;
            }
            if (stEl && st.message) stEl.textContent = st.message;
          } catch {}
          if (sheet.isConnected && !sheet.inert && mode === 'qr' && myGen === qrGen) {
            qrTimer = setTimeout(poll, 2000);
          }
        };
        qrTimer = setTimeout(poll, 2000);
      } catch (e) {
        if (!sheet.isConnected || sheet.inert || mode !== 'qr' || myGen !== qrGen) return;
        body.innerHTML = `<div class="cx-empty">${esc(e.message || '二维码获取失败')}<br><button class="btn ghost" id="cxQrRetry">重试</button></div>`;
        body.querySelector('#cxQrRetry').onclick = startQr;
      }
    };

    const drawPwd = () => {
      qrGen++;
      stopQrPoll();
      body.innerHTML = `<form class="cx-form-stack" id="cxPwdForm">
        <label class="cx-sr" for="cxPhone">学习通绑定手机号</label>
        <input class="ios-input" id="cxPhone" type="tel" autocomplete="username" aria-label="学习通绑定手机号" placeholder="学习通绑定手机号" required>
        <label class="cx-sr" for="cxPwd">学习通登录密码</label>
        <input class="ios-input" id="cxPwd" type="password" autocomplete="current-password" aria-label="学习通登录密码" placeholder="登录密码" required>
        <p class="cx-form-hint">凭据仅用于向超星官方换取本地会话，如遇安全校验请改用扫码登录。</p>
        <button class="btn primary" id="cxPwdSub" type="submit">登录</button>
      </form>`;
      const form = body.querySelector('#cxPwdForm');
      form.onsubmit = async e => {
        e.preventDefault();
        const btn = body.querySelector('#cxPwdSub');
        btn.disabled = true;
        btn.textContent = '登录中...';
        try {
          const sess = await CX.loginWithPassword(body.querySelector('#cxPhone').value, body.querySelector('#cxPwd').value);
          closeSheet();
          toast(`已登录 ${sess.name}`);
          onDone?.();
        } catch (err) {
          toast(err.message || '登录失败', false);
          if (btn.isConnected) { btn.disabled = false; btn.textContent = '登录'; }
        }
      };
    };

    if (setupSeg) {
      setupSeg(sheet, val => { mode = val; if (val === 'qr') startQr(); else drawPwd(); });
    } else {
      sheet.querySelectorAll('#cxAuthSeg .seg-item').forEach(b => b.onclick = () => {
        mode = b.dataset.value;
        if (mode === 'qr') startQr(); else drawPwd();
      });
    }
    startQr();
  }

  /* --- 作业详情与提醒 Sheet（扁平容器无套卡 + 4 等宽提醒格 + 错误可重试） --- */
  async function openWorkDetailSheet(work, ctx, onUpdate) {
    const { I, openSheet, closeSheet, toast } = ctx;
    const inTask = CX.isInCampusTasks(work, 'work');
    const isIgnored = !!(window.CX && CX.isWorkIgnored && CX.isWorkIgnored(work));
    const prefs = CX.getPrefs();
    let selectedLeads = [...(prefs.remindLeads || [24, 2])];
    let detail = null;

    const sheet = openSheet(`
      <div class="sheet-title">${esc(work.title)}</div>
      <div class="sheet-sub">${esc([work.courseName, work.statusText].filter(Boolean).join(' · '))}</div>
      <div id="cxWdBody">${ctx.skeletonHtml(2)}</div>
      <div class="cx-sec-head"><h2>提前提醒</h2></div>
      <div class="cx-chips-grid" id="cxLeadChips" role="group" aria-label="提前提醒时间">
        ${[48, 24, 6, 2].map(h => `<button type="button" class="cx-chip${selectedLeads.includes(h) ? ' on' : ''}" data-lh="${h}" aria-pressed="${selectedLeads.includes(h)}">${h} 小时</button>`).join('')}
      </div>
      <div class="cx-sheet-actions">
        <button class="btn primary" id="cxWdTask">${inTask ? '更新待办与提醒' : '加入待办并提醒'}</button>
        <button class="btn ghost" id="cxWdIgnore">${isIgnored ? '恢复显示此作业' : '忽略此作业（移出待办）'}</button>
        ${work.detailUrl ? '<button class="btn ghost" id="cxWdOpen">在浏览器打开原页面</button>' : ''}
      </div>`);

    sheet.querySelectorAll('#cxLeadChips [data-lh]').forEach(b => b.onclick = () => {
      const h = +b.dataset.lh;
      if (selectedLeads.includes(h)) selectedLeads = selectedLeads.filter(x => x !== h);
      else selectedLeads.push(h);
      selectedLeads.sort((a, b2) => b2 - a);
      const on = selectedLeads.includes(h);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });

    const openBtn = sheet.querySelector('#cxWdOpen');
    if (openBtn) openBtn.onclick = () => openExternal(work.detailUrl);

    const ignoreBtn = sheet.querySelector('#cxWdIgnore');
    if (ignoreBtn) ignoreBtn.onclick = () => {
      if (CX.isWorkIgnored(work)) {
        CX.unignoreWork(work);
        closeSheet();
        toast('已恢复显示此作业');
      } else {
        CX.ignoreWork(work);
        closeSheet();
        toast('已忽略并移出待办清单', true, {
          label: '撤销',
          fn: () => { CX.unignoreWork(work); onUpdate?.(); }
        });
      }
      onUpdate?.();
    };

    sheet.querySelector('#cxWdTask').onclick = async () => {
      const dueIso = detail?.dueIso || work.dueIso || '';
      CX.upsertTaskItem(work, { kind: 'work', dueIso, leadHours: selectedLeads });
      if (window.HXNative && HXNative.hasNotificationPermission && !HXNative.hasNotificationPermission() && ctx.ensureNativeNotifyPermission) {
        await ctx.ensureNativeNotifyPermission();
      }
      closeSheet();
      toast('已加入待办并同步截止提醒', true, { label: '查看待办', fn: () => ctx.switchTab('tasks') });
      onUpdate?.();
    };

    const loadDetail = async () => {
      const body = sheet.querySelector('#cxWdBody');
      if (!body) return;
      body.innerHTML = ctx.skeletonHtml(2);
      try {
        detail = await CX.getWorkDetail(work);
        if (!sheet.isConnected || sheet.inert) return;
        body.innerHTML = `
          <div class="cx-detail-kv">
            <div class="cx-kv-cell"><span>截止时间</span><b>${esc(detail.endTime || (detail.dueIso ? detail.dueIso.replace('T', ' ') : work.timeText || '未标注'))}</b></div>
            <div class="cx-kv-cell"><span>题量与分值</span><b>${detail.questionCount ? `${detail.questionCount} 题` : '—'}${detail.zeroScore ? ' / 不计分' : (detail.fullScore ? ` / 满分 ${detail.fullScore}` : '')}${detail.myScore ? ` · 得 ${detail.myScore}` : ''}</b></div>
          </div>
          ${detail.attachments.length ? `
            <div class="cx-sec-head"><h2>作业附件</h2><span class="cx-sec-meta">${detail.attachments.length} 个</span></div>
            <div class="cx-sheet-list">${detail.attachments.map((att, idx) => `
              <div class="cx-sheet-row">
                <div class="cx-row-main"><span class="cx-row-title">${esc(att.name)}</span></div>
                <button class="cx-act-btn" data-watt="${idx}" aria-label="下载附件 ${esc(att.name)}">${I.download || I.export}<span>下载</span></button>
              </div>`).join('')}</div>` : ''}
          ${detail.questions.length ? `
            <div class="cx-sec-head"><h2>题目概览</h2><span class="cx-sec-meta">前 ${Math.min(5, detail.questions.length)} 题</span></div>
            <div class="cx-q-list">${detail.questions.slice(0, 5).map(q => `
              <div class="cx-q-item">
                <div>${esc(q.stem)}</div>
                ${q.myAns || q.rightAns ? `<div class="cx-q-ans">${esc([q.myAns ? `我的作答：${q.myAns}` : '', q.rightAns ? `参考答案：${q.rightAns}` : ''].filter(Boolean).join(' · '))}</div>` : ''}
              </div>`).join('')}</div>` : ''}`;

        body.querySelectorAll('[data-watt]').forEach(b => b.onclick = async () => {
          const att = detail.attachments[+b.dataset.watt];
          b.disabled = true;
          const sp = b.querySelector('span');
          if (sp) sp.textContent = '下载中...';
          try {
            const res = await CX.downloadCoursewareItem(att, { referer: work.detailUrl });
            toast(`已保存 ${shortName(res?.name || att.name)}`);
          } catch (e) {
            if (!e.cancelled) toast(e.message || '附件下载失败', false);
          } finally {
            if (b.isConnected) {
              b.disabled = false;
              if (sp) sp.textContent = '下载';
            }
          }
        });
      } catch (e) {
        if (!sheet.isConnected || sheet.inert) return;
        body.innerHTML = `
          <div class="cx-detail-kv">
            <div class="cx-kv-cell"><span>状态</span><b>${esc(work.statusText)}</b></div>
            <div class="cx-kv-cell"><span>剩余时间</span><b>${esc(work.timeText || '未标注')}</b></div>
          </div>
          <div class="cx-banner warn" role="status">
            <span class="cx-banner-text">未能加载题目与附件详情</span>
            <button class="cx-banner-act" id="cxWdRetry">重试</button>
          </div>`;
        body.querySelector('#cxWdRetry').onclick = loadDetail;
      }
    };
    loadDetail();
  }

  /* --- 通知全文 Sheet --- */
  function openNoticeSheet(notice, ctx) {
    const { I, openSheet, closeSheet, toast } = ctx;
    const sheet = openSheet(`
      <div class="sheet-title">${esc(notice.title)}</div>
      <div class="sheet-sub">${esc([notice.sender, notice.time].filter(Boolean).join(' · '))}</div>
      <div class="cx-notice-body">${esc(notice.content || '（无正文内容）')}</div>
      ${notice.attachments?.length ? `
        <div class="cx-sec-head"><h2>附带内容</h2></div>
        <div class="cx-sheet-list">${notice.attachments.map((att, idx) => `
          <div class="cx-sheet-row">
            <div class="cx-row-main">
              <span class="cx-row-title">${esc(att.title)}</span>
              ${att.sub || att.sizeText ? `<span class="cx-row-sub">${esc(att.sub || att.sizeText)}</span>` : ''}
            </div>
            ${att.kind === 'file'
              ? `<button class="cx-act-btn" data-natt="${idx}" aria-label="下载附件 ${esc(att.title)}">${I.download || I.export}<span>下载</span></button>`
              : att.url ? `<button class="cx-act-btn" data-nopen="${idx}" aria-label="打开 ${esc(att.title)}">打开</button>` : ''}
          </div>`).join('')}</div>` : ''}
      <div class="cx-sheet-actions">
        <button class="btn primary" id="cxNoticeToTask">转为待办提醒</button>
      </div>`);

    sheet.querySelector('#cxNoticeToTask').onclick = () => {
      const att = (notice.attachments || []).find(a => a.sub);
      const parsed = att ? CX.parseDeadlineText(att.sub) : CX.parseDeadlineText(notice.content);
      CX.upsertTaskItem({
        id: `notice:${notice.id}`,
        title: notice.title,
        courseName: notice.sender ? `${notice.sender} 通知` : '学习通通知',
        dueIso: parsed.dueIso,
        state: 'todo'
      }, { kind: 'notice' });
      closeSheet();
      toast('已加入待办清单', true, { label: '查看待办', fn: () => ctx.switchTab('tasks') });
    };

    sheet.querySelectorAll('[data-nopen]').forEach(b => b.onclick = () => {
      openExternal(notice.attachments[+b.dataset.nopen]?.url);
    });
    sheet.querySelectorAll('[data-natt]').forEach(b => b.onclick = async () => {
      const att = notice.attachments[+b.dataset.natt];
      b.disabled = true;
      const sp = b.querySelector('span');
      if (sp) sp.textContent = '下载中...';
      try {
        await CX.downloadCoursewareItem({ id: att.objectId, objectId: att.objectId, name: att.title, allowDownload: true }, {});
        toast(`已保存 ${shortName(att.title)}`);
      } catch (e) {
        if (!e.cancelled) toast(e.message || '附件下载失败', false);
      } finally {
        if (b.isConnected) {
          b.disabled = false;
          if (sp) sp.textContent = '下载';
        }
      }
    });
  }

  /* --- 提醒与同步设置 Sheet --- */
  function openPrefsSheet(ctx, onDone) {
    const { openSheet, toast } = ctx;
    const prefs = CX.getPrefs();
    let leads = [...(prefs.remindLeads || [24, 2])];
    const hasNativeNotify = !!(window.HXNative && HXNative.hasNotificationPermission);
    const granted = hasNativeNotify ? !!HXNative.hasNotificationPermission() : true;

    const sheet = openSheet(`
      <div class="sheet-title">同步与提醒设置</div>
      <div class="sheet-sub">待交作业与考试自动写入待办清单，并在截止前发送本地提醒</div>
      ${hasNativeNotify && !granted ? `<div class="cx-banner warn" id="cxPermTip" role="status">
        <span class="cx-banner-text">尚未开启系统通知权限，后台作业提醒无法弹出</span>
        <button class="cx-banner-act" id="cxGrantPerm">去开启</button>
      </div>` : ''}
      <div class="cx-sheet-list">
        <div class="cx-sheet-row">
          <div class="cx-row-main">
            <span class="cx-row-title">自动同步待交作业到待办</span>
            <span class="cx-row-sub">交完后自动勾选完成，不覆盖手写待办</span>
          </div>
          <button class="ios-switch${prefs.autoSyncTasks ? ' on' : ''}" id="cxSwTasks" role="switch" aria-checked="${prefs.autoSyncTasks}" aria-label="自动同步待交作业到待办"></button>
        </div>
        <div class="cx-sheet-row">
          <div class="cx-row-main">
            <span class="cx-row-title">同步在线考试与测验倒计时</span>
            <span class="cx-row-sub">在作业看板下方展示即将开始的测验</span>
          </div>
          <button class="ios-switch${prefs.includeExams ? ' on' : ''}" id="cxSwExams" role="switch" aria-checked="${prefs.includeExams}" aria-label="同步在线考试与测验"></button>
        </div>
      </div>
      <div class="cx-sec-head"><h2>默认提前提醒节点</h2></div>
      <div class="cx-chips-grid" id="cxPrefLeads" role="group" aria-label="默认提前提醒时间">
        ${[48, 24, 6, 2].map(h => `<button type="button" class="cx-chip${leads.includes(h) ? ' on' : ''}" data-pl="${h}" aria-pressed="${leads.includes(h)}">${h} 小时</button>`).join('')}
      </div>`);

    const permBtn = sheet.querySelector('#cxGrantPerm');
    if (permBtn && ctx.ensureNativeNotifyPermission) {
      permBtn.onclick = async () => {
        const ok = await ctx.ensureNativeNotifyPermission();
        if (ok) { sheet.querySelector('#cxPermTip')?.remove(); toast('已开启通知权限'); }
      };
    }

    const swTasks = sheet.querySelector('#cxSwTasks');
    swTasks.onclick = () => {
      const v = !CX.getPrefs().autoSyncTasks;
      CX.updatePrefs({ autoSyncTasks: v });
      swTasks.classList.toggle('on', v);
      swTasks.setAttribute('aria-checked', String(v));
      onDone?.();
    };
    const swExams = sheet.querySelector('#cxSwExams');
    swExams.onclick = () => {
      const v = !CX.getPrefs().includeExams;
      CX.updatePrefs({ includeExams: v });
      swExams.classList.toggle('on', v);
      swExams.setAttribute('aria-checked', String(v));
      onDone?.();
    };

    sheet.querySelectorAll('#cxPrefLeads [data-pl]').forEach(b => b.onclick = () => {
      const h = +b.dataset.pl;
      if (leads.includes(h)) leads = leads.filter(x => x !== h);
      else leads.push(h);
      leads.sort((a, b2) => b2 - a);
      CX.updatePrefs({ remindLeads: leads });
      CX.scheduleReminders();
      const on = leads.includes(h);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      toast(leads.length ? `已设提前 ${leads.join(' / ')} 小时提醒` : '已关闭自动截止提醒');
    });
  }

  /* --- 首页学习通动态卡片（仅登录后展示，零未登录干扰） --- */
  function renderHomeCard(box, ctx) {
    const sess = window.CX ? CX.getSession() : null;
    if (!sess) { box.remove(); return false; }
    const { I, chevr = '' } = ctx;
    const cache = CX.getCache() || { courses: [], worksByCourse: {}, examsByCourse: {}, notices: [], recentCourses: [] };
    const courses = Array.isArray(cache.courses) ? cache.courses : [];
    const activeCourses = courses.filter(c => !c.archived);
    const works = CX.flattenWorks(cache).filter(w => w.state === 'todo');
    const exams = CX.getPrefs().includeExams
      ? CX.flattenExams(cache).filter(e => e.state === 'todo' || e.state === 'upcoming')
      : [];
    const unreadNotices = (cache.notices || []).filter(n => !n.isRead).length;
    const pendingItems = [
      ...works.map(w => ({ kind: 'work', item: w, dueTs: w.dueTs || Number.MAX_SAFE_INTEGER })),
      ...exams.map(e => ({ kind: 'exam', item: e, dueTs: e.dueTs || Number.MAX_SAFE_INTEGER }))
    ].sort((a, b) => a.dueTs - b.dueTs).slice(0, 2);

    const recentKeys = Array.isArray(cache.recentCourses) ? cache.recentCourses : [];
    const quickCourses = [];
    const seenCourse = new Set();
    for (const k of recentKeys) {
      const c = courses.find(x => String(x.key) === String(k));
      if (c && !seenCourse.has(c.key)) { seenCourse.add(c.key); quickCourses.push(c); }
    }
    for (const c of activeCourses) {
      if (quickCourses.length >= 3) break;
      if (!seenCourse.has(c.key)) { seenCourse.add(c.key); quickCourses.push(c); }
    }
    const topCourses = quickCourses.slice(0, 3);

    const statusBits = [];
    const totalPending = works.length + exams.length;
    if (sess.isExpired) statusBits.push('会话已过期');
    else {
      if (totalPending) statusBits.push(`${totalPending} 待办`);
      if (unreadNotices) statusBits.push(`${unreadNotices} 未读`);
      if (!statusBits.length && activeCourses.length) statusBits.push(`${activeCourses.length} 门课`);
    }

    box.innerHTML = `
      <div class="section-head">
        <button data-cx-hm-tab="works">学习通${statusBits.length ? ` <small>${esc(statusBits.join(' · '))}</small>` : ''} ${chevr}</button>
        <button class="text-link" data-cx-hm-tab="courses">课件 ${chevr}</button>
      </div>
      ${sess.isExpired ? `
        <button class="cx-hm-row cx-hm-expired" id="cxHmRelogin">
          <span class="cx-hm-main">
            <span class="cx-hm-title">学习通登录已失效</span>
            <span class="cx-hm-sub">点按重新登录以继续同步课件与作业提醒</span>
          </span>
          <span class="cx-tag danger">去登录</span>
        </button>` : `
        ${pendingItems.length ? `<div class="cx-hm-list">
          ${pendingItems.map((entry, idx) => {
            const it = entry.item;
            const badge = formatDueBadge(it);
            return `<button class="cx-hm-row" data-cx-hm-item="${idx}">
              <span class="cx-hm-main">
                <span class="cx-hm-title">${entry.kind === 'exam' ? '[考试] ' : ''}${esc(it.title)}</span>
                <span class="cx-hm-sub">${esc(it.courseName || '学习通')}</span>
              </span>
              <span class="cx-tag ${badge.cls}">${esc(badge.text)}</span>
            </button>`;
          }).join('')}
        </div>` : `<div class="cx-hm-idle">${unreadNotices ? `暂无待交作业，有 ${unreadNotices} 条未读课程通知` : '暂无待交作业，可直接进入课程查阅课件'}</div>`}
        ${topCourses.length ? `<div class="cx-hm-courses" aria-label="快捷课件入口">
          ${topCourses.map((c, idx) => `<button class="cx-hm-course" data-cx-hm-course="${idx}" title="${esc(c.name)}">
            ${I.folder || I.book}<span>${esc(c.name)}</span>
          </button>`).join('')}
        </div>` : ''}`}`;

    box.querySelectorAll('[data-cx-hm-tab]').forEach(b => b.onclick = () => openHubTab(b.dataset.cxHmTab, ctx));
    const relogin = box.querySelector('#cxHmRelogin');
    if (relogin) relogin.onclick = () => openAuthSheet(ctx, () => {
      if (ctx.onHomeRefresh) ctx.onHomeRefresh();
    }, { forceLogin: true });
    box.querySelectorAll('[data-cx-hm-item]').forEach(b => b.onclick = () => {
      const entry = pendingItems[+b.dataset.cxHmItem];
      if (!entry) return;
      if (entry.kind === 'work') openWorkDetailSheet(entry.item, ctx, () => ctx.onHomeRefresh?.());
      else openHubTab('works', ctx);
    });
    box.querySelectorAll('[data-cx-hm-course]').forEach(b => b.onclick = () => {
      const c = topCourses[+b.dataset.cxHmCourse];
      if (c) openCourse(c, ctx, { tab: 'materials' });
    });
    return true;
  }

  /* --- 课表课程关联学习通课程选择器 --- */
  function openCoursePickerSheet(timetableName, ctx, onPicked) {
    const { openSheet, closeSheet, toast } = ctx;
    const courses = (CX.getCache()?.courses || []).slice().sort((a, b) => Number(!!a.archived) - Number(!!b.archived));
    if (!courses.length) {
      toast('学习通尚未同步课程，请先进入学习通刷新', false);
      openHubTab('courses', ctx);
      return;
    }
    const curHit = CX.findCourseForTimetable(timetableName);
    const sheet = openSheet(`
      <div class="sheet-title">关联学习通课程</div>
      <div class="sheet-sub">为「${esc(timetableName)}」指定课件与作业来源</div>
      <div class="cx-sheet-list">
        ${courses.map((c, idx) => `
          <button class="cx-sheet-row cx-pick-row" data-cpick="${idx}">
            <span class="cx-row-main">
              <span class="cx-row-title">${esc(c.name)}${c.archived ? '（归档）' : ''}</span>
              <span class="cx-row-sub">${esc([c.teacher, fmtClassName(c.className)].filter(Boolean).join(' · ') || '学习通课程')}</span>
            </span>
            ${curHit?.course?.key === c.key ? '<span class="cx-tag accent">当前</span>' : '<i class="chev" aria-hidden="true"></i>'}
          </button>`).join('')}
      </div>
      ${curHit?.mapped ? '<div class="cx-sheet-actions"><button class="btn ghost" id="cxUnbindCourse">恢复自动匹配</button></div>' : ''}`);
    sheet.querySelectorAll('[data-cpick]').forEach(b => b.onclick = () => {
      const picked = courses[+b.dataset.cpick];
      if (!picked) return;
      CX.bindTimetableCourse(timetableName, picked.key);
      closeSheet();
      toast(`已关联 ${shortName(picked.name, 16)}`);
      onPicked?.(picked);
    });
    const unbind = sheet.querySelector('#cxUnbindCourse');
    if (unbind) unbind.onclick = () => {
      CX.unbindTimetableCourse(timetableName);
      closeSheet();
      toast('已恢复自动匹配');
      onPicked?.(null);
    };
  }

  return {
    renderHub,
    renderCourse,
    renderHomeCard,
    openCourse,
    openHubTab,
    openWorkDetailSheet,
    openNoticeSheet,
    openCoursePickerSheet,
    openAuthSheet,
    openPrefsSheet,
    triggerSync: (p, ctx) => triggerFullSync(p, ctx, true)
  };
})();
