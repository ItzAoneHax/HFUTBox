/* =========================================================
 * 慧新易校接口层（合肥工业大学）
 *  - 经本地 server.py 的 /hx_proxy 转发到学校服务器
 *  - 登录：berserker-auth（snoNew + 安全键盘加密）；收费：charge / blade-pay
 *    （小写 bearer + charge 客户端 Basic 凭据）
 * ========================================================= */
(function () {
  'use strict';

  const BASE = '';   // 同源代理

  /* APK 异步桥回调登记：requestAsync 在后台线程做 HTTP，完成后回调 __hxCB(id, json) */
  let cbSeq = 0;
  const cbWaiting = {};
  window.__hxCB = (id, out) => {
    const fn = cbWaiting[id];
    if (fn) { delete cbWaiting[id]; fn(out); }
  };
  function nativeRequest(payload) {
    return new Promise((resolve, reject) => {
      const id = 'hx' + (++cbSeq);
      const timer = setTimeout(() => {
        delete cbWaiting[id];
        reject(new Error('原生请求超时（35s）'));
      }, 35000);
      cbWaiting[id] = out => { clearTimeout(timer); resolve(out); };
      try {
        HXNative.requestAsync(payload, `window.__hxCB('${id}',`);
      } catch (e) {
        clearTimeout(timer); delete cbWaiting[id]; reject(e);
      }
    });
  }

  // 两条传输路径共用错误分类。只判断状态与错误字段，避免把消息列表的正文当成登录失败。
  function hxError(kind, message) {
    return Object.assign(new Error(message), {kind});
  }
  function readResult(out, signingIn) {
    const status = Number(out.status);
    let data;
    try { data = JSON.parse(out.body); } catch { data = {raw:out.body}; }
    const code = Number(data?.code ?? data?.status);
    const reason = [data?.message, data?.msg, data?.error, data?.error_description, data?.errmsg,
      data?.map?.tipinfo, data?.data?.message, data?.data?.msg, data?.data?.errmsg,
      typeof data === 'string' ? data : data?.raw].filter(t => typeof t === 'string').join(' ');
    if (status === 403 || code === 403 || /越权访问|权限不足|无权访问|拒绝访问|没有访问权限|access.denied|forbidden|insufficient_scope/i.test(reason))
      throw hxError('denied','慧新易校拒绝访问，请在官方应用中核对权限');
    if (signingIn && (status === 401 || code === 401))
      throw hxError('login','慧新易校登录失败，请核对账号');
    if (status === 401 || code === 401 || /(?:登录|会话|令牌|token)(?:状态|信息)?(?:已)?(?:过期|失效)|invalid_token|token expired/i.test(reason))
      throw hxError('expired','登录已失效，请重新登录');
    if (out.error || !status) throw hxError('network','网络连接失败');
    if (status === 429) throw hxError('limited','请求频繁，请稍后再试');
    if (status >= 500) throw hxError('server','慧新易校暂时不可用');
    return {status, data};
  }

  async function call(path, { method = 'GET', body = null, headers = {} } = {}) {
    const payload = JSON.stringify({path, method, body, headers});
    let out;
    try {
      if (window.HXNative) {
        out = HXNative.requestAsync ? await nativeRequest(payload) : HXNative.request(payload);
        if (typeof out === 'string') out = JSON.parse(out);
      } else {
        const res = await fetch(BASE + '/hx_proxy', {
          method:'POST', headers:{'Content-Type':'application/json'}, body:payload
        });
        out = res.ok ? await res.json() : {status:res.status};
      }
    } catch {
      throw hxError('network','网络连接失败');
    }
    return readResult(out,body?.grant_type === "password");
  }

  /* 从 showData / 原文中解析金额与电量 */
  function parseElec(resp) {
    const out = { ok: false, yuan: null, kwh: null, text: '' };
    const raw = typeof resp.data?.raw === 'string' ? resp.data.raw : JSON.stringify(resp.data || {});
    if (!/success|操作成功/.test(raw)) {
      const m = raw.match(/"message"\s*:\s*"([^"]+)"/);
      out.text = m ? m[1] : '查询失败';
      return out;
    }
    out.ok = true;
    const show = resp.data?.map?.showData || {};
    const merged = Object.keys(show).map(k => k + ' ' + show[k]).join('\n');
    const y = merged.match(/剩余金额[^0-9-]*(-?[0-9][0-9.]*)/) || raw.match(/剩余金额[^0-9-]*(-?[0-9][0-9.]*)/);
    const k = merged.match(/剩余电量[^0-9-]*(-?[0-9][0-9.]*)/) || raw.match(/剩余电量[^0-9-]*(-?[0-9][0-9.]*)/);
    if (y) out.yuan = parseFloat(y[1]);
    if (k) out.kwh = parseFloat(k[1]);
    out.text = merged || raw;
    out.payload = resp.data?.map?.data || null;   // 充值 step1 需要原样回传
    return out;
  }

  /* 安全键盘编码（/berserker-secure/keyboard?order=0 的键位图固定顺序）：
   * 数字 0-9；字母按 QWERTY 排列；符号按服务端 29 键顺序。
   * snoNew 登录要求提交点按出的乱序字符 + "$1$" + uuid。 */
  const KB_LOWER = 'qwertyuiopasdfghjklzxcvbnm';
  const KB_UPPER = 'QWERTYUIOPASDFGHJKLZXCVBNM';
  const KB_SYMBOLS = ['*', '\\', '-', '[', ']', '{', '}', '/', '!', ',', '<', '>', '?', '~',
    '&', '@', '#', '.', ':', '+', '|', '`', '%', "'", '$', ';', '^', '"', '_'];
  function kbPick(map, i) {
    const s = String(map || '');
    if (i < 0 || i >= s.length) throw new Error('安全键盘未返回该密码字符');
    return s[i];
  }
  function encodeKeyboardPwd(kb, pwd) {
    if (!kb || !kb.uuid) throw new Error('未获取到登录安全键盘');
    let out = '';
    for (const ch of String(pwd || '')) {
      if (ch >= '0' && ch <= '9') out += kbPick(kb.numberKeyboard, ch.charCodeAt(0) - 48);
      else if (ch >= 'a' && ch <= 'z') out += kbPick(kb.lowerLetterKeyboard, KB_LOWER.indexOf(ch));
      else if (ch >= 'A' && ch <= 'Z') out += kbPick(kb.upperLetterKeyboard, KB_UPPER.indexOf(ch));
      else {
        const i = KB_SYMBOLS.indexOf(ch);
        if (i < 0) throw new Error('密码包含安全键盘不支持的字符');
        out += kbPick(kb.symbolKeyboard, i);
      }
    }
    return out + '$1$' + kb.uuid;
  }

  const HuiXin = {
    BASIC: 'Basic ' + btoa('mobile_service_platform:mobile_service_platform_secret'),
    CHARGE_BASIC: 'Basic ' + btoa('charge:charge_secret'),

    /* 收费服务（charge / blade-pay）要求：小写 bearer + charge 客户端 Basic */
    chargeHeaders(auth) {
      return { 'synjones-auth': 'bearer ' + auth, Authorization: this.CHARGE_BASIC };
    },

    /* ---- 登录：学号 + 密码 ----
     * 旧 logintype=sno 已停用（8016 无该认证方式）。现走 snoNew：
     * 先取安全键盘（纯数字用 Number，含字母/符号用 Standard），把明文每位换成
     * 键位图对应的乱序字符，再提交 "<乱序串>$1$<uuid>"。 */
    async login(sid, pwd) {
      const numeric = /^[0-9]+$/.test(String(pwd || ''));
      const k = await call('berserker-secure/keyboard?type=' + (numeric ? 'Number' : 'Standard') + '&order=0');
      const kb = k.data && k.data.data;
      const r = await call('berserker-auth/oauth/token', {
        method: 'POST',
        body: {
          username: sid, password: encodeKeyboardPwd(kb, pwd),
          grant_type: 'password', scope: 'all', logintype: 'snoNew',
          loginFrom: 'app', device_token: 'h5'
        },
        headers: { Authorization: this.BASIC }
      });
      if (r.data && r.data.access_token) return r.data.access_token;
      throw new Error(r.data?.message || '登录失败，请检查学号密码');
    },

    /* ---- 校园卡信息（余额） ---- */
    async cardInfo(auth) {
      const r = await call('berserker-app/ykt/tsm/getCampusCards', {
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return r.data;
    },

    /* ---- 合肥校区（翡翠湖/屯溪路）：楼栋列表 level=1，房间列表 level=2；feeitemid=408 ---- */
    async hefeiOptions(auth, building) {
      const body = { feeitemid: 408, type: 'select', campus: '1sh' };
      if (building == null) body.level = '1';
      else { body.level = '2'; body.building = building; }
      const r = await call('charge/feeitem/getThirdData', {
        method: 'POST', body,
        headers: this.chargeHeaders(auth)
      });
      return (r.data && r.data.map && r.data.map.data) || [];
    },

    /* ---- 电费查询 ----
     * 宣城:  feeitemid=414, room='300'+楼栋+寝室+表尾, level/campus 为空
     * 合肥:  feeitemid=408, building+room 来自级联选择, campus='1sh', level='1'
     */
    async queryElec(auth, params) {
      const body = { feeitemid: params.feeitemid, type: 'IEC' };
      if (params.room != null) body.room = params.room;
      if (params.level != null) body.level = params.level;
      if (params.campus != null) body.campus = params.campus;
      if (params.building != null) body.building = params.building;
      const r = await call('charge/feeitem/getThirdData', {
        method: 'POST', body,
        headers: this.chargeHeaders(auth)
      });
      return parseElec(r);
    },

    /* 宣城双表自动探测：表尾号 照明[11,21] 空调[12,22]，返回成功者 */
    async queryXuancheng(auth, building, room, meter) {
      const ends = meter === 'light' ? ['11', '21'] : ['12', '22'];
      let lastFail = null;
      for (const end of ends) {
        const code = '300' + String(building) + String(room) + end;
        const r = await this.queryElec(auth, { feeitemid: 414, room: code });
        if (r.ok) return { ...r, end, code };
        lastFail = r;
      }
      return { ok: false, text: (lastFail && lastFail.text) || '查询失败' };
    },

    /* ---- 校园服务清单（真实大厅应用，2026-12-24 按 showFeeitem 重新核对） ----
     * 缴费类 feeitemid：电费 合肥=408 / 屯溪路研一研三=415 / 宣城=414，
     * 洗衣机充值(智慧笑联)=416，浴室充值(凯路水控)=合肥 448 / 宣城 445
     * （410/442/418 等为学校早期重复配置，取最新生效项） */
    async hallApps(auth) {
      const r = await call('berserker-app/app/getAllApps?platType=app&userType=user', {
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return (r.data && r.data.data) || [];
    },

    /* ---- 按手机号查询第三方缴费账户（洗衣/浴室）
     * 实测返回 { map: { showData:{...}, data:{...}, tipinfo } }，
     * 查不到时 map.tipinfo 为官方提示原文、map.data 为空 ---- */
    async feeitemQuery(auth, { feeitemid, telPhone }) {
      const r = await call('charge/feeitem/getThirdData', {
        method: 'POST',
        body: { feeitemid, type: 'IEC', level: 0, telPhone },
        headers: this.chargeHeaders(auth)
      });
      return r.data;
    },

    /* ---- 缴费账单（真实充值流水，对任意 feeitemid 有效） ---- */
    async turnover(auth, feeitemid) {
      const r = await call('charge/turnover/personal_data?feeitemid=' + feeitemid + '&flag=3', {
        headers: this.chargeHeaders(auth)
      });
      return (r.data && Array.isArray(r.data.list)) ? r.data.list : [];
    },

    /* ---- 校园卡账户列表（含挂失状态/余额/有效期） ---- */
    async cardList(auth) {
      const r = await call('berserker-app/ykt/tsm/getCampusCards', {
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      const d = r.data && r.data.data;
      const arr = (d && Array.isArray(d.card) && d.card) || (Array.isArray(d) ? d : []);
      return arr.map(c => ({
        account: c.account, name: c.name,
        balance: c.db_balance != null ? +(Number(c.db_balance) / 100).toFixed(2)
          : (c.dbBalance != null ? +(Number(c.dbBalance) / 100).toFixed(2) : null),
        unsettle: c.unsettle_amount != null ? +(Number(c.unsettle_amount) / 100).toFixed(2) : null,
        lostflag: c.lostflag, accStatus: c.acc_status,
        expdate: c.expdate, cardname: c.cardname || '校园卡',
        accinfo: Array.isArray(c.accinfo) ? c.accinfo : []
      }));
    },

    /* ---- 动态付款/认证码（20 位动态码数组，服务端 48h 批量下发，客户端轮换展示） ---- */
    async barcodes(auth, account, paytype) {
      const r = await call(
        'berserker-app/ykt/tsm/batchGetBarCodeGet?account=' + account + '&payacc=' + account + '&paytype=' + paytype,
        { headers: { 'synjones-auth': 'bearer ' + auth } });
      return (r.data && r.data.data) || null;
    },

    /* ---- 付款码支付目标列表（官方付款页 codebarPayinfo 同源） ---- */
    async payTargets(auth) {
      const r = await call('berserker-app/ykt/tsm/codebarPayinfo', {
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return (r.data && r.data.data) || [];
    },

    /* ---- 付款码排序（自定义顺序存于服务端 redis，官方 APP 间通用） ----
     * GET 未配置时官方返回 400「参数有误」，此处按无配置处理返回 null */
    async paySortGet(auth) {
      const r = await call('berserker-base/redis/cache/undeletable?key=payCodeSort', {
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return (r.data && r.data.code === 200 && r.data.data) ? r.data.data : null;
    },
    async paySortSet(auth, status, list) {
      const r = await call('berserker-base/redis/cache/undeletable', {
        method: 'POST',
        // 该接口仅收 JSON body（实测表单编码返回 400「业务异常」），原样传字符串
        body: JSON.stringify({ payCodeSort: { status: !!status, list } }),
        headers: { 'synjones-auth': 'bearer ' + auth, 'Content-Type': 'application/json' }
      });
      return r.data;
    },

    /* ---- 登录设备（status=1）与授权设备（status=0） ---- */
    async devices(auth, status) {
      const r = await call('berserker-base/equipment/searchUserBindEquipment?status=' + status, {
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return (r.data && r.data.data) || [];
    },
    async deviceOffline(auth, equipmentUserBh) {
      const r = await call('berserker-base/equipment/offlineEquipmentByUser', {
        method: 'POST', body: { equipmentUserBh },
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return r.data;
    },
    async deviceRemove(auth, equipmentUserBh) {
      const r = await call('berserker-base/equipment/removeEquipmentByUser', {
        method: 'POST', body: { equipmentUserBh },
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return r.data;
    },

    /* ---- 登录日志（分页） ---- */
    async loginLogs(auth, { current = 1, size = 20 } = {}) {
      const r = await call('berserker-base/logs/login/user?current=' + current + '&size=' + size, {
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return (r.data && r.data.data) || { records: [], pages: 1 };
    },

  /* ---- 校园卡消费流水（分页，金额单位分） ----
   * 增强参数（campus-card-pc 同源，2026-09-30 核对）：
   *   type  1=充值 2=消费；info 关键词；account 卡账户；orderId 单笔详情 */
  async turnoverPage(auth, { size = 20, current = 1, type = null, info = null, account = null } = {}) {
    let q = 'size=' + size + '&current=' + current;
    if (type) q += '&type=' + type;
    if (info) q += '&info=' + encodeURIComponent(info);
    if (account) q += '&account=' + encodeURIComponent(account);
    const r = await call('berserker-search/search/personal/turnover?' + q, {
      headers: { 'synjones-auth': 'bearer ' + auth }
    });
    return (r.data && r.data.data) || { records: [], total: 0, pages: 0 };
  },

  /* ---- 单笔流水详情（orderId）---- */
  async billDetail(auth, orderId) {
    const r = await call('berserker-search/search/personal/turnover?orderId=' + encodeURIComponent(orderId), {
      headers: { 'synjones-auth': 'bearer ' + auth }
    });
    return r.data;
  },

  /* ---- 流水分类（{id,name} 清单）与分类汇总（值/100=元）----
   * 两个端点官方在 campus-card-pc 使用；如学校未开，调用方按空处理 */
  async billTypes(auth) {
    try {
      const r = await call('berserker-search/search/turnoverType', {
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      const d = r.data && (r.data.data || r.data);
      return Array.isArray(d) ? d : [];
    } catch (e) { return []; }
  },
  async billStats(auth) {
    try {
      const r = await call('berserker-search/statistics/turnover/count', {
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return (r.data && r.data.data) || null;
    } catch (e) { return null; }
  },

    /* ---- 我的消息 ---- */
    async messages(auth, { current = 1, size = 20 } = {}) {
      const r = await call('berserker-app/message/getAppMessage?current=' + current + '&size=' + size, {
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return (r.data && r.data.data) || { records: [], total: 0 };
    },
    async readAllMessages(auth) {
      const r = await call('berserker-app/message/setMessageRead', {
        method: 'POST', body: {},
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return r.data;
    },

    /* ---- 挂失 / 解挂（参数与官方 H5 完全一致） ---- */
    async lostCard(auth, account) {
      const r = await call('berserker-app/ykt/tsm/lostCard', {
        method: 'POST', body: { account },
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return r.data;
    },
    async unlostCard(auth, account) {
      const r = await call('berserker-app/ykt/tsm/unlostCard', {
        method: 'POST', body: { account },
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return r.data;
    },

    /* ---- 全局搜索（应用/资讯/消息，参数与官方 plat 搜索一致） ---- */
    async globalSearch(auth, keyword) {
      const q = 'info=' + encodeURIComponent(keyword) + '&highlightFields=info&source=app';
      const r = await call('berserker-search/search/global?' + q, {
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return (r.data && r.data.data) || { records: [], total: 0 };
    },

    /* ---- 个人信息（berserker-base/user：姓名/院系/身份等） ---- */
    async userInfo(auth) {
      const r = await call('berserker-base/user', {
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return (r.data && r.data.data) || null;
    },

    /* ---- 卡片全量信息（queryCard GET，比 getCampusCards 字段更全） ---- */
    async cardQuery(auth) {
      const r = await call('berserker-app/ykt/tsm/queryCard', {
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return (r.data && r.data.data) || null;
    },

    /* ---- 商户账户流水（学生账号返回 9002 未绑定商户一卡通号，如实展示） ---- */
    async mercTurnover(auth, { size = 20, current = 1 } = {}) {
      const r = await call('berserker-search/search/mercacc/turnover?size=' + size + '&current=' + current, {
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return r.data;
    },

    /* ---- 安全键盘（官方同款：10 张数字键图 + 字符映射，会话内乱序，
     * 键位图片跨会话复用但顺序随机，必须在页面上按图点按输入） ---- */
    async secureKeyboard(auth) {
      const r = await call('berserker-secure/keyboard?type=Number&order=1', {
        headers: this.chargeHeaders(auth)
      });
      return (r.data && r.data.data) || null;
    },

    /* ---- 修改卡片密码（官方格式 1$1$<点按产生的字符>$1$<键盘uuid>；
     * 字符由安全键盘点按产生（numberKeyboard[键位]），不能由明文数字推导 ---- */
    async modifyCardPwd(auth, { account, oldChars, newChars, renewChars, kbUuid }) {
      const wrap = chars => '1$1$' + chars + '$1$' + kbUuid;
      const r = await call('berserker-app/ykt/tsm/modifyPwd', {
        method: 'POST',
        body: { account, oldpw: wrap(oldChars), newpw: wrap(newChars), renewpw: wrap(renewChars) },
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return r.data;
    },

    /* ---- 意见反馈（与官方表单同参数） ---- */
    async feedback(auth, content) {
      const r = await call('berserker-base/basenotice/addArticle', {
        method: 'POST',
        body: { title: 'opinion', publishDepartmentCode: 'account', contentType: '2', noticeTypeId: '4', content },
        headers: { 'synjones-auth': 'bearer ' + auth }
      });
      return r.data;
    },

    /* ---- 快照与凭据（APK 模式：原生桥；PC 网页版：无后台，静默跳过） ---- */
  async saveSchedule(info) {
    if (window.HXNative) { try { HXNative.saveAuth(JSON.stringify(info)); } catch (e) {} }
  },
  async pushSnap(snap) {
    if (window.HXNative) { try { HXNative.pushSnap(JSON.stringify(snap)); } catch (e) {} }
  },
  async fetchSnaps() {
    if (!window.HXNative) return [];
    try { return JSON.parse(HXNative.getSnaps()); } catch (e) { return []; }
  },
  async resetSnaps() {
    if (window.HXNative) { try { HXNative.clearSnaps(); } catch (e) {} }
  },

  /* ---- 充值三步支付（校园卡支付密码 = 身份证后六位） ----
   * 协议（2026-09-26 核对；2026-12-24 按官方 charge-app 复核：
   * blade-pay 需 charge 客户端 Basic + 小写 bearer，请求体表单编码）：
   *  step1 {feeitemid,tranamt,flag:'choose',paystep:0,third_party} -> data.orderid(全小写) + data.payList
   *  step2 {paystep:2,orderid,paytype:'CARDTSM',paytypeid} -> data.passwordMap {uuid: 乱序表}
   *  step3 {paystep:2,orderid,paytype,paytypeid,password,uuid,isWX:0}
   *  paytypeid 必须取 payList 中 CARDTSM 的 id（写死 101 会报"支付方式不存在"）
   *  password = 支付密码各位在乱序表中的下标直接拼接（官方安全键盘 value=下标） */
    async payStep1(auth, { feeitemid, tranamt, thirdParty }) {
      const r = await call('blade-pay/pay', {
        method: 'POST',
        body: {
          feeitemid, tranamt, flag: 'choose', paystep: 0,
          'third_party': thirdParty
        },
        headers: this.chargeHeaders(auth)
      });
      const d = r.data?.data;
      const oid = d && (d.orderid || d.orderId);
      if (!oid) throw new Error(r.data?.msg || r.data?.message || '下单失败');
      const card = (d.payList || []).find(p => p.pay_type_code === 'CARDTSM')
        || (d.payList || [])[0];
      if (!card) throw new Error('未找到校园卡支付方式');
      return { orderId: oid, payTypeId: card.id };
    },

    async payStep2(auth, orderId, payTypeId) {
      const r = await call('blade-pay/pay', {
        method: 'POST',
        body: {
          paystep: 2, orderid: orderId,
          paytype: 'CARDTSM', paytypeid: payTypeId
        },
        headers: this.chargeHeaders(auth)
      });
      const map = r.data?.data?.passwordMap;
      if (!map || !Object.keys(map).length) throw new Error(r.data?.msg || r.data?.message || '获取支付凭据失败');
      const uuid = Object.keys(map)[0];
      return { uuid, passwordKey: map[uuid] };
    },

    async payStep3(auth, orderId, payTypeId, uuid, passwordKey, psk) {
      // 乱序算法（与官方一致）：支付密码每位数字 -> 在 passwordKey 中的下标，直接拼接
      let pwd = '';
      for (let i = 0; i < psk.length; i++) {
        const j = passwordKey.indexOf(psk[i]);
        if (j < 0) throw new Error('支付密码与凭据不匹配');
        pwd += j;
      }
      const r = await call('blade-pay/pay', {
        method: 'POST',
        body: {
          paystep: 2, orderid: orderId, paytype: 'CARDTSM',
          paytypeid: payTypeId, password: pwd, uuid, isWX: 0
        },
        headers: this.chargeHeaders(auth)
      });
      // 服务端以 success 布尔判定，不能用字符串匹配（键名恒为 "success"）
      if (r.data?.success !== true) {
        if (r.data?.success !== false) throw hxError('unknown','支付结果待确认');
        throw new Error(r.data?.msg || r.data?.message || '支付失败');
      }
      return true;
    }
  };

  window.HuiXin = HuiXin;

  /* =========================================================
   * 智慧笑联（洗衣机运营方，湖北笑联科技）完整协议层
   * 逆向来源（2026-10-05，全部真实可复核）：
   *  A. 官方 H5 h5.xiaolianhb.com bundle（tools/_xl_main 留档）：
   *     机身二维码解析规则 / 免登录设备查询 / HTTP 头协议（accessToken）
   *  B. QA 环境 swagger（qatapi.xiaoliancloud.com，网关误开放）：
   *     /m/ 服务（tools/_xl_swagger_API.json）与 /c/ 控制服务
   *     （tools/_xl_swagger_c.json）的完整接口文档——使用链路
   *     useModeList → generateOrder → balancePay → openDevice 即出自 /c/ 文档
   *  C. 生产实测：设备查询（免登录）、学校清单（合工大 schoolId=332
   *     campusId=417 翡翠湖 / 894 屯溪路）、登录契约（错误码 30004）
   *  真实机身码样例：https://www.xiaolianhb.com/ad/XLH002441（含微信
   *  推广前缀的双段码）；海尔条码 https://bcw.haier.net/barCode/GTB2409250848
   *  302 重定向回 xiaolianhb.com/ad/<同一设备号>，同体系
   * ========================================================= */
  const XL_QR_DOMAINS = ['xiaolian365.com', 'xiaolianhb.com', 'xiaoliancloud.com', 'offical.frp.soulcoke.top'];
  const XL_DOMAIN_RE = '(' + XL_QR_DOMAINS.map(d => d.replace(/\./g, '\\.')).join('|') + ')';

  const Xiaolian = {
    /* ---------- 机身二维码解析 ----------
     * 官方 H5 module 9fe3 规则移植 + 真机码补充：
     *  - 双段拼接码（微信推广链接;设备链接）：取笑联段（真机实测）
     *  - 海尔 bcw.haier.net/barCode/<no>：服务端 302 回 /ad/<no>（真机实测） */
    parseQr(text) {
      let s = String(text || '').replace(/\s+/g, '');
      if (!s) return null;
      // 多段拼接（; 分隔）：优先取含笑联设备路径的段
      if (s.indexOf(';') > -1) {
        const seg = s.split(';').find(x => new RegExp(XL_DOMAIN_RE + '/(ad|aid)/').test(x));
        if (seg) s = seg;
      }
      // 海尔条码域名 → 等价笑联 ad 码
      s = s.replace(/^https?:\/\/bcw\.haier\.net\/barCode\//i, 'https://www.xiaolianhb.com/ad/');
      const tag = /\/aid\//.test(s) ? 'aid' : 'ad';
      const strip = re => { try { return re.test(s) ? s.replace(re, '') : null; } catch (e) { return null; } };
      const ys = strip(new RegExp('^.*(https|http)?://(.*)' + XL_DOMAIN_RE + '/ad/ys/'));
      let no = ys;
      if (!no) {
        const v1 = strip(new RegExp('^.*(https|http)?://(.*)' + XL_DOMAIN_RE + '/(ad|aid)/.*/'));
        if (v1 != null) {
          const parts = v1.split('-');
          no = parts.length === 3 ? parts[2] : null;
        }
      }
      if (!no) no = strip(new RegExp('^.*(https|http)?://(.*)' + XL_DOMAIN_RE + '/(ad|aid)/'));
      no = no != null ? String(no).replace(/^\s+|\s+$/g, '') : null;
      if (!no) return null;
      const cut = no.indexOf('?');
      return { deviceNo: cut > -1 ? no.substring(0, cut) : no, tag };
    },

    /* 设备类型映射（官方常量 DEVICE_TYPE_*，app bundle 实录） */
    DEVICE_TYPES: {
      1: { name: '热水器', icon: 'droplet' },
      2: { name: '饮水机', icon: 'droplet' },
      3: { name: '吹风机', icon: 'zap' },
      4: { name: '洗衣机', icon: 'washer' },
      5: { name: '浴室', icon: 'droplet' },
      6: { name: '干衣机', icon: 'cloud' },
      7: { name: '清洁电器', icon: 'wrench' },
      8: { name: '熨烫机', icon: 'wrench' },
      9: { name: '充电桩', icon: 'zap' },
      10: { name: '烤箱', icon: 'zap' },
      11: { name: '洗鞋机', icon: 'washer' }
    },
    deviceTypeName(t) { return (this.DEVICE_TYPES[Number(t)] || {}).name || '未知设备'; },
    /* 官方判定：netType 1/10 为联网正常（scan-code 页 able2Download 取反逻辑） */
    isOnline(netType) { const n = Number(netType); return n === 1 || n === 10; },

    /* ---------- 底层 HTTP（APK 走原生 xl: 桥，PC 走 /xl_proxy） ---------- */
    async rawCall(path, body, token) {
      const bodyStr = body == null ? null : (typeof body === 'string' ? body : JSON.stringify(body));
      const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
      if (token) { headers.accessToken = token; headers.refreshToken = token; }
      let out;
      if (window.HXNative && HXNative.requestAsync) {
        out = await nativeRequest(JSON.stringify({ path: 'xl:' + path, method: 'POST', body: bodyStr, headers }));
        if (typeof out === 'string') out = JSON.parse(out);
      } else if (window.HXNative) {
        out = JSON.parse(HXNative.request(JSON.stringify({ path: 'xl:' + path, method: 'POST', body: bodyStr, headers })));
      } else {
        const res = await fetch('/xl_proxy', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path, body: body == null ? {} : body, token })
        });
        out = await res.json();
      }
      if (out.error) throw new Error('网络错误：' + out.error);
      let data = null;
      try { data = JSON.parse(out.body); } catch (e) { data = { raw: out.body }; }
      return { status: out.status, data };
    },

    /* ---------- 免登录设备查询（生产实测） ---------- */
    async deviceInfo(deviceNo, tag) {
      const r = await this.rawCall('/mp/device/getInfoByDeviceNo4H5',
        { deviceNo, miniSource: 2, tag: tag || 'ad' });
      if (r.data && r.data.result === true) return { ok: true, data: r.data.data || {} };
      return { ok: false, msg: (r.data && (r.data.msg || r.data.debugMessage)) || '设备查询失败' };
    },

    /* ---------- 账号（token 存本机 localStorage，键 hfutbox-xl-auth） ---------- */
    auth() {
      try {
        const a = JSON.parse(localStorage.getItem('hfutbox-xl-auth') || localStorage.getItem('huixin-xl-auth'));
        return a && a.token ? a : null;
      } catch (e) { return null; }
    },
    saveAuth(a) {
      try { localStorage.setItem('hfutbox-xl-auth', JSON.stringify(a)); localStorage.removeItem('huixin-xl-auth'); } catch (e) { }
    },
    clearAuth() { try { localStorage.removeItem('hfutbox-xl-auth'); localStorage.removeItem('huixin-xl-auth'); } catch (e) { } },

    /* 登录：POST /mp/h5/login {mobile,password,schoolId,campusId,...}
     * 生产实测：账号不存在 → result:false code 30004「小主人，该账号不存在 T ^ T」 */
    async login(mobile, password) {
      const body = {
        mobile, password, schoolId: 332, campusId: 417,   // 合肥工业大学（school/name/list 实测）
        product: 1, system: 4, platform: 3,
        brand: window.HXNative ? 'android' : 'web',
        model: navigator.userAgent.slice(0, 32),
        appVersion: '1.0.0', uniqueId: 'hfutbox', ip: ''
      };
      const r = await this.rawCall('/mp/h5/login', body);
      const d = r.data;
      if (d && d.result === true && d.data && d.data.accessToken) {
        const u = (d.data.user || {});
        const auth = { token: d.data.accessToken, refresh: d.data.refreshToken, ts: Date.now(), mobile, name: u.nickName || u.userName || '' };
        this.saveAuth(auth);
        return auth;
      }
      throw new Error((d && d.msg) || '登录失败');
    },

    /* 发送短信验证码（注册/忘记密码用；bindFlg:1 不校验已注册） */
    async sendSms(mobile) {
      const r = await this.rawCall('/mp/verification/one', { mobile, bindFlg: 1 });
      const d = r.data;
      if (d && d.result === true && d.data && d.data.result === true) return true;
      throw new Error((d && d.msg) || ((d && d.data && d.data.failReason)) || '验证码发送失败');
    },

    /* 注册（验证码 + 设置密码）→ 直接返回登录态 */
    async register(mobile, code, password) {
      const body = {
        mobile, code, password, schoolId: 332, campusId: 417,
        product: 1, system: 4, platform: 3,
        brand: window.HXNative ? 'android' : 'web',
        model: navigator.userAgent.slice(0, 32),
        appVersion: '1.0.0', uniqueId: 'hfutbox'
      };
      const r = await this.rawCall('/mp/register', body);
      const d = r.data;
      if (d && d.result === true && d.data && d.data.accessToken) {
        const auth = { token: d.data.accessToken, refresh: d.data.refreshToken, ts: Date.now(), mobile, name: ((d.data.user || {}).nickName) || '' };
        this.saveAuth(auth);
        return auth;
      }
      throw new Error((d && d.msg) || '注册失败');
    },

    /* 找回密码（短信验证码重置）——官方 H5 忘记密码页同参 {mobile,code,password}。
     * 生产实测：reset 与 register 均先验码后查号（错码 30003「短信验证码错误」），
     * 已注册号 register 验码通过后才报「该手机号已注册」，此时验证码已被消耗，
     * 需重发验证码再走一次 reset */
    async resetPassword(mobile, code, password) {
      const r = await this.rawCall('/mp/password/reset', { mobile, code, password });
      const d = r.data;
      if (d && d.result === true) return true;
      throw new Error((d && d.msg) || '密码重置失败');
    },

    /* 已注册手机号提示（短信提交路由用）：register 报「已注册」后记住，
     * 之后该号在短信 tab 直走「重置密码并登录」，不再白耗一次验证码 */
    regHint: {
      get(mobile) {
        try { return !!(JSON.parse(localStorage.getItem('hfutbox-xl-reg') || localStorage.getItem('huixin-xl-reg') || '{}')[mobile]); }
        catch (e) { return false; }
      },
      set(mobile) {
        try {
          const m = JSON.parse(localStorage.getItem('hfutbox-xl-reg') || localStorage.getItem('huixin-xl-reg') || '{}');
          m[mobile] = Date.now();
          localStorage.setItem('hfutbox-xl-reg', JSON.stringify(m));
          localStorage.removeItem('huixin-xl-reg');
        } catch (e) { }
      },
      clear(mobile) {
        try {
          const m = JSON.parse(localStorage.getItem('hfutbox-xl-reg') || localStorage.getItem('huixin-xl-reg') || '{}');
          delete m[mobile];
          localStorage.setItem('hfutbox-xl-reg', JSON.stringify(m));
          localStorage.removeItem('huixin-xl-reg');
        } catch (e) { }
      }
    },

    /* ---------- 控制服务路由自适应 ----------
     * /c/ 控制服务（useModeList/generateOrder/openDevice）在生产网关上的
     * 前缀无法匿名判别（全 401），按 QA 结构列出候选，首次鉴权调用时
     * 依真实响应选定并缓存（404/502/HTML 视为不通，401+业务码视为命中） */
    ctrlPrefix: null,
    CTRL_CANDIDATES: ['/c', ''],
    async ctrlCall(path, body) {
      const auth = this.auth();
      if (!auth) throw new Error('请先登录智慧笑联账号');
      if (!this.ctrlPrefix) {
        let last = null;
        for (const pre of this.CTRL_CANDIDATES) {
          try {
            const r = await this.rawCall(pre + path, body, auth.token);
            /* code 10001=未登录：token 无效时所有候选都回它，不能当命中 */
            const d = r.data || {};
            const notAuth = String(d.code) !== '10001';
            const okShape = d.result === true || (d.result === false && d.code && notAuth);
            if (okShape) { this.ctrlPrefix = pre; return r; }
            last = r;
          } catch (e) { last = e; }
        }
        throw new Error('设备控制接口不可达（' + ((last && last.message) || (last && last.data && last.data.msg) || '所有候选路由失败') + '）');
      }
      return this.rawCall(this.ctrlPrefix + path, body, auth.token);
    },

    /* ---------- 使用链路（协议出自 /c/ 服务 swagger） ---------- */
    /* 程序列表：POST /stu/device/common/useModeList {id: deviceId}
     * → deviceModeList:[{modeId,modeName,price(分),modeTime(分),isDefault...}],
     *   hasOrder/orderId（已有未完成订单时） */
    async useModes(deviceId) {
      const r = await this.ctrlCall('/stu/device/common/useModeList', { id: deviceId, port: 1 });
      if (r.data && r.data.result === true) return r.data.data || {};
      throw new Error((r.data && r.data.msg) || '获取洗衣程序失败');
    },
    /* 下单：POST /stu/device/common/generateOrder
     * {deviceId, deviceModeId, campusId, miniSource:2, port:1, reservation:0(扫码)}
     * → {orderId, price(分), consume, modeName, modeTime(分)...} */
    async generateOrder(deviceId, deviceModeId, campusId) {
      const r = await this.ctrlCall('/stu/device/common/generateOrder',
        { deviceId, deviceModeId, campusId: campusId || 417, appId: '', miniSource: 2, port: 1, reservation: 0 });
      if (r.data && r.data.result === true && r.data.data && r.data.data.orderId) return r.data.data;
      throw new Error((r.data && r.data.msg) || '下单失败');
    },
    /* 余额支付：POST /mp/user/order/balancePay {orderId, amountFen}（/m/ 服务） */
    async balancePay(orderId, amountFen) {
      const auth = this.auth();
      if (!auth) throw new Error('请先登录智慧笑联账号');
      const r = await this.rawCall('/mp/user/order/balancePay', { orderId, amountFen }, auth.token);
      if (r.data && r.data.result === true) return r.data.data || {};
      throw new Error((r.data && r.data.msg) || '余额支付失败');
    },
    /* 启动：POST /stu/device/common/openDevice {deviceId, orderId, miniSource, port, reservation:0}
     * → {result, orderId, qrCodeData(博兰奇六位码)} */
    async openDevice(deviceId, orderId) {
      const r = await this.ctrlCall('/stu/device/common/openDevice',
        { deviceId, orderId, miniSource: 2, port: 1, reservation: 0 });
      if (r.data && r.data.result === true) return r.data.data || {};
      throw new Error((r.data && r.data.msg) || '启动失败');
    },
    /* 进行中订单：POST /net/stu/order/get/using {id: deviceId} */
    async usingOrder(deviceId) {
      const r = await this.ctrlCall('/net/stu/order/get/using', { id: deviceId, port: 1 });
      if (r.data && r.data.result === true) return r.data.data || null;
      throw new Error((r.data && r.data.msg) || '查询进行中订单失败');
    },
    /* 笑联账户余额（分）：POST /mp/user/account/statement/balance */
    async balance() {
      const auth = this.auth();
      if (!auth) throw new Error('请先登录智慧笑联账号');
      const r = await this.rawCall('/mp/user/account/statement/balance', { platform: 3, product: 1, system: 4 }, auth.token);
      if (r.data && r.data.result === true) return r.data.data;
      throw new Error((r.data && r.data.msg) || '余额查询失败');
    },

    /* 官方扫码落地页（微信内打开直达官方小程序流程，作为兜底通道） */
    useUrl(qrText) {
      return 'https://h5.xiaolianhb.com?timestamp=' + Date.now() +
        '&qrCode=' + encodeURIComponent(qrText) + '#/h5/ScanCodePage';
    }
  };

  window.Xiaolian = Xiaolian;
})();
