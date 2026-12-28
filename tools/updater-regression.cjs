// Reproduce a Windows-only release, including the stale cache left by older APKs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(require.resolve('../js/updater.js'), 'utf8');

async function run(native) {
  const current = '4.1.1';
  const version = '4.1.2';
  let cache = JSON.stringify({ts:Date.now(), info:{version, hasUpdate:true}});
  const assets = [{name:'setup.exe', browser_download_url:'https://github.com/example/setup.exe'}];
  const ctx = {
    setTimeout, clearTimeout, location:{protocol:'https:'},
    localStorage:{getItem:()=>cache, setItem:(_, value)=>{cache=value;}},
    fetch:async()=>({ok:true, json:async()=>({tag_name:'v'+version, assets})})
  };
  ctx.window = ctx;
  if (native) {
    ctx.HXNative = {checkUpdate(_, callback) {
      const id = callback.split("'")[1];
      // An old native bridge used the tag alone to report hasUpdate.
      ctx.__hxUpdCB(id, {ok:true, version, hasUpdate:true, assetUrl:assets[1]?.browser_download_url});
    }};
  }
  vm.runInNewContext(src, ctx);
  const updater = ctx.AppUpdater;
  assert.equal(updater.getCached(current), null);
  assert.equal((await updater.check(current, {silent:true})).hasUpdate, false);
  const noApk = await updater.check(current, {force:true});
  assert(noApk.ok && !noApk.hasUpdate);
  assert.equal(updater.getCached(current), null);
  assets.push({name:'app.apk', browser_download_url:'https://github.com/example/app.apk'});
  assert((await updater.check(current, {force:true})).hasUpdate);
  assert.equal(updater.getCached(current).version, version);
  assert.equal((await updater.check(version)).hasUpdate, false);
}

Promise.all([run(true), run(false)]).then(()=>console.log('Android bridge, web and cached update checks passed'));
