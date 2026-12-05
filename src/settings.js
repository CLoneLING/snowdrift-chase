// 用户设置：本地持久化（localStorage），设置项改动会广播给订阅者
const KEY = 'snowdrift_settings';

const DEFAULTS = {
  gyro: true,    // 移动端陀螺仪转向
  sound: true,   // 音效
  shake: true,   // 屏幕震动
};

const listeners = new Set();

function read() {
  const out = { ...DEFAULTS };
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const o = JSON.parse(raw);
      for (const k of Object.keys(DEFAULTS)) {
        if (Object.prototype.hasOwnProperty.call(o, k)) out[k] = o[k];
      }
    }
  } catch (_) { /* 隐私模式等场景，忽略 */ }
  return out;
}

export const Settings = {
  data: read(),

  get(k) { return this.data[k]; },

  set(k, v) {
    if (this.data[k] === v) return false;
    this.data[k] = v;
    this.save();
    for (const fn of listeners) fn(k, v, this.data);
    return true;
  },

  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch (_) {}
  },

  reset() {
    this.data = { ...DEFAULTS };
    try { localStorage.removeItem(KEY); } catch (_) {}
    for (const fn of listeners) fn('*', null, this.data);
  },

  on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
};
