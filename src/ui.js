// 菜单交互层：弹窗（设置/信息）· tooltip（ℹ）· toast 轻提示
import { Settings } from './settings.js';

export const REPO_URL = 'https://github.com/CLoneLING/snowdrift-chase';

const SETTING_LABEL = {
  gyro: { on: '陀螺仪转向 · 开', off: '陀螺仪转向 · 关' },
  sound: { on: '音效 · 开', off: '音效 · 关' },
  shake: { on: '屏幕震动 · 开', off: '屏幕震动 · 关' },
};

let modalId = null;

// ============ toast ============
export function toast(msg, kind = 'info') {
  const wrap = document.getElementById('toast-wrap');
  if (!wrap) return;
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  wrap.appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  setTimeout(() => {
    el.classList.remove('in');
    el.classList.add('out');
    setTimeout(() => el.remove(), 320);
  }, 2200);
  while (wrap.children.length > 3) wrap.firstChild.remove();
}

// ============ 弹窗 ============
export function isModalOpen() { return !!modalId; }

export function initUI(opts = {}) {
  const { onOpen, onClose, onClearBest, isTouch = false, best = () => 0 } = opts;

  function open(id) {
    const m = document.getElementById(id);
    if (!m) return;
    if (modalId === id) return;
    close();
    m.classList.remove('hidden');
    modalId = id;
    if (id === 'modal-settings') syncSettings();
    onOpen && onOpen(id);
  }

  function close() {
    if (!modalId) return;
    const m = document.getElementById(modalId);
    if (m) m.classList.add('hidden');
    modalId = null;
    onClose && onClose();
  }

  // 入口按钮
  document.getElementById('btn-settings')?.addEventListener('click', (e) => { e.stopPropagation(); open('modal-settings'); });
  document.getElementById('btn-info')?.addEventListener('click', (e) => { e.stopPropagation(); open('modal-info'); });

  // 关闭按钮 / 点击遮罩空白处关闭
  document.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', (e) => { e.stopPropagation(); close(); }));
  document.querySelectorAll('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) close(); }));

  // ---- 设置开关 ----
  function syncSettings() {
    document.querySelectorAll('[data-setting]').forEach((el) => {
      const on = !!Settings.get(el.dataset.setting);
      el.classList.toggle('on', on);
      el.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    const bl = document.getElementById('set-best-line');
    if (bl) bl.textContent = '当前 BEST ' + String(Math.floor(best())).padStart(6, '0');
    const gn = document.getElementById('set-gyro-note');
    if (gn) gn.textContent = isTouch ? '移动端：陀螺仪可用' : '当前为键鼠模式，陀螺仪仅移动端生效';
  }

  document.querySelectorAll('[data-setting]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const key = el.dataset.setting;
      const v = !Settings.get(key);
      Settings.set(key, v);
      syncSettings();
      const lb = SETTING_LABEL[key];
      if (lb) toast(`${lb[v ? 'on' : 'off']}`, v ? 'ok' : 'info');
      if (key === 'gyro' && !isTouch && v) toast('陀螺仪仅移动端生效', 'warn');
    });
  });

  // 清除最佳纪录
  document.getElementById('btn-clear-best')?.addEventListener('click', (e) => {
    e.stopPropagation();
    onClearBest && onClearBest();
    syncSettings();
    toast('最佳纪录已清除', 'warn');
  });

  // 复制仓库链接
  document.getElementById('btn-copy-repo')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(REPO_URL);
        toast('仓库链接已复制', 'ok');
      } else {
        const ta = document.createElement('textarea');
        ta.value = REPO_URL;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        toast('仓库链接已复制', 'ok');
      }
    } catch (_) {
      toast('复制失败，请长按链接手动复制', 'bad');
    }
  });

  // ---- tooltip（ℹ）：桌面 hover / 移动端点按 ----
  document.addEventListener('pointerdown', (e) => {
    const t = e.target instanceof Element ? e.target.closest('.tip') : null;
    if (!t) return;
    e.preventDefault();
    e.stopPropagation();
    const wasOpen = t.classList.contains('tip-open');
    document.querySelectorAll('.tip.tip-open').forEach((x) => x.classList.remove('tip-open'));
    if (!wasOpen) t.classList.add('tip-open');
  }, true);

  document.addEventListener('pointerdown', (e) => {
    const t = e.target instanceof Element ? e.target.closest('.tip') : null;
    if (t) return;
    document.querySelectorAll('.tip.tip-open').forEach((x) => x.classList.remove('tip-open'));
  });

  // 打开设置面板时刷新一次开关状态
  document.getElementById('btn-settings')?.addEventListener('pointerup', () => setTimeout(syncSettings, 0));

  return { open, close, isOpen: isModalOpen, syncSettings, toast };
}
