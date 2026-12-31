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

async function checkNativeRequests(browser) {
  const p = await browser.newPage();
  p.setDefaultTimeout(5000);
  p.on('pageerror', e => errors.push(e.stack));
  await p.route(/^https?:/, r => r.abort());
  await p.addInitScript(() => {
    window.checkins = [];
    window.details = [];
    window.HXNative = {
      yktRequestAsync(payload, prefix) {
        const { url, body } = JSON.parse(payload);
        const target = new URL(url);
        const reply = (data, cookies = []) => window.__yktCB(prefix.split("'")[1], {
          status: 200, headers: { 'set-cookie': cookies }, body: JSON.stringify({ code: 0, data })
        });
        switch (target.pathname) {
          case '/api/v3/user/login/pre-info': return reply({ token: 'old' });
          case '/api/v3/user/login':
            window.finishQr = () => reply({ user_id: 'old' }, ['sessionid=old']);
            return;
          case '/api/v3/classroom/on-lesson':
            return reply({ onLessonClassrooms: [
              { id: 'row', lesson_id: 'live' }, { lessonId: 'qr', requiresDynamicCode: true }
            ] });
          case '/api/v3/lesson/checkin':
            window.checkins.push(body.lessonId);
            return reply({ lessonToken: 'live-token' });
          case '/v/lesson/lesson_info_v2': return reply({ presentationList: [{ presentationId: 'deck' }] });
          case '/api/v3/activities/received/': return reply([{ id: 'row', lesson_id: 'record', title: '课堂' }]);
          case '/api/v3/classroom-report/student/detail':
            window.details.push(target.searchParams.get('lesson_id'));
            return reply({ detail: { valid: window.details.length > 1 ? 1 : 0 } });
          default: return reply({});
        }
      }
    };
  });
  for (const onboarding of [true, false]) {
    await p.goto(url + (onboarding ? '?login=wizard#obykt' : '?login=sheet#ykt'));
    if (!onboarding) await p.click('#yktGoLogin');
    await p.waitForFunction(() => !!window.finishQr);
    await p.click((onboarding ? '#obYktSeg' : '#yktAuthSeg') + ' [data-value=sms]');
    await p.evaluate(() => window.finishQr());
    assert.equal(await p.evaluate(() => YKT.getSession()), null);
  }
  await p.keyboard.press('Escape');
  await p.evaluate(() => YKT.saveSession({ user_id: 'new', server: 'pro', cookie: 'sessionid=new' }));
  await p.click('#navYktRefresh');
  await p.waitForSelector('[data-lidx="1"]');
  await p.click('#yktAutoSwitch');
  await p.waitForFunction(() => YKT.getLessonToken('live')?.active_presentation_id === 'deck');
  assert.deepEqual(await p.evaluate(() => window.checkins), ['live']);
  await p.click('#yktGoCheckin');
  await p.waitForSelector('[data-ckidx="0"]:has-text("未签到")');
  await p.click('#navYktCkRefresh');
  await p.waitForSelector('[data-ckidx="0"]:has-text("已签到")');
  assert.deepEqual(await p.evaluate(() => window.details), ['record', 'record']);
  await p.close();
  console.log('QR cancellation, lesson IDs, automatic check-in and attendance refresh passed');
}

// The desktop host serves local assets under HTTPS and issues a loopback WebSocket ticket.
async function checkDesktopLive(browser) {
  const p = await browser.newPage({ viewport: { width: 960, height: 650 } });
  p.setDefaultTimeout(5000);
  p.on('pageerror', e => errors.push(e.stack));
  const origin = 'https://hfutbox.local';
  const pres = '1827364518273645182';
  const sent = [], tickets = [], requests = [], danmuReqs = [];
  const quizRequests = [];
  let socket, resume, finishOld;
  const slow = new Promise(resolve => { resume = resolve; });
  const old = new Promise(resolve => { finishOld = resolve; });
  await p.clock.install();
  await p.addInitScript(() => {
    window.HXDesktop = { port: 12345 };
    window.chrome.webview = Object.assign(new EventTarget(), { postMessage() {} });
  });
  await p.route(/^https?:/, async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin === 'https://slides.test') return route.fulfill({ path: path.join(root, 'favicon.png') });
    if (url.origin !== origin) return route.abort();
    if (/^\/(index\.html|favicon\.png|(js|css)\/[\w.-]+)$/.test(url.pathname)) {
      return route.fulfill({ path: path.join(root, url.pathname) });
    }
    if (url.pathname === '/ykt_ws_ticket') {
      tickets.push(req.postDataJSON());
      return route.fulfill({ json: { ticket: 'test/' + tickets.length } });
    }
    if (url.pathname !== '/ykt_proxy') return route.abort();
    const payload = req.postDataJSON();
    const target = new URL(payload.url);
    if (payload.aiProxy && target.hostname === 'model.test') {
      const content = JSON.stringify({ options: ['A', 'B'] });
      return route.fulfill({ json: { status: 200, body: JSON.stringify({ choices: [{ message: { content } }] }) } });
    }
    const ok = (data, headers = {}) => route.fulfill({ json: { status: 200, headers, body: JSON.stringify({ code: 0, data }) } });
    if (target.pathname.endsWith('/on-lesson')) return ok({ onLessonClassrooms: [{ lessonId: '701', courseName: '软件工程' }] });
    if (target.pathname.endsWith('/checkin')) return ok({ lessonToken: 'live', identityId: 'id-42' }, { 'set-auth': 'ppt' });
    if (target.pathname.endsWith('/lesson_info_v2')) return ok({ presentationList: [] });
    if (['/pc/generate_qiniu_token', '/api/v3/lesson/problem/answer', '/api/v3/lesson/problem/retry'].includes(target.pathname)) {
      quizRequests.push(payload);
      return ok({ token: 'upload-test', domain: 'https://slides.test' });
    }
    if (target.hostname === 'upload.qiniup.com') {
      quizRequests.push(payload);
      return route.fulfill({ json: { status: 200, body: JSON.stringify({ key: 'answer.jpg' }) } });
    }
    if (target.pathname.endsWith('/danmu/send')) {
      danmuReqs.push({ url: payload.url, method: payload.method, headers: payload.headers, body: payload.body });
      if (payload.body?.message === '敏感词测试') {
        return route.fulfill({ json: { status: 200, headers: {}, body: JSON.stringify({ code: 50094, msg: 'censor' }) } });
      }
      return ok({ id: 'dm-ok-' + danmuReqs.length }, { 'set-auth': 'ppt-next' });
    }
    if (!target.pathname.endsWith('/presentation/fetch')) return route.abort();
    const id = target.searchParams.get('presentation_id');
    requests.push([id, target.hostname, payload.headers.Authorization]);
    if (id === pres) await slow;
    if (id === 'old') await old;
    if (id === 'bad' && requests.filter(([x]) => x === id).length === 1) return route.fulfill({ status: 503 });
    return ok({ slides: [1, 2, 3].map(i => ({ id: 'slide-' + i, cover: 'relative', coverAlt: 'https://slides.test/' + id + '/' + i })) });
  });
  await p.routeWebSocket(/.*/, ws => {
    socket = ws;
    ws.onMessage(raw => sent.push(JSON.parse(raw)));
  });
  await p.goto(origin + '/index.html#home');
  await p.evaluate(() => {
    YKT.saveSession({ user_id: '42', server: 'pro', cookie: 'sessionid=fixture' });
    HXOpenTab('ykt');
  });
  await p.waitForSelector('[data-lidx="0"]');
  // An older home request can finish after the hub has rendered.
  await p.evaluate(() => YktUI.setLiveLessons([{ lessonId: '999', courseName: '旧课程' }]));
  await p.click('[data-lidx="0"]');
  await p.waitForSelector('#yktStageBox');
  const waitSent = async op => {
    for (let i = 0; i < 100 && sent.at(-1)?.op !== op; i++) await p.waitForTimeout(20);
    assert.equal(sent.at(-1)?.op, op);
  };
  await waitSent('hello');
  assert.deepEqual(tickets, [{ server: 'pro', cookie: 'sessionid=fixture' }]);
  assert.equal(socket.url(), 'ws://127.0.0.1:12345/ykt_ws?ticket=test%2F1');
  assert.equal(sent[0].auth, 'live');
  assert.equal(sent[0].lessonid, '701');
  await p.evaluate(() => YktUI.refreshClassroom());
  await p.clock.fastForward(15001);
  await p.waitForSelector('.ykt-stage-tools .ykt-pill:text-is("重连中")');
  assert.equal(tickets.length, 1);
  sent.length = 0;
  await p.clock.fastForward(1501);
  await waitSent('hello');
  assert.equal(tickets.length, 2);
  // No presentation in the check-in result. The timeline supplies an unquoted 64-bit ID.
  socket.send(`{"op":"hello","danmu":false,"timeline":[{"type":"slide","pres":${pres},"si":1}],"unlockedproblem":["901"]}`);
  await waitSent('probleminfo');
  assert.equal(sent.at(-1).problemid, '901');
  await p.waitForSelector('.ykt-stage-tools .ykt-pill:text-is("在线")');
  await p.waitForSelector('#yktDanmuCard .ykt-pill:text-is("未开启")');
  assert.equal(await p.isDisabled('#yktDanmuInput'), true);
  // Turn on danmu via WS, verify exact HTTP POST contract, set-auth refresh, echo dedupe & focus preservation.
  socket.send('{"op":"turnondanmu","event":{"title":"老师已开启弹幕","dt":1735520000}}');
  await p.waitForSelector('#yktDanmuCard .ykt-pill:text-is("已开启")');
  assert.equal(await p.isDisabled('#yktDanmuInput'), false);
  await p.fill('#yktDanmuInput', '老师讲得很清楚');
  assert.equal(await p.innerText('#yktDanmuCnt'), '7/50');
  await p.click('#yktDanmuSend');
  await p.waitForSelector('#yktDanmuFeed .ykt-danmu-item');
  assert.equal(danmuReqs.length, 1);
  assert.equal(danmuReqs[0].url, 'https://pro.yuketang.cn/api/v3/lesson/danmu/send');
  assert.equal(danmuReqs[0].method, 'POST');
  assert.equal(danmuReqs[0].headers.Authorization, 'Bearer ppt');
  assert.equal(danmuReqs[0].headers.Cookie, 'sessionid=fixture');
  assert.equal(danmuReqs[0].headers.xtbz, 'ykt');
  assert.equal(danmuReqs[0].headers['X-Client'], 'h5');
  assert.equal(danmuReqs[0].headers['X-UID'], 'id-42');
  assert.deepEqual(danmuReqs[0].body, {
    lessonId: '701', target: '', userName: '', message: '老师讲得很清楚',
    extra: '', requiredCensor: false, wordCloud: true, showStatus: true, fromStart: '50'
  });
  // Self WS echo must deduplicate; classmate danmu arrives without blurring active input.
  await p.fill('#yktDanmuInput', '正在输入中');
  socket.send('{"op":"newdanmu","danmu":"老师讲得很清楚","userid":"id-42"}');
  socket.send('{"op":"newdanmu","danmu":"同感+1","userid":"999"}');
  socket.send('{"op":"systemdanmu","danmu":"系统提示"}');
  await p.waitForFunction(() => document.querySelectorAll('#yktDanmuFeed .ykt-danmu-item').length === 3);
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'yktDanmuInput');
  assert.equal(await p.inputValue('#yktDanmuInput'), '正在输入中');
  // Censor error (50094) preserves draft text and uses refreshed set-auth bearer token.
  await p.fill('#yktDanmuInput', '敏感词测试');
  await p.click('#yktDanmuSend');
  await p.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('不合规'));
  assert.equal(danmuReqs.length, 2);
  assert.equal(danmuReqs[1].headers.Authorization, 'Bearer ppt-next');
  assert.equal(await p.inputValue('#yktDanmuInput'), '敏感词测试');
  socket.send('{"op":"turnoffdanmu","event":{"title":"老师已关闭弹幕","dt":1735520060}}');
  await p.waitForSelector('#yktDanmuCard .ykt-pill:text-is("未开启")');
  assert.equal(await p.isDisabled('#yktDanmuInput'), true);
  assert.match(await p.innerText('#yktClsList'), /第 1 页/);
  socket.send('{"op":"slidenav","event":{"slideid":"slide-3"}}');
  socket.send('{"op":"notification","notifications":[{"text":"新通知"}]}');
  await p.waitForSelector('#yktClsList :text("新通知")');
  resume();
  await p.waitForFunction(() => document.querySelector('#yktStageImg')?.naturalWidth > 0);
  assert.deepEqual(requests, [[pres, 'pro.yuketang.cn', 'Bearer ppt']]);
  assert.equal(await p.getAttribute('#yktStageImg', 'src'), 'https://slides.test/' + pres + '/3');
  const loadingOld = p.waitForRequest(req => req.url().endsWith('/ykt_proxy') && req.postData().includes('presentation_id=old'));
  socket.send('{"op":"showpresentation","presentation":"old","si":1}');
  await loadingOld;
  socket.send('{"op":"showpresentation","presentationId":"bad","si":2}');
  await p.click('#yktRetryPres');
  await p.waitForSelector('#yktStageImg[src="https://slides.test/bad/2"]');
  const completedOld = p.waitForResponse(res => res.request().postData()?.includes('presentation_id=old'));
  finishOld();
  await completedOld;
  await p.clock.fastForward(20001);
  await waitSent('heartbeat');
  assert.equal(await p.getAttribute('#yktStageImg', 'src'), 'https://slides.test/bad/2');
  // Timeline entries keep the presentation as well as the page.
  await p.click(`[data-tl-pres="${pres}"][data-tl-slide="2"]`);
  await p.waitForSelector(`#yktStageImg[src="https://slides.test/${pres}/3"]`);
  await p.click('#yktFollowBtn');
  await p.waitForSelector('#yktStageImg[src="https://slides.test/bad/2"]');
  socket.close();
  await p.waitForSelector('.ykt-stage-tools .ykt-pill:text-is("重连中")');
  await p.clock.fastForward(1501);
  await waitSent('hello');
  assert.equal(tickets.length, 3);
  assert.equal(socket.url(), 'ws://127.0.0.1:12345/ykt_ws?ticket=test%2F3');
  socket.send('{"op":"hello","presentation":"bad","data":{"page":3}}');
  await p.waitForSelector('#yktStageImg[src="https://slides.test/bad/3"]');
  socket.send('{"op":"callroll","userId":"id-42"}');
  await p.waitForSelector('#yktLiveBar:has-text("老师点到了你")');
  // Simulate losing the short-lived token cache while the room is still open.
  await p.evaluate(() => YKT.forgetLessonToken('701', 'live'));
  socket.send('{"op":"unlockproblem","problemId":"901","limit":-1}');
  socket.send('{"op":"probleminfo","problem":{"problemId":"901","problemType":"multi","options":["红","蓝"],"result":[]},"dt":1735520000}');
  socket.send('{"op":"unlockproblem","problem":{"problemId":"902","problemType":5},"limit":-1,"dt":1735520001}');
  await p.click('#yktClsSeg [data-value=quiz]');
  await p.click('[data-open-pid="901"]');
  assert.equal(await p.locator('[data-opt]').count(), 2);
  await p.click('[data-opt=A]');
  await p.click('[data-opt=B]');
  socket.send('{"op":"problemfinished","problemId":"901"}');
  await p.waitForSelector('[data-cd-pid="901"]:text("可补交")');
  socket.send('{"op":"extendtime","problemId":"902","extend":-1}');
  await p.waitForSelector('#toast:has-text("不限时")');
  assert.equal(await p.innerText('[data-cd-pid="901"]'), '可补交');
  await p.clock.fastForward(1001);
  await p.waitForSelector('#yktSubmitAns:text("超时补交")');
  await p.click('#yktSubmitAns');
  await p.waitForSelector('#yktSubmitAns', { state: 'hidden' });
  assert.deepEqual(quizRequests[0].body.problems, [
    { problemId: '901', dt: 1735520000, problemType: 2, result: ['A', 'B'], retry_times: null }
  ]);
  await p.click('[data-open-pid="902"]');
  assert.equal(await p.innerText('#yktSubmitAns'), '提交答案');
  await p.fill('#yktSubjTxt', '附图');
  await p.setInputFiles('#yktPicFile', path.join(root, 'favicon.png'));
  await p.waitForSelector('.ykt-pic-item img');
  await p.click('#yktSubmitAns');
  await p.waitForSelector('#yktSubmitAns', { state: 'hidden' });
  assert.deepEqual(quizRequests.map(r => new URL(r.url).pathname),
    ['/api/v3/lesson/problem/retry', '/pc/generate_qiniu_token', '/', '/api/v3/lesson/problem/answer']);
  for (const i of [0, 1, 3]) {
    assert.equal(new URL(quizRequests[i].url).hostname, 'pro.yuketang.cn');
    assert.equal(quizRequests[i].headers.Authorization, 'Bearer ppt-next');
  }
  assert.equal(quizRequests[2].headers.Authorization, undefined);
  assert.equal(quizRequests[2].multipart.fields.token, 'upload-test');
  assert.ok(quizRequests[2].multipart.fileB64);
  assert.equal(quizRequests[3].body.problemId, '902');
  assert.equal(quizRequests[3].body.result.pics[0].pic, 'https://slides.test/answer.jpg');
  assert.equal(quizRequests[3].body.result.content, '附图');
  await p.evaluate(() => YKT.updatePrefs({ aiBaseUrl: 'https://model.test', aiApiKey: 'fixture', aiModel: 'test' }));
  socket.send('{"op":"unlockproblem","problem":{"problemId":"903","problemType":3,"pollingCount":2,"options":["甲","乙","丙"]},"limit":-1}');
  await p.click('[data-open-pid="903"]');
  await p.click('#yktAskAi');
  await p.waitForSelector('.ykt-ai-box:not(.ykt-shimmer)');
  assert.equal(await p.locator('[data-opt].selected').count(), 2);
  assert.equal(await p.evaluate(() => YKT.getRefs()[0].multipleVote), true);
  await p.keyboard.press('Escape');
  await p.click('#navBack');
  await waitSent('leavelesson');
  await p.click('#yktGoRefs');
  await p.click('#yktStartReview');
  await p.click('#yktPbGo');
  await p.click('[data-rqopt=A]');
  await p.click('[data-rqopt=B]');
  await p.click('#yktRqAct');
  await p.click('#yktRqAct');
  assert.match(await p.innerText('#page-yktrefs'), /1 \/ 1/);
  await p.close();
  console.log('Desktop ticket, live timeline, delayed slides, retry and reconnect passed');
}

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
      YKT.fetchCourses = async () => [{ id: '101', name: '计算机网络', classroom: '计科23-1班', teacher: '张老师' }];
      YKT.fetchRecordings = async () => [];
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
    await require('./ykt-auth-fixture.cjs')(p, false);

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
    assert.equal(await p.locator('#heroLivePill').count(),0);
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
      window.__wsSent = [];
      window.__submitted = [];
      YKT.fetchPresentation = async (pid) => ({
        presentation_id: pid,
        title: pid === 'pres-2' ? '第二章 传输层' : '第一章 网络概论',
        slides
      });
      // Only replace the Java bridge. Exercise the real UI -> YKT socket contract.
      window.HXNative = {
        yktWsOpen(id, server, cookie) {
          window.__ws = { id, server, cookie };
          window.__yktWsCB(id, 'open', '');
        },
        yktWsSend(id, text) { window.__wsSent.push(JSON.parse(text)); },
        yktWsClose(id) { window.__wsClosed = id; }
      };
      window.__wsMessage = msg => window.__yktWsCB(window.__ws.id, 'message', JSON.stringify(msg));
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
    await p.click('#hmYktCard [data-hmykt="0"]');
    await p.waitForSelector('#yktStageBox');
    await p.waitForFunction(() => window.__wsSent.length);
    assert.deepEqual(await p.evaluate(() => [window.__ws.server, window.__ws.cookie, window.__wsSent[0]]),
      ['changjiang', 'sessionid=mock1', { op: 'hello', userid: '10086', avatar: '', role: 'student',
        auth: 'lt-mock', lessonid: '77001', ver: 1 }]);

    // Emit WS hello + slidenav + unlockproblem + extendtime + callroll(self)
    await p.evaluate(() => {
      const m = window.__wsMessage;
      m({ op: 'hello', danmu: true, presentation: 'pres-1', slideindex: 0, unlockedproblem: ['9001001'], timeline: [] });
    });
    await p.waitForSelector('#yktStageImg');
    await p.waitForSelector('.ykt-stage-tools .ykt-pill:text-is("在线")');
    await p.waitForSelector('#yktDanmuCard .ykt-pill:text-is("已开启")');
    assert.equal(await p.innerText('.ykt-page-num'), '1 / 4');
    // Test WS-echo-before-HTTP-resolve dedupe + sending identical danmu twice
    await p.evaluate(() => {
      window.__danmuSent = [];
      YKT.sendDanmu = async args => {
        window.__danmuSent.push(args);
        if (window.__danmuSent.length === 1) {
          window.__wsMessage({ op: 'newdanmu', danmu: args.message, userid: '10086' });
        }
        return { ok: true, code: 0, message: '弹幕已发送', text: args.message };
      };
    });
    await p.fill('#yktDanmuInput', '666');
    await p.click('#yktDanmuSend');
    await p.waitForFunction(() => document.querySelectorAll('#yktDanmuFeed .ykt-danmu-item').length === 1);
    await p.fill('#yktDanmuInput', '666');
    await p.click('#yktDanmuSend');
    await p.waitForFunction(() => document.querySelectorAll('#yktDanmuFeed .ykt-danmu-item').length === 2);
    assert.equal(await p.evaluate(() => window.__danmuSent.length), 2);
    await p.evaluate(() => {
      const m = window.__wsMessage;
      m({ op: 'slidenav', presentation: 'pres-1', slideindex: 1 });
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
    await p.evaluate(() => window.__wsMessage({ op: 'problemfinished', problemid: '9001002' }));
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
    assert(await p.evaluate(() => window.__wsClosed === window.__ws.id && window.__wsSent.at(-1).op === 'leavelesson'));
    await p.click('#page-home [data-act=ykt]');
    await p.click('#yktGoCheckin');
    await p.waitForSelector('#yktCkMore');
    await p.click('#yktCkMore');
    await p.waitForSelector('[data-ckidx="1"]');
    await p.waitForFunction(() => document.querySelector('.ykt-rate-num')?.textContent.includes('50%'));
    await shot('ykt-checkin-list');
    await p.evaluate(() => YktUI.setLiveLessons([{ lessonId: '66002', courseName: '数据结构' }]));
    await p.click('[data-ckidx="1"]');
    await p.click('#yktCkEnter:text-is("进入直播课堂")');
    await p.waitForFunction(() => window.__wsSent.at(-1)?.lessonid === '66002');
    await p.evaluate(() => window.__wsMessage({ op: 'hello', status: true }));
    await p.waitForSelector('.ykt-stage-tools .ykt-pill:text-is("在线")');
    await p.click('#navBack');
    await p.click('[data-ckidx="0"]');
    await p.waitForSelector('#yktCkEnter');
    await shot('ykt-checkin-detail');
    await p.click('#yktCkEnter');
    await p.waitForSelector('#yktStageImg');
    assert.equal(await p.locator('#yktDanmuCard').count(), 0);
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
    await p.click('[data-lidx="1"]');
    await p.waitForSelector('#yktScanPaste');
    await p.fill('#yktScanPaste', 'https://changjiang.yuketang.cn/v/lesson/checkin?lesson_id=77002&code=abc');
    await p.click('#yktScanPasteForm button[type=submit]');
    await p.waitForFunction(() => window.__wsSent.at(-1)?.auth === 'lt-qr');
    assert.equal(await p.evaluate(() => document.getElementById('screen').dataset.route), 'yktclass');
    await p.evaluate(() => window.__wsMessage({ op: 'hello', status: false, message: 'authorize failed' }));
    await p.waitForSelector('#yktReconnect:text-is("重新进班")');
    await p.click('#yktReconnect');
    await p.waitForFunction(() => window.__wsSent.at(-1)?.auth === 'lt-mock');
    await p.evaluate(() => window.__wsMessage({ op: 'hello', presentation: 'pres-1', si: 2 }));
    await p.waitForSelector('.ykt-stage-tools .ykt-pill:text-is("在线")');
    assert.equal(await p.innerText('.ykt-page-num'), '2 / 4');
    await p.click('#navBack');
    await p.click('#navYktScan');
    await p.fill('#yktScanPaste', 'https://changjiang.yuketang.cn/v/lesson/checkin?lesson_id=77002&code=abc');
    await p.click('#yktScanPasteForm button[type=submit]');
    await p.waitForFunction(() => window.__wsSent.at(-1)?.auth === 'lt-qr');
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
    await p.waitForSelector('#page-home .campus-event.leading');
    assert.equal(await p.locator('#hmYktCard').count(), 0); // hidden when no live lessons
    const align = await p.evaluate(() => {
      const row = document.querySelector('#page-home .campus-event.leading');
      const sp = row.querySelector('span').getBoundingClientRect();
      const b = row.querySelector('.event-detail').getBoundingClientRect();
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

    // 9. 320px large-text compact zero-overflow sweep across live danmu card + all YKT routes
    await p.setViewportSize({ width: 320, height: 680 });
    await p.evaluate(() => {
      Store.updateSettings({ textSize: 'larger', density: 'compact' });
      Appearance.apply();
    });
    await p.waitForSelector('#yktDanmuCard');
    const liveDanmuOverflow = await p.evaluate(() => {
      const nodes = document.querySelectorAll('#page-yktclass, #yktDanmuCard, #yktDanmuCard :is(.ykt-danmu-head,.ykt-danmu-label,.ykt-danmu-form,.ykt-danmu-input,.ykt-danmu-send,.ykt-pill)');
      return [...nodes].filter(el => el.scrollWidth > el.clientWidth + 2).map(el => el.id || el.className);
    });
    assert.deepEqual(liveDanmuOverflow, [], `Overflow on live #yktDanmuCard @320px larger/compact: ${JSON.stringify(liveDanmuOverflow)}`);
    for (const tab of ['ykt', 'yktcourse', 'yktclass', 'yktcheckin', 'yktrefs', 'yktstatus']) {
      await p.goto(url + '?ov=' + tab + '#' + tab);
      await p.waitForTimeout(100);
      const overflow = await p.evaluate(() => {
        const nodes = document.querySelectorAll('.page.active, .page.active :is(.card,.group,.seg,.seg-item,.menu-row,.btn,.ios-input,.info-row,.ykt-account,.ykt-lesson-card,.ykt-tl-card,.ykt-live-bar,.ykt-stage-head,.ykt-stage-foot)');
        return [...nodes].filter(el => el.scrollWidth > el.clientWidth + 2).map(el => el.id || el.className);
      });
      assert.deepEqual(overflow, [], `Overflow on ${tab} @320px larger/compact: ${JSON.stringify(overflow)}`);
    }
    console.log('320px large-text compact overflow checks on all 6 YKT routes passed');

    // 9. Clear data check
    await p.evaluate(() => YKT.clearAllData());
    assert.equal(await p.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('ykt.')).length), 0);

    await checkNativeRequests(browser);
    await checkDesktopLive(browser);
    assert.deepEqual(errors, []);
    console.log('ALL YKT REGRESSION CHECKS PASSED');
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e, errors);
  process.exitCode = 1;
});
