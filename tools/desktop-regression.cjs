// WebView2 messages are simulated here. windows/test.ps1 runs the actual host.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

async function checkRainAvatars(p) {
  const referrers = [];
  await p.route('https://avatar.test/**', route => {
    const req = route.request();
    if (req.headers().referer) referrers.push(req.headers().referer);
    if (req.headers().referer || req.url().endsWith('/missing')) return route.fulfill({status:403});
    return route.fulfill({path:path.resolve(__dirname,'../favicon.png')});
  });
  await p.evaluate(() => {
    YKT.getOnLesson = async () => [];
    YKT.saveSession({user_id:'11',name:'林同学',cookie:'fixture',avatar:'https://avatar.test/missing'});
    YKT.saveSession({user_id:'22',name:'陈同学',cookie:'fixture',avatar:'https://avatar.test/photo'});
    HXOpenTab('ykt');
  });
  const card = '#yktAccBtn .ykt-acc-avatar';
  await p.waitForFunction(s => document.querySelector(s+' img')?.naturalWidth > 0, card);
  await p.click('#yktAccBtn');
  await p.waitForFunction(() => document.querySelector('[data-sw="22"] .ykt-acc-mini img')?.naturalWidth > 0);
  assert.equal(await p.innerText('[data-sw="11"] .ykt-acc-mini'),'林');
  assert.equal(await p.locator('[data-sw="11"] img').count(),0);
  const failed = p.waitForResponse(r => r.url()==='https://avatar.test/missing' && r.status()===403);
  await p.click('[data-sw="11"]');
  await failed;
  await p.waitForSelector('#yktAccBtn .ykt-acc-avatar:text-is("林")');
  assert.equal(await p.locator(card+' img').count(),0);
  assert.deepEqual(referrers,[]);
}

async function checkPortal(p) {
  const image = 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
  const logins = [];
  let images = 0, resume;
  const paused = new Promise(resolve => { resume = resolve; });
  await p.route('**/webvpn_proxy', async route => {
    const req = route.request().postDataJSON();
    if (req.action === 'captcha') {
      const id = ++images;
      if (id === 2) {
        await paused;
        return route.fulfill({json:{error:'模拟取图失败'}});
      }
      return route.fulfill({json:{execution:'same',challenge:'image'+id,captcha:image,
        ocr:id===5 ? '2468' : undefined}});
    }
    if (req.action === 'login') {
      logins.push([req.challenge,req.capcha]);
      return route.fulfill({json:logins.length === 1 ? {ok:false,error:'模拟认证未通过'} : {ok:true}});
    }
    return route.fulfill({json:{status:200,body:JSON.stringify({success:logins.length===2,username:'fixture'})}});
  });
  await p.evaluate(()=>HXOpenTab('portal'));
  await p.waitForSelector('#vpnStatus:text-is("未登录")');
  async function start(manual = true) {
    await p.click('#wvSetPwd');
    await p.fill('#wvUser','fixture');
    await p.fill('#wvPwd','fixture');
    await p.click('#wvSave');
    if (manual) await p.waitForSelector('#wvCapCode:enabled');
  }
  await start();
  await p.fill('#wvCapCode','old');
  await p.click('#wvCapRefresh');
  assert(await p.isDisabled('#wvCapRefresh'));
  assert(await p.isDisabled('#wvCapGo'));
  assert.equal(await p.inputValue('#wvCapCode'),'');
  resume();
  await p.waitForSelector('#wvCapRefresh:enabled');
  assert(await p.isDisabled('#wvCapGo'));
  assert.match(await p.innerText('#wvCapHint'),/模拟取图失败/);
  await p.click('#wvCapRefresh');
  await p.fill('#wvCapCode',' Ａ１b2 ');
  await p.press('#wvCapCode','Enter');
  await p.waitForSelector('#vpnStatus:text-is("模拟认证未通过")');
  assert.equal(images,3);
  assert.deepEqual(logins,[['image3','A1b2']]);
  assert(!await p.evaluate(()=>Store.state.settings.webvpnPwd));
  await start();
  await p.keyboard.press('Escape');
  await p.waitForSelector('#vpnStatus:text-is("已取消登录")');
  assert.equal(logins.length,1);
  await start(false);
  await p.waitForSelector('#vpnStatus:text-is("已登录")');
  assert.deepEqual(logins.slice(1),[['image5','2468']]);
  assert.equal(await p.locator('#wvCapCode').count(),0);
  assert.equal(await p.evaluate(()=>Store.state.settings.webvpnUser),'fixture');
  await p.unroute('**/webvpn_proxy');
}

