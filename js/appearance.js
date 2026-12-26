/* 配色、首页插画、字号和交互偏好。只接受这里列出的值。
 * 每套色板依次为名称、主色、夜间前景、渐变起止色与浅色背景。 */
window.Appearance = (() => {
  const palettes = {
    sky:    ['晴空','#225bcc','#97baff','#2246b3','#398bf5','#f2f6fc'],
    jade:   ['翡翠湖','#08735f','#65dcca','#075950','#159885','#eff7f5'],
    ocean:  ['深海','#02678d','#78d9ff','#0c496d','#0c9cb1','#eff6fa'],
    iris:   ['鸢尾','#6944c4','#c6aaff','#4e319f','#9371ed','#f6f3fc'],
    rose:   ['海棠','#b03465','#ff9dc1','#8f255e','#e56789','#fcf3f6'],
    orange: ['落日','#ab4415','#ffb486','#99351e','#ed8742','#fcf5ef']
  };
  const choices = {
    theme:{auto:'跟随系统', light:'浅色', dark:'深色'},
    accent:Object.fromEntries(Object.entries(palettes).map(([k,v])=>[k,v[0]])),
    scene:{campus:'钟楼',lake:'湖畔',plain:'纯色'},
    iconStyle:{color:'彩绘',mono:'同色',line:'线框'},
    typeface:{modern:'现代',system:'系统'},
    textSize:{normal:'标准',large:'大',larger:'特大'},
    density:{normal:'舒展',compact:'紧凑'},
    motion:{system:'跟随系统',reduce:'减少动效'}
  };
  const defaults = Object.fromEntries(Object.entries(choices).map(([key,options])=>[key,Object.keys(options)[0]]));
  function get() {
    const settings = Store.state.settings;
    return Object.fromEntries(Object.keys(choices).map(k=>[k,
      Object.hasOwnProperty.call(choices[k],settings[k]) ? settings[k] : defaults[k]]));
  }
  function apply() {
    const root = document.documentElement, prefs = get();
    const systemDark = window.HXNative?.systemNight
      ? HXNative.systemNight() : matchMedia('(prefers-color-scheme:dark)').matches;
    const dark = prefs.theme === 'dark' || (prefs.theme === 'auto' && systemDark);
    const [,solid,night,start,end,paper] = palettes[prefs.accent];
    const vars = {
      '--solid':solid, '--ios-blue':dark ? night : solid, '--start':start, '--end':end,
      '--ios-bg':dark ? '#101622' : paper
    };
    Object.assign(root.dataset,prefs,{theme:dark ? 'dark' : 'light'});
    for (const [k,v] of Object.entries(vars)) root.style.setProperty(k,v);
    document.querySelector('meta[name="theme-color"]').content = vars['--ios-bg'];
    return dark;
  }
  function render(p, {setupSeg,applyTheme,serviceGrid,confirmAction}) {
    const prefs = get();
    const seg = (key,label) => `
      <div class="style-line">
        <span>${label}</span>
        <div class="seg" ${key === 'theme'?'id="setTheme"':''} role="group" aria-label="${label}" data-setting="${key}">
          ${Object.entries(choices[key]).map(([v,name])=>`<button class="seg-item ${prefs[key]===v?'active':''}" data-value="${v}">${name}</button>`).join('')}
        </div>
      </div>`;
    const today = new Date();
    p.innerHTML = `
      <div class="customize">
        <section class="look-sample" inert aria-hidden="true">
          <div class="campus-banner">
            <div class="banner-date">${today.getMonth()+1} 月 ${today.getDate()} 日　周${'日一二三四五六'[today.getDay()]}</div>
            <h2>合肥工业大学</h2>
          </div>
          ${serviceGrid(Campus.groups[0].items)}
        </section>
        <div class="look-controls">
          <section class="group">
            ${seg('theme','模式')}
            <div class="style-line palette-line">
              <span>主题色</span><div class="swatches" role="group" aria-label="主题色">
              ${Object.entries(palettes).map(([k,[name,solid,night,start,end]])=>`
                <button data-accent-key="${k}" aria-pressed="${k===prefs.accent}" title="${name}" aria-label="${name}" style="--swatch:${solid};--night:${night};--first:${start};--last:${end}">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12l4 4 8-8" stroke="white" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.6"/></svg>
                </button>`).join('')}
              </div>
            </div>
            ${seg('scene','封面')}
            ${seg('iconStyle','图标')}
          </section>
          <section class="group">
            ${seg('typeface','字体')}
            ${seg('textSize','字号')}
            ${seg('density','间距')}
            ${seg('motion','动效')}
          </section>
          <button class="btn ghost" id="resetLook">恢复默认外观</button>
        </div>
      </div>`;
    const update = (key,value) => {
      Store.updateSettings({[key]:value});
      applyTheme();
    };
    p.querySelectorAll('.style-line').forEach(line => {
      const key = line.querySelector('[data-setting]')?.dataset.setting;
      if (key) setupSeg(line, v=>update(key,v));
    });
    const swatches = p.querySelectorAll('[data-accent-key]');
    swatches.forEach(button => button.onclick = () => {
      swatches.forEach(b=>b.setAttribute('aria-pressed',b === button));
      update('accent',button.dataset.accentKey);
    });
    p.querySelector('#resetLook').onclick = () => confirmAction('恢复默认外观','保留快捷栏和常用服务',()=>{
      Store.updateSettings(defaults);
      applyTheme();
      render(p,{setupSeg,applyTheme,serviceGrid,confirmAction});
    });
  }
  function label() {
    const prefs = get();
    return choices.accent[prefs.accent]+' · '+choices.theme[prefs.theme];
  }
  return {apply,render,label,palettes,choices,get};
})();
