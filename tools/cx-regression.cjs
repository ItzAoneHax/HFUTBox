// 超星学习通端到端离线回归测试（含多端浅深色截图与 de-ai-ui / impeccable 自动校验）
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

const origin = 'https://hfutbox.local';
const root = path.resolve(__dirname, '..');
const shotsDir = process.env.HX_SHOTS || '';

// 1x1 浅蓝 PNG，用于模拟二维码和仅预览课件页
const SAMPLE_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAADElEQVR4nGNgGAUQAQAAQAAB7A9t5wAAAABJRU5ErkJggg==';

const MOCK_COURSES = {
  channelList: [
    {
      cpi: 48310001,
      content: {
        id: 15990001, state: 0, isFiled: 0, isretire: 0, name: '计算机25-1班,计算机25-2班',
        course: { data: [{ id: 26880001, name: '概率论与数理统计', teacherfactor: '于莉', schools: '合肥工业大学', coursestate: 0, imageurl: '' }] }
      }
    },
    {
      cpi: 48310001,
      content: {
        id: 15990002, state: 0, isFiled: 0, isretire: 0, name: '计算机25-1班',
        course: { data: [{ id: 26880002, name: '数据结构与算法设计及综合实践（2026秋季荣誉双语实验班）', teacherfactor: '张明远', schools: '合肥工业大学', coursestate: 0, imageurl: '' }] }
      }
    },
    {
      cpi: 48310001,
      content: {
        id: 15990003, state: 0, isFiled: 0, isretire: 0, name: '全校公选 03 班',
        course: { data: [{ id: 26880003, name: '汇编语言与接口技术', teacherfactor: '王建国', schools: '合肥工业大学', coursestate: 0, imageurl: '' }] }
      }
    },
    {
      cpi: 48310001,
      content: {
        id: 15990004, state: 1, isFiled: 0, isretire: 0, name: '2025秋 1班',
        course: { data: [{ id: 26880004, name: '高等数学（上）', teacherfactor: '陈教授', schools: '合肥工业大学', coursestate: 1, imageurl: '' }] }
      }
    }
  ]
};

const MIDDLE_HTML = (cid, clazz) => `<!doctype html><html><body>
  <input type="hidden" id="courseid" value="${cid}"/>
  <input type="hidden" id="clazzid" value="${clazz}"/>
  <input type="hidden" id="cpi" value="48310001"/>
  <input type="hidden" id="enc" value="enc_${cid}"/>
  <input type="hidden" id="enc2" value="enc2_${cid}"/>
  <input type="hidden" id="oldenc" value="old_${cid}"/>
  <input type="hidden" id="openc" value="openc_${cid}"/>
  <input type="hidden" id="workEnc" value="wenc_${cid}"/>
  <input type="hidden" id="examEnc" value="eenc_${cid}"/>
  <input type="hidden" id="userId" value="40280001"/>
  <input type="hidden" id="t" value="1798643111162"/>
</body></html>`;

const MAT_ROOT_HTML = `<!doctype html><html><body>
  <input type="hidden" id="enc" value="old_26880001"/>
  <input type="hidden" id="totalPage" value="2"/>
  <input type="hidden" id="currentPageNo" value="1"/>
  <ul class="dataBody_td" dataName="江慧老师的课件" type="afolder" id="1388171361" isdown="1" objectId="">
    <li class="dataBody_file" onclick="toOpen('dir','afolder',1388171361,'','','',2,1,'15990001','abcdef0123456789abcdef0123456789','','1798643111162','')"></li>
    <li class="dataBody_name_stu"><dl class="dataBody_text"><dt><a class="rename_title" title="江慧老师的课件">江慧老师的课件</a></dt></dl></li>
    <li class="dataBody_size_stu"> - </li>
    <li class="dataBody_creater_stu"><span>江慧</span></li>
    <li class="dataBody_time_stu">11-16 11:40</li>
  </ul>
  <ul class="dataBody_td" dataName="Chapter07_DynamicProgramming_Advanced_Optimization_Notes_2026_Final_v3.pptx" type="pptx" id="1387935608" isdown="1" objectId="4bf5ad2818a4e43aa73bb9939fb627f1">
    <li class="dataBody_name_stu">
      <dl class="dataBody_text"><dt><a class="rename_title" title="Chapter07_DynamicProgramming_Advanced_Optimization_Notes_2026_Final_v3.pptx">Chapter07_DynamicProgramming_Advanced_Optimization_Notes_2026_Final_v3.pptx</a></dt></dl>
      <ul class="operate"><li class="operate_down"><a href="https://mooc1.chaoxing.com/coursedata/downloadData?dataId=1387935608&classId=15990001&cpi=48310001&courseId=26880001&ut=s">下载</a></li></ul>
    </li>
    <li class="dataBody_size_stu"> 14.6MB </li>
    <li class="dataBody_creater_stu"><span>于莉</span></li>
    <li class="dataBody_time_stu">12-26 20:48</li>
  </ul>
  <ul class="dataBody_td" dataName="期末重点习题解析（教师禁下载版）.pdf" type="pdf" id="1387935609" isdown="0" objectId="9999ad2818a4e43aa73bb9939fb627f2">
    <li class="dataBody_name_stu"><dl class="dataBody_text"><dt><a class="rename_title" title="期末重点习题解析（教师禁下载版）.pdf">期末重点习题解析（教师禁下载版）.pdf</a></dt></dl></li>
    <li class="dataBody_size_stu"> 3.2MB </li>
    <li class="dataBody_creater_stu"><span>于莉</span></li>
    <li class="dataBody_time_stu">12-29 09:15</li>
  </ul>
</body></html>`;

const MAT_ROOT_PAGE2_HTML = `<!doctype html><html><body>
  <input type="hidden" id="enc" value="old_26880001"/>
  <input type="hidden" id="totalPage" value="2"/>
  <input type="hidden" id="currentPageNo" value="2"/>
  <ul class="dataBody_td" dataName="期中复习提纲.pdf" type="pdf" id="1387935699" isdown="1" objectId="8888ad2818a4e43aa73bb9939fb627f9">
    <li class="dataBody_name_stu">
      <dl class="dataBody_text"><dt><a class="rename_title" title="期中复习提纲.pdf">期中复习提纲.pdf</a></dt></dl>
      <ul class="operate"><li class="operate_down"><a href="https://mooc1.chaoxing.com/coursedata/downloadData?dataId=1387935699&classId=15990001&cpi=48310001&courseId=26880001&ut=s">下载</a></li></ul>
    </li>
    <li class="dataBody_size_stu"> 1.9MB </li>
    <li class="dataBody_creater_stu"><span>于莉</span></li>
    <li class="dataBody_time_stu">11-05 16:30</li>
  </ul>
</body></html>`;

const MAT_SUB_HTML = `<!doctype html><html><body>
  <input type="hidden" id="enc" value="old_26880001"/>
  <ul class="dataBody_td" dataName="第四章_随机变量的数字特征.pptx" type="pptx" id="1388179901" isdown="1" objectId="7777ad2818a4e43aa73bb9939fb627f3">
    <li class="dataBody_name_stu">
      <dl class="dataBody_text"><dt><a class="rename_title" title="第四章_随机变量的数字特征.pptx">第四章_随机变量的数字特征.pptx</a></dt></dl>
      <ul class="operate"><li class="operate_down"><a href="https://mooc1.chaoxing.com/coursedata/downloadData?dataId=1388179901&classId=15990001&cpi=48310001&courseId=26880001&ut=s">下载</a></li></ul>
    </li>
    <li class="dataBody_size_stu"> 5.8MB </li>
    <li class="dataBody_creater_stu"><span>江慧</span></li>
    <li class="dataBody_time_stu">11-28 14:20</li>
  </ul>
</body></html>`;

const CHAPTERS_HTML = `<!doctype html><html><body>
  <div class="chapter_unit">
    <div class="chapter_item"><div class="catalog_title"><div class="catalog_num">1</div><div class="catalog_name"><a class="clicktitle"><span>第一章 随机事件及其概率</span></a></div></div></div>
    <div class="catalog_level"><ul>
      <li><div class="chapter_item" id="cur1277801194" title="随机试验与随机事件"><div class="catalog_title"><div class="catalog_name"><a class="clicktitle"><span class="catalog_sbar">1.1</span> 随机试验与随机事件</a></div><div class="catalog_task"><input type="hidden" value="2" class="knowledgeJobCount"/></div></div></div></li>
      <li><div class="chapter_item" id="cur1277801230" title="条件概率与全概率公式"><div class="catalog_title"><div class="catalog_name"><a class="clicktitle"><span class="catalog_sbar">1.2</span> 条件概率与全概率公式</a></div></div></div></li>
    </ul></div>
  </div>
</body></html>`;

