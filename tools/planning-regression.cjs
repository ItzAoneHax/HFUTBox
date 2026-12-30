// Local planning workflows, no network or accounts.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');
(async()=>{
  const browser = await chromium.launch({channel:process.env.HX_BROWSER || 'msedge'});
  try {
    const p = await browser.newPage({viewport:{width:320,height:720},colorScheme:'dark',reducedMotion:'reduce'});
    p.setDefaultTimeout(3500);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.route(/^https?:/,r=>r.abort());
    await p.clock.setFixedTime(new Date(2026,8,14,8,15));
    const seed=fs.readFileSync(path.join(__dirname,'tt_seed_test.html'),'utf8').split('<script>')[1].split('location.href')[0];
    await p.addInitScript({content:`if (window===top) {
      ${seed}
      const key='portal.e5.table.99', table=JSON.parse(localStorage.getItem(key));
      table.scheduleList.push({...table.scheduleList[0],date:'2026-09-21',weekIndex:3});
      localStorage.setItem(key,JSON.stringify(table));
    }`});
    await p.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
    await p.evaluate(()=>HXOpenTab('agenda'));
    const click=s=>p.click(s);
    const shot=async name=>{
      assert.ok(await p.evaluate(()=>document.querySelector('.sheet').scrollWidth<=document.querySelector('.sheet').clientWidth+1));
      if(process.env.HX_SHOTS) await p.screenshot({path:path.join(process.env.HX_SHOTS,name+'.png')});
    };
    const events=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('portal.tt.notes.v1')).events);
    await click('.agenda-line:has-text("马克思")');
    await click('#agToTask');
    await p.fill('.task-form input:first-child','读第三章');
    await click('button:has-text("下次课前")');
    assert.equal(await p.inputValue('.task-form [type=datetime-local]'),'2026-09-21T08:00');
    await shot('task-due');
    await click('.task-form [type=submit]');
    await click('#navAdd');
    await p.fill('#evTitle','自习');
    await click('#evRepeat summary');
    await click('[data-day="3"]');
    await p.selectOption('#evRepeat select','2');
    await p.waitForSelector('.repeat-dates input[data-conflict]');
    assert.equal(await p.locator('.repeat-dates input:checked').count(),4);
    await p.uncheck('.repeat-dates [value="2026-09-30"]');
    await p.locator('#evSave').scrollIntoViewIfNeeded();
    await shot('repeat-preview');
    await click('#evSave');
    assert.deepEqual((await events()).map(x=>x.date),['2026-09-14','2026-09-16','2026-09-28']);
    await click('.agenda-line:has-text("自习")');
    await p.fill('#evNote','临时换教室');
    await click('#evSave');
    await click('.agenda-line:has-text("自习")');
    await p.selectOption('#evScope','all');
    await p.fill('#evTitle','复习');
    await click('#evSave');
    assert.deepEqual((await events()).map(e=>[e.title,e.note]),[['复习','临时换教室'],['复习',''],['复习','']]);
    await p.fill('#agDate','2026-09-16');
    await click('.agenda-line:has-text("复习")');
    await p.selectOption('#evScope','future');
    await click('#evDel');
    await click('#confirmAction');
    assert.deepEqual((await events()).map(x=>x.date),['2026-09-14']);
    assert.deepEqual(errors,[]);
    console.log('PASS next class, repeat conflicts, exclusions, edits and scoped deletion');
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });
