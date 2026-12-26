// Local fixtures only. Exercises all migrated Rain Classroom (雨课堂) features, interactions & layout invariants.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const url = pathToFileURL(path.join(root, 'index.html')).href;
const out = process.env.HX_SHOTS;
const errors = [];

// Lightweight inline SVG slides (zero network calls)
const mkSlide = (title, sub, accent) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540">` +
  `<rect width="960" height="540" fill="#f7f9fc"/>` +
  `<rect x="0" y="0" width="960" height="14" fill="${accent}"/>` +
  `<text x="64" y="150" font-family="sans-serif" font-size="48" font-weight="700" fill="#172443">${title}</text>` +
  `<text x="64" y="230" font-family="sans-serif" font-size="28" fill="#536580">${sub}</text>` +
  `<rect x="64" y="290" width="832" height="170" rx="18" fill="#e6eeff"/>` +
  `</svg>`
);

const SLIDES_FIXTURE = [
  { id: 's1', index: 0, cover_url: mkSlide('第 1 页 · 计算机网络概论', 'TCP/IP 分层模型与协议栈', '#345dd5') },
  {
    id: 's2', index: 1, cover_url: mkSlide('第 2 页 · 随堂单选题', '以下哪个协议工作在传输层？', '#078579'),
    problem: {
      id: '9001001', problemType: 1, body: '以下哪个协议工作在传输层？',
      options: [{ key: 'A', value: 'HTTP' }, { key: 'B', value: 'TCP' }, { key: 'C', value: 'IP' }, { key: 'D', value: 'ARP' }],
      answers: ['B']
    }
  },
  {
    id: 's3', index: 2, cover_url: mkSlide('第 3 页 · 随堂填空与简答', '三次握手与拥塞控制机制', '#cb621b'),
    problem: {
      id: '9001002', problemType: 4, body: 'TCP 建立连接需要经过几次握手？', blanks: [{ id: 1 }]
    }
  },
  {
    id: 's4', index: 3, cover_url: mkSlide('第 4 页 · 主观讨论题', '简述慢启动与拥塞避免的区别', '#7754cd'),
    problem: {
      id: '9001003', problemType: 5, body: '简述 TCP 慢启动与拥塞避免的区别。'
    }
  }
];

