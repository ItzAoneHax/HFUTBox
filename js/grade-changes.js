// 仅保留每门课最后一次有效结果和未读变化，不保存整张成绩单。
window.GradeChanges = (() => {
  const key = 'portal.e5.grades.v1';
  const owner = () => Store.state.settings.webvpnUser || '';
  const identity = c => JSON.stringify([c.code || c.name,c.clazz || '']);
  const value = c => c.pending ? null : String(c.grade).trim();
  let request = 0;

  function read() {
    try {
      const data = JSON.parse(localStorage.getItem(key));
      if (owner() && data?.user===owner() && data.terms) return data;
    } catch {}
    return {user:owner(),terms:{}};
  }
  function write(data) {
    if (!data.user || data.user!==owner()) return false;
    try { localStorage.setItem(key,JSON.stringify(data)); return true; }
    catch { return false; }
  }

  function record(dataId,semId,list,latest) {
    const data = read();
    if (!data.user || !dataId || semId==null || !list.length ||
        list.some(c=>!c.name || (!c.pending && (c.grade==null || !value(c))))) return [];
    if (String(data.dataId)!==String(dataId)) {
      data.terms={};
      data.dataId=String(dataId);
      delete data.latest;
    }
    const term='term.'+semId;
    const previous=data.terms[term];
    // 保留暂时缺行的记录。不能区分的同课同班记录不作差分，避免排序变化误报。
    const entries={...previous};
    const counts=new Map();
    for (const c of list) {
      const id=identity(c);
      counts.set(id,(counts.get(id)||0)+1);
    }
    const changes=list.map(c=>{
      const id=identity(c);
      if (counts.get(id)>1) { delete entries[id]; return null; }
      const old=previous?.[id], grade=value(c);
      let change=old?.change;
      if (previous && grade!==old?.grade) {
        if (grade===null) change=old ? '转为待出分' : '';
        else change=old?.grade==null ? '新出分' : '成绩更正';
      }
      entries[id]={grade,change};
      return change;
    });
    data.terms[term]=entries;
    if (latest) {
      data.latest=term;
      data.unread=changes.filter(Boolean).length;
      data.checked=Date.now();
    }
    return write(data) ? changes : [];
  }

  function acknowledge(dataId,semId) {
    const data=read();
    if (data.dataId!==String(dataId)) return false;
    const term='term.'+semId;
    for (const entry of Object.values(data.terms[term]||{})) delete entry.change;
    if (data.latest===term) data.unread=0;
    return write(data);
  }

  function setWatch(enabled) {
    const data=read();
    data.watch=enabled;
    request++;
    return write(data);
  }
  function unread() {
    const data=read();
    return data.watch && Number.isInteger(data.unread) ? data.unread : 0;
  }

  // 仅在首页前台、用户已选择提醒时检查。显式查分、切换账号或关闭提醒使旧请求失效。
  async function check() {
    const data=read();
    if (!data.watch || document.hidden || Date.now()-(data.checked||0)<30*60000) return;
    data.checked=Date.now();
    if (!write(data)) return;
    const token=++request;
    const valid=()=>token===request && data.user===owner() && !document.hidden;
    try {
      const {dataId,semesters}=await WebVpn.E5.gradeSemesters({quiet:true});
      if (!valid() || !semesters.length || String(dataId)!==data.dataId) return;
      const id=semesters[0].id;
      const {list}=await WebVpn.E5.gradeSheet(dataId,id,{quiet:true});
      if (valid()) record(dataId,id,list,true);
    } catch { /* 静默查询失败不动历史，不弹登录窗口。 */ }
  }
  return {record,acknowledge,unread,check,setWatch,enabled:()=>!!read().watch,cancel:()=>{request++;}};
})();