async function checkLayout(p) {
  await p.evaluate(()=>{
    Store.updateSettings({theme:'dark',accent:'jade',textSize:'larger',quickbar:['overview','bills','messages']});
    Appearance.apply();
  });
  assert.equal(await p.evaluate(()=>calls.at(-1)), 'dark:#0D1918');
  await p.reload();
  await p.waitForSelector('#page-home.active');
  await p.evaluate(()=>document.fonts.ready);
  for (const [width,height] of [[480,279],[536,266],[758,391],[950,499],[1050,550],[1366,730],[1920,1044]]) {
    await p.setViewportSize({width,height});
    const result=await p.evaluate(()=>{
      const rect=s=>document.querySelector(s).getBoundingClientRect();
      const nav=rect('#navbar'), pages=rect('#pages'), rail=rect('#tabbar');
      const main=rect('.campus-main'), day=rect('.day-column');
      const bad=[...document.querySelectorAll('.tab-item,.tab-item span,.campus-links,.page.active,.campus-wallet,.day-column')];
      return {
        frame:nav.left===pages.left && nav.right===pages.right && nav.bottom===pages.top &&
          rail.right===pages.left && rail.bottom===pages.bottom && innerWidth-pages.right===innerHeight-pages.bottom,
        aligned:Math.abs(main.width-rect('.campus-main .campus-scene').width)<1,
        split:main.right<day.left && main.top===day.top,
        overflow:bad.filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>n.className)
      };
    });
    assert.deepEqual(result,{frame:true,aligned:true,split:width>=758,overflow:[]},String(width));
  }
  await p.setViewportSize({width:950,height:499});
  const target=await p.locator('.home-week button').last().getAttribute('data-agenda-date');
  await p.locator('.home-week button').last().click();
  assert.equal(await p.inputValue('#agDate'),target);
  await p.click('#navBack');
  await p.click('.task-plus');
  await p.locator('.sheet.show').evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
  const dialog=await p.locator('.sheet.show').boundingBox();
  assert(Math.abs(dialog.y+dialog.height/2-499/2)<1);
  await p.keyboard.press('Escape');
  await p.waitForSelector('.sheet',{state:'detached'});
  for(const tab of ['me','settings','agenda','appearance','services','overview']) {
    await p.evaluate(t=>{Store.updateSettings({mode:'manual'}); HXOpenTab(t)},tab);
    const page=p.locator('#page-'+tab+'.active');
    await page.waitFor();
    assert(await page.evaluate(n=>n.scrollWidth<=n.clientWidth+1),tab);
  }
  await p.clock.setFixedTime(new Date(2026,8,14,8,15));
  const seed=fs.readFileSync(path.join(__dirname,'tt_seed_test.html'),'utf8').split('<script>')[1].split('location.href')[0];
  await p.addScriptTag({content:seed});
  await p.evaluate(()=>HXOpenTab('timetable'));
  await p.waitForSelector('.tt-block');
  assert(await p.evaluate(()=>{
    const rect=s=>document.querySelector(s).getBoundingClientRect();
    return rect('.tt-semester').right<=rect('.tt-bar').left && rect('.tt-bar').bottom<=rect('.tt-grid').top;
  }));
}