const CARDS_HTML = `<!doctype html><html><body><script>
  mArg = "";
  try {
    mArg = {"attachments":[{"type":"document","property":{"module":"insertdoc","name":"1.1 随机事件课堂讲义.pdf","type":".pdf","hsize":"2.4 MB","download":1,"objectid":"docobj001"}}]};
  } catch (e) {}
</script></body></html>`;

const WORKS_HTML = cid => {
  if (cid === '26880001') {
    return `<!doctype html><html><body><div class="bottomList"><ul>
      <li data="https://mooc1.chaoxing.com/mooc-ans/mooc2/work/task?courseId=26880001&classId=15990001&cpi=48310001&workId=60014047&answerId=0&enc=abc">
        <div class="right-content"><p class="overHidden2">第六章 参数估计课后作业</p><p class="status">未交</p></div>
        <div class="time notOver">剩余5小时12分钟</div>
      </li>
      <li data="https://mooc1.chaoxing.com/mooc-ans/mooc2/work/task?courseId=26880001&classId=15990001&cpi=48310001&workId=59552123&answerId=56298935&enc=def">
        <div class="right-content"><p class="overHidden2">第五章 大数定律与中心极限定理</p><p class="status">已完成</p></div>
      </li>
    </ul></div></body></html>`;
  }
  if (cid === '26880003') {
    return `<!doctype html><html><body><div class="bottomList"><ul>
      <li data="https://mooc1.chaoxing.com/mooc-ans/mooc2/work/task?courseId=26880003&classId=15990003&cpi=48310001&workId=60019901&answerId=0&enc=ghi">
        <div class="right-content"><p class="overHidden2">汇编第二次实验报告与上机题（含附件模板）</p><p class="status">未交</p></div>
        <div class="time notOver">剩余26小时40分钟</div>
      </li>
    </ul></div></body></html>`;
  }
  return `<!doctype html><html><body><div class="bottomList"><ul></ul></div></body></html>`;
};

const WORK_DETAIL_HTML = `<!doctype html><html><body>
  <div class="detailsHead">
    <h2 class="mark_title">第六章 参数估计课后作业</h2>
    <div class="infoHead">
      <span>题量: 12</span><span>满分: 100</span>
      <p>作答时间:<em>12-28 10:00</em>至<em>12-31 23:59</em></p>
    </div>
  </div>
  <div class="questionLi">
    <h3 class="mark_name">1. (简答题) 设总体 X 服从正态分布，请写出未知参数的最大似然估计推导过程并上传实验记录表。</h3>
    <a objectid="attwork001" title="实验记录表模板.docx">实验记录表模板.docx</a>
  </div>
  <div class="questionLi">
    <h3 class="mark_name">2. (单选题) 关于无偏估计量与有效性的判定，下列说法正确的是？</h3>
  </div>
</body></html>`;

const EXAMS_HTML = cid => {
  if (cid === '26880001') {
    return `<!doctype html><html><body><div class="bottomList"><ul>
      <li><div onclick="startExam('12001152')"><div class="right-content"><p class="overHidden2">第 6-7 章 阶段限时测验</p><p class="status">未开始</p></div><div class="time">剩余2天4小时</div></div></li>
      <li><div onclick="viewExamAnswer('11458938')"><div class="right-content"><p class="overHidden2">第 1-2 章 随堂测试</p><p class="status">已完成</p></div><span class="numspan">96分</span></div></li>
    </ul></div></body></html>`;
  }
  return `<!doctype html><html><body><div class="bottomList"><ul></ul></div></body></html>`;
};

const NOTICES_JSON = {
  status: true,
  notices: {
    lastGetId: 'n_page_2',
    lastPage: '0',
    list: [
      {
        uuid: 'n001', title: '第六章作业提交说明与实验模板更新', createrName: '于莉',
        completeTime: '2026-12-30 19:20', isread: '0',
        content: '请各位同学于本周四 23:59 前提交第六章参数估计作业，PDF 或手写拍照清晰即可。',
        attachment: JSON.stringify([{ attachmentType: 25, att_web: { examOrWork: 'work', title: '第六章 参数估计课后作业', content: '12-31 23:59', url: 'https://mooc1.chaoxing.com/mooc2/work/list' } }])
      },
      {
        uuid: 'n002', title: '第 17 周周五调课与答疑室安排通知', createrName: '王建国',
        completeTime: '2026-12-29 14:05', isread: 1,
        content: '本周五下午 3-4 节汇编课程调整至翡翠湖校区科教楼 B 座 1102，并同步开放期末答疑。',
        attachment: ''
      }
    ]
  }
};

