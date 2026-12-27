window.CampusUI = (() => {
  const I = key => CampusIcons[key] || '';
  function mini(k){
   const design={
   elec:`<path d="M9 8h24a5 5 0 0 1 5 5v22a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V13a5 5 0 0 1 5-5" fill="#ffdf99" stroke="#98612d"/><path d="M10 15h12M11 32v-8m5 8v-5m5 5v-3" stroke="#98612d"/><path fill="#ffb146" stroke="#804625" d="M35 4 21 24h9l-4 17 17-23h-10Z"/><path stroke="#fff1c6" d="m32 12-5 8"/>`,
   ykt:`<path fill="#95ccfe" stroke="#245489" d="M10 32a9 9 0 0 1 0-18 11 11 0 0 1 21-1c13-1 14 17 4 19Z"/><path fill="#d1eeff" stroke="none" d="M7 24q-2-7 7-7 4-11 14-6-7-1-9 10-7-1-12 3"/><path stroke="#245489" d="M11 32h4m20 0h-5"/><path stroke="#2372cd" stroke-width="3" d="m14 28-2 7m11-9-4 15m12-13-2 8"/>`,
   grades:`<path fill="#ace0d4" stroke="#1e6b65" d="M9 7h28v32H9a3 3 0 0 1-3-3V10q0-3 3-3Z"/><path fill="#ebfffa" stroke="#1e6b65" d="M12 4h26v32H12Z"/><path d="M18 11h13m-13 5h7" stroke="#317769"/><path stroke="none" fill="#4caf96" d="M16 25h4v7h-4zm7-3h4v10h-4zm7-4h4v14h-4Z"/><circle cx="35" cy="34" r="8" fill="#ffcc76" stroke="#845322"/><path d="m31 34 2 2 5-5" stroke="#845322"/>`,
   washer:`<rect x="7" y="4" width="30" height="37" rx="4" stroke="#4d5696" fill="#cbd0ff"/><path fill="#edf1ff" stroke="#4d5696" d="M7 13V8q0-4 4-4h22q4 0 4 4v5Z"/><path d="M12 9h7m11 0h1" stroke="#4d5696"/><circle cx="22" cy="26" r="10" fill="#f1f8ff" stroke="#4d5696"/><path d="M15 26q4-4 8-1t6-2a7.4 7.4 0 0 1-14 3" fill="#62bdf2" stroke="none"/><path d="M37 14v9m-4-4h8" stroke="#4d5696"/>`,
   lib:`<path d="M5 11h35v29q-11-4-18 0-7-4-17 0Z" fill="#8eafdd" stroke="#244c83"/><path d="M4 8q12-3 18 2 7-5 18-2v27q-10-3-18 1-7-4-18-1Z" fill="#d0e9ff" stroke="#244c83"/><path stroke="#244c83" d="M22 10v26M9 16q5-1 8 1m-8 5q5-1 8 1"/><path d="M29 6v16l3-3 3 3V6Z" fill="#ffad64" stroke="#864320"/>`,
   all:`<rect x="5" y="5" width="14" height="14" rx="4" fill="#bed8fc" stroke="#35547d"/><rect x="26" y="5" width="14" height="14" rx="7" fill="#ffda91" stroke="#785638"/><rect x="5" y="26" width="14" height="14" rx="4" fill="#a6ded3" stroke="#316b68"/><path d="M33 26v14m-7-7h14" stroke="#3d5b83" stroke-width="3"/>`
   }
   return design[k]?`<svg class="serviceArt" aria-hidden="true" viewBox="0 0 45 45" fill="none" stroke-width="1.55">${design[k]}</svg>`:I(Campus.find(k)?.icon||'apps')
  }
  function engraving(){return `<svg class="fine" aria-hidden="true" viewBox="0 0 250 93" preserveAspectRatio="none" fill="none" stroke="currentColor" stroke-width=".55">${Array.from({length:29},(_,i)=>`<path d="M0 ${45+i*3} C${77+i*2} ${118-i*4},${155-i*1.2} ${-95+i*8},260 ${10+i*3}"/>`).join('')}</svg>`}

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
  return { scene, icon, engraving };
})();
