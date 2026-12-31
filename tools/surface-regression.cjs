// 本地样例，检查首页和各服务共用的页面样式。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const shots = process.env.HX_SHOTS;
const routes = ('home me services settings cx ykt xg portal grades exams lib search tasks focus countdown gpa ' +
  'washer bath records bills cardbag feedback messages profile devices logs overview recharge').split(' ');

(async () => {
  const browser = await chromium.launch({ channel: process.env.HX_BROWSER || 'msedge' });
  try {
    if (shots) fs.mkdirSync(shots, { recursive: true });
    const p = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    p.setDefaultTimeout(3000);
    const errors = [];
    p.on('pageerror', err => errors.push(err.message));
    await p.route(/^https?:/, r => r.abort());
    await p.clock.setFixedTime(new Date(2026, 8, 16, 9, 48));
    const seed = fs.readFileSync(path.join(__dirname, 'tt_seed_test.html'), 'utf8').split('<script>')[1].split('location.href')[0];
    await p.addInitScript({ content: seed });
    await p.goto(pathToFileURL(path.join(__dirname, '../index.html')).href);
    await p.evaluate(() => localStorage.setItem('campus.tasks.v1', JSON.stringify([
      {text:'提交实验报告',course:'计算机组成原理',due:'2026-09-18T17:30'},
      {text:'图书馆还书'}, {text:'提交选题',done:true}
    ])));
    for (const [width, height, scheme] of [[390,844,'light'],[320,740,'dark'],[1280,850,'light']]) {
      await p.setViewportSize({ width, height });
      await p.emulateMedia({ colorScheme: scheme });
      await p.evaluate(w => {
        Store.updateSettings({ textSize:w === 320 ? 'larger' : 'normal', theme:'auto' });
        Appearance.apply();
      }, width);
      let paper;
      for (const tab of routes) {
        await p.evaluate(t => HXOpenTab(t), tab);
        await p.waitForSelector('#page-' + tab + '.active');
        await p.evaluate(() => document.fonts.ready);
        await p.waitForTimeout(75);
        const state = await p.evaluate(() => {
          const page = document.querySelector('.page.active');
          const screen = document.querySelector('#screen');
          const desktop = document.querySelector('#desktopLayout').media;
          return {
            paper: matchMedia(desktop).matches ? getComputedStyle(screen,'::before').backgroundColor : getComputedStyle(screen).backgroundColor,
            overflow: page.scrollWidth - page.clientWidth,
            theme: document.documentElement.dataset.theme,
            raised: [...page.querySelectorAll('.group,.svc-grid,.info-rows')]
              .filter(el => el.clientWidth && getComputedStyle(el).boxShadow !== 'none')
              .map(el => el.className),
            cover: page.querySelector('.campus-access-head')
              ? getComputedStyle(page.querySelector('.campus-access-head'),'::before').backgroundImage : null
          };
        });
        if (tab === 'home') paper = state.paper;
        const label = width + ' ' + tab;
        assert.equal(state.theme, scheme, label + ' theme');
        assert.equal(state.paper, paper, label + ' paper');
        assert.notEqual(state.paper, 'rgba(0, 0, 0, 0)', label + ' paper missing');
        assert.ok(state.overflow <= 2, label + ' horizontal overflow');
        assert.deepEqual(state.raised, [], label + ' raised lists');
        if (['cx','ykt','bills'].includes(tab)) assert.match(state.cover, /\.webp/, label);
        if (tab === 'overview') assert.ok(await p.isVisible('#obManual'), label + ' manual entry');
        if (shots) await p.screenshot({ path: path.join(shots, width + '-' + tab + '.png') });
      }
      await p.evaluate(() => { document.documentElement.dataset.scene = 'plain'; });
      assert.equal(await p.locator('#page-recharge .campus-access-head').evaluate(
        el => getComputedStyle(el, '::before').display), 'none', 'plain cover');
      console.log('PASS', width, scheme, routes.length, 'routes');
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
