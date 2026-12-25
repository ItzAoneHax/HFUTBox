/* =========================================================
 * 学工系统内置 UI 模块（window.XgUI）
 *  - 学工桌面(xg) + 11 个内置子页：
 *    节假日离返校(xgjj)、通知公告(xgtz)、学工消息(xgxx)、学生请假(xgqj)、
 *    宿舍住宿(xgzs)、综合测评(xgzc)、奖学金(xgjxj)、荣誉称号(xgry)、
 *    困难生认定(xgkns)、勤工助学(xgqgzx)、助学贷款(xgdk)
 * ========================================================= */
window.XgUI = (() => {
  'use strict';

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  const pick = (o, keys) => {
    if (!o || typeof o !== 'object') return '';
    for (const k of keys) {
      if (o[k] != null && o[k] !== '') return o[k];
    }
    return '';
  };

  const asList = v => {
    if (Array.isArray(v)) return v;
    if (!v || typeof v !== 'object') return [];
    const arr = v.rows || v.records || v.list || v.DATAS || v.datas || v.data;
    return Array.isArray(arr) ? arr : [];
  };

  const subState = {};
  let pendingNotice = null;
  let lastCtx = null;

  /* 学工桌面缓存（内存 + localStorage 双层，按账号隔离；5 分钟内切回零请求秒开，超时后台静默更新） */
  const HUB_CACHE_KEY = 'portal.xg.hub.v1';
  const HUB_CACHE_TTL = 5 * 60 * 1000;
  let hubCache = null;
  let hubRenderGen = 0;
  let hubInflight = null;

  function currentAccountKey() {
    try {
      const s = window.Store && Store.state;
      return String((s && s.settings && s.settings.webvpnUser) || (s && s.real && s.real.studentId) || '');
    } catch (_) {
      return '';
    }
  }

  function readHubCache() {
    const acc = currentAccountKey();
    if (hubCache) {
      if (acc && hubCache.uid && hubCache.uid !== acc) {
        clearHubCache();
        return null;
      }
      return hubCache;
    }
    try {
      const raw = localStorage.getItem(HUB_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !parsed.user) return null;
      if (acc && parsed.uid && parsed.uid !== acc) {
        localStorage.removeItem(HUB_CACHE_KEY);
        return null;
      }
      if (!parsed.appsByGroup || typeof parsed.appsByGroup !== 'object') parsed.appsByGroup = {};
      if (!parsed.activeGroup) parsed.activeGroup = 'SCYY';
      hubCache = parsed;
      return hubCache;
    } catch (_) {
      return null;
    }
  }

  function writeHubCache(data) {
    hubCache = data;
    if (data && data.user && window.XG && XG.seedUser) XG.seedUser(data.user);
    try {
      const slim = Object.assign({}, data);
      /* 避免超大 Base64 头像占用过多 localStorage 配额（内存中仍完整保留） */
      if (typeof slim.photo === 'string' && slim.photo.length > 80000) {
        slim.photo = '';
        slim.photoSkipped = true;
      } else {
        delete slim.photoSkipped;
      }
      localStorage.setItem(HUB_CACHE_KEY, JSON.stringify(slim));
    } catch (_) { /* 内存缓存仍生效 */ }
  }

  function clearHubCache() {
    hubCache = null;
    hubInflight = null;
    if (window.XG && XG.clearUser) XG.clearUser();
    try { localStorage.removeItem(HUB_CACHE_KEY); } catch (_) {}
  }

  function syncHubUnread(wid) {
    const c = readHubCache();
    if (!c) return;
    if (wid == null) {
      c.messages = [];
      c.unread = 0;
    } else {
      const prevLen = (c.messages || []).length;
      c.messages = (c.messages || []).filter(m => String(pick(m, ['WID', 'ID'])) !== String(wid));
      if (c.unread > 0) c.unread = Math.max(0, c.unread - 1);
      else if (prevLen !== c.messages.length) c.unread = c.messages.length;
    }
    writeHubCache(c);
  }

  /* 节假日默认字典兜底（实时 EMAP 字典拉取失败时自动启用） */
  const JJ_FALLBACK = {
    QXLX: [{ id: '1', name: '离校' }, { id: '2', name: '留校' }],
    QX_LEAVE: [
      { id: 'HOME', name: '回家' },
      { id: 'TRAVEL', name: '旅游' },
      { id: 'PRACTICE', name: '实习/社会实践' },
      { id: 'VISIT', name: '探亲访友' },
      { id: 'LEAVEQXQT', name: '其他' }
    ],
    BY1: [
      { id: '1', name: '高铁/动车' },
      { id: '2', name: '火车' },
      { id: '3', name: '汽车/大巴' },
      { id: '4', name: '飞机' },
      { id: '5', name: '私家车/自驾' },
      { id: '9', name: '其他' }
    ],
    LXYY: [
      { id: '1', name: '学习/科研' },
      { id: '2', name: '实习/兼职' },
      { id: '3', name: '家距较远' },
      { id: '4', name: '参加竞赛/活动' },
      { id: '99', name: '其他' }
    ]
  };

  /* 学工内置子应用目录（供桌面直达） */
  const BUILTIN_APPS = [
    { tab: 'xgjj', name: '节假日离返校', icon: 'calendar', color: '#cb621b' },
    { tab: 'xgtz', name: '通知公告', icon: 'doc', color: '#3866db' },
    { tab: 'xgqj', name: '学生请假', icon: 'clock', color: '#078579' },
    { tab: 'xgzs', name: '宿舍住宿', icon: 'home', color: '#2479ae' },
    { tab: 'xgzc', name: '综合测评', icon: 'trend', color: '#7754cd' },
    { tab: 'xgjxj', name: '奖学金', icon: 'star', color: '#cb621b' },
    { tab: 'xgry', name: '荣誉称号', icon: 'flag', color: '#ca456a' },
    { tab: 'xgkns', name: '困难生认定', icon: 'users', color: '#078579' },
    { tab: 'xgqgzx', name: '勤工助学', icon: 'shop', color: '#3866db' },
    { tab: 'xgdk', name: '助学贷款', icon: 'card', color: '#7754cd' },
    { tab: 'xgxx', name: '学工消息', icon: 'message', color: '#2479ae' }
  ];

  /* ---------- 状态码映射 ---------- */
  function statusJj(row) {
    if (!row) return { t: '未知', cls: 'muted' };
    const s = String(row.SHZT ?? '');
    if (s === '0' && String(row.SFTH) === '1') return { t: '被退回', cls: 'danger' };
    if (s === '0') return { t: row.SHZT_DISPLAY || '草稿/待提交', cls: 'warn' };
    if (s === '99') return { t: row.SHZT_DISPLAY || '已通过', cls: 'ok' };
    if (+s < 0) return { t: row.SHZT_DISPLAY || '未通过', cls: 'danger' };
    if (s === '30') return { t: row.SHZT_DISPLAY || '待院级审核', cls: 'warn' };
    return { t: row.SHZT_DISPLAY || (s ? '审核中' : '待处理'), cls: 'warn' };
  }

  function statusQj(row) {
    if (!row) return { t: '未知', cls: 'muted' };
    const s = Number(row.SHZT);
    if (String(row.THZT) === '1' || s < 0) return { t: row.SHZT_DISPLAY || '被退回', cls: 'danger' };
    if (s === 0) return { t: row.SHZT_DISPLAY || '草稿', cls: 'muted' };
    if (s === 99) return { t: row.SHZT_DISPLAY || '已通过', cls: 'ok' };
    return { t: row.SHZT_DISPLAY || '审核中', cls: 'warn' };
  }

  function statusAward(row) {
    if (!row) return { t: '未知', cls: 'muted' };
    const s = Number(row.SHZT);
    if (String(row.SHZT) === '0') return { t: row.SHZT_DISPLAY || '已退回', cls: 'danger' };
    if (s === 99) return { t: row.SHZT_DISPLAY || '已通过', cls: 'ok' };
    if (s < 0) return { t: row.SHZT_DISPLAY || '未通过', cls: 'danger' };
    return { t: row.SHZT_DISPLAY || '审核中', cls: 'warn' };
  }

  function statusZc(state, display) {
    const map = {
      '1': { t: '待提交', cls: 'muted' },
      '2': { t: '审核中', cls: 'warn' },
      '3': { t: '审核通过', cls: 'ok' },
      '4': { t: '已退回', cls: 'danger' },
      '5': { t: '已撤回', cls: 'muted' }
    };
    const m = map[String(state)] || { t: display || '状态 ' + state, cls: 'muted' };
    return { t: display || m.t, cls: m.cls };
  }

  /* ---------- 通用 UI 片段 ---------- */
  function loadingHtml(msg, ctx) {
    return `<div class="empty-hint" style="padding:18px 0 6px">${esc(msg || '正在加载学工数据…')}</div>${ctx.skeletonHtml ? ctx.skeletonHtml(3) : ''}`;
  }

  function errorHtml(msg, retryId, officialApp, officialHash, ctx) {
    return `
      <div class="card" style="padding:20px 16px;text-align:center">
        <div class="empty-hint" style="padding:6px 0 12px">${ctx.I.warn}<br>${esc(msg || '数据获取失败')}</div>
        <button class="btn primary" id="${retryId}">重试</button>
        ${officialApp ? `<button class="btn ghost" style="margin-top:8px" data-xg-official="${esc(officialApp)}" data-xg-hash="${esc(officialHash || '')}">在官方网页中打开</button>` : ''}
      </div>`;
  }

  function officialFooter(app, hash, label) {
    return `<div class="xg-foot-bar"><button class="text-link" data-xg-official="${esc(app)}" data-xg-hash="${esc(hash || '')}">${esc(label || '在官方网页中打开 ›')}</button></div>`;
  }

  function wireOfficialLinks(root, ctx) {
    root.querySelectorAll('[data-xg-official]').forEach(el => {
      el.onclick = () => {
        const app = el.dataset.xgOfficial;
        const hash = el.dataset.xgHash || '';
        ctx.openWebVpnPage('学工服务', XG.officialPath(app, hash));
      };
    });
  }

  function routeOrOpen(fwdz, title, ctx) {
    const target = XG.resolveRoute(fwdz, title);
    if (target) {
      if (target.tab === 'xgtz' && target.ggdm) {
        openNoticeDetail(target.ggdm, ctx, { title });
        return true;
      }
      if (target.sub) subState[target.tab] = target.sub;
      ctx.switchTab(target.tab);
      return true;
    }
    if (!fwdz) {
      ctx.toast('该服务暂无法直接打开', false);
      return false;
    }
    ctx.openWebVpnPage(title || '学工服务', XG.toWebVpnPath(fwdz));
    return true;
  }

  function renderAuditFlow(steps, currentShzt) {
    const arr = asList(steps);
    if (!arr.length) return '';
    const cur = Number(currentShzt);
    const items = arr.map((st, idx) => {
      const code = Number(st.DQZTDM);
      let cls = '';
      if (!isNaN(cur) && !isNaN(code)) {
        if (cur === 99 || Math.abs(cur) > code) cls = 'done';
        else if (Math.abs(cur) === code && cur > 0) cls = 'active';
        else if (Math.abs(cur) === code && cur < 0) cls = 'danger';
      } else if (idx === 0) {
        cls = 'done';
      }
      const logs = Array.isArray(st.SHYJ) ? st.SHYJ : (st.SHR || st.SHSJ || st.SHYJ ? [st] : []);
      const notes = logs.map(lg => {
        const parts = [];
        if (lg.SHR || lg.CZR) parts.push('审核人：' + (lg.SHR || lg.CZR));
        if (lg.SHSJ || lg.CZSJ) parts.push('时间：' + (lg.SHSJ || lg.CZSJ));
        if (lg.SHYJ && typeof lg.SHYJ === 'string') parts.push('意见：' + lg.SHYJ);
        return parts.length ? `<div class="xg-flow-note">${parts.map(esc).join('<br>')}</div>` : '';
      }).join('');
      const label = st.DQZTDM_DISPLAY || st.HJMC || st.SHZT_DISPLAY || (idx === 0 ? '学生申请' : '审核环节 ' + idx);
      return `
        <li class="xg-flow-item ${cls}">
          <span class="xg-flow-dot">${idx + 1}</span>
          <div class="xg-flow-title">${esc(label)}</div>
          ${notes}
        </li>`;
    });
    items.push(`
      <li class="xg-flow-item ${cur === 99 ? 'done' : ''}">
        <span class="xg-flow-dot">${arr.length + 1}</span>
        <div class="xg-flow-title">审核完成</div>
      </li>`);
    return `<ul class="xg-flow">${items.join('')}</ul>`;
  }

  /* 富文本安全清洗（用于公告正文，防 XSS 且防止表格/固定宽度撑爆移动视口） */
  function sanitizeHtml(raw) {
    if (!raw) return '<p style="color:var(--ios-label3)">（无正文内容）</p>';
    const doc = new DOMParser().parseFromString(String(raw), 'text/html');
    const badTags = ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'meta', 'link', 'base'];
    badTags.forEach(t => doc.querySelectorAll(t).forEach(el => el.remove()));
    const walk = node => {
      if (node.nodeType !== 1) return;
      Array.from(node.attributes).forEach(attr => {
        const n = attr.name.toLowerCase();
        const v = attr.value || '';
        if (n.startsWith('on') || n === 'srcdoc') { node.removeAttribute(attr.name); return; }
        if ((n === 'href' || n === 'src') && /^\s*(javascript|vbscript|data:text\/html)/i.test(v)) {
          node.removeAttribute(attr.name);
          return;
        }
        if (n === 'style') {
          const cleaned = v.replace(/(?:^|;)\s*(?:position|width|min-width|max-width|margin-left|margin-right|text-indent)\s*:[^;]*/gi, '');
          if (cleaned.trim()) node.setAttribute('style', cleaned);
          else node.removeAttribute('style');
        }
      });
      if (node.tagName === 'A') {
        const href = node.getAttribute('href') || '';
        if (href) {
          node.setAttribute('data-xg-href', href);
          node.setAttribute('href', 'javascript:void(0)');
        }
      } else if (node.tagName === 'IMG') {
        const src = node.getAttribute('src') || '';
        if (src && !/^data:image\//i.test(src)) {
          const wp = XG.toWebVpnPath(src);
          node.setAttribute('src', /^https?:\/\//i.test(wp) ? wp : 'https://webvpn.hfut.edu.cn' + wp);
        }
      } else if (node.tagName === 'TABLE' && node.parentElement && !node.parentElement.classList.contains('xg-tbl-wrap')) {
        const wrap = doc.createElement('div');
        wrap.className = 'xg-tbl-wrap';
        node.parentNode.insertBefore(wrap, node);
        wrap.appendChild(node);
      }
      Array.from(node.children).forEach(walk);
    };
    Array.from(doc.body.children).forEach(walk);
    return doc.body.innerHTML || '<p style="color:var(--ios-label3)">（无正文内容）</p>';
  }

  /* 通用日期工具 */
  function dateRangeDays(d1, d2) {
    const a = new Date(String(d1).slice(0, 10) + 'T00:00:00');
    const b = new Date(String(d2).slice(0, 10) + 'T00:00:00');
    if (isNaN(a) || isNaN(b) || a > b) return [];
    const out = [];
    for (let cur = new Date(a); cur <= b && out.length < 366; cur.setDate(cur.getDate() + 1)) {
      const y = cur.getFullYear();
      const m = String(cur.getMonth() + 1).padStart(2, '0');
      const d = String(cur.getDate()).padStart(2, '0');
      out.push(`${y}-${m}-${d}`);
    }
    return out;
  }

  function normYmd(s) { return String(s || '').slice(0, 10); }

  function fmtBytes(n) {
    const v = Number(n) || 0;
    if (v <= 0) return '';
    if (v < 1024) return v + ' B';
    if (v < 1024 * 1024) return (v / 1024).toFixed(1) + ' KB';
    return (v / 1024 / 1024).toFixed(2) + ' MB';
  }

  function parseCtrlParam(ctrl) {
    const raw = ctrl && (ctrl.JSONParam || ctrl.jsonParam || ctrl.params);
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try {
      const s = decodeURIComponent(String(raw)).replace(/'/g, '"');
      return JSON.parse(s);
    } catch (_) { return {}; }
  }

  function isUploadCtrl(c) {
    if (!c) return false;
    return /upload/i.test(c.xtype || '') || /^(FJ|SCFJ|DZ_FJ|ZMCL)$/i.test(c.name || '') || /附件/.test(c.caption || '');
  }

  /* 通用 EMAP 原生附件上传状态与渲染器（用于节假日附件 & 请假证明材料） */
  function createUploadState(ctrl, initToken, extraOpts = {}) {
    const jp = parseCtrlParam(ctrl);
    const tk = String(initToken || '').trim();
    const isImg = /image|photo/i.test(ctrl.xtype || '') || jp.storeId === 'image';
    const limit = jp.limit != null ? Number(jp.limit) : (extraOpts.limit || 0);
    return {
      name: ctrl.name || 'FJ',
      caption: ctrl.caption || '上传附件',
      required: !!ctrl.required,
      token: tk,
      scope: tk ? XG.scopeOfToken(tk) : '',
      storeId: jp.storeId || extraOpts.storeId || (isImg ? 'image' : 'file'),
      limit: Number.isFinite(limit) ? limit : 0,
      size: Number(jp.size) || 0,
      type: jp.type || '',
      accept: isImg ? 'image/*' : (Array.isArray(jp.type) && jp.type.length ? jp.type.map(t => '.' + String(t).replace(/^\./, '')).join(',') : ''),
      paramName: extraOpts.paramName || (ctrl.xtype === 'uploadfile' ? 'bhFile' : 'files[]'),
      autoSave: extraOpts.autoSave !== undefined ? !!extraOpts.autoSave : (ctrl.xtype !== 'uploadfile'),
      items: [],
      deletedIds: [],
      needsCommit: false,
      loaded: !tk
    };
  }

  function renderUploaderInto(container, u, ctx) {
    if (!container) return;
    const draw = () => {
      if (!container.isConnected) return;
      const multi = u.limit !== 1;
      const hintParts = [];
      if (u.limit > 0) hintParts.push(`最多 ${u.limit} 个`);
      else hintParts.push('支持图片、PDF、文档等');
      if (u.size > 0) hintParts.push(`单文件不超过 ${u.size} KB`);
      container.innerHTML = `
        <div class="xg-upload-box">
          <div class="xg-upload-head">
            <label class="xg-upload-trigger">
              ${ctx.I.export}
              <span>${multi ? '批量上传' : '上传文件'}</span>
              <input type="file" data-up-input="${esc(u.name)}" ${multi ? 'multiple' : ''}${u.accept ? ` accept="${esc(u.accept)}"` : ''}>
            </label>
            <span class="xg-upload-hint">${esc(hintParts.join(' · '))}</span>
          </div>
          ${u.items.length ? `<div class="xg-upload-list">${u.items.map((f, idx) => `
            <div class="xg-upload-item">
              <div class="xg-upload-meta">
                <div class="xg-upload-name" title="${esc(f.name)}">${esc(f.name)}</div>
                <div class="xg-upload-sub${f.err ? ' err' : ''}">${
                  f.uploading ? '正在上传…'
                  : f.err ? esc(f.err)
                  : esc([fmtBytes(f.size), f.formal ? '已上传' : '待随表单保存'].filter(Boolean).join(' · '))
                }</div>
              </div>
              ${!f.uploading && f.fileUrl ? `<button type="button" class="text-link" data-up-view="${idx}" style="margin:0;min-height:28px;font-size:0.75rem">查看</button>` : ''}
              ${!f.uploading ? `<button type="button" class="xg-upload-del" data-up-del="${idx}">删除</button>` : ''}
            </div>`).join('')}</div>` : ''}
        </div>`;

      const inp = container.querySelector('[data-up-input]');
      if (inp) {
        inp.onchange = async () => {
          const picked = Array.from(inp.files || []);
          inp.value = '';
          if (!picked.length) return;
          if (!u.token) {
            const pair = XG.newFileToken();
            u.scope = pair.scope;
            u.token = pair.token;
          }
          for (const file of picked) {
            if (u.limit > 0 && u.items.filter(x => !x.err).length >= u.limit) {
              if (u.limit === 1) {
                u.items = [];
              } else {
                ctx.toast(`最多只能上传 ${u.limit} 个附件`, false);
                break;
              }
            }
            const rec = { id: '', name: file.name, size: file.size, fileUrl: '', formal: false, uploading: true, err: '' };
            u.items.push(rec);
            draw();
            try {
              const res = await XG.uploadFile(file, {
                scope: u.scope, token: u.token, storeId: u.storeId,
                isSingle: u.limit === 1 ? '1' : '0',
                autoSave: u.autoSave, paramName: u.paramName,
                size: u.size, maxSizeKb: u.size, type: u.type
              });
              rec.id = res.id;
              rec.name = res.name || file.name;
              rec.size = res.size || file.size;
              rec.fileUrl = res.fileUrl || '';
              rec.formal = !!res.formal;
              rec.uploading = false;
              if (!rec.formal) u.needsCommit = true;
            } catch (e) {
              rec.uploading = false;
              rec.err = e.message || '上传失败';
              ctx.toast(rec.err, false);
            }
            draw();
          }
        };
      }

      container.querySelectorAll('[data-up-view]').forEach(btn => {
        btn.onclick = () => {
          const f = u.items[+btn.dataset.upView];
          if (f && f.fileUrl) ctx.openWebVpnPage(f.name || '查看附件', XG.toWebVpnPath(f.fileUrl));
        };
      });

      container.querySelectorAll('[data-up-del]').forEach(btn => {
        btn.onclick = async () => {
          const idx = +btn.dataset.upDel;
          const f = u.items[idx];
          if (!f) return;
          u.items.splice(idx, 1);
          draw();
          if (f.id && !f.err) {
            try {
              await XG.deleteUploadedFile(f.id, {
                scope: u.scope, token: u.token, storeId: u.storeId, formal: f.formal
              });
            } catch (_) {
              if (f.formal) u.deletedIds.push(f.id);
            }
          }
        };
      });
    };

    if (!u.loaded && u.token) {
      u.loaded = true;
      XG.attachments(u.token).then(list => {
        if (!u.items.length && list.length) {
          u.items = list.map(f => ({
            id: String(f.id || f.wid || ''),
            name: String(f.name || f.fileName || '附件'),
            size: Number(f.size) || 0,
            fileUrl: String(f.fileUrl || ''),
            formal: true, uploading: false, err: ''
          }));
          draw();
        }
      }).catch(() => {});
    }
    draw();
  }

  async function commitUploadState(u) {
    if (!u) return '';
    if (u.items.some(x => x.uploading)) throw new Error(`「${u.caption}」正在上传中，请稍候`);
    const valid = u.items.filter(x => !x.err);
    if (u.token && (u.needsCommit || u.deletedIds.length)) {
      const orderMap = {};
      valid.forEach((f, i) => { if (f.id) orderMap[f.id] = i + 1; });
      await XG.saveAttachments(u.token, {
        scope: u.scope, storeId: u.storeId, orderMap, deleteIds: u.deletedIds
      });
      u.needsCommit = false;
      u.deletedIds = [];
    }
    return valid.length ? u.token : '';
  }

  /* =========================================================
   * 1. 学工桌面 (#xg) — 含本地双层缓存，切入子页返回零重复加载
   * ========================================================= */
  function paintHubShell(p, ctx, user, photo, loadingCards) {
    p.innerHTML = `
      <div class="card xg-hero">
        <div class="xg-hero-top">
          ${photo
            ? `<img src="${photo}" alt="" style="width:50px;height:50px;border-radius:15px;object-fit:cover;flex:none">`
            : `<div class="xg-hero-ico" style="width:50px;height:50px;background:linear-gradient(140deg,#0E9DB8,#2E6BE8)">${ctx.I.user}</div>`}
          <div class="xg-hero-meta">
            <div class="xg-hero-title">${esc((user && user.userName) || '—')}</div>
            <div class="xg-hero-sub">学号 ${esc((user && user.userId) || '—')} · 学工内置桌面</div>
          </div>
          <button class="btn ghost" id="xgHubSearchBtn" style="width:auto;flex:none;min-height:36px;padding:6px 12px;font-size:0.8125rem">搜索</button>
        </div>
      </div>
      <div class="section-title">内置服务</div>
      <div class="svc-grid" id="xgBuiltinGrid">${BUILTIN_APPS.map(a => `
        <button class="svc-item" data-xgtab="${a.tab}" style="--ink:${a.color}">
          <span class="svc-ico">${ctx.I[a.icon] || ctx.I.apps}</span>
          <span class="svc-name">${esc(a.name)}</span>
        </button>`).join('')}</div>
      <div id="xgCards">${loadingCards ? loadingHtml('正在加载桌面动态…', ctx) : ''}</div>
      ${officialFooter('xggzptapp', '', '在官方学工桌面中打开 ›')}`;

    p.querySelector('#xgHubSearchBtn').onclick = () => openSearchSheet(ctx);
    p.querySelectorAll('[data-xgtab]').forEach(el => {
      el.onclick = () => ctx.switchTab(el.dataset.xgtab);
    });
    wireOfficialLinks(p, ctx);
  }

  function paintHubCards(p, ctx, data) {
    const box = p.querySelector('#xgCards');
    if (!box || !box.isConnected) return;

    const nList = Array.isArray(data.notices) ? data.notices : [];
    const mList = Array.isArray(data.messages) ? data.messages : [];
    const unread = +(data.unread || 0);
    const cList = Array.isArray(data.cyfw) ? data.cyfw : [];
    const gList = Array.isArray(data.groups) ? data.groups : [];
    const appsByGroup = data.appsByGroup || (data.appsByGroup = {});
    const fzAll = [{ FZDM: 'SCYY', FZMC: '全部应用' }].concat(
      gList.filter(g => g && g.FZDM && g.FZDM !== 'SCYY').map(g => ({ FZDM: g.FZDM, FZMC: g.FZMC || g.MC || g.FZDM }))
    );
    const validGroup = fzAll.some(g => g.FZDM === data.activeGroup) ? data.activeGroup : 'SCYY';
    data.activeGroup = validGroup;
    const aList = Array.isArray(appsByGroup[validGroup]) ? appsByGroup[validGroup] : (appsByGroup.SCYY || []);

    const tile = (name, color) => `
      <span class="svc-ico" style="background:${color}">
        <span style="font-size:1rem;font-weight:700;color:#fff;line-height:1">${esc(String(name || '?').charAt(0).toUpperCase())}</span>
      </span>`;

    let html = '';
    html += `
      <div class="xg-sec-head">
        <div class="section-title">通知公告</div>
        <button class="text-link" id="xgMoreTz">全部公告 ›</button>
      </div>
      ${nList.length ? `<div class="group">${nList.slice(0, 5).map((n, i) => {
        const title = String(pick(n, ['TITLE', 'GGBT', 'TZBT', 'BT', 'title'])) || '通知';
        const time = String(pick(n, ['PUB_TIME', 'FBSJ'])).slice(0, 16);
        return `
        <button class="xg-row clickable" data-tz-idx="${i}">
          <div class="row-icon" style="background:#FF9F0A;width:34px;height:34px;border-radius:10px;flex:none">${ctx.I.doc}</div>
          <div class="xg-row-main">
            <div class="xg-row-title">${esc(title)}</div>
            ${time ? `<div class="xg-row-sub">${esc(time)}</div>` : ''}
          </div>
          <span class="chev"></span>
        </button>`;
      }).join('')}</div>` : `<div class="card" style="padding:14px 16px;color:var(--ios-label3);font-size:0.84375rem">暂无最新公告</div>`}`;

    html += `
      <div class="xg-sec-head">
        <div class="section-title">我的消息${unread > 0 ? `（未读 ${unread}）` : ''}</div>
        <button class="text-link" id="xgMoreXx">全部消息 ›</button>
      </div>
      ${mList.length ? `<div class="group">${mList.slice(0, 5).map((m, i) => {
        const title = String(pick(m, ['XXZT', 'XXBT', 'TITLE', 'title'])) || '消息';
        const sub = [String(pick(m, ['FSRQ', 'XXFSSJ'])).slice(0, 16), pick(m, ['FSRXM'])].filter(Boolean).join(' · ');
        return `
        <button class="xg-row clickable" data-msg-idx="${i}">
          <div class="row-icon" style="background:#5856D6;width:34px;height:34px;border-radius:10px;flex:none">${ctx.I.message}</div>
          <div class="xg-row-main">
            <div class="xg-row-title">${esc(title)}</div>
            ${sub ? `<div class="xg-row-sub">${esc(sub)}</div>` : ''}
          </div>
          <span class="chev"></span>
        </button>`;
      }).join('')}</div>` : `<div class="card" style="padding:14px 16px;color:var(--ios-label3);font-size:0.84375rem">暂无未读消息</div>`}`;

    if (cList.length) {
      html += `
        <div class="section-title">常用服务</div>
        <div class="svc-grid">${cList.slice(0, 8).map((c, i) => {
          const name = String(pick(c, ['YYMC', 'FWMC', 'MC', 'NAME', 'name'])) || '服务';
          return `
          <button class="svc-item" data-xgurl="${esc(pick(c, ['FWDZ', 'URL', 'url']))}" data-xgname="${esc(name)}">
            ${tile(name, ['#0E9DB8', '#5856D6', '#1FA94D', '#FF9F0A'][i % 4])}
            <span class="svc-name">${esc(name.slice(0, 6))}</span>
          </button>`;
        }).join('')}</div>`;
    }

    if (aList.length || gList.length) {
      html += `
        <div class="section-title">学工应用目录</div>
        ${fzAll.length > 1 ? `<div class="xg-chips" id="xgAppGroups">${fzAll.map(g =>
          `<button class="xg-chip${g.FZDM === validGroup ? ' on' : ''}" data-fzdm="${esc(g.FZDM)}">${esc(g.FZMC)}</button>`
        ).join('')}</div>` : ''}
        <div class="svc-grid" id="xgAppGrid"></div>`;
    }

    box.innerHTML = html;
    box.querySelector('#xgMoreTz').onclick = () => ctx.switchTab('xgtz');
    box.querySelector('#xgMoreXx').onclick = () => ctx.switchTab('xgxx');

    box.querySelectorAll('[data-tz-idx]').forEach(el => {
      el.onclick = () => {
        const n = nList[+el.dataset.tzIdx];
        if (!n) return;
        const nrlx = String(n.NRLX || '');
        const pcurl = String(pick(n, ['PCURL', 'URL', 'url']));
        const wid = String(pick(n, ['WID', 'GGDM', 'ID']));
        const title = String(pick(n, ['TITLE', 'GGBT', 'TZBT'])) || '公告详情';
        if (nrlx === '2' && pcurl) return routeOrOpen(pcurl, title, ctx);
        if (wid) return openNoticeDetail(wid, ctx, { title, fromCard: true });
        if (pcurl) return routeOrOpen(pcurl, title, ctx);
        ctx.switchTab('xgtz');
      };
    });

    box.querySelectorAll('[data-msg-idx]').forEach(el => {
      el.onclick = () => {
        const m = mList[+el.dataset.msgIdx];
        if (m) openMessageDetail(m, false, ctx, () => paintHubCards(p, ctx, readHubCache() || data));
      };
    });

    const paintApps = list => {
      const g = box.querySelector('#xgAppGrid');
      if (!g) return;
      if (!list.length) {
        g.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:var(--ios-label3);font-size:0.8125rem;padding:8px 0">该分组暂无应用</div>`;
        return;
      }
      g.innerHTML = list.slice(0, 24).map((c, i) => {
        const name = String(pick(c, ['YYMC', 'FWMC', 'MC', 'NAME', 'name'])) || '应用';
        const url = pick(c, ['FWDZ', 'URL', 'url']) || (c.YYID ? '/sys/xggzptapp/modules/pubWork/appShow.do?id=' + c.YYID : '');
        return `
        <button class="svc-item" data-xgurl="${esc(url)}" data-xgname="${esc(name)}">
          ${tile(name, ['#2E6BE8', '#AF52DE', '#F5527B', '#0E9DB8', '#FF9F0A', '#1FA94D'][i % 6])}
          <span class="svc-name">${esc(name.slice(0, 6))}</span>
        </button>`;
      }).join('');
      g.querySelectorAll('[data-xgurl]').forEach(el => {
        el.onclick = () => routeOrOpen(el.dataset.xgurl, el.dataset.xgname, ctx);
      });
    };

    box.querySelectorAll('[data-xgurl]').forEach(el => {
      el.onclick = () => routeOrOpen(el.dataset.xgurl, el.dataset.xgname, ctx);
    });
    paintApps(aList);

    const grpBar = box.querySelector('#xgAppGroups');
    if (grpBar) {
      grpBar.querySelectorAll('[data-fzdm]').forEach(btn => {
        btn.onclick = async () => {
          const fzdm = btn.dataset.fzdm;
          grpBar.querySelectorAll('.xg-chip').forEach(x => x.classList.remove('on'));
          btn.classList.add('on');
          data.activeGroup = fzdm;
          writeHubCache(data);
          if (Array.isArray(appsByGroup[fzdm])) {
            paintApps(appsByGroup[fzdm]);
            return;
          }
          const g = box.querySelector('#xgAppGrid');
          if (g) g.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:var(--ios-label3);font-size:0.8125rem;padding:10px 0">正在切换分组…</div>`;
          try {
            const list = asList(await WebVpn.XG.apps(fzdm, 24, 1));
            appsByGroup[fzdm] = list;
            writeHubCache(data);
            if (box.isConnected && data.activeGroup === fzdm) paintApps(list);
          } catch (e) {
            if (box.isConnected && g && data.activeGroup === fzdm) {
              g.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:var(--ios-label3);font-size:0.8125rem;padding:10px 0">${esc(e.message)}</div>`;
            }
          }
        };
      });
    }
  }

  async function fetchHubCardsOnly(user, photo, prev) {
    const activeGroup = (prev && prev.activeGroup) || 'SCYY';
    const [nRes, mRes, uRes, cRes, gRes, aRes] = await Promise.allSettled([
      WebVpn.XG.notices(),
      WebVpn.XG.messages(),
      XG.unreadMsgNum(),
      WebVpn.XG.cyfw(),
      WebVpn.XG.groups(),
      WebVpn.XG.apps(activeGroup, 20, 1)
    ]);
    const gList = gRes.status === 'fulfilled' ? asList(gRes.value) : (prev ? prev.groups || [] : []);
    const validGroup = (activeGroup === 'SCYY' || gList.some(g => g && g.FZDM === activeGroup)) ? activeGroup : 'SCYY';
    const appsByGroup = {};
    if (aRes.status === 'fulfilled' && validGroup === activeGroup) {
      appsByGroup[validGroup] = asList(aRes.value);
    } else if (prev && prev.appsByGroup && prev.appsByGroup[validGroup]) {
      appsByGroup[validGroup] = prev.appsByGroup[validGroup];
    }
    return {
      uid: currentAccountKey() || String((user && user.userId) || ''),
      ts: Date.now(),
      user,
      photo: photo || '',
      notices: nRes.status === 'fulfilled' ? asList(nRes.value) : (prev ? prev.notices || [] : []),
      messages: mRes.status === 'fulfilled' ? asList(mRes.value) : (prev ? prev.messages || [] : []),
      unread: uRes.status === 'fulfilled' ? +(uRes.value || 0) : (prev ? +(prev.unread || 0) : 0),
      cyfw: cRes.status === 'fulfilled' ? asList(cRes.value) : (prev ? prev.cyfw || [] : []),
      groups: gList,
      appsByGroup,
      activeGroup: validGroup
    };
  }

  function loadHubFresh(prev, opts = {}) {
    if (hubInflight && !opts.force) return hubInflight;
    const task = (async () => {
      const user = await WebVpn.XG.userInfo();
      const photo = await WebVpn.XG.photo(user.userId).catch(() => (prev && prev.photo) || '');
      const fresh = await fetchHubCardsOnly(user, photo, prev);
      writeHubCache(fresh);
      return fresh;
    })();
    hubInflight = task;
    task.finally(() => { if (hubInflight === task) hubInflight = null; });
    return task;
  }

  async function renderHub(p, ctx, opts = {}) {
    lastCtx = ctx;
    const gen = ++hubRenderGen;
    const cached = readHubCache();
    const force = !!opts.force;
    const navBtn = document.getElementById('navXgRefresh');
    const setSpin = on => { if (navBtn && navBtn.isConnected) navBtn.disabled = !!on; };

    /* 1. 命中缓存且非手动强制刷新：立即同步渲染（从子页返回零闪屏、零重复请求） */
    if (cached && !force) {
      if (cached.user && window.XG && XG.seedUser) XG.seedUser(cached.user);
      paintHubShell(p, ctx, cached.user, cached.photo, false);
      paintHubCards(p, ctx, cached);
      const stale = !cached.ts || (Date.now() - cached.ts >= HUB_CACHE_TTL);
      if (stale) {
        loadHubFresh(cached, { silent: true }).then(fresh => {
          if (!fresh || !p.isConnected || gen !== hubRenderGen) return;
          paintHubShell(p, ctx, fresh.user, fresh.photo, false);
          paintHubCards(p, ctx, fresh);
        }).catch(() => {});
      } else if (cached.photoSkipped && !cached.photo && cached.user && cached.user.userId) {
        WebVpn.XG.photo(cached.user.userId).then(ph => {
          delete cached.photoSkipped;
          if (!ph) return;
          cached.photo = ph;
          writeHubCache(cached);
          if (p.isConnected && gen === hubRenderGen) {
            paintHubShell(p, ctx, cached.user, ph, false);
            paintHubCards(p, ctx, cached);
          }
        }).catch(() => {});
      }
      return;
    }

    /* 2. 手动强制刷新且已有缓存：保持现有界面不清空，刷新按钮旋转，完成后平滑替换 */
    if (cached && force) {
      if (!p.querySelector('#xgBuiltinGrid')) {
        paintHubShell(p, ctx, cached.user, cached.photo, false);
        paintHubCards(p, ctx, cached);
      }
      setSpin(true);
      try {
        const fresh = await loadHubFresh(cached, { force: true });
        if (p.isConnected && gen === hubRenderGen && fresh) {
          paintHubShell(p, ctx, fresh.user, fresh.photo, false);
          paintHubCards(p, ctx, fresh);
        }
        if (opts.loud) ctx.toast('已刷新学工桌面');
      } catch (e) {
        if (p.isConnected && gen === hubRenderGen) ctx.toast(e.message || '刷新失败', false);
      } finally {
        setSpin(false);
      }
      return;
    }

    /* 3. 首次冷加载（无缓存）：先出头部与内置服务，再填动态并落盘缓存（中途离开仍保留缓存） */
    p.innerHTML = loadingHtml('正在读取学工信息…', ctx);
    let user = null;
    try {
      user = await WebVpn.XG.userInfo();
      if (user && window.XG && XG.seedUser) XG.seedUser(user);
    } catch (e) {
      if (!p.isConnected || gen !== hubRenderGen) return;
      p.innerHTML = errorHtml(e.message || '学工信息获取失败', 'xgRetryTop', 'xggzptapp', '', ctx);
      p.querySelector('#xgRetryTop').onclick = () => renderHub(p, ctx, { force: true });
      wireOfficialLinks(p, ctx);
      return;
    }
    const photo = await WebVpn.XG.photo(user.userId).catch(() => '');
    if (p.isConnected && gen === hubRenderGen) {
      paintHubShell(p, ctx, user, photo, true);
    }
    const fresh = await fetchHubCardsOnly(user, photo, null);
    writeHubCache(fresh);
    if (!p.isConnected || gen !== hubRenderGen) return;
    paintHubCards(p, ctx, fresh);
  }

  /* 学工平台全局搜索弹层 */
  function openSearchSheet(ctx) {
    let type = '0';
    const sheet = ctx.openSheet(`
      <div class="sheet-title">搜索学工平台</div>
      <div class="xg-search-row" style="margin-top:8px">
        <div class="srch-bar">${ctx.I.search}<input id="xgSrIn" type="search" placeholder="搜索应用、公告、消息或待办"></div>
        <button class="btn primary" id="xgSrGo">搜索</button>
      </div>
      <div class="xg-chips" id="xgSrTabs">
        <button class="xg-chip on" data-t="0">全部</button>
        <button class="xg-chip" data-t="1">应用</button>
        <button class="xg-chip" data-t="3">公告</button>
        <button class="xg-chip" data-t="4">消息</button>
        <button class="xg-chip" data-t="2">待办</button>
      </div>
      <div id="xgSrRes"><div class="empty-hint" style="padding:18px 0">输入关键词开始检索</div></div>`);

    const inp = sheet.querySelector('#xgSrIn');
    const resBox = sheet.querySelector('#xgSrRes');
    setTimeout(() => inp.focus(), 260);

    const run = async () => {
      const kw = inp.value.trim();
      if (!kw) { ctx.toast('请输入关键词', false); return; }
      resBox.innerHTML = `<div class="empty-hint" style="padding:16px 0">正在搜索…</div>`;
      try {
        const d = await XG.platformSearch(kw, type, 1, 15) || {};
        const apps = asList(d.APPINFO);
        const list = type === '1' ? [] :
          type === '2' ? asList(d.DBINFO) :
          type === '3' ? asList(d.TZINFO) :
          type === '4' ? asList(d.XXINFO) : asList(d.OTHERINFO);
        if (!apps.length && !list.length) {
          resBox.innerHTML = `<div class="empty-hint" style="padding:18px 0">未找到相关结果</div>`;
          return;
        }
        let h = '';
        if (apps.length) {
          h += `<div class="section-title" style="margin-top:4px">应用（${apps.length}）</div><div class="group">${apps.map((a, i) => `
            <button class="xg-row clickable" data-sr-app="${i}">
              <div class="xg-row-main"><div class="xg-row-title">${esc(a.YYMC || '应用')}</div></div>
              <span class="chev"></span>
            </button>`).join('')}</div>`;
        }
        if (list.length) {
          h += `<div class="section-title" style="margin-top:8px">资讯与记录（${list.length}）</div><div class="group">${list.map((it, i) => {
            const title = pick(it, ['TITLE', 'GGBT', 'XXZT', 'DBBT', 'BT']) || '条目';
            const tag = it.TYPE === 'GG' ? '公告' : it.TYPE === 'XX' ? '消息' : it.TYPE === 'DB' ? '待办' : '';
            const sub = pick(it, ['PUB_TIME', 'FBSJ', 'FSRQ', 'TIME', 'GGNR']);
            return `
            <button class="xg-row clickable" data-sr-item="${i}">
              <div class="xg-row-main">
                <div class="xg-row-title">${tag ? `<span class="xg-mini-tag">${tag}</span>` : ''}${esc(String(title))}</div>
                ${sub ? `<div class="xg-row-sub">${esc(String(sub).replace(/<[^>]+>/g, '').slice(0, 60))}</div>` : ''}
              </div>
              <span class="chev"></span>
            </button>`;
          }).join('')}</div>`;
        }
        resBox.innerHTML = h;
        resBox.querySelectorAll('[data-sr-app]').forEach(el => {
          el.onclick = () => {
            const a = apps[+el.dataset.srApp];
            const url = a.FWDZ || (a.YYID ? '/sys/xggzptapp/modules/pubWork/appShow.do?id=' + a.YYID : '');
            ctx.closeSheet();
            routeOrOpen(url, a.YYMC, ctx);
          };
        });
        resBox.querySelectorAll('[data-sr-item]').forEach(el => {
          el.onclick = () => {
            const it = list[+el.dataset.srItem];
            if (!it) return;
            const title = pick(it, ['TITLE', 'GGBT', 'XXZT', 'DBBT']);
            if (it.TYPE === 'GG' || type === '3') {
              const wid = pick(it, ['WID', 'GGDM', 'ID']);
              if (String(it.NRLX) === '2' && it.PCURL) { ctx.closeSheet(); routeOrOpen(it.PCURL, title, ctx); return; }
              if (wid) { openNoticeDetail(wid, ctx, { title, fromCard: true }); return; }
            }
            const url = pick(it, ['PCURL', 'URL', 'FWDZ']);
            ctx.closeSheet();
            routeOrOpen(url, title, ctx);
          };
        });
      } catch (e) {
        resBox.innerHTML = `<div class="empty-hint" style="padding:16px 0">${esc(e.message || '搜索失败')}</div>`;
      }
    };

    sheet.querySelector('#xgSrGo').onclick = run;
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
    sheet.querySelectorAll('#xgSrTabs [data-t]').forEach(b => {
      b.onclick = () => {
        sheet.querySelectorAll('#xgSrTabs .xg-chip').forEach(x => x.classList.remove('on'));
        b.classList.add('on');
        type = b.dataset.t;
        if (inp.value.trim()) run();
      };
    });
  }

  /* =========================================================
   * 2. 节假日离返校 (#xgjj)：完整只读 + 登记申请 + 修改 + 撤回 + 延期返校
   * ========================================================= */
  async function renderJj(p, ctx) {
    lastCtx = ctx;
    p.innerHTML = loadingHtml('正在获取节假日离返校数据…', ctx);
    const [idxR, szR, histR] = await Promise.allSettled([
      XG.jjIndexPage(),
      WebVpn.XG.jjSettings(),
      WebVpn.XG.jjHistory()
    ]);
    if (!p.isConnected) return;

    const idx = idxR.status === 'fulfilled' ? idxR.value : null;
    const szList = szR.status === 'fulfilled' ? asList(szR.value) : [];
    const rows = histR.status === 'fulfilled' ? asList(histR.value) : [];
    if (!idx && !szList.length && !rows.length && idxR.status === 'rejected' && szR.status === 'rejected' && histR.status === 'rejected') {
      const msg = (idxR.reason && idxR.reason.message) || (szR.reason && szR.reason.message) || '节假日数据获取失败';
      p.innerHTML = errorHtml(msg, 'jjRetryTop', 'jjrlfxapp', '/register', ctx);
      p.querySelector('#jjRetryTop').onclick = () => renderJj(p, ctx);
      wireOfficialLinks(p, ctx);
      return;
    }

    const cur = (idx && idx.SZOBJ) || szList[0] || null;
    const pageMode = (idx && idx.PAGE) || '';
    const curSq = (idx && idx.SQOBJ) || null;
    const today = ctx.fmtDate(new Date()).replace(/-/g, '');
    const inWindow = !!(cur && cur.DJKSRQ && cur.DJJSRQ &&
      today >= String(cur.DJKSRQ).replace(/-/g, '') && today <= String(cur.DJJSRQ).replace(/-/g, ''));
    const canNewApply = pageMode === 'WDJ' || (!pageMode && inWindow && (!curSq || !curSq.WID));

    let badge = { t: '未开放', cls: 'muted' };
    if (pageMode === 'YDJ') badge = { t: '本期已登记', cls: 'ok' };
    else if (pageMode === 'WXDJ') badge = { t: '无需登记', cls: 'muted' };
    else if (canNewApply || inWindow) badge = { t: '登记开放中', cls: 'ok' };

    let curDetail = null;
    if (pageMode === 'YDJ' && curSq && curSq.WID) {
      try { curDetail = await WebVpn.XG.jjDetail(curSq.WID); } catch (e) { /* 降级点击再查 */ }
    }
    if (!p.isConnected) return;

    const curD = (curDetail && curDetail.DATA) || curSq || null;
    const curSt = curD ? statusJj(curD) : null;

    p.innerHTML = `
      <div class="card xg-hero">
        <div class="xg-hero-top">
          <div class="xg-hero-ico" style="background:linear-gradient(140deg,#FF9F0A,#FF6B22)">${ctx.I.calendar}</div>
          <div class="xg-hero-meta">
            <div class="xg-hero-title">${cur ? esc(cur.JJRMC || cur.JJRDM_DISPLAY || '节假日离返校') : '当前无启用的节假日登记'}</div>
            <div class="xg-hero-sub">${cur && cur.JJRKSRQ ? `假期 ${esc(cur.JJRKSRQ)} ~ ${esc(cur.JJRJSRQ)}` : '关注通知公告以获取下次登记窗口'}</div>
          </div>
          ${cur || pageMode ? `<span class="xg-pill ${badge.cls}">${esc(badge.t)}</span>` : ''}
        </div>
        ${cur && cur.DJKSRQ ? `<div class="xg-hero-foot"><span>登记窗口：${esc(cur.DJKSRQ)} ~ ${esc(cur.DJJSRQ)}</span>${cur.XN ? `<span>${esc(cur.XN)} 学年</span>` : ''}</div>` : ''}
        ${canNewApply ? `<div class="xg-hero-actions"><button class="btn primary" id="jjApplyNow">立即登记离返校</button></div>` : ''}
        ${pageMode === 'YDJ' && curSq && curSq.WID ? `
          <div class="xg-hero-foot">
            <span>当前状态：<b style="color:var(--ios-label)">${esc(curSt ? curSt.t : '已登记')}</b></span>
            ${curD && curD.LXRQ ? `<span>${esc(curD.LXRQ)} ~ ${esc(curD.YJFXRQ || '')}</span>` : ''}
          </div>
          ${curD && curD.SHZT === '0' && curD.SFTH === '1' && curD.THYJ ? `<div class="err-banner" style="margin-top:10px">${ctx.I.warn}<span>退回意见：${esc(curD.THYJ)}</span></div>` : ''}
          <div class="xg-hero-actions">
            <button class="btn primary" id="jjCurDetail">查看详情</button>
            ${curDetail && curDetail.SFKXG ? `<button class="btn ghost" id="jjCurEdit">修改登记</button>` : ''}
            ${curDetail && curDetail.SFKCH ? `<button class="btn ghost" id="jjCurBack">撤回</button>` : ''}
            ${curDetail && curDetail.SFKDJYF ? `<button class="btn ghost" id="jjCurDelay">延期返校</button>` : ''}
          </div>` : ''}
      </div>

      <div class="section-title">我的登记记录（${rows.length}）</div>
      <div id="jjBody">${!rows.length
        ? `<div class="empty-hint" style="padding:18px 0">${ctx.I.doc}<br>还没有登记记录</div>`
        : `<div class="group">${rows.map(x => {
          const st = statusJj(x);
          return `
          <button class="xg-row clickable" data-wid="${esc(x.WID)}">
            <div class="row-icon" style="background:#5856D6;width:34px;height:34px;border-radius:10px;flex:none">${ctx.I.calendar}</div>
            <div class="xg-row-main">
              <div class="xg-row-title">${esc(x.JJRDM_DISPLAY || '节假日')}</div>
              <div class="xg-row-sub">登记于 ${esc(x.DJRQ || '—')}${x.LXRQ ? ` · ${esc(x.LXRQ)}~${esc(x.YJFXRQ || '')}` : ''}</div>
            </div>
            <div class="xg-row-end"><span class="xg-pill ${st.cls}">${esc(st.t)}</span></div>
          </button>`;
        }).join('')}</div>`}</div>
      ${officialFooter('jjrlfxapp', '/register', '在官方节假日页面打开（含留校打印）›')}`;

    wireOfficialLinks(p, ctx);
    const applyBtn = p.querySelector('#jjApplyNow');
    if (applyBtn) applyBtn.onclick = () => openJjFormSheet(ctx, { sz: cur, onDone: () => renderJj(p, ctx) });
    const curDetBtn = p.querySelector('#jjCurDetail');
    if (curDetBtn) curDetBtn.onclick = () => showJjDetail(curSq.WID, ctx, () => renderJj(p, ctx));
    const curEditBtn = p.querySelector('#jjCurEdit');
    if (curEditBtn) curEditBtn.onclick = () => openJjFormSheet(ctx, {
      sz: (curDetail && curDetail.SZOBJ) || cur, existing: curDetail, onDone: () => renderJj(p, ctx)
    });
    const curBackBtn = p.querySelector('#jjCurBack');
    if (curBackBtn) curBackBtn.onclick = () => confirmJjBack(curSq.WID, ctx, () => renderJj(p, ctx));
    const curDelayBtn = p.querySelector('#jjCurDelay');
    if (curDelayBtn) curDelayBtn.onclick = () => openJjDelaySheet(curD, ctx, () => renderJj(p, ctx));

    p.querySelectorAll('#jjBody [data-wid]').forEach(el => {
      el.onclick = () => showJjDetail(el.dataset.wid, ctx, () => renderJj(p, ctx));
    });
  }

  function confirmJjBack(wid, ctx, onDone) {
    ctx.confirmAction('撤回登记申请', '撤回后可以重新修改并提交本次节假日离返校登记。', async () => {
      try {
        await XG.jjBackApply(wid);
        ctx.toast('已撤回申请');
        if (onDone) onDone();
      } catch (e) {
        ctx.toast(e.message || '撤回失败', false);
      }
    });
  }

  async function showJjDetail(wid, ctx, onChanged) {
    ctx.openSheet(`<div class="sheet-title">正在读取登记详情…</div>`);
    let d, audit = [], delay = null;
    try {
      d = await WebVpn.XG.jjDetail(wid);
    } catch (e) {
      ctx.closeSheet();
      ctx.toast(e.message || '详情获取失败', false);
      return;
    }
    const D = d.DATA || {};
    const mx = asList(d.MXDATA);
    const st = statusJj(D);
    const xsbh = (await XG.currentUser()).userId || D.XSBH || '';
    const fjToken = D.FJ || D.SCFJ || D.DZ_FJ || '';
    const [auR, dlR, fjR] = await Promise.allSettled([
      XG.jjAuditLog(wid),
      xsbh && D.DJXN && D.JJRDM ? XG.jjQueryDelay({ xsbh, djxn: D.DJXN, jjrdm: D.JJRDM }) : Promise.resolve(null),
      fjToken ? XG.attachments(fjToken) : Promise.resolve([])
    ]);
    if (auR.status === 'fulfilled') audit = asList(auR.value);
    if (dlR.status === 'fulfilled' && dlR.value && (dlR.value.FXRQ || dlR.value.FXYQYY)) delay = dlR.value;
    const fjList = fjR.status === 'fulfilled' ? asList(fjR.value) : [];

    const sheet = ctx.openSheet(`
      <div class="sheet-title">${esc(D.JJRDM_DISPLAY || '节假日登记详情')}</div>
      <div class="info-rows" style="margin-top:8px">
        <div class="info-row"><span class="ik">审核状态</span><span class="iv"><span class="xg-pill ${st.cls}">${esc(st.t)}</span></span></div>
        <div class="info-row"><span class="ik">登记学年</span><span class="iv">${esc(D.DJXN_DISPLAY || D.DJXN || '—')}</span></div>
        <div class="info-row"><span class="ik">登记日期</span><span class="iv">${esc(D.DJRQ || '—')}</span></div>
        <div class="info-row"><span class="ik">离校日期</span><span class="iv">${esc(D.LXRQ || '—')}</span></div>
        <div class="info-row"><span class="ik">预计返校</span><span class="iv">${esc(D.YJFXRQ || '—')}</span></div>
        <div class="info-row"><span class="ik">紧急联系人</span><span class="iv">${esc(D.JJLXR || '—')}${D.JJLXRDH ? ' ' + esc(D.JJLXRDH) : ''}</span></div>
        ${delay ? `<div class="info-row"><span class="ik">延期返校日期</span><span class="iv">${esc(delay.FXRQ || '—')}</span></div>
          <div class="info-row"><span class="ik">延期原因</span><span class="iv">${esc(delay.FXYQYY || '—')}</span></div>` : ''}
      </div>
      ${D.SFTH === '1' && D.THYJ ? `<div class="err-banner" style="margin-top:10px">${ctx.I.warn}<span>退回意见：${esc(D.THYJ)}</span></div>` : ''}
      ${mx.length ? `<div class="section-title">去向明细（${mx.length}）</div>
        <div style="display:flex;flex-direction:column;gap:8px">${mx.map(m => {
          const isLeave = String(m.JJRQXLX) === '1' || m.JJRQXLX_DISPLAY === '离校';
          return `
          <div class="xg-dir-card">
            <div class="xg-dir-head">
              <span class="xg-dir-title">${esc(m.JJRQXLX_DISPLAY || (isLeave ? '离校' : '留校'))}${m.JJRQX_DISPLAY ? ' · ' + esc(m.JJRQX_DISPLAY) : ''}</span>
              ${m.KSRQ ? `<span class="xg-mini-tag">${esc(m.KSRQ)} ~ ${esc(m.JSRQ || '')}</span>` : ''}
            </div>
            ${m.QTQX ? `<div class="xg-dir-line">其他去向：${esc(m.QTQX)}</div>` : ''}
            ${m.QXDZ_DISPLAY || m.XXDZ ? `<div class="xg-dir-line">去向地址：${esc([m.QXDZ_DISPLAY, m.XXDZ].filter(Boolean).join(' '))}</div>` : ''}
            ${m.DZ_YJDDSJ ? `<div class="xg-dir-line">预计到达：${esc(m.DZ_YJDDSJ)}</div>` : ''}
            ${m.BY1_DISPLAY || m.BY2 ? `<div class="xg-dir-line">离校方式：${esc([m.BY1_DISPLAY || m.BY1, m.BY2].filter(Boolean).join(' · '))}</div>` : ''}
            ${m.LXYY_DISPLAY || m.LXYY ? `<div class="xg-dir-line">留校原因：${esc(m.LXYY_DISPLAY || m.LXYY)}</div>` : ''}
            ${m.BZ ? `<div class="xg-dir-line">备注：${esc(m.BZ)}</div>` : ''}
          </div>`;
        }).join('')}</div>` : ''}
      ${fjList.length ? `<div class="section-title">已上传附件（${fjList.length}）</div>
        <div>${fjList.map((f, i) => `
          <div class="xg-attach-item">
            <span class="xg-attach-name">${esc(f.name || f.fileName || ('附件 ' + (i + 1)))}</span>
            <button type="button" class="text-link" data-jj-fj="${i}" style="margin:0;min-height:30px">查看</button>
          </div>`).join('')}</div>` : ''}
      ${audit.length ? `<div class="section-title">审核流程</div>${renderAuditFlow(audit, D.SHZT)}` :
        (D.SHYJ ? `<div class="section-title">审核流水</div><div class="card" style="padding:12px 14px;font-size:0.78125rem;line-height:1.75;color:var(--ios-label2);white-space:pre-line">${esc(D.SHYJ)}</div>` : '')}
      <div class="xg-hero-actions" style="margin-top:14px">
        ${d.SFKXG ? `<button class="btn primary" id="jjDetEdit">修改登记</button>` : ''}
        ${d.SFKCH ? `<button class="btn destructive" id="jjDetBack" style="margin-bottom:0">撤回</button>` : ''}
        ${d.SFKDJYF ? `<button class="btn ghost" id="jjDetDelay">延期返校</button>` : ''}
      </div>
      <button class="btn ghost" id="jjDetClose" style="margin-top:10px">关闭</button>`);

    sheet.querySelector('#jjDetClose').onclick = ctx.closeSheet;
    sheet.querySelectorAll('[data-jj-fj]').forEach(btn => {
      btn.onclick = () => {
        const f = fjList[+btn.dataset.jjFj];
        if (f && f.fileUrl) ctx.openWebVpnPage(f.name || '附件', XG.toWebVpnPath(f.fileUrl));
      };
    });
    const eBtn = sheet.querySelector('#jjDetEdit');
    if (eBtn) eBtn.onclick = () => openJjFormSheet(ctx, { sz: d.SZOBJ || null, existing: d, onDone: onChanged });
    const bBtn = sheet.querySelector('#jjDetBack');
    if (bBtn) bBtn.onclick = () => confirmJjBack(wid, ctx, onChanged);
    const dBtn = sheet.querySelector('#jjDetDelay');
    if (dBtn) dBtn.onclick = () => openJjDelaySheet(D, ctx, onChanged);
  }

  /* 节假日延期返校登记弹层 */
  async function openJjDelaySheet(applyData, ctx, onDone) {
    const D = applyData || {};
    const xsbh = (await XG.currentUser()).userId || D.XSBH || '';
    const existing = xsbh && D.DJXN && D.JJRDM
      ? await XG.jjQueryDelay({ xsbh, djxn: D.DJXN, jjrdm: D.JJRDM }) : null;

    const sheet = ctx.openSheet(`
      <div class="sheet-title">延期返校登记</div>
      <div class="sheet-sub">${esc(D.JJRDM_DISPLAY || '本次节假日')} · 原预计返校 ${esc(D.YJFXRQ || '—')}</div>
      <div class="xg-form">
        <div class="xg-field">
          <label class="xg-label">延期后返校日期<em>*</em></label>
          <input class="ios-input" id="jjDelayDate" type="date" value="${esc(normYmd((existing && existing.FXRQ) || D.YJFXRQ || ctx.fmtDate(new Date())))}">
        </div>
        <div class="xg-field">
          <label class="xg-label">延期返校原因<em>*</em></label>
          <textarea class="xg-textarea" id="jjDelayReason" placeholder="请如实填写延期返校原因">${esc((existing && existing.FXYQYY) || '')}</textarea>
        </div>
      </div>
      <button class="btn primary" id="jjDelaySubmit" style="margin-top:14px">提交延期登记</button>
      <button class="btn ghost" id="jjDelayCancel" style="margin-top:8px">取消</button>`);

    sheet.querySelector('#jjDelayCancel').onclick = ctx.closeSheet;
    const submitBtn = sheet.querySelector('#jjDelaySubmit');
    submitBtn.onclick = async () => {
      const fxrq = sheet.querySelector('#jjDelayDate').value.trim();
      const reason = sheet.querySelector('#jjDelayReason').value.trim();
      if (!fxrq) return ctx.toast('请选择返校日期', false);
      if (!reason) return ctx.toast('请填写延期原因', false);
      const param = existing && existing.WID
        ? { WID: existing.WID, FXRQ: fxrq, FXYQYY: reason }
        : { XSBH: xsbh, DJXN: D.DJXN, DJRQ: D.DJRQ, JJRDM: D.JJRDM, FXRQ: fxrq, FXYQYY: reason };
      submitBtn.disabled = true;
      try {
        await XG.jjUpdateDelay(param);
        ctx.closeSheet();
        ctx.toast('延期返校登记成功');
        if (onDone) onDone();
      } catch (e) {
        submitBtn.disabled = false;
        ctx.toast(e.message || '提交失败', false);
      }
    };
  }

  /* 节假日离返校原生登记 / 修改表单 */
  async function openJjFormSheet(ctx, { sz, existing, onDone } = {}) {
    ctx.openSheet(`<div class="sheet-title">${existing ? '修改节假日离返校' : '登记节假日离返校'}</div>
      <div class="empty-hint" style="padding:20px 0">正在加载表单配置与字典…</div>`);

    const isEdit = !!(existing && existing.DATA && existing.DATA.WID);
    const D0 = (existing && existing.DATA) || {};
    const szObj = sz || (existing && existing.SZOBJ) || {};
    const xsbh = (await XG.currentUser()).userId || D0.XSBH || '';

    const [metaR, qxLeaveR, jbxxR] = await Promise.allSettled([
      XG.jjFormMeta(),
      XG.jjQxlxInfos('1'),
      xsbh ? XG.jjStudentJbxx(xsbh) : Promise.resolve(null)
    ]);

    const meta = metaR.status === 'fulfilled' ? metaR.value : null;
    const mainCtrls = XG.findModelControls(meta, 'xsdjjjrbddz');
    const dirCtrls = XG.findModelControls(meta, 'xsdjqxmxbd');
    const findCtrl = (list, name) => list.find(c => c && c.name === name) || null;

    const [by1Dict, lxyyDict, qxdzDict, qxlxDict] = await Promise.all([
      XG.codeDict(findCtrl(dirCtrls, 'BY1')?.url),
      XG.codeDict(findCtrl(dirCtrls, 'LXYY')?.url),
      XG.codeDict(findCtrl(dirCtrls, 'QXDZ')?.url),
      XG.codeDict(findCtrl(dirCtrls, 'JJRQXLX')?.url)
    ]);

    const dicts = {
      QXLX: qxlxDict.length ? qxlxDict : JJ_FALLBACK.QXLX,
      QX_LEAVE: (qxLeaveR.status === 'fulfilled' && asList(qxLeaveR.value).length)
        ? asList(qxLeaveR.value).map(x => ({ id: String(x.LXYYDM || x.id || ''), name: String(x.LXYYMC || x.name || '') })).filter(x => x.id)
        : JJ_FALLBACK.QX_LEAVE,
      BY1: by1Dict.length ? by1Dict : JJ_FALLBACK.BY1,
      LXYY: lxyyDict.length ? lxyyDict : JJ_FALLBACK.LXYY,
      QXDZ: qxdzDict
    };
    const jbxx = jbxxR.status === 'fulfilled' ? jbxxR.value : null;
    const homeAddr = (jbxx && (jbxx.JTDZ || jbxx.SYDDM_DISPLAY || jbxx.JGDM_DISPLAY)) || '';

    /* 识别主表附件控件及其他动态表单项（含 * 我已提前将行程告知家长 DZ_XCGZJJ） */
    const knownMain = new Set(['WID', 'JJRDM', 'DJXN', 'DJRQ', 'LXRQ', 'YJFXRQ', 'JJLXR', 'JJLXRDH', 'SHZT', 'FXYQYY', 'FXRQ', 'XSBH', 'DJBH', 'SFTH', 'THYJ', 'SHYJ']);
    const visibleExtras = mainCtrls.filter(c => c && !knownMain.has(c.name) && !c.hidden && c.xtype !== 'static');
    const uploadCtrls = visibleExtras.filter(isUploadCtrl);
    if (!uploadCtrls.length) {
      uploadCtrls.push({ name: 'FJ', caption: '上传附件', xtype: 'cache-upload', required: false });
    }
    const extraCtrls = visibleExtras.filter(c => !isUploadCtrl(c));
    if (!extraCtrls.some(c => c.name === 'DZ_XCGZJJ')) {
      const xc = findCtrl(mainCtrls, 'DZ_XCGZJJ');
      extraCtrls.push(xc
        ? Object.assign({}, xc, { hidden: false })
        : { name: 'DZ_XCGZJJ', caption: '我已提前将行程告知家长', xtype: 'radiolist', required: true });
    }

    /* 为扩展项拉取选项字典（如 DZ_XCGZJJ 单选值、其他下拉项） */
    const extraDicts = {};
    await Promise.all(extraCtrls.map(async c => {
      if (c.url) extraDicts[c.name] = await XG.codeDict(c.url);
    }));

    const uploaders = {};
    uploadCtrls.forEach(c => {
      uploaders[c.name] = createUploadState(c, D0[c.name] || '');
    });

    const state = {
      mxList: isEdit ? asList(existing.MXDATA).map(m => Object.assign({}, m)) : [],
      editingIdx: null, // null=未打开编辑区, -1=新增, >=0=编辑某项
      draft: null,
      main: Object.assign({
        JJLXR: D0.JJLXR || (jbxx && (jbxx.JJLXR || jbxx.FQXM || jbxx.MQXM)) || '',
        JJLXRDH: D0.JJLXRDH || (jbxx && (jbxx.JJLXRDH || jbxx.JTDH || jbxx.SJH)) || ''
      }, D0)
    };

    const optName = (list, id) => {
      const f = list.find(x => String(x.id) === String(id));
      return f ? f.name : '';
    };

    const newDraft = () => ({
      JJRQXLX: '1',
      JJRQXLX_DISPLAY: optName(dicts.QXLX, '1') || '离校',
      KSRQ: normYmd(szObj.JJRKSRQ || ctx.fmtDate(new Date())),
      JSRQ: normYmd(szObj.JJRJSRQ || szObj.JJRKSRQ || ctx.fmtDate(new Date())),
      JJRQX: dicts.QX_LEAVE[0] ? dicts.QX_LEAVE[0].id : '',
      JJRQX_DISPLAY: dicts.QX_LEAVE[0] ? dicts.QX_LEAVE[0].name : '',
      QTQX: '',
      QXDZ: '',
      QXDZ_DISPLAY: '',
      XXDZ: dicts.QX_LEAVE[0] && dicts.QX_LEAVE[0].name === '回家' ? homeAddr : '',
      DZ_YJDDSJ: normYmd(szObj.JJRKSRQ || ctx.fmtDate(new Date())) + ' 18:00',
      BY1: dicts.BY1[0] ? dicts.BY1[0].id : '',
      BY1_DISPLAY: dicts.BY1[0] ? dicts.BY1[0].name : '',
      BY2: '',
      LXYY: dicts.LXYY[0] ? dicts.LXYY[0].id : '',
      LXYY_DISPLAY: dicts.LXYY[0] ? dicts.LXYY[0].name : '',
      BZ: ''
    });

    const sheet = ctx.openSheet(`<div id="jjFormHost"></div>`);
    const host = sheet.querySelector('#jjFormHost');

    const drawForm = () => {
      const d = state.draft;
      const isLeave = d && String(d.JJRQXLX) === '1';
      const isHome = isLeave && d.JJRQX_DISPLAY === '回家';
      const isOtherQx = isLeave && (d.JJRQX === 'LEAVEQXQT' || d.JJRQX === 'STAYQXQT');
      const isOtherStay = d && !isLeave && String(d.LXYY) === '99';

      host.innerHTML = `
        <div class="sheet-title">${isEdit ? '修改节假日离返校' : '登记节假日离返校'}</div>
        <div class="sheet-sub">${esc(szObj.JJRMC || D0.JJRDM_DISPLAY || '当前节假日')}${szObj.JJRKSRQ ? ` · 假期 ${esc(szObj.JJRKSRQ)} ~ ${esc(szObj.JJRJSRQ)}` : ''}${szObj.DJJSRQ ? ` · 截止 ${esc(szObj.DJJSRQ)}` : ''}</div>

        <div class="section-title" style="margin-top:12px">去向明细（${state.mxList.length}）</div>
        <div style="display:flex;flex-direction:column;gap:8px" id="jjMxCards">
          ${state.mxList.map((m, i) => {
            const lv = String(m.JJRQXLX) === '1' || m.JJRQXLX_DISPLAY === '离校';
            return `
            <div class="xg-dir-card">
              <div class="xg-dir-head">
                <span class="xg-dir-title">${esc(m.JJRQXLX_DISPLAY || (lv ? '离校' : '留校'))}${lv && m.JJRQX_DISPLAY ? ' · ' + esc(m.JJRQX_DISPLAY) : ''}</span>
                <div class="xg-dir-ops">
                  <button type="button" data-mx-edit="${i}">编辑</button>
                  <button type="button" class="del" data-mx-del="${i}">删除</button>
                </div>
              </div>
              ${lv ? `
                <div class="xg-dir-line">${esc(m.KSRQ)} 至 ${esc(m.JSRQ)}${m.DZ_YJDDSJ ? ` · 预计到达 ${esc(m.DZ_YJDDSJ)}` : ''}</div>
                ${m.QXDZ_DISPLAY || m.XXDZ ? `<div class="xg-dir-line">地址：${esc([m.QXDZ_DISPLAY, m.XXDZ].filter(Boolean).join(' '))}</div>` : ''}
                ${m.BY1_DISPLAY || m.BY2 ? `<div class="xg-dir-line">方式：${esc([m.BY1_DISPLAY, m.BY2].filter(Boolean).join(' · '))}</div>` : ''}
              ` : `
                <div class="xg-dir-line">留校原因：${esc(m.LXYY_DISPLAY || optName(dicts.LXYY, m.LXYY) || m.LXYY || '留校')}${m.BZ ? ' · ' + esc(m.BZ) : ''}</div>
              `}
            </div>`;
          }).join('')}
        </div>

        ${d ? `
        <div class="xg-dir-editor" style="margin-top:10px" id="jjDirEd">
          <div class="xg-field">
            <label class="xg-label">去向类型<em>*</em></label>
            <select class="xg-select" id="edQxlx">${dicts.QXLX.map(o =>
              `<option value="${esc(o.id)}"${String(d.JJRQXLX) === String(o.id) ? ' selected' : ''}>${esc(o.name)}</option>`
            ).join('')}</select>
          </div>
          ${isLeave ? `
            <div class="xg-field-row">
              <div class="xg-field">
                <label class="xg-label">离校日期<em>*</em></label>
                <input class="ios-input" id="edKsrq" type="date" value="${esc(normYmd(d.KSRQ))}">
              </div>
              <div class="xg-field">
                <label class="xg-label">预计返校日期<em>*</em></label>
                <input class="ios-input" id="edJsrq" type="date" value="${esc(normYmd(d.JSRQ))}">
              </div>
            </div>
            <div class="xg-field">
              <label class="xg-label">节假日去向<em>*</em></label>
              <select class="xg-select" id="edJjrqx">${dicts.QX_LEAVE.map(o =>
                `<option value="${esc(o.id)}"${String(d.JJRQX) === String(o.id) ? ' selected' : ''}>${esc(o.name)}</option>`
              ).join('')}</select>
            </div>
            ${isOtherQx ? `<div class="xg-field">
              <label class="xg-label">其他去向说明<em>*</em></label>
              <input class="ios-input" id="edQtqx" placeholder="请说明具体去向" value="${esc(d.QTQX || '')}">
            </div>` : ''}
            ${!isHome ? `<div class="xg-field">
              <label class="xg-label">去向地区${dicts.QXDZ.length ? '<em>*</em>' : ''}</label>
              <input class="ios-input" id="edQxdzSearch" placeholder="${dicts.QXDZ.length ? '输入省/市/区筛选，或直接选择' : '填写目的地省市区'}" value="${esc(d.QXDZ_DISPLAY || d.QXDZ || '')}">
              ${dicts.QXDZ.length ? `<div class="xg-region-list" id="edQxdzList" style="display:none"></div>` : ''}
            </div>` : ''}
            <div class="xg-field">
              <label class="xg-label">详细地址${isHome || isOtherQx ? '<em>*</em>' : ''}</label>
              <input class="ios-input" id="edXxdz" placeholder="${isHome ? '家庭地址（自动读取，可核对）' : '街道/酒店/目的地详细地址'}" value="${esc(d.XXDZ || '')}">
            </div>
            <div class="xg-field">
              <label class="xg-label">预计到达时间</label>
              <input class="ios-input" id="edYjdd" type="datetime-local" value="${esc(String(d.DZ_YJDDSJ || '').replace(' ', 'T').slice(0, 16))}">
            </div>
            <div class="xg-field-row">
              <div class="xg-field">
                <label class="xg-label">离校方式</label>
                <select class="xg-select" id="edBy1">${dicts.BY1.map(o =>
                  `<option value="${esc(o.id)}"${String(d.BY1) === String(o.id) ? ' selected' : ''}>${esc(o.name)}</option>`
                ).join('')}</select>
              </div>
              <div class="xg-field">
                <label class="xg-label">车次/航班</label>
                <input class="ios-input" id="edBy2" placeholder="如 G1234 / 无" value="${esc(d.BY2 || '')}">
              </div>
            </div>
          ` : `
            <div class="xg-field">
              <label class="xg-label">留校原因<em>*</em></label>
              <select class="xg-select" id="edLxyy">${dicts.LXYY.map(o =>
                `<option value="${esc(o.id)}"${String(d.LXYY) === String(o.id) ? ' selected' : ''}>${esc(o.name)}</option>`
              ).join('')}</select>
            </div>
            ${isOtherStay ? `<div class="xg-field">
              <label class="xg-label">备注说明<em>*</em></label>
              <input class="ios-input" id="edBz" placeholder="请说明留校具体情况" value="${esc(d.BZ || '')}">
            </div>` : ''}
          `}
          <div class="xg-hero-actions" style="margin-top:4px">
            <button type="button" class="btn primary" id="edSaveMx">保存此去向</button>
            <button type="button" class="btn ghost" id="edCancelMx">取消</button>
          </div>
        </div>` : `<button type="button" class="btn ghost" id="jjAddMxBtn" style="margin-top:8px">+ 添加一个去向</button>`}

        <div class="section-title" style="margin-top:14px">联系与其他信息</div>
        <div class="xg-form">
          <div class="xg-field-row">
            <div class="xg-field">
              <label class="xg-label">紧急联系人<em>*</em></label>
              <input class="ios-input" id="jjInLxr" placeholder="家长或亲属姓名" value="${esc(state.main.JJLXR || '')}">
            </div>
            <div class="xg-field">
              <label class="xg-label">联系人电话<em>*</em></label>
              <input class="ios-input" id="jjInDh" type="tel" placeholder="11 位手机号" value="${esc(state.main.JJLXRDH || '')}">
            </div>
          </div>
          ${uploadCtrls.map(c => `
            <div class="xg-field">
              <label class="xg-label">${esc(c.caption || '上传附件')}${c.required ? '<em>*</em>' : ''}</label>
              <div data-jj-upload="${esc(c.name)}"></div>
            </div>`).join('')}
          ${extraCtrls.map(c => {
            const opts = extraDicts[c.name] || [];
            const curVal = String(state.main[c.name] ?? '');
            const xt = String(c.xtype || '').toLowerCase();
            if (xt === 'radiolist' || xt === 'checkboxlist' || xt === 'switcher' || c.name === 'DZ_XCGZJJ') {
              if (opts.length <= 1) {
                const onVal = (opts[0] && opts[0].id) || '1';
                const checked = curVal !== '' && curVal !== '0';
                return `
                <button type="button" class="xg-confirm-row${checked ? ' on' : ''}" role="checkbox" aria-checked="${checked}"
                  data-confirm-field="${esc(c.name)}" data-confirm-val="${esc(onVal)}">
                  <span class="xg-radio-dot"></span>
                  <span class="xg-confirm-text">${c.required ? '<em>*</em>' : ''}${esc(c.caption || c.name)}</span>
                </button>`;
              }
              const selSet = new Set(xt === 'checkboxlist' ? curVal.split(',').filter(Boolean) : [curVal]);
              return `
              <div class="xg-field">
                <label class="xg-label">${esc(c.caption || c.name)}${c.required ? '<em>*</em>' : ''}</label>
                <div class="xg-opt-row">${opts.map(o => `
                  <button type="button" class="xg-chip${selSet.has(String(o.id)) ? ' on' : ''}"
                    data-opt-field="${esc(c.name)}" data-opt-multi="${xt === 'checkboxlist' ? '1' : '0'}" data-opt-val="${esc(o.id)}">${esc(o.name)}</button>`).join('')}
                </div>
              </div>`;
            }
            if (xt === 'select' && opts.length) {
              return `
              <div class="xg-field">
                <label class="xg-label">${esc(c.caption || c.name)}${c.required ? '<em>*</em>' : ''}</label>
                <select class="xg-select" data-extra-field="${esc(c.name)}">
                  <option value="">请选择</option>
                  ${opts.map(o => `<option value="${esc(o.id)}"${curVal === String(o.id) ? ' selected' : ''}>${esc(o.name)}</option>`).join('')}
                </select>
              </div>`;
            }
            if (xt === 'textarea') {
              return `
              <div class="xg-field">
                <label class="xg-label">${esc(c.caption || c.name)}${c.required ? '<em>*</em>' : ''}</label>
                <textarea class="xg-textarea" data-extra-field="${esc(c.name)}" placeholder="请输入${esc(c.caption || c.name)}">${esc(curVal)}</textarea>
              </div>`;
            }
            return `
            <div class="xg-field">
              <label class="xg-label">${esc(c.caption || c.name)}${c.required ? '<em>*</em>' : ''}</label>
              <input class="ios-input" data-extra-field="${esc(c.name)}" placeholder="请输入${esc(c.caption || c.name)}" value="${esc(curVal)}">
            </div>`;
          }).join('')}
        </div>

        <button type="button" class="btn primary" id="jjFormSubmit" style="margin-top:16px">提交登记</button>
        <button type="button" class="btn ghost" id="jjFormCancel" style="margin-top:8px">取消</button>`;

      /* 挂载原生批量上传组件（跨重绘保留已传文件） */
      host.querySelectorAll('[data-jj-upload]').forEach(el => {
        const u = uploaders[el.dataset.jjUpload];
        if (u) renderUploaderInto(el, u, ctx);
      });

      /* 绑定单选确认项与多选/单选胶囊 */
      host.querySelectorAll('[data-confirm-field]').forEach(btn => {
        btn.onclick = () => {
          const name = btn.dataset.confirmField;
          const val = btn.dataset.confirmVal || '1';
          const next = btn.classList.toggle('on');
          btn.setAttribute('aria-checked', String(next));
          state.main[name] = next ? val : '';
        };
      });
      host.querySelectorAll('[data-opt-field]').forEach(btn => {
        btn.onclick = () => {
          const name = btn.dataset.optField;
          const multi = btn.dataset.optMulti === '1';
          const val = btn.dataset.optVal;
          if (multi) {
            btn.classList.toggle('on');
            const vals = Array.from(host.querySelectorAll(`[data-opt-field="${CSS.escape(name)}"].on`)).map(x => x.dataset.optVal);
            state.main[name] = vals.join(',');
          } else {
            host.querySelectorAll(`[data-opt-field="${CSS.escape(name)}"]`).forEach(x => x.classList.remove('on'));
            btn.classList.add('on');
            state.main[name] = val;
          }
        };
      });

      /* 同步主表单输入回 state.main */
      const syncMain = () => {
        state.main.JJLXR = host.querySelector('#jjInLxr').value.trim();
        state.main.JJLXRDH = host.querySelector('#jjInDh').value.trim();
        host.querySelectorAll('[data-extra-field]').forEach(el => {
          state.main[el.dataset.extraField] = el.value.trim();
        });
      };

      const syncDraftFromDom = () => {
        if (!state.draft) return;
        const dd = state.draft;
        const elQxlx = host.querySelector('#edQxlx');
        if (elQxlx) {
          dd.JJRQXLX = elQxlx.value;
          dd.JJRQXLX_DISPLAY = optName(dicts.QXLX, dd.JJRQXLX) || (dd.JJRQXLX === '2' ? '留校' : '离校');
        }
        if (String(dd.JJRQXLX) === '1') {
          const v = id => { const el = host.querySelector('#' + id); return el ? el.value.trim() : ''; };
          dd.KSRQ = v('edKsrq');
          dd.JSRQ = v('edJsrq');
          dd.JJRQX = v('edJjrqx');
          dd.JJRQX_DISPLAY = optName(dicts.QX_LEAVE, dd.JJRQX) || dd.JJRQX_DISPLAY;
          dd.QTQX = v('edQtqx');
          dd.XXDZ = v('edXxdz');
          if (!dicts.QXDZ.length) {
            const qxText = v('edQxdzSearch');
            if (qxText) { dd.QXDZ = qxText; dd.QXDZ_DISPLAY = qxText; }
          }
          const yj = v('edYjdd');
          dd.DZ_YJDDSJ = yj ? yj.replace('T', ' ') : '';
          dd.BY1 = v('edBy1');
          dd.BY1_DISPLAY = optName(dicts.BY1, dd.BY1);
          dd.BY2 = v('edBy2');
          dd.LXYY = ''; dd.LXYY_DISPLAY = ''; dd.BZ = '';
        } else {
          const elLy = host.querySelector('#edLxyy');
          const elBz = host.querySelector('#edBz');
          dd.LXYY = elLy ? elLy.value : '';
          dd.LXYY_DISPLAY = optName(dicts.LXYY, dd.LXYY);
          dd.BZ = elBz ? elBz.value.trim() : '';
          dd.KSRQ = ''; dd.JSRQ = ''; dd.JJRQX = ''; dd.JJRQX_DISPLAY = '';
          dd.QTQX = ''; dd.QXDZ = ''; dd.QXDZ_DISPLAY = ''; dd.XXDZ = '';
          dd.DZ_YJDDSJ = ''; dd.BY1 = ''; dd.BY1_DISPLAY = ''; dd.BY2 = '';
        }
      };

      /* 绑定已添加去向的编辑与删除 */
      host.querySelectorAll('[data-mx-edit]').forEach(b => {
        b.onclick = () => {
          if (state.draft) return ctx.toast('请先保存当前编辑中的去向', false);
          syncMain();
          const i = +b.dataset.mxEdit;
          state.editingIdx = i;
          state.draft = Object.assign(newDraft(), state.mxList[i]);
          drawForm();
        };
      });
      host.querySelectorAll('[data-mx-del]').forEach(b => {
        b.onclick = () => {
          syncMain();
          state.mxList.splice(+b.dataset.mxDel, 1);
          drawForm();
        };
      });

      const addBtn = host.querySelector('#jjAddMxBtn');
      if (addBtn) {
        addBtn.onclick = () => {
          syncMain();
          if (state.mxList.some(m => String(m.JJRQXLX) === '2' || m.JJRQXLX_DISPLAY === '留校')) {
            return ctx.toast('去向类型为留校时只能填写一个去向', false);
          }
          state.editingIdx = -1;
          state.draft = newDraft();
          drawForm();
        };
      }

      if (d) {
        host.querySelector('#edQxlx').onchange = () => {
          syncMain(); syncDraftFromDom();
          if (String(state.draft.JJRQXLX) === '1' && !state.draft.KSRQ) {
            state.draft.KSRQ = normYmd(szObj.JJRKSRQ || ctx.fmtDate(new Date()));
            state.draft.JSRQ = normYmd(szObj.JJRJSRQ || state.draft.KSRQ);
            if (!state.draft.JJRQX && dicts.QX_LEAVE[0]) {
              state.draft.JJRQX = dicts.QX_LEAVE[0].id;
              state.draft.JJRQX_DISPLAY = dicts.QX_LEAVE[0].name;
            }
          }
          drawForm();
        };
        const elQx = host.querySelector('#edJjrqx');
        if (elQx) {
          elQx.onchange = () => {
            syncMain(); syncDraftFromDom();
            if (state.draft.JJRQX_DISPLAY === '回家' && homeAddr && !state.draft.XXDZ) {
              state.draft.XXDZ = homeAddr;
            }
            drawForm();
          };
        }
        const elLy = host.querySelector('#edLxyy');
        if (elLy) elLy.onchange = () => { syncMain(); syncDraftFromDom(); drawForm(); };

        /* 地区树过滤选择 */
        const qxSearch = host.querySelector('#edQxdzSearch');
        const qxList = host.querySelector('#edQxdzList');
        if (qxSearch && qxList && dicts.QXDZ.length) {
          const paintRegions = kw => {
            const q = kw.trim().toLowerCase();
            const matched = dicts.QXDZ.filter(x => !q || x.name.toLowerCase().includes(q)).slice(0, 40);
            if (!matched.length) { qxList.style.display = 'none'; return; }
            qxList.style.display = 'block';
            qxList.innerHTML = matched.map(x =>
              `<button type="button" class="xg-region-item${String(state.draft.QXDZ) === x.id ? ' on' : ''}" data-rid="${esc(x.id)}" data-rname="${esc(x.name)}">${esc(x.name)}</button>`
            ).join('');
            qxList.querySelectorAll('[data-rid]').forEach(btn => {
              btn.onclick = () => {
                state.draft.QXDZ = btn.dataset.rid;
                state.draft.QXDZ_DISPLAY = btn.dataset.rname;
                qxSearch.value = btn.dataset.rname;
                qxList.style.display = 'none';
              };
            });
          };
          qxSearch.onfocus = () => paintRegions(qxSearch.value);
          qxSearch.oninput = () => {
            if (qxSearch.value.trim() !== state.draft.QXDZ_DISPLAY) {
              state.draft.QXDZ = '';
              state.draft.QXDZ_DISPLAY = '';
            }
            paintRegions(qxSearch.value);
          };
        }

        host.querySelector('#edCancelMx').onclick = () => {
          syncMain();
          state.draft = null;
          state.editingIdx = null;
          drawForm();
        };

        host.querySelector('#edSaveMx').onclick = () => {
          syncMain(); syncDraftFromDom();
          const item = Object.assign({}, state.draft);
          const others = state.mxList.filter((_, idx) => idx !== state.editingIdx);
          if (String(item.JJRQXLX) === '2') {
            if (others.length > 0) return ctx.toast('去向类型为留校时只能填写一个去向', false);
            if (!item.LXYY) return ctx.toast('请选择留校原因', false);
            if (String(item.LXYY) === '99' && !item.BZ) return ctx.toast('请填写留校备注说明', false);
          } else {
            if (!item.KSRQ || !item.JSRQ) return ctx.toast('请选择离校日期与预计返校日期', false);
            if (item.JSRQ < item.KSRQ) return ctx.toast('预计返校日期不能早于离校日期', false);
            if (szObj.DJKSRQ && szObj.DJJSRQ) {
              const dk1 = normYmd(szObj.DJKSRQ), dk2 = normYmd(szObj.DJJSRQ);
              if (item.KSRQ < dk1 || item.KSRQ > dk2) return ctx.toast(`离校日期需在 ${dk1} 至 ${dk2} 之间`, false);
              if (item.JSRQ < dk1 || item.JSRQ > dk2) return ctx.toast(`预计返校日期需在 ${dk1} 至 ${dk2} 之间`, false);
            }
            if (item.DZ_YJDDSJ) {
              const ymd = normYmd(item.DZ_YJDDSJ);
              if (ymd < item.KSRQ || ymd > item.JSRQ) return ctx.toast('预计到达时间需在离校与预计返校日期之间', false);
            }
            if (!item.JJRQX) return ctx.toast('请选择节假日去向', false);
            if ((item.JJRQX === 'LEAVEQXQT' || item.JJRQX === 'STAYQXQT') && !item.QTQX) {
              return ctx.toast('请填写其他去向说明', false);
            }
            if (item.JJRQX_DISPLAY !== '回家' && dicts.QXDZ.length && !item.QXDZ) {
              return ctx.toast('请从列表中选择去向地区', false);
            }
          }
          if (state.editingIdx >= 0) state.mxList[state.editingIdx] = item;
          else state.mxList.push(item);
          state.draft = null;
          state.editingIdx = null;
          drawForm();
        };
      }

      host.querySelector('#jjFormCancel').onclick = ctx.closeSheet;
      const subBtn = host.querySelector('#jjFormSubmit');
      subBtn.onclick = async () => {
        syncMain();
        if (state.draft) return ctx.toast('请先点击“保存此去向”', false);
        if (!state.mxList.length) return ctx.toast('请至少添加一个节假日去向', false);
        if (!state.main.JJLXR || !state.main.JJLXRDH) return ctx.toast('请填写紧急联系人及电话', false);
        for (const c of extraCtrls) {
          if (c.required && !state.main[c.name]) {
            const isCheck = /radio|check|switch/i.test(c.xtype || '') || c.name === 'DZ_XCGZJJ';
            return ctx.toast((isCheck ? '请勾选确认「' : '请填写「') + (c.caption || c.name) + '」', false);
          }
        }
        /* 官方顺序校验：多条离校去向日期不可重叠 */
        if (state.mxList.length > 1) {
          for (let i = 0; i < state.mxList.length - 1; i++) {
            if (state.mxList[i].JSRQ >= state.mxList[i + 1].KSRQ) {
              return ctx.toast('前一个去向的返校日期应早于后一个去向的离校日期', false);
            }
          }
        }
        subBtn.disabled = true;
        try {
          for (const c of uploadCtrls) {
            const u = uploaders[c.name];
            const tk = await commitUploadState(u);
            if (c.required && !tk) throw new Error('请上传' + (c.caption || '附件'));
            state.main[c.name] = tk;
          }
          const value = Object.assign({}, state.main, {
            JJRDM: szObj.JJRDM || D0.JJRDM || '',
            DJXN: szObj.XN || D0.DJXN || '',
            LXRQ: state.mxList[0].KSRQ || '',
            YJFXRQ: state.mxList[state.mxList.length - 1].JSRQ || ''
          });
          if (isEdit && D0.WID) value.WID = D0.WID;
          const mxPayload = state.mxList.map(m => ({
            KSRQ: m.KSRQ || '', JSRQ: m.JSRQ || '',
            JJRQXLX: m.JJRQXLX || '', JJRQX: m.JJRQX || '', QTQX: m.QTQX || '',
            QXDZ: m.QXDZ || '', XXDZ: m.XXDZ || '',
            LXYY: m.LXYY || '', BZ: m.BZ || '',
            BY1: m.BY1 || '', BY2: m.BY2 || '', DZ_YJDDSJ: m.DZ_YJDDSJ || ''
          }));

          await XG.jjSaveRegister(value, mxPayload);
          ctx.closeSheet();
          ctx.toast(isEdit ? '离返校登记已更新' : '离返校登记提交成功');
          if (onDone) onDone();
        } catch (e) {
          subBtn.disabled = false;
          ctx.toast(e.message || '提交失败', false);
        }
      };
    };

    /* 新增登记时默认展开第一条去向编辑框，少点一次 */
    if (!state.mxList.length) {
      state.editingIdx = -1;
      state.draft = newDraft();
    }
    drawForm();
  }

  /* =========================================================
   * 3. 通知公告 (#xgtz)：栏目筛选 + 关键词搜索 + 分页 + 正文/附件/已读/已办理
   * ========================================================= */
  async function renderTz(p, ctx) {
    lastCtx = ctx;
    p.innerHTML = loadingHtml('正在获取学工公告…', ctx);

    let columns = [];
    let fallbackQuick = false;
    try {
      const cols = asList(await XG.tzColumns());
      columns = [{ LMDM: 'ALL_LMDM', LMMC: '全部' }].concat(
        cols.filter(c => c && c.LMDM && c.LMDM !== 'ALL_LMDM')
      );
    } catch (e) {
      fallbackQuick = true;
    }
    if (!p.isConnected) return;

    let activeLm = 'ALL_LMDM';
    let keyword = '';
    let pageIndex = 1;
    let total = 0;
    let items = [];

    p.innerHTML = `
      <div class="xg-search-row">
        <div class="srch-bar">${ctx.I.search}<input id="tzSearchIn" type="search" placeholder="搜索公告标题"></div>
        <button class="btn primary" id="tzSearchGo">搜索</button>
      </div>
      ${!fallbackQuick && columns.length > 1 ? `<div class="xg-chips" id="tzCols">${columns.map((c, i) =>
        `<button class="xg-chip${i === 0 ? ' on' : ''}" data-lmdm="${esc(c.LMDM)}">${esc(c.LMMC || c.LMDM)}</button>`
      ).join('')}</div>` : ''}
      <div id="tzListBox">${loadingHtml('正在加载公告列表…', ctx)}</div>
      ${officialFooter('tzggapp', '/ggll', '在官方信息公告页打开 ›')}`;

    wireOfficialLinks(p, ctx);
    const listBox = p.querySelector('#tzListBox');
    const searchIn = p.querySelector('#tzSearchIn');

    const drawList = () => {
      if (!listBox.isConnected) return;
      if (!items.length) {
        listBox.innerHTML = `<div class="empty-hint" style="padding:26px 0">${ctx.I.doc}<br>暂无相关公告</div>`;
        return;
      }
      const hasMore = !fallbackQuick && items.length < total;
      listBox.innerHTML = `
        <div class="group">${items.map((it, i) => {
          const title = String(pick(it, ['GGBT', 'TITLE', 'TZBT'])) || '公告';
          const lm = pick(it, ['LMMC']);
          const dept = pick(it, ['FBBM']);
          const time = String(pick(it, ['FBSJ', 'PUB_TIME'])).slice(0, 16);
          const top = !!it.ZDZT && String(it.ZDZT) !== '0';
          const yd = !!it.SFYD && String(it.SFYD) !== '0';
          const ybl = !!it.SFYBL && String(it.SFYBL) !== '0';
          return `
          <button class="xg-row clickable" data-tz-row="${i}">
            <div class="xg-row-main">
              <div class="xg-row-title">${top ? '<span class="xg-top-tag">置顶</span>' : ''}${esc(title)}</div>
              <div class="xg-row-sub">${esc([dept, time].filter(Boolean).join(' · ') || '—')}</div>
              <div class="xg-row-meta">
                ${lm ? `<span class="xg-mini-tag">${esc(lm)}</span>` : ''}
                ${yd ? `<span class="xg-mini-tag ok">已读</span>` : ''}
                ${ybl ? `<span class="xg-mini-tag ok">已办理</span>` : ''}
              </div>
            </div>
            <span class="chev"></span>
          </button>`;
        }).join('')}</div>
        ${hasMore ? `<button class="btn ghost" id="tzLoadMore" style="margin-top:10px">加载更多（${items.length} / ${total}）</button>` : ''}`;

      listBox.querySelectorAll('[data-tz-row]').forEach(el => {
        el.onclick = () => {
          const it = items[+el.dataset.tzRow];
          if (!it) return;
          const ggdm = String(pick(it, ['GGDM', 'WID', 'ID']));
          const nrlx = String(it.NRLX || '');
          const pcurl = String(pick(it, ['PCURL', 'URL']));
          const title = String(pick(it, ['GGBT', 'TITLE'])) || '公告详情';
          if (nrlx === '2' && pcurl) {
            if (ggdm && !fallbackQuick) XG.tzSaveState(ggdm, '1').catch(() => {});
            routeOrOpen(pcurl, title, ctx);
            return;
          }
          if (!it.SFYD) {
            it.SFYD = 1;
            const meta = el.querySelector('.xg-row-meta');
            if (meta && !meta.textContent.includes('已读')) {
              meta.insertAdjacentHTML('beforeend', '<span class="xg-mini-tag ok">已读</span>');
            }
          }
          openNoticeDetail(ggdm, ctx, {
            title,
            lmdm: activeLm,
            fromCard: fallbackQuick,
            onStateChange: () => loadPage(1, false)
          });
        };
      });
      const moreBtn = listBox.querySelector('#tzLoadMore');
      if (moreBtn) {
        moreBtn.onclick = async () => {
          moreBtn.disabled = true;
          moreBtn.textContent = '加载中…';
          await loadPage(pageIndex + 1, true);
        };
      }
    };

    const loadPage = async (pg, append) => {
      if (!append) listBox.innerHTML = loadingHtml('正在加载公告列表…', ctx);
      try {
        if (fallbackQuick) {
          const raw = asList(await XG.noticeQuickList(1, 30));
          const q = keyword.trim().toLowerCase();
          items = q ? raw.filter(x => String(pick(x, ['TITLE', 'GGBT'])).toLowerCase().includes(q)) : raw;
          total = items.length;
          pageIndex = 1;
        } else {
          const res = await XG.tzList({ lmdm: activeLm, pageIndex: pg, pageSize: 15, keyword });
          pageIndex = pg;
          total = res.total;
          items = append ? items.concat(res.rows) : res.rows;
        }
        drawList();
      } catch (e) {
        if (!listBox.isConnected) return;
        if (!fallbackQuick) {
          /* 若 tzggapp 异常，自动降级尝试桌面通知接口 */
          try {
            const raw = asList(await XG.noticeQuickList(1, 20));
            fallbackQuick = true;
            items = raw;
            total = raw.length;
            drawList();
            return;
          } catch (_) { /* 保持错误提示 */ }
        }
        listBox.innerHTML = errorHtml(e.message || '公告加载失败', 'tzRetryBtn', 'tzggapp', '/ggll', ctx);
        listBox.querySelector('#tzRetryBtn').onclick = () => loadPage(1, false);
        wireOfficialLinks(listBox, ctx);
      }
    };

    p.querySelector('#tzSearchGo').onclick = () => { keyword = searchIn.value.trim(); loadPage(1, false); };
    searchIn.addEventListener('keydown', e => {
      if (e.key === 'Enter') { keyword = searchIn.value.trim(); loadPage(1, false); }
    });
    const colBar = p.querySelector('#tzCols');
    if (colBar) {
      colBar.querySelectorAll('[data-lmdm]').forEach(btn => {
        btn.onclick = () => {
          colBar.querySelectorAll('.xg-chip').forEach(x => x.classList.remove('on'));
          btn.classList.add('on');
          activeLm = btn.dataset.lmdm;
          loadPage(1, false);
        };
      });
    }

    await loadPage(1, false);
    if (pendingNotice && p.isConnected) {
      const id = pendingNotice;
      pendingNotice = null;
      openNoticeDetail(id, ctx, { lmdm: activeLm });
    }
  }

  /* 公告详情弹层（支持 tzggapp 全量详情 + xggzptapp 快速详情 + 附件 + 上下篇 + 已办理） */
  async function openNoticeDetail(ggdm, ctx, opts = {}) {
    if (!ggdm) return;
    ctx.openSheet(`<div class="sheet-title">${esc(opts.title || '公告详情')}</div>
      <div class="empty-hint" style="padding:20px 0">正在读取正文与附件…</div>`);

    let ggData = null, pnData = null, tjData = [], attachItems = [];
    let tzAppUsed = false;

    try {
      if (opts.fromCard) {
        try {
          const quick = await XG.noticeQuickDetail(ggdm);
          if (quick && (quick.CONTENT || quick.TITLE)) ggData = quick;
        } catch (_) { /* 降级查 tzggapp */ }
      }
      if (!ggData) {
        const res = await XG.tzDetail(ggdm, opts.lmdm || 'ALL_LMDM');
        if (res && res.GG_DATA) {
          tzAppUsed = true;
          ggData = res.GG_DATA;
          pnData = res.PN_DATA || null;
          tjData = asList(res.TJ_DATA);
          if (Array.isArray(res.FJ_DATA) && res.FJ_DATA.length) attachItems = res.FJ_DATA;
        } else if (res) {
          ggData = res;
        }
      }
    } catch (e) {
      /* 若 tzggapp 失败再试一次 xggzptapp 快速详情 */
      try {
        ggData = await XG.noticeQuickDetail(ggdm);
      } catch (e2) {
        ctx.closeSheet();
        ctx.toast(e.message || e2.message || '公告详情获取失败', false);
        return;
      }
    }

    if (!ggData) { ctx.closeSheet(); ctx.toast('未找到该公告内容', false); return; }
    if (String(ggData.NRLX) === '2' && ggData.PCURL) {
      ctx.closeSheet();
      routeOrOpen(ggData.PCURL, ggData.GGBT || ggData.TITLE || opts.title, ctx);
      return;
    }

    /* 静默标记已读 */
    XG.tzSaveState(ggdm, '1').catch(() => {});

    /* 附件列表 */
    if (!attachItems.length && ggData.FJ) {
      attachItems = await XG.attachments(ggData.FJ);
    }

    const title = pick(ggData, ['GGBT', 'TITLE']) || opts.title || '公告详情';
    const dept = pick(ggData, ['FBBM', 'FBDW']);
    const time = pick(ggData, ['FBSJ', 'PUB_TIME']);
    const reads = ggData.YDS != null && ggData.YDS !== '' ? '阅读 ' + ggData.YDS : '';
    const bodyHtml = sanitizeHtml(ggData.GGNR || ggData.CONTENT || '');

    const sheet = ctx.openSheet(`
      <div class="sheet-title">${esc(title)}</div>
      <div class="xg-article-meta">
        ${dept ? `<span>发布部门：${esc(dept)}</span>` : ''}
        ${time ? `<span>${esc(time)}</span>` : ''}
        ${reads ? `<span>${esc(reads)}</span>` : ''}
      </div>
      <div class="xg-article" id="tzArticleBody">${bodyHtml}</div>
      ${attachItems.length ? `
        <div class="section-title" style="margin-top:10px">公告附件（${attachItems.length}）</div>
        <div>${attachItems.map((f, i) => `
          <div class="xg-attach-item">
            <span class="xg-attach-name">${esc(f.name || f.fileName || ('附件 ' + (i + 1)))}</span>
            <button type="button" class="text-link" data-fj-idx="${i}" style="margin:0;min-height:30px">下载</button>
          </div>`).join('')}</div>` : ''}
      <div class="xg-hero-actions" style="margin-top:14px">
        <button type="button" class="btn ghost" id="tzMarkHandled">标记已办理</button>
        <button type="button" class="btn ghost" id="tzOpenWeb">官方网页</button>
      </div>
      ${pnData && (pnData.PREGGDM || pnData.NEXTGGDM) ? `
        <div class="group" style="margin-top:12px">
          ${pnData.PREGGDM ? `<button class="xg-row clickable" data-jump-gg="${esc(pnData.PREGGDM)}"><div class="xg-row-main"><div class="xg-row-sub">上一篇</div><div class="xg-row-title">${esc(pnData.PREGGBT_SUB || pnData.PREGGBT || '上一篇公告')}</div></div><span class="chev"></span></button>` : ''}
          ${pnData.NEXTGGDM ? `<button class="xg-row clickable" data-jump-gg="${esc(pnData.NEXTGGDM)}"><div class="xg-row-main"><div class="xg-row-sub">下一篇</div><div class="xg-row-title">${esc(pnData.NEXTGGBT_SUB || pnData.NEXTGGBT || '下一篇公告')}</div></div><span class="chev"></span></button>` : ''}
        </div>` : ''}
      ${tjData.length ? `
        <div class="section-title">相关公告</div>
        <div class="group">${tjData.slice(0, 4).map(t => `
          <button class="xg-row clickable" data-jump-gg="${esc(t.GGDM)}">
            <div class="xg-row-main"><div class="xg-row-title">${esc(t.GGBT || '相关公告')}</div></div>
            <span class="chev"></span>
          </button>`).join('')}</div>` : ''}
      <button type="button" class="btn ghost" id="tzDetClose" style="margin-top:10px">关闭</button>`);

    sheet.querySelector('#tzDetClose').onclick = ctx.closeSheet;
    sheet.querySelector('#tzOpenWeb').onclick = () => {
      ctx.openWebVpnPage(title, XG.officialPath('tzggapp', '/ggll/1/' + encodeURIComponent(ggdm)));
    };
    sheet.querySelector('#tzArticleBody').querySelectorAll('[data-xg-href]').forEach(a => {
      a.onclick = e => {
        e.preventDefault();
        routeOrOpen(a.dataset.xgHref, a.textContent.trim() || '链接', ctx);
      };
    });
    sheet.querySelectorAll('[data-fj-idx]').forEach(btn => {
      btn.onclick = () => {
        const f = attachItems[+btn.dataset.fjIdx];
        if (!f || !f.fileUrl) return ctx.toast('附件链接不可用', false);
        ctx.openWebVpnPage(f.name || '附件下载', XG.toWebVpnPath(f.fileUrl));
      };
    });
    sheet.querySelectorAll('[data-jump-gg]').forEach(btn => {
      btn.onclick = () => openNoticeDetail(btn.dataset.jumpGg, ctx, { lmdm: opts.lmdm, onStateChange: opts.onStateChange });
    });
    sheet.querySelector('#tzMarkHandled').onclick = () => {
      const s2 = ctx.openSheet(`
        <div class="sheet-title">标记公告已办理</div>
        <div class="sheet-sub">${esc(title)}</div>
        <div class="xg-form">
          <div class="xg-field">
            <label class="xg-label">办理说明（可选）</label>
            <textarea class="xg-textarea" id="tzBlsm" placeholder="填写办理情况说明"></textarea>
          </div>
        </div>
        <button class="btn primary" id="tzHandleSubmit" style="margin-top:12px">确认已办理</button>
        <button class="btn ghost" id="tzHandleCancel" style="margin-top:8px">取消</button>`);
      s2.querySelector('#tzHandleCancel').onclick = ctx.closeSheet;
      const okBtn = s2.querySelector('#tzHandleSubmit');
      okBtn.onclick = async () => {
        okBtn.disabled = true;
        try {
          await XG.tzSaveState(ggdm, '2', s2.querySelector('#tzBlsm').value.trim());
          ctx.closeSheet();
          ctx.toast('已标记为已办理');
          if (opts.onStateChange) opts.onStateChange();
        } catch (e) {
          okBtn.disabled = false;
          ctx.toast(e.message || '操作失败', false);
        }
      };
    };
    if (tzAppUsed && opts.onStateChange) {
      /* 列表已读状态随下一次切换刷新，避免在打开阅读时闪动重绘 */
    }
  }

  /* =========================================================
   * 4. 学工消息 (#xgxx)：未读 / 已读切换 + 单条已读 + 全部已读 + 智能跳转
   * ========================================================= */
  async function renderXx(p, ctx) {
    lastCtx = ctx;
    let tab = subState.xgxx || 'unread';
    let pageNum = 1;
    let list = [];
    let unreadNum = 0;
    let hasMore = false;

    p.innerHTML = `
      <div class="seg xg-seg" id="xxSeg">
        <button class="seg-item${tab === 'unread' ? ' active' : ''}" data-value="unread">未读消息</button>
        <button class="seg-item${tab === 'read' ? ' active' : ''}" data-value="read">已读消息</button>
      </div>
      <div id="xxBar" style="display:none;margin-bottom:10px"></div>
      <div id="xxBody">${loadingHtml('正在加载学工消息…', ctx)}</div>
      ${officialFooter('xggzptapp', '', '在官方学工桌面查看 ›')}`;

    wireOfficialLinks(p, ctx);
    const body = p.querySelector('#xxBody');
    const bar = p.querySelector('#xxBar');

    const draw = () => {
      if (!body.isConnected) return;
      if (tab === 'unread' && (unreadNum > 0 || list.length > 0)) {
        bar.style.display = 'flex';
        bar.style.justifyContent = 'space-between';
        bar.style.alignItems = 'center';
        bar.innerHTML = `
          <span style="font-size:0.8125rem;color:var(--ios-label3)">未读 ${unreadNum || list.length} 条</span>
          <button class="text-link" id="xxReadAll" style="margin:0;min-height:30px">全部设为已读</button>`;
        bar.querySelector('#xxReadAll').onclick = () => {
          ctx.confirmAction('全部设为已读', '将当前全部未读学工消息标记为已读？', async () => {
            try {
              await XG.readMsg(null);
              syncHubUnread(null);
              ctx.toast('已全部设为已读');
              load(1, false);
            } catch (e) {
              ctx.toast(e.message || '操作失败', false);
            }
          });
        };
      } else {
        bar.style.display = 'none';
      }

      if (!list.length) {
        body.innerHTML = `<div class="empty-hint" style="padding:28px 0">${ctx.I.message}<br>${tab === 'unread' ? '没有未读消息' : '暂无已读消息'}</div>`;
        return;
      }
      body.innerHTML = `
        <div class="group">${list.map((m, i) => {
          const title = String(pick(m, ['XXZT', 'XXBT', 'TITLE'])) || '消息';
          const sub = [String(pick(m, ['FSRQ', 'XXFSSJ'])).slice(0, 16), pick(m, ['FSRXM'])].filter(Boolean).join(' · ');
          const preview = String(pick(m, ['XXNR', 'CONTENT']) || '').replace(/<[^>]+>/g, '').slice(0, 50);
          return `
          <button class="xg-row clickable" data-xx-i="${i}">
            <div class="row-icon" style="background:${tab === 'unread' ? '#5856D6' : '#8E8E93'};width:34px;height:34px;border-radius:10px;flex:none">${ctx.I.message}</div>
            <div class="xg-row-main">
              <div class="xg-row-title">${esc(title)}</div>
              ${preview ? `<div class="xg-row-sub">${esc(preview)}</div>` : ''}
              ${sub ? `<div class="xg-row-sub">${esc(sub)}</div>` : ''}
            </div>
            <span class="chev"></span>
          </button>`;
        }).join('')}</div>
        ${hasMore ? `<button class="btn ghost" id="xxMore" style="margin-top:10px">加载更多</button>` : ''}`;

      body.querySelectorAll('[data-xx-i]').forEach(el => {
        el.onclick = () => openMessageDetail(list[+el.dataset.xxI], tab === 'read', ctx, () => load(1, false));
      });
      const more = body.querySelector('#xxMore');
      if (more) {
        more.onclick = async () => {
          more.disabled = true;
          more.textContent = '加载中…';
          await load(pageNum + 1, true);
        };
      }
    };

    const load = async (pg, append) => {
      if (!append) body.innerHTML = loadingHtml('正在加载学工消息…', ctx);
      try {
        const [rows, cnt] = await Promise.all([
          XG.msgList(pg, 20, tab === 'read'),
          tab === 'unread' ? XG.unreadMsgNum() : Promise.resolve(unreadNum)
        ]);
        const arr = asList(rows);
        pageNum = pg;
        unreadNum = cnt;
        hasMore = arr.length >= 20;
        list = append ? list.concat(arr) : arr;
        draw();
      } catch (e) {
        if (!body.isConnected) return;
        body.innerHTML = errorHtml(e.message || '消息加载失败', 'xxRetryBtn', 'xggzptapp', '', ctx);
        body.querySelector('#xxRetryBtn').onclick = () => load(1, false);
        wireOfficialLinks(body, ctx);
      }
    };

    ctx.setupSeg(p, (_, val) => {
      tab = val;
      subState.xgxx = val;
      load(1, false);
    });
    load(1, false);
  }

  function openMessageDetail(m, isRead, ctx, onRefresh) {
    const title = String(pick(m, ['XXZT', 'XXBT', 'TITLE'])) || '消息详情';
    const content = String(pick(m, ['XXNR', 'CONTENT']) || '');
    const time = pick(m, ['FSRQ', 'XXFSSJ']);
    const sender = pick(m, ['FSRXM']);
    const pcurl = String(pick(m, ['PCURL', 'URL']));
    const wid = String(pick(m, ['WID', 'ID']));

    const sheet = ctx.openSheet(`
      <div class="sheet-title">${esc(title)}</div>
      <div class="info-rows" style="margin-top:8px">
        ${sender ? `<div class="info-row"><span class="ik">发送人</span><span class="iv">${esc(sender)}</span></div>` : ''}
        ${time ? `<div class="info-row"><span class="ik">时间</span><span class="iv">${esc(time)}</span></div>` : ''}
      </div>
      ${content ? `<div class="card" style="padding:12px 14px;margin-top:10px;font-size:0.875rem;line-height:1.65;color:var(--ios-label);white-space:pre-wrap;overflow-wrap:anywhere">${esc(content.replace(/<[^>]+>/g, ''))}</div>` : ''}
      <div class="xg-hero-actions" style="margin-top:14px">
        ${pcurl ? `<button class="btn primary" id="xxGoBtn">前往查看</button>` : ''}
        ${!isRead && wid ? `<button class="btn ghost" id="xxMarkBtn">标为已读</button>` : ''}
      </div>
      <button class="btn ghost" id="xxCloseBtn" style="margin-top:8px">关闭</button>`);

    sheet.querySelector('#xxCloseBtn').onclick = ctx.closeSheet;
    const markBtn = sheet.querySelector('#xxMarkBtn');
    if (markBtn) {
      markBtn.onclick = async () => {
        markBtn.disabled = true;
        try {
          await XG.readMsg(wid);
          syncHubUnread(wid);
          ctx.closeSheet();
          ctx.toast('已设为已读');
          if (onRefresh) onRefresh();
        } catch (e) {
          markBtn.disabled = false;
          ctx.toast(e.message || '操作失败', false);
        }
      };
    }
    const goBtn = sheet.querySelector('#xxGoBtn');
    if (goBtn) {
      goBtn.onclick = () => {
        if (!isRead && wid) {
          syncHubUnread(wid);
          XG.readMsg(wid).catch(() => {});
        }
        ctx.closeSheet();
        routeOrOpen(pcurl, title, ctx);
      };
    }
  }

  /* =========================================================
   * 5. 学生请假 (#xgqj)：我的请假 / 学风请假 + 额度 + 详情/流程 + 申请/编辑/撤回/删除
   * ========================================================= */
  async function renderQj(p, ctx) {
    lastCtx = ctx;
    let kind = subState.xgqj || 'wdqj';
    p.innerHTML = `
      <div class="seg xg-seg" id="qjSeg">
        <button class="seg-item${kind === 'wdqj' ? ' active' : ''}" data-value="wdqj">我的请假</button>
        <button class="seg-item${kind === 'xfqj' ? ' active' : ''}" data-value="xfqj">学风请假</button>
      </div>
      <div id="qjBody">${loadingHtml('正在加载请假数据…', ctx)}</div>
      ${officialFooter('xsqjapp', '/' + kind, '在官方学生请假页打开 ›')}`;

    wireOfficialLinks(p, ctx);
    const body = p.querySelector('#qjBody');

    const load = async () => {
      body.innerHTML = loadingHtml('正在加载请假数据…', ctx);
      let xsbh;
      try { xsbh = await XG.currentXsbh(); }
      catch (e) {
        if (!body.isConnected) return;
        body.innerHTML = errorHtml(e.message, 'qjRetryBtn', 'xsqjapp', '/' + kind, ctx);
        body.querySelector('#qjRetryBtn').onclick = load;
        wireOfficialLinks(body, ctx);
        return;
      }

      const [daysR, noRemR, listR] = await Promise.allSettled([
        XG.qjAppliedDays(xsbh, kind),
        XG.qjNoRemove(xsbh, kind),
        XG.qjList(xsbh, kind, 1, 30)
      ]);
      if (!body.isConnected) return;
      if (daysR.status === 'rejected' && listR.status === 'rejected') {
        body.innerHTML = errorHtml((daysR.reason && daysR.reason.message) || '请假数据获取失败', 'qjRetryBtn', 'xsqjapp', '/' + kind, ctx);
        body.querySelector('#qjRetryBtn').onclick = load;
        wireOfficialLinks(body, ctx);
        return;
      }

      const days = daysR.status === 'fulfilled' ? daysR.value : null;
      const noRem = noRemR.status === 'fulfilled' ? noRemR.value : null;
      const hasNoRem = !!(noRem && typeof noRem === 'object' && Object.keys(noRem).length > 0);
      const tbl = listR.status === 'fulfilled' ? listR.value : { total: 0, rows: [] };
      const rows = tbl.rows || [];

      body.innerHTML = `
        ${days ? `
          <div class="xg-stats">
            <div class="xg-stat-cell"><small>本学期已请</small><strong>${esc(days.YQJTS ?? 0)} 天</strong></div>
            <div class="xg-stat-cell ok"><small>还可请假</small><strong>${esc(days.KQJTS ?? '—')} 天</strong></div>
            <div class="xg-stat-cell"><small>请假上限</small><strong>${esc(days.ZDQJTS ?? '—')} 天</strong></div>
          </div>` : ''}
        ${days && days.QJSM ? `<div class="xg-hint-box" style="margin-bottom:12px">${esc(days.QJSM)}</div>` : ''}
        ${hasNoRem ? `<div class="err-banner" style="margin-bottom:12px">${ctx.I.warn}<span>当前存在未销假的请假记录，销假前暂不可发起新申请。</span></div>` : ''}
        <button class="btn primary" id="qjNewBtn" style="margin-bottom:14px">${kind === 'xfqj' ? '发起学风请假' : '发起请假申请'}</button>
        <div class="section-title">请假记录（${rows.length}）</div>
        ${!rows.length ? `<div class="empty-hint" style="padding:20px 0">${ctx.I.clock}<br>暂无请假记录</div>` : `
          <div class="group">${rows.map((r, i) => {
            const st = statusQj(r);
            return `
            <button class="xg-row clickable" data-qj-i="${i}">
              <div class="row-icon" style="background:#078579;width:34px;height:34px;border-radius:10px;flex:none">${ctx.I.clock}</div>
              <div class="xg-row-main">
                <div class="xg-row-title">${esc(r.QJLX_DISPLAY || r.QJLX || '请假')} · ${esc(r.QJTS || r.SJQJTS || '—')} 天</div>
                <div class="xg-row-sub">${esc(r.QJKSRQ || '—')}${r.QJJSRQ ? ' ~ ' + esc(r.QJJSRQ) : ''}</div>
              </div>
              <div class="xg-row-end"><span class="xg-pill ${st.cls}">${esc(st.t)}</span></div>
            </button>`;
          }).join('')}</div>`}`;

      body.querySelector('#qjNewBtn').onclick = () => {
        if (days && (days.KQJTS == null || Number(days.KQJTS) <= 0)) {
          return ctx.toast('本学期请假天数已达上限', false);
        }
        if (hasNoRem) return ctx.toast('存在未销假记录，暂不可请假', false);
        openQjFormSheet(ctx, { xsbh, kind, days, onDone: load });
      };
      body.querySelectorAll('[data-qj-i]').forEach(el => {
        el.onclick = () => showQjDetail(rows[+el.dataset.qjI], xsbh, kind, ctx, load);
      });
    };

    ctx.setupSeg(p, (_, val) => {
      kind = val;
      subState.xgqj = val;
      const foot = p.querySelector('[data-xg-official="xsqjapp"]');
      if (foot) foot.dataset.xgHash = '/' + kind;
      load();
    });
    load();
  }

  async function showQjDetail(row, xsbh, kind, ctx, onDone) {
    ctx.openSheet(`<div class="sheet-title">正在读取请假详情…</div>`);
    const sqbh = row.SQBH;
    const [detR, datesR, flowR, nextR] = await Promise.allSettled([
      XG.qjDetail(sqbh, kind),
      XG.qjDates(sqbh, kind),
      XG.qjStateInfo({ SQBH: sqbh, QJTS: row.QJTS, QJLX: row.QJLX, BEGINDATE: row.QJKSRQ, XSBH: xsbh, SJQJTS: row.SJQJTS }, kind),
      (Number(row.SHZT) > 0 && Number(row.SHZT) < 99)
        ? XG.qjNextState({ QJLX: row.QJLX, QJTS: row.QJTS, BEGINDATE: row.QJKSRQ, XSBH: xsbh, SJQJTS: row.SJQJTS }, kind)
        : Promise.resolve(null)
    ]);
    const D = Object.assign({}, row, detR.status === 'fulfilled' && detR.value ? detR.value : {});
    const dates = datesR.status === 'fulfilled' ? asList(datesR.value) : [];
    const flow = flowR.status === 'fulfilled' ? asList(flowR.value) : [];
    const nextSt = nextR.status === 'fulfilled' ? nextR.value : null;
    const st = statusQj(D);

    const canEdit = String(D.THZT) === '1' || Number(D.SHZT) === 0;
    const canDel = Number(D.SHZT) === 0 && String(D.THZT) !== '1';
    const canBack = Number(D.SHZT) > 0 && Number(D.SHZT) < 99 && nextSt && String(nextSt.SHZT) === String(D.SHZT);

    const sheet = ctx.openSheet(`
      <div class="sheet-title">${esc(D.QJLX_DISPLAY || D.QJLX || '请假详情')}</div>
      <div class="info-rows" style="margin-top:8px">
        <div class="info-row"><span class="ik">状态</span><span class="iv"><span class="xg-pill ${st.cls}">${esc(st.t)}</span></span></div>
        <div class="info-row"><span class="ik">申请编号</span><span class="iv mono">${esc(sqbh || '—')}</span></div>
        <div class="info-row"><span class="ik">请假时间</span><span class="iv">${esc(D.DZQJKSSJ || D.QJKSRQ || '—')} ~ ${esc(D.DZQJJSSJ || D.QJJSRQ || '—')}</span></div>
        <div class="info-row"><span class="ik">请假天数</span><span class="iv">${esc(D.QJTS || D.SJQJTS || '—')} 天</span></div>
        ${D.SFQWWD != null && D.SFQWWD !== '' ? `<div class="info-row"><span class="ik">前往外地</span><span class="iv">${String(D.SFQWWD) === '1' ? '是' : '否'}${D.CZCC ? ' · ' + esc(D.CZCC) : ''}</span></div>` : ''}
        ${D.DZ_QWDZ ? `<div class="info-row"><span class="ik">去往地址</span><span class="iv">${esc(D.DZ_QWDZ)}</span></div>` : ''}
        ${D.QJSY || D.QJYY ? `<div class="info-row"><span class="ik">请假事由</span><span class="iv">${esc(D.QJSY || D.QJYY)}</span></div>` : ''}
      </div>
      ${dates.length ? `<div class="section-title">请假日期明细（${dates.length}）</div>
        <div class="xg-chips">${dates.map(x => `<span class="xg-mini-tag">${esc(x.QJRQ || x)}</span>`).join('')}</div>` : ''}
      ${flow.length ? `<div class="section-title">审核流程</div>${renderAuditFlow(flow, D.SHZT)}` : ''}
      <div class="xg-hero-actions" style="margin-top:14px">
        ${canEdit ? `<button class="btn primary" id="qjDetEdit">编辑</button>` : ''}
        ${canBack ? `<button class="btn destructive" id="qjDetBack" style="margin-bottom:0">撤回</button>` : ''}
        ${canDel ? `<button class="btn destructive" id="qjDetDel" style="margin-bottom:0">删除</button>` : ''}
      </div>
      <button class="btn ghost" id="qjDetClose" style="margin-top:8px">关闭</button>`);

    sheet.querySelector('#qjDetClose').onclick = ctx.closeSheet;
    const eBtn = sheet.querySelector('#qjDetEdit');
    if (eBtn) eBtn.onclick = () => openQjFormSheet(ctx, { xsbh, kind, existing: D, onDone });
    const bBtn = sheet.querySelector('#qjDetBack');
    if (bBtn) bBtn.onclick = () => ctx.confirmAction('撤回请假申请', '确认撤回本条请假记录？', async () => {
      try { await XG.qjBack(sqbh, kind); ctx.toast('已撤回请假'); if (onDone) onDone(); }
      catch (e) { ctx.toast(e.message || '撤回失败', false); }
    });
    const dBtn = sheet.querySelector('#qjDetDel');
    if (dBtn) dBtn.onclick = () => ctx.confirmAction('删除请假草稿', '删除后不可恢复，确认删除？', async () => {
      try { await XG.qjDelete(sqbh, kind); ctx.toast('已删除'); if (onDone) onDone(); }
      catch (e) { ctx.toast(e.message || '删除失败', false); }
    });
  }

  async function openQjFormSheet(ctx, { xsbh, kind, days, existing, onDone }) {
    const isEdit = !!(existing && existing.SQBH);
    ctx.openSheet(`<div class="sheet-title">${isEdit ? '编辑请假' : '发起请假申请'}</div>
      <div class="empty-hint" style="padding:18px 0">正在加载请假类型…</div>`);

    const [typesR, baseR] = await Promise.allSettled([
      XG.qjLeaveTypes(xsbh, kind),
      XG.qjStudentBase(xsbh, kind)
    ]);
    const types = typesR.status === 'fulfilled' ? asList(typesR.value) : [];
    const base = baseR.status === 'fulfilled' ? baseR.value : null;
    const isPostgrad = base && String(base.XSLBDM) === '2';

    if (!types.length) {
      ctx.closeSheet();
      ctx.toast('当前未配置可用请假类型', false);
      return;
    }

    const today = ctx.fmtDate(new Date());
    const initType = (existing && existing.QJLX) || types[0].LXDM;
    const sheet = ctx.openSheet(`
      <div class="sheet-title">${isEdit ? '编辑请假申请' : (kind === 'xfqj' ? '学风请假申请' : '发起请假申请')}</div>
      ${days ? `<div class="sheet-sub">本学期已请 ${esc(days.YQJTS ?? 0)} 天 · 还可请 ${esc(days.KQJTS ?? '—')} 天</div>` : ''}
      <div class="xg-form">
        <div class="xg-field">
          <label class="xg-label">请假类型<em>*</em></label>
          <select class="xg-select" id="qjType">${types.map(t =>
            `<option value="${esc(t.LXDM)}"${String(t.LXDM) === String(initType) ? ' selected' : ''}>${esc(t.LXMC || t.LXDM)}</option>`
          ).join('')}</select>
        </div>
        <div id="qjTypeHint"></div>
        <div class="xg-field-row">
          <div class="xg-field">
            <label class="xg-label">开始日期<em>*</em></label>
            <input class="ios-input" id="qjStart" type="date" value="${esc(normYmd((existing && (existing.DZQJKSSJ || existing.QJKSRQ)) || today))}">
          </div>
          <div class="xg-field">
            <label class="xg-label">结束日期<em>*</em></label>
            <input class="ios-input" id="qjEnd" type="date" value="${esc(normYmd((existing && (existing.DZQJJSSJ || existing.QJJSRQ)) || today))}">
          </div>
        </div>
        <div class="info-rows"><div class="info-row"><span class="ik">计算请假天数</span><span class="iv" id="qjDaysOut">1 天</span></div></div>
        ${isPostgrad ? `
          <div class="xg-field">
            <label class="xg-label">外出去往地址</label>
            <input class="ios-input" id="qjPgAddr" placeholder="填写去往地点" value="${esc((existing && existing.DZ_QWDZ) || '')}">
          </div>
        ` : `
          <div class="xg-field-row">
            <div class="xg-field">
              <label class="xg-label">是否前往外地</label>
              <select class="xg-select" id="qjOut">
                <option value="0"${String(existing && existing.SFQWWD) !== '1' ? ' selected' : ''}>否（合肥市内）</option>
                <option value="1"${String(existing && existing.SFQWWD) === '1' ? ' selected' : ''}>是（离肥外地）</option>
              </select>
            </div>
            <div class="xg-field" id="qjCcWrap" style="${String(existing && existing.SFQWWD) === '1' ? '' : 'display:none'}">
              <label class="xg-label">车次/航班</label>
              <input class="ios-input" id="qjCc" placeholder="如 G1234" value="${esc((existing && existing.CZCC) || '')}">
            </div>
          </div>`}
        <div class="xg-field">
          <label class="xg-label">请假事由<em>*</em></label>
          <textarea class="xg-textarea" id="qjReason" placeholder="请详细说明请假原因">${esc((existing && (existing.QJSY || existing.QJYY)) || '')}</textarea>
        </div>
        <div class="xg-field" id="qjAttachWrap" style="display:none">
          <label class="xg-label">证明材料附件</label>
          <div id="qjAttachMount"></div>
        </div>
      </div>
      <button class="btn primary" id="qjSubmit" style="margin-top:14px">提交请假</button>
      <button class="btn ghost" id="qjCancel" style="margin-top:8px">取消</button>`);

    const typeSel = sheet.querySelector('#qjType');
    const hintBox = sheet.querySelector('#qjTypeHint');
    const sIn = sheet.querySelector('#qjStart');
    const eIn = sheet.querySelector('#qjEnd');
    const dOut = sheet.querySelector('#qjDaysOut');
    const outSel = sheet.querySelector('#qjOut');
    const ccWrap = sheet.querySelector('#qjCcWrap');
    const attachWrap = sheet.querySelector('#qjAttachWrap');
    const attachMount = sheet.querySelector('#qjAttachMount');
    const qjUploader = createUploadState(
      { name: 'ZMCL', caption: '证明材料', xtype: 'uploadfile', required: false },
      (existing && existing.ZMCL) || '',
      { paramName: 'bhFile', autoSave: false }
    );
    renderUploaderInto(attachMount, qjUploader, ctx);

    let curTypeObj = types.find(t => String(t.LXDM) === String(typeSel.value)) || types[0];
    let occupyDays = true;

    const refreshType = async () => {
      curTypeObj = types.find(t => String(t.LXDM) === String(typeSel.value)) || types[0];
      let h = '';
      if (curTypeObj.SQSM) h += `<div class="xg-hint-box">${esc(curTypeObj.SQSM)}</div>`;
      hintBox.innerHTML = h;
      attachWrap.style.display = String(curTypeObj.SFSCCL) === '1' ? '' : 'none';
      try {
        const info = await XG.qjTypeInfo(curTypeObj.LXDM, kind);
        occupyDays = !(info && String(info.DZ_SFZY) === '0');
      } catch (_) { occupyDays = true; }
    };

    const recalc = () => {
      const ds = dateRangeDays(sIn.value, eIn.value);
      dOut.textContent = ds.length ? ds.length + ' 天' : '日期无效';
      return ds;
    };

    typeSel.onchange = refreshType;
    sIn.onchange = recalc;
    eIn.onchange = recalc;
    if (outSel && ccWrap) outSel.onchange = () => { ccWrap.style.display = outSel.value === '1' ? '' : 'none'; };
    refreshType();
    recalc();

    sheet.querySelector('#qjCancel').onclick = ctx.closeSheet;
    const subBtn = sheet.querySelector('#qjSubmit');
    subBtn.onclick = async () => {
      const ds = recalc();
      if (!ds.length) return ctx.toast('开始日期不能晚于结束日期', false);
      const reason = sheet.querySelector('#qjReason').value.trim();
      if (!reason) return ctx.toast('请填写请假事由', false);
      if (occupyDays && days && days.KQJTS != null && ds.length > Number(days.KQJTS)) {
        return ctx.toast('请假天数超出本学期剩余额度', false);
      }
      subBtn.disabled = true;
      try {
        const chk = await XG.qjCheckDate(ds, xsbh, kind);
        if (chk && String(chk.FLAG) === '0') throw new Error('当前无请假权限');
        if (chk && chk.XSBH) throw new Error('所选日期中存在已请假日期，请核对');
        const flow = await XG.qjCaseByType({
          BEGINDATE: ds[0], QJLX: curTypeObj.LXDM, QJTS: ds.length, XSBH: xsbh, QJRQ: ds.join(',')
        }, kind);
        if (!flow) throw new Error('该请假天数未匹配到审核流程，请调整天数或联系辅导员');

        const zmclToken = String(curTypeObj.SFSCCL) === '1'
          ? await commitUploadState(qjUploader) : ((existing && existing.ZMCL) || '');
        const payload = Object.assign(isEdit ? { SQBH: existing.SQBH } : {}, {
          XSBH: xsbh,
          QJLX: curTypeObj.LXDM,
          QJKSRQ: sIn.value,
          QJJSRQ: eIn.value,
          QJTS: ds.length,
          QJRQ: ds.join(','),
          BEGINDATE: ds[0],
          QJSY: reason,
          ZMCL: zmclToken
        });
        if (isPostgrad) {
          payload.DZ_QWDZ = sheet.querySelector('#qjPgAddr').value.trim();
        } else {
          payload.SFQWWD = outSel ? outSel.value : '0';
          payload.CZCC = payload.SFQWWD === '1' ? sheet.querySelector('#qjCc').value.trim() : '';
        }
        await XG.qjSave(payload, isEdit, kind);
        ctx.closeSheet();
        ctx.toast(isEdit ? '请假申请已更新' : '请假申请已提交');
        if (onDone) onDone();
      } catch (e) {
        subBtn.disabled = false;
        ctx.toast(e.message || '请假提交失败', false);
      }
    };
  }

  /* =========================================================
   * 6. 宿舍住宿 (#xgzs)
   * ========================================================= */
  async function renderZs(p, ctx) {
    lastCtx = ctx;
    p.innerHTML = loadingHtml('正在获取住宿信息…', ctx);
    const [addrR, infoR, recR, appR] = await Promise.allSettled([
      XG.zsAddress(), XG.zsDormInfo(), XG.zsDormRecord(), XG.zsApplyList()
    ]);
    if (!p.isConnected) return;
    if (addrR.status === 'rejected' && infoR.status === 'rejected' && appR.status === 'rejected') {
      p.innerHTML = errorHtml((addrR.reason && addrR.reason.message) || '住宿信息获取失败', 'zsRetryBtn', 'xszsapp', '/xsDormApply', ctx);
      p.querySelector('#zsRetryBtn').onclick = () => renderZs(p, ctx);
      wireOfficialLinks(p, ctx);
      return;
    }

    const addrArr = addrR.status === 'fulfilled' ? asList(addrR.value) : [];
    const addr = (addrArr[0] && addrArr[0].ZSDZ) || (addrR.value && addrR.value.ZSDZ) || '';
    const infoArr = infoR.status === 'fulfilled' ? asList(infoR.value) : [];
    const info = infoArr[0] || {};
    const recArr = recR.status === 'fulfilled' ? asList(recR.value) : [];
    const rec = recArr[0] || {};
    const applies = appR.status === 'fulfilled' ? asList(appR.value) : [];

    p.innerHTML = `
      <div class="card xg-hero">
        <div class="xg-hero-top">
          <div class="xg-hero-ico" style="background:linear-gradient(140deg,#2479ae,#3866db)">${ctx.I.home}</div>
          <div class="xg-hero-meta">
            <div class="xg-hero-title">${esc(addr || (info.SSLDM_DISPLAY ? `${info.SSLDM_DISPLAY} ${info.FJH || ''}室` : '暂无住宿分配信息'))}</div>
            <div class="xg-hero-sub">${esc([info.SSLDM_DISPLAY, info.FJH ? info.FJH + '室' : '', info.CWH ? info.CWH + '号床' : ''].filter(Boolean).join(' · ') || '当前住宿概况')}</div>
          </div>
          ${info.FJH ? `<span class="xg-pill ok">在住</span>` : ''}
        </div>
        ${rec.RZRQ ? `<div class="xg-hero-foot"><span>入住日期：${esc(rec.RZRQ)}</span></div>` : ''}
      </div>

      ${info.FJH || addr ? `
        <div class="info-rows" style="margin-bottom:14px">
          ${addr ? `<div class="info-row"><span class="ik">完整住址</span><span class="iv">${esc(addr)}</span></div>` : ''}
          ${info.SSLDM_DISPLAY ? `<div class="info-row"><span class="ik">宿舍楼栋</span><span class="iv">${esc(info.SSLDM_DISPLAY)}</span></div>` : ''}
          ${info.FJH ? `<div class="info-row"><span class="ik">房间 / 床位</span><span class="iv">${esc(info.FJH)} 室${info.CWH ? ' · ' + esc(info.CWH) + ' 号床' : ''}</span></div>` : ''}
          ${rec.RZRQ ? `<div class="info-row"><span class="ik">入住时间</span><span class="iv">${esc(rec.RZRQ)}</span></div>` : ''}
        </div>` : ''}

      <div class="section-title">住宿/调宿申请记录（${applies.length}）</div>
      ${!applies.length ? `<div class="empty-hint" style="padding:18px 0">${ctx.I.doc}<br>暂无住宿申请记录</div>` : `
        <div class="group">${applies.map((a, i) => {
          const st = statusQj(a);
          return `
          <button class="xg-row clickable" data-zs-i="${i}">
            <div class="xg-row-main">
              <div class="xg-row-title">${esc(a.SQLB_DISPLAY || a.SQLBMC || '住宿申请')}</div>
              <div class="xg-row-sub">${esc(pick(a, ['SQRQ', 'CJSJ', 'YJRZRQ']) || '—')}</div>
            </div>
            <div class="xg-row-end"><span class="xg-pill ${st.cls}">${esc(st.t)}</span></div>
          </button>`;
        }).join('')}</div>`}
      ${officialFooter('xszsapp', '/xsDormApply', '前往官方宿舍申办页发起调宿/退宿 ›')}`;

    wireOfficialLinks(p, ctx);
    p.querySelectorAll('[data-zs-i]').forEach(el => {
      el.onclick = () => showZsDetail(applies[+el.dataset.zsI], ctx, () => renderZs(p, ctx));
    });
  }

  async function showZsDetail(item, ctx, onDone) {
    ctx.openSheet(`<div class="sheet-title">正在读取住宿申请详情…</div>`);
    const wid = item.WID;
    let det = item, flow = [];
    try {
      const res = await XG.zsApplyDetail(wid);
      const arr = asList(res);
      det = arr[0] || (res && typeof res === 'object' ? res : item);
      if (det.SQBM) {
        flow = asList(await XG.zsAuditLog(det.SQBM, (det.SQLB || '') + '_' + (det.XSLBDM || '')));
      }
    } catch (_) { /* 使用列表行兜底 */ }
    const st = statusQj(det);
    const sheet = ctx.openSheet(`
      <div class="sheet-title">${esc(det.SQLB_DISPLAY || '住宿申请详情')}</div>
      <div class="info-rows" style="margin-top:8px">
        <div class="info-row"><span class="ik">状态</span><span class="iv"><span class="xg-pill ${st.cls}">${esc(st.t)}</span></span></div>
        ${det.SQRQ ? `<div class="info-row"><span class="ik">申请日期</span><span class="iv">${esc(det.SQRQ)}</span></div>` : ''}
        ${det.DDYY_DISPLAY || det.DDYY ? `<div class="info-row"><span class="ik">申请原因</span><span class="iv">${esc(det.DDYY_DISPLAY || det.DDYY)}</span></div>` : ''}
        ${det.SQZSDXXDZ ? `<div class="info-row"><span class="ik">校外住址</span><span class="iv">${esc(det.SQZSDXXDZ)}</span></div>` : ''}
      </div>
      ${flow.length ? `<div class="section-title">审核流程</div>${renderAuditFlow(flow, det.SHZT)}` : ''}
      ${String(item.SFKCH || det.SFKCH) === '1' ? `<button class="btn destructive" id="zsRecallBtn" style="margin-top:12px">撤回申请</button>` : ''}
      <button class="btn ghost" id="zsDetClose" style="margin-top:8px">关闭</button>`);
    sheet.querySelector('#zsDetClose').onclick = ctx.closeSheet;
    const rb = sheet.querySelector('#zsRecallBtn');
    if (rb) rb.onclick = () => ctx.confirmAction('撤回住宿申请', '确认撤回该住宿申请？', async () => {
      try { await XG.zsRecall(wid); ctx.toast('已撤回'); if (onDone) onDone(); }
      catch (e) { ctx.toast(e.message || '撤回失败', false); }
    });
  }

  /* =========================================================
   * 7. 综合测评 (#xgzc)：我的测评 + 雷达指标对比 + 审核日志 + 测评公示
   * ========================================================= */
  async function renderZc(p, ctx) {
    lastCtx = ctx;
    let tab = subState.xgzc || 'cpsq';
    p.innerHTML = `
      <div class="seg xg-seg" id="zcSeg">
        <button class="seg-item${tab === 'cpsq' ? ' active' : ''}" data-value="cpsq">我的测评</button>
        <button class="seg-item${tab === 'cpgs' ? ' active' : ''}" data-value="cpgs">测评公示</button>
      </div>
      <div id="zcBody">${loadingHtml('正在加载综合测评…', ctx)}</div>
      ${officialFooter('zhcptybbapp', '/' + tab, '前往官方综合测评页填报自评 ›')}`;

    wireOfficialLinks(p, ctx);
    const body = p.querySelector('#zcBody');
    let initCache = null;

    const load = async () => {
      body.innerHTML = loadingHtml('正在加载综合测评…', ctx);
      if (!initCache) {
        try { initCache = await XG.zcInit(); }
        catch (e) {
          if (!body.isConnected) return;
          body.innerHTML = errorHtml(e.message || '综合测评初始化失败', 'zcRetryBtn', 'zhcptybbapp', '/' + tab, ctx);
          body.querySelector('#zcRetryBtn').onclick = load;
          wireOfficialLinks(body, ctx);
          return;
        }
      }
      if (!body.isConnected) return;
      const sz = (initCache && initCache.ZHCP_SZ) || {};
      const stu = (initCache && initCache.STUDENT_INFO) || {};

      if (tab === 'cpgs') {
        const pub = await XG.zcPublicity(sz.PCDM, 1, 30);
        if (!body.isConnected) return;
        const rows = pub.rows || [];
        body.innerHTML = `
          ${sz.ZBKMC ? `<div class="xg-hint-box" style="margin-bottom:12px">当前批次：${esc(sz.ZBKMC)}</div>` : ''}
          ${!rows.length ? `<div class="empty-hint" style="padding:26px 0">${ctx.I.doc}<br>当前暂无公示名单</div>` : `
            <div class="group">${rows.map(r => `
              <div class="xg-row">
                <div class="xg-row-main">
                  <div class="xg-row-title">${esc(pick(r, ['XM', 'XSMC', 'TITLE']) || '学生')}</div>
                  <div class="xg-row-sub">${esc([r.XH, r.BJMC || r.BJDM_DISPLAY, r.ZDF != null ? '总分 ' + r.ZDF : ''].filter(Boolean).join(' · '))}</div>
                </div>
                ${r.PM != null ? `<div class="xg-row-end"><span class="xg-pill">第 ${esc(r.PM)} 名</span></div>` : ''}
              </div>`).join('')}</div>`}`;
        return;
      }

      const [procR, radarR, resR, tjR] = await Promise.allSettled([
        sz.PCDM ? XG.zcProcess({ cpxn: sz.CPXN, cpxq: sz.CPXQ, bjdm: stu.BJDM, pcdm: sz.PCDM }) : Promise.resolve(null),
        sz.CPXN ? XG.zcRadar({ cpxn: sz.CPXN, cpxq: sz.CPXQ }) : Promise.resolve([]),
        sz.CPXN ? XG.zcResults({ cpxn: sz.CPXN, cpxq: sz.CPXQ }) : Promise.resolve(null),
        XG.zcTjxx()
      ]);
      if (!body.isConnected) return;

      const proc = procR.status === 'fulfilled' ? procR.value : null;
      const pr = (proc && proc.PERSONAL_RESULT) || {};
      const radar = radarR.status === 'fulfilled' ? asList(radarR.value) : [];
      const resObj = resR.status === 'fulfilled' ? resR.value : null;
      const tj = tjR.status === 'fulfilled' ? tjR.value : null;
      const logs = pr.WID ? (await XG.zcAuditLog(pr.WID)).rows : [];
      if (!body.isConnected) return;

      const st = pr.STATE ? statusZc(pr.STATE, pr.SHZT_DISPLAY) : { t: tj && tj.SFYTJ ? '已提交' : '未开始', cls: 'muted' };
      const hasResult = resObj && typeof resObj === 'object' && Object.keys(resObj).length > 0;

      body.innerHTML = `
        <div class="card xg-hero">
          <div class="xg-hero-top">
            <div class="xg-hero-ico" style="background:linear-gradient(140deg,#7754cd,#3866db)">${ctx.I.trend}</div>
            <div class="xg-hero-meta">
              <div class="xg-hero-title">${esc(sz.ZBKMC || '当前无开放综测批次')}</div>
              <div class="xg-hero-sub">${esc([sz.CPXN_DISPLAY || sz.CPXN, sz.CPXQ_DISPLAY].filter(Boolean).join(' ') || '综合素质测评')}</div>
            </div>
            <span class="xg-pill ${st.cls}">${esc(st.t)}</span>
          </div>
          ${sz.XSKSSJ ? `<div class="xg-hero-foot"><span>测评期：${esc(sz.XSKSSJ)} ~ ${esc(sz.XSJSSJ || '')}</span>${tj && tj.SFYTJ != null ? `<span>自评：${String(tj.SFYTJ) === '1' ? '已提交' : '未提交'}</span>` : ''}</div>` : ''}
          ${pr.THYY ? `<div class="err-banner" style="margin-top:10px">${ctx.I.warn}<span>退回原因：${esc(pr.THYY)}</span></div>` : ''}
        </div>

        ${hasResult ? `
          <div class="section-title">测评结果</div>
          <div class="info-rows" style="margin-bottom:14px">
            ${resObj.ZDF != null ? `<div class="info-row"><span class="ik">综测总分</span><span class="iv">${esc(resObj.ZDF)}</span></div>` : ''}
            ${resObj.BJPM != null ? `<div class="info-row"><span class="ik">班级排名</span><span class="iv">${esc(resObj.BJPM)}</span></div>` : ''}
            ${resObj.ZYPM != null ? `<div class="info-row"><span class="ik">专业排名</span><span class="iv">${esc(resObj.ZYPM)}</span></div>` : ''}
            ${resObj.PDDJ_DISPLAY || resObj.PDDJ ? `<div class="info-row"><span class="ik">评定等级</span><span class="iv">${esc(resObj.PDDJ_DISPLAY || resObj.PDDJ)}</span></div>` : ''}
          </div>` : ''}

        ${radar.length ? `
          <div class="section-title">指标得分对比（橙标为班均）</div>
          <div class="xg-radar-list">${radar.map(it => {
            const gr = parseFloat(it.GR) || 0;
            const avg = parseFloat(it.AVG) || 0;
            const mx = Math.max(parseFloat(it.MAX) || 100, gr, avg, 1);
            const pGr = Math.min(100, Math.max(0, (gr / mx) * 100));
            const pAvg = Math.min(100, Math.max(0, (avg / mx) * 100));
            return `
            <div>
              <div class="xg-radar-head">
                <b>${esc(it.ZBMC || '指标')}</b>
                <span>个人 ${esc(it.GR ?? 0)} · 班均 ${esc(it.AVG ?? 0)} · 最高 ${esc(it.MAX ?? 0)}</span>
              </div>
              <div class="xg-radar-track">
                <div class="xg-radar-fill" style="width:${pGr.toFixed(1)}%"></div>
                <i class="xg-radar-avg" style="left:${pAvg.toFixed(1)}%"></i>
              </div>
            </div>`;
          }).join('')}</div>` : ''}

        ${logs.length ? `
          <div class="section-title">审核流转日志（${logs.length}）</div>
          <div class="group">${logs.map(l => `
            <div class="xg-row">
              <div class="xg-row-main">
                <div class="xg-row-title">${esc(pick(l, ['HJMC', 'SHZT_DISPLAY', 'DQZTDM_DISPLAY']) || '审核记录')}</div>
                <div class="xg-row-sub">${esc([l.SHR || l.CZR, l.SHSJ || l.CZSJ].filter(Boolean).join(' · '))}</div>
                ${l.SHYJ ? `<div class="xg-row-sub">${esc(l.SHYJ)}</div>` : ''}
              </div>
            </div>`).join('')}</div>` : ''}`;
    };

    ctx.setupSeg(p, (_, val) => {
      tab = val;
      subState.xgzc = val;
      const foot = p.querySelector('[data-xg-official="zhcptybbapp"]');
      if (foot) foot.dataset.xgHash = '/' + tab;
      load();
    });
    load();
  }

  /* =========================================================
   * 8. 奖学金 (#xgjxj)
   * ========================================================= */
  async function renderJxj(p, ctx) {
    lastCtx = ctx;
    let tab = subState.xgjxj || 'avail';
    let tj = '1';
    p.innerHTML = `
      <div class="seg xg-seg" id="jxjSeg">
        <button class="seg-item${tab === 'avail' ? ' active' : ''}" data-value="avail">可申请</button>
        <button class="seg-item${tab === 'mine' ? ' active' : ''}" data-value="mine">我的申请</button>
        <button class="seg-item${tab === 'znbm' ? ' active' : ''}" data-value="znbm">部门奖项</button>
      </div>
      <div id="jxjFilter" style="display:${tab === 'avail' ? 'block' : 'none'}">
        <div class="xg-chips">
          <button class="xg-chip on" data-tj="1">符合条件</button>
          <button class="xg-chip" data-tj="3">全部奖种</button>
          <button class="xg-chip" data-tj="2">不符合条件</button>
        </div>
      </div>
      <div id="jxjBody">${loadingHtml('正在加载奖学金信息…', ctx)}</div>
      ${officialFooter('jxjapp', '/apply', '前往官方奖学金页在线申领 ›')}`;

    wireOfficialLinks(p, ctx);
    const body = p.querySelector('#jxjBody');
    const filterEl = p.querySelector('#jxjFilter');

    const load = async () => {
      body.innerHTML = loadingHtml('正在加载奖学金信息…', ctx);
      let xsbh;
      try { xsbh = await XG.currentXsbh(); }
      catch (e) {
        if (!body.isConnected) return;
        body.innerHTML = errorHtml(e.message, 'jxjRetry', 'jxjapp', '/apply', ctx);
        body.querySelector('#jxjRetry').onclick = load;
        wireOfficialLinks(body, ctx);
        return;
      }

      try {
        if (tab === 'avail') {
          const res = await XG.jxjAvailable({ xsbh, tj, fhtj: tj === '2' ? '1' : '' });
          let rows = res.rows || [];
          if (!rows.length && tj === '1') {
            rows = asList(await XG.jxjCanApply(xsbh));
          }
          if (!body.isConnected) return;
          body.innerHTML = !rows.length
            ? `<div class="empty-hint" style="padding:26px 0">${ctx.I.star}<br>当前暂无开放申请的奖学金</div>`
            : `<div class="group">${rows.map(r => `
              <div class="xg-row">
                <div class="xg-row-main">
                  <div class="xg-row-title">${esc(pick(r, ['JXJMC', 'MC', 'TITLE']) || '奖学金')}</div>
                  <div class="xg-row-sub">${esc([r.JXJDJMC || r.DJMC, r.JE ? r.JE + '元' : '', r.SQKSRQ ? r.SQKSRQ + '~' + (r.SQJSRQ || '') : ''].filter(Boolean).join(' · ') || '开放申请')}</div>
                  ${r.BFHYY ? `<div class="xg-row-sub" style="color:var(--danger-soft-text)">不符原因：${esc(r.BFHYY)}</div>` : ''}
                </div>
                ${r.JXJDJMC ? `<div class="xg-row-end"><span class="xg-pill">${esc(r.JXJDJMC)}</span></div>` : ''}
              </div>`).join('')}</div>`;
        } else if (tab === 'mine') {
          const res = await XG.jxjMyApplies({ xsbh });
          const rows = res.rows || [];
          if (!body.isConnected) return;
          body.innerHTML = !rows.length
            ? `<div class="empty-hint" style="padding:26px 0">${ctx.I.doc}<br>还没有奖学金申请记录</div>`
            : `<div class="group">${rows.map((r, i) => {
              const st = statusAward(r);
              return `
              <button class="xg-row clickable" data-jxj-i="${i}">
                <div class="xg-row-main">
                  <div class="xg-row-title">${esc(pick(r, ['JXJMC', 'JXJDM_DISPLAY', 'MC']) || '奖学金申请')}</div>
                  <div class="xg-row-sub">${esc([r.PDXN_DISPLAY || r.PDXN, r.JXJDJMC, r.SQRQ].filter(Boolean).join(' · ') || '—')}</div>
                </div>
                <div class="xg-row-end"><span class="xg-pill ${st.cls}">${esc(st.t)}</span></div>
              </button>`;
            }).join('')}</div>`;
          body.querySelectorAll('[data-jxj-i]').forEach(el => {
            el.onclick = () => showAwardDetail('jxj', rows[+el.dataset.jxjI], ctx, load);
          });
        } else {
          const [res, note] = await Promise.all([XG.jxjZnbm({ xsbh }), XG.jxjZnbmNote()]);
          const rows = res.rows || [];
          const noteText = (Array.isArray(note) && note[0] && (note[0].SBSM || note[0].SM)) || '';
          if (!body.isConnected) return;
          body.innerHTML = `
            ${noteText ? `<div class="xg-hint-box" style="margin-bottom:12px">${esc(noteText)}</div>` : ''}
            ${!rows.length ? `<div class="empty-hint" style="padding:24px 0">${ctx.I.star}<br>当前暂无开放的职能部门奖项</div>` : `
              <div class="group">${rows.map(r => `
                <div class="xg-row">
                  <div class="xg-row-main">
                    <div class="xg-row-title">${esc(pick(r, ['JXJMC', 'MC']) || '职能部门奖项')}</div>
                    <div class="xg-row-sub">${esc([r.ZNBMMC, r.SQKSRQ ? r.SQKSRQ + '~' + (r.SQJSRQ || '') : ''].filter(Boolean).join(' · '))}</div>
                  </div>
                </div>`).join('')}</div>`}`;
        }
      } catch (e) {
        if (!body.isConnected) return;
        body.innerHTML = errorHtml(e.message || '奖学金数据获取失败', 'jxjRetry', 'jxjapp', '/apply', ctx);
        body.querySelector('#jxjRetry').onclick = load;
        wireOfficialLinks(body, ctx);
      }
    };

    ctx.setupSeg(p, (_, val) => {
      tab = val;
      subState.xgjxj = val;
      filterEl.style.display = tab === 'avail' ? 'block' : 'none';
      load();
    });
    filterEl.querySelectorAll('[data-tj]').forEach(btn => {
      btn.onclick = () => {
        filterEl.querySelectorAll('.xg-chip').forEach(x => x.classList.remove('on'));
        btn.classList.add('on');
        tj = btn.dataset.tj;
        load();
      };
    });
    load();
  }

  /* =========================================================
   * 9. 荣誉称号 (#xgry)
   * ========================================================= */
  async function renderRy(p, ctx) {
    lastCtx = ctx;
    let tab = subState.xgry || 'personal';
    p.innerHTML = `
      <div class="seg xg-seg" id="rySeg">
        <button class="seg-item${tab === 'personal' ? ' active' : ''}" data-value="personal">个人荣誉</button>
        <button class="seg-item${tab === 'group' ? ' active' : ''}" data-value="group">集体荣誉</button>
        <button class="seg-item${tab === 'mine' ? ' active' : ''}" data-value="mine">我的申请</button>
      </div>
      <div id="ryBody">${loadingHtml('正在加载荣誉称号…', ctx)}</div>
      ${officialFooter('rychapp', '/apply', '前往官方荣誉称号页在线申领 ›')}`;

    wireOfficialLinks(p, ctx);
    const body = p.querySelector('#ryBody');

    const load = async () => {
      body.innerHTML = loadingHtml('正在加载荣誉称号…', ctx);
      let xsbh = '';
      try { xsbh = await XG.currentXsbh(); } catch (_) { /* 集体/我的申请可不依赖 xsbh */ }
      try {
        if (tab === 'personal') {
          const [r1, r2] = await Promise.allSettled([
            xsbh ? XG.ryPersonal({ xsbh }) : Promise.resolve({ rows: [] }),
            XG.ryPersonalV2({ tjlx: '1' })
          ]);
          const rows = (r1.status === 'fulfilled' && r1.value.rows.length) ? r1.value.rows
            : (r2.status === 'fulfilled' ? asList(r2.value) : []);
          if (!body.isConnected) return;
          body.innerHTML = !rows.length
            ? `<div class="empty-hint" style="padding:26px 0">${ctx.I.flag}<br>当前暂无开放申请的个人荣誉</div>`
            : `<div class="group">${rows.map(r => `
              <div class="xg-row">
                <div class="xg-row-main">
                  <div class="xg-row-title">${esc(pick(r, ['RYCHMC', 'JXMC', 'MC']) || '个人荣誉')}</div>
                  <div class="xg-row-sub">${esc([r.PDXN_DISPLAY || r.PDXN, r.SQKSRQ ? r.SQKSRQ + '~' + (r.SQJSRQ || '') : ''].filter(Boolean).join(' · ') || '开放申请')}</div>
                </div>
              </div>`).join('')}</div>`;
        } else if (tab === 'group') {
          const res = await XG.ryGroup();
          const rows = res.rows || [];
          if (!body.isConnected) return;
          body.innerHTML = !rows.length
            ? `<div class="empty-hint" style="padding:26px 0">${ctx.I.users}<br>当前暂无开放申请的集体荣誉</div>`
            : `<div class="group">${rows.map(r => `
              <div class="xg-row">
                <div class="xg-row-main">
                  <div class="xg-row-title">${esc(pick(r, ['RYCHMC', 'MC']) || '集体荣誉')}</div>
                  <div class="xg-row-sub">${esc([r.PDXN_DISPLAY || r.PDXN, r.SQKSRQ ? r.SQKSRQ + '~' + (r.SQJSRQ || '') : ''].filter(Boolean).join(' · '))}</div>
                </div>
              </div>`).join('')}</div>`;
        } else {
          const res = await XG.ryMyApplies();
          const rows = res.rows || [];
          if (!body.isConnected) return;
          body.innerHTML = !rows.length
            ? `<div class="empty-hint" style="padding:26px 0">${ctx.I.doc}<br>还没有荣誉称号申请记录</div>`
            : `<div class="group">${rows.map((r, i) => {
              const st = statusAward(r);
              return `
              <button class="xg-row clickable" data-ry-i="${i}">
                <div class="xg-row-main">
                  <div class="xg-row-title">${esc(pick(r, ['RYCHMC', 'RYCHDM_DISPLAY', 'MC']) || '荣誉申请')}</div>
                  <div class="xg-row-sub">${esc([r.PDXN_DISPLAY || r.PDXN, r.SQRQ].filter(Boolean).join(' · ') || '—')}</div>
                </div>
                <div class="xg-row-end"><span class="xg-pill ${st.cls}">${esc(st.t)}</span></div>
              </button>`;
            }).join('')}</div>`;
          body.querySelectorAll('[data-ry-i]').forEach(el => {
            el.onclick = () => showAwardDetail('ry', rows[+el.dataset.ryI], ctx, load);
          });
        }
      } catch (e) {
        if (!body.isConnected) return;
        body.innerHTML = errorHtml(e.message || '荣誉称号获取失败', 'ryRetry', 'rychapp', '/apply', ctx);
        body.querySelector('#ryRetry').onclick = load;
        wireOfficialLinks(body, ctx);
      }
    };

    ctx.setupSeg(p, (_, val) => { tab = val; subState.xgry = val; load(); });
    load();
  }

  /* 奖学金 / 荣誉称号申请详情共用弹层 */
  async function showAwardDetail(kind, row, ctx, onDone) {
    const isJxj = kind === 'jxj';
    ctx.openSheet(`<div class="sheet-title">正在读取申请详情…</div>`);
    let det = row, flow = [];
    try {
      const d = isJxj ? await XG.jxjDetail(row.WID) : await XG.ryDetail(row.WID, row.RYCH_TYPE || '1');
      if (d && typeof d === 'object') det = Object.assign({}, row, d);
      flow = asList(isJxj
        ? await XG.jxjAuditLog({ ywzj: det.WID, lcdm: det.LCDM || det.SHLC, jxjdm: det.JXJDM })
        : await XG.ryAuditLog({ ywzj: det.WID, rychdm: det.RYCHDM }));
    } catch (_) { /* 保留行数据 */ }

    const st = statusAward(det);
    const title = pick(det, ['JXJMC', 'RYCHMC', 'JXJDM_DISPLAY', 'RYCHDM_DISPLAY', 'MC']) || '申请详情';
    const canBack = Number(det.SHZT) > 0 && Number(det.SHZT) < 99;
    const sheet = ctx.openSheet(`
      <div class="sheet-title">${esc(title)}</div>
      <div class="info-rows" style="margin-top:8px">
        <div class="info-row"><span class="ik">审核状态</span><span class="iv"><span class="xg-pill ${st.cls}">${esc(st.t)}</span></span></div>
        ${det.PDXN_DISPLAY || det.PDXN ? `<div class="info-row"><span class="ik">评定学年</span><span class="iv">${esc(det.PDXN_DISPLAY || det.PDXN)}</span></div>` : ''}
        ${det.JXJDJMC ? `<div class="info-row"><span class="ik">奖项等级</span><span class="iv">${esc(det.JXJDJMC)}</span></div>` : ''}
        ${det.JE ? `<div class="info-row"><span class="ik">奖助金额</span><span class="iv">${esc(det.JE)} 元</span></div>` : ''}
        ${det.SQRQ ? `<div class="info-row"><span class="ik">申请日期</span><span class="iv">${esc(det.SQRQ)}</span></div>` : ''}
        ${det.SQLY ? `<div class="info-row"><span class="ik">申请理由</span><span class="iv">${esc(det.SQLY)}</span></div>` : ''}
      </div>
      ${flow.length ? `<div class="section-title">审核流程</div>${renderAuditFlow(flow, det.SHZT)}` : ''}
      ${canBack && det.WID ? `<button class="btn destructive" id="awRecall" style="margin-top:12px">撤回申请</button>` : ''}
      <button class="btn ghost" id="awClose" style="margin-top:8px">关闭</button>`);

    sheet.querySelector('#awClose').onclick = ctx.closeSheet;
    const rb = sheet.querySelector('#awRecall');
    if (rb) rb.onclick = () => ctx.confirmAction('撤回申请', `确认撤回「${title}」？`, async () => {
      try {
        if (isJxj) await XG.jxjRecall(det.WID);
        else await XG.ryRecall(det.WID, det.RYCH_TYPE || '1');
        ctx.toast('已撤回申请');
        if (onDone) onDone();
      } catch (e) { ctx.toast(e.message || '撤回失败', false); }
    });
  }

  /* =========================================================
   * 10. 困难生认定 (#xgkns)
   * ========================================================= */
  async function renderKns(p, ctx) {
    lastCtx = ctx;
    let tab = subState.xgkns || 'status';
    p.innerHTML = `
      <div class="seg xg-seg" id="knsSeg">
        <button class="seg-item${tab === 'status' ? ' active' : ''}" data-value="status">认定状态</button>
        <button class="seg-item${tab === 'pub' ? ' active' : ''}" data-value="pub">认定公示</button>
        <button class="seg-item${tab === 'eval' ? ' active' : ''}" data-value="eval">班级评议</button>
      </div>
      <div id="knsBody">${loadingHtml('正在加载困难生认定…', ctx)}</div>
      ${officialFooter('knsapp', '/difficulties', '前往官方困难生认定页填报 ›')}`;

    wireOfficialLinks(p, ctx);
    const body = p.querySelector('#knsBody');

    const load = async () => {
      body.innerHTML = loadingHtml('正在加载困难生认定…', ctx);
      try {
        if (tab === 'status') {
          const [setR, trR, stR, curR, histR, qR] = await Promise.allSettled([
            XG.knsSet(), XG.knsTimeRange(), XG.knsState(), XG.knsCurrent(), XG.knsHistory(), XG.knsQuestionExists()
          ]);
          if (!body.isConnected) return;
          if (setR.status === 'rejected' && trR.status === 'rejected') {
            throw setR.reason || trR.reason || new Error('困难生认定数据获取失败');
          }
          const set = setR.status === 'fulfilled' ? (setR.value || {}) : {};
          const tr = trR.status === 'fulfilled' ? (trR.value || {}) : {};
          const pState = stR.status === 'fulfilled' ? (stR.value || {}) : {};
          const cur = curR.status === 'fulfilled' ? (curR.value || {}) : {};
          const hist = histR.status === 'fulfilled' ? asList(histR.value) : [];
          const qObj = qR.status === 'fulfilled' ? (qR.value || {}) : {};
          const inWin = !!tr.TIMEIN;
          const hasCur = cur && Object.keys(cur).length > 0;

          body.innerHTML = `
            <div class="card xg-hero">
              <div class="xg-hero-top">
                <div class="xg-hero-ico" style="background:linear-gradient(140deg,#078579,#0E9DB8)">${ctx.I.users}</div>
                <div class="xg-hero-meta">
                  <div class="xg-hero-title">${set.XN ? `${esc(set.XN)} 学年困难生认定` : '困难生认定'}</div>
                  <div class="xg-hero-sub">${set.XQ ? `第 ${esc(set.XQ)} 学期` : ''}${pState.nextState ? ` · 流程状态 ${esc(pState.nextState)}` : ''}</div>
                </div>
                <span class="xg-pill ${inWin ? 'ok' : 'muted'}">${inWin ? '申请开放中' : '非申请期'}</span>
              </div>
              <div class="xg-hero-foot">
                <span>问卷填写：${String(qObj.FLAG) === '1' ? '已完成' : '未填写'}</span>
                ${set.XJGSKSRQ ? `<span>校级公示：${esc(set.XJGSKSRQ)}</span>` : ''}
              </div>
            </div>
            ${hasCur ? `
              <div class="section-title">本期申请</div>
              <div class="info-rows" style="margin-bottom:14px">
                <div class="info-row"><span class="ik">状态</span><span class="iv">${esc(cur.SHZT_DISPLAY || cur.SHZT || '已提交')}</span></div>
                ${cur.RDDJ_DISPLAY || cur.RDDJ ? `<div class="info-row"><span class="ik">认定等级</span><span class="iv">${esc(cur.RDDJ_DISPLAY || cur.RDDJ)}</span></div>` : ''}
                ${cur.SQRQ ? `<div class="info-row"><span class="ik">申请日期</span><span class="iv">${esc(cur.SQRQ)}</span></div>` : ''}
              </div>` : ''}
            <div class="section-title">历年认定记录（${hist.length}）</div>
            ${!hist.length ? `<div class="empty-hint" style="padding:18px 0">${ctx.I.doc}<br>暂无历史认定记录</div>` : `
              <div class="group">${hist.map(h => `
                <div class="xg-row">
                  <div class="xg-row-main">
                    <div class="xg-row-title">${esc(h.PDXN_DISPLAY || h.PDXN || h.XN || '困难生认定')}</div>
                    <div class="xg-row-sub">${esc([h.RDDJ_DISPLAY || h.RDDJ, h.SQRQ].filter(Boolean).join(' · ') || '—')}</div>
                  </div>
                  ${h.SHZT_DISPLAY ? `<div class="xg-row-end"><span class="xg-pill">${esc(h.SHZT_DISPLAY)}</span></div>` : ''}
                </div>`).join('')}</div>`}`;
        } else if (tab === 'pub') {
          const res = await XG.knsPublicity();
          const rows = res.rows || [];
          if (!body.isConnected) return;
          body.innerHTML = !rows.length
            ? `<div class="empty-hint" style="padding:26px 0">${ctx.I.doc}<br>当前暂无困难生认定公示</div>`
            : `<div class="group">${rows.map(r => `
              <div class="xg-row">
                <div class="xg-row-main">
                  <div class="xg-row-title">${esc(pick(r, ['GSMC', 'TITLE', 'MC']) || '公示项目')}</div>
                  <div class="xg-row-sub">${esc([r.GSKSRQ ? r.GSKSRQ + '~' + (r.GSJSRQ || '') : '', r.GSDW].filter(Boolean).join(' · '))}</div>
                </div>
              </div>`).join('')}</div>`;
        } else {
          const res = await XG.knsClassEval();
          const rows = res.rows || [];
          if (!body.isConnected) return;
          body.innerHTML = !rows.length
            ? `<div class="empty-hint" style="padding:26px 0">${ctx.I.users}<br>当前不在班级评议期或无待评议名单</div>`
            : `<div class="group">${rows.map(r => `
              <div class="xg-row">
                <div class="xg-row-main">
                  <div class="xg-row-title">${esc(pick(r, ['XM', 'XSMC']) || '同学')}</div>
                  <div class="xg-row-sub">${esc([r.XH, r.DF != null ? '已打分 ' + r.DF : '待打分'].filter(Boolean).join(' · '))}</div>
                </div>
              </div>`).join('')}</div>`;
        }
      } catch (e) {
        if (!body.isConnected) return;
        body.innerHTML = errorHtml(e.message || '困难生认定加载失败', 'knsRetry', 'knsapp', '/difficulties', ctx);
        body.querySelector('#knsRetry').onclick = load;
        wireOfficialLinks(body, ctx);
      }
    };

    ctx.setupSeg(p, (_, val) => { tab = val; subState.xgkns = val; load(); });
    load();
  }

  /* =========================================================
   * 11. 勤工助学 (#xgqgzx)：在岗/薪资 + 可申请岗位 + 申请记录 + 空余时间设置
   * ========================================================= */
  async function renderQgzx(p, ctx) {
    lastCtx = ctx;
    let tab = subState.xgqgzx || 'jobs';
    p.innerHTML = `
      <div class="seg xg-seg" id="qgSeg">
        <button class="seg-item${tab === 'jobs' ? ' active' : ''}" data-value="jobs">我的岗位</button>
        <button class="seg-item${tab === 'avail' ? ' active' : ''}" data-value="avail">可申请</button>
        <button class="seg-item${tab === 'records' ? ' active' : ''}" data-value="records">申请记录</button>
      </div>
      <div id="qgBody">${loadingHtml('正在加载勤工助学…', ctx)}</div>
      ${officialFooter('qgzxapp', '/wdqgzx', '前往官方勤工助学页申请岗位 ›')}`;

    wireOfficialLinks(p, ctx);
    const body = p.querySelector('#qgBody');
    let metaLoaded = null;

    const load = async () => {
      body.innerHTML = loadingHtml('正在加载勤工助学…', ctx);
      if (!metaLoaded) {
        const [setR, procR, audR] = await Promise.allSettled([
          XG.qgSetting(), XG.qgProcess(), XG.qgAuditCount()
        ]);
        if (setR.status === 'rejected' && procR.status === 'rejected') {
          if (!body.isConnected) return;
          body.innerHTML = errorHtml((setR.reason && setR.reason.message) || '勤工助学获取失败', 'qgRetry', 'qgzxapp', '/wdqgzx', ctx);
          body.querySelector('#qgRetry').onclick = load;
          wireOfficialLinks(body, ctx);
          return;
        }
        metaLoaded = {
          set: setR.status === 'fulfilled' ? (setR.value || {}) : {},
          proc: procR.status === 'fulfilled' ? (procR.value || {}) : {},
          audit: audR.status === 'fulfilled' ? (audR.value || {}) : {}
        };
      }
      const { set, proc, audit } = metaLoaded;
      const open = String(proc.SFKSQ) === '1';
      const headHtml = `
        <div class="card xg-hero">
          <div class="xg-hero-top">
            <div class="xg-hero-ico" style="background:linear-gradient(140deg,#3866db,#2479ae)">${ctx.I.shop}</div>
            <div class="xg-hero-meta">
              <div class="xg-hero-title">${set.XN ? `${esc(set.XN)}-${esc(+set.XN + 1)} 学年勤工助学` : '我的勤工助学'}</div>
              <div class="xg-hero-sub">${esc([set.XQ ? '第 ' + set.XQ + ' 学期' : '', proc.XQMC, audit.AUDITSIZE != null ? '待审 ' + audit.AUDITSIZE : ''].filter(Boolean).join(' · '))}</div>
            </div>
            <span class="xg-pill ${open ? 'ok' : 'muted'}">${open ? '开放申请' : '未开放'}</span>
          </div>
          <div class="xg-hero-actions">
            <button class="btn ghost" id="qgFreeBtn">设置空余时间</button>
          </div>
        </div>`;

      try {
        if (tab === 'jobs') {
          const data = await XG.qgMyJobs() || {};
          const curJobs = asList(data.DQXNSG && data.DQXNSG.SGXX);
          const oldJobs = asList(data.LSXNSG);
          if (!body.isConnected) return;
          body.innerHTML = headHtml + `
            <div class="section-title">本学年在岗（${curJobs.length}）</div>
            ${!curJobs.length ? `<div class="empty-hint" style="padding:18px 0">${ctx.I.shop}<br>暂无在岗勤工助学记录</div>` : `
              <div class="group">${curJobs.map((j, i) => `
                <button class="xg-row clickable" data-qg-sal="${i}">
                  <div class="xg-row-main">
                    <div class="xg-row-title">${esc(j.GWMC || '勤工岗位')}</div>
                    <div class="xg-row-sub">${esc([j.SSDWMC || j.YRDWMC, j.SGRQ].filter(Boolean).join(' · ') || '点击查看薪资明细')}</div>
                  </div>
                  <span class="chev"></span>
                </button>`).join('')}</div>`}
            ${oldJobs.length ? `<div class="section-title">历年在岗（${oldJobs.length}）</div>
              <div class="group">${oldJobs.map(j => `
                <div class="xg-row"><div class="xg-row-main">
                  <div class="xg-row-title">${esc(j.GWMC || j.XN || '历史岗位')}</div>
                  <div class="xg-row-sub">${esc([j.XN, j.SSDWMC].filter(Boolean).join(' · '))}</div>
                </div></div>`).join('')}</div>` : ''}`;

          body.querySelectorAll('[data-qg-sal]').forEach(el => {
            el.onclick = () => showQgSalary(curJobs[+el.dataset.qgSal], ctx);
          });
        } else if (tab === 'avail') {
          const jobs = asList(await XG.qgAvailableJobs());
          if (!body.isConnected) return;
          body.innerHTML = headHtml + `
            <div class="section-title">可申请岗位（${jobs.length}）</div>
            ${!jobs.length ? `<div class="empty-hint" style="padding:20px 0">${ctx.I.doc}<br>当前暂无可申请岗位</div>` : `
              <div class="group">${jobs.map((j, i) => `
                <button class="xg-row clickable" data-qg-av="${i}">
                  <div class="xg-row-main">
                    <div class="xg-row-title">${esc(j.GWMC || '岗位')}</div>
                    <div class="xg-row-sub">${esc([j.YRDWMC || j.SSDWMC, j.XQMC, j.ZPRS ? '招 ' + j.ZPRS + ' 人' : ''].filter(Boolean).join(' · '))}</div>
                  </div>
                  <span class="chev"></span>
                </button>`).join('')}</div>`}`;
          body.querySelectorAll('[data-qg-av]').forEach(el => {
            el.onclick = () => showQgJobDetail(jobs[+el.dataset.qgAv], ctx);
          });
        } else {
          const recs = asList(await XG.qgRecords());
          if (!body.isConnected) return;
          body.innerHTML = headHtml + `
            <div class="section-title">我的申请记录（${recs.length}）</div>
            ${!recs.length ? `<div class="empty-hint" style="padding:20px 0">${ctx.I.doc}<br>暂无岗位申请记录</div>` : `
              <div class="group">${recs.map(r => {
                const st = statusQj(r);
                return `
                <div class="xg-row">
                  <div class="xg-row-main">
                    <div class="xg-row-title">${esc(r.GWMC || '岗位申请')}</div>
                    <div class="xg-row-sub">${esc([r.YRDWMC || r.SSDWMC, r.SQRQ].filter(Boolean).join(' · '))}</div>
                  </div>
                  <div class="xg-row-end"><span class="xg-pill ${st.cls}">${esc(st.t)}</span></div>
                </div>`;
              }).join('')}</div>`}`;
        }
        const ftBtn = body.querySelector('#qgFreeBtn');
        if (ftBtn) ftBtn.onclick = () => openQgFreeTimeSheet(ctx);
      } catch (e) {
        if (!body.isConnected) return;
        body.innerHTML = headHtml + errorHtml(e.message || '加载失败', 'qgRetry', 'qgzxapp', '/wdqgzx', ctx);
        body.querySelector('#qgRetry').onclick = load;
        wireOfficialLinks(body, ctx);
      }
    };

    ctx.setupSeg(p, (_, val) => { tab = val; subState.xgqgzx = val; load(); });
    load();
  }

  async function showQgSalary(job, ctx) {
    ctx.openSheet(`<div class="sheet-title">${esc(job.GWMC || '薪资明细')}</div><div class="empty-hint" style="padding:18px 0">正在查询薪资…</div>`);
    try {
      const res = await XG.qgSalary(job.GWDM) || {};
      const arr = asList(res.SALARYARRAY);
      const sheet = ctx.openSheet(`
        <div class="sheet-title">${esc(job.GWMC || '薪资明细')}</div>
        ${!arr.length ? `<div class="empty-hint" style="padding:18px 0">暂无薪资发放记录</div>` : `
          <div class="info-rows" style="margin-top:8px">${arr.map(s => `
            <div class="info-row">
              <span class="ik">${esc(s.FFYF || s.NY || '月份')}</span>
              <span class="iv">${esc(s.SFJE ?? s.JE ?? '—')} 元${s.GS ? ' · ' + esc(s.GS) + 'h' : ''}</span>
            </div>`).join('')}</div>`}
        <button class="btn ghost" id="qgSalClose" style="margin-top:12px">关闭</button>`);
      sheet.querySelector('#qgSalClose').onclick = ctx.closeSheet;
    } catch (e) {
      ctx.closeSheet();
      ctx.toast(e.message || '薪资查询失败', false);
    }
  }

  async function showQgJobDetail(job, ctx) {
    ctx.openSheet(`<div class="sheet-title">${esc(job.GWMC || '岗位详情')}</div><div class="empty-hint" style="padding:18px 0">正在读取详情…</div>`);
    let d = job;
    try {
      const res = await XG.qgJobDetail(job.GWDM);
      if (res && typeof res === 'object') d = Object.assign({}, job, res);
    } catch (_) { /* 使用摘要 */ }
    const sheet = ctx.openSheet(`
      <div class="sheet-title">${esc(d.GWMC || '岗位详情')}</div>
      <div class="info-rows" style="margin-top:8px">
        ${d.YRDWMC || d.SSDWMC ? `<div class="info-row"><span class="ik">用人单位</span><span class="iv">${esc(d.YRDWMC || d.SSDWMC)}</span></div>` : ''}
        ${d.XQMC ? `<div class="info-row"><span class="ik">校区</span><span class="iv">${esc(d.XQMC)}</span></div>` : ''}
        ${d.ZPRS ? `<div class="info-row"><span class="ik">招聘人数</span><span class="iv">${esc(d.ZPRS)}</span></div>` : ''}
        ${d.GZDD ? `<div class="info-row"><span class="ik">工作地点</span><span class="iv">${esc(d.GZDD)}</span></div>` : ''}
        ${d.GWZZ ? `<div class="info-row"><span class="ik">岗位职责</span><span class="iv">${esc(d.GWZZ)}</span></div>` : ''}
        ${d.ZPYQ ? `<div class="info-row"><span class="ik">招聘要求</span><span class="iv">${esc(d.ZPYQ)}</span></div>` : ''}
      </div>
      <button class="btn primary" id="qgJobGoWeb" style="margin-top:12px">前往官方页申请</button>
      <button class="btn ghost" id="qgJobClose" style="margin-top:8px">关闭</button>`);
    sheet.querySelector('#qgJobClose').onclick = ctx.closeSheet;
    sheet.querySelector('#qgJobGoWeb').onclick = () => {
      ctx.closeSheet();
      ctx.openWebVpnPage('勤工助学', XG.officialPath('qgzxapp', '/wdqgzx'));
    };
  }

  async function openQgFreeTimeSheet(ctx) {
    ctx.openSheet(`<div class="sheet-title">设置空余时间</div><div class="empty-hint" style="padding:18px 0">正在读取时间段…</div>`);
    const [sysR, mineR] = await Promise.allSettled([XG.qgSystemTimeSlots(), XG.qgFreeTime()]);
    const slots = sysR.status === 'fulfilled' ? asList(sysR.value) : [];
    const mine = mineR.status === 'fulfilled' ? asList(mineR.value) : [];
    if (!slots.length) {
      ctx.closeSheet();
      ctx.toast('学校暂未配置可用工作时间段', false);
      return;
    }
    const picked = new Set(mine.map(x => `${x.ZJ}:${x.KYSJWID}`));
    const days = [
      { zj: '1', t: '一' }, { zj: '2', t: '二' }, { zj: '3', t: '三' },
      { zj: '4', t: '四' }, { zj: '5', t: '五' }, { zj: '6', t: '六' }, { zj: '7', t: '日' }
    ];
    const sheet = ctx.openSheet(`
      <div class="sheet-title">设置本学期空余时间</div>
      <div class="sheet-sub">点击格子勾选可参与勤工助学的时间段</div>
      <div class="xg-ft-wrap">
        <table class="xg-ft-tbl">
          <thead><tr><th>时段</th>${days.map(d => `<th>周${d.t}</th>`).join('')}</tr></thead>
          <tbody>${slots.map(s => `
            <tr>
              <th style="white-space:nowrap">${esc((s.KYKSSJ || '') + '-' + (s.KYJSSJ || ''))}</th>
              ${days.map(d => {
                const k = `${d.zj}:${s.WID}`;
                return `<td><button type="button" class="xg-ft-slot${picked.has(k) ? ' on' : ''}" data-ftk="${esc(k)}">${picked.has(k) ? '✓' : ''}</button></td>`;
              }).join('')}
            </tr>`).join('')}</tbody>
        </table>
      </div>
      <button class="btn primary" id="qgFtSave" style="margin-top:12px">保存空余时间</button>
      <button class="btn ghost" id="qgFtCancel" style="margin-top:8px">取消</button>`);

    sheet.querySelectorAll('[data-ftk]').forEach(btn => {
      btn.onclick = () => {
        const k = btn.dataset.ftk;
        if (picked.has(k)) { picked.delete(k); btn.classList.remove('on'); btn.textContent = ''; }
        else { picked.add(k); btn.classList.add('on'); btn.textContent = '✓'; }
      };
    });
    sheet.querySelector('#qgFtCancel').onclick = ctx.closeSheet;
    const saveBtn = sheet.querySelector('#qgFtSave');
    saveBtn.onclick = async () => {
      if (!picked.size) return ctx.toast('请至少选择一个空余时间段', false);
      const payload = Array.from(picked).map(k => {
        const [ZJ, KYSJWID] = k.split(':');
        return { ZJ, KYSJWID };
      });
      saveBtn.disabled = true;
      try {
        await XG.qgSaveFreeTime(payload);
        ctx.closeSheet();
        ctx.toast('空余时间已保存');
      } catch (e) {
        saveBtn.disabled = false;
        ctx.toast(e.message || '保存失败', false);
      }
    };
  }

  /* =========================================================
   * 12. 助学贷款 (#xgdk)
   * ========================================================= */
  async function renderDk(p, ctx) {
    lastCtx = ctx;
    let tab = subState.xgdk || 'xsdksqjl';
    p.innerHTML = `
      <div id="dkHead">${loadingHtml('正在加载助学贷款…', ctx)}</div>
      <div class="seg xg-seg cols4" id="dkSeg">
        <button class="seg-item${tab === 'xsdksqjl' ? ' active' : ''}" data-value="xsdksqjl">申请</button>
        <button class="seg-item${tab === 'xsdkyxjl' ? ' active' : ''}" data-value="xsdkyxjl">意向</button>
        <button class="seg-item${tab === 'xsdkfkjl' ? ' active' : ''}" data-value="xsdkfkjl">发放</button>
        <button class="seg-item${tab === 'xsdkhkqk' ? ' active' : ''}" data-value="xsdkhkqk">还款</button>
      </div>
      <div id="dkBody">${loadingHtml('正在加载记录…', ctx)}</div>
      ${officialFooter('zxdkapp', '/stu_loan', '前往官方助学贷款页填报 ›')}`;

    wireOfficialLinks(p, ctx);
    const head = p.querySelector('#dkHead');
    const body = p.querySelector('#dkBody');

    const loadHead = async () => {
      const [flR, setR, sydR, yxR, famR] = await Promise.allSettled([
        XG.dkFlags(), XG.dkLoanSet(), XG.dkCheckSyd(), XG.dkCheckYx(), XG.dkCheckFamily()
      ]);
      if (!head.isConnected) return;
      if (flR.status === 'rejected' && sydR.status === 'rejected') {
        head.innerHTML = errorHtml((flR.reason && flR.reason.message) || '助学贷款信息获取失败', 'dkRetryH', 'zxdkapp', '/stu_loan', ctx);
        head.querySelector('#dkRetryH').onclick = () => { loadHead(); loadTable(); };
        wireOfficialLinks(head, ctx);
        return;
      }
      const fl = flR.status === 'fulfilled' ? (flR.value || {}) : {};
      const lset = setR.status === 'fulfilled' ? (setR.value || {}) : {};
      const syd = sydR.status === 'fulfilled' ? (sydR.value || {}) : {};
      const yx = yxR.status === 'fulfilled' ? (yxR.value || {}) : {};
      const fam = famR.status === 'fulfilled' ? (famR.value || {}) : {};
      const winMsg = syd.msg || yx.msg || lset.msg || '';

      head.innerHTML = `
        <div class="card xg-hero">
          <div class="xg-hero-top">
            <div class="xg-hero-ico" style="background:linear-gradient(140deg,#7754cd,#ca456a)">${ctx.I.card}</div>
            <div class="xg-hero-meta">
              <div class="xg-hero-title">国家助学贷款</div>
              <div class="xg-hero-sub">校园地：${fl.SHOWXYDDK ? '开放' : '关闭'} · 贷款意向：${fl.SHOWDKYX ? '开放' : '关闭'} · 家庭信息：${fam.flag ? '已填' : '未填'}</div>
            </div>
          </div>
          ${winMsg ? `<div class="xg-hero-foot"><span>${esc(winMsg)}</span></div>` : ''}
        </div>`;
    };

    const loadTable = async () => {
      body.innerHTML = loadingHtml('正在加载贷款记录…', ctx);
      try {
        const res = await XG.dkTable(tab, 1, 20);
        const rows = res.rows || [];
        if (!body.isConnected) return;
        const emptyName = { xsdksqjl: '贷款申请', xsdkyxjl: '贷款意向', xsdkfkjl: '发放', xsdkhkqk: '还款' }[tab] || '';
        if (!rows.length) {
          body.innerHTML = `<div class="empty-hint" style="padding:24px 0">${ctx.I.doc}<br>暂无${emptyName}记录</div>`;
          return;
        }
        body.innerHTML = `<div class="group">${rows.map((r, i) => `
          <button class="xg-row clickable" data-dk-i="${i}">
            <div class="xg-row-main">
              <div class="xg-row-title">${esc(pick(r, ['DKLX_DISPLAY', 'DKMC', 'XN_DISPLAY', 'DKXN']) || emptyName + '记录')}</div>
              <div class="xg-row-sub">${esc([r.DKJE != null ? '金额 ' + r.DKJE + ' 元' : '', r.SQRQ || r.FFRQ || r.HKRQ, r.DKYH_DISPLAY || r.YHMC].filter(Boolean).join(' · ') || '—')}</div>
            </div>
            ${r.SHZT_DISPLAY ? `<div class="xg-row-end"><span class="xg-pill">${esc(r.SHZT_DISPLAY)}</span></div>` : '<span class="chev"></span>'}
          </button>`).join('')}</div>`;
        body.querySelectorAll('[data-dk-i]').forEach(el => {
          el.onclick = async () => {
            const r = rows[+el.dataset.dkI];
            let d = r;
            if (r.DKBM) {
              try {
                const res2 = await XG.dkDetail(r.DKBM);
                if (res2 && typeof res2 === 'object' && !res2.msg) d = Object.assign({}, r, res2);
              } catch (_) {}
            }
            const pairs = Object.entries(d).filter(([k, v]) => v != null && v !== '' && !/^(WID|XSBH|SFZJH|SJH)$/i.test(k)).slice(0, 10);
            const sheet = ctx.openSheet(`
              <div class="sheet-title">${esc(pick(d, ['DKLX_DISPLAY', 'DKMC']) || '贷款详情')}</div>
              <div class="info-rows" style="margin-top:8px">${pairs.map(([k, v]) =>
                `<div class="info-row"><span class="ik">${esc(k)}</span><span class="iv">${esc(v)}</span></div>`
              ).join('')}</div>
              <button class="btn ghost" id="dkDetClose" style="margin-top:12px">关闭</button>`);
            sheet.querySelector('#dkDetClose').onclick = ctx.closeSheet;
          };
        });
      } catch (e) {
        if (!body.isConnected) return;
        body.innerHTML = errorHtml(e.message || '记录加载失败', 'dkRetryB', 'zxdkapp', '/stu_loan', ctx);
        body.querySelector('#dkRetryB').onclick = loadTable;
        wireOfficialLinks(body, ctx);
      }
    };

    ctx.setupSeg(p, (_, val) => { tab = val; subState.xgdk = val; loadTable(); });
    loadHead();
    loadTable();
  }

  return {
    renderHub,
    renderJj,
    renderTz,
    renderXx,
    renderQj,
    renderZs,
    renderZc,
    renderJxj,
    renderRy,
    renderKns,
    renderQgzx,
    renderDk,
    openNoticeDetail,
    openSearchSheet,
    openJjFormSheet,
    routeOrOpen,
    sanitizeHtml,
    clearCache: clearHubCache,
    refresh(tab, p, ctx, opts) {
      const c = ctx || lastCtx;
      if (tab === 'xg') return renderHub(p, c, Object.assign({ force: true, loud: true }, opts));
      const map = {
        xgjj: renderJj, xgtz: renderTz, xgxx: renderXx,
        xgqj: renderQj, xgzs: renderZs, xgzc: renderZc, xgjxj: renderJxj,
        xgry: renderRy, xgkns: renderKns, xgqgzx: renderQgzx, xgdk: renderDk
      };
      if (map[tab]) map[tab](p, c);
    }
  };
})();
