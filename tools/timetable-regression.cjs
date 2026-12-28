const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const url = pathToFileURL(path.resolve(__dirname,'../index.html')).href;
const seed = fs.readFileSync(path.join(__dirname,'tt_seed_test.html'),'utf8').split('<script>')[1].split('location.href')[0];

// Local fixture. Two meetings of one course, a laboratory, a late event and a three-way conflict.
function semester() {
  const table = JSON.parse(localStorage.getItem('portal.e5.table.99'));
  const units = [[800,845],[855,940],[1000,1045],[1055,1140],[1400,1445],[1455,1540],[1600,1645],[1655,1740],[1900,1945],[1955,2040]];
  table.units = units.map(([startTime,endTime],i)=>({indexNo:i+1,startTime,endTime}));
  const course = (lessonId,d,startTime,endTime,customPlace)=>({
    lessonId,weekday:d,weekIndex:2,date:'2026-09-'+(13+d),startTime,endTime,customPlace
  });
  Object.assign(table.lessonMap,{
    14:{courseName:'模拟电子技术实验',teachers:['杨老师']},
    15:{courseName:'离散数学',teachers:['赵老师']},
    16:{courseName:'大学物理',teachers:['陈老师']},
    17:{courseName:'体育'}
  });
  table.scheduleList.push(course(11,1,1400,1540,'西二教 203'),course(14,2,1320,1645,'实验中心 A302'),
    course(15,3,800,940,'翠七教 301'),course(16,3,1400,1540,'西二教 105'),
    course(17,4,1600,1740,'田径场'),course(15,5,800,940,'翠七教 301'));
  localStorage.setItem('portal.e5.table.99',JSON.stringify(table));
  localStorage.setItem('portal.e5.exams',JSON.stringify({ts:Date.now(),list:[
    {name:'概率论',time:'2026-09-17 09:00~11:00',room:'阶梯教室 2'},
    {name:'电路分析',time:'2026-09-18 08:30~09:30',room:'翠三教 205'}
  ]}));
  localStorage.setItem('portal.tt.notes.v1',JSON.stringify({lesson:{16:'带实验报告'},events:[
    {id:'lunch',date:'2026-09-16',start:1200,end:1240,title:'小组讨论',note:'图书馆二楼'},
    {id:'night',date:'2026-09-16',start:2115,end:2215,title:'社团排练'},
    {id:'clash',date:'2026-09-18',start:830,end:900,title:'答辩'},
    {id:'early',date:'2026-09-20',start:645,end:720,title:'晨跑'}
  ]}));
}

