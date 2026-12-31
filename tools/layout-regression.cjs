// 只用本地缓存样例与双表模拟数据。HX_SHOTS 可选。
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

(async()=>{
  const browser = await chromium.launch({channel:process.env.HX_BROWSER || 'msedge'});
  try {
    const p = await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce'});
    const errors = [];
    p.on('pageerror',e=>errors.push(e.message));
    p.setDefaultTimeout(4000);
    await p.route(/^https?:/,r=>r.abort());
    await p.clock.setFixedTime(new Date(2026,8,16,9,48));
    const seed = fs.readFileSync(path.join(__dirname,'tt_seed_test.html'),'utf8').split('<script>')[1].split('location.href')[0];
    await p.addInitScript({content:seed});
    await p.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
    const go = async t=>{
      await p.evaluate(t=>HXOpenTab(t),t);
      await p.waitForSelector('#page-'+t+'.active');
    };
    const shot = async name=>{
      await p.evaluate(()=>document.fonts.ready);
      await p.mouse.move(1,1);
      await p.waitForTimeout(180);
      const overflow = await p.evaluate(()=>[...document.querySelectorAll(
        '.page.active,.navbar-inner,.rail-services,.page.active :is(.campus-wallet,.campus-balance,.bal-cell,.wallet-head,.campus-event,.meter-card,.menu-row,.tt-toolbar,.svc-grid)'
      )].filter(n=>n.scrollWidth>n.clientWidth+2).map(n=>n.id||n.className));
      assert.deepEqual(overflow,[],name);
      if (process.env.HX_SHOTS) await p.screenshot({path:path.join(process.env.HX_SHOTS,name+'.png')});
    };
    await go('me');
    await p.evaluate(()=>{
      Store.bindReal({studentId:'20260001',campus:'xc',xcRoom:'101',xcBuilding:'1',auth:'mock',authTs:Date.now(),
        cardYue:88.50,payloads:{ac:{},light:{}}});
      Store.updateSettings({washerPhone:'13800138000',bathPhone:'13800138000'});
      HuiXin.feeitemQuery = async (a,{feeitemid})=>{
        if (feeitemid===416 && window.washerOffline) throw Error('offline');
        return {map:{data:{balance:15.20},showData:{余额:feeitemid===416?'15.20':'22.00'}}};
      };
      HuiXin.queryXuancheng = async (a,b,c,m)=>({ok:true,yuan:m==='ac'?4.50:30,payload:{m}});
      HuiXin.cardInfo = async ()=>({data:{card:[{db_balance:8850}]}});
      localStorage.setItem('portal.tt.notes.v1',JSON.stringify({events:[
        {id:'lunch',date:'2026-09-16',start:1200,end:1240,title:'小组讨论',note:'图书馆二楼'},
        {id:'pm',date:'2026-09-16',start:1400,end:1540,title:'大学物理',note:'西二教 105'},
        {id:'night',date:'2026-09-16',start:2115,end:2215,title:'社团排练'}
      ]}));
      localStorage.setItem('campus.tasks.v1',JSON.stringify([{text:'归还图书'},{text:'提交实验报告'}]));
    });
    await go('home');
    await p.waitForSelector('.bal-cell.low');
    await p.waitForSelector('#hmRefresh:enabled');
    const checkWalletTime = async (time,status='更新')=>{
      assert.equal(await p.innerText('#walletUpdated'),time+' '+status);
      assert.deepEqual((await p.innerText('.campus-wallet')).match(/\d\d:\d\d/g),[time]);
    };
    await checkWalletTime('09:48');
    await shot('home-phone');
    const spread = selector=>p.evaluate(s=>{
      const xs = [...document.querySelectorAll(s)].map(e=>e.getBoundingClientRect()[s.endsWith('i')?'left':'top']);
      return xs.length>1 ? Math.max(...xs)-Math.min(...xs) : Infinity;
    },selector);
    assert.ok(await spread('.campus-event i')<1);
    assert.ok(await spread('.balance-strip strong')<1);
    await p.evaluate(()=>{window.washerOffline=true;});
    await p.click('#hmRefresh');
    await p.waitForSelector('[data-retry=washer]:enabled');
    await checkWalletTime('09:48','部分更新');
    await p.clock.setFixedTime(new Date(2026,8,16,9,49));
    await p.evaluate(()=>{window.washerOffline=false;});
    await p.click('[data-retry=washer]');
    await p.waitForSelector('[data-retry=washer]',{state:'detached'});
    await checkWalletTime('09:49');
    const checkServiceHeader = async expected=>{
      const card = p.locator('.page.active .campus-balance');
      await card.locator('.sh-head #fsRefresh:enabled').waitFor();
      assert.equal(await card.locator('.sh-sub').innerText(),'13800138000');
      assert.equal(await card.locator('#fsRefresh small').innerText(),expected);
      assert.ok(await card.locator('.sh-head').evaluate(head=>{
        const title = head.querySelector('span').getBoundingClientRect();
        const time = head.querySelector('small').getBoundingClientRect();
        const icon = head.querySelector('button svg').getBoundingClientRect();
        return title.right < time.left && time.right < icon.left &&
          Math.abs(title.top+title.height/2-icon.top-icon.height/2)<1;
      }),'title, time and refresh icon should share a row');
    };
    for (const tab of ['washer','bath']) {
      await go(tab);
      await checkServiceHeader('09:49 更新');
      await shot(tab+'-phone');
    }
    await go('home');
    await p.setViewportSize({width:1280,height:850});
    await p.waitForSelector('.day-column .campus-wallet');
    assert.equal(await p.locator('.campus-main [data-preview]').count(),4);
    assert.equal(await p.locator('.campus-links').isVisible(),false);
    await shot('home-desktop');
    await p.click('[data-rail=services]');
    assert.equal(await p.getAttribute('[data-rail=services]','aria-current'),'page');
    assert.equal(await p.locator('#page-services .svc-item:not(:has(.serviceArt))').count(),0);
    await shot('services-desktop');
    await p.click('#pinEdit');
    await p.click('#pinList [data-k=lib]');
    await p.click('#serviceDone');
    assert.equal(await p.locator('[data-rail=lib]').count(),1);
    await p.click('[data-rail=elec]');
    await p.waitForSelector('.meter-card.low');
    assert.equal(await p.locator('.power-bars,.meter-spark').count(),0);
    await shot('power-empty');
    await go('home');
    await p.evaluate(()=>{
      Store.state.days = [11,12,14,15,16].map((day,i)=>({
        date:'2026-09-'+day, light:[1,2,0,1,1][i],ac:[5,3,7,5,1][i],until_ac:1
      }));
    });
    await go('overview');
    await shot('power-desktop');
    assert.equal(await p.locator('.meter-spark').count(),2);
    assert.equal(await p.locator('.light .meter-spark circle').count(),4);
    assert.equal(await p.innerText('.ac .mc-sub strong'),'约可用 1 天');
    await p.click('[data-day="2026-09-14"]');
    assert.match(await p.innerText('.power-readout'),/照明 未记录/);
    await go('home');
    await p.evaluate(()=>{Store.state.days=Store.state.days.slice(-3);});
    await go('overview');
    assert.equal(await p.locator('.mc-sub strong').count(),0);
    await p.evaluate(()=>{Store.updateSettings({accent:'jade',textSize:'larger'});Appearance.apply()});
    await p.emulateMedia({colorScheme:'dark'});
    for (const [width,height] of [[1366,768],[1050,550],[960,540],[760,610],[390,844],[360,740],[320,730]]) {
      await p.setViewportSize({width,height});
      await go('home');
      await p.waitForSelector('#hmRefresh:enabled');
      assert.ok(await spread('#maskBalance,#hmRefresh')<1,'wallet header at '+width);
      await shot('home-dark-'+width);
      assert.equal(await p.locator('.rail-services').isVisible(),width>=1050);
      assert.equal(await p.locator('.campus-links').isVisible(),width<1050);
      assert.equal(await p.locator('.campus-links [data-act=lib]').count(),1);
      for (const tab of ['timetable','me','settings','services','overview','washer','bath']) {
        await go(tab);
        if (tab==='washer' || tab==='bath') await checkServiceHeader('09:49 更新');
        await shot(tab+'-dark-'+width);
      }
    }
    await p.evaluate(()=>{
      window.washerOffline=true;
      Store.state.real.washer.ts=new Date(2025,11,31,23,59).getTime();
    });
    await go('washer');
    await checkServiceHeader('上次更新 12-31 23:59');
    await p.evaluate(()=>{window.washerOffline=false;});
    await p.click('.page.active #fsRefresh');
    await checkServiceHeader('09:49 更新');
    assert.deepEqual(errors,[]);
    console.log('Responsive layouts, rail, service art, electricity history and estimates passed');
  } finally { await browser.close(); }
})();
