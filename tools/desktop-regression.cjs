// WebView2 messages are simulated here. windows/test.ps1 runs the actual host.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');


(async()=>{
  const browser = await chromium.launch({channel:process.env.HX_BROWSER||'msedge'});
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
    assert.deepEqual(await p.evaluate(()=>calls.filter(x=>!['dark','light'].includes(x))),['check','download']);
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
    assert.deepEqual(errors,[]);
    console.log('Desktop automatic update, manual update, cancellation, ignore and keyboard passed');
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e);process.exitCode=1; });