(async()=>{
  const browser = await chromium.launch({channel:process.env.HX_BROWSER || 'msedge'});
  try {
    const p=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
    const errors=[];
    p.on('pageerror',e=>errors.push(e.stack));
    p.setDefaultTimeout(4000);
    await p.route(/^https?:/,r=>r.abort());
    await p.clock.setFixedTime(new Date(2026,8,16,9,48));
    await p.addInitScript({content:seed+`\n(${semester.toString()})();`});
    await p.goto(url+'#timetable');
    await p.waitForSelector('.tt-lead .tt-entry');
    await p.evaluate(()=>document.fonts.ready);
    const shot=async name=>{
      if (!process.env.HX_SHOTS) return;
      await p.mouse.move(1,1);
      await p.waitForTimeout(360);
      await p.screenshot({path:path.join(process.env.HX_SHOTS,'tt-'+name+'.png')});
    };
    const click=s=>p.locator(s).first().click();
    const close=async()=>{await p.keyboard.press('Escape');await p.waitForSelector('.sheet',{state:'detached'});};
    const notes=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('portal.tt.notes.v1')));
    const date=d=>click(`.tt-day[data-date="2026-09-${d}"]`);
    await shot('week');
    await click('#navFit');
    await shot('fit');
    assert(await p.evaluate(()=>document.querySelector('.tt-grid').getBoundingClientRect().bottom<=
      document.getElementById('tabbar').getBoundingClientRect().top));
    await click('#navFit');
    assert.match(await p.innerText('.tt-lead'),/12 分钟后/);
    assert.equal(await p.locator('.tt-grid .tt-block').filter({hasText:'模拟电子技术实验'}).count(),1);
    assert(await p.evaluate(()=>{
      const get=s=>document.querySelector(s).getBoundingClientRect();
      return get('.tt-slot[data-start="645"]').bottom===get('.tt-slot[data-start="800"]').top &&
        get('.tt-slot[data-start="1200"]').bottom<=get('.tt-slot[data-start="1400"]').top &&
        get('.tt-slot[data-start="2115"]').top>=get('.tt-slot[data-start="1955"]').bottom;
    }));
    await click('.tt-lead .tt-entry');
    assert.match(await p.innerText('.sheet'),/10:00 – 11:40/);
    await close();
    await date(16);
    await click('.tt-free summary');
    assert.deepEqual(await p.locator('.tt-free button').evaluateAll(bs=>bs.map(b=>[b.dataset.from,b.dataset.until])),
      [['1240','1400'],['1540','2040']]);
    await shot('day');
    await click('.tt-free button');
    assert.equal(await p.inputValue('#evDate'),'2026-09-16');
    assert.match(await p.innerText('#evEndSel'),/12:40.*14:00/s);
    await p.fill('#evTitle','自习');
    await click('#evSave');
    assert.equal((await notes()).events.at(-1).end,1400);
    assert.equal(await p.locator('[data-from="1240"]').count(),0);
    await date(18);
    assert.equal(await p.locator('.tt-panel .tt-entry strong').count(),3);
    await click('#ttMode');
    await click('.tt-bundle');
    assert.equal(await p.locator('.sheet .tt-entry').count(),3);
    await click('.sheet .tt-entry:has-text("电路分析")');
    assert.match(await p.innerText('#nbCopyExam'),/翠三教/);
    await close();
    await date(14);
    await click('.tt-panel .tt-entry');
    await click('#nbStop');
    assert.equal(await p.locator('.tt-stop').count(),1);
    await click('.tt-panel .tt-entry');
    await click('#nbUndoStop');
    await click('.tt-panel .tt-entry');
    await click('#nbMove');
    await p.fill('#mvRoom','主楼 301');
    await click('#mvSave');
    assert.match(await p.innerText('.tt-panel'),/主楼 301/);
    await click('.tt-panel .tt-entry');
    await click('#nbUndoMove');
    assert.equal((await notes()).adjust.moves.length,0);
    await click('.tt-panel .tt-entry');
    await click('#nbMove');
    assert.equal(await p.locator('#mvWheel .tp-col').last().locator('.tp-opt').count(),9);
    await p.evaluate(()=>{
      document.querySelector('#mvWheel .tp-col').scrollTop=10*40;
      document.querySelector('#mvSave').click();
    });
    assert.equal((await notes()).adjust.moves.length,0);
    assert.match(await p.innerText('#toast'),/概率论/);
    await click('#mvSave');
    assert.equal((await notes()).adjust.moves[0].newDate,'2026-09-17');
    await click('#ttAdjust');
    await p.waitForSelector('#dpNotice');
    await close();
    await click('#ttWeekBtn');
    await p.waitForSelector('.sheet.show');
    if (process.env.HX_SHOTS) await p.waitForSelector('.toast.show',{state:'hidden'});
    await shot('picker');
    await click('[data-week="12"]');
    assert.match(await p.innerText('#ttWeekBtn'),/12/);
    await click('#ttToday');
    assert.equal(await p.getAttribute('.tt-day[aria-pressed=true]','data-date'),'2026-09-16');
    await p.setViewportSize({width:1440,height:940});
    await p.waitForSelector('.tt-grid');
    await click('#navFit');
    await p.waitForSelector('.toast.show',{state:'hidden'});
    await shot('desktop');
    await click('#navFit');
    await p.evaluate(()=>document.getElementById('pages').scrollTop=320);
    assert(await p.evaluate(()=>Math.abs(document.querySelector('.tt-head').getBoundingClientRect().top-
      document.getElementById('pages').getBoundingClientRect().top)<1));
    await click('#navFit');
    await p.reload();
    await p.waitForSelector('.tt-workspace.fit');
    assert.equal(await p.getAttribute('#navFit','aria-pressed'),'true');
    await p.clock.setFixedTime(new Date(2026,8,21,8,30));
    await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    assert.match(await p.innerText('#ttWeekBtn'),/第 3 周/);
    assert.equal(await p.getAttribute('.tt-day[aria-pressed=true]','data-date'),'2026-09-21');

    const offline = await browser.newPage({viewport:{width:320,height:690},colorScheme:'dark'});
    offline.setDefaultTimeout(3500);
    offline.on('pageerror',e=>errors.push(e.stack));
    await offline.route(/^https?:/,r=>r.abort());
    await offline.clock.setFixedTime(new Date(2026,8,16,11,48));
    await offline.addInitScript({content:seed+`\n(${semester.toString()})();`});
    await offline.goto(url+'#settings');
    await offline.waitForSelector('#page-settings.active');
    await offline.evaluate(()=>{
      Store.updateSettings({density:'compact',textSize:'larger'});
      Appearance.apply();
      const key='portal.e5.table.99';
      localStorage.setItem(key,JSON.stringify({...JSON.parse(localStorage.getItem(key)),scheduleList:[],units:[]}));
      HXOpenTab('timetable');
    });
    await offline.waitForSelector('#ttRetry');
    assert.match(await offline.innerText('.tt-lead'),/小组讨论/);
    assert.equal(await offline.locator('.tt-grid .tt-exam').count(),2);
    await offline.click('.tt-day.today');
    assert.match(await offline.innerText('.tt-panel'),/社团排练/);
    assert(await offline.evaluate(()=>document.getElementById('page-timetable').scrollWidth<=innerWidth));
    await offline.click('#ttSemBtn');
    await offline.click('.pk-item:last-child');
    await offline.waitForSelector('#ttOtherSem');
    assert.equal(await offline.locator('.tt-grid').count(),0);
    await offline.click('#ttOtherSem');
    await offline.click('.pk-item:first-child');
    await offline.waitForSelector('.tt-panel .tt-entry');
    await offline.click('#ttMode');
    await offline.waitForSelector('.tt-grid .tt-event');
    if (process.env.HX_SHOTS) await offline.screenshot({path:path.join(process.env.HX_SHOTS,'tt-offline.png')});
    assert.deepEqual(errors,[]);
    console.log('Timetable views, time gaps, conflicts, room changes, moves, rollover and offline recovery passed');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
