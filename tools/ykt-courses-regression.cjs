// Exercise the student APIs through the normal WebView proxy contract. No real credentials or network.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

const origin = 'https://hfutbox.local';
const root = path.resolve(__dirname, '..');
const courseId = '1827364518273645182', lessonId = '1827364518273645183', pres = '1827364518273645184';
const courses = [
  { classroom_id: courseId, name: '计科 23-1 班', course: { name: '计算机网络' }, teacher: { name: '张老师' } },
  { classroom_id: 91, name: '计科 23-2 班', course: { name: '计算机网络' }, teacher: { name: '李老师' } },
  { classroom_id: 94, name: '软件工程 1 班', course: { name: '离散数学' }, teacher: { name: '王老师' } },
  { classroom_id: 95, name: '实验班', course: { name: '数据结构与算法设计综合实践（双语教学）' } },
  { classroom_id: 96, name: '概率论与数理统计' }
];
const make = (type, id, title, day) => ({
  type, courseware_id: id, id: 'log-' + id + '-' + type, title, create_time: Date.UTC(2026, 11, day, 1, 30) / 1000
});
const logs = [
  [make(6, 'notice', '公告', 30)],
  [make(14, lessonId, '第八讲 · 网络层与路由选择', 29), make(2, lessonId, '期末复习提纲', 28),
    make(19, 'homework', '作业', 28), make(14, 'no-slides', '习题讲评', 26), make(14, 'failed', '传输层与拥塞控制', 24)],
  [make(14, 'failed', '传输层与拥塞控制', 24), make(14, 'older', '网络协议概述', 17), make(3, 'old-class', '网络体系结构', 11)]
];

