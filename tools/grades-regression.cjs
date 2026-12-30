// Local grade fixtures only. No external requests, credentials or live grades.
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');

(async()=>{
  const browser=await chromium.launch({channel:process.env.HX_BROWSER||'msedge'});
  try {
    const p=await browser.newPage({viewport:{width:320,height:730},colorScheme:'dark',reducedMotion:'reduce'});
    p.setDefaultTimeout(4000);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.route(/^https?:/,r=>r.abort());
    await p.addInitScript(()=>localStorage.setItem('portal.tt.notes.v1','{}'));
    await p.clock.setFixedTime(new Date(2026,8,14,10));
    await p.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
    const go=tab=>p.evaluate(t=>HXOpenTab(t),tab);
    await p.evaluate(()=>{
      Store.updateSettings({webvpnUser:'fixture'});
      window.data=['--','--','--'];
      window.calls=[];
      window.fetch=async(_,opt)=>{
        const {path,quiet}=JSON.parse(opt.body);
        let body='{"success":true}',status=200;
        if (path.includes('/grade/sheet/info/')) {
          calls.push({path,quiet});
          if (window.fail) status=500;
          const grades=path.endsWith('semester=1') ? ['75'] : window.data;
          body='<table><tr><th>课程名称</th></tr>'+grades.map((grade,i)=>
            '<tr><td>高等数学</td><td>MA</td><td>'+i+'</td><td>3</td><td>3</td><td>'+grade+'</td></tr>').join('')+'</table>';
        } else if (path.endsWith('/grade/sheet')) {
          const semesters=JSON.stringify([{id:2,nameZh:'本学期'},{id:1,nameZh:'上学期'}]);
          body="var dataId = 123; var semester = JSON.parse('"+JSON.stringify(semesters).slice(1,-1)+"')";
        }
        return {ok:true,json:async()=>({status,body,url:path})};
      };
    });
    const marks=()=>p.locator('.grade-mark').allTextContents();
    await go('grades');
    await p.waitForSelector('#gradePrevious');
    assert.match(await p.innerText('#gdSem'),/本学期/);
    assert.deepEqual(await marks(),[]);
    await p.click('#gradePrevious');
    await p.waitForSelector('#gdBody [data-i]');
    assert.match(await p.innerText('#gdSem'),/上学期/);
    assert.deepEqual(await marks(),[]);
    await go('home');
    await go('grades');
    await p.check('#gradeWatch');
    await p.evaluate(()=>window.data=['86','--','81']);
    await p.clock.setFixedTime(new Date(2026,8,14,10,31));
    await go('home');
    await p.waitForSelector('#homeGrades');
    assert.match(await p.innerText('#homeGrades'),/^2 门/);
    assert.ok(await p.evaluate(()=>calls.at(-1).quiet));
    await p.click('#homeGrades');
    await p.waitForSelector('#gradeChanged');
    assert.equal(await p.locator('#gdBody [data-i]').count(),2);
    assert.deepEqual(await marks(),['新出分','新出分']);
    await p.click('#gradeRead');
    assert.equal(await p.locator('#gdBody [data-i]').count(),3);
    await p.evaluate(()=>{window.fail=true;});
    await p.click('#gradeRefresh');
    await p.waitForSelector('#gdBody button:has-text("重试")');
    await p.evaluate(()=>{window.fail=false; window.data=['87','--','--'];});
    await p.click('#gdBody button:has-text("重试")');
    await p.waitForSelector('#gradeChanged');
    assert.deepEqual(await marks(),['成绩更正','转为待出分']);
    assert.match(await p.innerText('#gdBody'),/教学班 2/);
    await p.click('[data-metric=avg]');
    assert.match(await p.innerText('.sheet'),/已计入 · 1 门/);
    assert.match(await p.innerText('.sheet'),/未计入 · 2 门/);
    await p.keyboard.press('Escape');
    await p.waitForSelector('.sheet',{state:'hidden'});
    assert.deepEqual(await p.evaluate(()=>{
      const c={credit:3,hasGp:true,gp:0,grade:'未通过'};
      return [WebVpn.E5.gradeExclusion(c,'gpa'),WebVpn.E5.gradeExclusion(c,'avg'),
        WebVpn.E5.gradeExclusion({...c,hasGp:false},'credits')];
    }),['','非数字成绩','']);
    assert.ok(await p.evaluate(()=>document.querySelector('#page-grades').scrollWidth<=innerWidth));
    if(process.env.HX_SHOTS) await p.screenshot({path:path.join(process.env.HX_SHOTS,'grade-changes.png')});
    await p.click('#gradeRead');
    await p.click('#gradeRefresh');
    await p.waitForSelector('#gradeRefresh');
    assert.deepEqual(await marks(),[]);
    await go('home');
    assert.equal(await p.isVisible('#homeGrades'),false);
    await p.evaluate(()=>{ Store.updateSettings({webvpnUser:'second'}); window.data=['91','85','93']; });
    await go('grades');
    await p.waitForSelector('#gradeRefresh');
    assert.deepEqual(await marks(),[]);
    assert.equal(await p.isChecked('#gradeWatch'),false);
    assert.deepEqual(errors,[]);
    console.log('PASS pending semester, change detection, quiet home, read state, server failure and account isolation');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