(async () => {
  const browser = await chromium.launch({ channel: process.env.HX_BROWSER || 'msedge' });
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
    p.setDefaultTimeout(5000);
    p.on('pageerror', e => errors.push(e.stack));
    await p.route(/^https?:/, r => r.abort());

    const shot = async name => {
      if (!out) return;
      fs.mkdirSync(out, { recursive: true });
      await p.waitForTimeout(300);
      await p.screenshot({ path: path.join(out, name + '.png') });
    };

    // 1. Entry points: Home tile, Search, Me row, About Credits
    await p.goto(url + '#home');
    assert.equal(await p.locator('#page-home [data-act=ykt]').count(), 1);
    await p.click('#navSearch');
    await p.fill('#srInput', '雨课堂');
    assert.equal(await p.locator('#page-search [data-act=ykt]').count(), 1);
    await p.click('[data-tab=me]');
    assert.match(await p.innerText('#meYkt'), /雨课堂[\s\S]*未登录/);
    await p.click('#meAbout');
    await p.waitForSelector('.sheet.show');
    const aboutText = await p.innerText('.sheet');
    assert.match(aboutText, /雨课堂/);
    assert.match(aboutText, /工小湖/);
    assert.match(aboutText, /StalinDev54\/gongxiaohu/);
    await shot('ykt-about-credits');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(260);
    console.log('Entry points & credits passed');

    // 2. YKT Hub logged-out -> Auth Sheet (3 login tabs) -> Mock Login & Multi-account
    await p.click('#meYkt');
    await p.waitForSelector('#yktGoLogin');
    await shot('ykt-hub-loggedout');
    await p.click('#yktHubNodes [data-srv=pro]');
    assert.equal(await p.evaluate(() => YKT.activeServer()), 'pro');
    await p.click('#yktHubNodes [data-srv=changjiang]');

    // Mock QR login + account endpoints
    await p.evaluate(() => {
      YKT.fetchQrLogin = async () => ({
        token: 'scene-mock-1',
        qrUrl: 'https://changjiang.yuketang.cn/v/login/qr/mock',
        qrImage: ''
      });
      YKT.pollQrLogin = async () => ({ code: 50002, message: '等待扫码' });
      YKT.getOnLesson = async () => ([
        { lessonId: '77001', courseName: '计算机网络', classroomName: '计科23-1班', teacherName: '张老师', isCheckedIn: false },
        { lessonId: '77002', courseName: '操作系统原理', classroomName: '计科23-1班', teacherName: '李老师', isCheckedIn: false, requiresDynamicCode: true }
      ]);
      YKT.checkinLesson = async lid => ({
        code: 0, message: '签到成功',
        data: { bearer_token: 'b-mock', lesson_token: 'lt-mock', lesson_id: lid, server: 'changjiang', active_presentation_id: 'pres-1', presentation_list: [{ id: 'pres-1', title: '第一章 网络概论' }, { id: 'pres-2', title: '第二章 传输层' }] }
      });
      YKT.checkinByDynamicQr = async () => ({
        code: 0, message: '扫码签到成功',
        data: { bearer_token: 'b-qr', lesson_token: 'lt-qr', lesson_id: '77002', server: 'changjiang', active_presentation_id: 'pres-1', presentation_list: [{ id: 'pres-1', title: '操作系统导论' }] }
      });
    });

    await p.click('#yktGoLogin');
    await p.waitForSelector('#yktQrBox img');
    await shot('ykt-auth-qr');
    await p.click('#yktAuthSeg [data-value=sms]');
    await p.waitForSelector('#yktPhone');
    await p.click('#yktAuthSeg [data-value=pwd]');
    await p.waitForSelector('#yktUser');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(260);

    // Seed two accounts & refresh hub
    await p.evaluate(() => {
      YKT.saveSession({ user_id: '10086', name: '林同学', school: '合肥工业大学', server: 'changjiang', cookie: 'sessionid=mock1' });
      YKT.saveSession({ user_id: '10087', name: '备用账号', school: '合肥工业大学', server: 'yuketang', cookie: 'sessionid=mock2' });
      YKT.switchAccount('10086');
    });
    await p.click('#navYktRefresh');
    await p.waitForSelector('[data-lidx="0"]');
    assert.match(await p.innerText('#page-ykt'), /计算机网络/);
    assert.match(await p.innerText('#page-ykt'), /需动态码/);
    await shot('ykt-hub-live');

    // Toggle autoCheckin on hub
    await p.click('#yktAutoSwitch');
    assert.equal(await p.evaluate(() => YKT.getPrefs().autoCheckin), true);

    // Verify account switcher sheet
    await p.click('#yktAccBtn');
    await p.waitForSelector('[data-sw]');
    assert.equal(await p.locator('[data-sw]').count(), 2);
    await p.keyboard.press('Escape');
    await p.waitForTimeout(260);

    // Verify Home Hero Live Pill AND dynamic live-lesson card on Home
    await p.click('[data-tab=home]');
    await p.waitForSelector('#heroLivePill');
    assert.match(await p.innerText('#heroLivePill'), /雨课堂[\s\S]*计算机网络/);
    await p.waitForSelector('#hmYktCard');
    assert.equal(await p.locator('#hmYktCard [data-hmykt]').count(), 2);
    assert.match(await p.innerText('#hmYktCard'), /雨课堂 · 正在上课/);
    assert.match(await p.innerText('#hmYktCard'), /计算机网络/);
    assert.match(await p.innerText('#hmYktCard'), /操作系统原理/);
    assert.match(await p.innerText('#hmYktCard'), /需动态码/);
    await shot('ykt-home-live-card');
    console.log('Hub, auth, multi-account, home live pill & home live card passed');

    // 3. Live Classroom WebSocket simulation, slide marks, lightbox, quiz, overtime retry, AI ref, PDF export
    await p.evaluate((slides) => {
      window.__wsHandlers = null;
      window.__wsSent = [];
      window.__submitted = [];
      YKT.fetchPresentation = async (pid) => ({
        presentation_id: pid,
        title: pid === 'pres-2' ? '第二章 传输层' : '第一章 网络概论',
        slides
      });
      YKT.openLessonSocket = (opts) => {
        window.__wsHandlers = opts;
        setTimeout(() => opts.onOpen && opts.onOpen(), 20);
        return {
          send: msg => window.__wsSent.push(msg),
          close: () => {}
        };
      };
      YKT.submitAnswer = async args => {
        window.__submitted.push(args);
        return { ok: true, code: 0, message: args.retry ? '补交成功' : '已提交' };
      };
      YKT.askAiReference = async ({ problem, options, problemType }) => {
        const saved = YKT.saveRef({
          problemId: problem.id,
          problemType,
          typeLabel: YKT.problemTypeLabel(problem),
          title: problem.body,
          questionText: problem.body,
          options,
          selectedOptions: ['B'],
          summary: 'B',
          analysis: 'TCP 属于传输层协议，提供可靠字节流服务。'
        });
        return { options: ['B'], blanks: [], text: '', summary: 'B', analysis: 'TCP 属于传输层协议，提供可靠字节流服务。', refId: saved.id };
      };
      YKT.exportSlidesPdf = async ({ slides: sls, onProgress }) => {
        onProgress && onProgress({ percent: 100, message: '打包完成' });
        return { pageCount: sls.length, skipped: 0, fileName: 'mock.pdf' };
      };
    }, SLIDES_FIXTURE);

    // Enter classroom via Home Hero Live Pill
    await p.click('#heroLivePill');
    await p.waitForSelector('#yktStageBox');
    await p.waitForTimeout(80);

    // Emit WS hello + slidenav + unlockproblem + extendtime + callroll(self)
    await p.evaluate(() => {
      const m = msg => window.__wsHandlers.onMessage(msg);
      m({ op: 'hello', presentation: 'pres-1', slideindex: 1, unlockedproblem: ['9001001'], timeline: [] });
    });
    await p.waitForSelector('#yktStageImg');
    await p.evaluate(() => {
      const m = msg => window.__wsHandlers.onMessage(msg);
      m({ op: 'slidenav', presentation: 'pres-1', slideindex: 2 });
      m({ op: 'unlockproblem', problemid: '9001001', limit: 60, dt: Date.now(), now: Date.now() });
      m({ op: 'unlockproblem', problemid: '9001002', limit: 30, dt: Date.now(), now: Date.now() });
      m({ op: 'unlockproblem', problemid: '9001003', limit: 120, dt: Date.now(), now: Date.now() });
      m({ op: 'extendtime', problemid: '9001001', extend: 30 });
      m({ op: 'callroll', name: '林同学', userid: '10086', msgid: 1001 });
    });
    await p.waitForTimeout(100);
    assert.match(await p.innerText('#page-yktclass'), /2 \/ 4/);
    assert.match(await p.innerText('#yktLiveBar'), /老师点到了你/);
    assert.equal(await p.locator('#yktClsSeg [data-value=callroll]').count(), 1);
    await shot('ykt-class-live-mobile');

    // Desktop wide two-column classroom screenshot
    await p.setViewportSize({ width: 1152, height: 780 });
    await shot('ykt-class-live-wide');
    await p.setViewportSize({ width: 390, height: 844 });

    // Marks & Lightbox & HXBack
    await p.click('#yktMarkConfused');
    await p.click('#yktMarkFav');
    assert.equal(await p.locator('#yktMarkConfused.on-warn').count(), 1);
    assert.equal(await p.locator('#yktMarkFav.on').count(), 1);
    await p.click('#yktStageImg');
    await p.waitForSelector('#yktLightbox');
    await p.evaluate(() => window.HXBack());
    assert.equal(await p.locator('#yktLightbox').count(), 0);

    // Switch to PPT tab -> All slides grid -> Export PDF
    await p.click('#yktClsSeg [data-value=ppt]');
    await p.click('[data-psub=files]');
    await p.waitForSelector('.ykt-slides-grid');
    await p.click('#yktExportPdf');
    await p.waitForTimeout(200);

    // Switch to Quiz tab -> Single choice + AI Reference + Submit
    await p.click('#yktClsSeg [data-value=quiz]');
    await p.click('[data-open-pid="9001001"]');
    await p.waitForSelector('#yktAskAi');
    await p.click('#yktAskAi');
    await p.waitForSelector('.ykt-ai-box:not(.ykt-shimmer)');
    assert.equal(await p.locator('[data-opt="B"].selected').count(), 1);
    await shot('ykt-quiz-sheet');
    await p.click('#yktSubmitAns');
    await p.waitForTimeout(260);
    assert.equal(await p.evaluate(() => window.__submitted.length), 1);

    // Close problem 9001002 -> Overtime Makeup submission
    await p.evaluate(() => window.__wsHandlers.onMessage({ op: 'problemfinished', problemid: '9001002' }));
    await p.click('[data-open-pid="9001002"]');
    await p.waitForSelector('[data-bidx="0"]');
    await p.fill('[data-bidx="0"]', '3次');
    assert.match(await p.innerText('#yktSubmitAns'), /超时补交/);
    await p.click('#yktSubmitAns');
    await p.waitForTimeout(260);
    assert.equal(await p.evaluate(() => window.__submitted[1].retry), true);

    // Subjective draft auto-save verification
    await p.click('[data-open-pid="9001003"]');
    await p.waitForSelector('#yktSubjTxt');
    await p.fill('#yktSubjTxt', '慢启动呈指数增长，拥塞避免呈线性增长');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(260);
    assert.match(await p.evaluate(() => YKT.getDraft('9001003').text), /慢启动/);
    console.log('Live classroom WS, slides, lightbox, quiz, AI ref, draft & overtime retry passed');

    // 4. Check-in History (#yktcheckin) + Pagination + History Replay
    await p.evaluate((slides) => {
      YKT.fetchActivities = async ({ searchAfter }) => searchAfter ? ({
        code: 0,
        records: [{ lessonId: '66002', courseName: '数据结构', title: '数据结构', teacherName: '王老师', createTime: Date.now() - 86400000 }],
        nextCursor: '', hasMore: false
      }) : ({
        code: 0,
        records: [{ lessonId: '66001', courseName: '计算机网络', title: '计算机网络', teacherName: '张老师', createTime: Date.now() - 3600000 }],
        nextCursor: 'cursor-2', hasMore: true
      });
      YKT.fetchLessonDetail = async lid => ({
        code: 0,
        data: {
          lessonId: lid, title: lid === '66001' ? '计算机网络' : '数据结构',
          status: lid === '66001' ? 'checked_in' : 'not_checked_in',
          checkinTime: Date.now() - 3500000,
          presentations: [{ id: 'pres-h1', title: '历史课件' }]
        }
      });
      YKT.fetchHistoryPpt = async () => ({ presentation_id: 'pres-h1', title: '历史课件', slides });
    }, SLIDES_FIXTURE);

    await p.click('#navBack');
    await p.click('#page-home [data-act=ykt]');
    await p.click('#yktGoCheckin');
    await p.waitForSelector('#yktCkMore');
    await p.click('#yktCkMore');
    await p.waitForSelector('[data-ckidx="1"]');
    await p.waitForFunction(() => document.querySelector('.ykt-rate-num')?.textContent.includes('50%'));
    await shot('ykt-checkin-list');
    await p.click('[data-ckidx="0"]');
    await p.waitForSelector('#yktCkEnter');
    await shot('ykt-checkin-detail');
    await p.click('#yktCkEnter');
    await p.waitForSelector('#yktStageImg');
    assert.match(await p.innerText('#page-yktclass'), /回放/);
    console.log('Check-in history, pagination & replay passed');

    // 5. Reference History, Calibration, Custom Review Paper & Wrong-Question Retry (#yktrefs)
    await p.click('#navBack');
    await p.click('#navBack');
    await p.click('#yktGoRefs');
    await p.waitForSelector('#yktStartReview');
    await shot('ykt-refs-list');
    // Calibrate standard answer
    await p.click('[data-rid]');
    await p.waitForSelector('#yktStdAns');
    await p.fill('#yktStdAns', 'B');
    await p.click('#yktSaveStd');
    await p.waitForTimeout(260);
    assert.match(await p.innerText('#page-yktrefs'), /标准：B/);
    // Custom paper builder -> answer wrong -> wrong-question retry
    await p.click('#yktStartReview');
    await p.waitForSelector('#yktPbGo');
    await p.click('#yktPbGo');
    await p.waitForSelector('[data-rqopt="A"]');
    await p.click('[data-rqopt="A"]'); // intentionally wrong
    await p.click('#yktRqAct');
    await p.click('#yktRqAct'); // finish
    await p.waitForSelector('#yktQzRetryWrong');
    await p.click('#yktQzRetryWrong');
    await p.waitForSelector('[data-rqopt="B"]');
    await p.click('[data-rqopt="B"]'); // right on retry
    await p.click('#yktRqAct');
    await p.click('#yktRqAct');
    assert.match(await p.innerText('#page-yktrefs'), /1 \/ 1/);
    await p.click('#yktQzExit');
    console.log('Refs calibration, custom review & wrong-question retry passed');

    // 6. Node Speed Test (#yktstatus)
    await p.evaluate(() => {
      const msMap = { changjiang: 42, yuketang: 185, pro: 430, huanghe: 0 };
      YKT.pingServer = async id => ({ id, ok: msMap[id] > 0, ms: msMap[id] });
    });
    await p.click('#navBack');
    await p.click('#yktGoStatus');
    await p.waitForSelector('[data-node="changjiang"]');
    assert.match(await p.innerText('#page-yktstatus'), /42 ms/);
    assert.match(await p.innerText('#page-yktstatus'), /不可达/);
    await shot('ykt-status-light');
    await p.emulateMedia({ colorScheme: 'dark' });
    await shot('ykt-status-dark');
    await p.emulateMedia({ colorScheme: 'light' });
    console.log('Node speed test passed');

    // 7. Dynamic QR Check-in Sheet paste flow
    await p.click('#navBack');
    await p.waitForSelector('#navYktScan');
    await p.click('#navYktScan');
    await p.waitForSelector('#yktScanPaste');
    await p.fill('#yktScanPaste', 'https://changjiang.yuketang.cn/v/lesson/checkin?lesson_id=77002&code=abc');
    await p.click('#yktScanPasteForm button[type=submit]');
    await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => document.getElementById('screen').dataset.route), 'yktclass');
    console.log('Dynamic QR checkin flow passed');

    // 8. High-res 45-slide History Replay multi-resolution layout & lightbox checks (regresses mobile slide overflow)
    await p.evaluate(() => {
      const mkPng = (w, h, bg, label) => {
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const cx = cv.getContext('2d');
        cx.fillStyle = bg; cx.fillRect(0, 0, w, h);
        cx.fillStyle = '#172443'; cx.font = 'bold 72px sans-serif';
        cx.fillText(label, 60, Math.round(h / 2));
        return cv.toDataURL('image/png');
      };
      const p169 = mkPng(1920, 1080, '#e3ecfc', '1920x1080 16:9 Slide');
      const p43 = mkPng(1440, 1080, '#e5f6ef', '1440x1080 4:3 Slide');
      const pTall = mkPng(1080, 1920, '#fdf0e1', '1080x1920 Portrait');
      const bigDeck = Array.from({ length: 45 }, (_, i) => ({
        id: 'hd-' + i, index: i,
        cover_url: i % 3 === 0 ? p169 : i % 3 === 1 ? p43 : pTall
      }));
      YKT.fetchLessonDetail = async lid => ({
        code: 0,
        data: { lessonId: lid, title: '高等数学（45页高清回放）', status: 'checked_in', presentations: [{ id: 'pres-hd', title: '高清课件' }] }
      });
      YKT.fetchHistoryPpt = async () => ({ presentation_id: 'pres-hd', title: '高清课件', slides: bigDeck });
      YktUI.openClassroom({
        mode: 'history', lessonId: '88001', courseName: '高等数学（45页高清回放）',
        server: 'changjiang', presList: [{ id: 'pres-hd', title: '高清课件' }]
      }, {
        I: CampusIcons, openSheet: () => {}, closeSheet: () => {}, setupSeg: () => {},
        switchTab: () => {}, toast: () => {}, copyText: () => {}, skeletonHtml: () => '', decodeQrImage: () => {}
      });
    });
    // Navigate via UI to replay page so full router & setupSeg are active
    await p.click('#navBack');
    await p.click('#yktGoCheckin');
    await p.waitForSelector('[data-ckidx="0"]');
    await p.click('[data-ckidx="0"]');
    await p.waitForSelector('#yktCkEnter');
    await p.click('#yktCkEnter');
    await p.waitForSelector('#yktStageImg');
    await p.waitForFunction(() => document.querySelectorAll('#yktThumbs .ykt-thumb').length === 45);

    const viewports = [
      { name: '320-se', width: 320, height: 568, dark: false },
      { name: '360-android', width: 360, height: 780, dark: false },
      { name: '390-iphone', width: 390, height: 844, dark: false },
      { name: '430-promax-dark', width: 430, height: 932, dark: true },
      { name: '844-landscape', width: 844, height: 390, dark: false },
      { name: '768-tablet', width: 768, height: 1024, dark: false },
      { name: '1280-desktop', width: 1280, height: 800, dark: false }
    ];
    for (const vp of viewports) {
      await p.setViewportSize({ width: vp.width, height: vp.height });
      await p.emulateMedia({ colorScheme: vp.dark ? 'dark' : 'light' });
      await p.waitForTimeout(120);
      // Test widescreen (page 1), 4:3 (page 2), and tall portrait (page 3) on narrow phone
      if (vp.name === '360-android') {
        await p.click('#yktNextSlide');
        await p.click('#yktNextSlide');
        await p.waitForTimeout(80);
      }
      const m = await p.evaluate(() => {
        const r = sel => {
          const el = document.querySelector(sel);
          if (!el) return null;
          const b = el.getBoundingClientRect();
          return { x: b.left, r: b.right, w: b.width, h: b.height, sw: el.scrollWidth, cw: el.clientWidth };
        };
        return {
          vw: window.innerWidth, vh: window.innerHeight,
          page: r('#page-yktclass'), grid: r('.ykt-cls-grid'),
          left: r('.ykt-cls-left'), card: r('.ykt-stage-card'),
          box: r('#yktStageBox'), img: r('#yktStageImg'), thumbs: r('#yktThumbs')
        };
      });
      assert(m.page.sw <= m.page.cw + 2, `${vp.name}: page horizontal overflow ${m.page.sw} > ${m.page.cw}`);
      assert(m.card.r <= m.vw + 1, `${vp.name}: stage card exceeds viewport ${m.card.r} > ${m.vw}`);
      assert(m.box.w <= m.card.w + 1, `${vp.name}: stage box exceeds card ${m.box.w} > ${m.card.w}`);
      assert(m.img.w <= m.box.w + 1 && m.img.h <= m.box.h + 1, `${vp.name}: img exceeds stage box`);
      assert(m.box.h <= m.vh * 0.65, `${vp.name}: stage box too tall ${m.box.h} for vh ${m.vh}`);
      assert(m.thumbs.w <= m.card.w + 1 && m.thumbs.sw > m.thumbs.cw, `${vp.name}: thumbs strip broken`);
      await shot('ykt-replay-' + vp.name);

      if (vp.name === '390-iphone') {
        // Verify fullscreen lightbox fits cleanly within viewport
        await p.click('#yktStageImg');
        await p.waitForSelector('#yktLightbox img');
        const lb = await p.evaluate(() => {
          const img = document.querySelector('#yktLightbox img').getBoundingClientRect();
          const prev = document.querySelector('#yktLbPrev').getBoundingClientRect();
          return { vw: innerWidth, vh: innerHeight, iw: img.width, ih: img.height, ir: img.right, ib: img.bottom, pb: prev.bottom };
        });
        assert(lb.iw <= lb.vw + 1 && lb.ih <= lb.vh + 1, `lightbox img overflow: ${JSON.stringify(lb)}`);
        assert(lb.pb <= lb.vh + 1, `lightbox controls pushed offscreen: ${JSON.stringify(lb)}`);
        await shot('ykt-replay-lightbox-390');
        await p.evaluate(() => window.HXBack());
        // Also check 全部课件 45-slide grid has zero overflow
        await p.click('#yktClsSeg [data-value=ppt]');
        await p.click('[data-psub=files]');
        await p.waitForSelector('.ykt-slides-grid');
        const gOv = await p.evaluate(() => {
          const pg = document.getElementById('page-yktclass');
          return pg.scrollWidth - pg.clientWidth;
        });
        assert(gOv <= 2, `45-slide grid overflow: ${gOv}`);
        await p.click('#yktClsSeg [data-value=all]');
      }
    }
    await p.emulateMedia({ colorScheme: 'light' });
    console.log('45-slide HD replay multi-resolution (7 viewports + lightbox) checks passed');

    // Verify tomorrow's arrangement vertical centering at <=370px when next course has no room,
    // plus homepage #scan Rain Classroom dynamic QR recognition
    await p.setViewportSize({ width: 360, height: 780 });
    await p.evaluate(() => {
      YktUI.setLiveLessons([]);
      Store.addScan('https://changjiang.yuketang.cn/v/lesson/checkin?lesson_id=77002&code=scan_home');
    });
    await p.click('[data-tab=home]');
    await p.waitForSelector('#newEvent');
    await p.click('#newEvent');
    await p.waitForSelector('#evTitle');
    await p.fill('#evDate', await p.evaluate(() => addDays(fmtDate(new Date()), 1)));
    await p.fill('#evTitle', '高等数学研讨课');
    await p.click('#evSave');
    await p.waitForSelector('#page-home .next-line.no-room');
    assert.equal(await p.locator('#hmYktCard').count(), 0); // hidden when no live lessons
    const align = await p.evaluate(() => {
      const row = document.querySelector('#page-home .next-line.no-room');
      const sp = row.querySelector('span').getBoundingClientRect();
      const b = row.querySelector('b').getBoundingClientRect();
      return {
        spMid: (sp.top + sp.bottom) / 2,
        bMid: (b.top + b.bottom) / 2,
        diff: Math.abs((sp.top + sp.bottom) / 2 - (b.top + b.bottom) / 2)
      };
    });
    assert(align.diff <= 1.5, `Course name not vertically centered when no room: ${JSON.stringify(align)}`);
    await shot('ykt-home-noroom-360');

    // Verify homepage #scan recognizes Rain Classroom QR and checks in
    await p.click('#navScan');
    await p.waitForSelector('.scan-hist-row');
    await p.click('.scan-hist-row');
    await p.waitForSelector('#yktQrUse');
    assert.match(await p.innerText('#yktQrUse'), /雨课堂 · 扫码签到/);
    await p.click('#yktQrUse');
    await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => document.getElementById('screen').dataset.route), 'yktclass');
    console.log('Home empty-room alignment, live-card auto-hide & #scan YKT QR passed');

    // 9. 320px large-text compact zero-overflow sweep across ALL 5 YKT routes + dark mode check
    await p.setViewportSize({ width: 320, height: 680 });
    await p.evaluate(() => {
      Store.updateSettings({ textSize: 'larger', density: 'compact' });
      Appearance.apply();
    });
    for (const tab of ['ykt', 'yktclass', 'yktcheckin', 'yktrefs', 'yktstatus']) {
      await p.goto(url + '?ov=' + tab + '#' + tab);
      await p.waitForTimeout(100);
      const overflow = await p.evaluate(() => {
        const nodes = document.querySelectorAll('.page.active, .page.active :is(.card,.group,.seg,.seg-item,.menu-row,.btn,.ios-input,.info-row,.ykt-qcell,.ykt-lesson-card,.ykt-tl-card,.ykt-live-bar,.ykt-stage-head,.ykt-stage-foot)');
        return [...nodes].filter(el => el.scrollWidth > el.clientWidth + 2).map(el => el.id || el.className);
      });
      assert.deepEqual(overflow, [], `Overflow on ${tab} @320px larger/compact: ${JSON.stringify(overflow)}`);
    }
    console.log('320px large-text compact overflow checks on all 5 YKT routes passed');

    // 9. Clear data check
    await p.evaluate(() => YKT.clearAllData());
    assert.equal(await p.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('ykt.')).length), 0);

    assert.deepEqual(errors, []);
    console.log('ALL YKT REGRESSION CHECKS PASSED');
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e, errors);
  process.exitCode = 1;
});
