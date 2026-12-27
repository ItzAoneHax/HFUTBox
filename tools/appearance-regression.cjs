// Local fixtures only. Exercise both transport adapters without sending account data.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const url = require('node:url').pathToFileURL(path.resolve(__dirname,'../index.html')).href;
const shots = process.env.HX_SHOTS;
const errors = [];
(async () => {
 const b = await chromium.launch({channel:process.env.HX_BROWSER || 'msedge'});
 try {
  const p = await b.newPage({viewport:{width:390,height:900},colorScheme:'light'});
  p.setDefaultTimeout(3600);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route(/^https?:/,r=>r.abort());
  let serial = 0;
  const go = async tab=>{
    await p.goto(url+'?testPage='+(++serial)+tab+'#'+tab);
    await p.evaluate(()=>document.fonts.ready);
  };
  async function shot(name) {
    if (!shots) return;
    fs.mkdirSync(shots,{recursive:true});
    await p.waitForTimeout(320);
    await p.screenshot({path:path.join(shots,name+'.png')});
  }
  const set = (field,value)=>p.click('[data-setting="'+field+'"] [data-value="'+value+'"]');
  const paint = accent=>p.click('[data-accent-key="'+accent+'"]');
  await go('appearance');
  assert(await p.evaluate(()=>document.fonts.check('600 16px Campus','校')));
  assert.equal(await p.locator('.theme-choice').count(),16);
  assert(await p.locator('.theme-choice>span').evaluateAll(nodes=>nodes.every(n=>getComputedStyle(n).backgroundImage.includes('gradient'))));
  assert.equal(await p.locator('[data-copy-hex]:visible').count(),0);
  await p.click('#paletteInspector summary');
  assert.equal(await p.locator('[data-copy-hex]:visible').count(),4);
  await p.click('#paletteInspector summary');
  await paint('jade');
  await set('scene','lake');
  await shot('appearance');
  await p.click('[data-tab=home]');
  await shot('lake');
  await go('appearance');
  await set('theme','dark');
  await set('iconStyle','mono');
  await paint('iris');
  await set('scene','campus');
  await p.click('[data-tab=home]');
  await shot('night');
  await go('appearance');
  for (const color of ['tokyo','california','hongkong','paris','arrakis','seoul','nordic','roman','solitude','silver']) {
    await paint(color);
    assert.equal(await p.getAttribute('html','data-accent'),color);
    const stops = await p.evaluate(()=>['--c1','--c2','--c3','--c4'].map(k=>getComputedStyle(document.documentElement).getPropertyValue(k).trim()));
    assert.equal(stops.filter(v=>/^#[0-9A-Fa-f]{6}$/.test(v)).length, 4);
  }
  await paint('tokyo');
  await set('scene','lake');
  await set('atmosphere','soft');
  await p.evaluate(()=>document.querySelector('#pages').scrollTo(0,0));
  await shot('film-tokyo-dark');
  await p.click('[data-tab=home]');
  await shot('film-tokyo-home');
  await go('appearance');
  await set('theme','light');
  await paint('arrakis');
  await p.evaluate(()=>document.querySelector('#pages').scrollTo(0,0));
  await shot('film-arrakis-light');
  await paint('custom');
  await p.evaluate(()=>{
    const p1=document.querySelector('#cbPrimary'), p2=document.querySelector('#cbSecondary');
    p1.value='#ffe000'; p1.dispatchEvent(new Event('input',{bubbles:true}));
    p2.value='#44ccff'; p2.dispatchEvent(new Event('input',{bubbles:true}));
  });
  assert.equal(await p.getAttribute('html','data-accent'),'custom');
  await p.click('#cbSwap');
  await p.reload();
  assert.equal(await p.getAttribute('html','data-accent'),'custom');
  await go('appearance');
  await set('theme','dark');
  for (const color of ['rose','orange','sky','ocean','jade']) {
    await paint(color);
    assert.equal(await p.getAttribute('html','data-accent'),color);
  }
  await set('density','compact');
  await set('textSize','larger');
  await set('motion','reduce');
  await set('typeface','system');
  await set('iconStyle','line');
  await set('scene','plain');
  await set('atmosphere','pure');
  await p.reload();
  assert.deepEqual(await p.evaluate(()=>({...document.documentElement.dataset})),{
    theme:'dark',accent:'jade',scene:'plain',atmosphere:'pure',textSize:'larger',motion:'reduce',
    density:'compact',iconStyle:'line',typeface:'system'
  });
  await p.evaluate(()=>Store.updateSettings({quickbar:['overview','bills','messages'],monthlyBudget:123}));
  const tabs = [...fs.readFileSync(path.resolve(__dirname,'../js/app.js'),'utf8').split('const NAV = {')[1].split('};')[0].matchAll(/(\w+): \{ title:/g)].map(m=>m[1]);
  for (const w of [320,1000]) {
    await p.setViewportSize({width:w,height:760});
    for (const tab of tabs) {
      await go(tab);
      const overflow = await p.evaluate(()=>{
        const nodes = document.querySelectorAll('.page.active,.page.active :is(.group,.card,.seg,.seg-item,.svc-grid,.style-line,.campus-banner,.menu-row,.btn,.week-heading,.day-list,.theme-choice,.campus-wallet,.campus-links,.campus-event,#paletteInspector,.custom-builder), .tab-item,.navbar-inner,.nav-title,.tabbar');
        return [...nodes].filter(el=>el.scrollWidth>el.clientWidth+2).map(el=>el.id||el.className);
      });
      if (overflow.length) errors.push([w,tab,overflow]);
      if (['appearance','agenda','settings','home'].includes(tab)) await shot('large-'+w+'-'+tab);
    }
  }
  await go('appearance');
  await p.click('#resetLook');
  await p.click('#confirmAction');
  assert.equal(await p.getAttribute('html','data-scene'),'campus');
  assert.equal(await p.getAttribute('html','data-atmosphere'),'soft');
  assert.equal(await p.getAttribute('html','data-accent'),'sky');
  assert.equal(await p.evaluate(()=>Store.state.settings.monthlyBudget),123);
  assert.equal(await p.evaluate(()=>Store.state.settings.quickbar.length),3);
  await p.setViewportSize({width:390,height:844});
  await p.evaluate(()=>Store.bindReal({studentId:'TEST',password:'fixture',campus:'xc',xcRoom:'101',auth:'fixture',authTs:Date.now()}));
  async function fixture(tab,status,message,native=false) {
    await p.addInitScript(({status,message,native})=>{
      window.calls = 0;
      const mock = ()=>{ window.calls++; return {status,body:JSON.stringify({message})}; };
      if (native) window.HXNative={request:()=>JSON.stringify(mock())};
      else window.fetch=async()=>({ok:true,json:mock});
    },{status,message,native});
    await go(tab);
  }
  await fixture('cardbag',403,'');
  await p.waitForSelector('#page-cardbag [role=status]');
  assert.match(await p.innerText('#page-cardbag'),/拒绝访问/);
  assert.equal(await p.evaluate(()=>calls),1);
  await p.evaluate(()=>Store.setCodeCache('paycode',{barcode:['fixture'],time:Date.now(),expires:3600}));
  await fixture('paycode',200,'越权访问',true);
  await p.waitForFunction(()=>document.querySelector('#codeNum')?.textContent.includes('拒绝访问'));
  assert.equal(await p.locator('#qrBox img,#qrBox canvas').count(),0);
  assert.equal(await p.evaluate(()=>Store.getCodeCache('paycode')),null);
  assert.equal(await p.evaluate(()=>calls),1);
  await shot('denied');
  await p.evaluate(async()=>{
    let logins=0, reads=0;
    window.HXNative.request=()=>JSON.stringify({status:++reads===1?401:200,body:'{"data":{"card":[]}}'});
    HuiXin.login=async()=>{logins++;return 'updated'};
    document.querySelector('#codeRefresh').click();
    window.count=()=>({reads,logins});
  });
  await p.waitForFunction(()=>!document.querySelector('#codeRefresh').disabled);
  assert.deepEqual(await p.evaluate(()=>count()),{reads:2,logins:1});
  await p.evaluate(()=>{
    window.HXNative.request=()=>JSON.stringify({status:0,error:'offline'});
    document.querySelector('#codeRefresh').click();
  });
  await p.waitForFunction(()=>!document.querySelector('#codeRefresh').disabled);
  assert.match(await p.innerText('#codeNum'),/网络/);
  assert.equal(await p.evaluate(()=>count().logins),1);
  await p.click('#codeGoOffline');
  await p.evaluate(()=>{
    window.writes=0;
    window.HXNative.request=()=>JSON.stringify({status:403,body:'{}'});
    HuiXin.cardList=async()=>[{account:'test'}];
    HuiXin.barcodes=async()=>{writes++;throw Object.assign(Error('登录已失效'),{kind:'expired'})};
  });
  await p.click('#pfAll');
  await p.waitForFunction(()=>!document.querySelector('#pfAll').disabled);
  assert.equal(await p.evaluate(()=>writes),1);
  assert.equal(await p.evaluate(()=>count().logins),1);
  assert.match(await p.innerText('#toast'),/失效/);
  assert.deepEqual(errors,[]);
  console.log('Appearance, large text, persistence and simulated access errors passed');
 } finally { await b.close(); }
})().catch(e=>{console.error(e,errors);process.exitCode=1});
