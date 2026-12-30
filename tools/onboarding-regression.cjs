// Local fixtures only. Exercises first-install onboarding pages, account logins, skip/re-entry & layout invariants.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const url = pathToFileURL(path.join(root, 'index.html')).href;
const out = process.env.HX_SHOTS;
const errors = [];

(async () => {
  const browser = await chromium.launch({ channel: process.env.HX_BROWSER || 'msedge' });
  try {
    const shot = async (p, name) => {
      if (!out) return;
      fs.mkdirSync(out, { recursive: true });
      await p.waitForTimeout(300);
      await p.screenshot({ path: path.join(out, name + '.png') });
    };

    // 1. Fresh install automatically lands on #page-onboarding in full-screen wizard mode
    const p = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
    p.setDefaultTimeout(5000);
    p.on('pageerror', e => errors.push(e.stack));
    await p.route(/^https?:/, r => r.abort());
    await p.goto(url);

    assert.equal(await p.locator('#page-onboarding.active').count(), 1);
    assert.equal(await p.getAttribute('#screen', 'data-onboarding'), '1');
    assert.equal(await p.isVisible('#tabbar'), false);
    assert.equal(await p.locator('#navBack').count(), 0);
    assert.equal((await p.innerText('#navObSkip')).trim(), '跳过');
    assert.equal(await p.evaluate(() => HXBack()), false);
    await shot(p, 'ob-welcome');

    // Choose Xuancheng campus on welcome page -> persisted before binding
    await p.click('[data-ob-campus="xc"]');
    assert.equal(await p.getAttribute('[data-ob-campus="xc"]', 'aria-pressed'), 'true');
    assert.equal(await p.evaluate(() => Store.state.real.campus), 'xc');

    // Step 2: 慧新易校 (Xuancheng mocked login + dorm verification)
    await p.click('#obStart');
    await p.waitForSelector('#page-obhuixin.active');
    assert.equal(await p.locator('#navBack').count(), 1);
    assert.equal(await p.isVisible('#obHxXcBox'), true);
    await p.evaluate(() => {
      HuiXin.login = async (sid, pwd) => {
        if (pwd !== 'hxpass') throw new Error('密码错误');
        return 'tok-hx';
      };
      HuiXin.hefeiOptions = async (_, building) => building ?
        ['1001', '201', '101'].map((n, i) => ({ name: n + (building.startsWith('ac') ? '空调' : '照明'), value: building + i })) :
        ['翡翠湖11号北楼', '翡翠湖2号北楼', '翡翠湖1号北楼', '翡翠湖10号北楼']
          .flatMap((n, i) => [{ name: n + '空调', value: 'ac' + i }, { name: n + '照明', value: 'light' + i }]);
      HuiXin.queryXuancheng = async (a, b, r, m) => ({ ok: true, yuan: m === 'ac' ? 32.5 : 48.0, payload: { m } });
      HuiXin.cardInfo = async () => ({ data: { card: [{ db_balance: 12345 }] } });
    });
    await p.fill('#obHxSid', '20261234');
    await p.fill('#obHxPwd', 'wrong');
    await p.fill('#obHxXcRoom', '308');
    await p.click('#obHxSubmit');
    await p.waitForFunction(() => document.querySelector('#obHxMsg')?.textContent.includes('密码错误'));
    await p.fill('#obHxPwd', 'hxpass');
    await p.click('#obHxCampusSeg [data-value="hf"]');
    await p.click('#obHxBld');
    await p.waitForSelector('#obPickBox .pick-item');
    assert.deepEqual(
      await p.locator('#obPickBox .pick-item .row-main').allInnerTexts(),
      ['翡翠湖1号北楼', '翡翠湖2号北楼', '翡翠湖10号北楼', '翡翠湖11号北楼']
    );
    await p.locator('#obPickBox .pick-item').first().click();
    await p.waitForSelector('#obPickBox .pick-item >> text=1001');
    assert.deepEqual(
      await p.locator('#obPickBox .pick-item .row-main').allInnerTexts(),
      ['101', '201', '1001']
    );
    await p.click('#obPickBox .pick-back');
    await p.click('#obHxCampusSeg [data-value="xc"]');
    await p.click('#obHxSubmit');
    await p.waitForSelector('#obHxNext');
    assert.match(await p.innerText('#page-obhuixin .ob-bound-card'), /20261234/);
    await shot(p, 'ob-huixin-bound');

    // Step 3: 信息门户（学号应自动从慧新易校预填）
    await p.click('#obHxNext');
    await p.waitForSelector('#page-obportal.active');
    assert.equal(await p.inputValue('#obPtUser'), '20261234');
    await p.evaluate(() => {
      WebVpn.ensureLogin = async ({ credentials }) => {
        Store.updateSettings({ webvpnUser: credentials.user, webvpnPwd: credentials.pwd });
        return true;
      };
      WebVpn.E5.meta = async () => ({semesters:[{id:123,startDate:'2020-01-01',endDate:'2099-12-31'}]});
      WebVpn.E5.courseTable = async id => { window.syncedSemester = id; return {scheduleList:[]}; };
      WebVpn.E5.exams = async () => ([]);
    });
    await p.fill('#obPtPwd', 'portalpass');
    await p.click('#obPtSubmit');
    await p.waitForSelector('#obPtNext');
    await p.waitForFunction(()=>window.syncedSemester===123);
    assert.match(await p.innerText('#page-obportal .ob-bound-card'), /20261234/);
    await shot(p, 'ob-portal-bound');

    // Step 4: 雨课堂（切短信登录 + 开启自动签到）
    await p.click('#obPtNext');
    await p.waitForSelector('#page-obykt.active');
    await p.click('#obYktAutoSw');
    assert.equal(await p.evaluate(() => YKT.getPrefs().autoCheckin), true);
    await p.click('#obYktSeg [data-value="sms"]');
    await p.evaluate(() => {
      YKT.runTencentCaptcha = async () => ({ ticket: 't', randstr: 'r' });
      YKT.sendSmsCode = async () => true;
      YKT.loginBySms = async (phone, code, srv) => YKT.saveSession({
        user_id: '88001', name: '张同学', school: '合肥工业大学', server: srv, cookie: 'sessionid=mock'
      });
    });
    await p.fill('#obYktPhone', '13800138000');
    await p.click('#obYktSendSms');
    await p.fill('#obYktCode', '123456');
    await p.click('#obYktSmsGo');
    await p.waitForSelector('#obYktNext');
    assert.match(await p.innerText('#page-obykt .ob-bound-card'), /张同学/);
    await shot(p, 'ob-ykt-bound');

    // Step 5: 超星学习通（自动预填手机号 + 密码登录 + 自动同步开关）
    await p.click('#obYktNext');
    await p.waitForSelector('#page-obcx.active');
    await p.click('#obCxAutoSw');
    assert.equal(await p.evaluate(() => CX.getPrefs().autoSyncTasks), false);
    await p.click('#obCxAutoSw');
    assert.equal(await p.evaluate(() => CX.getPrefs().autoSyncTasks), true);
    await p.click('#obCxSeg [data-value="pwd"]');
    assert.equal(await p.inputValue('#obCxPhone'), '13800138000');
    await p.evaluate(() => {
      CX.loginWithPassword = async (phone) => CX.saveSession({
        uid: '40280001', name: '林同学', school: '合肥工业大学', cookie: 'UID=40280001; vc3=mock'
      });
      CX.getCourses = async () => [];
    });
    await p.fill('#obCxPwd', 'CxPass123');
    await p.click('#obCxPwdGo');
    await p.waitForSelector('#obCxNext');
    assert.match(await p.innerText('#page-obcx .ob-bound-card'), /林同学/);
    await shot(p, 'ob-cx-bound');

    // Step 6: 生活服务（笑联登录 + 手机号一键同步到浴室）
    await p.click('#obCxNext');
    await p.waitForSelector('#page-oblife.active');
    assert.equal(await p.inputValue('#obXlMobile'), '13800138000');
    await p.evaluate(() => {
      Xiaolian.login = async (mobile) => {
        const auth = { token: 'xl-tok', refresh: 'xl-ref', ts: Date.now(), mobile, name: '笑联同学' };
        Xiaolian.saveAuth(auth);
        return auth;
      };
    });
    await p.fill('#obXlPwd', 'XlPass123');
    await p.click('#obXlSubmit');
    await p.waitForSelector('#obXlLogout');
    assert.equal(await p.inputValue('#obWasherPhone'), '13800138000');
    await p.click('#obCopyPhone');
    assert.equal(await p.inputValue('#obBathPhone'), '13800138000');
    await p.click('#obLifeSave');

    // Step 7: 完成页（5/5 配置汇总 + 外观速配 + 进入首页）
    await p.waitForSelector('#page-obdone.active');
    assert.match(await p.innerText('.ob-done-count'), /5 \/ 5/);
    await p.click('[data-ob-accent="jade"]');
    assert.equal(await p.getAttribute('html', 'data-accent'), 'jade');
    await shot(p, 'ob-done');
    await p.click('#obEnterApp');
    await p.waitForSelector('#page-home.active');
    assert.equal(await p.isVisible('#tabbar'), true);
    assert.equal(await p.evaluate(() => Store.state.settings.onboardingDone), true);

    // Reload stays on Home (never forces onboarding again)
    await p.reload();
    await p.waitForSelector('#page-home.active');

    // Re-entry from Me -> 账号配置向导 & back navigation
    await p.click('[data-tab="me"]');
    assert.match(await p.innerText('#meCx'), /林同学/);
    assert.match(await p.innerText('#meGuide'), /5 \/ 5 已配置/);
    await p.click('#meGuide');
    await p.waitForSelector('#page-onboarding.active');
    assert.equal((await p.innerText('#navObSkip')).trim(), '返回首页');
    assert.equal(await p.locator('#navBack').count(), 1);
    await p.click('#navBack');
    await p.waitForSelector('#page-me.active');

    await p.click('#meSettings');
    assert.equal(await p.locator('#setGuide,#meAppearance,#meQuickbar').count(),0);
    await p.click('#navBack');
    await p.click('#meGuide');
    await p.waitForSelector('#page-onboarding.active');
    await p.click('#navObSkip');
    await p.waitForSelector('#page-home.active');

    // Layout & zero overflow checks across 320px large-text compact & 1152px desktop wide
    for (const [w, h, theme] of [[320, 680, 'light'], [1152, 820, 'dark']]) {
      await p.setViewportSize({ width: w, height: h });
      await p.emulateMedia({ colorScheme: theme });
      if (w === 320) {
        await p.evaluate(() => { Store.updateSettings({ textSize: 'larger', density: 'compact' }); Appearance.apply(); });
      } else {
        await p.evaluate(() => { Store.updateSettings({ textSize: 'normal', density: 'normal' }); Appearance.apply(); });
      }
      for (const tab of ['onboarding', 'obhuixin', 'obportal', 'obykt', 'obcx', 'oblife', 'obdone']) {
        await p.goto(url + '?ov=' + tab + '#' + tab);
        await p.waitForTimeout(80);
        const overflow = await p.evaluate(() => {
          const nodes = document.querySelectorAll('.page.active, .page.active :is(.card,.group,.seg,.seg-item,.campus-banner,.btn,.menu-row,.style-line,.ob-campus-grid,.ob-row-2,.ob-rail)');
          return [...nodes].filter(el => el.scrollWidth > el.clientWidth + 2).map(el => el.id || el.className);
        });
        assert.deepEqual(overflow, [], `Overflow on ${tab} @${w}px: ${JSON.stringify(overflow)}`);
      }
      if (w === 1152) await shot(p, 'ob-desktop-dark');
    }
    await p.close();

    // 2. Skip flow on brand-new install
    const pSkip = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
    pSkip.on('pageerror', e => errors.push(e.stack));
    await pSkip.route(/^https?:/, r => r.abort());
    await pSkip.goto(url);
    await pSkip.waitForSelector('#page-onboarding.active');
    await pSkip.click('#navObSkip');
    await pSkip.waitForSelector('#page-home.active');
    await pSkip.reload();
    await pSkip.waitForSelector('#page-home.active');
    await pSkip.close();

    // 3. Upgraded existing user (legacy hfutbox-v1 without onboardingDone) bypasses onboarding
    const pUpg = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
    pUpg.on('pageerror', e => errors.push(e.stack));
    await pUpg.route(/^https?:/, r => r.abort());
    await pUpg.addInitScript(() => {
      localStorage.setItem('hfutbox-v1', JSON.stringify({ version: 2, settings: { mode: 'demo' } }));
    });
    await pUpg.goto(url);
    await pUpg.waitForSelector('#page-home.active');
    await pUpg.close();

    assert.deepEqual(errors, []);
    console.log('ALL ONBOARDING REGRESSION CHECKS PASSED');
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e, errors);
  process.exitCode = 1;
});
