/* =========================================================
 * 折线图组件：原生 Canvas 绘制，iOS 风格
 *  - 平滑曲线 + 渐变面积填充
 *  - 指示器（十字线 + 圆点 + 气泡提示）
 * ========================================================= */
(function () {
  'use strict';

  const DAY_NAMES = ['日', '一', '二', '三', '四', '五', '六'];

  class LineChart {
    /**
     * @param canvas  <canvas>
     * @param tip     提示气泡 DOM 元素
     * @param options { series: [{key,label,color,data:[{x:label,y:value}],fill}] }
     */
    constructor(canvas, tip, options) {
      this.cv = canvas;
      canvas.chartInstance = this;
      this.ctx = canvas.getContext('2d');
      this.tip = tip;
      this.opts = options;
      this.padL = 40; this.padR = 20; this.padT = 18; this.padB = 26;
      this.hoverIdx = -1;

      canvas.tabIndex = 0;
      canvas.setAttribute('role','slider');
      canvas.setAttribute('aria-label','每日用电');
      canvas.setAttribute('aria-valuemin','1');
      this._bindEvents();
      if (window.ResizeObserver) {
        this.observer = new ResizeObserver(() => {
          if (canvas.isConnected && canvas.clientWidth) {
            this._clearHover();
            this.resize();
          } else this.observer.disconnect();
        });
        this.observer.observe(canvas);
      }
      this.resize();
    }

    setData(series) {
      this.opts.series = series;
      const last = series[0]?.data.length||1;
      this.cv.setAttribute('aria-valuemax',last);
      this._announce(last-1);
      this.hoverIdx = -1;
      this.hideTip();
      this.resize();   // 重新量宽并绘制，避免容器尺寸变化后画布为空
    }

    resize() {
      const r = this.cv.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      this.w = r.width; this.h = this.opts.height || 220;
      this.cv.width = Math.round(this.w * dpr);
      this.cv.height = Math.round(this.h * dpr);
      this.cv.style.height = this.h + 'px';
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.draw();
    }

    _calc() {
      const s = this.opts.series;
      const n = Math.max(...s.map(x => x.data.length), 0);
      const allVals = s.flatMap(x => x.data.map(d => d.y));
      let max = Math.max(...allVals, 1);
      let min = Math.min(...allVals, 0);
      max = Math.ceil(max * 1.2 * 10) / 10;          // 顶部留 20% 空间
      if (max - min < 0.5) max = min + 0.5;
      const iw = this.w - this.padL - this.padR;
      const ih = this.h - this.padT - this.padB;
      const x = i => this.padL + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
      const y = v => this.padT + ih - ((v - min) / (max - min)) * ih;
      this.n = n; this.min = min; this.max = max; this.x = x; this.y = y;
    }

    /* canvas 不能直接用 CSS 变量，从根元素 computedStyle 实时取主题色 */
    static css(name, fb) {
      try { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fb; }
      catch (e) { return fb; }
    }

    draw() {
      if (!this.opts.series || !this.opts.series.length) return;
      const ctx = this.ctx;
      this._calc();
      ctx.clearRect(0, 0, this.w, this.h);

      /* --- 横向网格与 Y 轴刻度 --- */
      ctx.font = '500 10.5px ' + getComputedStyle(document.body).fontFamily;
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      const ticks = 4;
      for (let i = 0; i <= ticks; i++) {
        const v = this.min + ((this.max - this.min) * i) / ticks;
        const gy = this.y(v);
        ctx.strokeStyle = LineChart.css('--chart-grid', 'rgba(60,60,67,.08)');
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(this.padL - 6, gy + .5);
        ctx.lineTo(this.w - this.padR, gy + .5);
        ctx.stroke();
        ctx.fillStyle = LineChart.css('--chart-axis', '#A7A7AC');
        ctx.fillText(v % 1 === 0 ? String(v) : v.toFixed(1), this.padL - 10, gy);
      }

      /* --- X 轴标签（自动抽样）--- */
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      const step = Math.ceil(this.n / Math.max(2,Math.min(8,Math.floor((this.w-this.padL-this.padR+34) / 34))));
      for (let i = 0; i < this.n; i += step) {
        const lbl = this.opts.series[0].data[i].x;
        ctx.fillStyle = LineChart.css('--chart-axis', '#A7A7AC');
        ctx.fillText(lbl, this.x(i), this.h - 8);
      }

      /* --- 各序列 --- */
      this.opts.series.forEach(sr => this._drawSeries(sr));

      /* --- 指示器 --- */
      if (this.hoverIdx >= 0 && this.hoverIdx < this.n) this._drawHover();
    }

    /* 单调三次插值的切线（同 d3 curveMonotoneX）：切线取相邻区间斜率的受限值，
     * 保证曲线不会冲出相邻数据点范围 —— 修复 Catmull-Rom 在
     * "前几天全为 0、末日有值"时平坦段下沉到 0 以下的过冲问题 */
    _tangents(pts) {
      const n = pts.length;
      const ms = [];
      for (let i = 0; i < n - 1; i++) ms.push((pts[i + 1].y - pts[i].y) / (pts[i + 1].x - pts[i].x));
      const tan = new Array(n);
      if (n === 2) { tan[0] = tan[1] = ms[0]; return tan; }
      for (let i = 1; i < n - 1; i++) {
        const s0 = ms[i - 1], s1 = ms[i];
        tan[i] = (Math.sign(s0) + Math.sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), Math.abs(s0 + s1) / 2);
      }
      tan[0] = (3 * ms[0] - tan[1]) / 2;
      tan[n - 1] = (3 * ms[n - 2] - tan[n - 2]) / 2;
      return tan;
    }

    _smoothPath(pts) {
      const ctx = this.ctx;
      const tan = this._tangents(pts);
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 0; i < pts.length - 1; i++) {
        const dx = (pts[i + 1].x - pts[i].x) / 3;
        ctx.bezierCurveTo(pts[i].x + dx, pts[i].y + tan[i] * dx,
                          pts[i + 1].x - dx, pts[i + 1].y - tan[i + 1] * dx,
                          pts[i + 1].x, pts[i + 1].y);
      }
    }

    _drawSeries(sr) {
      const ctx = this.ctx;
      const pts = sr.data.map((d, i) => ({ x: this.x(i), y: this.y(d.y) }));
      if (!pts.length) return;

      if (pts.length === 1) {
        ctx.beginPath();
        ctx.arc(pts[0].x, pts[0].y, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = sr.color;
        ctx.fill();
        return;
      }

      // 面积渐变：沿同一条平滑曲线填充，与折线完全贴合
      if (sr.fill !== false) {
        const g = ctx.createLinearGradient(0, this.padT, 0, this.h - this.padB);
        g.addColorStop(0, sr.color + '3D');
        g.addColorStop(1, sr.color + '05');
        ctx.beginPath();
        this._smoothPath(pts);
        ctx.lineTo(pts[pts.length - 1].x, this.h - this.padB);
        ctx.lineTo(pts[0].x, this.h - this.padB);
        ctx.closePath();
        ctx.fillStyle = g;
        ctx.fill();
      }

      // 平滑曲线
      ctx.beginPath();
      this._smoothPath(pts);
      ctx.strokeStyle = sr.color;
      ctx.lineWidth = 2.6;
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.stroke();
    }

    _drawHover() {
      const ctx = this.ctx;
      const hx = this.x(this.hoverIdx);
      ctx.save();
      ctx.strokeStyle = LineChart.css('--chart-grid', 'rgba(60,60,67,.22)');
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx + .5, this.padT - 4);
      ctx.lineTo(hx + .5, this.h - this.padB);
      ctx.stroke();
      ctx.restore();

      this.opts.series.forEach(sr => {
        const d = sr.data[this.hoverIdx];
        if (!d) return;
        const py = this.y(d.y);
        ctx.beginPath();
        ctx.arc(hx, py, 9, 0, Math.PI * 2);
        ctx.fillStyle = sr.color + '33';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(hx, py, 4.6, 0, Math.PI * 2);
        ctx.fillStyle = LineChart.css('--chart-tip', '#fff');
        ctx.fill();
        ctx.beginPath();
        ctx.arc(hx, py, 3.4, 0, Math.PI * 2);
        ctx.fillStyle = sr.color;
        ctx.fill();
      });
    }

    /* ---------- 交互 ---------- */
    _announce(i) {
      const summary = this.opts.series.map(s=>s.label+' '+s.data[i]?.y+' 度').join('，');
      this.cv.setAttribute('aria-valuenow',i+1);
      this.cv.setAttribute('aria-valuetext',(this.opts.dates?.[i]||'')+' '+summary);
    }

    _bindEvents() {
      this.cv.addEventListener('keydown',e=>{
        const index = this.hoverIdx<0 ? this.n-1 : this.hoverIdx;
        const targets = {ArrowLeft:index-1, ArrowRight:index+1, Home:0, End:this.n-1};
        if (!Object.hasOwnProperty.call(targets,e.key)) return;
        e.preventDefault();
        this.hoverIdx = Math.min(this.n-1,Math.max(0,targets[e.key]));
        this.draw();
        this.showTip();
      });
      this.cv.addEventListener('blur',()=>this._clearHover());
      const move = e => {
        clearTimeout(this.hideTimer);
        const r = this.cv.getBoundingClientRect();
        const px = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
        if (px < this.padL - 14 || px > this.w - this.padR + 14) return this._clearHover();
        const iw = this.w - this.padL - this.padR;
        const idx = Math.round(((px - this.padL) / iw) * (this.n - 1));
        const clamped = Math.max(0, Math.min(this.n - 1, idx));
        if (clamped !== this.hoverIdx) {
          this.hoverIdx = clamped;
          this.draw();
          this.showTip();
        }

      };
      const leave = () => this._clearHover();
      this.cv.addEventListener('mousemove', move);
      this.cv.addEventListener('touchstart', move, { passive: true });
      this.cv.addEventListener('touchmove', move, { passive: true });
      this.cv.addEventListener('mouseleave', leave);
      // 单点松手后保留读数，给触屏用户留出阅读时间。
      this.cv.addEventListener('touchend', () => {
        clearTimeout(this.hideTimer);
        this.hideTimer = setTimeout(leave,2200);
      });
      this.cv.addEventListener('touchcancel', leave);
    }

    _clearHover() {
      if (this.hoverIdx !== -1) {
        this.hoverIdx = -1;
        this.draw();
        this.hideTip();
      }
    }

    showTip() {
      const i = this.hoverIdx;
      this._announce(i);
      const rows = this.opts.series
        .filter(s => s.data[i] != null)
        .map(s => `<div class="ct-row"><i style="background:${s.color}"></i>${s.label} <b>${s.data[i].y}</b> 度</div>`)
        .join('');
      const full = this.opts.dates ? this.opts.dates[i] : '';
      const wd = full ? ` 周${DAY_NAMES[new Date(full + 'T12:00:00').getDay()]}` : '';
      this.tip.innerHTML = `<div class="ct-date">${this.opts.series[0].data[i].x}${wd}</div>${rows}`;
      const px = this.x(i);
      const y = Math.min(...this.opts.series.map(s=>this.y(s.data[i].y)));
      const half = this.tip.offsetWidth/2;
      this.tip.style.left = Math.max(half,Math.min(this.w-half,px))+'px';
      this.tip.style.top = Math.max(this.tip.offsetHeight+14,y)+'px';
      this.tip.style.transform = y < this.tip.offsetHeight+14 && this.h-y>this.tip.offsetHeight+14
        ? 'translate(-50%, 0)' : '';
      if (this.tip.style.transform) this.tip.style.top = (y+12)+'px';
      this.tip.classList.add('show');
    }

    hideTip() { this.tip.classList.remove('show'); }
  }

  window.LineChart = LineChart;
})();
