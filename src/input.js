// 键盘 + 触屏 + 陀螺仪输入
import { clamp } from './utils.js';
import { Settings } from './settings.js';

export class Input {
  constructor() {
    this.keys = new Set();
    this.steer = 0;        // -1 左 … +1 右
    this.brake = false;
    this.drift = false;
    this.restartPressed = false;
    this.startPressed = false;
    this.gyro = 0;         // 陀螺仪转向
    this.gyroOn = false;
    // UA 分流：仅手机/平板 UA 走触屏模式；PC（含触屏笔记本）= 键鼠模式，不显示触屏按钮与陀螺仪提示
    const ua = navigator.userAgent;
    this.isTouch = /Android|iPhone|iPod|Mobile|Windows Phone|Silk|Opera Mini/i.test(ua)
      || (/iPad/.test(ua))
      || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
    if (this.isTouch) document.body.classList.add('touch');
    this.pausePressed = false;

    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'KeyR') this.restartPressed = true;
      if (e.code === 'Escape' || e.code === 'KeyP') this.pausePressed = true;
      if (e.code === 'Enter' || e.code === 'Space') {
        this.startPressed = true;
        if (e.code === 'Space') e.preventDefault();
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());

    if (this.isTouch) this._initTouch();
  }

  _initTouch() {
    const bind = (id, on, off) => {
      const el = document.getElementById(id);
      if (!el) return;
      const down = (e) => { e.preventDefault(); el.classList.add('on'); on(); };
      const up = (e) => { e.preventDefault(); el.classList.remove('on'); off(); };
      el.addEventListener('touchstart', down, { passive: false });
      el.addEventListener('touchend', up, { passive: false });
      el.addEventListener('touchcancel', up, { passive: false });
      el.addEventListener('mousedown', down);
      el.addEventListener('mouseup', up);
      el.addEventListener('mouseleave', up);
    };
    this._touchL = false; this._touchR = false;
    bind('t-left', () => this._touchL = true, () => this._touchL = false);
    bind('t-right', () => this._touchR = true, () => this._touchR = false);
    bind('t-brake', () => this._touchBrake = true, () => this._touchBrake = false);
    bind('t-drift', () => this._touchDrift = true, () => this._touchDrift = false);
    bind('btn-start', () => this.startPressed = true, () => {});
    bind('btn-restart', () => this.restartPressed = true, () => {});

    // 陀螺仪转向（可选，受设置开关控制）
    const hint = document.getElementById('gyro-hint');
    const enableGyro = async () => {
      if (!Settings.get('gyro')) return;
      try {
        if (typeof DeviceOrientationEvent !== 'undefined' &&
            typeof DeviceOrientationEvent.requestPermission === 'function') {
          const r = await DeviceOrientationEvent.requestPermission();
          if (r !== 'granted') return;
        }
        addEventListener('deviceorientation', (e) => {
          if (e.gamma == null) return;
          if (!Settings.get('gyro')) return;
          this.gyroOn = true;
          this.gyro = clamp(e.gamma / 28, -1, 1);
          if (hint) hint.classList.add('on');
        });
      } catch (_) { /* 无陀螺仪 */ }
    };
    // iOS 需要一次手势授权
    document.getElementById('t-left')?.addEventListener('touchstart', function once() {
      enableGyro();
      document.removeEventListener('touchstart', once);
    });
    // 设置里关闭陀螺仪：立即停用并隐藏提示
    Settings.on((k) => {
      if (k === 'gyro' && !Settings.get('gyro')) {
        this.gyroOn = false;
        this.gyro = 0;
        if (hint) hint.classList.remove('on');
      }
    });
  }

  poll() {
    let s = 0;
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) s -= 1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) s += 1;
    if (this._touchL) s -= 1;
    if (this._touchR) s += 1;
    if (Settings.get('gyro') && this.gyroOn && Math.abs(this.gyro) > 0.12 && s === 0) s = this.gyro;
    this.steer = clamp(s, -1, 1);
    this.brake = this.keys.has('ArrowDown') || this.keys.has('KeyS') || !!this._touchBrake;
    this.drift = this.keys.has('Space') || this.keys.has('ShiftLeft') || !!this._touchDrift;
  }

  consumeStart() { const v = this.startPressed; this.startPressed = false; return v; }
  consumeRestart() { const v = this.restartPressed; this.restartPressed = false; return v; }
  consumePause() { const v = this.pausePressed; this.pausePressed = false; return v; }
}
