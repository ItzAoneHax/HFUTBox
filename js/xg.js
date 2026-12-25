/* =========================================================
 * 学工系统（正方 xsfw）全量协议层
 *  - 覆盖 11 个内置子系统：通知公告(tzggapp)、学工消息/搜索(xggzptapp)、
 *    节假日离返校(jjrlfxapp 含申请/修改/撤回/延期)、学生请假(xsqjapp 含学风请假)、
 *    宿舍住宿(xszsapp)、综合测评(zhcptybbapp)、奖学金(jxjapp)、荣誉称号(rychapp)、
 *    困难生认定(knsapp)、勤工助学(qgzxapp)、助学贷款(zxdkapp)
 *  - 统一封装 4 种 xsfw 请求包装：XGJSUTIL(data=)、COMMON(requestParamStr=)、
 *    emapTable(平铺分页)、commoncall(DATAMODEL/MINE)
 *  - 内置 funauthapp 角色链自动恢复（单应用 403/HTML 响应时自动换角色重试一次）
 * ========================================================= */
(function () {
  'use strict';

  const APP_IDS = {
    xggzptapp: 'xggzptapp',
    jjrlfxapp: '4646764215281018',
    tzggapp: '5336246637369737',
    xsqjapp: '4810794463325921',
    jxjapp: '4592429014624916',
    zhcptybbapp: '5275772372599202',
    rychapp: '4622727708002503',
    knsapp: '4594125773148539',
    qgzxapp: '4626034165844765',
    zxdkapp: '4619092037057343',
    xszsapp: '4618295887225301'
  };

  const rolePromises = {};
  const metaCache = {};
  const dictCache = {};
  let userCache = null;

  function stuPrefix() {
    return (window.WebVpn && WebVpn.CIPHER && WebVpn.CIPHER.stu) ||
      '/https/77726476706e69737468656265737421e3e354d22f367d44300d8db9d6562d';
  }
  function appBase(app) { return stuPrefix() + '/xsfw/sys/' + app; }
  function safeJson(t) {
    if (t && typeof t === 'object') return t;
    try { return JSON.parse(t); } catch (e) { return null; }
  }
  function staleErr(msg) {
    const e = new Error(msg);
    e.stale = true;
    return e;
  }
  function isSuccess(j) {
    if (!j || typeof j !== 'object') return false;
    return j.code === 0 || j.code === '0' || j.returnCode === '#E000000000000' || j.resultCode === '00000';
  }
  function errMsg(j, fallback) {
    if (!j) return fallback;
    return j.msg || j.description || j.message || fallback;
  }

  /* ---------- 应用角色链（funauthapp 403 自愈） ---------- */
  async function ensureRole(app, force) {
    if (!app) return;
    if (force) delete rolePromises[app];
    if (!rolePromises[app]) {
      rolePromises[app] = (async () => {
        const g = await WebVpn.req(stuPrefix() + '/xsfw/sys/swpubapp/indexmenu/getAppConfig.do', {
          method: 'POST',
          form: { appId: APP_IDS[app] || app, appName: app },
          maxHops: 10
        });
        const gj = safeJson(g.body);
        const role = gj && gj.HEADER && Array.isArray(gj.HEADER.dropMenu) && gj.HEADER.dropMenu[0];
        if (!role || !role.id) throw new Error('学工应用角色获取失败');
        await WebVpn.req(stuPrefix() + '/xsfw/sys/funauthapp/api/changeAppRole/' + app + '/' + role.id + '.do', {
          method: 'POST',
          maxHops: 10
        });
        await WebVpn.req(stuPrefix() + '/xsfw/sys/swpubapp/userinfo/setXgCommonAppRole.do', {
          method: 'POST',
          form: { requestParamStr: JSON.stringify({ ROLEID: role.id }) },
          maxHops: 10
        });
      })().catch(e => { delete rolePromises[app]; throw e; });
    }
    return rolePromises[app];
  }

  async function withRole(app, fn, eager) {
    if (eager) await ensureRole(app, false);
    try {
      return await fn();
    } catch (e) {
      if (!e || !e.stale) throw e;
      await ensureRole(app, true);
      return fn();
    }
  }

  /* ---------- 四类正方 xsfw 请求包装 ---------- */
  /* 1. XGJSUTIL：form { data: JSON }，壳 { code:'0', data } 或 { returnCode:'#E000000000000', data } */
  async function xgPost(app, path, obj, opts = {}) {
    return withRole(app, async () => {
      const r = await WebVpn.req(appBase(app) + path, {
        method: 'POST',
        form: { data: JSON.stringify(obj === undefined ? {} : obj) },
        maxHops: 10
      });
      const j = safeJson(r.body);
      if (!j) throw staleErr(opts.err || '学工接口返回异常');
      if (isSuccess(j)) return opts.raw ? j : (j.data !== undefined ? j.data : j);
      if (j.code == 404) throw new Error('该功能未对你开放');
      throw new Error(errMsg(j, opts.err || '学工接口调用失败'));
    }, !!opts.eagerRole);
  }

  /* 2. COMMON：form { requestParamStr: JSON }，壳 { returnCode:'#E000000000000', data } */
  async function cmPost(app, path, obj, opts = {}) {
    return withRole(app, async () => {
      const r = await WebVpn.req(appBase(app) + path, {
        method: 'POST',
        form: { requestParamStr: JSON.stringify(obj === undefined ? {} : obj) },
        maxHops: 10
      });
      const j = safeJson(r.body);
      if (!j) throw staleErr(opts.err || '学工接口返回异常');
      if (isSuccess(j)) return opts.raw ? j : (j.data !== undefined ? j.data : null);
      throw new Error(errMsg(j, opts.err || '学工接口调用失败'));
    }, !!opts.eagerRole);
  }

  /* 3. emapTable / emapCard：平铺分页表单 -> datas.<action>.{ totalSize, rows } */
  async function emapTable(app, pagePath, action, params = {}, opts = {}) {
    return withRole(app, async () => {
      const form = Object.assign({ pageIndex: '1', pageSize: '20' }, params);
      Object.keys(form).forEach(k => {
        if (form[k] == null) delete form[k];
        else if (typeof form[k] !== 'string') form[k] = String(form[k]);
      });
      const r = await WebVpn.req(appBase(app) + pagePath + '/' + action + '.do', {
        method: 'POST',
        form,
        maxHops: 10
      });
      const j = safeJson(r.body);
      if (!j) throw staleErr(opts.err || '列表数据获取失败');
      const box = j.datas && j.datas[action];
      if (!box || !Array.isArray(box.rows)) {
        if (j.code && j.code !== '0' && j.code !== 0) throw new Error(errMsg(j, opts.err || '列表数据获取失败'));
        return { total: 0, pageSize: +(form.pageSize || 20), rows: [] };
      }
      return {
        total: +(box.totalSize != null ? box.totalSize : box.rows.length),
        pageSize: +(box.pageSize || form.pageSize || 20),
        rows: box.rows
      };
    }, !!opts.eagerRole);
  }

  /* 4. commoncall（DATAMODEL / MINE） */
  async function commonCall(app, model, params = {}, opts = {}) {
    const actionType = opts.actionType || 'DATAMODEL';
    const dmAction = opts.dataModelAction || 'QUERY';
    const op = opts.op || (dmAction === 'QUERY' ? 'callQuery' : 'call');
    return withRole(app, async () => {
      const r = await WebVpn.req(
        appBase(app) + '/commoncall/' + op + '/' + model + '-' + actionType + '-' + dmAction + '.do',
        {
          method: 'POST',
          form: {
            requestParams: JSON.stringify(params || {}),
            actionType,
            actionName: model,
            dataModelAction: dmAction
          },
          maxHops: 10
        }
      );
      const j = safeJson(r.body);
      if (!j) throw staleErr(opts.err || '数据查询失败');
      if (j.resultCode !== '00000' && j.code !== 0 && j.code !== '0') {
        throw new Error(errMsg(j, opts.err || '数据查询失败'));
      }
      return j.data != null ? j.data : [];
    }, !!opts.eagerRole);
  }

  /* 5. EMAP 页面元模型（*json=1）与字典下拉拉取 */
  async function pageMeta(app, pagePath, opts = {}) {
    const key = app + ':' + pagePath;
    if (!opts.force && metaCache[key]) return metaCache[key];
    return withRole(app, async () => {
      const r = await WebVpn.req(appBase(app) + pagePath, {
        method: 'POST',
        form: { '*json': '1' },
        maxHops: 10
      });
      const j = safeJson(r.body);
      if (!j || !Array.isArray(j.models)) throw staleErr('表单模型获取失败');
      metaCache[key] = j;
      return j;
    }, !!opts.eagerRole);
  }

  function findModelControls(meta, actionName) {
    if (!meta || !Array.isArray(meta.models)) return [];
    const m = meta.models.find(x => x && x.name === actionName);
    return (m && Array.isArray(m.controls)) ? m.controls : [];
  }

  async function codeDict(url) {
    if (!url) return [];
    let p = String(url).trim();
    if (/^https?:\/\/[^/]+/i.test(p)) p = p.replace(/^https?:\/\/[^/]+/i, '');
    if (!p.startsWith('/xsfw')) p = '/xsfw' + (p.startsWith('/') ? '' : '/') + p;
    if (dictCache[p]) return dictCache[p];
    try {
      const r = await WebVpn.req(stuPrefix() + p, { method: 'POST', form: {}, maxHops: 8 });
      const j = safeJson(r.body);
      let rows = [];
      if (Array.isArray(j)) rows = j;
      else if (j && j.datas && j.datas.code && Array.isArray(j.datas.code.rows)) rows = j.datas.code.rows;
      else if (j && Array.isArray(j.data)) rows = j.data;
      else if (j && j.datas) {
        const first = Object.values(j.datas).find(v => v && Array.isArray(v.rows));
        if (first) rows = first.rows;
      }
      const out = rows.map(it => ({
        id: String(it.id != null ? it.id : (it.DM != null ? it.DM : (it.WID != null ? it.WID : ''))),
        name: String(it.name != null ? it.name : (it.MC != null ? it.MC : (it.LABEL || ''))),
        pId: it.pId != null ? String(it.pId) : (it.LS != null ? String(it.LS) : '')
      })).filter(it => it.id !== '' && it.name !== '');
      if (out.length) dictCache[p] = out;
      return out;
    } catch (e) {
      return [];
    }
  }

  /* 6. EMAP 附件列表、上传、删除与提交（对应 emap-1.2.js cacheUpload / emapFileUpload） */
  function newFileToken() {
    let hex = '';
    for (let i = 0; i < 32; i++) hex += Math.floor(Math.random() * 16).toString(16);
    const scope = hex + String(Math.floor(Math.random() * 100));
    return { scope, token: scope + '1' };
  }
  function scopeOfToken(token) {
    const t = String(token || '').trim();
    return t.length > 1 ? t.slice(0, -1) : t;
  }
  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        const res = String(fr.result || '');
        const idx = res.indexOf(',');
        resolve(idx >= 0 ? res.slice(idx + 1) : res);
      };
      fr.onerror = () => reject(new Error('文件读取失败'));
      fr.readAsDataURL(file);
    });
  }

  async function attachments(token) {
    const tk = typeof token === 'object' && token ? (token.fileToken || token.token || '') : String(token || '').trim();
    if (!tk) return [];
    try {
      const r = await WebVpn.req(stuPrefix() + '/xsfw/sys/emapcomponent/file/getUploadedAttachment/' +
        encodeURIComponent(tk) + '.do', { method: 'POST', form: {}, maxHops: 8 });
      const j = safeJson(r.body);
      if (j && j.success && Array.isArray(j.items)) return j.items;
      if (j && Array.isArray(j.data)) return j.data;
    } catch (e) { /* 附件列表读取失败降级为空 */ }
    return [];
  }

  async function uploadFile(file, opts = {}) {
    if (!file) throw new Error('未选择文件');
    const maxBytes = (opts.maxSizeKb && Number(opts.maxSizeKb) > 0)
      ? Number(opts.maxSizeKb) * 1024 : 20 * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new Error(`文件过大，上限 ${Math.round(maxBytes / 1024 / 1024 * 10) / 10} MB`);
    }
    const pair = opts.token
      ? { token: String(opts.token), scope: opts.scope || scopeOfToken(opts.token) }
      : newFileToken();
    const storeId = opts.storeId || 'file';
    const isSingle = opts.isSingle === '1' || opts.limit === 1 ? '1' : '0';
    const fileB64 = await fileToBase64(file);
    const fields = {
      scope: pair.scope,
      fileToken: pair.token,
      size: String(opts.size || 0),
      type: Array.isArray(opts.type) ? opts.type.join(',') : String(opts.type || ''),
      storeId,
      isSingle,
      fileName: isSingle === '1' ? file.name : ''
    };
    if (isSingle === '1') fields.replaceMode = 'true';
    const paramName = opts.paramName || 'files[]';
    const mimeType = file.type || 'application/octet-stream';

    const tryPost = async endpoint => {
      const r = await WebVpn.req(stuPrefix() + '/xsfw/sys/emapcomponent/file/' + endpoint, {
        method: 'POST',
        multipart: { fields, fileField: paramName, fileName: file.name, mimeType, fileB64 },
        maxHops: 8
      });
      return safeJson(r.body);
    };

    const autoSave = opts.autoSave !== false;
    let j = autoSave ? await tryPost('uploadTempFileAsAttachment.do') : null;
    let formal = !!(autoSave && j && j.success);
    if (!j || !j.success) {
      const j2 = await tryPost('uploadTempFile.do');
      if (j2 && j2.success) { j = j2; formal = false; }
      else throw new Error((j2 && (j2.msg || j2.message)) || (j && (j.msg || j.message)) || '附件上传失败');
    }
    const item = Array.isArray(j.items) && j.items[0] ? j.items[0] : j;
    return {
      id: String(item.id || item.wid || ''),
      name: String(item.name || file.name),
      size: Number(item.size != null ? item.size : file.size) || 0,
      fileUrl: String(item.fileUrl || item.tempFileUrl || ''),
      formal,
      scope: pair.scope,
      token: pair.token
    };
  }

  async function deleteUploadedFile(id, opts = {}) {
    if (!id) return true;
    const formal = opts.formal !== false;
    if (formal) {
      const r = await WebVpn.req(
        stuPrefix() + '/xsfw/sys/emapcomponent/file/deleteFileByWid/' + encodeURIComponent(id) + '.do',
        { method: 'POST', form: {}, maxHops: 8 }
      );
      const j = safeJson(r.body);
      if (j && j.success) return true;
    }
    if (opts.token) {
      const scope = opts.scope || scopeOfToken(opts.token);
      const r = await WebVpn.req(stuPrefix() + '/xsfw/sys/emapcomponent/file/deleteTempFile.do', {
        method: 'POST',
        form: {
          scope,
          fileToken: opts.token,
          fileWid: id,
          attachmentParam: JSON.stringify({
            storeId: opts.storeId || 'file',
            items: [{ id, status: 'Delete' }]
          })
        },
        maxHops: 8
      });
      const j = safeJson(r.body);
      if (j && j.success) return true;
    }
    return false;
  }

  async function saveAttachments(token, opts = {}) {
    const tk = String(token || '').trim();
    if (!tk) return '';
    const scope = opts.scope || scopeOfToken(tk);
    const form = {
      scope,
      fileToken: tk,
      attachmentParam: JSON.stringify({
        storeId: opts.storeId || 'file',
        orderMap: opts.orderMap || {}
      })
    };
    if (Array.isArray(opts.deleteIds) && opts.deleteIds.length) {
      const wids = [];
      opts.deleteIds.forEach(x => {
        const base = String(x).replace(/_[12]$/, '');
        wids.push(base, base + '_1', base + '_2');
      });
      form.widsOfAttsToDelete = wids.join(',');
    }
    const r = await WebVpn.req(
      stuPrefix() + '/xsfw/sys/emapcomponent/file/saveAttachment/' +
        encodeURIComponent(scope) + '/' + encodeURIComponent(tk) + '.do',
      { method: 'POST', form, maxHops: 8 }
    );
    const j = safeJson(r.body);
    if (j && j.success === false) throw new Error(j.msg || '附件保存失败');
    return tk;
  }

  /* 7. 当前学工用户缓存（供需要 XSBH 的子系统复用） */
  function seedUser(u) {
    if (u && u.userId) userCache = u;
  }
  function clearUser() {
    userCache = null;
    for (const k of Object.keys(rolePromises)) delete rolePromises[k];
  }
  async function currentUser(force) {
    if (!force && userCache) return userCache;
    try {
      const u = await WebVpn.XG.userInfo();
      if (u && u.userId) { userCache = u; return u; }
    } catch (e) { /* 降级读本地学号 */ }
    const s = window.Store ? Store.state : null;
    const id = (s && (s.settings.webvpnUser || s.real.studentId)) || '';
    return { userId: id, userName: '' };
  }
  async function currentXsbh() {
    const u = await currentUser();
    if (!u || !u.userId) throw new Error('未能获取当前学号，请先在学工桌面登录');
    return String(u.userId);
  }

  /* 8. URL / 应用名 -> 内置路由解析 */
  const APP_ROUTE_RULES = [
    { re: /jjrlfxapp/i, nameRe: /节假日|离返校/, tab: 'xgjj' },
    { re: /tzggapp/i, nameRe: /公告|通知公告|信息公告/, tab: 'xgtz' },
    { re: /xsqjapp/i, nameRe: /请假/, tab: 'xgqj' },
    { re: /xszsapp/i, nameRe: /宿舍|住宿/, tab: 'xgzs' },
    { re: /zhcptybbapp/i, nameRe: /综合测评|综测/, tab: 'xgzc' },
    { re: /jxjapp/i, nameRe: /奖学金/, tab: 'xgjxj' },
    { re: /rychapp/i, nameRe: /荣誉称号|荣誉/, tab: 'xgry' },
    { re: /knsapp/i, nameRe: /困难生|贫困|资助认定/, tab: 'xgkns' },
    { re: /qgzxapp/i, nameRe: /勤工助学|勤工/, tab: 'xgqgzx' },
    { re: /zxdkapp/i, nameRe: /助学贷款|贷款/, tab: 'xgdk' }
  ];

  function resolveRoute(fwdz, title) {
    const url = String(fwdz || '').trim();
    const name = String(title || '').trim();
    if (url) {
      for (const r of APP_ROUTE_RULES) {
        if (r.re.test(url)) {
          const out = { tab: r.tab };
          if (r.tab === 'xgtz') {
            const m = url.match(/#\/ggll\/1\/([^/?#]+)/);
            if (m) out.ggdm = decodeURIComponent(m[1]);
          } else if (r.tab === 'xgqj' && /xfqj/i.test(url)) {
            out.sub = 'xfqj';
          } else if (r.tab === 'xgzc' && /cpgs/i.test(url)) {
            out.sub = 'cpgs';
          }
          return out;
        }
      }
    }
    if (name) {
      for (const r of APP_ROUTE_RULES) {
        if (r.nameRe.test(name)) return { tab: r.tab };
      }
    }
    return null;
  }

  /* 将相对或 stu.hfut.edu.cn 绝对地址统一转为 webvpn 路径（站外域名原样返回） */
  function toWebVpnPath(rawUrl) {
    const u = String(rawUrl || '').trim();
    if (!u) return '';
    const wv = u.match(/^https?:\/\/webvpn\.hfut\.edu\.cn(\/.+)$/i);
    if (wv) return wv[1];
    const stu = u.match(/^https?:\/\/stu\.hfut\.edu\.cn(?::\d+)?(\/.*)$/i);
    if (stu) return stuPrefix() + stu[1];
    if (/^https?:\/\//i.test(u)) return u;
    if (u.startsWith('/https/') || u.startsWith('/http/') || u.startsWith('/http-80/')) return u;
    if (u.startsWith('/xsfw')) return stuPrefix() + u;
    if (u.startsWith('/')) return stuPrefix() + '/xsfw' + u;
    return stuPrefix() + '/xsfw/' + u;
  }

  function officialPath(app, hash) {
    return stuPrefix() + '/xsfw/sys/' + app + '/*default/index.do' + (hash ? '#' + hash : '');
  }

  /* =========================================================
   * 各子系统接口集合
   * ========================================================= */
  const api = {
    APP_IDS,
    ensureRole,
    pageMeta,
    findModelControls,
    codeDict,
    newFileToken,
    scopeOfToken,
    attachments,
    uploadFile,
    deleteUploadedFile,
    saveAttachments,
    seedUser,
    clearUser,
    currentUser,
    currentXsbh,
    resolveRoute,
    toWebVpnPath,
    officialPath,

    /* ---- 1. 桌面通知/消息/平台搜索 (xggzptapp) ---- */
    noticeQuickList(pageNum = 1, pageSize = 10) {
      return xgPost('xggzptapp', '/modules/tz/getTz.do', { PAGENUM: pageNum, PAGESIZE: pageSize });
    },
    noticeQuickDetail(ggdm) {
      return xgPost('xggzptapp', '/modules/tz/getTzDetail.do', { GGDM: ggdm }, { err: '公告详情获取失败' });
    },
    msgList(pageNumber = 1, pageSize = 20, read = false, querySetting = '[]') {
      const p = read ? '/modules/pubWork/getMsgReadList.do' : '/modules/pubWork/getMsgList.do';
      return xgPost('xggzptapp', p, { pageNumber, pageSize, querySetting }, { err: '消息列表获取失败' });
    },
    unreadMsgNum(querySetting = '[]') {
      return xgPost('xggzptapp', '/modules/pubWork/getUnreadMsgNum.do', { querySetting })
        .then(d => +(d && d.NUM != null ? d.NUM : 0))
        .catch(() => 0);
    },
    readMsg(wid, querySetting = '[]') {
      const payload = wid ? { WID: wid } : { querySetting };
      return xgPost('xggzptapp', '/modules/pubWork/readMsg.do', payload, { raw: true, err: '标记已读失败' });
    },
    platformSearchCount(keyword, type = '0') {
      return xgPost('xggzptapp', '/modules/pubSearch/getMessageNum.do', {
        TYPE: String(type), KEYWORD: keyword || ''
      });
    },
    platformSearch(keyword, type = '0', pageNum = 1, pageSize = 10) {
      return xgPost('xggzptapp', '/modules/pubSearch/getSearchReaultByKeyWord.do', {
        PAGENUM: pageNum, PAGESIZE: pageSize, TYPE: String(type), KEYWORD: keyword || ''
      });
    },

    /* ---- 2. 通知公告系统 (tzggapp) ---- */
    tzColumns() {
      return xgPost('tzggapp', '/ggll/getLoadUserLmInfos.do', {}, { err: '公告栏目获取失败' });
    },
    tzList({ lmdm = 'ALL_LMDM', pageIndex = 1, pageSize = 15, keyword = '' } = {}) {
      const qs = [];
      if (lmdm && lmdm !== 'ALL_LMDM') {
        qs.push({ caption: '栏目代码', name: 'LMDM', value: lmdm, builder: 'equal', linkOpt: 'AND' });
      }
      if (keyword && keyword.trim()) {
        qs.push({ caption: '公告标题', name: 'GGBT', value: keyword.trim(), builder: 'include', linkOpt: 'AND' });
      }
      const params = { pageIndex, pageSize };
      if (qs.length) params.querySetting = JSON.stringify(qs);
      else if (lmdm) params.LMDM = lmdm;
      return emapTable('tzggapp', '/modules/ggll', 'cxlmxdggxx', params, { err: '公告列表获取失败' });
    },
    tzDetail(ggdm, lmdm = 'ALL_LMDM') {
      const qs = [];
      if (lmdm && lmdm !== 'ALL_LMDM') {
        qs.push({ caption: '栏目代码', name: 'LMDM', value: lmdm, builder: 'equal', linkOpt: 'AND' });
      }
      return xgPost('tzggapp', '/ggll/loadNoticeDetailInfo.do', {
        GGDM: ggdm, querySetting: JSON.stringify(qs)
      }, { err: '公告详情获取失败' });
    },
    tzSaveState(ggdm, lx = '1', blsm = '') {
      const body = { GGDM: ggdm, LX: String(lx) };
      if (String(lx) === '2') body.BLSM = blsm || '';
      return xgPost('tzggapp', '/modules/dzTzggll/saveXx.do', body, { raw: true, err: '操作失败' });
    },

    /* ---- 3. 节假日离返校 (jjrlfxapp，含完整申请/修改/撤回/延期) ---- */
    jjIndexPage() {
      return xgPost('jjrlfxapp', '/modules/apply/getStuIndexPage.do', {}, {
        eagerRole: true, err: '节假日首页状态获取失败'
      });
    },
    jjAuditLog(wid) {
      return xgPost('jjrlfxapp', '/modules/apply/getAuditLog.do', { YWZJ: wid }, {
        eagerRole: true, err: '审核流程获取失败'
      });
    },
    jjQxlxInfos(jjrqxlx) {
      return cmPost('jjrlfxapp', '/modules/apply/getQxlxInfos.do', { JJRQXLX: String(jjrqxlx) }, {
        eagerRole: true, err: '去向选项获取失败'
      });
    },
    jjStudentJbxx(xsbh) {
      return commonCall('jjrlfxapp', 'T_XG_JBXX', { XSBH: xsbh }, { eagerRole: true })
        .then(arr => (Array.isArray(arr) && arr[0]) || null)
        .catch(() => null);
    },
    jjFormMeta() {
      return pageMeta('jjrlfxapp', '/modules/register.do', { eagerRole: true });
    },
    jjSaveRegister(data, mxData) {
      return xgPost('jjrlfxapp', '/modules/holiday/SaveRegister.do', { data, mxData }, {
        eagerRole: true, raw: true, err: '离返校登记提交失败'
      });
    },
    jjBackApply(wid) {
      return xgPost('jjrlfxapp', '/modules/holiday/backApply.do', { WID: wid }, {
        eagerRole: true, raw: true, err: '撤回申请失败'
      });
    },
    jjQueryDelay({ xsbh, djxn, jjrdm }) {
      return cmPost('jjrlfxapp', '/modules/holiday/queryReturnSchool.do', {
        XSBH: xsbh, DJXN: djxn, JJRDM: jjrdm
      }, { eagerRole: true }).catch(() => null);
    },
    jjUpdateDelay(param) {
      return cmPost('jjrlfxapp', '/modules/holiday/updateReturnInfo.do', param, {
        eagerRole: true, raw: true, err: '延期返校登记失败'
      });
    },

    /* ---- 4. 学生请假 / 学风请假 (xsqjapp) ---- */
    _qjMod(kind) { return kind === 'xfqj' ? 'xfleaveApply' : 'leaveApply'; },
    qjAppliedDays(xsbh, kind = 'wdqj') {
      return cmPost('xsqjapp', '/modules/' + this._qjMod(kind) + '/getAppliedDays.do', { XSBH: xsbh });
    },
    qjNoRemove(xsbh, kind = 'wdqj') {
      return cmPost('xsqjapp', '/modules/' + this._qjMod(kind) + '/getNoRemoveLeave.do', { XSBH: xsbh });
    },
    qjLeaveTypes(xsbh, kind = 'wdqj', lxdm) {
      const p = { XSBH: xsbh };
      if (lxdm) p.LXDM = lxdm;
      return cmPost('xsqjapp', '/modules/' + this._qjMod(kind) + '/getLeaveType.do', p);
    },
    qjTypeInfo(lxdm, kind = 'wdqj') {
      return xgPost('xsqjapp', '/modules/' + this._qjMod(kind) + '/getQjlxInfo.do', { LXDM: lxdm });
    },
    qjList(xsbh, kind = 'wdqj', pageIndex = 1, pageSize = 20) {
      const action = kind === 'xfqj' ? 'xfqjbg' : 'wdqjbg';
      return emapTable('xsqjapp', '/modules/' + kind, action, { pageIndex, pageSize, XSBH: xsbh }, {
        err: '请假记录获取失败'
      });
    },
    qjCheckDate(qjrqs, xsbh, kind = 'wdqj') {
      return cmPost('xsqjapp', '/modules/' + this._qjMod(kind) + '/checkLeaveDate.do', {
        QJRQS: Array.isArray(qjrqs) ? qjrqs.join(',') : qjrqs, XSBH: xsbh
      });
    },
    qjCaseByType(params, kind = 'wdqj') {
      return cmPost('xsqjapp', '/modules/' + this._qjMod(kind) + '/getCaseByType.do', params);
    },
    qjNextState(params, kind = 'wdqj') {
      return cmPost('xsqjapp', '/modules/' + this._qjMod(kind) + '/getNextState.do', params).catch(() => null);
    },
    qjDates(sqbh, kind = 'wdqj') {
      return cmPost('xsqjapp', '/modules/' + this._qjMod(kind) + '/getLeaveDates.do', { SQBH: sqbh }).catch(() => []);
    },
    qjStateInfo(params, kind = 'wdqj') {
      return cmPost('xsqjapp', '/modules/' + this._qjMod(kind) + '/getStateInfo.do', params).catch(() => []);
    },
    async qjDetail(sqbh, kind = 'wdqj') {
      const action = kind === 'xfqj' ? 'xfqjxqbd' : 'qjxqbd';
      try {
        const rows = await commonCall('xsqjapp', action, { SQBH: sqbh }, { actionType: 'MINE' });
        if (Array.isArray(rows) && rows[0]) return rows[0];
      } catch (e) { /* 回退到 emap 表单 action */ }
      const tbl = await emapTable('xsqjapp', '/modules/' + kind, action, { SQBH: sqbh, pageSize: 1 });
      return (tbl.rows && tbl.rows[0]) || null;
    },
    async qjStudentBase(xsbh, kind = 'wdqj') {
      try {
        const rows = await commonCall('xsqjapp', 'qjsqbd_jbxx', { XSBH: xsbh }, { actionType: 'MINE' });
        if (Array.isArray(rows) && rows[0]) return rows[0];
      } catch (e) { /* 可选 */ }
      try {
        const tbl = await emapTable('xsqjapp', '/modules/' + kind, 'qjsqbd_jbxx', { XSBH: xsbh, pageSize: 1 });
        return (tbl.rows && tbl.rows[0]) || null;
      } catch (e) { return null; }
    },
    qjSave(payload, isEdit = false, kind = 'wdqj') {
      const ep = isEdit ? '/editLeaveApply.do' : '/addLeaveApply.do';
      return xgPost('xsqjapp', '/modules/' + this._qjMod(kind) + ep, payload, {
        raw: true, err: '请假提交失败'
      });
    },
    qjBack(sqbh, kind = 'wdqj') {
      return cmPost('xsqjapp', '/modules/' + this._qjMod(kind) + '/backleaveApply.do', { SQBH: sqbh }, {
        raw: true, err: '撤回请假失败'
      });
    },
    qjDelete(sqbh, kind = 'wdqj') {
      return cmPost('xsqjapp', '/modules/' + this._qjMod(kind) + '/delleaveApply.do', { SQBH: sqbh }, {
        raw: true, err: '删除请假失败'
      });
    },

    /* ---- 5. 宿舍住宿 (xszsapp) ---- */
    zsAddress() {
      return xgPost('xszsapp', '/modules/studentApplyDorm/getStudentAddress.do', {});
    },
    zsDormInfo() {
      return xgPost('xszsapp', '/modules/studentApplyDorm/getStudentDormInfo.do', {});
    },
    zsDormRecord() {
      return xgPost('xszsapp', '/modules/studentApplyDorm/getStudentDorm.do', {}).catch(() => []);
    },
    zsApplyList() {
      return xgPost('xszsapp', '/modules/studentApplyDorm/getDormApplyInfo.do', {});
    },
    zsApplyDetail(wid) {
      return xgPost('xszsapp', '/modules/studentApplyDorm/getApplyDetail.do', { WID: wid });
    },
    zsAuditLog(ywzj, sldm) {
      return xgPost('xszsapp', '/modules/studentApplyDorm/getrzInfoByYwzj.do', {
        YWZJ: ywzj, LCDM: 'XSXSSQSHLC', SLDM: sldm || ''
      }).catch(() => []);
    },
    zsRecall(wid) {
      return xgPost('xszsapp', '/modules/studentApplyDorm/recallStuApply.do', { WID: wid }, {
        raw: true, err: '撤回住宿申请失败'
      });
    },

    /* ---- 6. 综合测评 (zhcptybbapp) ---- */
    zcInit() {
      return xgPost('zhcptybbapp', '/modules/evaluationApplyController/getPageInitParams.do', {}, {
        err: '综合测评初始化失败'
      });
    },
    zcXnxq() {
      return xgPost('zhcptybbapp', '/modules/evaluationApplyController/getCpxnxq.do', {}).catch(() => null);
    },
    zcTjxx() {
      return xgPost('zhcptybbapp', '/modules/selfEvaluation/getTjxx.do', {}).catch(() => null);
    },
    zcProcess({ cpxn, cpxq, bjdm, pcdm }) {
      return xgPost('zhcptybbapp', '/modules/evaluationApplyController/getEvaluationProcess.do', {
        CPXN: cpxn, CPXQ: cpxq, BJDM: bjdm, PCDM: pcdm
      });
    },
    zcResults({ cpxn, cpxq }) {
      return xgPost('zhcptybbapp', '/modules/evaluationApplyController/getEvaluationResultsByXn.do', {
        CPXN: cpxn, CPXQ: cpxq
      }).catch(() => null);
    },
    zcRadar({ cpxn, cpxq }) {
      return xgPost('zhcptybbapp', '/modules/evaluationApplyController/getRedar.do', {
        CPXN: cpxn, CPXQ: cpxq
      }).catch(() => []);
    },
    zcAuditLog(ywzj, pageIndex = 1, pageSize = 20) {
      if (!ywzj) return Promise.resolve({ total: 0, rows: [] });
      return emapTable('zhcptybbapp', '/modules/cpsq', 'zhcpcxshrz', { pageIndex, pageSize, YWZJ: ywzj })
        .catch(() => ({ total: 0, rows: [] }));
    },
    zcPublicity(pcdm, pageIndex = 1, pageSize = 20) {
      return emapTable('zhcptybbapp', '/modules/cpgs', 'cpgs_cpgsbg', {
        pageIndex, pageSize, PCDM: pcdm || ''
      }).catch(() => ({ total: 0, rows: [] }));
    },

    /* ---- 7. 奖学金 (jxjapp) ---- */
    jxjAvailable({ xsbh, tj = '1', fhtj = '', pageIndex = 1, pageSize = 20 }) {
      return emapTable('jxjapp', '/modules/apply', 'xsdcxjzxx', {
        pageIndex, pageSize,
        XSBH: xsbh, XSBH1: xsbh, XSBH2: xsbh, XSBH3: xsbh,
        TJ1: tj, TJ2: tj, TJ3: tj, FHTJ: fhtj
      });
    },
    jxjCanApply(xsbh, pageNum = 1, pageSize = 20) {
      return cmPost('jxjapp', '/modules/scholarShipApply/getStuCanApply.do', {
        XSBH: xsbh, TAG: '1', PAGENUM: pageNum, PAGESIZE: pageSize, QUERY_MORE: ''
      }).catch(() => []);
    },
    jxjMyApplies({ xsbh, pageIndex = 1, pageSize = 20 }) {
      return emapTable('jxjapp', '/modules/apply', 'cxxsysqjxjjl', { pageIndex, pageSize, XSBH: xsbh });
    },
    jxjZnbm({ xsbh, pageIndex = 1, pageSize = 20 }) {
      return emapTable('jxjapp', '/modules/apply', 'xsdcxznbmjzxx', {
        pageIndex, pageSize, XSBH: xsbh, XSBH1: xsbh
      }).catch(() => ({ total: 0, rows: [] }));
    },
    jxjZnbmNote() {
      return cmPost('jxjapp', '/modules/StudentApplyZnbm/queryZnbmSbsm.do', {}).catch(() => null);
    },
    jxjDetail(wid) {
      return cmPost('jxjapp', '/modules/scholarShipApply/getScholarShipInfo.do', { WID: wid });
    },
    jxjAuditLog({ ywzj, lcdm, jxjdm }) {
      return cmPost('jxjapp', '/modules/scholarShipApply/getrzInfoByYwzj.do', {
        YWZJ: ywzj, LCDM: lcdm || '', JXJDM: jxjdm || ''
      }).catch(() => []);
    },
    jxjRecall(wid) {
      return cmPost('jxjapp', '/modules/scholarShipApply/backScholarShipApply.do', { WID: wid }, {
        raw: true, err: '撤回奖学金申请失败'
      });
    },

    /* ---- 8. 荣誉称号 (rychapp) ---- */
    ryPersonal({ xsbh, tj = '1', fhtj = '', pageIndex = 1, pageSize = 20 }) {
      return emapTable('rychapp', '/modules/apply', 'xsdcxgrrychjxxx', {
        pageIndex, pageSize, XSBH: xsbh, XSBH1: xsbh, TJ1: tj, TJ2: tj, TJ3: tj, FHTJ: fhtj
      });
    },
    ryPersonalV2({ tjlx = '1', fhtj = '', pageNum = 1, pageSize = 20 } = {}) {
      return xgPost('rychapp', '/modules/studentApply/getJxsqInfo.do', {
        TJLX: String(tjlx), FHTJ: fhtj, querySetting: '[]', PAGENUM: pageNum, PAGESIZE: pageSize
      }).catch(() => ({ total: 0, DATAS: [] }));
    },
    ryGroup({ pageIndex = 1, pageSize = 20 } = {}) {
      return emapTable('rychapp', '/modules/apply', 'cxksqjtrych', { pageIndex, pageSize })
        .catch(() => ({ total: 0, rows: [] }));
    },
    ryMyApplies({ pageIndex = 1, pageSize = 20 } = {}) {
      return emapTable('rychapp', '/modules/apply', 'xsdcxysqrychxx', {
        pageIndex, pageSize, querySetting: '[]'
      });
    },
    ryDetail(wid, type = '1') {
      return cmPost('rychapp', '/modules/studentApply/getHonorInfo.do', { WID: wid, RYCH_TYPE: String(type) });
    },
    ryAuditLog({ ywzj, rychdm }) {
      return cmPost('rychapp', '/modules/studentApply/getrzInfoByYwzj.do', {
        YWZJ: ywzj, LCDM: 'RYCHSHLC', RYCHDM: rychdm || ''
      }).catch(() => []);
    },
    ryRecall(wid, type = '1') {
      return cmPost('rychapp', '/modules/studentApply/backHonorApply.do', { WID: wid, RYCH_TYPE: String(type) }, {
        raw: true, err: '撤回荣誉申请失败'
      });
    },

    /* ---- 9. 困难生认定 (knsapp) ---- */
    knsSet() {
      return cmPost('knsapp', '/modules/poorApply/getPoorSet.do', {});
    },
    knsTimeRange() {
      return xgPost('knsapp', '/modules/poorApply/getTimeRange.do', {});
    },
    knsState() {
      return cmPost('knsapp', '/modules/poorApply/getStudentPoorState.do', {}).catch(() => null);
    },
    knsCurrent() {
      return cmPost('knsapp', '/modules/poorApply/getStuApplyPoorInfo.do', {}).catch(() => null);
    },
    knsHistory() {
      return cmPost('knsapp', '/modules/poorApply/getAllPoorHistory.do', {}).catch(() => []);
    },
    knsQuestionExists() {
      return cmPost('knsapp', '/modules/poorApply/validateStuExistsQuestion.do', {}).catch(() => null);
    },
    knsPublicity(pageIndex = 1, pageSize = 20) {
      return emapTable('knsapp', '/modules/knsgs', 'hqgsxxkp', { pageIndex, pageSize, GSFW: '1' })
        .catch(() => ({ total: 0, rows: [] }));
    },
    knsClassEval(pageIndex = 1, pageSize = 20) {
      return emapTable('knsapp', '/modules/bjpydf', 'bjpydfbgxx', { pageIndex, pageSize })
        .catch(() => ({ total: 0, rows: [] }));
    },

    /* ---- 10. 勤工助学 (qgzxapp) ---- */
    qgSetting() {
      return cmPost('qgzxapp', '/modules/qgzx/studentApplyJob/queryApplyJobSetting.do', {});
    },
    qgProcess() {
      return cmPost('qgzxapp', '/modules/qgzx/studentApplyJob/checkStudentApplyProcess.do', {});
    },
    qgAuditCount() {
      return cmPost('qgzxapp', '/modules/qgzx/studentApplyJob/queryStudentApplyAudit.do', {}).catch(() => null);
    },
    qgRecords() {
      return cmPost('qgzxapp', '/modules/qgzx/studentApplyJob/queryStudentApplyRecord.do', {}).catch(() => []);
    },
    qgMyJobs() {
      return xgPost('qgzxapp', '/modules/qgzx/studentApplyJob/queryStudentJobs.do', {}).catch(() => ({}));
    },
    qgSalary(gwdm) {
      return cmPost('qgzxapp', '/modules/qgzx/studentApplyJob/queryStudentJobSalary.do', { GWDM: gwdm });
    },
    qgFreeTime() {
      return cmPost('qgzxapp', '/modules/qgzx/studentApplyJob/queryStudentFreeTime.do', {}).catch(() => []);
    },
    qgSystemTimeSlots() {
      return cmPost('qgzxapp', '/modules/qgzx/jobManagement/queryFreeTime.do', {}).catch(() => []);
    },
    qgSaveFreeTime(slots) {
      return xgPost('qgzxapp', '/modules/qgzx/studentApplyJob/saveStudentFreeTime.do', slots, {
        raw: true, err: '保存空余时间失败'
      });
    },
    qgAvailableJobs() {
      return cmPost('qgzxapp', '/modules/qgzx/studentApplyJob/queryApplyJobALL.do', {})
        .catch(() => cmPost('qgzxapp', '/modules/qgzx/studentApplyJob/queryApplyJobs.do', {}).catch(() => []));
    },
    qgJobDetail(gwdm) {
      return cmPost('qgzxapp', '/modules/qgzx/studentApplyJob/queryApplyJobDetail.do', { GWDM: gwdm })
        .catch(() => cmPost('qgzxapp', '/modules/qgzx/studentApplyJob/queryApplyJobInfo.do', { GWDM: gwdm }));
    },
    qgJobAudit(gwdm) {
      return cmPost('qgzxapp', '/modules/qgzx/studentApplyJob/queryAuditProcess.do', { GWDM: gwdm }).catch(() => []);
    },

    /* ---- 11. 助学贷款 (zxdkapp) ---- */
    dkFlags() {
      return xgPost('zxdkapp', '/modules/loanStudent/getStuApplyInfo.do', {});
    },
    dkLoanSet() {
      return cmPost('zxdkapp', '/modules/loanStudent/getLoanSet.do', {}).catch(() => null);
    },
    dkCheckSyd() {
      return xgPost('zxdkapp', '/modules/loanStudent/checkSyddk.do', {}).catch(() => null);
    },
    dkCheckYx() {
      return xgPost('zxdkapp', '/modules/DkyxApplyController/checkDkyx.do', {}).catch(() => null);
    },
    dkCheckFamily() {
      return xgPost('zxdkapp', '/modules/loanStudent/checkStudentFamily.do', {}).catch(() => null);
    },
    dkTable(action = 'xsdksqjl', pageIndex = 1, pageSize = 20) {
      return emapTable('zxdkapp', '/modules/stu_loan', action, { pageIndex, pageSize })
        .catch(() => ({ total: 0, rows: [] }));
    },
    dkDetail(dkbm) {
      return cmPost('zxdkapp', '/modules/loanStudent/getLoanApplyInfo.do', { DKBM: dkbm });
    }
  };

  /* 挂载到 WebVpn.XG（保留既有 userInfo/photo/notices/messages/cyfw/groups/apps/jjSettings/jjHistory/jjDetail） */
  if (window.WebVpn && WebVpn.XG) {
    Object.assign(WebVpn.XG, api);
    window.XG = WebVpn.XG;
  } else {
    window.XG = api;
  }
})();