// A short, locally generated silent video allows a real decode/play test with no media dependencies.
async function clip(page) {
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const ctx = canvas.getContext('2d');
    const stream = canvas.captureStream(15);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
    const data = new Promise(resolve => { recorder.ondataavailable = e => resolve(e.data); });
    recorder.start();
    for (let i = 0; i < 12; i++) {
      ctx.fillStyle = '#2966a2';
      ctx.fillRect(0, 0, 160, 90);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 40, i * 12, 10);
      await new Promise(resolve => setTimeout(resolve, 70));
    }
    recorder.stop();
    const blob = await data;
    stream.getTracks().forEach(track => track.stop());
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  return Buffer.from(bytes);
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.HX_BROWSER || 'msedge' });
  const errors = [], requests = [];
  let listFailed = true, logFailed = false, pptFailed = true, expired = false;
  const p = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
  p.on('pageerror', e => errors.push(e.stack));
  p.setDefaultTimeout(5000);
  const capture = async name => {
    await p.waitForTimeout(250);
    const overflow = await p.evaluate(() => [...document.querySelectorAll('.page.active,.page.active :is(.group,.seg,.seg-item,.ykt-course-row,.ykt-mark-row,.ykt-stage-foot,.ykt-shortcuts button)')]
      .filter(el => el.scrollWidth > el.clientWidth + 2).map(el => el.className || el.id));
    assert.deepEqual(overflow, [], name);
    if (process.env.HX_SHOTS) {
      fs.mkdirSync(process.env.HX_SHOTS, { recursive: true });
      await p.screenshot({ path: path.join(process.env.HX_SHOTS, 'courses-' + name + '.png') });
    }
  };
  const size = async (width, height, dark = false) => {
    await p.setViewportSize({ width, height });
    await p.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
    await p.evaluate(small => {
      Store.updateSettings({ textSize: small ? 'larger' : 'normal', density: small ? 'compact' : 'normal' });
      Appearance.apply();
    }, width === 320);
  };
  try {
    const video = await clip(p);
    await p.route(/^https?:/, async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin === 'https://slides.test') {
        if (url.pathname.endsWith('.webm')) return route.fulfill({ body: video, contentType: 'video/webm' });
        return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540">
          <rect width="960" height="540" fill="#e4ecfa"/><text x="70" y="200" font-family="sans-serif" font-size="56" fill="#2052b6">计算机网络</text>
          <text x="70" y="290" font-family="sans-serif" font-size="40" fill="#253758">网络层与路由选择 · ${url.pathname.slice(-1)}</text></svg>` });
      }
      if (url.origin !== origin) return route.abort();
      if (/^\/(index\.html|favicon\.png|(css|js)\/[\w.-]+)$/.test(url.pathname)) return route.fulfill({ path: path.join(root, url.pathname) });
      if (url.pathname !== '/ykt_proxy') return route.abort();
      const { url: dest, method, headers } = req.postDataJSON();
      const target = new URL(dest), key = target.pathname, params = target.searchParams;
      requests.push(key);
      const send = (data, code = 0) => route.fulfill({ json: { status: 200, headers: {},
        body: JSON.stringify({ [key.startsWith('/v2') ? 'errcode' : 'code']: code, data }).replace(/"(\d{19})"/g, '$1') } });
      if (method !== 'GET' || !headers.Cookie || target.hostname !== 'changjiang.yuketang.cn') errors.push(key);
      if (key.endsWith('/on-lesson')) return send({ onLessonClassrooms: [] });
      if (key.endsWith('/courses/list')) {
        if (params.get('identity') !== '2') errors.push('identity');
        if (expired) return send({}, 401);
        if (listFailed) { listFailed = false; return send({}, 123); }
        return send({ list: headers.Cookie === 'user=2' ? [] : courses });
      }
      if (key.endsWith('/classroom_archive')) {
        if (params.get('user_id') !== '1') errors.push('archive uid');
        return send({ courses: [{ name: '教师课程' }], classrooms: [{ id: 72, name: '上学期', course: { name: '大学物理' } }] });
      }
      if (key.includes('/logs/learn/')) {
        if (logFailed) { logFailed = false; return send(null, 501); }
        if (params.get('actype') !== '-1' || params.get('sort') !== '-1') errors.push('log params');
        const page = Number(params.get('page'));
        const activities = key.endsWith(courseId) ? logs[page] || [] : [];
        return send({ activities, has_more: activities.length > 0 && page < 2 });
      }
      if (key.endsWith('/student/lesson-info')) {
        const lid = params.get('lesson_id');
        if (lid === 'no-slides') return send({ presentationIds: [] });
        if (lid === 'older') return send(null, 404);
        return send({ presentation: [], presentationIds: lid === lessonId ? [pres, 'second'] : ['retry'] });
      }
      if (key.endsWith('/student/detail') && params.get('lesson_id') === 'older')
        return send({ presentation: [{ presentationId: 'legacy' }] });
      if (key.endsWith('/replay')) return send({ live: params.get('lesson_id') === lessonId
        ? [{ url: 'https://slides.test/one.webm' }, { url: 'https://slides.test/two.webm' }, { hidden: true, url: 'https://slides.test/hidden.webm' }] : [] });
      if (key.endsWith('/lessonafter/old-class/presentation')) return send([
        { id: 'never', show_presentation: 'all_not' }, { id: 'part', show_presentation: 'part', hide_slides: [101] }
      ]);
      if (key.endsWith('/lessonafter/presentation/part')) return send({ slides: [
        { lessonSlideID: 101, Cover: 'https://slides.test/hidden' }, { lessonSlideID: 102, Cover: 'https://slides.test/old/2' }
      ] });
      if (key.endsWith('/student/ppt')) {
        const pid = params.get('presentationId');
        if (pid === 'retry' && pptFailed) { pptFailed = false; return send(null, 501); }
        return send({ title: pid === pres ? '网络层' : '路由选择', slideList: [
          { visible: false, cover: 'https://slides.test/hidden' }, { visible: 0, cover: 'https://slides.test/hidden' },
          ...[1, 2, 3].map(id => ({ id, visible: true, cover: `https://slides.test/${pid}/${id}` }))
        ] });
      }
      if (key.endsWith('/cards/detlist/' + lessonId) && params.get('classroom_id') === courseId)
        return send({ Slides: [{ Cover: 'https://slides.test/card/1' }], allow_copy: 0 });
      errors.push('unexpected ' + key);
      return route.abort();
    });
    await p.goto(origin + '/index.html#home');
    await p.evaluate(() => {
      YKT.saveSession({ user_id: '1', name: '林同学', school: '合肥工业大学', server: 'changjiang', cookie: 'user=1' });
      HXOpenTab('ykt');
    });
    await p.click('#yktCoursesRetry');
    await p.waitForSelector('[data-course="4"]');
    await capture('home');
    await size(1280, 850);
    await capture('wide');
    await size(320, 690, true);
    await capture('compact');
    await p.click('#yktCourses [data-value=archive]');
    await p.waitForSelector('[data-course]:has-text("大学物理")');
    assert.doesNotMatch(await p.innerText('#yktCourses'), /教师课程/);
    await p.click('[data-course="0"]');
    await p.waitForSelector('#yktCourseLog :text("暂无课堂或课件")');
    await p.click('#navBack');
    await p.click('#yktCourses [data-value=current]');
    await p.fill('#yktCourseSearch', '张老师 23-1');
    assert.equal(await p.locator('[data-course]').count(), 1);
    await p.click('[data-course="0"]');
    await p.waitForSelector('[data-log="3"]');
    await capture('log-compact');
    await size(390, 844);
    await capture('log');
    logFailed = true;
    await p.click('#yktLogMore');
    await p.click('#yktLogRetry');
    await p.waitForSelector('[data-log="4"]');
    assert.equal(await p.locator('[data-log]').count(), 6);
    assert.doesNotMatch(await p.innerText('#yktCourseLog'), /公告|作业/);
    await p.click('#page-yktcourse [data-value="14"]');
    await p.fill('#yktLogSearch', '12-29');
    assert.equal(await p.locator('[data-log]').count(), 1);
    await p.click('[data-log="0"]');
    await p.waitForSelector(`#yktStageImg[src="https://slides.test/${pres}/1"]`);
    await p.waitForSelector('#yktRecording summary');
    assert.equal(await p.locator('[data-record]').count(), 2);
    assert.equal(await p.locator('.ykt-thumb').count(), 3);
    await p.click('#yktRecording summary');
    await p.click('[data-record="1"]');
    const player = await p.waitForSelector('#yktRecording video');
    await player.evaluate(v => v.play());
    await p.waitForFunction(() => document.querySelector('#yktRecording video').currentTime > 0);
    assert.equal(await player.evaluate(v => v.videoWidth), 160);
    await p.click('[data-pres="second"]');
    await p.waitForSelector('#yktStageImg[src*="second/1"]');
    assert(await player.evaluate(v => v.isConnected && v.currentSrc.endsWith('/two.webm')));
    await p.click('#yktRecording summary');
    await p.waitForFunction(() => document.querySelector('#yktRecording video').paused);
    await p.click('#yktStageImg');
    await p.click('#yktLbNext');
    await p.click('#yktLbClose');
    assert.equal(await p.innerText('.ykt-stage-foot .ykt-page-num'), '2 / 3');
    await p.click('#yktPrevSlide');
    await p.click('#yktNextSlide');
    await p.click('#yktMarkFav');
    await capture('reader');
    await p.click('#yktClsSeg [data-value=all]');
    await p.click('#yktPrevSlide');
    await p.click('[data-grid-idx="1"]');
    assert.equal(await p.innerText('.ykt-stage-foot .ykt-page-num'), '2 / 3');
    await p.click('#navBack');
    assert.equal(await p.locator('#yktRecording video').count(), 0);
    assert.equal(await p.inputValue('#yktLogSearch'), '12-29');
    await p.fill('#yktLogSearch', '');
    await p.click('[data-log]:has-text("习题讲评")');
    await p.waitForSelector('.ykt-stage-empty:text("暂无可查看的课件")');
    await p.click('#navBack');
    await p.click('[data-log]:has-text("传输层")');
    await p.click('#yktRetryPres');
    await p.waitForSelector('#yktStageImg[src*="retry/1"]');
    await p.click('#navBack');
    await p.click('[data-log]:has-text("网络协议概述")');
    await p.waitForSelector('#yktStageImg[src*="legacy/1"]');
    await p.click('#navBack');
    await p.click('[data-log]:has-text("网络体系结构")');
    await p.waitForSelector('#yktStageImg[src*="old/2"]');
    assert.equal(await p.innerText('.ykt-stage-foot .ykt-page-num'), '1 / 1');
    await p.click('#navBack');
    await p.click('#page-yktcourse [data-value="2"]');
    await p.click('[data-log="0"]');
    await p.waitForSelector('#yktStageImg[src*="card/1"]');
    assert.equal(await p.locator('#yktExportPdf').count(), 0);
    await p.click('#navBack');
    await p.click('#page-yktcourse [data-value=all]');
    await p.click('[data-log="0"]');
    await p.waitForSelector('#yktStageImg[src*="second/2"]');
    await p.click('#navBack');
    await p.click('#navBack');
    assert.equal(await p.inputValue('#yktCourseSearch'), '张老师 23-1');
    await p.fill('#yktCourseSearch', '');
    await capture('resume');
    await p.reload();
    await p.evaluate(() => HXOpenTab('ykt'));
    await p.click('#yktResume');
    await p.waitForSelector('#yktStageImg[src*="second/2"]');
    await p.click('#navBack');
    assert.equal(requests.filter(k => k.endsWith('/student/detail')).length, 1);
    assert(!requests.some(k => /activities|checkin/.test(k)));
    assert.equal(await p.evaluate(() => localStorage.getItem(YKT.KEYS.reading).includes('https://')), false);
    // Exercise the Android async callback as well. An expired reply from the old account must
    // neither sign the new one out nor restore the previous user's marks.
    const android = await p.evaluate(async lid => {
      const oldMarks = YKT.getSlideMarks(lid);
      let reply;
      window.HXNative = {
        yktRequestAsync(payload, prefix) {
          const id = prefix.match(/'(yk\d+)'/)[1];
          reply = body => window.__yktCB(id, JSON.stringify({ status: 200, body: JSON.stringify(body) }));
        }
      };
      const valid = YKT.fetchCourses();
      reply({ errcode: 0, data: { list: [{ classroom_id: 301, name: '数据库' }] } });
      const rows = await valid;
      const late = YKT.fetchCourses().then(() => false, () => true);
      YKT.saveSession({ user_id: '2', cookie: 'user=2', server: 'changjiang' });
      reply({ errcode: 401 });
      delete window.HXNative;
      return [rows[0].name, await late, YKT.getSession()?.user_id, !!oldMarks['second:2']?.fav, YKT.getSlideMarks(lid)];
    }, lessonId);
    assert.deepEqual(android, ['数据库', true, '2', true, {}]);
    await p.click('#navYktRefresh');
    await p.waitForSelector('#yktCourseList :text("暂无在学课程")');
    assert.equal(await p.locator('#yktResume').count(), 0);
    expired = true;
    await p.click('#navYktRefresh');
    await p.waitForSelector('#yktGoLogin');
    assert.deepEqual(errors, []);
    console.log('Student courses, archived classes, lesson log, replay without attendance, cards, progress and account isolation passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
