// Local fixtures only. Exercises v3.5 features, interactions, animations and bug fixes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const url = pathToFileURL(path.join(root, 'index.html')).href;
const seed = fs.readFileSync(path.join(root, 'tools/tt_seed_test.html'), 'utf8').split('<script>')[1].split('location.href')[0];
const out = process.env.HX_SHOTS;
const errors = [];

(async () => {
  const browser = await chromium.launch({ channel: process.env.HX_BROWSER || 'msedge' });
  try {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
    p.setDefaultTimeout(4500);
    p.on('pageerror', e => errors.push(e.stack));
    await p.route(/^https?:/, r => r.abort());
    await p.clock.setFixedTime(new Date(2026, 8, 14, 8, 15));
    await p.addInitScript({ content: seed });

    const shot = async name => {
      if (!out) return;
      fs.mkdirSync(out, { recursive: true });
      await p.waitForTimeout(360);
      await p.screenshot({ path: path.join(out, name + '.png') });
    };

    // 1. Home Hero Live Pill, Bento Grid, Focus Card (no AI quote)
    await p.goto(url);
    assert.match(await p.innerText('.campus-event.leading'), /马克思主义基本原理[\s\S]*上课中/);
    assert.equal(await p.locator('#heroQuote').count(), 0);
    assert.equal(await p.locator('#heroQuoteNext').count(), 0);
    assert.equal(await p.locator('.campus-links button').count(),5);
    assert.equal(await p.locator('.day-preview').getByText('马克思主义基本原理').count(),0);
    await shot('v35-home-mobile');

    // Desktop wide & dark screenshots
    await p.setViewportSize({ width: 1152, height: 820 });
    await shot('v35-home-wide');
    await p.setViewportSize({ width: 390, height: 844 });
    await p.emulateMedia({ colorScheme: 'dark' });
    await shot('v35-home-dark');
    await p.emulateMedia({ colorScheme: 'light' });

    // 2. Task deletion Undo toast & Clear Completed
    await p.click('.task-plus');
    await p.fill('.task-form input', '实验报告');
    await p.press('.task-form input', 'Enter');
    await p.click('.task-row [data-task="0"]');
    await p.click('.task-delete');
    await p.waitForSelector('#toastAct');
    await p.click('#toastAct');
    assert.equal(await p.locator('.task-row').count(), 1);
    await p.click('[data-check="0"]');
    await p.click('[data-all]');
    await p.click('#clearDoneTasks');
    await p.waitForTimeout(360);
    assert.equal(await p.locator('#page-home .task-row').count(), 0);
    console.log('Live schedule, shortcuts & task undo passed');

    // 3. Focus Pomodoro: Home quick start -> Focus page -> finish & weekly check-in
    await p.click('#fwToggle');
    assert.match(await p.innerText('[data-widget=focus]'), /专注中/);
    await p.click('[data-widget=focus]');
    await p.waitForSelector('#fcClock');
    await shot('v35-focus');
    await p.click('#fcToggle'); // pause
    assert.equal(await p.evaluate(() => CampusTools.focus.state.running), false);
    await p.click('#fcToggle'); // resume
    await p.click('#fcReset');
    await p.click('[data-min="45"]');
    assert.equal(await p.innerText('#fcClock'), '45:00');
    await p.click('[data-tag="作业"]');
    await p.evaluate(() => {
      CampusTools.focus.toggle();
      CampusTools.focus.state.leftSec = CampusTools.focus.state.totalSec - 1500;
      CampusTools.focus.finishEarly();
    });
    await p.goto(url + '?r=1#focus');
    await p.waitForSelector('.focus-week-card');
    assert.match(await p.innerText('.focus-week-card'), /1\/7 天/);
    assert.match(await p.innerText('.focus-week-card'), /25/);
    console.log('Focus Pomodoro timer & weekly progress passed');

    // 4. Countdowns
    await p.goto(url + '?r=2#countdown');
    await p.waitForSelector('#cdAdd');
    await p.click('#cdAdd');
    await p.fill('#cdTitle', '四六级考试');
    await p.fill('#cdDate', '2026-12-12');
    await p.click('#cdPin');
    await p.click('#cdSave');
    await p.waitForSelector('.cd-hero');
    assert.match(await p.innerText('.cd-hero'), /四六级考试/);
    await shot('v35-countdown');
    console.log('Countdowns passed');

    // 5. GPA Simulator + Grades import
    await p.goto(url + '?r=3#gpa');
    await p.fill('#gpName', '高等数学');
    await p.fill('#gpCredit', '4');
    await p.fill('#gpScore', '96');
    await p.click('.gpa-add');
    assert.match(await p.innerText('#page-gpa .stat-row'), /4\.300/);
    await p.click('#gpaScale [data-value="4.0"]');
    assert.match(await p.innerText('#page-gpa .stat-row'), /4\.000/);
    await shot('v35-gpa');

    await p.click('[data-tab=home]');
    await p.evaluate(() => {
      WebVpn.E5.gradeSemesters = async () => ({ dataId: 1, semesters: [{ id: 1, nameZh: '秋季学期' }] });
      WebVpn.E5.gradeSheet = async () => ({
        stat: { count: 2, pending: 0, credits: 7, avg: 88, gpa: 3.7 },
        list: [
          { name: '工程数学', grade: '92', credit: 4 },
          { name: '大学物理', grade: '82', credit: 3 }
        ]
      });
    });
    await p.click('#page-home [data-act=grades]');
    await p.waitForSelector('#gdBody [data-i]');
    await p.click('#navGpa');
    await p.waitForSelector('.gpa-row');
    assert.match(await p.innerText('#page-gpa'), /工程数学/);
    console.log('GPA simulator & grades import passed');

    // 6. Oracle (3D Book of Answers + Meal Decider)
    await p.click('[data-tab=home]');
    await p.click('#page-home [data-act=services]');
    await p.click('#page-services [data-act=oracle]');
    await p.waitForSelector('#orFlip');
    await p.click('#orFlip');
    await p.waitForTimeout(300);
    assert(await p.locator('#orFlip.flipped').count() === 1);
    assert((await p.innerText('#orAnswer')).trim().length > 0);
    await shot('v35-oracle');
    await p.click('#orSeg [data-value="meal"]');
    await p.fill('#mealIn', '翡翠湖食堂');
    await p.press('#mealIn', 'Enter');
    assert.match(await p.innerText('#mealChips'), /翡翠湖食堂/);
    await p.click('#mealSpin');
    await p.waitForTimeout(2400);
    assert.notEqual(await p.innerText('#mealOut'), '准备就绪');
    console.log('Oracle 3D flip & meal decider passed');

    // 7. Bound Home clickable balance strip, Overview clickable meter card -> Recharge AC, CardPwd & Merc bug fixes
    await p.click('[data-tab=home]');
    await p.evaluate(() => {
      Store.bindReal({ studentId: '20260001', campus: 'xc', xcRoom: '101', auth: 'mock', authTs: Date.now(), cardYue: 88.50, washer: { yue: 15.20, ts: Date.now() }, bath: { yue: 22.00, ts: Date.now() }, payloads: { ac: {}, light: {} } });
      Store.applyRealSnapshot({ ac: 12.50, light: 30.00 }, { ac: {}, light: {} }, { ac: 'yuan', light: 'yuan' });
      HuiXin.queryXuancheng = async (a, b, c, m) => ({ ok: true, yuan: m === 'ac' ? 12.50 : 30.00, payload: {} });
      HuiXin.cardInfo = async () => ({ data: { card: [{ db_balance: 8850 }] } });
      HuiXin.cardList = async () => [{ account: '10001' }];
      HuiXin.secureKeyboard = async () => ({ uuid: 'u', numberKeyboard: '0123456789', numberKeyboardImage: [] });
      HuiXin.mercTurnover = async () => ({ msg: '<img src=x onerror=alert(1)>商户未绑定' });
    });
    await p.click('[data-tab=me]');
    await p.click('[data-tab=home]');
    await p.waitForSelector('.bal-cell');
    await shot('v35-home-bound');
    await p.click('#page-home [data-act=elec]');
    await p.waitForSelector('.meter-card[data-meter=ac]');
    await p.click('.meter-card[data-meter=ac]');
    await p.waitForSelector('.mp-item.sel-ac');
    assert.equal(await p.getAttribute('.mp-item[data-meter=ac]', 'aria-pressed'), 'true');

    await p.click('[data-tab=home]');
    await p.click('#page-home [data-act=services]');
    await p.click('#page-services [data-act=cardpwd]');
    await p.waitForSelector('#cpDots_old');
    assert.equal(await p.innerText('#cpDots_old'), '');

    await p.click('[data-tab=home]');
    await p.click('#page-home [data-act=services]');
    await p.click('#page-services [data-act=merc]');
    await p.waitForSelector('#mcOpen');
    assert.equal(await p.locator('#page-merc img').count(), 0);
    console.log('Bound strip, meter-to-recharge, cardpwd empty dots & merc XSS fix passed');

    // Check zero overflow on all 4 new routes across 320px large-text compact
    await p.setViewportSize({ width: 320, height: 680 });
    await p.evaluate(() => {
      Store.updateSettings({ textSize: 'larger', density: 'compact' });
      Appearance.apply();
    });
    for (const tab of ['home', 'focus', 'countdown', 'gpa', 'oracle']) {
      await p.goto(url + '?ov=' + tab + '#' + tab);
      await p.waitForTimeout(80);
      const overflow = await p.evaluate(() => {
        const nodes = document.querySelectorAll('.page.active, .page.active :is(.card,.group,.campus-links,.campus-event,.campus-wallet,.focus-widget,.cd-hero,.gpa-pair,.oracle-card,.seg,.btn)');
        return [...nodes].filter(el => el.scrollWidth > el.clientWidth + 2).map(el => el.id || el.className);
      });
      assert.deepEqual(overflow, [], `Overflow on ${tab}: ${JSON.stringify(overflow)}`);
    }
    console.log('320px large-text compact overflow checks passed');

    assert.deepEqual(errors, []);
    console.log('ALL v3.5 UPGRADE REGRESSION CHECKS PASSED');
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e, errors);
  process.exitCode = 1;
});