(async()=>{
  const browser = await chromium.launch({channel:process.env.HX_BROWSER||'msedge',headless:true});
  try {
    const p=await browser.newPage({viewport:{width:960,height:500}});
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(7000);
    await p.route(/^https?:/,r=>{
      const u=new URL(r.request().url());
      if(u.origin!=='https://hfutbox.local' || !/^\/(index\.html|favicon\.png|(js|css)\/[\w.-]+)$/.test(u.pathname)) return r.abort();
      return r.fulfill({path:path.resolve(__dirname,'..',u.pathname.slice(1))});
    });
    await p.addInitScript(()=>{
      window.HXDesktop={port:12345};
      window.calls=[];
      const bridge=window.chrome.webview=new EventTarget();
      const send=data=>bridge.dispatchEvent(new MessageEvent('message',{data}));
      bridge.postMessage=cmd=>{
        calls.push(cmd);
        if(cmd==='check') queueMicrotask(()=>send({type:'check',ok:true,hasUpdate:true,version:'99.0.0',assetUrl:'https://github.com/example.exe',assetSize:200}));
        if(cmd==='download') queueMicrotask(()=>{
          send({type:'download',state:'progress',percent:52,loaded:104,total:200});
          send({type:'download',state:'ready'});
        });
      };
    });
    await p.goto('https://hfutbox.local/index.html#home');
    await p.waitForFunction(()=>window.AppUpdater?.state.ready);
    assert.deepEqual(await p.evaluate(()=>calls.filter(x=>!/^(dark|light):#[0-9a-f]{6}$/i.test(x))),['check','download']);
    await p.evaluate(()=>HXOpenTab('settings'));
    await p.click('#meCheckUpd');
    assert.equal(await p.innerText('#updInstall'),'重启并安装');
    await p.click('#updInstall');
    assert.equal(await p.evaluate(()=>calls.at(-1)),'install');
    await p.click('#updClose');
    await p.click('#meAutoUpdSw');
    assert.equal(await p.evaluate(()=>calls.at(-1)),'cancel');
    assert.equal(await p.evaluate(()=>AppUpdater.state.ready),false);
    await p.reload();
    await p.waitForTimeout(2800);
    assert(!await p.evaluate(()=>calls.includes('check')));
    await p.evaluate(()=>HXOpenTab('settings'));
    await p.click('#meCheckUpd');
    await p.click('#updSkip');
    assert(await p.evaluate(async()=>(await AppUpdater.check('4.0.0',{silent:true})).suppressed));
    await p.evaluate(()=>HXOpenTab('home'));
    await p.keyboard.press('Control+2');
    await p.waitForSelector('#page-timetable.active');
    await p.waitForSelector('#sheetRoot .sheet',{state:'detached'});
    await p.keyboard.press('Control+k');
    await p.waitForSelector('#page-search.active');
    await checkLayout(p);
    await checkPortal(p);
    await checkRainAvatars(p);
    // Reduced-motion desktop host must preserve functional refresh spinners and allow explicit motion=on.
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await p.evaluate(() => {
      Store.bindReal({ studentId: '2023000001', password: 'x', auth: 'fixture', authTs: Date.now(), campus: 'xc', xcBuilding: '1', xcRoom: '101', cardYue: 6.19, cardPending: 3 });
      Store.updateSettings({ motion: 'system' });
      Appearance.apply();
      window.__syncWait = new Promise(res => { window.__syncDone = res; });
      HuiXin.queryXuancheng = async () => { window.__queryStarted = true; await window.__syncWait; return { ok: true, yuan: 50, payload: {} }; };
      HuiXin.cardInfo = async () => ({ data: { card: [{ db_balance: 619, unsettle_amount: 300 }] } });
      HXOpenTab('home');
    });
    await p.waitForSelector('#hmRefresh:disabled');
    await p.waitForFunction(()=>window.__queryStarted);
    const spinReduced = await p.evaluate(() => {
      const svg = document.querySelector('#hmRefresh svg');
      const cs = getComputedStyle(svg);
      return { name: cs.animationName, dur: cs.animationDuration, count: cs.animationIterationCount };
    });
    assert.deepEqual(spinReduced, { name: 'rot', dur: '0.9s', count: 'infinite' });
    // Re-rendering home while refresh is in flight must keep #hmRefresh disabled & spinning.
    await p.evaluate(() => {
      document.querySelector('#maskBalance').click();
    });
    assert(await p.isDisabled('#hmRefresh'));
    await p.evaluate(() => { window.__syncDone(); });
    await p.waitForSelector('#hmRefresh:enabled');
    await p.evaluate(() => {
      Store.updateSettings({ motion: 'on' });
      Appearance.apply();
    });
    assert.equal(await p.getAttribute('html', 'data-motion'), 'on');
    assert.equal(await p.evaluate(() => document.querySelector('meta[name=referrer]')?.content), 'no-referrer');
    // Official HTTP pages and WebVPN pages route through desktop host overlay instead of mixed-content iframe or cookieless browser.
    const msgBefore = await p.evaluate(() => calls.length);
    await p.evaluate(() => {
      HXOpenTab('lib');
    });
    await p.click('#libHome');
    await p.evaluate(() => {
      HXOpenTab('services');
    });
    await p.click('#page-services [data-act=weather]');
    const desktopMsgs = await p.evaluate(n => calls.slice(n).filter(x => x.startsWith('{')).map(x => JSON.parse(x)), msgBefore);
    assert(desktopMsgs.some(m => m.cmd === 'openOverlay' && m.webvpn === true && m.url.startsWith('https://webvpn.hfut.edu.cn/')));
    assert(desktopMsgs.some(m => m.cmd === 'openOverlay' && m.webvpn === false && m.url.startsWith('http://121.251.19.62/weather/')));
    await p.emulateMedia({ reducedMotion: 'no-preference' });
    assert.deepEqual(errors,[]);
    console.log('Desktop updates, keyboard, theme, resizing, dialogs, timetable, portal login, Rain Classroom avatars, spinners and overlays passed');
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e);process.exitCode=1; });

