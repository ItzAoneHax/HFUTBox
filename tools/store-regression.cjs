const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const file = fs.readFileSync(require('node:path').join(__dirname,'../js/store.js'),'utf8');
const data = new Map();
const localStorage = {
  getItem:k=>data.get(k) || null, setItem:(k,v)=>data.set(k,v), removeItem:k=>data.delete(k)
};
let cleared = 0;
let server = [];
const mock = {
  HXNative:{clearAuth(){cleared++;}},
  HuiXin:{fetchSnaps:async()=>server,resetSnaps(){server=[];},pushSnap(s){server.push(s);}}
};
function load(){
  const ctx = {localStorage,...mock};
  ctx.window = ctx;
  vm.runInNewContext(file,ctx);
  return ctx.Store;
}
async function test(){
  let store = load();
  store.updateSettings({mode:'manual'});
  const add = (n,d) => store.addReading('ac',n,'2025-01-0'+d).ok;
  assert(add(0,1));
  assert(add(12,3));
  assert(add(4,2));
  assert.equal(store.dayList()[2].ac,8);
  assert(add(5,2));
  assert(!add(13,2));
  assert(!add(-1,2));
  assert(!add(NaN,2));
  assert(!store.addReading('light',1,'2099-02-28').ok);
  assert.equal(store.dayList()[2].ac,7);
  assert.equal(store.state.meters.ac,12);
  assert.equal(store.state.balances.ac,null);
  store.updateSettings({mode:'demo'});
  store = load();
  assert.equal(store.dayList().length,3);
  const account={studentId:'test', campus:'xc', xcRoom:'101'};
  store.replaceBinding(account,false);
  const record=(ac,light)=>store.applyRealSnapshot({ac,light},{},{ac:'kwh',light:'yuan'});
  record(50,50);
  record(40,49.48);
  record(40,49.48);
  record(60,49.48);
  record(57,48.96);
  assert.equal(store.state.real.snaps.length,4);
  assert.equal(store.today().ac,13);
  assert.equal(store.today().light,2);
  store.rebuildDaysFromSnaps();
  assert.equal(store.today().light,2);
  assert.equal(await store.pullServerSnaps(),false);
  assert.equal(store.today().ac,13);
  store.addRealTx('ac',10,null,'order');
  store.addRealTx('ac',10,null,'order');
  assert.equal(store.state.transactions.length,1);
  store.replaceBinding(account,true);
  assert.equal(store.state.transactions.length,1);
  store.unbindReal();
  store = load();
  assert.equal(store.state.settings.mode,'demo');
  assert.equal(store.state.real.studentId,'');
  assert.equal(store.today().ac,13);
  assert.equal(cleared,2);
  assert.equal(server.length,0);
  console.log('Store regression passed');
}
test().catch(err=>{console.error(err);process.exitCode=1;});
