/* =========================================================
 * 雨课堂 UI 模块：总控、登录、扫码签到、实时课堂/回放、签到记录、题库重温、节点测速
 * ========================================================= */
window.YktUI = (() => {
  'use strict';

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  let ctxRef = null;
  let hubLessons = [];
  let hubLoading = false;
  let qrAbort = null;
  let yktScanSess = null;

  /* 课堂状态 */
  let cls = null;
  /* 签到历史分页状态 */
  let checkinState = { list: [], nextId: '', loading: false, attendance: {} };
  /* 题库重温状态 */
  let refState = { filter: 'all', batch: false, selected: new Set(), quiz: null };

  const CHEV_L = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>';
  const CHEV_R = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';

  function loadAccountAvatar(box, account) {
    box.textContent = Array.from(String(account.name || '').trim())[0] || '雨';
    if (!account.avatar) return;
    const image = new Image();
    image.alt = '';
    // 雨课堂头像 CDN 会拒绝带本地页面来源的请求。加载成功前保留姓名首字。
    image.referrerPolicy = 'no-referrer';
    image.onload = () => box.replaceChildren(image);
    image.src = account.avatar;
  }

  function stopYktScan() {
    if (!yktScanSess) return;
    if (yktScanSess.timer) clearInterval(yktScanSess.timer);
    if (yktScanSess.stream) yktScanSess.stream.getTracks().forEach(t => t.stop());
    yktScanSess = null;
  }

  function closeLightbox() {
    const el = document.getElementById('yktLightbox');
    if (!el) return false;
    el.remove();
    return true;
  }

  function openLightbox(slides, startIdx) {
    closeLightbox();
    const list = (Array.isArray(slides) ? slides : []).filter(Boolean);
    if (!list.length) return;
    let idx = Math.max(0, Math.min(startIdx || 0, list.length - 1));
    let zoomed = false;
    const I = ctxRef.I;
    const el = document.createElement('div');
    el.id = 'yktLightbox';
    el.className = 'ykt-lightbox';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', '课件大图');
    const draw = () => {
      const cur = list[idx];
      const url = typeof cur === 'string' ? cur : (cur.cover_url || cur.cover || '');
      el.innerHTML = `
        <div class="ykt-lb-bar">
          <span class="ykt-page-num" style="color:#fff">${idx + 1} / ${list.length}</span>
          <button class="ykt-lb-btn" id="yktLbClose" aria-label="关闭">${I.close}</button>
        </div>
        <div class="ykt-lb-body${zoomed ? ' zoomed' : ''}" id="yktLbBody">
          <img src="${esc(url)}" referrerpolicy="no-referrer" alt="">
        </div>
        ${list.length > 1 ? `<div class="ykt-lb-foot">
          <button class="ykt-lb-btn" id="yktLbPrev" aria-label="上一页" ${idx <= 0 ? 'disabled' : ''}>${CHEV_L}</button>
          <button class="ykt-lb-btn" id="yktLbNext" aria-label="下一页" ${idx >= list.length - 1 ? 'disabled' : ''}>${CHEV_R}</button>
        </div>` : ''}`;
      el.querySelector('#yktLbClose').onclick = closeLightbox;
      el.querySelector('#yktLbBody').onclick = () => { zoomed = !zoomed; draw(); };
      const prev = el.querySelector('#yktLbPrev');
      const next = el.querySelector('#yktLbNext');
      if (prev) prev.onclick = e => { e.stopPropagation(); if (idx > 0) { idx--; zoomed = false; draw(); } };
      if (next) next.onclick = e => { e.stopPropagation(); if (idx < list.length - 1) { idx++; zoomed = false; draw(); } };
    };
    draw();
    document.body.appendChild(el);
  }

  /* =========================================================
   * 1. 雨课堂总控页 (#ykt)
   * ========================================================= */
  async function renderHub(p, ctx, opts = {}) {
    ctxRef = ctx;
    const { I, switchTab, toast } = ctx;
    const sess = YKT.getSession();
    const prefs = YKT.getPrefs();
    const srv = YKT.serverOf(sess ? sess.server : YKT.activeServer());
    const refCount = YKT.getRefs().length;

    const renderBody = () => {
      const sNow = YKT.getSession();
      const pNow = YKT.getPrefs();
      const srvNow = YKT.serverOf(sNow ? sNow.server : YKT.activeServer());
      const liveCount = hubLessons.length;

      const accountsCount = YKT.getAccounts().length;
      const lessonHtml = !sNow ? `
        <div class="card bind-prompt">
          <div class="ykt-acc-avatar" style="margin:auto">${I.rain}</div>
          <h2>雨课堂</h2>
          <div class="ykt-node-chips" id="yktHubNodes">${YKT.SERVERS.map(n => `
            <button class="chip-btn small${n.id === srvNow.id ? ' on' : ''}" data-srv="${n.id}">${esc(n.short)}</button>
          `).join('')}</div>
          <button class="btn primary" id="yktGoLogin">登录雨课堂</button>
          ${accountsCount ? `<button class="btn ghost" id="yktPickSaved">已有账号 (${accountsCount})</button>` : ''}
        </div>` : `
        <div class="ykt-quick-bar">
          <div class="ykt-qcell">
            <div class="ykt-qcell-txt"><small>正在上课</small><b>${hubLoading ? '…' : liveCount + ' 门'}</b></div>
            <span class="ykt-pill${liveCount ? ' ok' : ' muted'}">${liveCount ? '在线' : '空闲'}</span>
          </div>
          <div class="ykt-qcell">
            <div class="ykt-qcell-txt"><small>自动签到</small><b>${pNow.autoCheckin ? '已开启' : '手动'}</b></div>
            <button class="ios-switch${pNow.autoCheckin ? ' on' : ''}" id="yktAutoSwitch" role="switch" aria-checked="${pNow.autoCheckin}" aria-label="自动签到"></button>
          </div>
        </div>
        <div class="section-title">正在上课</div>
        ${hubLoading && !hubLessons.length ? ctx.skeletonHtml(2) : hubLessons.length ? `
          <div class="group">${hubLessons.map((it, idx) => {
            const lid = String(it.lessonId || it.id || '');
            const checked = it.isCheckedIn || YKT.isLessonCheckedIn(it);
            const needQr = !checked && (it.requiresDynamicCode || YKT.dynamicQrLessons.has(lid));
            const badge = checked
              ? '<span class="ykt-pill ok">已签到</span>'
              : needQr
              ? '<span class="ykt-pill warn">需动态码</span>'
              : '<span class="ykt-pill">未签到</span>';
            return `
              <button class="ykt-lesson-card clickable" data-lidx="${idx}">
                <span class="ykt-lesson-ico">${I.slides}</span>
                <span class="ykt-lesson-info">
                  <div class="ykt-lesson-title">${esc(it.courseName || it.title || '进行中课堂')}</div>
                  <div class="ykt-lesson-sub">${esc([it.classroomName, it.teacherName].filter(Boolean).join(' · ') || '点击进入')}</div>
                </span>
                <span class="ykt-lesson-end">${badge}</span>
              </button>`;
          }).join('')}</div>` : `
          <div class="card empty-hint" style="padding:20px 16px">当前无进行中课堂</div>`}`;

      p.innerHTML = `
        ${sNow ? `<section class="profile-block">
          <button class="ykt-acc-btn" id="yktAccBtn">
            <span class="ykt-acc-avatar" aria-hidden="true"></span>
            <span class="ykt-acc-meta">
              <span class="ykt-acc-name">
                <b>${esc(sNow.name || sNow.school || '已登录')}</b>
                ${sNow.isExpired ? '<span class="ykt-pill danger">已过期</span>' : ''}
              </span>
              <div class="ykt-acc-sub">${esc(srvNow.name)}${sNow.school ? ' · ' + esc(sNow.school) : ''}</div>
            </span>
            <i class="chev"></i>
          </button>
        </section>` : ''}
        ${lessonHtml}
        <div class="section-title">课堂服务</div>
        <div class="group">
          <button class="group-row clickable menu-row" id="yktGoCheckin">
            <span class="menu-icon">${I.records}</span>
            <span class="row-main">签到记录</span>
            <span class="row-value"></span><span class="chev"></span>
          </button>
          <button class="group-row clickable menu-row" id="yktGoRefs">
            <span class="menu-icon">${I.book}</span>
            <span class="row-main">题库重温</span>
            <span class="row-value">${refCount ? refCount + ' 题' : ''}</span><span class="chev"></span>
          </button>
          <button class="group-row clickable menu-row" id="yktGoStatus">
            <span class="menu-icon">${I.wifi}</span>
            <span class="row-main">节点测速</span>
            <span class="row-value">${esc(srvNow.short)}</span><span class="chev"></span>
          </button>
          <button class="group-row clickable menu-row" id="yktGoSettings">
            <span class="menu-icon">${I.settings}</span>
            <span class="row-main">随堂设置</span>
            <span class="row-value">${pNow.allowOvertime ? '补交已开' : ''}</span><span class="chev"></span>
          </button>
        </div>`;

      const accBtn = p.querySelector('#yktAccBtn');
      if (accBtn) {
        loadAccountAvatar(accBtn.querySelector('.ykt-acc-avatar'), sNow);
        accBtn.onclick = () => openAuthSheet(ctx, () => renderHub(p, ctx, { refresh: true }));
      }
      const loginBtn = p.querySelector('#yktGoLogin');
      if (loginBtn) loginBtn.onclick = () => openAuthSheet(ctx, () => renderHub(p, ctx, { refresh: true }), { forceLogin: true });
      const savedBtn = p.querySelector('#yktPickSaved');
      if (savedBtn) savedBtn.onclick = () => openAuthSheet(ctx, () => renderHub(p, ctx, { refresh: true }));
      p.querySelectorAll('#yktHubNodes [data-srv]').forEach(b => b.onclick = () => {
        YKT.setActiveServer(b.dataset.srv);
        renderBody();
      });
      const autoSw = p.querySelector('#yktAutoSwitch');
      if (autoSw) autoSw.onclick = () => {
        const next = !YKT.getPrefs().autoCheckin;
        YKT.updatePrefs({ autoCheckin: next });
        renderBody();
        if (next && hubLessons.length) {
          YKT.autoCheckinAll(hubLessons).then(() => { if (p.isConnected) renderBody(); });
        }
      };
      p.querySelectorAll('[data-lidx]').forEach(el => el.onclick = async () => {
        const item = hubLessons[+el.dataset.lidx];
        if (!item) return;
        await enterLiveLesson(item, ctx);
      });
      p.querySelector('#yktGoCheckin').onclick = () => switchTab('yktcheckin');
      p.querySelector('#yktGoRefs').onclick = () => switchTab('yktrefs');
      p.querySelector('#yktGoStatus').onclick = () => switchTab('yktstatus');
      p.querySelector('#yktGoSettings').onclick = () => openSettingsSheet(ctx, () => { if (p.isConnected) renderBody(); });
    };

    renderBody();
    if (!sess || sess.isExpired || opts.offline) return;
    if (opts.refresh !== false) {
      hubLoading = true;
      renderBody();
      try {
        const list = await YKT.getOnLesson(sess.server);
        hubLessons = Array.isArray(list) ? list : [];
        if (YKT.getPrefs().autoCheckin && hubLessons.length) {
          await YKT.autoCheckinAll(hubLessons, sess.server);
        }
      } catch (e) {
        if (opts.loud) toast(e.message || '课堂刷新失败', false);
      } finally {
        hubLoading = false;
        if (p.isConnected) renderBody();
      }
    }
  }

  async function enterLiveLesson(item, ctx) {
    const { toast, switchTab } = ctx;
    const sess = YKT.getSession();
    if (!sess) return openAuthSheet(ctx, () => renderHub(document.getElementById('page-ykt'), ctx, { refresh: true }), { forceLogin: true });
    const lid = String(item.lessonId || item.id || '');
    const checked = item.isCheckedIn || YKT.isLessonCheckedIn(item);
    const needQr = !checked && (item.requiresDynamicCode || YKT.dynamicQrLessons.has(lid));
    if (needQr) {
      openQrCheckinSheet(ctx, info => openClassroom({
        mode: 'live',
        lessonId: info.lesson_id || lid,
        courseName: item.courseName || item.title || '课堂',
        classroomName: item.classroomName || '',
        teacherName: item.teacherName || '',
        server: info.server || sess.server,
        presId: info.active_presentation_id || '',
        presList: info.presentation_list || []
      }, ctx));
      return;
    }
    let tok = YKT.getLessonToken(lid);
    if (!tok) {
      toast('正在签到…');
      const res = await YKT.checkinLesson(lid, sess.server);
      if (res.code === 50070) {
        toast('需扫动态二维码', false);
        openQrCheckinSheet(ctx, info => openClassroom({
          mode: 'live',
          lessonId: info.lesson_id || lid,
          courseName: item.courseName || item.title || '课堂',
          classroomName: item.classroomName || '',
          teacherName: item.teacherName || '',
          server: info.server || sess.server,
          presId: info.active_presentation_id || '',
          presList: info.presentation_list || []
        }, ctx));
        return;
      }
      if (res.code !== 0) {
        toast(res.message || '进班失败', false);
        return;
      }
      tok = res.data;
      item.isCheckedIn = true;
    }
    openClassroom({
      mode: 'live',
      lessonId: lid,
      courseName: item.courseName || item.title || '课堂',
      classroomName: item.classroomName || '',
      teacherName: item.teacherName || '',
      server: tok.server || sess.server,
      lessonToken: tok.lesson_token || '',
      bearerToken: tok.bearer_token || '',
      presId: tok.active_presentation_id || '',
      presList: tok.presentation_list || []
    }, ctx);
    switchTab('yktclass');
  }

  /* =========================================================
   * 2. 账号管理 & 三方式登录弹层
   * ========================================================= */
  function openAuthSheet(ctx, onDone, opts = {}) {
    ctxRef = ctx;
    const { openSheet, closeSheet, setupSeg, toast, I } = ctx;
    const accounts = YKT.getAccounts();
    const curSess = YKT.getSession();
    let mode = (!opts.forceLogin && accounts.length) ? 'accounts' : 'login';
    let loginTab = 'qr';
    let selServer = opts.server || (curSess && curSess.server) || YKT.activeServer();
    let smsCooldown = 0;
    let smsTimer = null;

    const stopLoops = () => {
      if (qrAbort) { qrAbort.abort = true; qrAbort = null; }
      if (smsTimer) { clearInterval(smsTimer); smsTimer = null; }
    };

    const draw = () => {
      stopLoops();
      if (mode === 'accounts') {
        const list = YKT.getAccounts();
        const cur = YKT.getSession();
        const sheet = openSheet(`
          <div class="sheet-title">雨课堂账号</div>
          <div style="margin:8px 0 14px">${list.map(acc => {
            const uid = String(acc.user_id || '');
            const isCur = cur && String(cur.user_id) === uid;
            return `
              <div class="ykt-acc-row">
                <button class="ykt-acc-pick" data-sw="${esc(uid)}">
                  <span class="ykt-acc-mini" aria-hidden="true"></span>
                  <span class="row-main">
                    <div class="row-title">${esc(acc.name || acc.school || '雨课堂用户')}</div>
                    <div class="row-sub">${esc(YKT.serverOf(acc.server).short)}${acc.school ? ' · ' + esc(acc.school) : ''}</div>
                  </span>
                  ${acc.isExpired ? '<span class="ykt-pill danger">过期</span>' : isCur ? '<span class="ykt-pill ok">当前</span>' : ''}
                </button>
                <button class="ykt-icon-btn" data-rm="${esc(uid)}" aria-label="移除">${I.trash}</button>
              </div>`;
          }).join('')}</div>
          <button class="btn primary" id="yktAddAcc">${cur && cur.isExpired ? '重新登录' : '添加账号'}</button>
          ${cur ? '<button class="btn destructive" id="yktLogout" style="margin-top:10px">退出当前账号</button>' : ''}`);
        sheet.onDismiss = stopLoops;
        sheet.querySelectorAll('.ykt-acc-mini').forEach((box, index) => loadAccountAvatar(box, list[index]));
        sheet.querySelectorAll('[data-sw]').forEach(b => b.onclick = () => {
          const picked = YKT.switchAccount(b.dataset.sw);
          if (!picked || picked.isExpired) {
            const target = YKT.getAccounts().find(x => String(x.user_id) === b.dataset.sw);
            if (target) selServer = target.server;
            mode = 'login';
            draw();
            return;
          }
          closeSheet();
          toast('已切换账号');
          onDone && onDone();
        });
        sheet.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => {
          YKT.removeAccount(b.dataset.rm);
          if (!YKT.getAccounts().length) mode = 'login';
          draw();
          onDone && onDone();
        });
        sheet.querySelector('#yktAddAcc').onclick = () => { mode = 'login'; draw(); };
        const lo = sheet.querySelector('#yktLogout');
        if (lo) lo.onclick = () => {
          YKT.logoutCurrent();
          hubLessons = [];
          closeSheet();
          toast('已退出');
          onDone && onDone();
        };
        return;
      }

      const sheet = openSheet(`
        <div class="sheet-title">登录雨课堂</div>
        <div class="ykt-node-chips" id="yktAuthNodes">${YKT.SERVERS.map(n => `
          <button class="chip-btn small${n.id === selServer ? ' on' : ''}" data-srv="${n.id}">${esc(n.short)}</button>
        `).join('')}</div>
        <div class="seg" id="yktAuthSeg">
          <button class="seg-item${loginTab === 'qr' ? ' active' : ''}" data-value="qr">微信</button>
          <button class="seg-item${loginTab === 'sms' ? ' active' : ''}" data-value="sms">短信</button>
          <button class="seg-item${loginTab === 'pwd' ? ' active' : ''}" data-value="pwd">密码</button>
        </div>
        <div id="yktAuthBody"></div>`);
      sheet.onDismiss = stopLoops;

      const body = sheet.querySelector('#yktAuthBody');
      const renderTab = () => {
        stopLoops();
        if (loginTab === 'qr') {
          body.innerHTML = `
            <div class="ykt-qr-box">
              <div class="ykt-qr-frame" id="yktQrBox"><span class="ykt-pill muted">获取中…</span></div>
              <span class="ykt-pill muted" id="yktQrStatus">微信扫码登录</span>
              <button class="btn ghost" id="yktQrRefresh">刷新二维码</button>
            </div>`;
          const loadQr = async () => {
            stopLoops();
            const token = { abort: false };
            qrAbort = token;
            const box = body.querySelector('#yktQrBox');
            const st = body.querySelector('#yktQrStatus');
            if (!box) return;
            box.innerHTML = '<span class="ykt-pill muted">获取中…</span>';
            st.className = 'ykt-pill muted';
            st.textContent = '获取二维码…';
            try {
              const qr = await YKT.fetchQrLogin(selServer);
              if (token.abort || !box.isConnected) return;
              if (qr.qrImage) {
                box.innerHTML = `<img src="${esc(qr.qrImage)}" referrerpolicy="no-referrer" alt="微信登录二维码">`;
              } else if (qr.qrUrl && window.QRCode) {
                box.innerHTML = '';
                new QRCode(box, { width: 164, height: 164, text: String(qr.qrUrl), correctLevel: QRCode.CorrectLevel.M });
              }
              st.textContent = '等待扫码';
              for (let round = 0; round < 5 && !token.abort; round++) {
                const res = await YKT.pollQrLogin(qr.token || qr.sceneId, selServer);
                if (token.abort || !box.isConnected) return;
                if (res && (res.code === 0 || res.status === 'success')) {
                  toast('登录成功');
                  closeSheet();
                  onDone && onDone();
                  return;
                }
                if (res && (res.code === 50400 || res.status === 'expired')) {
                  st.className = 'ykt-pill warn';
                  st.textContent = '二维码已过期';
                  return;
                }
                if (res && res.status === 'scanned') {
                  st.className = 'ykt-pill ok';
                  st.textContent = '已扫码，请确认';
                }
              }
            } catch (e) {
              if (!token.abort && st && st.isConnected) {
                st.className = 'ykt-pill danger';
                st.textContent = e.message || '获取失败';
              }
            }
          };
          body.querySelector('#yktQrRefresh').onclick = loadQr;
          loadQr();
        } else if (loginTab === 'sms') {
          body.innerHTML = `
            <div class="ykt-form-stack">
              <input class="ios-input" id="yktPhone" type="tel" inputmode="numeric" maxlength="11" placeholder="手机号" aria-label="手机号">
              <div class="ykt-sms-row">
                <input class="ios-input" id="yktCode" type="text" inputmode="numeric" maxlength="6" placeholder="验证码" aria-label="验证码">
                <button class="btn ghost" id="yktSendSms">获取验证码</button>
              </div>
              <button class="btn primary" id="yktSmsSubmit">登录</button>
            </div>`;
          const sendBtn = body.querySelector('#yktSendSms');
          sendBtn.onclick = async () => {
            const phone = body.querySelector('#yktPhone').value.trim();
            if (!/^1\d{10}$/.test(phone)) return toast('请输入 11 位手机号', false);
            sendBtn.disabled = true;
            try {
              const cap = await YKT.runTencentCaptcha();
              await YKT.sendSmsCode(phone, selServer, cap.ticket, cap.randstr);
              toast('验证码已发送');
              smsCooldown = 60;
              sendBtn.textContent = smsCooldown + 's';
              smsTimer = setInterval(() => {
                smsCooldown--;
                if (!sendBtn.isConnected || smsCooldown <= 0) {
                  clearInterval(smsTimer); smsTimer = null;
                  if (sendBtn.isConnected) { sendBtn.disabled = false; sendBtn.textContent = '获取验证码'; }
                } else {
                  sendBtn.textContent = smsCooldown + 's';
                }
              }, 1000);
            } catch (e) {
              sendBtn.disabled = false;
              if (e.message !== '已取消安全验证') toast(e.message || '发送失败', false);
            }
          };
          body.querySelector('#yktSmsSubmit').onclick = async e => {
            const phone = body.querySelector('#yktPhone').value.trim();
            const code = body.querySelector('#yktCode').value.trim();
            if (!/^1\d{10}$/.test(phone) || !code) return toast('请填写手机号和验证码', false);
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              await YKT.loginBySms(phone, code, selServer);
              toast('登录成功');
              closeSheet();
              onDone && onDone();
            } catch (err) {
              btn.disabled = false;
              toast(err.message || '登录失败', false);
            }
          };
        } else {
          body.innerHTML = `
            <div class="ykt-form-stack">
              <input class="ios-input" id="yktUser" type="text" placeholder="手机号或邮箱" aria-label="手机号或邮箱">
              <input class="ios-input" id="yktPwd" type="password" placeholder="密码" aria-label="密码">
              <button class="btn primary" id="yktPwdSubmit">登录</button>
            </div>`;
          body.querySelector('#yktPwdSubmit').onclick = async e => {
            const u = body.querySelector('#yktUser').value.trim();
            const pw = body.querySelector('#yktPwd').value;
            if (!u || !pw) return toast('请填写账号和密码', false);
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              const cap = await YKT.runTencentCaptcha();
              await YKT.loginByPassword(u, pw, selServer, cap.ticket, cap.randstr);
              toast('登录成功');
              closeSheet();
              onDone && onDone();
            } catch (err) {
              btn.disabled = false;
              if (err.message !== '已取消安全验证') toast(err.message || '登录失败', false);
            }
          };
        }
      };

      sheet.querySelectorAll('#yktAuthNodes [data-srv]').forEach(b => b.onclick = () => {
        selServer = b.dataset.srv;
        YKT.setActiveServer(selServer);
        sheet.querySelectorAll('#yktAuthNodes [data-srv]').forEach(x => x.classList.toggle('on', x === b));
        if (loginTab === 'qr') renderTab();
      });
      setupSeg(sheet, val => { loginTab = val; renderTab(); });
      renderTab();
    };
    draw();
  }

  /* =========================================================
   * 3. 课堂动态二维码扫码签到弹层
   * ========================================================= */
  function openQrCheckinSheet(ctx, onSuccess) {
    ctxRef = ctx;
    stopYktScan();
    const { openSheet, closeSheet, toast, I, decodeQrImage } = ctx;
    const sheet = openSheet(`
      <div class="sheet-title">动态码签到</div>
      <div class="scan-view" id="yktScanView" style="display:none;margin-bottom:10px">
        <video id="yktScanVideo" playsinline muted></video>
        <div class="scan-frame"><i></i><i></i><i></i><i></i></div>
        <div class="scan-hint" id="yktScanHint">对准课堂二维码</div>
      </div>
      <div class="ykt-form-stack">
        <button class="btn primary" id="yktScanCam">${I.scan} 相机扫码</button>
        <button class="btn ghost" id="yktScanAlbum">从相册识别</button>
        <form class="srch-bar" id="yktScanPasteForm" style="margin:0">
          <input id="yktScanPaste" placeholder="粘贴二维码内容" aria-label="粘贴二维码内容" autocomplete="off">
          <button class="text-link" type="submit">签到</button>
        </form>
      </div>
      <input type="file" id="yktScanFile" accept="image/*" hidden>`);
    sheet.onDismiss = stopYktScan;

    const handleCode = async raw => {
      const txt = String(raw || '').trim();
      if (!txt) return toast('请提供二维码内容', false);
      stopYktScan();
      const parsed = YKT.parseDynamicQr(txt);
      if (!parsed) return toast('非雨课堂签到二维码', false);
      toast('正在签到…');
      try {
        const res = await YKT.checkinByDynamicQr(txt, parsed.server);
        if (res.code === 0) {
          toast('扫码签到成功');
          closeSheet();
          onSuccess && onSuccess(res.data);
        } else {
          toast(res.message || '扫码签到失败', false);
        }
      } catch (e) {
        toast(e.message || '签到失败', false);
      }
    };

    sheet.querySelector('#yktScanCam').onclick = async () => {
      stopYktScan();
      const view = sheet.querySelector('#yktScanView');
      const video = sheet.querySelector('#yktScanVideo');
      const hint = sheet.querySelector('#yktScanHint');
      view.style.display = '';
      try {
        if (window.HXNative && HXNative.ensureCamera) {
          const ok = await new Promise(res => {
            let done = false;
            window.__yktCamPerm = v => { if (!done) { done = true; res(v === true); } };
            HXNative.ensureCamera('window.__yktCamPerm');
            setTimeout(() => { if (!done) { done = true; res('timeout'); } }, 1500);
          });
          if (ok === false) { hint.textContent = '未获得相机权限'; return; }
          if (ok === 'timeout') { hint.textContent = '允许相机权限后再点一次'; return; }
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false
        });
        if (!sheet.isConnected || sheet.inert) { stream.getTracks().forEach(t => t.stop()); return; }
        yktScanSess = { stream, timer: null };
        video.srcObject = stream;
        await video.play();
        const cv = document.createElement('canvas');
        const cx = cv.getContext('2d', { willReadFrequently: true });
        yktScanSess.timer = setInterval(() => {
          if (!yktScanSess || video.readyState < 2 || !video.videoWidth) return;
          const sc = Math.min(1, 480 / video.videoWidth);
          cv.width = Math.round(video.videoWidth * sc);
          cv.height = Math.round(video.videoHeight * sc);
          cx.drawImage(video, 0, 0, cv.width, cv.height);
          const d = cx.getImageData(0, 0, cv.width, cv.height);
          try {
            const hit = window.jsQR && jsQR(d.data, d.width, d.height, { inversionAttempts: 'dontInvert' });
            if (hit && hit.data) handleCode(hit.data);
          } catch {}
        }, 150);
      } catch {
        hint.textContent = '相机不可用，请用相册或粘贴';
      }
    };
    sheet.querySelector('#yktScanAlbum').onclick = () => sheet.querySelector('#yktScanFile').click();
    sheet.querySelector('#yktScanFile').onchange = e => {
      const f = e.target.files && e.target.files[0];
      if (f && decodeQrImage) {
        decodeQrImage(f).then(t => t ? handleCode(t) : toast('未识别到二维码', false));
      }
      e.target.value = '';
    };
    sheet.querySelector('#yktScanPasteForm').onsubmit = e => {
      e.preventDefault();
      handleCode(sheet.querySelector('#yktScanPaste').value);
    };
  }

  /* =========================================================
   * 4. 随堂设置弹层
   * ========================================================= */
  function openSettingsSheet(ctx, onChanged) {
    ctxRef = ctx;
    const { openSheet, closeSheet, setupSeg, toast } = ctx;
    const prefs = YKT.getPrefs();
    const sheet = openSheet(`
      <div class="sheet-title">随堂设置</div>
      <div class="group" style="margin-top:8px">
        <div class="group-row">
          <div class="row-main"><div class="row-title">自动签到</div></div>
          <button class="ios-switch${prefs.autoCheckin ? ' on' : ''}" data-sw="autoCheckin" role="switch" aria-checked="${prefs.autoCheckin}"></button>
        </div>
        <div class="group-row">
          <div class="row-main"><div class="row-title">超时补交</div></div>
          <button class="ios-switch${prefs.allowOvertime ? ' on' : ''}" data-sw="allowOvertime" role="switch" aria-checked="${prefs.allowOvertime}"></button>
        </div>
        <div class="group-row">
          <div class="row-main"><div class="row-title">自动参考</div></div>
          <button class="ios-switch${prefs.autoRef ? ' on' : ''}" data-sw="autoRef" role="switch" aria-checked="${prefs.autoRef}"></button>
        </div>
        <div class="style-line">
          <span>参考</span>
          <div class="seg" id="yktRefModeSeg">
            <button class="seg-item${prefs.refMode !== 'deep' ? ' active' : ''}" data-value="fast">快速</button>
            <button class="seg-item${prefs.refMode === 'deep' ? ' active' : ''}" data-value="deep">深度</button>
          </div>
        </div>
      </div>
      <div class="section-title">AI 接口（OpenAI 兼容）</div>
      <div class="ykt-form-stack">
        <input class="ios-input" id="yktAiUrl" placeholder="Base URL（如 https://api.openai.com/v1）" value="${esc(prefs.aiBaseUrl || '')}" aria-label="AI Base URL">
        <input class="ios-input" id="yktAiKey" type="password" placeholder="API Key" value="${esc(prefs.aiApiKey || '')}" aria-label="API Key">
        <input class="ios-input" id="yktAiModel" placeholder="Model（如 gpt-4o-mini）" value="${esc(prefs.aiModel || '')}" aria-label="Model">
        <button class="btn primary" id="yktSaveSet">保存</button>
      </div>`);

    sheet.querySelectorAll('[data-sw]').forEach(sw => sw.onclick = () => {
      const k = sw.dataset.sw;
      const val = !YKT.getPrefs()[k];
      YKT.updatePrefs({ [k]: val });
      sw.classList.toggle('on', val);
      sw.setAttribute('aria-checked', String(val));
      onChanged && onChanged();
    });
    setupSeg(sheet, val => {
      YKT.updatePrefs({ refMode: val });
      onChanged && onChanged();
    });
    sheet.querySelector('#yktSaveSet').onclick = () => {
      YKT.updatePrefs({
        aiBaseUrl: sheet.querySelector('#yktAiUrl').value.trim(),
        aiApiKey: sheet.querySelector('#yktAiKey').value.trim(),
        aiModel: sheet.querySelector('#yktAiModel').value.trim()
      });
      toast('已保存');
      closeSheet();
      onChanged && onChanged();
    };
  }

  /* =========================================================
   * 5. 课堂页 (#yktclass)：实时 WebSocket + 历史回放
   * ========================================================= */
  function openClassroom(params, ctx) {
    cleanupClassroom();
    ctxRef = ctx;
    cls = {
      mode: params.mode || 'live',
      lessonId: String(params.lessonId || ''),
      courseName: params.courseName || '雨课堂',
      classroomName: params.classroomName || '',
      teacherName: params.teacherName || '',
      server: params.server || YKT.activeServer(),
      lessonToken: params.lessonToken || '',
      bearerToken: params.bearerToken || '',
      presId: String(params.presId || ''),
      presList: Array.isArray(params.presList) ? params.presList.slice() : [],
      presMap: {},
      slides: [],
      slideIdx: 0,
      teacherIdx: 0,
      followTeacher: true,
      tab: 'all',
      pptSub: 'stream',
      quizSub: 'all',
      timeline: [],
      problems: new Map(),
      ws: null,
      wsConnected: false,
      hbTimer: null,
      tickTimer: null,
      reconnectTimer: null,
      reconnectCount: 0,
      destroyed: false,
      liveBanner: null,
      unreadQuizzes: new Set(),
      activeQuizId: '',
      lastExtendKey: '',
      lastExtendAt: 0,
      pageEl: null,
      loading: true
    };
  }

  function cleanupClassroom() {
    closeLightbox();
    if (!cls) return;
    cls.destroyed = true;
    if (cls.hbTimer) clearInterval(cls.hbTimer);
    if (cls.tickTimer) clearInterval(cls.tickTimer);
    if (cls.reconnectTimer) clearTimeout(cls.reconnectTimer);
    if (cls.ws) {
      try {
        if (cls.wsConnected && cls.lessonId) cls.ws.send({ op: 'leavelesson', lessonid: cls.lessonId });
      } catch {}
      try { cls.ws.close(); } catch {}
      cls.ws = null;
    }
    cls.wsConnected = false;
  }

  function clsRecordPres(pid, title) {
    if (!cls || !pid) return;
    const id = String(pid);
    const ex = cls.presList.find(x => String(x.id || x.presentation_id || x) === id);
    if (!ex) cls.presList.push({ id, title: title || '课堂课件' });
    else if (title && !ex.title) ex.title = title;
  }

  function clsExtractProblemsFromSlides(slides, presId) {
    if (!cls || !Array.isArray(slides)) return;
    slides.forEach((sl, idx) => {
      if (!sl || !sl.problem) return;
      const pr = sl.problem;
      const pid = String(pr.problemId || pr.problemid || pr.prob || pr.id || '').replace(/^prob-/, '');
      if (!pid) return;
      const prev = cls.problems.get(pid) || {};
      const merged = {
        ...prev,
        ...pr,
        id: pid,
        presId: String(presId || prev.presId || ''),
        pageIndex: idx,
        page: idx + 1,
        cover_url: sl.cover_url || prev.cover_url || '',
        unlocked: prev.unlocked || Boolean(pr.unlocked || pr.dt || pr.limit != null),
        isSubmitted: prev.isSubmitted || Boolean(pr.isSubmitted || pr.result || pr.user_answer)
      };
      cls.problems.set(pid, merged);
    });
  }

  async function clsLoadPres(pid, targetIdx = null) {
    if (!cls || !pid) return;
    const id = String(pid);
    clsRecordPres(id);
    if (cls.presMap[id]) {
      cls.presId = id;
      cls.slides = cls.presMap[id].slides;
      if (targetIdx != null && cls.slides.length) {
        const clamped = Math.max(0, Math.min(targetIdx, cls.slides.length - 1));
        cls.teacherIdx = clamped;
        if (cls.followTeacher) cls.slideIdx = clamped;
      }
      drawClassroom();
      return;
    }
    try {
      const data = await YKT.fetchPresentation(id, cls.lessonId, cls.server);
      if (!cls || cls.destroyed) return;
      cls.presMap[id] = data;
      clsRecordPres(id, data.title);
      clsExtractProblemsFromSlides(data.slides, id);
      cls.presId = id;
      cls.slides = data.slides || [];
      if (targetIdx != null && cls.slides.length) {
        const clamped = Math.max(0, Math.min(targetIdx, cls.slides.length - 1));
        cls.teacherIdx = clamped;
        if (cls.followTeacher) cls.slideIdx = clamped;
      } else if (cls.slideIdx >= cls.slides.length) {
        cls.slideIdx = 0;
      }
      drawClassroom();
    } catch {}
  }

  function parseSlideIdx(e) {
    if (!e || typeof e !== 'object') return null;
    const raw = e.slideindex ?? e.slideIndex ?? e.si ?? e.page ?? (e.slide && e.slide.index);
    if (raw == null || raw === '') return null;
    const n = Number(raw);
    if (!Number.isFinite(n)) return null;
    return Math.max(0, n - 1);
  }

  function clsPushTimeline(item) {
    if (!cls || !item) return;
    if (item.id && cls.timeline.some(x => x.id === item.id)) return;
    cls.timeline.unshift({ ...item, timestamp: item.timestamp || Date.now() });
    if (cls.timeline.length > 200) cls.timeline.length = 200;
  }

  function clsParseWsTimeline(arr) {
    if (!cls || !Array.isArray(arr)) return;
    const closedSet = new Set();
    arr.forEach(s => {
      const op = String(s.type || s.op || '').toLowerCase();
      const pid = String(s.prob || s.problemid || s.problemId || '').replace(/^prob-/, '');
      if (['problemfinished', 'closeproblem', 'problemoff', 'finishproblem', 'stopproblem'].includes(op) && pid) {
        closedSet.add(pid);
      }
    });
    arr.forEach((s, i) => {
      const op = String(s.type || s.op || '').toLowerCase();
      const ts = s.dt ? (Number(s.dt) < 1e10 ? Number(s.dt) * 1000 : Number(s.dt)) : (Date.now() - (arr.length - i) * 1000);
      if (op === 'problem' || op === 'unlockproblem' || s.prob || s.problemid || s.problemId) {
        const pid = String(s.prob || s.problemid || s.problemId || '').replace(/^prob-/, '');
        if (!pid) return;
        const prev = cls.problems.get(pid) || {};
        const prob = {
          ...prev,
          id: pid,
          presId: String(s.pres || s.presentation || prev.presId || cls.presId || ''),
          page: s.si != null ? Number(s.si) : (prev.page || 0),
          limit: s.limit != null ? Number(s.limit) : prev.limit,
          dt: ts,
          unlocked: true,
          isClosed: closedSet.has(pid) || Boolean(prev.isClosed)
        };
        cls.problems.set(pid, prob);
        clsPushTimeline({ id: 'tl-prob-' + pid, type: 'problem', probId: pid, title: prob.body || prob.title || `第 ${prob.page || '?'} 页习题`, timestamp: ts });
      } else if (op === 'slide' || op === 'slidenav' || s.si != null) {
        const idx = parseSlideIdx(s);
        const pres = String(s.pres || s.presentation || cls.presId || '');
        if (idx != null) {
          clsPushTimeline({ id: `tl-slide-${pres}-${idx + 1}`, type: 'slide', presId: pres, pageIndex: idx, page: idx + 1, timestamp: ts });
        }
      } else if (op === 'callroll' || op === 'callpaused' || s.code === 'RANDOM_PICK') {
        const sess = YKT.getSession();
        const isSelf = YKT.isSelfRollcall(s, sess);
        const name = s.name || s.user_name || s.student_name || '同学';
        clsPushTimeline({ id: `tl-cr-${s.msgid || ts}`, type: 'callroll', name, isSelf, title: isSelf ? '老师点到了你' : `随机点名 · ${name}`, timestamp: ts });
      } else if (op === 'pres' || op === 'showpresentation') {
        const pres = String(s.pres || s.presentation || '');
        if (pres) clsRecordPres(pres, s.title);
      }
    });
  }

  function clsRequestProblemInfo(pid) {
    if (!cls || !cls.ws || !cls.wsConnected || !pid) return;
    cls.ws.send({ op: 'probleminfo', msgid: Date.now(), lessonid: cls.lessonId, problemid: String(pid).replace(/^prob-/, '') });
  }

  async function clsHandleWsMessage(raw) {
    if (!cls || cls.destroyed || !raw) return;
    let e = raw;
    if (typeof raw === 'string') {
      try { e = JSON.parse(raw); } catch { return; }
    }
    if (!e || typeof e !== 'object') return;
    const op = String(e.op || '').toLowerCase();
    const sess = YKT.getSession();

    if (op === 'hello') {
      if (e.message === 'authorize failed' || e.status === false || e.code === 401 || e.code === 50000) {
        cls.wsConnected = false;
        ctxRef.toast('登录凭证已失效', false);
        drawClassroom();
        return;
      }
      cls.wsConnected = true;
      cls.loading = false;
      cls.reconnectCount = 0;
      let pid = String(e.presentation || e.presentationid || '');
      let sIdx = parseSlideIdx(e);
      if (!pid && Array.isArray(e.timeline)) {
        for (let i = e.timeline.length - 1; i >= 0; i--) {
          const t = e.timeline[i];
          if (t && (t.pres || t.presentation)) {
            pid = String(t.pres || t.presentation);
            if (sIdx == null) sIdx = parseSlideIdx(t);
            break;
          }
        }
      }
      if (!pid) pid = cls.presId;
      if (pid) await clsLoadPres(pid, sIdx);
      if (Array.isArray(e.timeline) && e.timeline.length) clsParseWsTimeline(e.timeline);
      if (Array.isArray(e.unlockedproblem)) {
        e.unlockedproblem.forEach(pId => {
          const id = String(pId || '').replace(/^prob-/, '');
          if (!id) return;
          const prev = cls.problems.get(id) || { id };
          prev.unlocked = true;
          cls.problems.set(id, prev);
          clsRequestProblemInfo(id);
        });
      }
      drawClassroom();
      return;
    }

    if (op === 'showfinished' || op === 'presentationoff' || op === 'presentationstop') {
      cls.liveBanner = { type: 'finish', text: '课件放映已结束' };
      clsPushTimeline({ id: 'fin-' + Date.now(), type: 'event', title: '结束放映' });
      drawClassroom();
      return;
    }

    if (op === 'presentationcreated') {
      clsRecordPres(e.presentation || e.presentationid, e.title);
      drawClassroom();
      return;
    }

    if (op === 'showpresentation' || op === 'presentationstart') {
      const pid = String(e.presentation || e.presentationid || '');
      const sIdx = parseSlideIdx(e);
      cls.liveBanner = { type: 'slide', text: '切换课件' };
      if (pid) await clsLoadPres(pid, sIdx);
      clsPushTimeline({ id: `pres-${pid}-${Date.now()}`, type: 'event', title: e.title || '放映新课件' });
      drawClassroom();
      return;
    }

    if (['slidenav', 'slide', 'presentationupdated', 'slideupdated', 'presentationon', 'slideshow'].includes(op)) {
      const pid = String(e.presentation || e.presentationid || '');
      const sIdx = parseSlideIdx(e);
      if (pid && pid !== cls.presId) {
        await clsLoadPres(pid, sIdx);
      } else if (sIdx != null && cls.slides.length) {
        const clamped = Math.max(0, Math.min(sIdx, cls.slides.length - 1));
        cls.teacherIdx = clamped;
        if (cls.followTeacher) cls.slideIdx = clamped;
      }
      const pIdx = cls.teacherIdx;
      cls.liveBanner = { type: 'slide', text: `第 ${pIdx + 1} 页`, pageIndex: pIdx };
      clsPushTimeline({ id: `sl-${cls.presId}-${pIdx + 1}-${Date.now()}`, type: 'slide', presId: cls.presId, pageIndex: pIdx, page: pIdx + 1 });
      drawClassroom();
      return;
    }

    if (op === 'unlockproblem' || op === 'problemon') {
      const pr = (e.problem && typeof e.problem === 'object') ? e.problem : {};
      const pid = String(e.problemid || e.prob || pr.id || pr.prob || '').replace(/^prob-/, '');
      if (!pid) return;
      const prev = cls.problems.get(pid) || {};
      const now = Date.now();
      const dtRaw = e.dt ?? pr.dt ?? now;
      const snRaw = e.now ?? e.serverNow ?? pr.now ?? now;
      const merged = {
        ...prev,
        ...pr,
        id: pid,
        unlocked: true,
        isClosed: false,
        limit: Number(e.limit ?? pr.limit ?? e.timelimit ?? pr.timelimit ?? prev.limit ?? 0),
        dt: Number(dtRaw) < 1e10 ? Number(dtRaw) * 1000 : Number(dtRaw),
        serverNow: Number(snRaw) < 1e10 ? Number(snRaw) * 1000 : Number(snRaw),
        _receivedLocalTime: now
      };
      cls.problems.set(pid, merged);
      cls.unreadQuizzes.add(pid);
      cls.liveBanner = { type: 'problem', text: '新习题 · 点击作答', probId: pid };
      clsPushTimeline({ id: 'tl-prob-' + pid, type: 'problem', probId: pid, title: YKT.cleanText(merged.body || merged.title) || YKT.problemTypeLabel(merged), timestamp: now });
      if (navigator.vibrate) navigator.vibrate(40);
      clsRequestProblemInfo(pid);
      drawClassroom();
      return;
    }

    if (op === 'probleminfo') {
      const pr = (e.problem && typeof e.problem === 'object') ? e.problem : {};
      const pid = String(e.problemid || e.prob || e.id || pr.problemid || pr.prob || pr.id || '').replace(/^prob-/, '');
      if (!pid) return;
      const prev = cls.problems.get(pid) || { id: pid };
      const now = Date.now();
      const lim = e.limit ?? pr.limit ?? e.timelimit ?? pr.timelimit;
      const lt = e.leaveTime ?? e.leavetime ?? pr.leaveTime ?? pr.leavetime;
      const dt = e.dt ?? pr.dt;
      const sn = e.now ?? pr.now;
      if (lim != null && lim !== '') prev.limit = Number(lim);
      if (lt != null && lt !== '' && !isNaN(Number(lt))) {
        prev.leaveTime = Number(lt);
        if (prev.leaveTime === -1) prev.limit = -1;
        prev._receivedLocalTime = now;
      }
      if (dt != null) prev.dt = Number(dt) < 1e10 ? Number(dt) * 1000 : Number(dt);
      if (sn != null) { prev.serverNow = Number(sn) < 1e10 ? Number(sn) * 1000 : Number(sn); prev._receivedLocalTime = now; }
      const closed = e.is_closed ?? e.isClosed ?? e.closed ?? (e.status === 'closed' || e.status === 'finished' ? true : undefined);
      if (closed !== undefined) prev.isClosed = Boolean(closed);
      else if (prev.leaveTime != null) prev.isClosed = prev.leaveTime !== -1 && prev.leaveTime <= 0;
      const resVal = e.result ?? e.user_answer ?? e.my_answer;
      if (e.answered || e.is_answered || e.has_answered || YKT.hasAnswerValue(resVal)) {
        prev.isSubmitted = true;
        if (YKT.hasAnswerValue(resVal)) prev.result = resVal;
      }
      prev.unlocked = true;
      cls.problems.set(pid, prev);
      drawClassroom();
      return;
    }

    if (op === 'extendtime') {
      const t = e.problem || e;
      const pid = String(t.prob || t.problemid || t.id || '').replace(/^prob-/, '');
      const now = Date.now();
      if (now - cls.lastExtendAt < 2000 && cls.lastExtendKey === pid) return;
      cls.lastExtendAt = now;
      cls.lastExtendKey = pid;
      const ext = t.extend ?? e.extend;
      const lim = t.limit ?? e.limit;
      const unlimited = Number(ext) === -1 || Number(lim) === -1;
      const apply = pr => {
        if (!pr) return;
        pr.isClosed = false;
        delete pr.leaveTime;
        pr.limit = unlimited ? -1 : (Number(lim) > 0 ? Number(lim) : (pr.limit === -1 ? -1 : (Number(pr.limit) || 0) + (Number(ext) || 0)));
        if (t.dt || e.dt) { const v = Number(t.dt || e.dt); pr.dt = v < 1e10 ? v * 1000 : v; }
        if (t.now || e.now) { const v = Number(t.now || e.now); pr.serverNow = v < 1e10 ? v * 1000 : v; pr._receivedLocalTime = now; }
      };
      if (pid) apply(cls.problems.get(pid));
      else cls.problems.forEach(apply);
      ctxRef.toast(unlimited ? '已设为不限时' : (Number(ext) > 0 ? `延时 +${ext}秒` : '作答时间已更新'));
      drawClassroom();
      return;
    }

    if (op === 'problemfinished' || op === 'closeproblem' || op === 'problemoff') {
      const pid = String(e.prob || e.problemid || e.id || (e.problem && (e.problem.id || e.problem.prob)) || '').replace(/^prob-/, '');
      if (pid && cls.problems.has(pid)) cls.problems.get(pid).isClosed = true;
      else if (!pid) cls.problems.forEach(p => { p.isClosed = true; });
      cls.liveBanner = { type: 'finish', text: YKT.getPrefs().allowOvertime ? '已收题 · 可补交' : '已收题' };
      drawClassroom();
      return;
    }

    if (['callpaused', 'callroll', 'callrollstop', 'callrollpause', 'randompick'].includes(op)) {
      const name = e.name || e.user_name || e.username || e.student_name || '同学';
      const isSelf = YKT.isSelfRollcall(e, sess);
      clsPushTimeline({ id: 'cr-' + (e.msgid || Date.now()), type: 'callroll', name, isSelf, title: isSelf ? '老师点到了你' : `随机点名 · ${name}` });
      cls.liveBanner = { type: isSelf ? 'callroll_self' : 'callroll', text: isSelf ? '老师点到了你！' : `随机点名 · ${name}` };
      if (isSelf) {
        if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
        ctxRef.toast('老师点到了你！', false);
      } else {
        ctxRef.toast(`随机点名：${name}`);
      }
      drawClassroom();
      return;
    }

    if (op === 'notification' && !e.isReply && Array.isArray(e.notifications)) {
      e.notifications.forEach(n => {
        const txt = n.text || n.title || n.msg || n.content || '';
        if (txt) clsPushTimeline({ id: 'nt-' + Date.now() + Math.random(), type: 'event', title: txt });
      });
      drawClassroom();
    } else if (op === 'redpack' || op === 'bonus') {
      clsPushTimeline({ id: 'rp-' + Date.now(), type: 'event', title: '课堂红包' });
      drawClassroom();
    } else if (op === 'rush' || op === 'quickanswer') {
      clsPushTimeline({ id: 'rs-' + Date.now(), type: 'event', title: '随堂抢答' });
      drawClassroom();
    } else if (op === 'danmu' && (e.text || e.content)) {
      ctxRef.toast(String(e.text || e.content).slice(0, 32));
    }
  }

  async function clsConnectWs() {
    if (!cls || cls.destroyed || cls.mode !== 'live') return;
    const sess = YKT.getSession();
    const tok = YKT.getLessonToken(cls.lessonId);
    const lToken = cls.lessonToken || (tok && tok.lesson_token) || '';
    if (!sess || !lToken) {
      cls.loading = false;
      drawClassroom();
      return;
    }
    const curCls = cls;
    const ws = await YKT.openLessonSocket({
      lessonId: curCls.lessonId,
      userId: sess.user_id,
      lessonToken: lToken,
      server: curCls.server,
      onOpen() {
        if (!cls || cls !== curCls || cls.destroyed) return;
        ws.send({
          op: 'hello',
          userid: String(sess.user_id),
          avatar: sess.avatar || '',
          role: 'student',
          auth: lToken,
          lessonid: curCls.lessonId,
          ver: 1
        });
        if (cls.hbTimer) clearInterval(cls.hbTimer);
        cls.hbTimer = setInterval(() => {
          if (cls && cls === curCls && !cls.destroyed && cls.wsConnected) {
            ws.send({ op: 'heartbeat', lessonid: curCls.lessonId });
          }
        }, 20000);
      },
      onMessage: clsHandleWsMessage,
      onClose() {
        if (!cls || cls !== curCls || cls.destroyed) return;
        cls.wsConnected = false;
        if (cls.hbTimer) { clearInterval(cls.hbTimer); cls.hbTimer = null; }
        drawClassroom();
        if (cls.reconnectCount < 5) {
          cls.reconnectCount++;
          cls.reconnectTimer = setTimeout(clsConnectWs, Math.min(8000, cls.reconnectCount * 1500));
        }
      }
    });
    if (!cls || cls !== curCls || cls.destroyed) { try { ws.close(); } catch {} return; }
    cls.ws = ws;
  }

  async function clsInitHistory() {
    if (!cls || cls.destroyed) return;
    try {
      const res = await YKT.fetchLessonDetail(cls.lessonId, { server: cls.server });
      const detail = (res && res.data) || res || {};
      if (!cls || cls.destroyed) return;
      if ((detail.title || detail.courseName) && (!cls.courseName || cls.courseName === '雨课堂')) {
        cls.courseName = detail.title || detail.courseName;
      }
      const list = detail.presentations || [];
      list.forEach(pr => clsRecordPres(pr.id || pr.presentation_id, pr.title));
      const pid = cls.presId || (list[0] && String(list[0].id || list[0].presentation_id || ''));
      if (pid) {
        const ppt = await YKT.fetchHistoryPpt(cls.lessonId, pid, cls.server);
        if (!cls || cls.destroyed || !ppt) return;
        cls.presId = pid;
        cls.presMap[pid] = ppt;
        cls.slides = ppt.slides || [];
        clsExtractProblemsFromSlides(cls.slides, pid);
        cls.problems.forEach(pr => { pr.unlocked = true; pr.isClosed = true; });
      }
    } catch (e) {
      ctxRef.toast(e.message || '回放加载失败', false);
    } finally {
      if (cls && !cls.destroyed) { cls.loading = false; drawClassroom(); }
    }
  }

  function renderClassroom(p, ctx) {
    ctxRef = ctx;
    const { I, switchTab } = ctx;
    if (!cls || !cls.lessonId) {
      p.innerHTML = `
        <div class="card bind-prompt">
          <div class="ykt-acc-avatar" style="margin:auto">${I.slides}</div>
          <h2>未进入课堂</h2>
          <button class="btn primary" id="yktBackHub">返回雨课堂</button>
        </div>`;
      p.querySelector('#yktBackHub').onclick = () => switchTab('ykt');
      return;
    }
    cls.pageEl = p;
    cls.destroyed = false;
    drawClassroom();
    if (cls.mode === 'live') {
      if (cls.presId) clsLoadPres(cls.presId);
      clsConnectWs();
    } else {
      clsInitHistory();
    }
    if (cls.tickTimer) clearInterval(cls.tickTimer);
    cls.tickTimer = setInterval(() => {
      if (!cls || cls.destroyed || !cls.pageEl || !cls.pageEl.isConnected) return;
      updateCountdownDom();
    }, 1000);
  }

  function phasePillClass(phase) {
    if (phase === 'completed') return 'ok';
    if (phase === 'countdown' || phase === 'active' || phase === 'unlimited') return 'warn';
    if (phase === 'overtime') return '';
    return 'muted';
  }

  function updateCountdownDom() {
    if (!cls || !cls.pageEl) return;
    cls.pageEl.querySelectorAll('[data-cd-pid]').forEach(el => {
      const pr = cls.problems.get(el.dataset.cdPid);
      if (!pr) return;
      const ph = YKT.problemPhase(pr, { isPublished: Boolean(pr.unlocked) });
      el.textContent = ph.label;
      el.className = 'ykt-pill ' + phasePillClass(ph.phase);
    });
    const sheetCd = document.getElementById('yktQzPhase');
    if (sheetCd && cls.activeQuizId) {
      const pr = cls.problems.get(cls.activeQuizId);
      if (pr) {
        const ph = YKT.problemPhase(pr, { isPublished: Boolean(pr.unlocked) });
        sheetCd.textContent = ph.label;
        sheetCd.className = 'ykt-pill ' + phasePillClass(ph.phase);
      }
    }
  }

  function drawClassroom() {
    if (!cls || !cls.pageEl || !cls.pageEl.isConnected) return;
    const p = cls.pageEl;
    const { I, setupSeg } = ctxRef;
    const slides = cls.slides || [];
    const curSlide = slides[cls.slideIdx] || null;
    const marks = YKT.getSlideMarks(cls.lessonId);
    const curKey = curSlide ? `${cls.presId}:${curSlide.id || cls.slideIdx}` : '';
    const curMark = (curKey && marks[curKey]) || {};
    const hasRollcall = cls.timeline.some(x => x.type === 'callroll');
    const allProbs = Array.from(cls.problems.values());
    const quizUnread = cls.unreadQuizzes.size;

    const statusPill = cls.mode === 'history'
      ? '<span class="ykt-pill muted">回放</span>'
      : cls.wsConnected
      ? '<span class="ykt-pill ok"><i class="ykt-dot pulse"></i>在线</span>'
      : '<span class="ykt-pill warn">连接中</span>';

    const liveBannerHtml = cls.liveBanner ? `
      <button class="ykt-live-bar${cls.liveBanner.type === 'callroll_self' ? ' alert' : ''}" id="yktLiveBar">
        <span class="ykt-dot${cls.liveBanner.type === 'problem' || cls.liveBanner.type === 'callroll_self' ? ' pulse' : ''}" style="color:${cls.liveBanner.type === 'callroll_self' ? 'var(--danger)' : 'var(--ios-blue)'}"></span>
        <span class="ykt-live-bar-txt">${esc(cls.liveBanner.text)}</span>
        <i class="chev"></i>
      </button>` : '';

    const stageHtml = `
      <div class="card ykt-stage-card">
        <div class="ykt-stage-head">
          <span class="ykt-stage-title">${esc(cls.courseName)}</span>
          <span class="ykt-stage-tools">
            ${statusPill}
            ${cls.mode === 'live' && slides.length ? `<button class="chip-btn small${cls.followTeacher ? ' on' : ''}" id="yktFollowBtn">${cls.followTeacher ? '跟随中' : '回同步'}</button>` : ''}
          </span>
        </div>
        <div class="ykt-stage-box" id="yktStageBox">
          ${curSlide && curSlide.cover_url
            ? `<img id="yktStageImg" src="${esc(curSlide.cover_url)}" referrerpolicy="no-referrer" alt="第 ${cls.slideIdx + 1} 页">`
            : `<div class="ykt-stage-empty">${cls.loading ? '加载课件中…' : '等待放映课件'}</div>`}
          ${slides.length > 1 ? `
            <button class="ykt-stage-nav prev" id="yktPrevSlide" aria-label="上一页" ${cls.slideIdx <= 0 ? 'disabled' : ''}>${CHEV_L}</button>
            <button class="ykt-stage-nav next" id="yktNextSlide" aria-label="下一页" ${cls.slideIdx >= slides.length - 1 ? 'disabled' : ''}>${CHEV_R}</button>` : ''}
        </div>
        <div class="ykt-stage-foot">
          <span class="ykt-page-num">${slides.length ? `${cls.slideIdx + 1} / ${slides.length}` : '0 / 0'}</span>
          <div class="ykt-mark-row">
            ${curSlide ? `
              <button class="ykt-mark-btn${curMark.confused ? ' on-warn' : ''}" id="yktMarkConfused">${I.help} 不懂</button>
              <button class="ykt-mark-btn${curMark.fav ? ' on' : ''}" id="yktMarkFav">${I.star} 收藏</button>
              <button class="ykt-mark-btn" id="yktZoomSlide" aria-label="全屏">${I.expand}</button>` : ''}
          </div>
        </div>
        ${slides.length > 1 ? `
          <div class="ykt-thumbs" id="yktThumbs">${slides.map((sl, i) => `
            <button class="ykt-thumb${i === cls.slideIdx ? ' active' : ''}" data-sidx="${i}" aria-label="第 ${i + 1} 页">
              ${sl.cover_url ? `<img src="${esc(sl.cover_url)}" loading="lazy" referrerpolicy="no-referrer" alt="">` : ''}
              <span>${i + 1}</span>
            </button>`).join('')}</div>` : ''}
      </div>`;

    let rightBody = '';
    if (cls.tab === 'all') {
      const items = cls.timeline;
      rightBody = items.length ? items.map(it => renderTimelineCard(it)).join('') :
        (allProbs.length ? allProbs.map(pr => renderProblemCard(pr)).join('') : '<div class="empty-hint" style="padding:20px 0">暂无课堂动态</div>');
    } else if (cls.tab === 'ppt') {
      const presSelector = cls.presList.length > 1 ? `
        <div class="ykt-sub-chips" style="margin-bottom:10px">${cls.presList.map((pr, idx) => {
          const id = String(pr.id || pr.presentation_id || pr);
          return `<button class="chip-btn small${id === cls.presId ? ' on' : ''}" data-pres="${esc(id)}">${esc(pr.title || `课件 ${idx + 1}`)}</button>`;
        }).join('')}</div>` : '';
      const streamItems = cls.timeline.filter(x => x.type === 'slide');
      rightBody = `
        <div class="ykt-sub-row">
          <div class="ykt-sub-chips">
            <button class="chip-btn small${cls.pptSub === 'stream' ? ' on' : ''}" data-psub="stream">放映</button>
            <button class="chip-btn small${cls.pptSub === 'files' ? ' on' : ''}" data-psub="files">全部课件</button>
          </div>
          ${slides.length ? `<button class="chip-btn small on" id="yktExportPdf">${I.export} 导出 PDF</button>` : ''}
        </div>
        ${presSelector}
        ${cls.pptSub === 'stream'
          ? (streamItems.length ? streamItems.map(it => renderTimelineCard(it)).join('') : '<div class="empty-hint" style="padding:18px 0">暂无放映记录</div>')
          : (slides.length ? `<div class="ykt-slides-grid">${slides.map((sl, i) => `
              <button class="ykt-slide-tile" data-grid-idx="${i}">
                <div class="ykt-slide-tile-img">${sl.cover_url ? `<img src="${esc(sl.cover_url)}" loading="lazy" referrerpolicy="no-referrer" alt="">` : ''}</div>
                <div class="ykt-slide-tile-meta"><span>第 ${i + 1} 页</span>${sl.problem ? '<span class="ykt-pill">习题</span>' : ''}</div>
              </button>`).join('')}</div>` : '<div class="empty-hint" style="padding:18px 0">暂无课件页</div>')}`;
    } else if (cls.tab === 'quiz') {
      const list = allProbs.filter(pr => cls.quizSub === 'all' ? true : cls.quizSub === 'unlocked' ? pr.unlocked : !pr.unlocked);
      rightBody = `
        <div class="ykt-sub-row">
          <div class="ykt-sub-chips">
            <button class="chip-btn small${cls.quizSub === 'all' ? ' on' : ''}" data-qsub="all">全部 ${allProbs.length}</button>
            <button class="chip-btn small${cls.quizSub === 'unlocked' ? ' on' : ''}" data-qsub="unlocked">已发布</button>
            <button class="chip-btn small${cls.quizSub === 'preview' ? ' on' : ''}" data-qsub="preview">未发布</button>
          </div>
        </div>
        ${list.length ? list.map(pr => renderProblemCard(pr)).join('') : '<div class="empty-hint" style="padding:18px 0">暂无随堂习题</div>'}`;
    } else if (cls.tab === 'callroll') {
      const crs = cls.timeline.filter(x => x.type === 'callroll');
      rightBody = crs.length ? crs.map(it => renderTimelineCard(it)).join('') : '<div class="empty-hint" style="padding:18px 0">暂无点名记录</div>';
    }

    p.innerHTML = `
      <div class="ykt-cls-grid">
        <div class="ykt-cls-left">
          ${liveBannerHtml}
          ${stageHtml}
        </div>
        <div class="ykt-cls-right">
          <div class="seg" id="yktClsSeg">
            <button class="seg-item${cls.tab === 'all' ? ' active' : ''}" data-value="all">全部</button>
            <button class="seg-item${cls.tab === 'ppt' ? ' active' : ''}" data-value="ppt">课件</button>
            <button class="seg-item${cls.tab === 'quiz' ? ' active' : ''}" data-value="quiz">习题${quizUnread ? `·${quizUnread}` : ''}</button>
            ${hasRollcall ? `<button class="seg-item${cls.tab === 'callroll' ? ' active' : ''}" data-value="callroll">点名</button>` : ''}
          </div>
          <div id="yktClsList">${rightBody}</div>
        </div>
      </div>`;

    /* 交互绑定 */
    const lb = p.querySelector('#yktLiveBar');
    if (lb) lb.onclick = () => {
      const b = cls.liveBanner;
      if (b.type === 'problem' && b.probId) openQuizSheet(cls.problems.get(b.probId));
      else if (b.type === 'callroll' || b.type === 'callroll_self') { cls.tab = 'callroll'; drawClassroom(); }
      else if (b.pageIndex != null) { cls.followTeacher = true; cls.slideIdx = b.pageIndex; drawClassroom(); }
    };
    const fol = p.querySelector('#yktFollowBtn');
    if (fol) fol.onclick = () => {
      cls.followTeacher = true;
      cls.slideIdx = cls.teacherIdx;
      drawClassroom();
    };
    const goSlide = idx => {
      if (idx < 0 || idx >= slides.length) return;
      cls.slideIdx = idx;
      if (cls.mode === 'live' && idx !== cls.teacherIdx) cls.followTeacher = false;
      drawClassroom();
    };
    const prevBtn = p.querySelector('#yktPrevSlide');
    const nextBtn = p.querySelector('#yktNextSlide');
    if (prevBtn) prevBtn.onclick = () => goSlide(cls.slideIdx - 1);
    if (nextBtn) nextBtn.onclick = () => goSlide(cls.slideIdx + 1);
    const stageImg = p.querySelector('#yktStageImg');
    if (stageImg) stageImg.onclick = () => openLightbox(slides, cls.slideIdx);
    const zoomBtn = p.querySelector('#yktZoomSlide');
    if (zoomBtn) zoomBtn.onclick = () => openLightbox(slides, cls.slideIdx);
    const mc = p.querySelector('#yktMarkConfused');
    if (mc) mc.onclick = () => { YKT.toggleSlideMark(cls.lessonId, curKey, 'confused'); drawClassroom(); };
    const mf = p.querySelector('#yktMarkFav');
    if (mf) mf.onclick = () => { YKT.toggleSlideMark(cls.lessonId, curKey, 'fav'); drawClassroom(); };

    /* 触控左右滑切页 */
    const sBox = p.querySelector('#yktStageBox');
    if (sBox && slides.length > 1) {
      let sx = 0;
      sBox.onpointerdown = e => { sx = e.clientX; };
      sBox.onpointerup = e => {
        const dx = e.clientX - sx;
        if (Math.abs(dx) > 42) goSlide(cls.slideIdx + (dx < 0 ? 1 : -1));
      };
    }

    p.querySelectorAll('#yktThumbs [data-sidx]').forEach(b => b.onclick = () => goSlide(+b.dataset.sidx));
    const thumbsEl = p.querySelector('#yktThumbs');
    const activeThumb = thumbsEl && thumbsEl.querySelector('.ykt-thumb.active');
    if (thumbsEl && activeThumb) {
      thumbsEl.scrollLeft = Math.max(0, activeThumb.offsetLeft - (thumbsEl.clientWidth - activeThumb.offsetWidth) / 2);
    }
    setupSeg(p, val => { cls.tab = val; drawClassroom(); });
    p.querySelectorAll('[data-psub]').forEach(b => b.onclick = () => { cls.pptSub = b.dataset.psub; drawClassroom(); });
    p.querySelectorAll('[data-qsub]').forEach(b => b.onclick = () => { cls.quizSub = b.dataset.qsub; drawClassroom(); });
    p.querySelectorAll('[data-pres]').forEach(b => b.onclick = () => {
      cls.followTeacher = false;
      if (cls.mode === 'history') {
        YKT.fetchHistoryPpt(cls.lessonId, b.dataset.pres, cls.server).then(ppt => {
          if (!cls || cls.destroyed || !ppt) return;
          cls.presId = b.dataset.pres;
          cls.presMap[cls.presId] = ppt;
          cls.slides = ppt.slides || [];
          cls.slideIdx = 0;
          clsExtractProblemsFromSlides(cls.slides, cls.presId);
          drawClassroom();
        });
      } else {
        clsLoadPres(b.dataset.pres, 0);
      }
    });
    p.querySelectorAll('[data-grid-idx]').forEach(b => b.onclick = () => goSlide(+b.dataset.gridIdx));
    p.querySelectorAll('[data-open-pid]').forEach(b => b.onclick = () => {
      const pr = cls.problems.get(b.dataset.openPid);
      if (pr) openQuizSheet(pr);
    });
    p.querySelectorAll('[data-tl-slide]').forEach(b => b.onclick = () => goSlide(+b.dataset.tlSlide));
    const expBtn = p.querySelector('#yktExportPdf');
    if (expBtn) expBtn.onclick = () => startPdfExport();
  }

  function renderProblemCard(pr) {
    const ph = YKT.problemPhase(pr, { isPublished: Boolean(pr.unlocked) });
    const pillCls = phasePillClass(ph.phase);
    const title = YKT.cleanText(pr.body || pr.title) || `${YKT.problemTypeLabel(pr)}${pr.page ? ` · 第 ${pr.page} 页` : ''}`;
    const unread = cls && cls.unreadQuizzes.has(pr.id);
    return `
      <button class="ykt-tl-card clickable" data-open-pid="${esc(pr.id)}">
        <div class="ykt-tl-top">
          <span style="display:flex;align-items:center;gap:6px;min-width:0">
            ${unread ? '<i class="ykt-dot" style="color:var(--danger)"></i>' : ''}
            <span class="ykt-pill">${esc(YKT.problemTypeLabel(pr))}</span>
          </span>
          <span class="ykt-pill ${pillCls}" data-cd-pid="${esc(pr.id)}">${esc(ph.label)}</span>
        </div>
        <div class="ykt-tl-title">${esc(title.slice(0, 80))}</div>
      </button>`;
  }

  function renderTimelineCard(it) {
    if (it.type === 'problem') {
      const pr = cls.problems.get(it.probId);
      if (pr) return renderProblemCard(pr);
    }
    if (it.type === 'slide') {
      const sl = (cls.slides || [])[it.pageIndex];
      const cov = (sl && sl.cover_url) || it.cover || '';
      return `
        <button class="ykt-tl-card clickable" data-tl-slide="${it.pageIndex || 0}">
          <div class="ykt-tl-slide-row">
            ${cov ? `<div class="ykt-tl-thumb"><img src="${esc(cov)}" loading="lazy" referrerpolicy="no-referrer" alt=""></div>` : ''}
            <div class="row-main">
              <div class="ykt-tl-title">第 ${it.page || (it.pageIndex + 1)} 页</div>
              <div class="ykt-tl-desc">${esc(YKT.fmtTime(it.timestamp).slice(11))}</div>
            </div>
            <i class="chev"></i>
          </div>
        </button>`;
    }
    if (it.type === 'callroll') {
      return `
        <div class="ykt-tl-card${it.isSelf ? ' highlight' : ''}">
          <div class="ykt-tl-top">
            <span class="ykt-pill ${it.isSelf ? 'danger' : 'warn'}">${it.isSelf ? '点到你了' : '随机点名'}</span>
            <span class="ykt-tl-time">${esc(YKT.fmtTime(it.timestamp).slice(11))}</span>
          </div>
          <div class="ykt-tl-title">${esc(it.title || it.name)}</div>
        </div>`;
    }
    return `
      <div class="ykt-tl-card">
        <div class="ykt-tl-top">
          <span class="ykt-pill muted">动态</span>
          <span class="ykt-tl-time">${esc(YKT.fmtTime(it.timestamp).slice(11))}</span>
        </div>
        <div class="ykt-tl-title">${esc(it.title || '')}</div>
      </div>`;
  }

  async function startPdfExport() {
    if (!cls || !cls.slides.length) return;
    const { openSheet, closeSheet, toast } = ctxRef;
    const ctrl = { cancelled: false };
    const sheet = openSheet(`
      <div class="sheet-title">导出课件 PDF</div>
      <div class="sheet-sub" id="yktPdfMsg">准备中…</div>
      <div class="ykt-prog-track"><i id="yktPdfBar" style="width:4%"></i></div>
      <button class="btn ghost" id="yktPdfCancel">取消</button>`);
    sheet.onDismiss = () => { ctrl.cancelled = true; };
    sheet.querySelector('#yktPdfCancel').onclick = () => { ctrl.cancelled = true; closeSheet(); };
    try {
      const res = await YKT.exportSlidesPdf({
        slides: cls.slides,
        title: cls.courseName || '雨课堂课件',
        cancelToken: ctrl,
        onProgress(info) {
          const m = sheet.querySelector('#yktPdfMsg');
          const b = sheet.querySelector('#yktPdfBar');
          const pct = info && typeof info === 'object' ? (info.percent || 0) : 0;
          const msg = info && typeof info === 'object' ? (info.message || '') : '';
          if (m) m.textContent = msg;
          if (b) b.style.width = Math.max(5, Math.min(100, pct)) + '%';
        }
      });
      closeSheet();
      toast(`已导出 ${res.pageCount || res.pages || cls.slides.length} 页 PDF`);
    } catch (e) {
      if (!ctrl.cancelled) {
        closeSheet();
        toast(e.message || 'PDF 导出失败', false);
      }
    }
  }

  /* =========================================================
   * 6. 随堂答题底栏弹层（5 题型 + 草稿 + 传图 + 补交 + AI 参考）
   * ========================================================= */
  function openQuizSheet(pr) {
    if (!pr || !cls) return;
    const { openSheet, closeSheet, toast, I } = ctxRef;
    cls.unreadQuizzes.delete(pr.id);
    cls.activeQuizId = pr.id;

    const pType = YKT.detectProblemType(pr);
    const options = YKT.extractOptions(pr);
    const multiVote = pType === 3 && YKT.isMultipleVote(pr);
    const rawMaxVotes = pType === 3 ? YKT.voteMaxCount(pr) : 0;
    const maxVotes = rawMaxVotes > 0 ? rawMaxVotes : 99;
    const isMulti = pType === 2 || multiVote;
    const blankCount = Math.max(1, Array.isArray(pr.blanks) ? pr.blanks.length : (Number(pr.blankCount) || 1));

    const draft = YKT.getDraft(pr.id);
    let selectedOpts = new Set();
    let blankVals = Array.from({ length: blankCount }, (_, i) => (draft && Array.isArray(draft.blanks) && draft.blanks[i]) || '');
    let subjText = (draft && typeof draft.text === 'string') ? draft.text : '';
    let subjPics = (draft && Array.isArray(draft.pics)) ? draft.pics.slice(0, 9) : [];
    let aiInfo = pr._aiInfo || null;
    let aiLoading = false;

    if (pr.result) {
      if (Array.isArray(pr.result) && [1, 2, 3].includes(pType)) pr.result.forEach(x => selectedOpts.add(String(x).toUpperCase()));
      else if (Array.isArray(pr.result) && pType === 4) blankVals = pr.result.map(String);
      else if (typeof pr.result === 'object' && pr.result.content != null) {
        subjText = String(pr.result.content || '');
        if (Array.isArray(pr.result.pics)) subjPics = pr.result.pics.filter(x => x && x.pic);
      }
    }

    const coverUrl = pr.cover_url || (pr.pageIndex != null && cls.slides[pr.pageIndex] && cls.slides[pr.pageIndex].cover_url) || '';
    const stem = YKT.cleanText(pr.body || pr.title);
    const officialAns = Array.isArray(pr.answers) && pr.answers.length
      ? pr.answers.join('、')
      : (pr.answer ? String(pr.answer) : '');

    const sheet = openSheet('<div id="yktQzRoot"></div>');
    sheet.onDismiss = () => { if (cls) cls.activeQuizId = ''; drawClassroom(); };
    const root = sheet.querySelector('#yktQzRoot');

    const renderSheet = () => {
      if (!root || !root.isConnected) return;
      const ph = YKT.problemPhase(pr, { isPublished: Boolean(pr.unlocked) });
      const canSubmit = !pr.isSubmitted && cls.mode === 'live' && !ph.disabled;
      const isOvertime = Boolean(ph.isRetry);

      let inputHtml = '';
      if ([1, 2, 3].includes(pType)) {
        inputHtml = `<div class="ykt-opt-list">${options.map(o => `
          <button class="ykt-opt${selectedOpts.has(o.label) ? ' selected' : ''}" data-opt="${esc(o.label)}" ${pr.isSubmitted ? 'disabled' : ''}>
            <span class="ykt-opt-key">${esc(o.label)}</span>
            <span class="ykt-opt-txt">${esc(o.content || `选项 ${o.label}`)}</span>
          </button>`).join('')}</div>`;
      } else if (pType === 4) {
        inputHtml = `
          <div class="ykt-form-stack" style="margin-bottom:12px">${blankVals.map((v, i) => `
            <div class="ykt-blank-row">
              <span class="ykt-blank-idx">${i + 1}</span>
              <input class="ios-input" data-bidx="${i}" value="${esc(v)}" placeholder="第 ${i + 1} 空" ${pr.isSubmitted ? 'disabled' : ''}>
              ${!pr.isSubmitted && blankVals.length > 1 ? `<button class="ykt-icon-btn" data-bdel="${i}" aria-label="删除">${I.trash}</button>` : ''}
            </div>`).join('')}
            ${!pr.isSubmitted && blankVals.length < 10 ? '<button class="btn ghost" id="yktAddBlank">+ 添加一空</button>' : ''}
          </div>`;
      } else {
        inputHtml = `
          <div style="margin-bottom:12px">
            <textarea class="ykt-textarea" id="yktSubjTxt" maxlength="1000" placeholder="输入答案…" ${pr.isSubmitted ? 'disabled' : ''}>${esc(subjText)}</textarea>
            <div style="display:flex;justify-content:space-between;font-size:0.75rem;color:var(--ios-label3);margin-top:4px">
              <span id="yktSubjCnt">${subjText.length} / 1000</span><span>图片 ${subjPics.length} / 9</span>
            </div>
            <div class="ykt-pic-grid">
              ${subjPics.map((pic, i) => `
                <div class="ykt-pic-item">
                  <img src="${esc(pic.thumb || pic.pic)}" referrerpolicy="no-referrer" alt="">
                  ${!pr.isSubmitted ? `<button class="ykt-pic-del" data-pdel="${i}" aria-label="移除">${I.close}</button>` : ''}
                </div>`).join('')}
              ${!pr.isSubmitted && subjPics.length < 9 ? `<button class="ykt-pic-add" id="yktPickPic" aria-label="添加图片">${I.image}</button>` : ''}
            </div>
            <input type="file" id="yktPicFile" accept="image/*" hidden>
          </div>`;
      }

      const aiHtml = aiLoading
        ? '<div class="ykt-ai-box ykt-shimmer"><b>参考生成中…</b></div>'
        : aiInfo
        ? `<div class="ykt-ai-box"><b>参考：${esc(aiInfo.summary || '')}</b>${aiInfo.analysis ? `<div style="margin-top:4px;color:var(--ios-label2)">${esc(aiInfo.analysis)}</div>` : ''}</div>`
        : '';

      const officialHtml = officialAns
        ? `<div class="info-rows" style="margin-bottom:12px"><div class="info-row"><span class="ik">参考答案</span><span class="iv">${esc(officialAns)}</span></div></div>`
        : '';

      root.innerHTML = `
        <div class="ykt-qz-head">
          <div class="ykt-qz-tags">
            <span class="ykt-pill">${esc(YKT.problemTypeLabel(pr))}</span>
            <span class="ykt-pill ${phasePillClass(ph.phase)}" id="yktQzPhase">${esc(ph.label)}</span>
          </div>
          <button class="chip-btn small on" id="yktAskAi" ${aiLoading ? 'disabled' : ''}>${I.spark} 参考</button>
        </div>
        ${coverUrl ? `<div class="ykt-qz-img" id="yktQzImg"><img src="${esc(coverUrl)}" referrerpolicy="no-referrer" alt=""></div>` : ''}
        ${stem ? `<div class="ykt-qz-stem">${esc(stem)}</div>` : ''}
        ${aiHtml}
        ${officialHtml}
        ${inputHtml}
        ${pr.isSubmitted
          ? '<button class="btn ghost" disabled>已提交</button>'
          : canSubmit
          ? `<button class="btn ${isOvertime ? 'accent' : 'primary'}" id="yktSubmitAns">${isOvertime ? '超时补交' : '提交答案'}</button>`
          : `<button class="btn ghost" disabled>${cls.mode === 'history' ? '回放模式' : ph.label}</button>`}`;

      const qImg = root.querySelector('#yktQzImg');
      if (qImg) qImg.onclick = () => openLightbox([coverUrl], 0);

      root.querySelectorAll('[data-opt]').forEach(b => b.onclick = () => {
        const key = b.dataset.opt;
        if (isMulti) {
          if (selectedOpts.has(key)) selectedOpts.delete(key);
          else if (selectedOpts.size < maxVotes) selectedOpts.add(key);
          else toast(`最多选 ${maxVotes} 项`, false);
        } else {
          selectedOpts = new Set([key]);
        }
        renderSheet();
      });

      root.querySelectorAll('[data-bidx]').forEach(inp => inp.oninput = () => {
        blankVals[+inp.dataset.bidx] = inp.value;
        YKT.saveDraft(pr.id, { blanks: blankVals });
      });
      root.querySelectorAll('[data-bdel]').forEach(b => b.onclick = () => {
        blankVals.splice(+b.dataset.bdel, 1);
        YKT.saveDraft(pr.id, { blanks: blankVals });
        renderSheet();
      });
      const addB = root.querySelector('#yktAddBlank');
      if (addB) addB.onclick = () => { blankVals.push(''); renderSheet(); };

      const ta = root.querySelector('#yktSubjTxt');
      if (ta) ta.oninput = () => {
        subjText = ta.value;
        const cnt = root.querySelector('#yktSubjCnt');
        if (cnt) cnt.textContent = `${subjText.length} / 1000`;
        YKT.saveDraft(pr.id, { text: subjText, pics: subjPics });
      };
      root.querySelectorAll('[data-pdel]').forEach(b => b.onclick = () => {
        subjPics.splice(+b.dataset.pdel, 1);
        YKT.saveDraft(pr.id, { text: subjText, pics: subjPics });
        renderSheet();
      });
      const pickPic = root.querySelector('#yktPickPic');
      const picFile = root.querySelector('#yktPicFile');
      if (pickPic && picFile) {
        pickPic.onclick = () => picFile.click();
        picFile.onchange = async e => {
          const f = e.target.files && e.target.files[0];
          if (!f) return;
          toast('上传中…');
          try {
            const up = await YKT.uploadSubjectiveImage(f, cls.server);
            subjPics.push(up);
            YKT.saveDraft(pr.id, { text: subjText, pics: subjPics });
            renderSheet();
          } catch (err) {
            toast(err.message || '图片上传失败', false);
          }
          e.target.value = '';
        };
      }

      const runAi = async () => {
        aiLoading = true;
        renderSheet();
        try {
          const res = await YKT.askAiReference({
            problem: pr,
            options,
            slideCover: coverUrl,
            problemType: pType,
            blankCount: blankVals.length
          });
          aiInfo = res;
          pr._aiInfo = res;
          if (!pr.isSubmitted) {
            if ([1, 2, 3].includes(pType) && res.options.length) selectedOpts = new Set(res.options);
            else if (pType === 4 && res.blanks.length) blankVals = res.blanks.slice();
            else if (pType === 5 && res.text) subjText = res.text;
          }
        } catch (err) {
          if (err.code === 'NEED_AI_CONFIG') {
            toast('请先在随堂设置配置 AI 接口', false);
            openSettingsSheet(ctxRef);
            return;
          }
          toast(err.message || '参考失败', false);
        } finally {
          aiLoading = false;
          if (cls && cls.activeQuizId === pr.id) renderSheet();
        }
      };
      root.querySelector('#yktAskAi').onclick = runAi;

      const subBtn = root.querySelector('#yktSubmitAns');
      if (subBtn) subBtn.onclick = async () => {
        let payload;
        if ([1, 2, 3].includes(pType)) {
          payload = Array.from(selectedOpts).sort();
          if (!payload.length) return toast('请选择答案', false);
        } else if (pType === 4) {
          payload = blankVals.map(v => v.trim());
          if (!payload.some(Boolean)) return toast('请填写答案', false);
        } else {
          if (!subjText.trim() && !subjPics.length) return toast('请输入答案或上传图片', false);
          payload = { content: subjText.trim(), pics: subjPics.length ? subjPics : [{ pic: '', thumb: '' }], videos: [] };
        }
        subBtn.disabled = true;
        const out = await YKT.submitAnswer({
          problemId: pr.id,
          lessonId: cls.lessonId,
          problemType: pType,
          result: payload,
          problemDt: pr.dt,
          retry: isOvertime,
          server: cls.server
        });
        if (out.ok || out.alreadySubmitted) {
          pr.isSubmitted = true;
          pr.result = payload;
          YKT.clearDraft(pr.id);
          toast(out.message);
          closeSheet();
          drawClassroom();
        } else {
          subBtn.disabled = false;
          toast(out.message || '提交失败', false);
        }
      };
    };

    renderSheet();
    if (YKT.getPrefs().autoRef && !aiInfo && YKT.getPrefs().aiApiKey) {
      const btn = document.getElementById('yktAskAi');
      if (btn) btn.click();
    }
  }

  /* =========================================================
   * 7. 签到记录页 (#yktcheckin)
   * ========================================================= */
  async function renderCheckin(p, ctx, opts = {}) {
    ctxRef = ctx;
    const { openSheet, closeSheet, switchTab, toast, copyText, I } = ctx;
    const sess = YKT.getSession();
    if (!sess) {
      p.innerHTML = `
        <div class="card bind-prompt">
          <div class="ykt-acc-avatar" style="margin:auto">${I.records}</div>
          <h2>签到记录</h2>
          <button class="btn primary" id="yktCkLogin">登录雨课堂</button>
        </div>`;
      p.querySelector('#yktCkLogin').onclick = () => openAuthSheet(ctx, () => renderCheckin(p, ctx, { refresh: true }), { forceLogin: true });
      return;
    }

    checkinState.attendance = YKT.getCachedAttendanceMap();
    if (!checkinState.list.length) checkinState.list = YKT.getCachedActivities();

    const draw = () => {
      const list = checkinState.list;
      let okN = 0, noN = 0;
      list.forEach(it => {
        const lid = String(it.lessonId || it.courseware_id || it.id || '');
        const att = checkinState.attendance[lid];
        if (att && (att.status === 'checked_in' || att.checkedIn === true)) okN++;
        else if (att && (att.status === 'not_checked_in' || att.checkedIn === false)) noN++;
      });
      const known = okN + noN;
      const rate = known ? Math.round((okN / known) * 100) : null;

      p.innerHTML = `
        <div class="card ykt-rate-card">
          <div class="ykt-rate-top">
            <span style="font-size:0.9375rem;font-weight:700">出勤统计</span>
            <span class="ykt-rate-num">${rate != null ? rate + '%' : '—'}</span>
          </div>
          <div class="ykt-rate-bar">
            <i class="seg-ok" style="width:${known ? (okN / known) * 100 : 0}%"></i>
            <i class="seg-no" style="width:${known ? (noN / known) * 100 : 0}%"></i>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:0.78125rem;color:var(--ios-label3)">
            <span>总计 ${list.length}</span>
            <span>已签 ${okN}</span>
            <span>未签 ${noN}</span>
          </div>
        </div>
        ${checkinState.loading && !list.length ? ctx.skeletonHtml(4) : list.length ? `
          <div class="group">${list.map((it, i) => {
            const lid = String(it.lessonId || it.courseware_id || it.id || '');
            const att = checkinState.attendance[lid];
            const isOk = att && (att.status === 'checked_in' || att.checkedIn === true);
            const isNo = att && (att.status === 'not_checked_in' || att.checkedIn === false);
            const pill = isOk
              ? '<span class="ykt-pill ok">已签到</span>'
              : isNo
              ? '<span class="ykt-pill danger">未签到</span>'
              : '<span class="ykt-pill muted">查看</span>';
            return `
              <button class="group-row clickable menu-row" data-ckidx="${i}">
                <span class="row-main">
                  <div class="row-title">${esc(it.courseName || it.title || '课堂')}</div>
                  <div class="row-sub">${esc([YKT.fmtTime(it.createTime), it.teacherName].filter(Boolean).join(' · '))}</div>
                </span>
                ${pill}<span class="chev"></span>
              </button>`;
          }).join('')}</div>
          ${checkinState.nextId ? `<button class="btn ghost" id="yktCkMore" ${checkinState.loading ? 'disabled' : ''}>${checkinState.loading ? '加载中…' : '加载更多'}</button>` : ''}` : `
          <div class="card empty-hint">暂无签到记录</div>`}`;

      p.querySelectorAll('[data-ckidx]').forEach(b => b.onclick = () => openCheckinDetail(list[+b.dataset.ckidx]));
      const more = p.querySelector('#yktCkMore');
      if (more) more.onclick = () => loadPage(checkinState.nextId);
    };

    const openCheckinDetail = async item => {
      const lid = String(item.lessonId || item.courseware_id || item.id || '');
      openSheet(`<div class="sheet-title">${esc(item.courseName || item.title || '课堂详情')}</div><div class="sheet-sub">读取中…</div>`);
      try {
        const res = await YKT.fetchLessonDetail(lid, { server: sess.server });
        const d = (res && res.data) || res || {};
        checkinState.attendance = YKT.getCachedAttendanceMap();
        draw();
        const isLive = hubLessons.some(x => String(x.lessonId || x.id) === lid);
        const statusText = (d.status === 'checked_in' || d.checkedIn) ? '已签到' : (d.status === 'not_checked_in' || d.checkedIn === false) ? '未签到' : '未知';
        const titleTxt = d.title || d.lessonTitle || item.courseName || item.title || '课堂详情';
        const sheet = openSheet(`
          <div class="sheet-title">${esc(titleTxt)}</div>
          <div class="info-rows" style="margin:10px 0 14px">
            <div class="info-row"><span class="ik">状态</span><span class="iv">${statusText}</span></div>
            <div class="info-row"><span class="ik">时间</span><span class="iv">${esc(YKT.fmtTime(item.createTime) || '—')}</span></div>
            ${d.checkinTime ? `<div class="info-row"><span class="ik">签到</span><span class="iv">${esc(YKT.fmtTime(d.checkinTime))}</span></div>` : ''}
            ${(d.teacherName || item.teacherName) ? `<div class="info-row"><span class="ik">教师</span><span class="iv">${esc(d.teacherName || item.teacherName)}</span></div>` : ''}
            <div class="info-row"><span class="ik">课件</span><span class="iv">${(d.presentations || []).length} 份</span></div>
            <div class="info-row"><span class="ik">课堂 ID</span><span class="iv">${esc(lid)}</span></div>
          </div>
          <button class="btn primary" id="yktCkEnter">${isLive ? '进入直播课堂' : '课件回放'}</button>
          <button class="btn ghost" id="yktCkCopy" style="margin-top:10px">复制课堂 ID</button>`);
        sheet.querySelector('#yktCkCopy').onclick = () => copyText && copyText(lid);
        sheet.querySelector('#yktCkEnter').onclick = () => {
          closeSheet();
          openClassroom({
            mode: isLive ? 'live' : 'history',
            lessonId: lid,
            courseName: titleTxt,
            server: sess.server,
            presList: d.presentations || []
          }, ctx);
          switchTab('yktclass');
        };
      } catch (e) {
        closeSheet();
        toast(e.message || '读取失败', false);
      }
    };

    const hydrateAttendance = async items => {
      const targets = (items || []).map(it => String(it.lessonId || it.courseware_id || it.id || ''))
        .filter(lid => lid && !checkinState.attendance[lid]).slice(0, 6);
      for (let i = 0; i < targets.length; i += 3) {
        if (!p.isConnected) return;
        await Promise.all(targets.slice(i, i + 3).map(async lid => {
          try {
            const r = await YKT.fetchLessonDetail(lid, { server: sess.server });
            const d = (r && r.data) || r;
            if (d && (d.status === 'checked_in' || d.status === 'not_checked_in')) {
              checkinState.attendance[lid] = d;
            }
          } catch {}
        }));
        if (p.isConnected) draw();
      }
    };

    const loadPage = async cursor => {
      checkinState.loading = true;
      draw();
      let added = [];
      try {
        const res = await YKT.fetchActivities({ searchAfter: cursor, server: sess.server });
        const rows = (res && (res.records || res.list)) || [];
        added = rows;
        if (cursor) {
          const seen = new Set(checkinState.list.map(x => String(x.lessonId || x.id)));
          rows.forEach(x => { if (!seen.has(String(x.lessonId || x.id))) checkinState.list.push(x); });
        } else {
          checkinState.list = rows;
        }
        checkinState.nextId = (res && (res.nextCursor || res.nextId)) || '';
      } catch (e) {
        if (opts.loud) toast(e.message || '拉取失败', false);
      } finally {
        checkinState.loading = false;
        if (p.isConnected) {
          draw();
          if (added.length) hydrateAttendance(added);
        }
      }
    };

    draw();
    if (opts.refresh !== false && !opts.offline) loadPage('');
  }

  /* =========================================================
   * 8. 题库重温与自定义练习 (#yktrefs)
   * ========================================================= */
  function renderRefs(p, ctx) {
    ctxRef = ctx;
    const { openSheet, closeSheet, toast, I } = ctx;

    if (refState.quiz) return renderRefQuiz(p, ctx);

    const all = YKT.getRefs();
    const types = [
      ['all', '全部'],
      ['1', '单选'],
      ['2', '多选'],
      ['4', '填空'],
      ['5', '主观'],
      ['wrong', '错题']
    ];
    const isWrongRef = it => Boolean(it.wrong || Number(it.wrongCount) > 0);
    const refDateKey = it => it.dateKey || (it.createdAt ? String(it.createdAt).slice(0, 10) : '未知日期');
    const filtered = all.filter(it => {
      if (refState.filter === 'all') return true;
      if (refState.filter === 'wrong') return isWrongRef(it);
      return String(it.problemType) === refState.filter;
    });

    const groups = new Map();
    filtered.forEach(it => {
      const k = refDateKey(it);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(it);
    });

    const wrongList = all.filter(isWrongRef);

    p.innerHTML = `
      <div class="ykt-ref-bar">
        ${types.map(([k, label]) => `
          <button class="chip-btn small${refState.filter === k ? ' on' : ''}" data-rf="${k}">${label}</button>
        `).join('')}
      </div>
      ${all.length ? `
        <div style="display:flex;gap:8px;margin-bottom:14px">
          <button class="btn primary" id="yktStartReview" style="flex:1">组卷重温</button>
          ${wrongList.length ? `<button class="btn ghost" id="yktRetryWrong" style="flex:1">错题重练 (${wrongList.length})</button>` : ''}
        </div>` : ''}
      ${refState.batch && filtered.length ? `
        <div style="display:flex;gap:8px;margin-bottom:12px">
          <button class="btn ghost" id="yktSelAll" style="flex:1">全选</button>
          <button class="btn destructive" id="yktDelSel" style="flex:1;margin:0" ${refState.selected.size ? '' : 'disabled'}>删除 (${refState.selected.size})</button>
        </div>` : ''}
      ${filtered.length ? Array.from(groups.entries()).map(([date, items]) => `
        <div class="section-title">${esc(date)} · ${items.length}</div>
        <div class="group">${items.map(it => {
          const checked = refState.selected.has(it.id);
          const ans = it.standardAnswer ? `标准：${it.standardAnswer}` : (it.summary || '—');
          return `
            <button class="ykt-ref-row clickable" data-rid="${esc(it.id)}">
              ${refState.batch ? `<span class="ykt-chk${checked ? ' on' : ''}">${checked ? I.tick : ''}</span>` : ''}
              <span class="row-main">
                <div class="row-title">${esc(it.title || it.typeLabel)}</div>
                <div class="row-sub">${esc(it.typeLabel)} · ${esc(ans)}</div>
              </span>
              ${isWrongRef(it) ? '<span class="ykt-pill danger">错题</span>' : ''}
              <i class="chev"></i>
            </button>`;
        }).join('')}</div>`).join('') : `<div class="card empty-hint">暂无题库记录</div>`}`;

    p.querySelectorAll('[data-rf]').forEach(b => b.onclick = () => {
      refState.filter = b.dataset.rf;
      renderRefs(p, ctx);
    });
    const rev = p.querySelector('#yktStartReview');
    if (rev) rev.onclick = () => openPaperBuilder(all, p, ctx);
    const rw = p.querySelector('#yktRetryWrong');
    if (rw) rw.onclick = () => startRefQuiz(wrongList, p, ctx);
    const sa = p.querySelector('#yktSelAll');
    if (sa) sa.onclick = () => {
      if (refState.selected.size === filtered.length) refState.selected.clear();
      else filtered.forEach(x => refState.selected.add(x.id));
      renderRefs(p, ctx);
    };
    const ds = p.querySelector('#yktDelSel');
    if (ds) ds.onclick = () => {
      YKT.deleteRefs(Array.from(refState.selected));
      refState.selected.clear();
      refState.batch = false;
      toast('已删除');
      renderRefs(p, ctx);
    };
    p.querySelectorAll('[data-rid]').forEach(b => b.onclick = () => {
      const id = b.dataset.rid;
      if (refState.batch) {
        if (refState.selected.has(id)) refState.selected.delete(id);
        else refState.selected.add(id);
        renderRefs(p, ctx);
        return;
      }
      const item = all.find(x => x.id === id);
      if (item) openRefDetail(item, p, ctx);
    });
  }

  function openRefDetail(item, p, ctx) {
    const { openSheet, closeSheet, toast } = ctx;
    const sheet = openSheet(`
      <div class="sheet-title">${esc(item.typeLabel || '题目详情')}</div>
      ${item.imageUrl ? `<div class="ykt-qz-img" id="yktRefImg"><img src="${esc(item.imageUrl)}" referrerpolicy="no-referrer" alt=""></div>` : ''}
      <div class="ykt-qz-stem">${esc(item.questionText || item.title)}</div>
      <div class="info-rows" style="margin-bottom:12px">
        <div class="info-row"><span class="ik">参考结果</span><span class="iv">${esc(item.summary || '—')}</span></div>
        ${item.analysis ? `<div class="info-row"><span class="ik">解析</span><span class="iv">${esc(item.analysis)}</span></div>` : ''}
      </div>
      <div class="ykt-form-stack">
        <input class="ios-input" id="yktStdAns" placeholder="校准标准答案（如 A 或 AB）" value="${esc(item.standardAnswer || '')}" aria-label="标准答案">
        <button class="btn primary" id="yktSaveStd">保存校准</button>
        <button class="btn destructive" id="yktDelOne">删除该题</button>
      </div>`);
    const img = sheet.querySelector('#yktRefImg');
    if (img) img.onclick = () => openLightbox([item.imageUrl], 0);
    sheet.querySelector('#yktSaveStd').onclick = () => {
      YKT.updateRefStandard(item.id, { standardAnswer: sheet.querySelector('#yktStdAns').value.trim() });
      toast('已校准');
      closeSheet();
      renderRefs(p, ctx);
    };
    sheet.querySelector('#yktDelOne').onclick = () => {
      YKT.deleteRefs([item.id]);
      toast('已删除');
      closeSheet();
      renderRefs(p, ctx);
    };
  }

  function openPaperBuilder(all, p, ctx) {
    const { openSheet, closeSheet, I } = ctx;
    const picked = new Set(all.slice(0, 10).map(x => x.id));
    const dateOf = x => x.dateKey || (x.createdAt ? String(x.createdAt).slice(0, 10) : '');
    const latestDate = (all[0] && dateOf(all[0])) || '';
    const sheet = openSheet('<div id="yktPbRoot"></div>');
    const pbRoot = sheet.querySelector('#yktPbRoot');
    const draw = () => {
      if (!pbRoot || !pbRoot.isConnected) return;
      pbRoot.innerHTML = `
        <div class="sheet-title">自定义组卷</div>
        <div class="ykt-ref-bar" style="justify-content:center;margin-top:6px">
          ${latestDate ? '<button class="chip-btn small" id="yktPbDay">最近一天</button>' : ''}
          <button class="chip-btn small" id="yktPbAll">全选</button>
          <button class="chip-btn small" id="yktPbClr">清空</button>
        </div>
        <div class="group" style="max-height:46vh;overflow:auto">${all.map(it => {
          const on = picked.has(it.id);
          return `
            <button class="ykt-ref-row clickable" data-pbid="${esc(it.id)}">
              <span class="ykt-chk${on ? ' on' : ''}">${on ? I.tick : ''}</span>
              <span class="row-main">
                <div class="row-title">${esc(it.title || it.typeLabel)}</div>
                <div class="row-sub">${esc(dateOf(it))} · ${esc(it.typeLabel)}</div>
              </span>
            </button>`;
        }).join('')}</div>
        <button class="btn primary" id="yktPbGo" ${picked.size ? '' : 'disabled'}>开始练习 (${picked.size})</button>`;
      const dBtn = pbRoot.querySelector('#yktPbDay');
      if (dBtn) dBtn.onclick = () => {
        picked.clear();
        all.filter(x => dateOf(x) === latestDate).forEach(x => picked.add(x.id));
        draw();
      };
      pbRoot.querySelector('#yktPbAll').onclick = () => { all.forEach(x => picked.add(x.id)); draw(); };
      pbRoot.querySelector('#yktPbClr').onclick = () => { picked.clear(); draw(); };
      pbRoot.querySelectorAll('[data-pbid]').forEach(b => b.onclick = () => {
        const id = b.dataset.pbid;
        if (picked.has(id)) picked.delete(id); else picked.add(id);
        draw();
      });
      pbRoot.querySelector('#yktPbGo').onclick = () => {
        const chosen = all.filter(x => picked.has(x.id));
        closeSheet();
        startRefQuiz(chosen, p, ctx);
      };
    };
    draw();
  }

  function startRefQuiz(items, p, ctx) {
    if (!items.length) return;
    refState.quiz = {
      items,
      idx: 0,
      picked: new Set(),
      textVal: '',
      checked: false,
      wrongIds: [],
      correctCount: 0,
      done: false
    };
    renderRefQuiz(p, ctx);
  }

  function expectedAnswer(item) {
    if (item.standardAnswer) return item.standardAnswer.trim().toUpperCase();
    if (Array.isArray(item.selectedOptions) && item.selectedOptions.length) return item.selectedOptions.slice().sort().join('');
    return String(item.summary || '').trim();
  }

  function renderRefQuiz(p, ctx) {
    const q = refState.quiz;
    if (!q) return renderRefs(p, ctx);
    if (q.done) {
      const wrongItems = q.items.filter(x => q.wrongIds.includes(x.id));
      p.innerHTML = `
        <div class="card bind-prompt">
          <div class="ykt-rate-num">${q.correctCount} / ${q.items.length}</div>
          <h2>练习完成</h2>
          ${wrongItems.length ? `<button class="btn primary" id="yktQzRetryWrong">错题重练 (${wrongItems.length})</button>` : ''}
          <button class="btn ghost" id="yktQzExit">返回题库</button>
        </div>`;
      const rw = p.querySelector('#yktQzRetryWrong');
      if (rw) rw.onclick = () => startRefQuiz(wrongItems, p, ctx);
      p.querySelector('#yktQzExit').onclick = () => { refState.quiz = null; renderRefs(p, ctx); };
      return;
    }

    const item = q.items[q.idx];
    const isChoice = [1, 2, 3].includes(Number(item.problemType)) && Array.isArray(item.options) && item.options.length;
    const isMulti = Number(item.problemType) === 2;
    const target = expectedAnswer(item);
    const pct = Math.round(((q.idx + 1) / q.items.length) * 100);

    p.innerHTML = `
      <div class="card">
        <div class="ykt-qz-head">
          <span class="ykt-pill">${esc(item.typeLabel)}</span>
          <span class="ykt-page-num">${q.idx + 1} / ${q.items.length}</span>
        </div>
        <div class="ykt-prog-track" style="margin:6px 0 12px"><i style="width:${pct}%"></i></div>
        ${item.imageUrl ? `<div class="ykt-qz-img" id="yktRqImg"><img src="${esc(item.imageUrl)}" referrerpolicy="no-referrer" alt=""></div>` : ''}
        <div class="ykt-qz-stem">${esc(item.questionText || item.title)}</div>
        ${isChoice ? `<div class="ykt-opt-list">${item.options.map(o => {
          const sel = q.picked.has(o.label);
          let st = sel ? ' selected' : '';
          if (q.checked) {
            const isAns = target.includes(o.label);
            if (isAns) st = ' correct';
            else if (sel) st = ' wrong';
          }
          return `
            <button class="ykt-opt${st}" data-rqopt="${esc(o.label)}" ${q.checked ? 'disabled' : ''}>
              <span class="ykt-opt-key">${esc(o.label)}</span>
              <span class="ykt-opt-txt">${esc(o.content || `选项 ${o.label}`)}</span>
            </button>`;
        }).join('')}</div>` : `
          <input class="ios-input" id="yktRqInput" value="${esc(q.textVal)}" placeholder="输入答案" ${q.checked ? 'disabled' : ''} style="margin-bottom:12px">`}
        ${q.checked ? `
          <div class="ykt-ai-box">
            <b>答案：${esc(target || '—')}</b>
            ${item.analysis ? `<div style="margin-top:4px;color:var(--ios-label2)">${esc(item.analysis)}</div>` : ''}
          </div>` : ''}
        <div style="display:flex;gap:8px">
          <button class="btn ghost" id="yktRqQuit" style="flex:0 0 auto;padding-inline:16px">退出</button>
          <button class="btn primary" id="yktRqAct" style="flex:1">${q.checked ? (q.idx + 1 < q.items.length ? '下一题' : '查看结果') : '核对答案'}</button>
        </div>
      </div>`;

    const img = p.querySelector('#yktRqImg');
    if (img) img.onclick = () => openLightbox([item.imageUrl], 0);
    p.querySelectorAll('[data-rqopt]').forEach(b => b.onclick = () => {
      const k = b.dataset.rqopt;
      if (isMulti) { if (q.picked.has(k)) q.picked.delete(k); else q.picked.add(k); }
      else q.picked = new Set([k]);
      renderRefQuiz(p, ctx);
    });
    const inp = p.querySelector('#yktRqInput');
    if (inp) inp.oninput = () => { q.textVal = inp.value; };
    p.querySelector('#yktRqQuit').onclick = () => { refState.quiz = null; renderRefs(p, ctx); };
    p.querySelector('#yktRqAct').onclick = () => {
      if (!q.checked) {
        const mine = isChoice ? Array.from(q.picked).sort().join('') : q.textVal.trim().toUpperCase();
        const right = Boolean(target) && mine === target;
        q.checked = true;
        if (right) { q.correctCount++; YKT.markRefWrong(item.id, false); }
        else { q.wrongIds.push(item.id); YKT.markRefWrong(item.id, true); }
        renderRefQuiz(p, ctx);
      } else {
        if (q.idx + 1 < q.items.length) {
          q.idx++; q.picked = new Set(); q.textVal = ''; q.checked = false;
        } else {
          q.done = true;
        }
        renderRefQuiz(p, ctx);
      }
    };
  }

  function toggleRefsBatch() {
    refState.batch = !refState.batch;
    refState.selected.clear();
    const p = document.getElementById('page-yktrefs');
    if (p && ctxRef) renderRefs(p, ctxRef);
  }

  /* =========================================================
   * 9. 节点测速与诊断 (#yktstatus)
   * ========================================================= */
  async function renderStatus(p, ctx, opts = {}) {
    ctxRef = ctx;
    const { toast, copyText, I } = ctx;
    const active = YKT.activeServer();
    const results = new Map();

    const draw = () => {
      const cur = YKT.activeServer();
      p.innerHTML = `
        <div class="group">${YKT.SERVERS.map(srv => {
          const r = results.get(srv.id);
          const badge = !r
            ? '<span class="ykt-pill muted">测速中</span>'
            : r.ok
            ? `<span class="ykt-pill ${r.ms < 250 ? 'ok' : r.ms < 600 ? 'warn' : 'danger'}">${r.ms} ms</span>`
            : '<span class="ykt-pill danger">不可达</span>';
          return `
            <button class="group-row clickable menu-row" data-node="${srv.id}">
              <span class="menu-icon">${srv.id === cur ? I.tick : I.wifi}</span>
              <span class="row-main">
                <div class="row-title">${esc(srv.name)}</div>
                <div class="row-sub">${esc(srv.domain)}</div>
              </span>
              ${badge}
            </button>`;
        }).join('')}</div>
        <button class="btn ghost" id="yktCopyDiag">复制诊断信息</button>`;

      p.querySelectorAll('[data-node]').forEach(b => b.onclick = () => {
        YKT.setActiveServer(b.dataset.node);
        toast('已切换默认节点');
        draw();
      });
      p.querySelector('#yktCopyDiag').onclick = () => {
        const lines = YKT.SERVERS.map(s => {
          const r = results.get(s.id);
          return `${s.name} (${s.domain}): ${!r ? 'pending' : r.ok ? r.ms + 'ms' : 'unreachable'}`;
        });
        const sess = YKT.getSession();
        lines.unshift(`Active: ${YKT.activeServer()} | Account: ${sess ? sess.name : 'none'}`);
        copyText && copyText(lines.join('\n'));
      };
    };

    draw();
    if (opts.offline) return;
    await Promise.all(YKT.SERVERS.map(async srv => {
      const r = await YKT.pingServer(srv.id);
      results.set(srv.id, r);
      if (p.isConnected) draw();
    }));
  }

  async function refreshClassroom() {
    if (!cls || !cls.lessonId) return;
    if (cls.mode === 'live') {
      if (cls.presId) {
        delete cls.presMap[cls.presId];
        await clsLoadPres(cls.presId);
      }
      if (!cls.wsConnected) clsConnectWs();
      else ctxRef && ctxRef.toast('课堂已刷新');
    } else {
      cls.loading = true;
      drawClassroom();
      await clsInitHistory();
    }
  }

  return {
    renderHub,
    enterLiveLesson,
    openAuthSheet,
    openQrCheckinSheet,
    openSettingsSheet,
    openClassroom,
    renderClassroom,
    refreshClassroom,
    cleanupClassroom,
    renderCheckin,
    renderRefs,
    toggleRefsBatch,
    renderStatus,
    closeLightbox,
    getLiveLessons: () => hubLessons.slice(),
    setLiveLessons: list => { hubLessons = Array.isArray(list) ? list : []; }
  };
})();
