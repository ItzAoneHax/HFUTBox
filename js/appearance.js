/* 配色、封面光影、氛围质感、字号与交互偏好。
 * 内置 10 套 35mm 电影光影四色主题（含原图 40 个标定色号）、6 套经典校园主题与自适应对比度的自定义配色。 */
window.Appearance = (() => {
  const HEX_RE = /^#[0-9a-fA-F]{6}$/;
  const normHex = (v, fb) => (typeof v === 'string' && HEX_RE.test(v.trim()) ? v.trim().toUpperCase() : fb);
  const hexToRgb = h => {
    const s = h.slice(1);
    return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
  };
  const rgbToHex = ([r, g, b]) => '#' + [r, g, b]
    .map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
  const mixHex = (a, b, t) => {
    const A = hexToRgb(a), B = hexToRgb(b);
    return rgbToHex([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]);
  };
  const relLum = h => {
    const [r, g, b] = hexToRgb(h).map(v => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const ensureContrast = (fg, bg, minRatio, toward) => {
    let cur = fg;
    for (let i = 1; i <= 24 && contrast(cur, bg) < minRatio; i++) {
      cur = mixHex(fg, toward, Math.min(1, i * 0.04));
    }
    return cur;
  };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  /* [key, group, name, en, film, desc, stops:[c1,c2,c3,c4], solid, night, start, end, paper, nightBg] */
  const specs = [
    ['tokyo', 'film', '东京雨夜', 'Tokyo Midnight', 'Kodak 500T · Rainy Neon',
      '钠灯暖意透过湿润翠绿雨幕漫开',
      ['#F4E6D2', '#E59654', '#1F6E6A', '#0A1114'], '#1F6E6A', '#E59654', '#1F6E6A', '#E59654', '#F8F4ED', '#0A1114'],
    ['california', 'film', '加州薄雾', 'California Haze', 'Portra 400 · Pacific Dusk',
      '海岸暖杏暮色溶入紫罗兰薄雾',
      ['#FCE3C4', '#E08266', '#6A587B', '#181722'], '#6A587B', '#E08266', '#6A587B', '#E08266', '#FCF5EC', '#181722'],
    ['hongkong', 'film', '花样年华', 'Hong Kong 1962', 'Kodak 500T · Corridor Tungsten',
      '走廊钨丝暖光渗入绯红丝绒与湿翠暗影',
      ['#F7DFC2', '#B23532', '#265952', '#120A0A'], '#B23532', '#E5897C', '#265952', '#B23532', '#FAF3EA', '#120A0A'],
    ['paris', 'film', '巴黎拂晓', 'Parisian Dawn', 'Nouvelle Vague · Morning',
      '淡石灰石晨雾染上一抹低饱和玫瑰天光',
      ['#F8F2EC', '#D6A4A8', '#5E758E', '#171C24'], '#556B84', '#D6A4A8', '#5E758E', '#D6A4A8', '#F8F2EC', '#171C24'],
    ['arrakis', 'film', '沙丘鎏金', 'Arrakis Gold', '70mm · Desert Horizon',
      '藏红花香料尘雾融进阳光沙丘香槟金',
      ['#FAF0DC', '#E2AF6F', '#9E5B34', '#1A130F'], '#9E5B34', '#E2AF6F', '#9E5B34', '#E2AF6F', '#FAF4E8', '#1A130F'],
    ['seoul', 'film', '首尔暮色', 'Seoul Afterglow', 'CineStill 800T · Blue Hour',
      '柔粉兰暮色停驻在钴蓝汉江倒影之上',
      ['#F2EDF6', '#D47B9E', '#3A589C', '#0C1020'], '#3A589C', '#D47B9E', '#3A589C', '#D47B9E', '#F4F0F8', '#0C1020'],
    ['nordic', 'film', '北欧冬峡', 'Nordic Winter', 'Overcast · Fjord Mist',
      '冰川银雾轻拂过深邃峡湾云杉林',
      ['#EFF4F6', '#9CB8C6', '#335B5E', '#0D171C'], '#335B5E', '#9CB8C6', '#335B5E', '#9CB8C6', '#EFF4F6', '#0D171C'],
    ['roman', 'film', '罗马午后', 'Roman Afternoon', 'Portra 400 · Travertine Sun',
      '烈日烘焙的罗马陶红与橄榄庭院荫影相映',
      ['#FAF1E1', '#D97B54', '#5E6B47', '#1C1612'], '#5E6B47', '#D97B54', '#5E6B47', '#D97B54', '#FAF4EA', '#1C1612'],
    ['solitude', 'film', '深海孤舟', 'Ocean Solitude', 'Silent · Atlantic Drift',
      '海沫银光掠过午夜深邃大西洋海面',
      ['#EAF3F5', '#78B0BE', '#244A73', '#07111F'], '#244A73', '#78B0BE', '#244A73', '#78B0BE', '#EEF5F7', '#07111F'],
    ['silver', 'film', '银盐暗房', 'Silver Gelatin', 'Ilford HP5 · Monochrome',
      '纯粹银调光影雕琢静谧暗房建筑线条',
      ['#F4F3EE', '#BAB8B1', '#545558', '#0D0E10'], '#545558', '#BAB8B1', '#545558', '#BAB8B1', '#F4F3EE', '#0D0E10'],

    ['sky', 'classic', '晴空', 'Clear Sky', '经典校园',
      '工大晴空清朗基调',
      ['#EDF4FF', '#398BF5', '#2246B3', '#101622'], '#225BCC', '#97BAFF', '#2246B3', '#398BF5', '#F2F6FC', '#101622'],
    ['jade', 'classic', '翡翠湖', 'Emerald Lake', '经典校园',
      '翡翠湖畔清透碧色',
      ['#E6F7F4', '#159885', '#075950', '#0D1918'], '#08735F', '#65DCCA', '#075950', '#159885', '#EFF7F5', '#0D1918'],
    ['ocean', 'classic', '深海', 'Deep Ocean', '经典校园',
      '宁静湛蓝与青碧渐变',
      ['#E8F6FB', '#0C9CB1', '#0C496D', '#0C1720'], '#02678D', '#78D9FF', '#0C496D', '#0C9CB1', '#EFF6FA', '#0C1720'],
    ['iris', 'classic', '鸢尾', 'Iris Violet', '经典校园',
      '柔和紫罗兰与靛蓝',
      ['#F3EEFF', '#9371ED', '#4E319F', '#151223'], '#6944C4', '#C6AAFF', '#4E319F', '#9371ED', '#F6F3FC', '#151223'],
    ['rose', 'classic', '海棠', 'Begonia Rose', '经典校园',
      '春日海棠绯红光韵',
      ['#FCEBF1', '#E56789', '#8F255E', '#1E1118'], '#B03465', '#FF9DC1', '#8F255E', '#E56789', '#FCF3F6', '#1E1118'],
    ['orange', 'classic', '落日', 'Campus Sunset', '经典校园',
      '教学楼余晖暖橘色调',
      ['#FEF2E6', '#ED8742', '#99351E', '#1D1410'], '#AB4415', '#FFB486', '#99351E', '#ED8742', '#FCF5EF', '#1D1410']
  ];

  const themes = Object.fromEntries(specs.map(([key, group, name, en, film, desc, stops, solid, night, start, end, paper, nightBg]) => [
    key, { key, group, name, en, film, desc, stops, solid, night, start, end, paper, nightBg }
  ]));
  const filmKeys = specs.filter(s => s[1] === 'film').map(s => s[0]);
  const classicKeys = specs.filter(s => s[1] === 'classic').map(s => s[0]);

  /* 兼容旧版 palettes 结构：每项依次为 [名称, 主色, 夜间前景, 渐变起止色, 浅色背景] */
  const palettes = Object.fromEntries(
    Object.values(themes).map(t => [t.key, [t.name, t.solid, t.night, t.start, t.end, t.paper]])
  );

  const DEFAULT_CUSTOM = { primary: '#1F6E6A', secondary: '#E59654' };
  function getCustomColors() {
    const raw = Store.state.settings.customColors || {};
    return {
      primary: normHex(raw.primary, DEFAULT_CUSTOM.primary),
      secondary: normHex(raw.secondary, DEFAULT_CUSTOM.secondary)
    };
  }
  function buildCustomTheme(pair) {
    const p = normHex(pair?.primary, DEFAULT_CUSTOM.primary);
    const s = normHex(pair?.secondary, DEFAULT_CUSTOM.secondary);
    const solid = ensureContrast(p, '#FFFFFF', 4.65, '#0B0E14');
    const nightBg = mixHex('#0C0E14', solid, 0.16);
    const nightCard = mixHex(nightBg, '#FFFFFF', 0.09);
    const night = ensureContrast(s, nightCard, 5.2, '#FFFFFF');
    const c1 = mixHex('#FFFFFF', s, 0.14);
    const paper = mixHex('#FFFFFF', s, 0.08);
    return {
      key: 'custom', group: 'custom', name: '自定义', en: 'Custom Studio',
      film: '自适应 WCAG 对比度', desc: '按自选双色自动生成日夜表面与光影渐变',
      stops: [c1, s, solid, nightBg],
      solid, night, start: solid, end: s, paper, nightBg
    };
  }

  const choices = {
    theme: { auto: '跟随系统', light: '浅色', dark: '深色' },
    accent: Object.assign(
      { sky: '晴空' },
      Object.fromEntries(Object.values(themes).map(t => [t.key, t.name])),
      { custom: '自定义' }
    ),
    scene: { campus: '钟楼', lake: '湖畔', cinema: '光影', plain: '纯色' },
    atmosphere: { soft: '柔和', immersive: '沉浸', pure: '纯净' },
    iconStyle: { color: '彩绘', mono: '同色', line: '线框' },
    typeface: { modern: '现代', system: '系统' },
    textSize: { normal: '标准', large: '大', larger: '特大' },
    density: { normal: '舒展', compact: '紧凑' },
    motion: { system: '跟随系统', reduce: '减少动效' }
  };
  const defaults = Object.fromEntries(
    Object.entries(choices).map(([key, options]) => [key, Object.keys(options)[0]])
  );

  function get() {
    const settings = Store.state.settings;
    return Object.fromEntries(Object.keys(choices).map(k => [k,
      Object.hasOwnProperty.call(choices[k], settings[k]) ? settings[k] : defaults[k]]));
  }

  function activeTheme(prefs = get()) {
    if (prefs.accent === 'custom') return buildCustomTheme(getCustomColors());
    return themes[prefs.accent] || themes.sky;
  }

  function filmGradientCss(stops) {
    const [c1, c2, c3, c4] = stops;
    return `radial-gradient(ellipse 78% 110% at 92% 18%, ${c1}D8 0%, transparent 56%),` +
      `radial-gradient(ellipse 72% 96% at 68% 72%, ${c2}EB 0%, transparent 66%),` +
      `linear-gradient(112deg, ${c4} 0%, ${c3} 46%, ${c2} 100%)`;
  }

  function apply() {
    const root = document.documentElement;
    const prefs = get();
    const systemDark = window.HXNative?.systemNight
      ? HXNative.systemNight() : matchMedia('(prefers-color-scheme:dark)').matches;
    const dark = prefs.theme === 'dark' || (prefs.theme === 'auto' && systemDark);
    const t = activeTheme(prefs);
    const [c1, c2, c3, c4] = t.stops;
    const bg = prefs.atmosphere === 'pure'
      ? (dark ? '#0D0F12' : '#F5F6F8')
      : (dark ? t.nightBg : t.paper);
    const vars = {
      '--solid': t.solid,
      '--ios-blue': dark ? t.night : t.solid,
      '--start': t.start,
      '--end': t.end,
      '--c1': c1,
      '--c2': c2,
      '--c3': c3,
      '--c4': c4,
      '--deep': c4,
      '--ios-bg': bg
    };
    Object.assign(root.dataset, prefs, { theme: dark ? 'dark' : 'light' });
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = bg;
    return dark;
  }

  async function copyHex(hex, toast) {
    try {
      await navigator.clipboard.writeText(hex);
      if (toast) toast('已复制色号 ' + hex);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = hex; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try {
        if (!document.execCommand('copy')) throw Error();
        if (toast) toast('已复制色号 ' + hex);
      } catch {
        if (toast) toast('复制失败，请手动记录 ' + hex, false);
      }
      ta.remove();
    }
  }

  function swatchDotHtml(stops) {
    return stops.map(c => `<i style="background:${c}"></i>`).join('');
  }

  function inspectorHtml(t) {
    const I = window.CampusIcons || {};
    return `
      <div class="pi-head">
        <div class="pi-meta">
          <div class="pi-title"><b>${esc(t.name)}</b><span>${esc(t.en)}</span></div>
          <small>${esc(t.film)} · ${esc(t.desc)}</small>
        </div>
        <button type="button" class="pi-shuffle" id="shuffleTheme" title="随机切换一套电影光影配色">
          ${I.spark || ''}<span>换一套</span>
        </button>
      </div>
      <div class="pi-chips" role="group" aria-label="当前主题四色色号">
        ${t.stops.map(hex => `
          <button type="button" class="hex-chip" data-copy-hex="${hex}" title="复制 ${hex}">
            <i style="background:${hex}"></i><span>${hex}</span>
          </button>`).join('')}
      </div>`;
  }

  function render(p, { setupSeg, applyTheme, serviceGrid, confirmAction, toast }) {
    const prefs = get();
    const cur = activeTheme(prefs);
    const custom = getCustomColors();
    const I = window.CampusIcons || {};
    const seg = (key, label) => `
      <div class="style-line">
        <span>${label}</span>
        <div class="seg" ${key === 'theme' ? 'id="setTheme"' : ''} role="group" aria-label="${label}" data-setting="${key}">
          ${Object.entries(choices[key]).map(([v, name]) =>
            `<button class="seg-item ${prefs[key] === v ? 'active' : ''}" data-value="${v}">${name}</button>`
          ).join('')}
        </div>
      </div>`;
    const today = new Date();
    const filmCards = filmKeys.map(k => {
      const t = themes[k];
      return `
        <button type="button" class="film-card" data-accent-key="${k}" aria-pressed="${k === prefs.accent}" title="${esc(t.name)} · ${esc(t.en)}" aria-label="${esc(t.name)}">
          <span class="film-swatch" style="background:${filmGradientCss(t.stops)}">
            <span class="film-tick" aria-hidden="true">${I.tick || ''}</span>
          </span>
          <span class="film-info">
            <span class="film-name">${esc(t.name)}</span>
            <span class="film-dots" aria-hidden="true">${swatchDotHtml(t.stops)}</span>
          </span>
          <span class="film-en">${esc(t.en)}</span>
        </button>`;
    }).join('');
    const classicSwatches = classicKeys.map(k => {
      const t = themes[k];
      return `
        <button type="button" data-accent-key="${k}" aria-pressed="${k === prefs.accent}" title="${esc(t.name)}" aria-label="${esc(t.name)}" style="--swatch:${t.solid};--night:${t.night};--first:${t.start};--last:${t.end}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12l4 4 8-8" stroke="white" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.6"/></svg>
        </button>`;
    }).join('');

    p.innerHTML = `
      <div class="customize">
        <div class="look-preview-col">
          <section class="look-sample" inert aria-hidden="true">
            <div class="campus-banner">
              <div class="banner-date">${today.getMonth() + 1} 月 ${today.getDate()} 日　周${'日一二三四五六'[today.getDay()]}</div>
              <h2>合肥工业大学</h2>
              <div class="look-banner-tag" id="lookBannerTag">${esc(cur.name)} · ${esc(cur.film)}</div>
            </div>
            ${serviceGrid(Campus.groups[0].items)}
            <div class="look-mini-row">
              <span class="look-mini-pill">进行中</span>
              <b>高等数学A（上）</b>
              <small>翠七教304</small>
            </div>
          </section>
          <section class="card palette-inspector" id="paletteInspector">
            ${inspectorHtml(cur)}
          </section>
        </div>

        <div class="look-controls">
          <section class="group">
            ${seg('theme', '模式')}
            <div class="palette-block">
              <div class="palette-subhead">
                <span>电影光影</span>
                <small>35mm · 10 组四色渐变</small>
              </div>
              <div class="film-grid" role="group" aria-label="电影光影主题色">
                ${filmCards}
              </div>
            </div>
            <div class="style-line palette-line">
              <span>经典色</span>
              <div class="swatches" role="group" aria-label="经典校园与自定义主题色">
                ${classicSwatches}
                <button type="button" class="swatch-custom" data-accent-key="custom" aria-pressed="${prefs.accent === 'custom'}" title="自定义双色" aria-label="自定义配色" style="--swatch:${cur.solid};--night:${cur.night};--first:${custom.primary};--last:${custom.secondary}">
                  ${I.edit || ''}
                </button>
              </div>
            </div>
            <div class="custom-builder" id="customBuilder" ${prefs.accent === 'custom' ? '' : 'hidden'}>
              <div class="cb-row">
                <label class="cb-pick">
                  <span>主色调</span>
                  <span class="cb-input-wrap">
                    <input type="color" id="cbPrimary" value="${custom.primary}" aria-label="自定义主色调">
                    <code id="cbPrimaryHex">${custom.primary}</code>
                  </span>
                </label>
                <label class="cb-pick">
                  <span>光影辅色</span>
                  <span class="cb-input-wrap">
                    <input type="color" id="cbSecondary" value="${custom.secondary}" aria-label="自定义光影辅色">
                    <code id="cbSecondaryHex">${custom.secondary}</code>
                  </span>
                </label>
              </div>
              <div class="cb-foot">
                <small>已按 WCAG 标准自动校准日夜对比度</small>
                <button type="button" class="text-link cb-swap" id="cbSwap">互换双色</button>
              </div>
            </div>
          </section>

          <section class="group">
            ${seg('scene', '封面')}
            ${seg('atmosphere', '氛围')}
            ${seg('iconStyle', '图标')}
          </section>

          <section class="group">
            ${seg('typeface', '字体')}
            ${seg('textSize', '字号')}
            ${seg('density', '间距')}
            ${seg('motion', '动效')}
          </section>
          <button class="btn ghost" id="resetLook">恢复默认外观</button>
        </div>
      </div>`;

    const inspector = p.querySelector('#paletteInspector');
    const bannerTag = p.querySelector('#lookBannerTag');
    const customBox = p.querySelector('#customBuilder');
    const customBtn = p.querySelector('.swatch-custom');
    const cbPrimary = p.querySelector('#cbPrimary');
    const cbSecondary = p.querySelector('#cbSecondary');
    const cbPrimaryHex = p.querySelector('#cbPrimaryHex');
    const cbSecondaryHex = p.querySelector('#cbSecondaryHex');
    const accentBtns = p.querySelectorAll('[data-accent-key]');

    const wireInspector = () => {
      inspector.querySelectorAll('[data-copy-hex]').forEach(btn => {
        btn.onclick = () => copyHex(btn.dataset.copyHex, toast);
      });
      const sh = inspector.querySelector('#shuffleTheme');
      if (sh) sh.onclick = () => {
        const curKey = get().accent;
        const pool = filmKeys.filter(k => k !== curKey);
        const nextKey = pool[Math.floor(Math.random() * pool.length)] || filmKeys[0];
        selectAccent(nextKey);
        if (toast) toast('已切换至 ' + themes[nextKey].name);
      };
    };

    const syncUi = () => {
      const next = activeTheme();
      const key = get().accent;
      accentBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.accentKey === key)));
      if (bannerTag) bannerTag.textContent = `${next.name} · ${next.film}`;
      if (inspector) {
        inspector.innerHTML = inspectorHtml(next);
        wireInspector();
      }
      if (customBox) customBox.hidden = key !== 'custom';
      const pair = getCustomColors();
      if (customBtn) {
        customBtn.style.setProperty('--first', pair.primary);
        customBtn.style.setProperty('--last', pair.secondary);
        customBtn.style.setProperty('--swatch', next.solid);
        customBtn.style.setProperty('--night', next.night);
      }
    };

    const update = (key, value) => {
      Store.updateSettings({ [key]: value });
      applyTheme();
      syncUi();
    };

    const selectAccent = key => {
      if (key === 'custom' && !Store.state.settings.customColors) {
        const prev = activeTheme();
        const seeded = { primary: prev.stops[2], secondary: prev.stops[1] };
        Store.updateSettings({ customColors: seeded, accent: 'custom' });
        if (cbPrimary) cbPrimary.value = seeded.primary;
        if (cbSecondary) cbSecondary.value = seeded.secondary;
        if (cbPrimaryHex) cbPrimaryHex.textContent = seeded.primary;
        if (cbSecondaryHex) cbSecondaryHex.textContent = seeded.secondary;
        applyTheme();
        syncUi();
        return;
      }
      update('accent', key);
    };

    p.querySelectorAll('.style-line').forEach(line => {
      const key = line.querySelector('[data-setting]')?.dataset.setting;
      if (key) setupSeg(line, v => update(key, v));
    });
    accentBtns.forEach(btn => {
      btn.onclick = () => selectAccent(btn.dataset.accentKey);
    });

    const onCustomInput = () => {
      const nextPair = {
        primary: normHex(cbPrimary.value, DEFAULT_CUSTOM.primary),
        secondary: normHex(cbSecondary.value, DEFAULT_CUSTOM.secondary)
      };
      cbPrimaryHex.textContent = nextPair.primary;
      cbSecondaryHex.textContent = nextPair.secondary;
      Store.updateSettings({ accent: 'custom', customColors: nextPair });
      applyTheme();
      syncUi();
    };
    if (cbPrimary) cbPrimary.oninput = onCustomInput;
    if (cbSecondary) cbSecondary.oninput = onCustomInput;
    const swapBtn = p.querySelector('#cbSwap');
    if (swapBtn) swapBtn.onclick = () => {
      const a = cbPrimary.value, b = cbSecondary.value;
      cbPrimary.value = b; cbSecondary.value = a;
      onCustomInput();
    };

    wireInspector();

    p.querySelector('#resetLook').onclick = () => confirmAction('恢复默认外观', '保留快捷栏和常用服务', () => {
      Store.updateSettings(Object.assign({}, defaults, { customColors: null }));
      applyTheme();
      render(p, { setupSeg, applyTheme, serviceGrid, confirmAction, toast });
    });
  }

  function label() {
    const prefs = get();
    return (choices.accent[prefs.accent] || '晴空') + ' · ' + choices.theme[prefs.theme];
  }

  return {
    apply, render, label, palettes, themes, filmKeys, classicKeys,
    choices, get, activeTheme, filmGradientCss
  };
})();
