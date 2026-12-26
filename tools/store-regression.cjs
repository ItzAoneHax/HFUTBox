const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const file = fs.readFileSync(require('node:path').join(__dirname,'../js/store.js'),'utf8');
const data = new Map();
const localStorage = {
  getItem:k=>data.get(k) || null, setItem:(k,v)=>data.set(k,v), removeItem:k=>data.delete(k)
};
let cleared = 0;
let alarmCancelled = 0;
let server = [];
const mock = {
  HXNative:{clearAuth(){cleared++;},cancelWasherAlarm(){alarmCancelled++;}},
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

  // 常用洗衣机：去重保存、置顶排序、备注截断与移除
  store.saveWasherDevice({deviceNo:'XL001',tag:'ad',name:'1号机',location:'北三1F',deviceType:4});
  store.saveWasherDevice({deviceNo:'XL002',tag:'ad',name:'2号机',location:'北三2F',deviceType:6});
  store.updateWasherDevice('XL001',{alias:'北三1楼左二',pinned:true});
  store.saveWasherDevice({deviceNo:'XL001',tag:'ad',name:'1号机',location:'北三1F新',deviceType:4});
  let devs = store.washerDevices();
  assert.equal(devs[0].deviceNo,'XL001');
  assert.equal(devs[0].alias,'北三1楼左二');
  assert.equal(devs[0].pinned,true);
  assert.equal(devs[0].location,'北三1F新');
  for (let i=3;i<=15;i++) store.saveWasherDevice({deviceNo:'XL'+i,location:'测试'+i});
  assert.equal(store.washerDevices().length,12);
  assert.equal(store.washerDevices()[0].deviceNo,'XL001');
  store.removeWasherDevice('XL001');
  assert(!store.washerDevices().some(d=>d.deviceNo==='XL001'));

  // 洗衣完成倒计时：创建、标记已提醒、清理与超时自动失效
  const now = Date.now();
  const t = store.setWasherTimer({deviceNo:'XL002',label:'北三2F',modeName:'标准洗',startAt:now,endAt:now+1800000,mins:30});
  assert.equal(t.mins,30);
  assert.equal(store.getWasherTimer().notified,false);
  store.markWasherTimerNotified();
  assert.equal(store.getWasherTimer().notified,true);
  store.clearWasherTimer();
  assert.equal(store.getWasherTimer(),null);
  assert.equal(alarmCancelled,1);
  // 过期超过 30 分钟自动清理
  store.state.washerTimer = {id:'old',endAt:now-31*60*1000,startAt:now-61*60*1000,mins:30};
  assert.equal(store.getWasherTimer(),null);

  // 新用户引导状态：全新安装默认为 false，老版本迁移或已有本机业务数据默认 true
  data.clear();
  let fresh = load();
  assert.equal(fresh.state.settings.onboardingDone, false);
  fresh.updateSettings({onboardingDone: true});
  assert.equal(load().state.settings.onboardingDone, true);

  // 旧版存档无 onboardingDone 字段时自动置 true（不打扰升级老用户）
  data.clear();
  data.set('hfutbox-v1', JSON.stringify({ version: 2, settings: { mode: 'demo', theme: 'dark' } }));
  assert.equal(load().state.settings.onboardingDone, true);

  // 已有课表等业务缓存但尚无 hfutbox-v1 时同样视作已有数据
  data.clear();
  data.set('portal.e5.meta', JSON.stringify({ studentId: 1 }));
  assert.equal(load().state.settings.onboardingDone, true);

  console.log('Store regression passed');
}
test().catch(err=>{console.error(err);process.exitCode=1;});
