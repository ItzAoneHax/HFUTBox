// Local fixtures only. Tests all built-in Student Affairs (学工系统) sub-pages, forms, XSS hygiene & role recovery.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const url = pathToFileURL(path.resolve(__dirname, '../index.html')).href;
const errors = [];

(async () => {
  const browser = await chromium.launch({ channel: process.env.HX_BROWSER || 'msedge' });
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
    p.setDefaultTimeout(5000);
    p.on('pageerror', e => errors.push(e.stack));
    await p.route(/^https?:/, r => r.abort());
    await p.goto(url + '#home');

    // Install comprehensive local mock for /webvpn_proxy covering all 11 Student Affairs apps + 403 role auto-recovery.
    await p.evaluate(() => {
      window.__xgCalls = [];
      window.__jjState = {
        mode: 'WDJ',
        saved: [],
        delay: null,
        backed: false,
        roleReady: false,
        uploads: [],
        deletedUploads: []
      };
      window.__tzHandled = [];
      window.__msgRead = [];
      window.__qjSaved = [];
      window.__qgFreeSaved = [];

      const ok = obj => ({ ok: true, json: async () => ({ status: 200, url: '/mock', body: JSON.stringify(obj) }) });
      const html403 = () => ({ ok: true, json: async () => ({ status: 403, url: '/mock', body: '<html>403 Forbidden</html>' }) });

      window.fetch = async (_, opt) => {
        const req = JSON.parse(opt.body);
        const path = req.path || '';
        const form = req.form || {};
        window.__xgCalls.push({ path, form, multipart: req.multipart || null });

        if (path === '/user/info') return ok({ success: true, username: '2025210001' });

        // Role chain
        if (path.includes('getAppConfig.do')) {
          return ok({ HEADER: { dropMenu: [{ id: 'role-stu-1', name: '学生' }] } });
        }
        if (path.includes('changeAppRole/')) {
          if (path.includes('jjrlfxapp')) window.__jjState.roleReady = true;
          return ok({ success: true });
        }
        if (path.includes('setXgCommonAppRole.do')) {
          return ok({ returnCode: '#E000000000000', data: {} });
        }

        // xggzptapp
        if (path.includes('getUserInfo.do')) return ok({ code: '0', data: { userId: '2025210001', userName: '测试同学' } });
        if (path.includes('getUserPhoto.do')) return { ok: true, json: async () => ({ status: 404, b64: '' }) };
        if (path.includes('/modules/tz/getTz.do')) {
          return ok({ code: '0', data: [
            { WID: 'GG-01', TITLE: '关于元旦放假离返校登记的通知', PUB_TIME: '2026-12-20 10:00', NRLX: '1' }
          ] });
        }
        if (path.includes('/modules/tz/getTzDetail.do')) {
          return ok({ code: '0', data: {
            TITLE: '关于元旦放假离返校登记的通知', PUB_TIME: '2026-12-20 10:00',
            CONTENT: '<p>请按时登记。</p><script>window.__xss=1</script><img src="/xsfw/a.png" onerror="window.__xss=2">',
            FJ: { fileToken: 'TOK-1' }
          } });
        }
        if (path.includes('getUploadedAttachment/TOK-1.do')) {
          return ok({ success: true, items: [{ id: 'f1', name: '元旦安全须知.pdf', fileUrl: '/xsfw/files/notice.pdf' }] });
        }
        if (path.includes('uploadTempFileAsAttachment.do')) {
          const mp = req.multipart || {};
          const id = 'UP-' + (window.__jjState.uploads.length + 1);
          const rec = {
            id,
            token: mp.fields && mp.fields.fileToken,
            name: mp.fileName,
            fileField: mp.fileField,
            fileB64: mp.fileB64,
            fileUrl: '/xsfw/sys/emapcomponent/file/getAttachmentFile/' + id + '.do',
            size: (mp.fileB64 || '').length
          };
          window.__jjState.uploads.push(rec);
          return ok({ success: true, id, name: rec.name, size: rec.size, fileUrl: rec.fileUrl });
        }
        if (path.includes('deleteFileByWid/')) {
          const m = path.match(/deleteFileByWid\/([^./]+)\.do/);
          if (m) window.__jjState.deletedUploads.push(m[1]);
          return ok({ success: true, count: 1 });
        }
        if (path.includes('saveAttachment/')) {
          return ok({ success: true, content: '保存成功' });
        }
        if (path.includes('getUploadedAttachment/')) {
          const m = path.match(/getUploadedAttachment\/([^./]+)\.do/);
          const tk = m ? decodeURIComponent(m[1]) : '';
          const items = window.__jjState.uploads.filter(x => x.token === tk && !window.__jjState.deletedUploads.includes(x.id));
          return ok({ success: true, items });
        }
        if (path.includes('getCyfw.do')) {
          return ok({ code: '0', data: [
            { YYMC: '学生请假', FWDZ: '/sys/xsqjapp/*default/index.do#/wdqj' },
            { YYMC: '宿舍住宿', FWDZ: '/sys/xszsapp/*default/index.do' }
          ] });
        }
        if (path.includes('getFzxx.do')) {
          return ok({ code: '0', data: [{ FZDM: 'RCGL', FZMC: '日常管理', ZS: 2 }] });
        }
        if (path.includes('getFxYy.do')) {
          return ok({ code: '0', data: [
            { YYMC: '奖学金', FWDZ: '/sys/jxjapp/*default/index.do#/apply' },
            { YYMC: '综合测评', FWDZ: '/sys/zhcptybbapp/*default/index.do#/cpsq' }
          ] });
        }
        if (path.includes('getUnreadMsgNum.do')) {
          const left = window.__msgRead.includes('ALL') || window.__msgRead.includes('M1') ? 0 : 1;
          return ok({ code: '0', data: { NUM: left } });
        }
        if (path.includes('getMsgList.do')) {
          const rows = window.__msgRead.includes('ALL') || window.__msgRead.includes('M1') ? [] : [
            { WID: 'M1', XXZT: '你的节假日登记待提交', XXNR: '请尽快完成登记', FSRQ: '2026-12-25 09:00', FSRXM: '辅导员', PCURL: '/sys/jjrlfxapp/*default/index.do#/register' }
          ];
          return ok({ code: '0', data: rows });
        }
        if (path.includes('getMsgReadList.do')) {
          return ok({ code: '0', data: [{ WID: 'M0', XXZT: '已读历史消息', FSRQ: '2026-11-01 08:00', FSRXM: '学工部' }] });
        }
        if (path.includes('readMsg.do')) {
          const d = JSON.parse(form.data || '{}');
          window.__msgRead.push(d.WID || 'ALL');
          return ok({ code: '0', msg: '成功' });
        }
        if (path.includes('getSearchReaultByKeyWord.do')) {
          return ok({ code: '0', data: {
            APPINFO: [{ YYMC: '助学贷款', FWDZ: '/sys/zxdkapp/*default/index.do' }],
            OTHERINFO: [{ TYPE: 'GG', WID: 'GG-01', TITLE: '关于元旦放假离返校登记的通知', PUB_TIME: '2026-12-20' }]
          } });
        }

        // tzggapp
        if (path.includes('getLoadUserLmInfos.do')) {
          return ok({ code: '0', data: [{ LMDM: 'LM1', LMMC: '学工通知' }, { LMDM: 'LM2', LMMC: '资助公告' }] });
        }
        if (path.includes('cxlmxdggxx.do')) {
          return ok({ code: '0', datas: { cxlmxdggxx: { totalSize: 2, pageSize: 15, rows: [
            { GGDM: 'GG-01', GGBT: '关于元旦放假离返校登记的通知', LMMC: '学工通知', FBBM: '学生处', FBSJ: '2026-12-20 10:00', ZDZT: 1, SFYD: 0, SFYBL: 0, NRLX: '1' },
            { GGDM: 'GG-02', GGBT: '奖学金评定结果公示', LMMC: '资助公告', FBBM: '资助中心', FBSJ: '2026-12-18 14:00', ZDZT: 0, SFYD: 1, SFYBL: 0, NRLX: '1' }
          ] } } });
        }
        if (path.includes('loadNoticeDetailInfo.do')) {
          return ok({ code: '0', data: {
            GG_DATA: {
              GGDM: 'GG-01', GGBT: '关于元旦放假离返校登记的通知', FBBM: '学生处', FBSJ: '2026-12-20 10:00', YDS: 128,
              GGNR: '<p>正文内容 <b>重要</b></p><table><tr><td>项目</td><td>时间</td></tr></table><script>window.__xss=3</script>',
              FJ: 'TOK-1', NRLX: '1'
            },
            PN_DATA: { NEXTGGDM: 'GG-02', NEXTGGBT_SUB: '奖学金评定结果公示' },
            TJ_DATA: [{ GGDM: 'GG-02', GGBT: '奖学金评定结果公示' }]
          } });
        }
        if (path.includes('dzTzggll/saveXx.do')) {
          const d = JSON.parse(form.data || '{}');
          window.__tzHandled.push(d);
          return ok({ code: '0', msg: '成功' });
        }

        // jjrlfxapp
        if (path.includes('/sys/jjrlfxapp/') && !window.__jjState.roleReady) return html403();
        if (path.includes('getStuIndexPage.do')) {
          const sz = { JJRDM: 'YD2027', JJRMC: '2027年元旦假期', JJRKSRQ: '2027-01-01', JJRJSRQ: '2027-01-03', DJKSRQ: '2026-12-20', DJJSRQ: '2027-01-05', XN: '2026' };
          return ok({ code: '0', data: window.__jjState.mode === 'WDJ'
            ? { PAGE: 'WDJ', SZOBJ: sz }
            : { PAGE: 'YDJ', SZOBJ: sz, SQOBJ: { WID: 'JJ-NEW-1' } } });
        }
        if (path.includes('T_JJR_SZ-DATAMODEL-QUERY.do')) {
          return ok({ resultCode: '00000', data: [{ JJRDM: 'YD2027', JJRMC: '2027年元旦假期', JJRKSRQ: '2027-01-01', JJRJSRQ: '2027-01-03', DJKSRQ: '2026-12-20', DJJSRQ: '2027-01-05', XN: '2026' }] });
        }
        if (path.includes('T_XG_JBXX-DATAMODEL-QUERY.do')) {
          return ok({ resultCode: '00000', data: [{ JTDZ: '安徽省合肥市蜀山区测试路1号', JJLXR: '张家长', JJLXRDH: '13800138000' }] });
        }
        if (path.includes('modules/register.do') && form['*json'] === '1') {
          return ok({ models: [
            { name: 'xsdjjjrbddz', controls: [
              { name: 'JJLXR', caption: '紧急联系人', xtype: 'text', required: true },
              { name: 'JJLXRDH', caption: '紧急联系人电话', xtype: 'text', required: true },
              { name: 'FJ', caption: '上传附件', xtype: 'cache-upload', required: false },
              { name: 'DZ_XCGZJJ', caption: '我已提前将行程告知家长', xtype: 'radiolist', required: true, url: '/xsfw/code/xcgzjj.do' }
            ] },
            { name: 'xsdjqxmxbd', controls: [
              { name: 'BY1', url: '/xsfw/code/by1.do' },
              { name: 'LXYY', url: '/xsfw/code/lxyy.do' },
              { name: 'QXDZ', url: '/xsfw/code/qxdz.do' }
            ] }
          ] });
        }
        if (path.includes('/code/xcgzjj.do')) return ok({ datas: { code: { rows: [{ id: '1', name: '是' }] } } });
        if (path.includes('/code/by1.do')) return ok({ datas: { code: { rows: [{ id: '1', name: '高铁' }, { id: '2', name: '汽车' }] } } });
        if (path.includes('/code/lxyy.do')) return ok({ datas: { code: { rows: [{ id: '1', name: '学习备考' }, { id: '99', name: '其他' }] } } });
        if (path.includes('/code/qxdz.do')) return ok({ datas: { code: { rows: [{ id: '340100', name: '安徽省/合肥市' }, { id: '310100', name: '上海市/市辖区' }] } } });
        if (path.includes('getQxlxInfos.do')) {
          return ok({ returnCode: '#E000000000000', data: [{ LXYYDM: 'HOME', LXYYMC: '回家' }, { LXYYDM: 'TRAVEL', LXYYMC: '旅游' }] });
        }
        if (path.includes('SaveRegister.do')) {
          const payload = JSON.parse(form.data || '{}');
          window.__jjState.saved.push(payload);
          window.__jjState.mode = 'YDJ';
          return ok({ code: '0', msg: '登记成功' });
        }
        if (path.includes('xsdjlsjlbg.do')) {
          const rows = window.__jjState.saved.length ? [{ WID: 'JJ-NEW-1', JJRDM_DISPLAY: '2027年元旦假期', DJRQ: '2026-12-26', LXRQ: '2027-01-01', YJFXRQ: '2027-01-03', SHZT: window.__jjState.backed ? '0' : '30', SFTH: '0' }] : [];
          return ok({ code: '0', datas: { xsdjlsjlbg: { totalSize: rows.length, rows } } });
        }
        if (path.includes('getCurStuApply.do')) {
          const last = window.__jjState.saved[window.__jjState.saved.length - 1] || { data: {}, mxData: [] };
          return ok({ code: '0', data: {
            DATA: Object.assign({ WID: 'JJ-NEW-1', JJRDM: 'YD2027', JJRDM_DISPLAY: '2027年元旦假期', DJXN: '2026', DJRQ: '2026-12-26', SHZT: window.__jjState.backed ? '0' : '30', SFTH: '0' }, last.data),
            MXDATA: last.mxData.map(m => Object.assign({ JJRQXLX_DISPLAY: m.JJRQXLX === '2' ? '留校' : '离校', JJRQX_DISPLAY: m.JJRQX === 'HOME' ? '回家' : '旅游', BY1_DISPLAY: '高铁' }, m)),
            SZOBJ: { JJRDM: 'YD2027', JJRMC: '2027年元旦假期', JJRKSRQ: '2027-01-01', JJRJSRQ: '2027-01-03', DJKSRQ: '2026-12-20', DJJSRQ: '2027-01-05', XN: '2026' },
            SFKXG: true, SFKCH: !window.__jjState.backed, SFKDJYF: true
          } });
        }
        if (path.includes('getAuditLog.do')) {
          return ok({ code: '0', data: [{ DQZTDM: 0, DQZTDM_DISPLAY: '学生申请' }, { DQZTDM: 30, DQZTDM_DISPLAY: '辅导员审核', SHYJ: [{ SHR: '王老师', SHSJ: '2026-12-26 10:00', SHYJ: '待审' }] }] });
        }
        if (path.includes('queryReturnSchool.do')) {
          return ok({ returnCode: '#E000000000000', data: window.__jjState.delay });
        }
        if (path.includes('updateReturnInfo.do')) {
          window.__jjState.delay = JSON.parse(form.requestParamStr || '{}');
          return ok({ returnCode: '#E000000000000', description: '成功' });
        }
        if (path.includes('backApply.do')) {
          window.__jjState.backed = true;
          return ok({ code: '0', msg: '撤回成功' });
        }

        // xsqjapp
        if (path.includes('getAppliedDays.do')) return ok({ returnCode: '#E000000000000', data: { YQJTS: 1, ZDQJTS: 365, KQJTS: 364, QJSM: '请提前一天申请' } });
        if (path.includes('getNoRemoveLeave.do')) return ok({ returnCode: '#E000000000000' });
        if (path.includes('getLeaveType.do')) return ok({ returnCode: '#E000000000000', data: [{ LXDM: 'SJ', LXMC: '事假', SQSM: '事假需写明事由', SFSCCL: '0', SFBXLX: '1' }] });
        if (path.includes('getQjlxInfo.do')) return ok({ code: '0', data: { LXDM: 'SJ', DZ_SFZY: '1' } });
        if (path.includes('wdqjbg.do') || path.includes('xfqjbg.do')) {
          const act = path.includes('xfqjbg') ? 'xfqjbg' : 'wdqjbg';
          return ok({ code: '0', datas: { [act]: { totalSize: window.__qjSaved.length, rows: window.__qjSaved } } });
        }
        if (path.includes('checkLeaveDate.do')) return ok({ returnCode: '#E000000000000', data: {} });
        if (path.includes('getCaseByType.do')) return ok({ returnCode: '#E000000000000', data: { ZXQJTS: 1, ZDQJTS: 7, SHLC: 'LC1' } });
        if (path.includes('addLeaveApply.do')) {
          const d = JSON.parse(form.data || '{}');
          window.__qjSaved.push(Object.assign({ SQBH: 'QJ-101', QJLX_DISPLAY: '事假', SHZT: 10, SHZT_DISPLAY: '辅导员审核中', THZT: 0 }, d));
          return ok({ returnCode: '#E000000000000', description: '保存成功' });
        }
        if (path.includes('qjxqbd') || path.includes('qjsqbd_jbxx')) {
          return ok({ resultCode: '00000', data: [Object.assign({ XSLBDM: '1' }, window.__qjSaved[0] || {})] });
        }
        if (path.includes('getLeaveDates.do')) return ok({ returnCode: '#E000000000000', data: [{ QJRQ: '2026-12-28' }] });
        if (path.includes('getStateInfo.do')) return ok({ returnCode: '#E000000000000', data: [{ DQZTDM: 0, DQZTDM_DISPLAY: '学生申请' }, { DQZTDM: 10, DQZTDM_DISPLAY: '辅导员审批' }] });
        if (path.includes('getNextState.do')) return ok({ returnCode: '#E000000000000', data: { SHZT: 10 } });
        if (path.includes('backleaveApply.do')) { window.__qjSaved = []; return ok({ returnCode: '#E000000000000' }); }

        // xszsapp
        if (path.includes('getStudentAddress.do')) return ok({ code: '0', data: [{ ZSDZ: '翡翠湖校区/8号楼北楼/107室/1号床' }] });
        if (path.includes('getStudentDormInfo.do')) return ok({ code: '0', data: [{ SSLDM_DISPLAY: '8号楼北楼', FJH: '107', CWH: '1' }] });
        if (path.includes('getStudentDorm.do')) return ok({ code: '0', data: [{ RZRQ: '2025-09-01' }] });
        if (path.includes('getDormApplyInfo.do')) return ok({ code: '0', data: [] });

        // zhcptybbapp
        if (path.includes('getPageInitParams.do')) return ok({ code: '0', data: { ZHCP_SZ: { PCDM: 'PC1', CPXN: '2025', CPXQ: '3', ZBKMC: '2025-2026学年综合测评', XSKSSJ: '2026-09-08', XSJSSJ: '2026-09-30' }, STUDENT_INFO: { BJDM: 'B1' } } });
        if (path.includes('getEvaluationProcess.do')) return ok({ returnCode: '#E000000000000', data: { PERSONAL_RESULT: { WID: 'ZC1', STATE: '2', SHZT_DISPLAY: '待辅导员审核' } } });
        if (path.includes('getRedar.do')) return ok({ code: '0', data: [{ ZBMC: '学业成绩', GR: '88', AVG: '78.5', MAX: '96' }, { ZBMC: '第二课堂', GR: '90', AVG: '82', MAX: '98' }] });
        if (path.includes('getEvaluationResultsByXn.do')) return ok({ code: '0', data: { ZDF: '88.6', BJPM: '5' } });
        if (path.includes('getTjxx.do')) return ok({ code: '0', data: { SFYTJ: 1 } });
        if (path.includes('zhcpcxshrz.do')) return ok({ code: '0', datas: { zhcpcxshrz: { totalSize: 0, rows: [] } } });
        if (path.includes('cpgs_cpgsbg.do')) return ok({ code: '0', datas: { cpgs_cpgsbg: { totalSize: 0, rows: [] } } });

        // jxjapp & rychapp
        if (path.includes('xsdcxjzxx.do')) return ok({ code: '0', datas: { xsdcxjzxx: { totalSize: 1, rows: [{ JXJMC: '优秀学生奖学金', JXJDJMC: '一等奖', JE: '3000' }] } } });
        if (path.includes('cxxsysqjxjjl.do')) return ok({ code: '0', datas: { cxxsysqjxjjl: { totalSize: 0, rows: [] } } });
        if (path.includes('xsdcxgrrychjxxx.do')) return ok({ code: '0', datas: { xsdcxgrrychjxxx: { totalSize: 1, rows: [{ RYCHMC: '三好学生', PDXN_DISPLAY: '2025-2026学年' }] } } });
        if (path.includes('getJxsqInfo.do')) return ok({ code: '0', data: { total: 0, DATAS: [] } });
        if (path.includes('xsdcxysqrychxx.do')) return ok({ code: '0', datas: { xsdcxysqrychxx: { totalSize: 0, rows: [] } } });

        // knsapp
        if (path.includes('getPoorSet.do')) return ok({ returnCode: '#E000000000000', data: { XN: '2026', XQ: '1', XJGSKSRQ: '2026-10-10' } });
        if (path.includes('getTimeRange.do')) return ok({ code: '0', data: { TIMEIN: false } });
        if (path.includes('getStudentPoorState.do')) return ok({ returnCode: '#E000000000000', data: { nextState: '20' } });
        if (path.includes('getStuApplyPoorInfo.do')) return ok({ returnCode: '#E000000000000', data: {} });
        if (path.includes('getAllPoorHistory.do')) return ok({ returnCode: '#E000000000000', data: [] });
        if (path.includes('validateStuExistsQuestion.do')) return ok({ returnCode: '#E000000000000', data: { FLAG: '0' } });

        // qgzxapp
        if (path.includes('queryApplyJobSetting.do')) return ok({ returnCode: '#E000000000000', data: { XN: '2026', XQ: '1' } });
        if (path.includes('checkStudentApplyProcess.do')) return ok({ returnCode: '#E000000000000', data: { SFKSQ: '1', XQMC: '翡翠湖校区' } });
        if (path.includes('queryStudentApplyAudit.do')) return ok({ returnCode: '#E000000000000', data: { AUDITSIZE: '0' } });
        if (path.includes('queryStudentJobs.do')) return ok({ code: '0', data: { SGXXSL: 1, DQXNSG: { XN: '2026', SGXX: [{ GWDM: 'GW1', GWMC: '图书馆助理', SSDWMC: '图书馆' }] } } });
        if (path.includes('queryStudentJobSalary.do')) return ok({ returnCode: '#E000000000000', data: { SALARYARRAY: [{ FFYF: '2026-11', SFJE: 450, GS: 25 }] } });
        if (path.includes('queryFreeTime.do')) return ok({ returnCode: '#E000000000000', data: [{ WID: 'T1', KYKSSJ: '08:00', KYJSSJ: '10:00' }] });
        if (path.includes('queryStudentFreeTime.do')) return ok({ returnCode: '#E000000000000', data: [] });
        if (path.includes('saveStudentFreeTime.do')) {
          window.__qgFreeSaved.push(JSON.parse(form.data || '[]'));
          return ok({ returnCode: '#E000000000000', description: '成功' });
        }

        // zxdkapp
        if (path.includes('getStuApplyInfo.do')) return ok({ code: '0', data: { SHOWXYDDK: false, SHOWDKYX: true } });
        if (path.includes('checkSyddk.do')) return ok({ code: '0', data: { msg: '请在2026-08-25至2026-09-30申请' } });
        if (path.includes('checkDkyx.do')) return ok({ code: '0', data: { msg: '当前未在意向申请窗内' } });
        if (path.includes('checkStudentFamily.do')) return ok({ code: '0', data: { flag: true } });
        if (path.includes('xsdksqjl.do')) return ok({ code: '0', datas: { xsdksqjl: { totalSize: 0, rows: [] } } });

        return ok({ code: '0', data: [] });
      };
    });

    const click = sel => p.locator(sel).first().click();
    const goXgSub = async tab => {
      await click('#navBack');
      await p.waitForSelector('#xgBuiltinGrid');
      await click(`#xgBuiltinGrid [data-xgtab="${tab}"]`);
    };

    // 1. 从首页进入学工桌面 Hub + 内置服务图标样式校验 + 智能路由拦截 + 搜索
    await click('#page-home [data-act=services]');
    await click('#page-services [data-act="xg"]');
    await p.waitForSelector('#xgAppGrid [data-xgurl]');
    assert.match(await p.innerText('#page-xg'), /测试同学/);
    assert.match(await p.innerText('#page-xg'), /关于元旦放假离返校登记的通知/);

    // 校验内置服务图标：--ink 挂在 .svc-item 上，.svc-ico 无内联 style，图标前景色不为纯白
    const iconCheck = await p.evaluate(() => {
      const item = document.querySelector('#xgBuiltinGrid .svc-item');
      const ico = item && item.querySelector('.svc-ico');
      return {
        itemStyle: item ? item.getAttribute('style') || '' : '',
        icoStyle: ico ? ico.getAttribute('style') : 'missing',
        icoColor: ico ? getComputedStyle(ico).color : ''
      };
    });
    assert.match(iconCheck.itemStyle, /--ink:/);
    assert.equal(iconCheck.icoStyle, null);
    assert.notEqual(iconCheck.icoColor, 'rgb(255, 255, 255)');
    assert.ok(await p.locator('#xgBuiltinGrid .serviceArt').count() > 0, 'uses the home service illustrations');
    if (process.env.HX_SHOTS) {
      require('node:fs').mkdirSync(process.env.HX_SHOTS, { recursive: true });
      await p.evaluate(() => document.fonts.ready);
      await p.screenshot({ path: path.join(process.env.HX_SHOTS, 'xg-hub.png') });
    }

    // 切换学工应用目录分组并记录桌面接口调用次数，验证返回桌面直接命中缓存
    await click('#xgAppGroups [data-fzdm="RCGL"]');
    await p.waitForSelector('#xgAppGroups [data-fzdm="RCGL"].on');
    await p.waitForSelector('#xgAppGrid [data-xgname="奖学金"]');
    const countHubCalls = () => p.evaluate(() => ({
      user: window.__xgCalls.filter(c => c.path.includes('getUserInfo.do')).length,
      photo: window.__xgCalls.filter(c => c.path.includes('getUserPhoto.do')).length,
      tz: window.__xgCalls.filter(c => c.path.includes('/modules/tz/getTz.do')).length,
      cyfw: window.__xgCalls.filter(c => c.path.includes('getCyfw.do')).length,
      apps: window.__xgCalls.filter(c => c.path.includes('getFxYy.do')).length
    }));
    const hubBeforeSub = await countHubCalls();
    assert.equal(hubBeforeSub.user, 1);
    assert.equal(hubBeforeSub.tz, 1);

    // 学工平台搜索弹层
    await click('#navXgSearch');
    await p.waitForSelector('#xgSrIn');
    await p.fill('#xgSrIn', '贷款');
    await click('#xgSrGo');
    await p.waitForSelector('[data-sr-app="0"]');
    assert.match(await p.innerText('#xgSrRes'), /助学贷款/);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(350);

    // 点击桌面公告卡片 -> 直接在弹层渲染安全清洗后的富文本与附件
    await click('[data-tz-idx="0"]');
    await p.waitForSelector('#tzArticleBody');
    assert.equal(await p.evaluate(() => window.__xss || 0), 0);
    assert.match(await p.innerText('.sheet'), /元旦安全须知\.pdf/);
    await click('#tzDetClose');
    await p.waitForTimeout(350);

    // 点击「常用服务」中的学生请假 -> 智能拦截进入内置 #xgqj（非外部网页）
    await click('#xgCards [data-xgname="学生请假"]');
    await p.waitForSelector('#qjNewBtn');
    assert.equal(await p.locator('#page-xgqj.active').count(), 1);
    assert.match(await p.innerText('#page-xgqj'), /364 天/);

    // 2. 学生请假原生申请 -> 校验 -> 提交 -> 详情与审核流 -> 撤回
    await click('#qjNewBtn');
    await p.waitForSelector('#qjSubmit');
    await p.fill('#qjStart', '2026-12-28');
    await p.fill('#qjEnd', '2026-12-29');
    assert.match(await p.innerText('#qjDaysOut'), /2 天/);
    await p.fill('#qjReason', '回家办理身份证');
    await click('#qjSubmit');
    await p.waitForSelector('[data-qj-i="0"]');
    await click('[data-qj-i="0"]');
    await p.waitForSelector('.xg-flow');
    assert.match(await p.innerText('.sheet'), /辅导员审批/);
    await click('#qjDetBack');
    await click('#confirmAction');
    await p.waitForSelector('#qjBody .empty-hint');
    console.log('Hub, notice card XSS check, smart route interception, and student leave workflow passed');

    // 3. 返回学工桌面校验缓存命中（零重复请求 + 保留上次选中的分组）与手动强制刷新
    await click('#navBack');
    await p.waitForSelector('#xgBuiltinGrid');
    assert.equal(await p.locator('#xgAppGroups [data-fzdm="RCGL"].on').count(), 1);
    const hubAfterBack = await countHubCalls();
    assert.deepEqual(hubAfterBack, hubBeforeSub, 'returning to #xg should hit cache with zero extra requests');

    await click('#navXgRefresh');
    await p.waitForFunction(prev => window.__xgCalls.filter(c => c.path.includes('getUserInfo.do')).length > prev, hubBeforeSub.user);
    const hubAfterForce = await countHubCalls();
    assert.equal(hubAfterForce.user, hubBeforeSub.user + 1);
    assert.equal(hubAfterForce.tz, hubBeforeSub.tz + 1);
    console.log('Hub icon styling, back-navigation cache hit, and manual force refresh passed');

    // 节假日离返校完整闭环：新增离校去向 -> 批量上传附件 -> 校验未勾选告知家长拦阻 -> 勾选提交 -> 详情附件与审核流 -> 延期返校 -> 撤回
    await click('#xgBuiltinGrid [data-xgtab="xgjj"]');
    await p.waitForSelector('#jjApplyNow');
    await click('#jjApplyNow');
    await p.waitForSelector('#edSaveMx');
    // 默认选择“回家”，验证自动回填家庭住址 JTDZ
    assert.equal(await p.inputValue('#edXxdz'), '安徽省合肥市蜀山区测试路1号');
    await p.fill('#edBy2', 'G1234');
    await click('#edSaveMx');
    await p.waitForSelector('#jjMxCards .xg-dir-card');
    assert.equal(await p.inputValue('#jjInLxr'), '张家长');

    // 原生附件上传（上传 2 个文件并删除第 2 个，验证 multipart 字段与删除接口）
    await p.setInputFiles('[data-up-input="FJ"]', [
      { name: '家长知情书.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('fake-jpeg-bytes') },
      { name: '临时草稿.txt', mimeType: 'text/plain', buffer: Buffer.from('temp-draft') }
    ]);
    await p.waitForSelector('[data-up-del="1"]');
    assert.equal(await p.evaluate(() => window.__jjState.uploads.length), 2);
    assert.equal(await p.evaluate(() => window.__jjState.uploads[0].fileField), 'files[]');
    await click('[data-up-del="1"]');
    await p.waitForTimeout(150);
    assert.deepEqual(await p.evaluate(() => window.__jjState.deletedUploads), ['UP-2']);

    // 未勾选“我已提前将行程告知家长”时阻止提交
    await click('#jjFormSubmit');
    await p.waitForTimeout(150);
    assert.equal(await p.evaluate(() => window.__jjState.saved.length), 0);

    // 勾选“我已提前将行程告知家长”后再提交
    await click('[data-confirm-field="DZ_XCGZJJ"]');
    await click('#jjFormSubmit');
    await p.waitForSelector('#jjCurDetail');
    const savedJj = await p.evaluate(() => window.__jjState.saved[0]);
    assert.equal(savedJj.data.JJRDM, 'YD2027');
    assert.equal(savedJj.data.DZ_XCGZJJ, '1');
    assert.ok(savedJj.data.FJ && savedJj.data.FJ.length > 10);
    assert.equal(savedJj.mxData.length, 1);
    assert.equal(savedJj.mxData[0].BY2, 'G1234');

    // 查看详情 + 已上传附件 + 审核流程 + 延期返校
    await click('#jjCurDetail');
    await p.waitForSelector('#jjDetDelay');
    assert.match(await p.innerText('.sheet'), /家长知情书\.jpg/);
    assert.match(await p.innerText('.sheet'), /辅导员审核/);
    await click('#jjDetDelay');
    await p.waitForSelector('#jjDelaySubmit');
    await p.fill('#jjDelayDate', '2027-01-04');
    await p.fill('#jjDelayReason', '返程高铁改签');
    await click('#jjDelaySubmit');
    await p.waitForTimeout(350);
    assert.equal(await p.evaluate(() => window.__jjState.delay.FXYQYY), '返程高铁改签');

    // 修改登记 + 切换旅游并从地区选择器选中地区 + 保存覆盖
    await click('#jjCurEdit');
    await p.waitForSelector('[data-mx-edit="0"]');
    await click('[data-mx-edit="0"]');
    await p.selectOption('#edJjrqx', 'TRAVEL');
    await p.fill('#edQxdzSearch', '上海');
    await p.waitForSelector('[data-rid="310100"]');
    await click('[data-rid="310100"]');
    await click('#edSaveMx');
    await click('#jjFormSubmit');
    await p.waitForSelector('#jjCurDetail');
    const editedJj = await p.evaluate(() => window.__jjState.saved[window.__jjState.saved.length - 1]);
    assert.equal(editedJj.data.WID, 'JJ-NEW-1');
    assert.equal(editedJj.mxData[0].QXDZ, '310100');

    // 撤回申请
    await click('#jjCurBack');
    await click('#confirmAction');
    await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => window.__jjState.backed), true);
    console.log('Holiday leave/return registration, edit+region picker, audit flow, delay return, and withdraw passed');

    // 4. 通知公告页：栏目切换 + 详情 + 附件 + 标记已办理
    await goXgSub('xgtz');
    await p.waitForSelector('[data-tz-row="0"]');
    await click('[data-tz-row="0"]');
    await p.waitForSelector('#tzMarkHandled');
    assert.equal(await p.evaluate(() => window.__xss || 0), 0);
    await click('#tzMarkHandled');
    await p.fill('#tzBlsm', '已完成离返校登记');
    await click('#tzHandleSubmit');
    await p.waitForTimeout(300);
    assert.ok(await p.evaluate(() => window.__tzHandled.some(x => x.LX === '2' && x.BLSM === '已完成离返校登记')));
    console.log('Notice browse, detail, XSS sanitization, and mark-handled passed');

    // 5. 学工消息：全部已读 -> 返回学工桌面校验未读状态即时同步且不重复请求
    await goXgSub('xgxx');
    await p.waitForSelector('[data-xx-i="0"]');
    await click('#xxReadAll');
    await click('#confirmAction');
    await p.waitForSelector('#xxBody .empty-hint');
    assert.ok(await p.evaluate(() => window.__msgRead.includes('ALL')));

    const hubBeforeMsgBack = await countHubCalls();
    await click('#navBack');
    await p.waitForSelector('#xgBuiltinGrid');
    assert.match(await p.innerText('#xgCards'), /暂无未读消息/);
    assert.doesNotMatch(await p.innerText('#xgCards'), /未读 1/);
    assert.deepEqual(await countHubCalls(), hubBeforeMsgBack, 'back from #xgxx should keep hub cached while reflecting read state');

    // 6. 其余 6 大内置子页渲染验证（宿舍、综测、奖学金、荣誉、困难生、勤工+薪资+空余时间、贷款）
    await click('#xgBuiltinGrid [data-xgtab="xgzs"]');
    await p.waitForSelector('#page-xgzs .xg-hero');
    assert.match(await p.innerText('#page-xgzs'), /8号楼北楼/);

    await goXgSub('xgzc');
    await p.waitForSelector('.xg-radar-list');
    assert.match(await p.innerText('#page-xgzc'), /学业成绩/);
    assert.match(await p.innerText('#page-xgzc'), /88\.6/);

    await goXgSub('xgjxj');
    await p.waitForSelector('#page-xgjxj .xg-row');
    assert.match(await p.innerText('#page-xgjxj'), /优秀学生奖学金/);

    await goXgSub('xgry');
    await p.waitForSelector('#page-xgry .xg-row');
    assert.match(await p.innerText('#page-xgry'), /三好学生/);

    await goXgSub('xgkns');
    await p.waitForSelector('#page-xgkns .xg-hero');
    assert.match(await p.innerText('#page-xgkns'), /2026 学年困难生认定/);

    await goXgSub('xgqgzx');
    await p.waitForSelector('[data-qg-sal="0"]');
    await click('[data-qg-sal="0"]');
    await p.waitForSelector('.sheet .info-row');
    assert.match(await p.innerText('.sheet'), /450 元/);
    await click('#qgSalClose');
    await p.waitForTimeout(350);
    await click('#qgFreeBtn');
    await p.waitForSelector('[data-ftk="1:T1"]');
    await click('[data-ftk="1:T1"]');
    await click('#qgFtSave');
    await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => window.__qgFreeSaved[0][0].ZJ), '1');

    await goXgSub('xgdk');
    await p.waitForSelector('#page-xgdk .xg-hero');
    assert.match(await p.innerText('#page-xgdk'), /国家助学贷款/);

    // 7. 320px 暗色视口下校验全部 12 个有数据学工页面无横向溢出
    await p.setViewportSize({ width: 320, height: 640 });
    await p.emulateMedia({ colorScheme: 'dark' });
    const xgTabs = ['xg', 'xgjj', 'xgtz', 'xgxx', 'xgqj', 'xgzs', 'xgzc', 'xgjxj', 'xgry', 'xgkns', 'xgqgzx', 'xgdk'];
    await click('#navBack');
    await p.waitForSelector('#xgBuiltinGrid');
    for (const tab of xgTabs) {
      if (tab !== 'xg') {
        await click(`#xgBuiltinGrid [data-xgtab="${tab}"]`);
      }
      await p.waitForTimeout(120);
      const overflow = await p.evaluate(t => {
        const active = document.querySelector('#page-' + t + '.active');
        if (!active) return ['inactive:' + t];
        const els = [active, ...active.querySelectorAll('.group,.card,.svc-grid,.seg,.ios-input,.info-row,.xg-hero,.xg-stats')];
        return els.filter(el => el.scrollWidth > el.clientWidth + 2).map(el => el.className);
      }, tab);
      assert.deepEqual(overflow, [], `overflow on ${tab} at 320px dark`);
      if (tab !== 'xg') {
        await click('#navBack');
        await p.waitForSelector('#xgBuiltinGrid');
      }
    }

    // 8. 全局搜索可搜到学工内置子页
    await click('[data-tab=home]');
    await click('#navSearch');
    await p.fill('#srInput', '请假');
    assert.equal(await p.locator('#srLocal [data-act="xgqj"]').count(), 1);

    assert.deepEqual(errors, []);
    console.log('All Student Affairs (学工系统) built-in sub-pages regression passed');
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e, errors);
  process.exitCode = 1;
});