async function auditUi(page, label, opts = {}) {
  await page.waitForTimeout(260);
  if (!opts.keepToast) {
    await page.evaluate(() => {
      document.querySelectorAll('.toast.show').forEach(t => t.classList.remove('show'));
    });
    await page.waitForTimeout(80);
  }
  const res = await page.evaluate(() => {
    const active = document.querySelector('.page.active');
    const sheet = document.querySelector('#sheetRoot .sheet:not([inert])');
    const rootEl = sheet || active;
    if (!rootEl) return { overflow: ['missing-root'], emojis: [], bangs: [], nonTabular: [], nestedInteractive: [], badTablist: [], unlabeledInputs: [] };

    const overflow = [...rootEl.querySelectorAll('.group,.seg,.seg-item,.cx-row,.cx-row-split,.cx-toolbar,.cx-summary-bar,.cx-account-card,.cx-crumbs,.cx-banner,.cx-detail-kv,.cx-doc-item,.cx-sheet-list,.cx-chips-grid,.cx-hm-list,.cx-hm-row,[data-widget="cx"],.cx-file-tools,.cx-batch,.cx-batch-tools,.cx-batch-row,.cx-batch-actions .btn')]
      .filter(el => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2)
      .map(el => `${el.tagName}.${el.className}(${el.scrollWidth}>${el.clientWidth})`);
    const pageOverflow = rootEl.scrollWidth > rootEl.clientWidth + 2
      ? [`ROOT(${rootEl.scrollWidth}>${rootEl.clientWidth})`] : [];
    overflow.push(...pageOverflow);

    const txt = rootEl.innerText || '';
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu;
    const emojis = txt.match(emojiRe) || [];
    const bangs = (txt.match(/[!！]/g) || []);
    const nonTabular = [...rootEl.querySelectorAll('.cx-summary-cell b, .cx-tag, .cx-kv-cell b, .cx-sec-meta, .cx-chip, .cx-batch-status, .cx-row-sub, .cx-doc-sub, .cx-more-btn')]
      .filter(el => el.offsetParent && !getComputedStyle(el).fontVariantNumeric.includes('tabular-nums'))
      .map(el => el.className);

    const nestedInteractive = [...rootEl.querySelectorAll('[role="button"] button, [role="button"] a, button button, a button')]
      .filter(el => el.offsetParent)
      .map(el => `${el.tagName}.${el.className}`);

    const badTablist = [...rootEl.querySelectorAll('[role="tablist"]')]
      .filter(el => el.offsetParent && !el.querySelector('[role="tab"]'))
      .map(el => el.className);

    const unlabeledInputs = [...rootEl.querySelectorAll('input:not([type="hidden"])')]
      .filter(el => {
        if (!el.offsetParent) return false;
        if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return false;
        if (el.id && rootEl.querySelector(`label[for="${CSS.escape(el.id)}"]`)) return false;
        return true;
      })
      .map(el => el.id || el.type);

    return { overflow, emojis, bangs, nonTabular, nestedInteractive, badTablist, unlabeledInputs };
  });
  assert.deepEqual(res.overflow, [], `${label} overflow`);
  assert.deepEqual(res.emojis, [], `${label} emojis`);
  assert.deepEqual(res.bangs, [], `${label} exclamation marks`);
  assert.deepEqual(res.nonTabular, [], `${label} tabular-nums`);
  assert.deepEqual(res.nestedInteractive, [], `${label} nested interactive controls`);
  assert.deepEqual(res.badTablist, [], `${label} invalid role=tablist`);
  assert.deepEqual(res.unlabeledInputs, [], `${label} unlabeled inputs`);
  if (shotsDir) {
    fs.mkdirSync(shotsDir, { recursive: true });
    await page.screenshot({ path: path.join(shotsDir, label + '.png') });
  }
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.HX_BROWSER || 'msedge' });
  const errors = [];
  const requests = [];
  let qrPollCount = 0;
  let cardReqCount = 0;
  let failSecondCourse = true;
  let delayNextMaterials = false;
  let failStream = 0;
  let failSubfolder = false;
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
  page.on('pageerror', e => errors.push(e.stack || e.message));
  page.setDefaultTimeout(6000);

  try {
    await page.route(/^https?:/, async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      if (/^\/(index\.html|favicon\.png|(css|js)\/[\w.-]+)$/.test(url.pathname)) {
        return route.fulfill({ path: path.join(root, url.pathname) });
      }
      if (url.pathname === '/cx_download_ticket') {
        requests.push('dl_ticket');
        return route.fulfill({ json: { ticket: 'tk_demo_123' } });
      }
      if (url.pathname === '/cx_download') {
        requests.push('dl_stream');
        if (failStream && --failStream === 0) return route.fulfill({ status: 503, body: 'offline' });
        return route.fulfill({
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="slide.pptx"' },
          body: Buffer.from('DEMO_PPTX_STREAM_CONTENT')
        });
      }
      if (url.pathname !== '/cx_proxy') return route.abort();

      const p = req.postDataJSON();
      const target = new URL(p.url);
      requests.push(target.pathname);

      if (target.pathname === '/login') {
        return route.fulfill({
          json: {
            status: 200, url: p.url, headers: { 'set-cookie': ['route=abc; Path=/'] },
            body: '<input type="hidden" id="uuid" value="u_qr_1"/><input type="hidden" id="enc" value="e_qr_1"/>'
          }
        });
      }
      if (target.pathname === '/createqr') {
        return route.fulfill({ json: { status: 200, url: p.url, headers: { 'set-cookie': [] }, b64: SAMPLE_PNG_B64 } });
      }
      if (target.pathname === '/getauthstatus') {
        qrPollCount++;
        if (qrPollCount >= 2) {
          return route.fulfill({
            json: {
              status: 200, url: p.url,
              headers: { 'set-cookie': ['UID=40280001; Path=/', '_uid=40280001; Path=/', 'vc3=tok_demo; Path=/'] },
              body: JSON.stringify({ status: true })
            }
          });
        }
        return route.fulfill({ json: { status: 200, url: p.url, headers: { 'set-cookie': [] }, body: JSON.stringify({ status: false, type: '3', mes: '未登录' }) } });
      }
      if (target.pathname === '/fanyalogin') {
        assert.ok(p.form && p.form.uname && p.form.password && p.form.uname !== '13800138000', 'password login must encrypt credentials');
        return route.fulfill({
          json: {
            status: 200, url: p.url,
            headers: { 'set-cookie': ['UID=40280001; Path=/', '_uid=40280001; Path=/', 'vc3=tok_pwd; Path=/'] },
            body: JSON.stringify({ status: true })
          }
        });
      }
      if (target.pathname === '/mooc/accountManage') {
        return route.fulfill({ json: { status: 200, url: p.url, headers: { 'set-cookie': [] }, body: '<span id="messageName">林同学</span><span id="schoolName">合肥工业大学</span>' } });
      }
      if (target.pathname.endsWith('/backclazzdata')) {
        return route.fulfill({ json: { status: 200, url: p.url, headers: { 'set-cookie': [] }, body: JSON.stringify(MOCK_COURSES) } });
      }
      if (target.pathname.endsWith('/stucoursemiddle')) {
        const cid = target.searchParams.get('courseid');
        if (cid === '26880002' && failSecondCourse) {
          failSecondCourse = false;
          return route.fulfill({ json: { status: 500, url: p.url, headers: { 'set-cookie': [] }, body: 'temporary error' } });
        }
        return route.fulfill({ json: { status: 200, url: 'https://mooc2-ans.chaoxing.com/mooc2-ans/mycourse/stu', headers: { 'set-cookie': [] }, body: MIDDLE_HTML(cid, target.searchParams.get('clazzid')) } });
      }
      if (target.pathname.endsWith('/coursedata/stu-datalist')) {
        if (delayNextMaterials) {
          delayNextMaterials = false;
          await new Promise(r => setTimeout(r, 260));
        }
        const did = target.searchParams.get('dataId');
        if (did && failSubfolder) return route.fulfill({ json: { status: 503, url: p.url, body: '' } });
        const pg = target.searchParams.get('pages');
        const html = did ? MAT_SUB_HTML : (pg === '2' ? MAT_ROOT_PAGE2_HTML : MAT_ROOT_HTML);
        return route.fulfill({ json: { status: 200, url: p.url, headers: { 'set-cookie': [] }, body: html } });
      }
      if (target.pathname.endsWith('/mycourse/studentcourse')) {
        return route.fulfill({ json: { status: 200, url: p.url, headers: { 'set-cookie': [] }, body: CHAPTERS_HTML } });
      }
      if (target.pathname.endsWith('/knowledge/cards')) {
        cardReqCount++;
        return route.fulfill({ json: { status: 200, url: p.url, headers: { 'set-cookie': [] }, body: CARDS_HTML } });
      }
      if (target.pathname.includes('/ananas/status/')) {
        if (target.pathname.includes('9999ad2818')) {
          return route.fulfill({ json: { status: 200, url: p.url, headers: { 'set-cookie': [] }, body: JSON.stringify({ status: 'success', thumb: 'https://s3.ananas.chaoxing.com/doc/demo/', pagenum: 2 }) } });
        }
        return route.fulfill({ json: { status: 200, url: p.url, headers: { 'set-cookie': [] }, body: JSON.stringify({ status: 'success', download: 'https://d0.cldisk.com/download/docobj001', filename: '1.1 随机事件课堂讲义.pdf' }) } });
      }
      if (target.hostname === 's3.ananas.chaoxing.com') {
        return route.fulfill({ json: { status: 200, url: p.url, headers: { 'set-cookie': [], 'content-type': 'image/png' }, b64: SAMPLE_PNG_B64 } });
      }
      if (target.pathname.endsWith('/mooc2/work/list')) {
        return route.fulfill({ json: { status: 200, url: p.url, headers: { 'set-cookie': [] }, body: WORKS_HTML(target.searchParams.get('courseId')) } });
      }
      if (target.pathname.includes('/mooc2/work/task')) {
        return route.fulfill({ json: { status: 200, url: p.url, headers: { 'set-cookie': [] }, body: WORK_DETAIL_HTML } });
      }
      if (target.pathname.endsWith('/exam-list')) {
        return route.fulfill({ json: { status: 200, url: p.url, headers: { 'set-cookie': [] }, body: EXAMS_HTML(target.searchParams.get('courseid')) } });
      }
      if (target.pathname.endsWith('/getNoticeList')) {
        const result = p.form.lastValue ? { status: true, notices: {
          lastGetId: 'n_page_2', lastPage: '0',
          list: [NOTICES_JSON.notices.list[1], {
            uuid: 'n003', title: '期末复习资料与实验报告格式要求', createrName: '李老师', isread: '0',
            completeTime: '2026-12-27 15:00', content: '请使用新版模板，提交截止时间为 2027年1月8日 17:00。',
            attachment: [{att_web: {title: '课程主页', content: '参考资料'}},
              {att_clouddisk: {name: '复习提纲与报告模板.pdf', fileId: 'file123', size: 8192}},
              {att_clouddisk: {name: '2026年秋季学期概率论与数理统计期末复习题参考答案（修订版）.docx', fileId: 'file124', size: 183040}}]
          }, { uuid: 'n004', title: '补课安排', isread: false, createrName: '于莉' }]
        } } : NOTICES_JSON;
        return route.fulfill({ json: { status: 200, url: p.url, headers: { 'set-cookie': [] }, body: JSON.stringify(result) } });
      }
      return route.fulfill({ json: { status: 404, url: p.url, headers: { 'set-cookie': [] }, body: '' } });
    });

    // 跳过首次引导，直接进入学习通页面验证未登录态
    await page.addInitScript(() => {
      localStorage.setItem('hfutbox-v1', JSON.stringify({ version: 2, settings: { onboardingDone: true, autoCheckUpdate: false, theme: 'auto' } }));
    });
    await page.goto(origin + '/index.html#cx');
    await page.waitForSelector('#cxGoLogin');

    // 未登录态下导航栏不得渲染无意义的刷新与偏好设置按钮
    const loggedOutNav = await page.evaluate(() => ({
      refresh: !!document.getElementById('navCxRefresh'),
      prefs: !!document.getElementById('navCxPrefs')
    }));
    assert.deepEqual(loggedOutNav, { refresh: false, prefs: false }, 'logged-out nav hides refresh/prefs');
    await auditUi(page, '12-login-empty-mobile');

    // Windows：内置代理无法连接登录页，宿主通道应接管整个扫码流程，密码只提交一次。
    await page.evaluate(png => {
      const bridge = window.chrome.webview = new EventTarget();
      window.HXDesktop = { cxLogin: true };
      window.__loginCalls = [];
      window.__origFetch = window.fetch;
      window.fetch = (url, opts) => {
        if (url !== '/cx_proxy') return window.__origFetch(url, opts);
        const path = new URL(JSON.parse(opts.body).url).pathname;
        window.__loginCalls.push('proxy' + path);
        return Response.json({ status: 0, error: 'timed out' });
      };
      bridge.postMessage = raw => {
        if (!raw.startsWith('{')) return;
        const p = JSON.parse(raw);
        if (p.cmd !== 'cxLogin') return;
        window.__loginCalls.push(p.op);
        const reply = data => bridge.dispatchEvent(new MessageEvent('message', {
          data: { type: 'cxLogin', id: p.id, status: 200, headers: {}, ...data }
        }));
        if (p.op === 'login') {
          if (window.__failLogin) return reply({ status: 0, error: 'timeout' });
          return reply({ body: '<input value="q1" id="uuid"><input value="e1" id="enc">', headers: { 'set-cookie': ['route=test; Path=/'] } });
        }
        if (p.cookie !== 'route=test') throw new Error('login cookie lost');
        if (p.op === 'createqr' && p.uuid === 'q1') return reply({ b64: png });
        if (p.op === 'getauthstatus' && p.form.enc === 'e1') return reply({ body: '{"status":false,"type":3}' });
        if (p.op === 'fanyalogin' && p.form.password !== 'fixture') return reply({ status: 0, error: 'timeout' });
        throw new Error('unexpected login operation');
      };
    }, SAMPLE_PNG_B64);
    await page.click('#cxGoLogin');
    await page.waitForFunction(() => document.querySelector('#cxQrImg')?.naturalWidth > 0 &&
      document.querySelector('#cxQrStatus')?.innerText === '等待扫码');
    await page.click('#cxAuthSeg [data-value="pwd"]');
    await page.fill('#cxPhone', '13800138000');
    await page.fill('#cxPwd', 'fixture');
    await page.click('#cxPwdSub');
    await page.waitForSelector('#cxPwdMsg');
    assert.match(await page.innerText('#cxPwdMsg'), /超时/);
    assert.equal(await page.isEnabled('#cxPwdSub'), true);
    await page.evaluate(() => { window.__failLogin = true; });
    await page.click('#cxPwdSub');
    await page.waitForSelector('#cxPwdSub:enabled');
    assert.deepEqual(await page.evaluate(() => {
      window.fetch = window.__origFetch;
      delete window.chrome.webview;
      delete window.HXDesktop;
      return window.__loginCalls;
    }), ['proxy/login', 'login', 'createqr', 'getauthstatus', 'proxy/login', 'login', 'fanyalogin', 'proxy/login', 'login']);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#cxAuthBody', { state: 'detached' });

    // 打开登录弹层，检查二维码与密码切换
    await page.click('#cxGoLogin');
    await page.waitForSelector('#cxQrImg');
    await auditUi(page, '11-auth-qr-sheet');

    // 切换到手机号密码登录并完成登录
    await page.click('#cxAuthSeg .seg-item[data-value="pwd"]');
    await page.fill('#cxPhone', '13800138000');
    await page.fill('#cxPwd', 'Pass123456');
    await page.click('#cxPwdSub');
    await page.waitForSelector('#cxMainSeg');
    await page.waitForSelector('#cxWorkList .cx-row-split');

    // 登录后导航栏应显示刷新与设置按钮
    const loggedInNav = await page.evaluate(() => ({
      refresh: !!document.getElementById('navCxRefresh'),
      prefs: !!document.getElementById('navCxPrefs')
    }));
    assert.deepEqual(loggedInNav, { refresh: true, prefs: true }, 'logged-in nav shows refresh/prefs');

    // 验证自动同步待交作业进 campus.tasks.v1
    const tasksAfterSync = await page.evaluate(() => JSON.parse(localStorage.getItem('campus.tasks.v1') || '[]'));
    assert.ok(tasksAfterSync.some(t => t.source === 'cx' && t.text.includes('参数估计')), 'homework auto-synced to tasks');
    assert.ok(tasksAfterSync.some(t => t.source === 'cx' && t.text.includes('阶段限时测验')), 'exam auto-synced to tasks');

    // 验证搜索框输入不销毁 DOM 节点与焦点（保护中文 IME）
    await page.focus('#cxWorkSearch');
    await page.evaluate(() => { window.__cxSearchNode = document.getElementById('cxWorkSearch'); });
    await page.keyboard.type('参数');
    const imeCheck = await page.evaluate(() => ({
      sameNode: document.activeElement === window.__cxSearchNode,
      val: document.getElementById('cxWorkSearch').value,
      rows: document.querySelectorAll('#cxWorkList .cx-row-split').length,
      clearVisible: !document.getElementById('cxWorkClear').hidden
    }));
    assert.deepEqual(imeCheck, { sameNode: true, val: '参数', rows: 1, clearVisible: true }, 'IME search preserves DOM node & focus');
    await page.click('#cxWorkClear');
    const afterClear = await page.evaluate(() => ({
      sameNode: document.activeElement === window.__cxSearchNode,
      val: document.getElementById('cxWorkSearch').value,
      rows: document.querySelectorAll('#cxWorkList .cx-row-split').length
    }));
    assert.deepEqual(afterClear, { sameNode: true, val: '', rows: 2 }, 'clear button resets search and keeps focus');

    // 验证「已加入」按钮可逆移出并撤销恢复
    await page.click('[data-add-work="0"]');
    const removedState = await page.evaluate(() => ({
      btnText: document.querySelector('[data-add-work="0"]')?.innerText.trim(),
      inTasks: JSON.parse(localStorage.getItem('campus.tasks.v1') || '[]').some(t => t.source === 'cx' && t.text.includes('参数估计'))
    }));
    assert.equal(removedState.inTasks, false, 'clicking 已加入 removes item from tasks');
    assert.equal(removedState.btnText, '待办', 'button label switches back to 待办');
    await page.click('#toastAct');
    await page.waitForTimeout(120);
    const restoredState = await page.evaluate(() => JSON.parse(localStorage.getItem('campus.tasks.v1') || '[]').some(t => t.source === 'cx' && t.text.includes('参数估计')));
    assert.equal(restoredState, true, 'toast undo restores removed task');

    // 验证部分失败横幅存在
    await page.waitForSelector('#cxRetrySync');
    await auditUi(page, '03-hub-mobile-light');

    // 深色手机端
    await page.emulateMedia({ colorScheme: 'dark' });
    await auditUi(page, '04-hub-mobile-dark');

    // 360px 极窄屏：校验三个页签（作业与考试 / 课程课件 / 课程通知）搜索栏位置完全统一
    await page.setViewportSize({ width: 360, height: 740 });
    await page.emulateMedia({ colorScheme: 'light' });
    await auditUi(page, '05-hub-narrow-360');

    const measureToolbar = () => page.evaluate(() => {
      const tb = document.querySelector('#cxMainBody .cx-toolbar').getBoundingClientRect();
      const ch = document.querySelector('#cxMainBody .cx-chips').getBoundingClientRect();
      const sw = document.querySelector('#cxMainBody .cx-search-wrap').getBoundingClientRect();
      return {
        tbWidth: Math.round(tb.width),
        swLeft: Math.round(sw.left - tb.left),
        swTop: Math.round(sw.top - tb.top),
        swWidth: Math.round(sw.width),
        belowChips: sw.top >= ch.bottom - 1,
        inlineWithChips: Math.abs(sw.top - ch.top) <= 2
      };
    });

    for (const vp of [{ width: 360, height: 740 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(vp);
      const metrics = {};
      for (const tab of ['works', 'courses', 'notices']) {
        await page.click(`#cxMainSeg .seg-item[data-value="${tab}"]`);
        await page.waitForSelector('#cxMainBody .cx-search-wrap');
        metrics[tab] = await measureToolbar();
        assert.equal(metrics[tab].belowChips, true, `${vp.width}px ${tab} search bar must stack below chips`);
        assert.equal(metrics[tab].swLeft, 0, `${vp.width}px ${tab} search bar aligned flush left`);
        assert.ok(Math.abs(metrics[tab].swWidth - metrics[tab].tbWidth) <= 1, `${vp.width}px ${tab} search bar full width`);
      }
      assert.equal(metrics.notices.swTop, metrics.works.swTop, `${vp.width}px notices search top matches works`);
      assert.equal(metrics.courses.swTop, metrics.works.swTop, `${vp.width}px courses search top matches works`);
      if (vp.width === 360) {
        await auditUi(page, '05b-hub-notices-narrow-360');
        await page.click('#cxMainSeg .seg-item[data-value="courses"]');
        await auditUi(page, '05c-hub-courses-narrow-360');
      }
    }
    await page.click('#cxMainSeg .seg-item[data-value="works"]');
    await page.waitForSelector('#cxWorkList .cx-row-split');

    // 点击作业打开作业详情与提醒 Sheet
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click('[data-open-work="0"]');
    await page.waitForSelector('.cx-detail-kv');
    await auditUi(page, '10-work-detail-sheet');
    await page.click('#cxWdTask');
    await page.waitForTimeout(200);

    // 打开同步与提醒设置 Sheet
    await page.click('#navCxPrefs');
    await page.waitForSelector('#cxSwTasks');
    await auditUi(page, '13-prefs-sheet');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(180);

    // 切换到宽屏桌面 1366x820 浅色 & 深色
    await page.setViewportSize({ width: 1366, height: 820 });
    await auditUi(page, '01-hub-desktop-light');
    assert.equal((await measureToolbar()).inlineWithChips, true, '1366px works search bar inline with chips');
    await page.emulateMedia({ colorScheme: 'dark' });
    await auditUi(page, '02-hub-desktop-dark');
    await page.emulateMedia({ colorScheme: 'light' });

    // 通知页签 + 打开未读通知自动消红点
    await page.click('#cxMainSeg .seg-item[data-value="notices"]');
    await page.waitForSelector('[data-nidx="0"]');
    await auditUi(page, '07-hub-notices-desktop');
    assert.equal((await measureToolbar()).inlineWithChips, true, '1366px notices search bar inline with chips');
    assert.ok((await page.textContent('[data-nu="1"]')).includes('1'), 'initial unread notice count is 1');
    await page.click('[data-nidx="0"]');
    await page.waitForSelector('#cxNoticeToTask');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(180);
    assert.ok((await page.textContent('[data-nu="1"]')).includes('0'), 'opening notice marks it read locally');
    assert.equal((await page.textContent('#cxMainSeg [data-value="notices"] b')).trim(), '0', 'tab unread counter synced to 0');

    // 翻页去重、按附件检索、批量已读只处理当前结果，撤销不影响已打开的通知。
    await page.click('#cxMoreNotices');
    await page.waitForSelector('[data-nidx="3"]');
    assert.equal(await page.locator('#cxMoreNotices').count(), 0, 'stop on a repeated cursor');
    await page.click('[data-nu="1"]');
    await page.fill('#cxNoticeSearch', '提纲');
    assert.equal(await page.locator('[data-nidx]').count(), 1);
    assert.match(await page.innerText('.cx-notice-attachment'), /提纲/);
    await page.setViewportSize({ width: 360, height: 740 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await auditUi(page, '30-notice-filter-dark');
    await page.click('#cxMarkRead');
    assert.equal(await page.innerText('[data-nu="1"]'), '未读 1');
    assert.equal(await page.locator('[data-nidx]').count(), 0);
    await page.click('#toastAct');
    assert.equal(await page.innerText('[data-nu="1"]'), '未读 2');
    await page.click('[data-nidx="0"]');
    await page.click('#cxNoticeSave');
    assert.equal(await page.getAttribute('#cxNoticeSave', 'aria-pressed'), 'true');
    await auditUi(page, '31-notice-saved-mobile');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#sheetRoot .sheet', { state: 'detached' });
    await page.evaluate(() => CX.getNotices());
    await page.click('[data-nu="2"]');
    assert.equal(await page.innerText('[data-nu="1"]'), '未读 0', 'local read survives refresh');
    assert.equal(await page.innerText('[data-nu="2"]'), '收藏 1');
    assert.equal(await page.locator('#cxMoreNotices').count(), 0);
    assert.equal(await page.evaluate(() => CX.searchLocal('李老师 提纲').notices[0]?.id), 'n003');
    await page.click('[data-nidx="0"]');
    await page.click('#cxNoticeToTask');
    const deadline = page.locator('#sheetRoot input[type=datetime-local]');
    assert.equal(await deadline.inputValue(), '2027-01-08T17:00', 'fall back to body after undated attachment');
    await deadline.fill('2031-01-09T09:15');
    await page.fill('.task-form .ios-input', '提交实验报告');
    await page.click('.task-form button[type=submit]');
    await page.waitForSelector('#sheetRoot .sheet', { state: 'detached' });
    await page.click('[data-nidx="0"]');
    assert.equal(await page.innerText('#cxNoticeToTask'), '编辑待办');
    await page.click('#cxNoticeToTask');
    assert.equal(await deadline.inputValue(), '2031-01-09T09:15');
    assert.equal(await page.inputValue('.task-form .ios-input'), '提交实验报告');
    await page.click('#taskCxCourse');
    assert.match(await page.innerText('.cx-notice-body'), /新版模板/);
    await page.setViewportSize({ width: 320, height: 680 });
    await page.evaluate(() => { document.documentElement.dataset.textSize = 'larger'; });
    await auditUi(page, '33-notice-detail-large-text');
    await page.click('#cxNoticeSave');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#sheetRoot .sheet', { state: 'detached' });
    assert.equal(await page.innerText('[data-nu="2"]'), '收藏 0');
    await page.evaluate(() => CX.getNotices());
    const taskState = await page.evaluate(() => {
      const task = JSON.parse(localStorage.getItem('campus.tasks.v1')).find(t => t.cxKind === 'notice');
      const reminder = JSON.parse(localStorage.getItem('cx.reminders.v1')).find(r => r.id.startsWith(task.sourceId));
      return [CX.findNoticeForTask(task)?.id, reminder?.tab];
    });
    assert.deepEqual(taskState, ['n003', 'tasks'], 'task retains original notice after removing star and refreshing');
    await page.click('[data-nu="0"]');
    await auditUi(page, '34-notice-list-large-text');
    await page.click('[data-nu="3"]');
    assert.equal(await page.innerText('[data-nu="3"]'), '文件 2');
    assert.equal(await page.locator('#cxNoticeListWrap [data-natt]').count(), 1);
    assert.match(await page.innerText('#cxNoticeListWrap .cx-row-title'), /报告模板.pdf/);
    await page.fill('#cxNoticeSearch', '课程主页');
    assert.equal(await page.locator('#cxNoticeListWrap [data-natt]').count(), 0, 'link title does not match its sibling file');
    await page.fill('#cxNoticeSearch', '李老师 提纲');
    await page.evaluate(() => {
      window.__noticeDownloads = [];
      window.HXNative = {
        cxDownloadFile(raw, cb) {
          const name = JSON.parse(raw).fileName;
          window.__noticeDownloads.push(name);
          window.__finishNotice = () => window.__cxDlCB(cb.split("'")[1], { state: 'done', name });
        }
      };
    });
    await page.click('#cxNoticeListWrap [data-natt]');
    await page.waitForFunction(() => !!window.__finishNotice);
    await page.click('[data-nidx="0"]');
    assert.equal(await page.isDisabled('#sheetRoot [data-natt]'), true, 'shared download in progress');
    await page.evaluate(() => window.__finishNotice());
    await page.waitForSelector('#sheetRoot [data-natt]:enabled');
    assert.equal(await page.innerText('#sheetRoot [data-natt]'), '重新下载');
    assert.deepEqual(await page.evaluate(() => { delete window.HXNative; return window.__noticeDownloads; }), ['复习提纲与报告模板.pdf']);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#sheetRoot .sheet', { state: 'detached' });
    await page.click('#cxNoticeClear');
    await page.locator('#cxNoticeListWrap [data-natt]').last().scrollIntoViewIfNeeded();
    const title = page.locator('#cxNoticeListWrap .cx-row-title').last();
    assert.ok(await title.evaluate(el => el.scrollHeight <= el.clientHeight + 1), 'full file extension remains visible');
    await auditUi(page, '35-notice-files-large-text');
    await page.fill('#cxNoticeSearch', '提纲');
    await page.click('[data-nu="0"]');
    await page.click('[data-nidx="0"]');
    await page.click('#cxNoticeSave');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#sheetRoot .sheet', { state: 'detached' });
    await page.evaluate(() => { delete document.documentElement.dataset.textSize; });
    await page.click('#cxNoticeClear');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 1366, height: 820 });
    await auditUi(page, '32-notice-saved-desktop');
    const isolated = await page.evaluate(async () => {
      const uid = CX.getSession().uid;
      const task = JSON.parse(localStorage.getItem('campus.tasks.v1')).find(t => t.cxKind === 'notice');
      CX.saveSession({ uid: '90909090', cookie: 'UID=90909090; _uid=90909090' });
      await CX.getNotices();
      const other = CX.getCache();
      const result = [other.notices[0].isRead, other.savedNoticeIds?.length || 0, !!CX.findNoticeForTask(task)];
      CX.switchAccount(uid);
      CX.removeAccount('90909090');
      return [...result, CX.getCache().savedNoticeIds[0]];
    });
    assert.deepEqual(isolated, [false, 0, false, 'n003'], 'read state, saved notices and source links are isolated');

    // 课程页签
    await page.click('#cxMainSeg .seg-item[data-value="courses"]');
    await page.waitForSelector('[data-cidx="0"]');
    await auditUi(page, '06-hub-courses-desktop');
    assert.equal((await measureToolbar()).inlineWithChips, true, '1366px courses search bar inline with chips');

    // 进入第一门课「资料」页
    await page.click('[data-cidx="0"]');
    await page.waitForSelector('[data-dir="0"]');
    const visibleCancelIdle = await page.evaluate(() => [...document.querySelectorAll('[data-dl-cancel]')].filter(el => el.offsetParent !== null).length);
    assert.equal(visibleCancelIdle, 0, 'idle material rows must hide cancel buttons');
    await auditUi(page, '08-course-materials-desktop');

    // 当前目录、未加载的下一页与子目录。文件系统使用浏览器的隔离存储，验证实际写入。
    await page.evaluate(async () => {
      const dir = await navigator.storage.getDirectory();
      const file = await dir.getFileHandle('期中复习提纲.pdf', { create: true });
      const out = await file.createWritable();
      await out.write('existing');
      await out.close();
      window.__pickCount = 0;
      window.showDirectoryPicker = async () => {
        window.__pickCount++;
        if (window.__pickCount === 1) throw new DOMException('cancelled', 'AbortError');
        return dir;
      };
    });
    failSubfolder = true;
    await page.click('#cxBatchOpen');
    await page.waitForSelector('#cxBatchReload');
    assert.equal(await page.locator('[data-batch-file]').count(), 2);
    failSubfolder = false;
    await page.click('#cxBatchReload');
    await page.waitForSelector('[data-batch-file="2"]');
    assert.equal(await page.locator('[data-batch-file]').count(), 3, 'preview excluded');
    assert.equal(await page.isDisabled('#cxBatchSave'), true);
    await page.check('[data-batch-file="0"]');
    await page.fill('#cxBatchQuery', '江慧');
    await page.click('#cxBatchAll');
    await page.fill('#cxBatchQuery', '');
    assert.equal(await page.locator('[data-batch-file]:checked').count(), 2);
    await page.click('#cxBatchAll');
    await auditUi(page, '22-batch-materials-desktop');
    await page.click('#cxBatchSave');
    await page.waitForFunction(() => document.querySelector('.cx-batch-status')?.innerText.includes('已取消'));
    assert.ok(!requests.includes('dl_ticket'), 'cancelling directory selection starts no download');
    await page.setViewportSize({ width: 360, height: 740 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await auditUi(page, '23-batch-materials-dark');
    failStream = 2;
    await page.click('#cxBatchSave');
    await page.waitForSelector('.cx-batch-error');
    assert.equal(await page.locator('[data-batch-file]:checked').count(), 1, 'retry selects only failed item');
    assert.match(await page.locator('.cx-batch-row:has(input:checked)').innerText(), /期中/);
    await page.click('#cxBatchAll');
    await page.click('#cxBatchNew');
    assert.equal(await page.locator('[data-batch-file]:checked').count(), 1);
    await auditUi(page, '24-batch-retry-mobile');
    await page.click('#cxBatchSave');
    await page.waitForSelector('#cxBatch', { state: 'detached' });
    const saved = await page.evaluate(async () => {
      const dir = await navigator.storage.getDirectory();
      const entries = {};
      for await (const [name, handle] of dir) entries[name] = await (await handle.getFile()).text();
      return { entries, picks: window.__pickCount };
    });
    assert.equal(saved.picks, 3, 'one folder prompt per attempt');
    assert.equal(Object.keys(saved.entries).length, 4);
    assert.equal(saved.entries['期中复习提纲.pdf'], 'existing');
    assert.equal(saved.entries['期中复习提纲 (1).pdf'], 'DEMO_PPTX_STREAM_CONTENT');
    assert.equal(requests.filter(s => s === 'dl_ticket').length, 4);
    await page.emulateMedia({ colorScheme: 'light' });
    await auditUi(page, '25-course-materials-narrow');
    await page.setViewportSize({ width: 320, height: 680 });
    await page.evaluate(() => { document.documentElement.dataset.textSize = 'larger'; });
    await auditUi(page, '27-materials-large-text');
    await page.click('#cxBatchOpen');
    await page.click('#cxBatchAll');
    await auditUi(page, '28-batch-large-text');

    // WebView2 桥只打开一次目录。在第一份保存过程中停止，后续文件不再发起。
    await page.evaluate(() => {
      window.HXDesktop = { port: 12345 };
      const bridge = window.chrome.webview = new EventTarget();
      window.__desktopOps = [];
      bridge.postMessage = raw => {
        if (!raw.startsWith('{')) return;
        const p = JSON.parse(raw);
        if (p.cmd !== 'cxDownload') return;
        window.__desktopOps.push([p.op || 'file', p.batchId, p.ticket]);
        const reply = state => bridge.dispatchEvent(new MessageEvent('message', {
          data: { type: 'cxDownload', id: p.id, state, batchId: 'dir2', percent: 42 }
        }));
        if (p.op) reply('done');
        else {
          reply('progress');
          window.__finishFile = () => reply('done');
        }
      };
    });
    await page.click('#cxBatchSave');
    await page.waitForFunction(() => document.querySelector('.cx-batch-status')?.innerText.includes('42%'));
    await auditUi(page, '29-batch-progress');
    await page.click('#cxBatchClose');
    await page.evaluate(() => window.__finishFile());
    await page.waitForSelector('#cxBatchSave:enabled');
    assert.equal(await page.locator('[data-batch-file]:checked').count(), 2);
    assert.deepEqual(await page.evaluate(() => {
      delete window.HXDesktop;
      delete window.chrome.webview;
      delete document.documentElement.dataset.textSize;
      return window.__desktopOps;
    }), [['begin', undefined, undefined], ['file', 'dir2', 'tk_demo_123'], ['end', 'dir2', undefined]]);
    await page.click('#cxBatchClose');
    await page.waitForSelector('#cxBatch', { state: 'detached' });
    await page.setViewportSize({ width: 1366, height: 820 });

    // 测试资料分页追加
    await page.waitForSelector('#cxMatMore');
    await page.click('#cxMatMore');
    await page.waitForFunction(() => document.querySelector('#cxMatListWrap')?.innerText.includes('期中复习提纲.pdf'));

    // 测试普通下载与仅预览合 PDF
    await page.click('[data-dl="1"]');
    await page.waitForTimeout(200);
    assert.ok(requests.includes('dl_ticket'), 'direct download used streaming ticket');
    await page.click('[data-dl="2"]');
    await page.waitForTimeout(400);

    // 测试子文件夹下钻与面包屑返回
    await page.click('[data-dir="0"]');
    await page.waitForSelector('.cx-crumbs');
    assert.ok((await page.textContent('#cxCourseBody')).includes('第四章_随机变量的数字特征.pptx'));
    // 竞态防护：延迟根目录返回，期间切到章节页签，不得被迟到的资料响应覆盖
    delayNextMaterials = true;
    await page.click('.cx-crumb[data-crumb="0"]');
    await page.click('#cxCourseSeg .seg-item[data-value="chapters"]');
    await page.waitForSelector('[data-kid="1277801194"]');
    await page.waitForTimeout(360);
    assert.ok(await page.$('[data-kid="1277801194"]'), 'stale delayed materials response must not overwrite chapters tab');

    // 手机端测试「章节课件」展开、折叠与缓存复用（二次展开不再请求 cards）
    await page.setViewportSize({ width: 390, height: 844 });
    const beforeCards = cardReqCount;
    await page.click('[data-kid="1277801194"]');
    await page.waitForSelector('.cx-node-docs');
    assert.equal(cardReqCount, beforeCards + 1, 'first chapter expand fetches cards once');
    assert.equal(await page.getAttribute('[data-kid="1277801194"]', 'aria-expanded'), 'true', 'expanded chapter sets aria-expanded=true');
    await auditUi(page, '09-course-chapters-mobile');

    await page.click('[data-kid="1277801194"]');
    assert.equal(await page.$('.cx-node-docs'), null, 'second click collapses chapter accordion');
    assert.equal(await page.getAttribute('[data-kid="1277801194"]', 'aria-expanded'), 'false', 'collapsed chapter sets aria-expanded=false');
    await page.click('[data-kid="1277801194"]');
    await page.waitForSelector('.cx-node-docs');
    assert.equal(cardReqCount, beforeCards + 1, 're-expanding cached chapter makes zero duplicate cards requests');

    // 未展开章节也参与，两个小节内相同 objectId 只下载一次。
    await page.click('#cxBatchOpen');
    await page.waitForSelector('[data-batch-file]');
    assert.equal(cardReqCount, beforeCards + 2);
    assert.equal(await page.locator('[data-batch-file]').count(), 1);
    await page.click('#cxBatchAll');
    await auditUi(page, '26-batch-chapters-mobile');
    await page.evaluate(() => {
      window.__nativeOps = [];
      window.HXNative = {
        cxDownloadFile(raw, cb) {
          const p = JSON.parse(raw);
          window.__nativeOps.push([p.op || 'file', p.batchId, p.url]);
          const id = cb.split("'")[1];
          window.__cxDlCB(id, { state: 'done', batchId: 'dir1', name: p.fileName });
        }
      };
    });
    await page.click('#cxBatchSave');
    await page.waitForSelector('#cxBatch', { state: 'detached' });
    assert.deepEqual(await page.evaluate(() => { delete window.HXNative; return window.__nativeOps; }), [
      ['begin', undefined, undefined], ['file', 'dir1', 'https://d0.cldisk.com/download/docobj001'], ['end', 'dir1', undefined]
    ]);
    assert.match(await page.innerText('.cx-doc-sub'), /已下载/);

    // === 一级平台集成与跨模块联动校验 ===
    // 1) 「我的 → 账号与服务」应显示学习通入口与 1 / 5 配置向导
    await page.evaluate(() => HXOpenTab('me'));
    await page.waitForSelector('#page-me.active');
    assert.match(await page.innerText('#meCx'), /林同学.*3 门课/, 'meCx shows logged-in user and active course count');
    assert.match(await page.innerText('#meGuide'), /1 \/ 5/, 'meGuide counts cx among 5 platform accounts');
    await auditUi(page, '14-me-accounts-mobile');

    // 2) 「设置」页应提供学习通同步与提醒入口
    await page.click('#meSettings');
    await page.waitForSelector('#page-settings.active');
    assert.ok(await page.$('#meCxPrefs'), 'settings includes meCxPrefs');
    assert.ok(await page.$('#meCxAcc'), 'settings includes meCxAcc');

    // 3) 「关于工大盒子」服务来源应含超星学习通
    await page.evaluate(() => HXOpenTab('me'));
    await page.waitForSelector('#meAbout');
    await page.click('#meAbout');
    await page.waitForSelector('#sheetRoot .sheet .info-rows');
    assert.match(await page.innerText('#sheetRoot .sheet'), /超星学习通/, 'about sheet lists 超星学习通');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    // 4) 首页学习通卡片（手机浅色 + 桌面深色）与默认置顶 3x2 对称网格
    await page.evaluate(() => HXOpenTab('home'));
    await page.waitForSelector('#page-home.active [data-widget="cx"]');
    assert.ok(await page.$('#page-home .campus-links [data-act="cx"]'), 'home default pinned includes cx');
    assert.match(await page.innerText('#page-home [data-widget="cx"]'), /参数估计/, 'home cx card displays urgent homework');
    assert.equal(await page.$('#page-home .cx-hm-courses'), null, 'home cx card does not render folder course chips');
    await auditUi(page, '16-home-cx-mobile-light');

    // 点击首页学习通卡片右上角「课件」入口直达课程课件页签
    await page.click('#page-home [data-cx-hm-tab="courses"]');
    await page.waitForSelector('#page-cx.active [data-cidx="0"]');

    // 桌面端深色首页 + 左侧常用栏含学习通 + 全部服务「教学平台」独立分组
    await page.setViewportSize({ width: 1366, height: 820 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.evaluate(() => HXOpenTab('home'));
    await page.waitForSelector('#page-home.active [data-widget="cx"]');
    assert.ok(await page.$('.rail-services [data-rail="cx"]'), 'desktop sidebar rail includes cx');
    await auditUi(page, '17-home-cx-desktop-dark');

    await page.emulateMedia({ colorScheme: 'light' });
    await page.evaluate(() => HXOpenTab('services'));
    await page.waitForSelector('#page-services.active');
    const platformHead = await page.locator('#page-services .service-section h2').allInnerTexts();
    assert.ok(platformHead.includes('教学平台'), 'services page has standalone 教学平台 group');
    await auditUi(page, '15-services-platform-desktop');

    // 5) 待办清单反向直达学习通作业详情与课程资料
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => HXOpenTab('tasks'));
    await page.waitForSelector('#page-tasks.active .cx-task-src');
    await page.locator('#page-tasks .task-row', { hasText: '参数估计' }).locator('[data-task]').click();
    await page.waitForSelector('#taskCxDetail');
    assert.ok(await page.$('#taskCxCourse'), 'cx task edit sheet provides course materials jump');
    await page.click('#taskCxDetail');
    await page.waitForSelector('.cx-detail-kv');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    // 6) 全局搜索命中学习通课程、已缓存课件文件名与课程通知
    await page.evaluate(() => HXOpenTab('search'));
    await page.waitForSelector('#srInput');
    await page.fill('#srInput', 'DynamicProgramming');
    await page.waitForSelector('[data-cx-file-hit="0"]');
    await auditUi(page, '18-search-cx-hits-mobile');
    await page.click('[data-cx-file-hit="0"]');
    await page.waitForSelector('#page-cxcourse.active');
    assert.match(await page.inputValue('#cxMatSearch'), /DynamicProgramming/, 'clicking file search hit prefills materials filter');

    await page.evaluate(() => HXOpenTab('search'));
    await page.fill('#srInput', '调课');
    await page.waitForSelector('[data-cx-notice-hit="0"]');
    await page.fill('#srInput', '李老师 提纲');
    await page.locator('[data-cx-notice-hit]').filter({ hasText: '期末复习资料' }).click();
    assert.equal(await page.getAttribute('#cxNoticeSave', 'aria-pressed'), 'true');
    assert.equal(await page.innerText('#cxNoticeToTask'), '编辑待办');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#sheetRoot .sheet', { state: 'detached' });

    // 7) 课程表课程详情自动匹配学习通课程并直达课件
    await page.evaluate(() => {
      const today = new Date();
      const pad = n => String(n).padStart(2, '0');
      const dStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
      const wd = today.getDay() === 0 ? 7 : today.getDay();
      const mon = new Date(today.getTime() - (wd - 1) * 86400000);
      const monStr = `${mon.getFullYear()}-${pad(mon.getMonth() + 1)}-${pad(mon.getDate())}`;
      localStorage.setItem('portal.e5.meta', JSON.stringify({
        dataId: 12345, studentId: 67890,
        semesters: [{ id: 901, nameZh: '2026-2027学年第一学期', startDate: monStr, endDate: '2099-12-31' }]
      }));
      localStorage.setItem('portal.e5.table.901', JSON.stringify({
        units: [
          { indexNo: 1, startTime: 800, endTime: 940, startTimeText: '08:00', endTimeText: '09:40' },
          { indexNo: 2, startTime: 1000, endTime: 1140, startTimeText: '10:00', endTimeText: '11:40' }
        ],
        weeks: [1, 2],
        currentWeek: 1,
        lessonMap: { '501': { courseName: '概率论与数理统计', courseTypeName: '必修', teachers: ['于莉'] } },
        scheduleList: [{ lessonId: 501, date: dStr, weekIndex: 1, weekday: wd, startTime: 800, endTime: 940, roomName: '科教楼B1102', personName: '于莉', periods: 2 }],
        _ts: Date.now()
      }));
    });
    await page.evaluate(() => HXOpenTab('timetable'));
    await page.waitForSelector('#page-timetable.active .tt-block');
    await page.click('#page-timetable .tt-block');
    await page.waitForSelector('#nbCxCourse');
    assert.match(await page.innerText('#nbCxCourse'), /1 项待交.*查看课件/, 'timetable block sheet links matched Chaoxing courseware');
    await auditUi(page, '19-timetable-cx-sheet');
    await page.click('#nbCxCourse');
    await page.waitForSelector('#page-cxcourse.active');

    // 8) 结构化深链直达
    await page.evaluate(() => HXOpenTab('cx:notices'));
    await page.waitForSelector('#page-cx.active [data-nidx="0"]');
    await page.evaluate(() => HXOpenTab('cxcourse:26880001:15990001'));
    await page.waitForSelector('#page-cxcourse.active');
    await page.evaluate(() => HXOpenTab('cxwork:60014047'));
    await page.waitForSelector('#sheetRoot .sheet .cx-detail-kv');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);

    // 9) 七步配置向导欢迎页 3x2 目标与 #page-obcx 视觉截图
    await page.evaluate(() => HXOpenTab('onboarding'));
    await page.waitForSelector('#page-onboarding.active [data-ob-go="obcx"]');
    await auditUi(page, '21-onboarding-welcome-goals');
    await page.click('[data-ob-go="obcx"]');
    await page.waitForSelector('#page-obcx.active .ob-bound-card');
    await auditUi(page, '20-onboarding-cx-mobile');

    // 10) 三页签在右侧有无滚动条切换时页面宽度与核心元素位置保持零偏移
    const sbBrowser = await chromium.launch({
      channel: process.env.HX_BROWSER || 'msedge',
      ignoreDefaultArgs: ['--hide-scrollbars']
    });
    try {
      const sbPage = await sbBrowser.newPage({ viewport: { width: 1366, height: 820 }, colorScheme: 'light' });
      sbPage.on('pageerror', e => errors.push(e.stack || e.message));
      await sbPage.route(/^https?:/, route => {
        const url = new URL(route.request().url());
        if (url.origin === origin && /^\/(index\.html|favicon\.png|(css|js)\/[\w.-]+)$/.test(url.pathname)) {
          return route.fulfill({ path: path.join(root, url.pathname) });
        }
        return route.abort();
      });
      await sbPage.addInitScript(() => {
        localStorage.setItem('hfutbox-v1', JSON.stringify({
          version: 2, settings: { onboardingDone: true, autoCheckUpdate: false, theme: 'light' }
        }));
        const sess = { uid: '40280001', name: '林同学', school: '合肥工业大学', cookie: 'UID=40280001; _uid=40280001; vc3=tok', avatar: '', isExpired: false };
        localStorage.setItem('cx.session.v1', JSON.stringify(sess));
        localStorage.setItem('cx.accounts.v1', JSON.stringify([sess]));
        const courses = Array.from({ length: 24 }, (_, i) => ({
          key: `268800${i}:159900${i}`, courseId: `268800${i}`, classId: `159900${i}`, cpi: '48310001',
          name: `示例课程 ${i + 1}`, teacher: `教师${i + 1}`, className: `计算机25-${(i % 4) + 1}班`, schools: '合肥工业大学', archived: false
        }));
        const notices = Array.from({ length: 20 }, (_, i) => ({
          id: `n${i}`, title: `课程通知 ${i + 1}`, sender: `教师${i + 1}`, time: '2026-12-30 19:20', isRead: i > 0, content: '按时提交作业。'
        }));
        localStorage.setItem('cx.cache.v1', JSON.stringify({
          '40280001': {
            courses,
            worksByCourse: { '2688000:1599000': [{ id: 'w1', courseKey: '2688000:1599000', courseId: '2688000', classId: '1599000', courseName: '示例课程 1', title: '第六章作业', state: 'todo', statusText: '未交', dueTs: Date.now() + 18e6, dueIso: '2026-12-31T23:59' }] },
            examsByCourse: {},
            notices,
            updatedAt: Date.now()
          }
        }));
      });
      await sbPage.goto(origin + '/index.html#cx');
      await sbPage.waitForSelector('#cxMainSeg');
      for (const vp of [{ width: 1366, height: 820 }, { width: 1920, height: 900 }]) {
        await sbPage.setViewportSize(vp);
        const snap = {};
        for (const tab of ['works', 'courses', 'notices']) {
          await sbPage.click(`#cxMainSeg .seg-item[data-value="${tab}"]`);
          await sbPage.waitForSelector('#cxMainBody .cx-toolbar');
          snap[tab] = await sbPage.evaluate(() => {
            const box = sel => {
              const r = document.querySelector(sel).getBoundingClientRect();
              return { left: +r.left.toFixed(2), width: +r.width.toFixed(2) };
            };
            const pages = document.getElementById('pages');
            return {
              clientWidth: pages.clientWidth,
              scrolls: pages.scrollHeight > pages.clientHeight,
              page: box('#page-cx'),
              side: box('.cx-hub-side'),
              main: box('.cx-hub-main'),
              seg: box('#cxMainSeg'),
              toolbar: box('#cxMainBody .cx-toolbar')
            };
          });
        }
        assert.equal(snap.works.scrolls, false, `${vp.width}px works tab fits without vertical scroll`);
        assert.equal(snap.courses.scrolls, true, `${vp.width}px courses tab overflows vertically`);
        assert.equal(snap.notices.scrolls, true, `${vp.width}px notices tab overflows vertically`);
        for (const tab of ['courses', 'notices']) {
          assert.equal(snap[tab].clientWidth, snap.works.clientWidth, `${vp.width}px ${tab} clientWidth matches works`);
          assert.deepEqual(snap[tab].page, snap.works.page, `${vp.width}px ${tab} #page-cx rect matches works`);
          assert.deepEqual(snap[tab].side, snap.works.side, `${vp.width}px ${tab} .cx-hub-side rect matches works`);
          assert.deepEqual(snap[tab].main, snap.works.main, `${vp.width}px ${tab} .cx-hub-main rect matches works`);
          assert.deepEqual(snap[tab].seg, snap.works.seg, `${vp.width}px ${tab} #cxMainSeg rect matches works`);
          assert.deepEqual(snap[tab].toolbar, snap.works.toolbar, `${vp.width}px ${tab} .cx-toolbar rect matches works`);
        }
      }
    } finally {
      await sbBrowser.close();
    }

    assert.deepEqual(errors, [], 'zero runtime page errors');
    console.log('cx-regression PASSED:', { totalRequests: requests.length, syncedTasks: tasksAfterSync.length, cardRequests: cardReqCount });
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exit(1);
});
