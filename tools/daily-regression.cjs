// Student workflows. Only local fixtures, no network, payment or device commands.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
const url = pathToFileURL(path.resolve(__dirname,'../index.html')).href;
const seed = fs.readFileSync(path.join(__dirname,'tt_seed_test.html'),'utf8').split('<script>')[1].split('location.href')[0];
const errors = [];
(async()=>{
  const browser = await chromium.launch({channel:process.env.HX_BROWSER||'msedge'});
  async function page() {
    const p = await browser.newPage({viewport:{width:390,height:844},colorScheme:'light'});
    p.setDefaultTimeout(4500);
    p.on('pageerror',e=>errors.push(e.stack));
    await p.route(/^https?:/,r=>r.abort());
    return p;
  }
  async function shot(p,name) {
    if (!process.env.HX_SHOTS) return;
    await p.waitForTimeout(350);
    await p.screenshot({path:path.join(process.env.HX_SHOTS,name+'.png')});
  }
  try {
    const p = await page();
    await p.goto(url);
    await p.click('[data-ob-campus=xc]');
    await p.click('#obCardGoal');
    assert.equal(await p.isVisible('#obDormFields'),false);
    await p.evaluate(()=>{
      HuiXin.login = async ()=>'fixture';
      HuiXin.cardInfo = async ()=>({data:{card:[{db_balance:8250}]}});
      HuiXin.queryXuancheng = async ()=>{window.queried=true;throw Error('no room');};
    });
    await p.fill('#obHxSid','20261234');
    await p.fill('#obHxPwd','fixture');
    await p.click('#obHxSubmit');
    await p.waitForSelector('#obHxNext');
    await p.click('#obHxNext');
    await p.waitForSelector('#hmRefresh:enabled');
    assert.match(await p.innerText('.wallet-money'),/82.50/);
    assert.ok(await p.evaluate(()=>Store.state.real.cardOnly && !window.queried));
    assert.match(await p.innerText('[data-sync-table]'),/登录/);
    assert.doesNotMatch(await p.innerText('#page-home'),/今天没课|暂无其他安排/);
    await p.evaluate(()=>{
      HuiXin.cardList=async()=>[{account:'fixture',balance:82.5}];
      HuiXin.barcodes=async()=>({retcode:'0',barcode:['1234509876']});
    });
    await p.click('#page-home [data-act=paycode]');
    await p.waitForSelector('#codeNum:has-text("12345 09876")');
    assert.equal(await p.evaluate(()=>!!window.queried),false);
    await p.click('[data-tab=home]');
    await p.reload();
    await p.waitForSelector('#hmRefresh:enabled');
    assert.ok(await p.evaluate(()=>Store.state.real.cardOnly));
    await p.evaluate(()=>{
      window.calls = [0,0];
      HuiXin.cardInfo = async ()=>{
        calls[0]++;
        if(window.noCard) throw Error('offline');
        return {data:{card:[{dbBalance:7700}]}};
      };
      HuiXin.queryXuancheng = async (auth,b,r,m)=>{
        calls[1]++;
        if(window.noPower) throw Error('offline');
        return {ok:true,yuan:m==='ac'?8:42,payload:{m}};
      };
    });
    await p.click('[data-bal-act=elec]');
    await p.click('#campusSeg [data-value=xc]');
    await p.fill('#xcRoom','308');
    await p.click('#accLogin');
    await p.waitForSelector('#page-overview.active');
    await p.click('[data-tab=home]');
    await p.waitForSelector('#hmRefresh:enabled');
    assert.match(await p.innerText('[data-bal-act=elec]'),/空调偏低/);
    await p.click('[data-bal-act=elec]');
    await p.waitForSelector('.mp-item[data-meter=ac][aria-pressed=true]');
    await p.click('[data-tab=home]');
    await p.waitForSelector('#hmRefresh:enabled');
    await p.evaluate(()=>{window.noCard=true; calls.fill(0);});
    await p.click('#hmRefresh');
    await p.waitForSelector('[data-retry=card]');
    assert.match(await p.innerText('.wallet-money'),/77.00/);
    assert.deepEqual(await p.evaluate(()=>calls),[1,2]);
    await shot(p,'partial');
    await p.evaluate(()=>{window.noCard=false; window.noPower=true;});
    await p.click('[data-retry=card]');
    await p.waitForSelector('[data-retry=card]',{state:'detached'});
    assert.deepEqual(await p.evaluate(()=>calls),[2,2]);
    await p.click('#hmRefresh');
    await p.waitForSelector('[data-retry=elec]');
    await p.evaluate(()=>{window.noPower=false;calls.fill(0);});
    await p.click('[data-retry=elec]');
    await p.waitForSelector('[data-retry=elec]',{state:'detached'});
    assert.deepEqual(await p.evaluate(()=>calls),[0,2]);
    await p.evaluate(()=>{
      Store.updateSettings({washerPhone:'13800138000',bathPhone:'13800138000'});
      window.fees=[];
      HuiXin.feeitemQuery=async(a,{feeitemid})=>{
        fees.push(feeitemid);
        if(feeitemid===416 && fees.length===1) throw Error('offline');
        return {map:{data:{balance:15},showData:{余额:'15'}}};
      };
    });
    await p.evaluate(()=>HXOpenTab('home'));
    await p.waitForSelector('[data-retry=washer]');
    assert.match(await p.innerText('[data-bal-act=bath]'),/15.00/);
    await p.click('[data-retry=washer]');
    await p.waitForSelector('[data-retry=washer]',{state:'detached'});
    assert.deepEqual(await p.evaluate(()=>fees),[416,445,416]);
    await p.setViewportSize({width:320,height:720});
    await shot(p,'wallet-320');
    await p.evaluate(()=>{
      HuiXin.queryXuancheng=async(a,b,r,m)=>({ok:true,yuan:m==='ac'?4.5:8.5,payload:{m}});
      Store.updateSettings({pinned:['washer','bath','elec'],quickbar:['paycode']});
      HXOpenTab('home');
    });
    await p.waitForSelector('#hmRefresh:enabled');
    const low = await p.innerText('[data-bal-act=elec]');
    assert.match(low,/双表偏低/);
    assert.match(low,/4.50/);
    assert.match(low,/8.50/);
    await p.click('[data-bal-act=elec]');
    await p.waitForSelector('#page-overview.active');
    await p.click('[data-tab=home]');
    await p.waitForSelector('#hmRefresh:enabled');
    await p.setViewportSize({width:390,height:844});
    await p.evaluate(()=>{
      Store.updateSettings({homeCards:['agenda']});
      CampusTools.focus.toggle();
      Store.setWasherTimer({endAt:Date.now()+1350,label:'模拟洗衣机'});
      HXOpenTab('home');
    });
    await p.waitForSelector('#focusLivePill');
    await p.waitForSelector('#heroLivePill:has-text("预计已洗完")');
    assert.ok(await p.evaluate(()=>Store.getWasherTimer().notified));
    await p.click('#hmRefresh');
    await p.click('#heroLivePill');
    await p.click('#washTimerDismiss:has-text("已取衣")');
    assert.equal(await p.evaluate(()=>Store.getWasherTimer()),null);
    await p.evaluate(()=>{
      Store.setWasherTimer({endAt:Date.now()+1200,label:'模拟洗衣机'});
      HXOpenTab('washer');
    });
    await p.click('#washTimerDismiss:has-text("已取衣")');
    await p.evaluate(()=>{
      Store.setWasherTimer({endAt:Date.now()+10000,label:'后台恢复'});
      Store.state.washerTimer.endAt = Date.now()-1000;
      Store.persist();
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await p.waitForSelector('#washTimerDismiss:has-text("已取衣")');
    await p.reload();
    await p.waitForSelector('#heroLivePill:has-text("预计已洗完")');
    assert.ok(await p.evaluate(()=>Store.getWasherTimer().notified));
    await p.click('#heroLivePill');
    await p.click('#washTimerDismiss');
    await p.close();
    console.log('PASS card only, room, selective retry, washer and focus');
    const q = await page();
    await q.clock.setFixedTime(new Date(2026,8,14,8,15));
    await q.addInitScript({content:seed});
    await q.addInitScript(()=>{
      window.HXNative={pushTimetable:s=>window.widget=JSON.parse(s)};
    });
    await q.goto(url);
    await q.waitForSelector('.campus-event.leading');
    assert.match(await q.innerText('.campus-event.leading'),/上课中.*剩/);
    await q.evaluate(()=>{
      Store.updateSettings({homeCards:['exam']});
      localStorage.setItem('portal.e5.exams',JSON.stringify({ts:Date.now(),list:[
        {name:'高等数学',time:'2026-09-14 08:30~10:30',building:'翠三教'}
      ]}));
      HXOpenTab('home');
    });
    await q.waitForSelector('.campus-event.leading.urgent');
    const urgent = await q.innerText('.campus-event.leading');
    for(const word of ['高等数学','时间重叠','翠三教']) assert.ok(urgent.includes(word),urgent);
    await q.waitForFunction(()=>window.widget?.days[0].status==='ready');
    await q.evaluate(()=>HXOpenTab('timetable'));
    await q.waitForFunction(()=>window.widget?.days[0].courses.filter(x=>x.conflict).length===2);
    await q.waitForFunction(()=>widget.days[0].status==='stale');
    await q.waitForSelector('#ttRetry');
    await q.click('[data-tab=home]');
    for(const width of [320,390,1152]){
      await q.setViewportSize({width,height:820});
      await q.emulateMedia({colorScheme:width===320?'dark':'light'});
      await shot(q,'exam-'+width);
      assert.ok(await q.evaluate(()=>document.querySelector('#page-home').scrollWidth<=innerWidth));
    }
    await q.setViewportSize({width:390,height:844});
    await q.evaluate(()=>HXOpenTab('exams'));
    await q.waitForSelector('.exam-line:has-text("时间重叠")');
    assert.match(await q.innerText('.exam-line'),/翠三教/);
    await q.evaluate(()=>HXOpenTab('home'));
    await q.click('.campus-event:has-text("马克思")');
    await q.click('#nbToTask');
    await q.fill('.task-form [aria-label="待办内容"]','交读书笔记');
    await q.click('.task-form button:has-text("明晚")');
    await q.click('.task-form [type=submit]');
    await q.click('#ttMode');
    assert.equal(await q.evaluate(()=>Store.state.settings.singleDay),true);
    await q.evaluate(()=>HXOpenTab('search'));
    for(const [word,act] of [['查分','grades'],['充电费','recharge'],['饭卡','paycode']]){
      await q.fill('#srInput',word);
      await q.waitForSelector('#srLocal [data-act='+act+']');
    }
    await q.fill('#srInput','明天');
    assert.match(await q.innerText('#searchDate'),/2026-09-15/);
    await q.fill('#srInput','周三');
    await q.waitForSelector('.agenda-result:has-text("Java")');
    await q.fill('#srInput','马克思');
    await q.click('[data-task-hit]');
    await q.waitForSelector('.task-form input');
    assert.equal(await q.inputValue('.task-form [type=datetime-local]'),'2026-09-15T23:59');
    assert.equal(await q.inputValue('.task-form [aria-label="待办内容"]'),'交读书笔记');
    await q.keyboard.press('Escape');
    await q.evaluate(()=>HXOpenTab('agenda'));
    await q.click('#agTasks');
    await q.waitForSelector('#page-tasks [data-task="0"]');
    await q.reload();
    await q.evaluate(()=>HXOpenTab('timetable'));
    assert.equal(await q.evaluate(()=>Store.state.settings.singleDay),true);
    console.log('PASS conflict, widget, course task, search, day preference');
    await q.close();

    const c = await page();
    await c.clock.setFixedTime(new Date(2026,8,14,9,35));
    await c.addInitScript(()=>{window.HXNative={pushTimetable:s=>window.widget=JSON.parse(s)};});
    await c.goto(url);
    await c.click('#navObSkip');
    await c.evaluate(seed);
    await c.evaluate(()=>{
      const key='portal.e5.table.99', t=JSON.parse(localStorage.getItem(key));
      for (const [lessonId,startTime,endTime,roomName] of [[12,1000,1140,'翠六教203'],[13,1400,1550,'翠五教102']])
        t.scheduleList.push({...t.scheduleList[0],lessonId,startTime,endTime,roomName});
      localStorage.setItem(key,JSON.stringify(t));
      Store.updateSettings({textSize:'larger'});
    });
    await c.setViewportSize({width:360,height:740});
    await c.reload();
    await c.waitForSelector('.campus-main .campus-event:has-text("换教室")');
    await shot(c,'between-classes');
    assert.match(await c.innerText('.campus-event.leading'),/剩 5 分钟/);
    const room = c.locator('.campus-main .campus-event:has-text("翠六教203")');
    const pos = await room.boundingBox();
    assert.ok(pos && pos.y+pos.height < 680);
    await c.setViewportSize({width:960,height:500});
    await c.waitForSelector('.campus-main .campus-event:has-text("翠五教102")');
    await shot(c,'compact-desktop');
    await c.setViewportSize({width:320,height:720});
    await c.waitForSelector('.day-preview .campus-event:has-text("翠五教102")');
    await c.click('.campus-event:has-text("翠六教203")');
    await c.waitForSelector('#nbCopyRoom:has-text("翠六教203")');
    await shot(c,'course-large');
    for(const [state,pattern] of [
      ['ready',/今天暂无安排/],['stale',/本地课表/],['outside',/不在已同步学期内/],['missing',/登录信息门户查课表/]
    ]) {
      await c.evaluate(state=>{
        const key='portal.e5.table.99', t=JSON.parse(localStorage.getItem(key));
        localStorage.removeItem('portal.e5.failed.99');
        t.scheduleList=[];
        t._ts=Date.now()-(state==='stale'?9:0)*86400000;
        localStorage.setItem(key,JSON.stringify(t));
        if(state==='outside'){
          const m=JSON.parse(localStorage.getItem('portal.e5.meta'));
          m.semesters.shift();
          localStorage.setItem('portal.e5.meta',JSON.stringify(m));
        }
        if(state==='missing') localStorage.removeItem('portal.e5.meta');
      },state);
      await c.reload();
      await c.waitForFunction(state=>window.widget?.days[0].status===state,state);
      assert.match(await c.innerText('#page-home'),pattern);
      await c.evaluate(()=>HXOpenTab('agenda'));
      if (state==='ready') assert.match(await c.innerText('.day-detail'),/暂无安排/);
      else {
        assert.match(await c.innerText('#page-agenda'),pattern);
        assert.doesNotMatch(await c.innerText('.day-detail'),/暂无安排/);
      }
      if(state==='stale') assert.equal(await c.evaluate(()=>Date.now()-widget.updated),9*86400000);
    }
    await c.evaluate(()=>HXOpenTab('timetable'));
    await c.waitForSelector('#ttRetryTop');
    assert.doesNotMatch(await c.innerText('#page-timetable'),/failed to fetch/i);
    await c.click('#ttLocal');
    await c.waitForSelector('#agTasks');
    console.log('PASS classroom change, large type, desktop resize, empty/stale/outside/missing, offline retry');
    const account = await page();
    await account.addInitScript({content:seed});
    await account.goto(url);
    assert.ok(await account.evaluate(async()=>{
      Store.updateSettings({webvpnUser:'first'});
      await WebVpn.E5.meta();
      if (!WebVpn.E5.cachedTable(99)) return false;
      window.fetch=async(url,opts)=>{
        const action=JSON.parse(opts.body).action;
        if(!['captcha','login'].includes(action)) throw Error('unexpected request');
        return {ok:true,json:async()=>action==='captcha'?{requiresCaptcha:false}:{ok:true}};
      };
      await WebVpn.ensureLogin({credentials:{user:'second',pwd:'fixture'}});
      return !WebVpn.E5.cachedTable(99) && !WebVpn.E5.cachedExams() && !localStorage.getItem('portal.e5.meta');
    }));
    console.log('PASS school account cache isolation');
    assert.deepEqual(errors,[]);
  } finally { if(errors.length) console.error(errors); await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
