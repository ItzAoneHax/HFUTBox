// node tools/campus-regression.cjs (Playwright + Edge). No external requests or real accounts.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const root = path.resolve(__dirname,'..');
const url = pathToFileURL(path.join(root,'index.html')).href;
const out = process.env.HX_SHOTS;
const errors = [];
(async () => {
  const browser = await chromium.launch({channel:process.env.HX_BROWSER || 'msedge'});
  try {
    async function page(w,h,theme = 'light') {
      const p = await browser.newPage({viewport:{width:w,height:h},colorScheme:theme});
      p.setDefaultTimeout(3200);
      p.on('pageerror', e => errors.push(p.url() + ' ' + e.stack));
      await p.route(/^https?:/, r => r.abort());
      return p;
    }
    async function shot(p,name) {
      if (!out) return;
      await p.waitForTimeout(340);
      await p.screenshot({path:path.join(out,name + '.png')});
    }
    const tabs = [...fs.readFileSync(path.join(root,'js/app.js'),'utf8').split('const NAV = {')[1].split('};')[0].matchAll(/(\w+): \{ title:/g)].map(m=>m[1]);
    assert(tabs.length >= 33);
    for (const [w,h,theme] of [[320,640,'light'],[412,875,'dark'],[1152,720,'light']]) {
      const p = await page(w,h,theme);
      for (const tab of tabs) {
        await p.goto(url+'?test='+tab+'#'+tab);
        await p.waitForTimeout(38);
        const bad = await p.evaluate(tab=>{
          const active = document.querySelector('.page.active');
          if (!active || active.id !== 'page-'+tab || !active.innerText.trim()) return ['missing page'];
          const els = [active,...active.querySelectorAll('.group,.card,.svc-grid,.seg,.ios-input,.info-row')];
          return els.filter(el => el.scrollWidth > el.clientWidth+2).map(el=>el.className);
        },tab);
        if (bad.length) errors.push([w,tab,bad]);
      }
      console.log(w,theme,tabs.length,'routes');
      await p.close();
    }
    const p = await page(390,844);
    await p.goto(url + '#home');
    const click = sel => p.locator(sel).first().click();
    const fill = (sel,v) => p.fill(sel,v);
    const home = () => click('[data-tab=home]');
    const back = () => click('#navBack');
    const close = async () => { await p.keyboard.press('Escape'); await p.waitForTimeout(350); };
    await shot(p,'home');
    await click('#navSearch');
    await fill('#srInput','电');
    await click('#srLocal [data-act=elec]');
    await shot(p,'unbound');
    await back();
    assert.equal(await p.inputValue('#srInput'),'电');
    await fill('#srInput','<img src=x>');
    await p.press('#srInput','Enter');
    await fill('#srInput','');
    assert.equal(await p.locator('#srHist img').count(),0);
    await back();
    await click('#page-home [data-act=services]');
    await click('#pinEdit');
    await click('.pin-row[data-act=lib]');
    await close();
    await back();
    assert.equal(await p.locator('#page-home [data-act=lib]').count(),1);
    await click('#newEvent');
    await fill('#evTitle','课程设计 <作业>');
    await shot(p,'event');
    await click('#evSave');
    await p.waitForTimeout(350);
    await click('#allAgenda');
    assert.match(await p.innerText('#page-agenda'),/课程设计 <作业>/);
    await click('#agNext');
    assert.equal(await p.locator('.agenda-line').count(),0);
    await click('#agToday');
    await click('.agenda-line');
    await fill('#evTitle','更新日程');
    await click('#evSave');
    await p.reload();
    await click('#allAgenda');
    assert.match(await p.innerText('#page-agenda'),/更新日程/);
    await shot(p,'agenda');
    await home();
    await click('[data-tab=me]');
    await click('#meLook');
    await click('#setTheme [data-value=dark]');
    await back();
    await click('#meSettings');
    await click('#meBudget');
    await fill('#inBudget','80');
    await click('#saveBudget');
    await home();
    await click('#page-home [data-act=services]');
    await click('#pinEdit');
    await click('[data-value=quickbar]');
    await click('#qbList [data-k=washer]');
    await close();
    assert.deepEqual(await p.evaluate(()=>Store.state.settings.quickbar),['washer']);
    await shot(p,'prefs');
    await home();
    assert.equal(await p.locator('#page-home [data-act=washer]').count(),0);
    await click('#page-home [data-act=elec]');
    await click('#obManual');
    await fill('#inReading','100');
    await click('#saveReading');
    await p.waitForTimeout(350);
    await p.evaluate(()=>{
      const d=fmtDate(new Date());
      Store.addReading('ac',80,addDays(d,-3));
      Store.addReading('ac',85,addDays(d,-2));
      Store.addReading('ac',95,addDays(d,-1));
    });
    await p.reload();
    await click('#page-home [data-act=elec]');
    await shot(p,'power');
    assert.equal(await p.getAttribute('html','data-theme'),'dark');
    assert.equal(await p.evaluate(()=>Store.today().ac),5);
    await click('[data-goto=trend]');
    await click('#trendRange [data-value="30"]');
    await p.setViewportSize({width:340,height:720});
    await shot(p,'trends');
    assert.equal(await p.evaluate(()=>Math.round(document.querySelector('#trendChart').clientWidth * devicePixelRatio)),await p.evaluate(()=>document.querySelector('#trendChart').width));
    await back();
    await click('[data-goto=records]');
    const [download] = await Promise.all([p.waitForEvent('download'),click('#navExport')]);
    assert.match(fs.readFileSync(await download.path(),'utf8'),/空调用电/);
    await home();
    await click('[data-tab=washer]');
    await click('#fsScanUse');
    await close();
    await home();
    await click('#page-home [data-act=services]');
    await click('#page-services [data-act=portal]');
    await click('#wvSetPwd');
    await close();
    assert.equal(await p.evaluate(async()=>{
      const promise=WebVpn.hooks.passwordPrompt();
      HXBack();
      return await promise;
    }),null);
    await p.close();
    const tt = await page(390,844);
    const seed = fs.readFileSync(path.join(root,'tools/tt_seed_test.html'),'utf8').split('<script>')[1].split('location.href')[0];
    await tt.clock.setFixedTime(new Date(2026,8,14,7,30));
    await tt.addInitScript({content:seed});
    await tt.goto(url+'#timetable');
    await tt.waitForSelector('.tt-grid');
    await shot(tt,'week');
    assert.equal(await tt.locator('.tt-grid > .tt-block').count(),3);
    await tt.click('#ttNext');
    await tt.click('#ttToday');
    await tt.waitForTimeout(420);
    assert.equal(await tt.locator('.tt-grid').count(),1);
    await tt.click('[data-tab=home]');
    assert.match(await tt.innerText('.campus-event.leading'),/马克思主义基本原理/);
    await tt.click('#page-home [data-act=services]');
    await tt.click('#page-services [data-act=exams]');
    await tt.waitForSelector('.exam-line');
    await tt.click('.exam-line');
    assert.match(await tt.innerText('#page-agenda'),/高等数学/);
    await tt.click('[data-tab=home]');
    await tt.evaluate(()=>{
      WebVpn.E5.gradeSemesters = async()=>({dataId:1,semesters:[{id:1,nameZh:'示例学期'}]});
      WebVpn.E5.gradeSheet = async()=>({
        list:[{name:'英语',grade:'78',credit:3,code:'ENG'},{name:'数学',grade:'92',credit:4,code:'MATH'}],
        stat:{count:2,credits:7}
      });
    });
    await tt.click('#page-home [data-act=grades]');
    await tt.selectOption('#gradeOrder','grade');
    assert.match(await tt.locator('#gdBody [data-i]').first().innerText(),/数学/);
    await tt.fill('#gradeQuery','eng');
    assert.equal(await tt.locator('#gdBody [data-i]').count(),1);
    await tt.click('#gdBody [data-i]');
    assert.equal(await tt.innerText('.sheet-title'),'英语');
    await tt.close();

    // Date headers, moved classes and timed overlays must stay in the same columns on resize.
    const week = await page(320,740,'dark');
    await week.clock.setFixedTime(new Date(2026,8,16,10,48));
    await week.addInitScript({content:seed});
    await week.goto(url+'#home');
    await week.waitForSelector('#page-home.active');
    await week.evaluate(()=>{
      Store.updateSettings({density:'compact',textSize:'larger'});
      Appearance.apply();
      const [first] = JSON.parse(localStorage.getItem('portal.e5.table.99')).scheduleList;
      localStorage.setItem('portal.tt.notes.v1',JSON.stringify({
        lesson:{11:'课程分组介绍与实验报告'},
        adjust:{moves:[{...first,newDate:'2026-09-15',newStart:800,newEnd:940,room:'翠一教109'}]},
        events:[{id:1,date:'2026-09-17',start:800,end:810,title:'社团例会'}]
      }));
      HXOpenTab('timetable');
    });
    await week.waitForSelector('.tt-moved .tt-mv');
    await week.evaluate(()=>document.fonts.ready);
    for (const width of [320,540,960,1280]) {
      await week.setViewportSize({width,height:740});
      const ok = await week.evaluate(()=>{
        const rect = el=>el.getBoundingClientRect();
        const days = [...document.querySelectorAll('.tt-day')].map(rect);
        const center = r=>r.x+r.width/2;
        const aligned = (sel,i)=>Math.abs(center(rect(document.querySelector(sel)))-center(days[i]))<1;
        const fits = [...document.querySelectorAll('.tt-block b,.tt-block span')].every(el=>{
          const r = rect(el), card = rect(el.parentElement);
          return !r.height || (r.top>=card.top && r.bottom<=card.bottom);
        });
        return fits && aligned('.tt-moved',1) && aligned('.tt-event',3) && aligned('.tt-exam',5) &&
          aligned('.tt-slot.today',2) && Math.abs(center(rect(document.querySelector('.tt-clock')))-days[2].left)<1;
      });
      assert(ok,'timetable alignment and text at '+width);
    }
    await week.click('#ttNext');
    await week.waitForSelector('.tt-holband');
    await week.waitForSelector('.tt-slide',{state:'detached'});
    assert(await week.evaluate(()=>{
      const band = document.querySelector('.tt-holband').getBoundingClientRect();
      const days = document.querySelectorAll('.tt-head .tt-day.hol');
      return days.length===3 && Math.abs(band.left-days[0].getBoundingClientRect().left)<1 &&
        Math.abs(band.right-days[2].getBoundingClientRect().right)<1;
    }));
    await week.close();
    // Simulate server responses only. Exercise failed binding before a successful one.
    const bound = await page(360,780);
    await bound.goto(url + '#home');
    await bound.evaluate(() => {
      window.calls = {login:0,pay:0};
      HuiXin.login = async () => { calls.login++; return 'fixture'; };
      HuiXin.queryXuancheng = async () => ({ok:false,text:'宿舍不存在'});
      HuiXin.cardInfo = async () => ({data:{card:[{db_balance:9850}]}});
      HuiXin.feeitemQuery = async () => ({map:{data:{balance:12.34}}});
      HuiXin.payStep1 = async () => { calls.pay++; throw Error('No transactions allowed'); };
    });
    await bound.click('#hmBind');
    await bound.fill('#accSid','10001');
    await bound.fill('#accPwd','fixture');
    await bound.click('#campusSeg [data-value=xc]');
    await bound.fill('#xcRoom','101');
    await bound.click('#accLogin');
    await bound.waitForFunction(()=>document.querySelector('#accMsg')?.innerText.includes('宿舍不存在'));
    assert.equal(await bound.evaluate(()=>Store.state.real.studentId),'');
    await bound.evaluate(()=>{
      HuiXin.queryXuancheng = async (a,b,c,m) => ({ok:true,yuan:m === 'light'?45.24:65.72,payload:{m}});
      Store.updateSettings({washerPhone:'13000000000'});
    });
    await bound.click('#accLogin');
    await bound.waitForSelector('.meter-card[data-meter=light]');
    await shot(bound,'realOverview');
    await bound.click('.meter-card[data-meter=light]');
    await bound.fill('#customAmt','1.234');
    await bound.click('#payBtn');
    assert.equal(await bound.locator('#doRealPay').count(),0);
    await bound.fill('#customAmt','21.11');
    await bound.click('#payBtn');
    await bound.waitForSelector('#doRealPay');
    await bound.keyboard.press('Escape');
    await bound.click('[data-tab=home]');
    await bound.waitForFunction(()=>document.querySelector('.wallet-money')?.textContent.includes('98.50'));
    await shot(bound,'bound');
    await bound.click('#maskBalance');
    assert(!/98.50|110.96|12.34/.test(await bound.innerText('#page-home')));
    await bound.click('#page-home [data-act=washer]');
    await bound.waitForFunction(()=>document.querySelector('.sh-balance')?.textContent.includes('12.34'));
    await shot(bound,'washerBound');
    await bound.click('[data-tab=me]');
    await bound.click('#meUnbind');
    await bound.click('#confirmAction');
    assert.equal(await bound.evaluate(()=>Store.state.settings.mode),'demo');
    assert.deepEqual(await bound.evaluate(()=>calls),{pay:0,login:1});
    await bound.close();

    if (errors.length) throw Error(JSON.stringify(errors));
    console.log('Interactions passed');
  } finally {await browser.close();}
})().catch(e=>{console.error(e,errors);process.exitCode=1;});
