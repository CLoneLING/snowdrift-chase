// HUD 更新（中英混排）
import { CFG } from './config.js?v=2';
import { clamp } from './utils.js';

export class HUD {
  constructor() {
    this.hpFill = document.getElementById('hp-fill');
    this.hpNum = document.getElementById('hp-num');
    this.timer = document.getElementById('timer');
    this.stars = document.getElementById('stars');
    this.heatFill = document.getElementById('heat-fill');
    this.score = document.getElementById('score');
    this.speedo = document.getElementById('speed-val');
    this.combo = document.getElementById('combo');
    this.best = document.getElementById('menu-best');
    this.driftPop = document.getElementById('drift-pop');
    this.warn = document.getElementById('warn');
    this.heliWarn = document.getElementById('heli-warn');
    this._popT = 0;
    this._lastCombo = '';
  }

  update(dt, g) {
    const hp = clamp(g.hp, 0, CFG.HP_MAX);
    this.hpFill.style.width = (hp / CFG.HP_MAX * 100) + '%';
    this.hpFill.classList.toggle('low', hp < 30);
    if (this.hpNum) this.hpNum.textContent = Math.ceil(hp);

    const t = g.time;
    const mm = String(Math.floor(t / 60)).padStart(2, '0');
    const ss = String(Math.floor(t % 60)).padStart(2, '0');
    const ms = String(Math.floor((t % 1) * 100)).padStart(2, '0');
    this.timer.textContent = `${mm}:${ss}.${ms}`;

    // 星级
    const stars = g.stars;
    const sTxt = '★'.repeat(stars) + '☆'.repeat(CFG.HEAT_MAX - stars);
    if (this._stars !== sTxt) { this.stars.textContent = sTxt; this._stars = sTxt; }
    // heat 为连续 0..5，stars=floor(heat)，进度=小数部分
    const toNext = stars >= CFG.HEAT_MAX ? 1 : clamp(g.heat - stars, 0, 1);
    this.heatFill.style.width = toNext * 100 + '%';

    this.score.textContent = String(Math.floor(g.score)).padStart(6, '0');
    this.speedo.textContent = String(Math.round(g.speedKmh)).padStart(3, '0');

    const combo = g.combo > 1 ? `COMBO ×${g.combo}` : '';
    if (combo !== this._lastCombo) {
      this.combo.textContent = combo;
      this.combo.classList.toggle('on', !!combo);
      this._lastCombo = combo;
    }

    // 漂移飘字
    if (g.driftScorePending > 0) {
      this.driftPop.classList.add('on');
      this.driftPop.textContent = `DRIFT +${g.driftScorePending}`;
      g.driftScorePending = 0;
      this._popT = 0.8;
    } else if (this._popT > 0) {
      this._popT -= dt;
      if (this._popT <= 0) this.driftPop.classList.remove('on');
    }

    this.warn.classList.toggle('on', !!g.aimed);
    this.heliWarn.classList.toggle('on', !!g.heliWarn);
  }

  setBest(v) {
    if (this.best) this.best.textContent = `BEST ${String(Math.floor(v)).padStart(6, '0')}`;
  }
}
