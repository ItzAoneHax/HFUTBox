// Local fixtures only. Never send orders, credentials, or other data to a remote service.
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
  try {
    const p = await browser.newPage({viewport:{width:390,height:844},colorScheme:'light'});
    p.setDefaultTimeout(4200);
    p.on('pageerror',e=>errors.push(e.stack));
    await p.route(/^https?:/,r=>r.abort());
    await p.clock.setFixedTime(new Date(2026,8,14,8,15));
    await p.addInitScript({content:seed});
    const click = s=>p.locator(s).first().click();
    const press = k=>p.keyboard.press(k);
    const fill = (s,v)=>p.fill(s,v);
    const home = ()=>click('[data-tab=home]');
    const shot = async name=>{
      if (!process.env.HX_SHOTS) return;
      await p.waitForTimeout(350);
      await p.screenshot({path:path.join(process.env.HX_SHOTS,name+'.png')});
    };
    const events = ()=>p.evaluate(()=>JSON.parse(localStorage.getItem('portal.tt.notes.v1')).events);
    let n = 0;
    const go = tab=>p.goto(url+'?flow='+(++n)+'#'+tab);
    await go('home');
    assert.match(await p.innerText('.campus-event.leading'),/上课中/);
    await p.evaluate(()=>Store.updateSettings({pinned:[]}));
    await shot('home-live');
    await click('#page-home [data-act=services]');
    await click('#pinEdit');
    await fill('#serviceFilter','成绩');
    await click('#pinList [data-act=grades]');
    await fill('#serviceFilter','');
    await click('#pinList [data-act=washer]');
    await p.focus('[data-key=washer] .sort-grip');
    await press('ArrowUp');
    assert.deepEqual(await p.evaluate(()=>Store.state.settings.pinned),['washer','grades']);
    await click('[data-value=quickbar]');
    await click('#qbList [data-k=washer]');
    await click('#qbList [data-k=agenda]');
    await shot('quick');
    await click('[data-value=pinned]');
    await click('#pinList [data-act=exams]');
    await click('#serviceDone');
    await home();
    assert.equal(await p.locator('#page-home [data-act=washer]').count(),0);
    await click('#navSearch');
    await fill('#srInput','翠六教');
    await shot('search-local');
    await press('ArrowDown');
    await press('Enter');
    assert.match(await p.innerText('#page-agenda'),/Java/);
    await click('#navBack');
    assert.equal(await p.inputValue('#srInput'),'翠六教');
    await home();
    await click('[data-tab=agenda]');
    await click('#agExpand');
    assert.equal(await p.locator('.day-list button').count(),35);
    await click('#agNext');
    assert.equal(await p.getAttribute('.day-list [aria-pressed=true]','data-date'),'2026-10-14');
    await click('#agToday');
    await click('#navAdd');
    await fill('#evTitle','读书会');
    await click('[data-min="45"]');
    await shot('create');
    // Commit immediately, before a scroll event or a debounce timer can fire.
    await p.evaluate(()=>{
      document.querySelector('.tp-col').scrollTop=8*40;
      document.querySelector('#evSave').click();
    });
    assert.deepEqual((await events()).map(e=>[e.start,e.end]),[[800,845]]);
    assert.match(await p.innerText('.day-detail'),/时间重叠/);
    await shot('month');
    await click('[data-entry="1"]');
    await click('#evCopy');
    await click('#evSave');
    assert.equal((await events())[1].date,'2026-09-15');
    await click('.agenda-line');
    await fill('#evTitle','不可保存');
    await p.evaluate(()=>{
      const original=Storage.prototype.setItem;
      Storage.prototype.setItem=function(k,v) {
        if(k==='portal.tt.notes.v1') throw Error('quota');
        return original.call(this,k,v);
      };
      window.restoreStorage=()=>Storage.prototype.setItem=original;
    });
    await click('#evSave');
    assert.equal(await p.inputValue('#evTitle'),'不可保存');
    assert.equal((await events())[1].title,'读书会');
    await p.evaluate(()=>restoreStorage());
    await press('Escape');
    await click('[data-tab=timetable]');
    await p.waitForSelector('.tt-clock:visible');
    await p.evaluate(()=>{
      document.querySelector('#ttNext').click();
      document.querySelector('#ttToday').click();
      document.querySelector('.tt-grid:not(.out) .tt-event').click();
    });
    assert.equal(await p.inputValue('#evTitle'),'读书会');
    await press('Escape');
    console.log('Service editing, local search, calendar and timetable passed');

    await go('home');
    await p.evaluate(()=>{
      Store.updateSettings({mode:'manual'});
      Store.addReading('ac',100,'2026-08-01');
      Store.addReading('ac',104,'2026-09-13');
      Store.addReading('ac',114,'2026-09-14');
    });
    await go('records');
    await p.selectOption('.month-filter','2026-09');
    await click('.reading-day:nth-child(2) summary');
    await shot('readings');
    await click('details[open] [data-meter=ac]');
    assert.equal(await p.inputValue('#inReading'),'104');
    await fill('#inReading','108');
    assert.match(await p.innerText('#readingPreview'),/\+8 度/);
    await click('#saveReading');
    assert.equal(await p.evaluate(()=>Store.today().ac),6);
    assert.equal(await p.inputValue('.month-filter'),'2026-09');
    await go('trend');
    await p.focus('#trendChart');
    await press('ArrowLeft');
    assert.match(await p.getAttribute('#trendChart','aria-valuetext'),/09-13.*8 度/);
    await shot('trend-selected');
    await p.setViewportSize({width:1152,height:740});
    await go('overview');
    await shot('desktop-power');
    await go('agenda');
    await click('#agExpand');
    await shot('desktop-agenda');
    await p.setViewportSize({width:360,height:780});
    console.log('Reading corrections and chart passed');

    await go('home');
    await p.evaluate(()=>{
      Store.bindReal({studentId:'TEST',campus:'xc',xcRoom:'101',auth:'mock',authTs:Date.now(),payloads:{light:{}}});
      Store.updateSettings({washerPhone:'13000000000',quickbar:[]});
      let attempts=0;
      window.fetch=async(_,opt)=>{
        const path=JSON.parse(opt.body).path;
        let body='{"success":true}';
        if(path.includes('/sheet/info/')) body=++attempts===1 ? '登入页面' :
          '<table><tr><th>课程名称</th></tr><tr><td>微积分</td><td>MA</td><td>1</td><td>4</td><td>3</td><td>80</td></tr></table>';
        return {ok:true,json:async()=>({status:200,body})};
      };
    });
    assert.equal(await p.evaluate(async()=> (await WebVpn.E5.gradeSheet(1,2)).list[0]?.name),'微积分');
    await p.evaluate(()=>{
      WebVpn.E5.gradeSemesters=async()=>({dataId:1,semesters:[{id:1,nameZh:'秋季学期'}]});
      WebVpn.E5.gradeSheet=async()=>({stat:{count:2,pending:1,credits:7,avg:83,gpa:3.2},
        list:[{name:'工程数学',grade:'88',credit:4},{name:'力学',grade:'76',credit:3},{name:'体育',pending:true,grade:null,credit:1}]});
    });
    await click('#page-home [data-act=grades]');
    await p.selectOption('#gradeOrder','low');
    assert.match(await p.locator('#gdBody [data-i]').first().innerText(),/力学/);
    await shot('grades');
    await click('#gradeStatus [data-value=pending]');
    assert.equal(await p.locator('#gdBody [data-i]').count(),1);
    await go('recharge');
    await fill('#customAmt','12.34');
    await fill('#customAmt','');
    await click('#payBtn');
    assert.equal(await p.locator('#doRealPay').count(),0);
    await click('[data-amt="100"]');
    await shot('recharge');
    await click('#payBtn');
    assert.match(await p.innerText('#doRealPay'),/100\.00/);
    await p.evaluate(()=>{
      window.charges=0;
      HuiXin.payStep1=async()=>({orderId:'sample',payTypeId:1});
      HuiXin.payStep2=async()=>({});
      HuiXin.payStep3=async()=>{
        charges++;
        throw Object.assign(Error('模拟超时'),{kind:'network'});
      };
    });
    await shot('confirm');
    await fill('#payPsk','123456');
    await p.evaluate(()=>{
      const b=document.querySelector('#doRealPay');
      b.click(); b.click();
    });
    await p.waitForSelector('#checkCharge');
    assert.equal(await p.evaluate(()=>charges),1);
    assert.equal(await p.locator('#doRealPay').count(),0);
    await p.evaluate(()=>{
      HuiXin.turnover=async(_,fee)=>fee===416?[
        {createdate:'2026-09-14',abstracts:'房间-东楼',tranamt:'20.12'},
        {createdate:'2026-08-12',abstracts:'房间-西楼',tranamt:'10.02'}]:[];
      HuiXin.queryXuancheng=async()=>({ok:true,yuan:35,payload:{}});
      HuiXin.cardInfo=async()=>({data:{card:[{db_balance:9850}]}});
      HuiXin.feeitemQuery=async()=>({map:{data:{balance:12.34}}});
      HuiXin.cardList=async()=>[{account:'mock'}];
      HuiXin.billDetail=async()=>({data:{labelName:'食堂'}});
      HuiXin.turnoverPage=async(_,opt)=>{
        if(!opt.type) await new Promise(r=>setTimeout(r,650));
        return {current:1,pages:1,records:[
          {turnoverType:'消费',orderId:'mock',tranamt:-1234,jndatetimeStr:'2026-09-14 12:00'},
          {turnoverType:'消费',tranamt:-111,jndatetimeStr:'2026-09-02 13:00'}]};
      };
    });
    await click('#checkCharge');
    await p.waitForSelector('.ledger-total');
    assert.match(await p.innerText('.pending-charge'),/sample/);
    await click('.pending-charge button');
    assert.equal(await p.evaluate(()=>Store.state.real.pendingCharges.length),0);
    assert.equal(await p.evaluate(()=>charges),1);
    assert.match(await p.innerText('#billBody'),/30\.14/);
    await fill('.bill-filters input','西楼');
    assert.match(await p.innerText('#billBody'),/10\.02/);
    await shot('filtered-bills');
    await home();
    await click('#page-home [data-act=services]');
    await click('#page-services [data-act=billcard]');
    await p.waitForSelector('#cbSeg .seg-thumb');
    await click('#cbSeg [data-value="2"]');
    await click('#cbMore');
    await p.waitForTimeout(700);
    assert.match(await p.innerText('#cbStats'),/13\.45/);
    await click('#cbBody [data-i]');
    await p.waitForSelector('.sheet .info-row:has-text("食堂")');
    await press('Escape');
    await home();
    await p.evaluate(()=>{
      Xiaolian.deviceInfo=async()=>({ok:true,data:{deviceId:1,deviceType:4,location:'测试楼'}});
      Xiaolian.auth=()=>({mobile:'fixture'});
      Xiaolian.balance=async()=>({balance:500});
      Xiaolian.useModes=async()=>({deviceModeList:[{id:11,modeId:21,modeName:'标准',price:300},{id:12,modeId:22,modeName:'快洗',price:100}]});
      window.orders=0;
      window.orderArgs=[];
      Xiaolian.generateOrder=async(...a)=>{orders++;orderArgs.push(a);throw Error('模拟错误');};
    });
    await click('#page-home [data-act=washer]');
    await click('#fsScanUse');
    await fill('#xlScanPaste','https://www.xiaolianhb.com/ad/12345678');
    await press('Enter');
    await click('[data-mi="1"]');
    await shot('washer-modes');
    await click('#xlStart');
    await p.waitForSelector('#xlStartErr');
    await click('#xlStart');
    await p.waitForSelector('[data-mi="0"]');
    assert.equal(await p.evaluate(()=>orders),1);
    assert.deepEqual(await p.evaluate(()=>orderArgs[0]), [1,12,417,'快洗']);
    await press('Escape');
    await click('[data-tab=me]');
    await p.evaluate(()=>{
      Store.addRealTx('ac',10,null,'mock');
      const blds = ['翡翠湖11号北楼','翡翠湖2号北楼','翡翠湖1号北楼','翡翠湖10号北楼'];
      const rms = ['1001','201','101','102','103','104','105','106','107','108','109','110'];
      HuiXin.hefeiOptions=async(_,building)=>building ?
        rms.map((n,i)=>({name:n+(building.startsWith('ac')?'空调':'照明'),value:building+i})) :
        blds.flatMap((n,i)=>[{name:n+'空调',value:'ac'+i},{name:n+'照明',value:'light'+i}]);
      HuiXin.queryElec=async()=>({ok:true,yuan:10,payload:{}});
    });
    await click('#meRoom');
    await click('#campusSeg [data-value=hf]');
    await click('#hfBuilding');
    await p.waitForSelector('#accPick .pick-item');
    assert.deepEqual(
      await p.locator('#accPick .pick-item .row-main').allInnerTexts(),
      ['翡翠湖1号北楼','翡翠湖2号北楼','翡翠湖10号北楼','翡翠湖11号北楼']
    );
    await click('#accPick .pick-item');
    await p.waitForSelector('#accPick input');
    assert.deepEqual(
      (await p.locator('#accPick .pick-item .row-main').allInnerTexts()).slice(-2),
      ['201','1001']
    );
    await fill('#accPick input','108');
    await click('#accPick .pick-item:visible');
    await click('#accLogin');
    await p.waitForSelector('#replaceHistory');
    await press('Escape');
    await p.waitForSelector('#accLogin');
    assert.equal(await p.evaluate(()=>Store.state.real.campus),'xc');
    assert.ok(await p.evaluate(()=>Store.state.transactions.length));
    await click('#accLogin');
    await click('#replaceHistory');
    assert.equal(await p.evaluate(()=>Store.state.real.hf.roomName),'108');
    assert.equal(await p.evaluate(()=>Store.state.transactions.length),0);
    assert.equal(await p.evaluate(()=>Store.state.real.auth),'mock');
    console.log('Room search, cancellation and confirmed switch passed');
    await p.evaluate(()=>{
      window.operations=[];
      HuiXin.devices=async(_,online)=>[{id:'same',name:online?'手机':'平板'}];
      HuiXin.deviceOffline=async()=>{operations.push('offline');return {code:200};};
      HuiXin.deviceRemove=async()=>{operations.push('remove');return {code:operations.length===1?500:200};};
    });
    await click('[data-tab=me]');
    await click('#meDevices');
    for (let i=0;i<2;i++){
      await click('[data-devices=authorized] .dev-act');
      await click('#devOk');
    }
    assert.deepEqual(await p.evaluate(()=>operations),['remove','remove']);
    assert.equal(await p.locator('[data-devices=online] .dev-act').count(),1);
    assert.equal(await p.locator('[data-devices=authorized] .dev-act').count(),0);
    console.log('Device action routing and retry passed');
    assert.deepEqual(errors,[]);
    console.log('Grade re-login, filters, payment previews, card statements and washer recovery passed');
  } finally {await browser.close();}
})().catch(e=>{console.error(e,errors);process.exitCode=1;});
