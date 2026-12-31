window.CampusUI = (() => {
  const I = key => CampusIcons[key] || '';
  // 45px 原稿共用轮廓、纸张和徽标，缩到侧栏时仍保留主要色块。
  const blue = '#35547d', mint = '#226962', amber = '#845322', rose = '#953f57', violet = '#4d5696';
  const sky = '#b8dafe', jade = '#a6e4d6', gold = '#ffcf78', pink = '#ffb9c8', lilac = '#cbd0ff';
  const paper = '#f6faff';
  const path = (d,fill='none',stroke=blue) => `<path d="${d}" fill="${fill}" stroke="${stroke}"/>`;
  const box = (x,y,w,h,r,fill,stroke=blue) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}"/>`;
  const dot = (cx,cy,r,fill,stroke=blue) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" stroke="${stroke}"/>`;
  const check = path('m30 34 3 3 6-7','none',mint);
  const tick = dot(34,34,8,jade,mint)+check;
  const add = dot(34,34,8,gold,amber)+path('M30 34h8m-4-4v8','none',amber);
  const page = (fill,stroke) => box(7,6,28,34,3,fill,stroke)+box(11,3,27,34,3,paper,stroke)+path('M17 11h15M17 17h11M17 23h6','none',stroke);
  const calendar = (fill,stroke) => box(4,8,37,32,5,paper,stroke)+path('M4 18v-5q0-5 5-5h27q5 0 5 5v5Z',fill,stroke)+path('M13 4v8M32 4v8','none',stroke);
  const card = box(4,9,37,27,4,sky)+path('M5 15h35v5H5Z',blue,'none')+path('M10 29h9');
  const clock = dot(25,25,15,paper)+path('M25 15v11l6 3');
  const art = {
    bath: path('M22 3C18 11 7 21 7 27a15 15 0 0 0 30 0C37 20 26 10 22 3Z',jade,mint)+path('M10 28q6-6 13-2t11-1q0 13-12 14-10 0-12-11','#69bfe4','none')+path('m18 16-4 7M32 8h9m-4-4v8','none',mint),
    bills: path('M8 4h29v37l-5-4-5 4-5-4-5 4-4-4-5 4Z',lilac,violet)+path('M14 12h17M14 18h17M14 24h8','none',violet)+tick,
    paycode: box(4,4,37,37,7,sky)+box(10,10,9,9,1,paper)+box(26,10,9,9,1,paper)+box(10,26,9,9,1,paper)+path('M25 25h4v5h6m-10 5h5m5-10v1m0 9h-1'),
    authcode: box(4,9,37,27,4,jade,mint)+dot(15,20,4,paper,mint)+path('M8 30q6-11 14 0Z',paper,mint)+path('M25 17h10m-10 5h7','none',mint)+tick,
    cardbag: box(8,5,28,18,3,gold,amber)+box(4,12,36,27,5,lilac,violet)+box(25,21,17,10,3,paper,violet)+dot(30,26,1,violet,violet),
    billcard: page(gold,amber)+dot(33,33,9,gold,amber)+path('m29 28 4 5 4-5m-8 5h8m-8 3h8m-4-3v6','none',amber),
    lost: path('M12 20v-6a10 10 0 0 1 20 0v6h-5v-6a5 5 0 0 0-10 0v6Z',paper,rose)+box(6,18,32,23,5,pink,rose)+dot(22,27,3,paper,rose)+path('M22 30v5','none',rose),
    cardpwd: path('M25 28a11 11 0 1 1-8-8L33 4h8v9h-6v6h-5v4Z',gold,amber)+dot(13,30,4,paper,amber),
    bindcard:card+add,
    merc: box(7,16,31,24,3,jade,mint)+box(13,25,8,15,1,paper,mint)+box(25,25,8,8,1,paper,mint)+path('M3 16 9 5h27l6 11q0 9-10 4-5 4-10 0-5 4-10 0-9 4-9-4Z',gold,amber)+path('M12 19l3-13m7 13V6m10 13L29 6','none',amber),
    agenda: calendar(sky,blue)+path('M10 24h5m5 0h5m5 0h5M10 31h5m5 0h5')+tick,
    exams: page(pink,rose)+path('M21 38l2-7L38 16l5 5-15 15Z',gold,amber)+path('m23 31 5 5m7-17 5 5','none',amber),
    xg: box(4,4,16,16,4,lilac,violet)+box(25,4,16,16,4,jade,mint)+box(4,25,16,16,4,sky)+box(25,25,16,16,4,gold,amber)+path('M9 12h6m-3-3v6M29 33h8m-4-4v8'),
    portal: path('M4 39V19h10V9h17v10h10v20Z',sky)+path('M14 39V19m17 20V19m-22 6v7m27-7v7M18 39V29h9v10Z',paper)+dot(22.5,18,5,paper)+path('M22 15v3h2M17 8V3h10v5Z',pink,rose),
    weather: dot(29,16,10,gold,amber)+path('M29 2v2m13 12h-1M16 6l3 3m20-2-2 2','none',amber)+path('M11 39a8 8 0 0 1 0-16 11 11 0 0 1 21 2 7 7 0 1 1 2 14Z',sky)+path('M9 30q1-4 6-4 1-6 8-6','none',paper),
    schedule:calendar(pink,rose)+path('M14 34V21l17 3-17 5',gold,amber),
    xdtf:box(5,6,34,34,7,lilac,violet)+path('M26 3 11 25h11l-4 17 16-23H23Z',gold,amber),
    tasks:box(7,6,31,35,4,jade,mint)+box(14,3,17,7,3,paper,mint)+path('m13 19 2 2 4-5m-6 14 2 2 4-5m4-8h9m-9 11h9','none',mint),
    focus:dot(22,25,16,pink,rose)+path('M22 10Q12 1 8 7l10 5-5 4 10-2 8 3-3-6 8-5q-8-2-14 4Z',jade,mint)+dot(22,27,10,paper,rose)+path('M22 20v7l5 2','none',rose),
    countdown:path('M7 40h23M13 40V4','none',rose)+path('M13 6q7-4 14 0t13 0v18q-6 4-13 0t-14 0Z',pink,rose)+path('M19 12h7m-7 5h11','none',rose),
    gpa:box(7,3,31,39,5,lilac,violet)+box(12,8,21,10,2,paper,violet)+path('M12 25h8m-4-4v8m9-4h7m-19 7 6 6m0-6-6 6m12-5h7m-7 4h7','none',violet),
    oracle:box(6,8,27,33,4,lilac,violet)+box(12,4,27,33,4,paper,violet)+path('m25 9 3 8 7 3-7 3-3 8-3-8-6-3 6-3Z',gold,amber),
    nfc:box(4,5,22,35,4,sky)+path('M10 10h10m-7 25h4M11 27V17l8 10V17')+path('M31 14q8 8 0 16m5-21q12 13 0 26','none',mint),
    messages:box(4,9,37,28,4,sky)+path('m5 12 17 13 18-13M6 35l12-13m21 13L27 22')+dot(36,10,6,pink,rose),
    profile:dot(22,15,10,sky)+path('M5 40a17 13 0 0 1 34 0Z',jade,mint),
    records:page(sky,blue)+tick, recharge:card+add, trend:box(4,5,36,34,5,jade,mint)+path('M11 31V21h5v10m4 0V16h5v15m4 0V11h5v20Z',paper,mint),
    xgqj:clock,
   elec:`<path d="M9 8h24a5 5 0 0 1 5 5v22a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V13a5 5 0 0 1 5-5" fill="#ffdf99" stroke="#98612d"/><path d="M10 15h12M11 32v-8m5 8v-5m5 5v-3" stroke="#98612d"/><path fill="#ffb146" stroke="#804625" d="M35 4 21 24h9l-4 17 17-23h-10Z"/><path stroke="#fff1c6" d="m32 12-5 8"/>`,
   ykt:`<path fill="#95ccfe" stroke="#245489" d="M10 32a9 9 0 0 1 0-18 11 11 0 0 1 21-1c13-1 14 17 4 19Z"/><path fill="#d1eeff" stroke="none" d="M7 24q-2-7 7-7 4-11 14-6-7-1-9 10-7-1-12 3"/><path stroke="#245489" d="M11 32h4m20 0h-5"/><path stroke="#2372cd" stroke-width="3" d="m14 28-2 7m11-9-4 15m12-13-2 8"/>`,
   cx:`<path fill="#a6e4d6" stroke="#226962" d="M10 21v12c0 3.2 5.6 6 12.5 6S35 36.2 35 33V21l-12.5 6Z"/><path fill="#95ccfe" stroke="#245489" d="M3.5 16.5 22.5 7l19 9.5L22.5 26Z"/><path fill="#d1eeff" stroke="none" d="M9.5 16.2 22.5 10l9.5 4.8-9.5 4.7Z"/><path stroke="#245489" d="M38.5 18.5V31"/><circle cx="38.5" cy="33.5" r="3" fill="#ffcf78" stroke="#845322"/>`,
   grades:`<path fill="#ace0d4" stroke="#1e6b65" d="M9 7h28v32H9a3 3 0 0 1-3-3V10q0-3 3-3Z"/><path fill="#ebfffa" stroke="#1e6b65" d="M12 4h26v32H12Z"/><path d="M18 11h13m-13 5h7" stroke="#317769"/><path stroke="none" fill="#4caf96" d="M16 25h4v7h-4zm7-3h4v10h-4zm7-4h4v14h-4Z"/><circle cx="35" cy="34" r="8" fill="#ffcc76" stroke="#845322"/><path d="m31 34 2 2 5-5" stroke="#845322"/>`,
   washer:`<rect x="7" y="4" width="30" height="37" rx="4" stroke="#4d5696" fill="#cbd0ff"/><path fill="#edf1ff" stroke="#4d5696" d="M7 13V8q0-4 4-4h22q4 0 4 4v5Z"/><path d="M12 9h7m11 0h1" stroke="#4d5696"/><circle cx="22" cy="26" r="10" fill="#f1f8ff" stroke="#4d5696"/><path d="M15 26q4-4 8-1t6-2a7.4 7.4 0 0 1-14 3" fill="#62bdf2" stroke="none"/><path d="M37 14v9m-4-4h8" stroke="#4d5696"/>`,
   lib:`<path d="M5 11h35v29q-11-4-18 0-7-4-17 0Z" fill="#8eafdd" stroke="#244c83"/><path d="M4 8q12-3 18 2 7-5 18-2v27q-10-3-18 1-7-4-18-1Z" fill="#d0e9ff" stroke="#244c83"/><path stroke="#244c83" d="M22 10v26M9 16q5-1 8 1m-8 5q5-1 8 1"/><path d="M29 6v16l3-3 3 3V6Z" fill="#ffad64" stroke="#864320"/>`,
   all:`<rect x="5" y="5" width="14" height="14" rx="4" fill="#bed8fc" stroke="#35547d"/><rect x="26" y="5" width="14" height="14" rx="7" fill="#ffda91" stroke="#785638"/><rect x="5" y="26" width="14" height="14" rx="4" fill="#a6ded3" stroke="#316b68"/><path d="M33 26v14m-7-7h14" stroke="#3d5b83" stroke-width="3"/>`
  };
  const related = {
    feedback:'messages', appearance:'xg', settings:'gpa', onboarding:'countdown', offlinecode:'paycode',
    codesort:'xg', devices:'nfc', logs:'records', xgjj:'agenda', xgtz:'bills', xgxx:'messages', xgzs:'portal',
    xgzc:'grades', xgjxj:'billcard', xgry:'oracle', xgkns:'authcode', xgqgzx:'merc', xgdk:'cardbag'
  };
  function mini(k) {
   const drawing = art[related[k] || k];
   return drawing?`<svg class="serviceArt" aria-hidden="true" viewBox="0 0 45 45" fill="none" stroke-width="1.55" stroke-linejoin="round" stroke-linecap="round">${drawing}</svg>`:I(Campus.find(k)?.icon||'apps')
  }
  function engraving(){return `<svg class="fine" aria-hidden="true" viewBox="0 0 250 93" preserveAspectRatio="none" fill="none" stroke="currentColor" stroke-width=".55">${Array.from({length:29},(_,i)=>`<path d="M0 ${45+i*3} C${77+i*2} ${118-i*4},${155-i*1.2} ${-95+i*8},260 ${10+i*3}"/>`).join('')}</svg>`}

  // 滚筒和花洒贴右下角绘制，给上方的更新时间留白。
  function servicePattern(kind) {
    const drawing = kind === 'washer' ? `
      <circle cx="126" cy="106" r="72" fill="currentColor" fill-opacity=".12"/>
      <circle cx="126" cy="106" r="68" stroke-opacity=".6"/>
      <circle cx="126" cy="106" r="56"/>
      <path d="M40 106a86 86 0 0 1 106-84M202 66a86 86 0 0 1 10 40M78 77a56 56 0 0 1 36-26" stroke-width="2.5"/>
      <path d="M70 110c34-37 73 23 112-10a56 56 0 0 1-112 10Z" fill="currentColor" fill-opacity=".26"/>
      <path d="M72 121c31-34 66 23 109-12m-98 25c27-23 59 14 95-9"/>
      <circle cx="143" cy="87" r="8"/><circle cx="157" cy="74" r="3"/>
      <circle cx="26" cy="78" r="6"/><path d="M40 45q0 10-10 10 10 0 10 10 0-10 10-10-10 0-10-10Z" fill="currentColor"/>` : `
      <path d="M224 46h-49q-19 0-28 16l6 3q7-12 22-12h49" fill="currentColor" fill-opacity=".18"/>
      <g transform="translate(140 81) rotate(27)">
        <path d="M-6-17v-6H6v6M-24-3q4-15 24-15T24-3Z" fill="currentColor" fill-opacity=".22"/>
        <path d="M-16-7q4-6 12-7" stroke-width="2"/>
        <rect x="-28" y="-3" width="56" height="7" rx="3.5" fill="currentColor" fill-opacity=".42"/>
        ${[-3,-2,-1,0,1,2,3].map(i=>`<path d="M${i*7} 10l${i*4} ${37-i*3}" stroke-width="2" stroke-dasharray="${i%2?'3 6':'9 6'}"/>`).join('')}
      </g>
      <path d="M0 125Q51 105 114 120T224 108V136H0Z" fill="currentColor" fill-opacity=".19"/>
      <path d="M0 134Q51 114 114 129T224 117" stroke-opacity=".75"/>
      <path d="M84 57q0 10-10 10 10 0 10 10 0-10 10-10-10 0-10-10Z" fill="currentColor"/>
      <circle cx="187" cy="92" r="5"/><circle cx="199" cy="79" r="2.5"/>`;
    return `<svg class="service-pattern" aria-hidden="true" viewBox="0 0 220 136" preserveAspectRatio="xMaxYMax meet" fill="none"
      stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">${drawing}</svg>`;
  }

  function scene(date, week = '') {
    const h = date.getHours();
    return `<div class="campus-scene${h >= 17 && h < 19 ? ' dusk' : ''}">
      <div class="campus-date"><b>${date.getMonth()+1}</b>月 <b>${date.getDate()}</b>日</div>
      <div class="campus-week">${['星期日','星期一','星期二','星期三','星期四','星期五','星期六'][date.getDay()]}${week ? ' · ' + week : ''}</div>
    </div>`;
  }
  function icon(key) {
    if (document.documentElement.dataset.iconStyle === 'color') return mini(key);
    return I(Campus.find(key)?.icon || 'apps');
  }
  // 各服务入口共用首页图标和用户选择的校园封面。
  function accessHeader(key, title) {
    return `<div class="campus-access-head">
      <span aria-hidden="true">${icon(key)}</span><h2>${title}</h2>
    </div>`;
  }
  return { scene, icon, engraving, servicePattern, accessHeader };
})();
