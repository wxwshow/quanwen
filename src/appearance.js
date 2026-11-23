import { bridge } from './bridge.js';

export const FONT_MIN = 14;
export const FONT_MAX = 22;
export const FONT_DEFAULT = 16;
export const THEMES = [{ id: 'light', name: '浅色' }, { id: 'dark', name: '深色' }, { id: 'system', name: '跟随系统' }];

export const clampFontSize = (value) => {
  const size = Math.round(Number(value));
  return Number.isFinite(size) ? Math.min(FONT_MAX, Math.max(FONT_MIN, size)) : FONT_DEFAULT;
};
export const validTheme = (value) => THEMES.some((item) => item.id === value) ? value : 'light';
export const resolveTheme = (theme) => theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;

export function initAppearance(initial) {
  let current = { fontSize: clampFontSize(initial?.fontSize), theme: validTheme(initial?.theme) };
  const apply = () => {
    const root = document.documentElement;
    // 主题切换帧内禁用过渡，避免旧主题背景与新主题文字交叉淡化出低对比中间态
    root.classList.add('theme-switch');
    root.dataset.theme = resolveTheme(current.theme);
    root.style.fontSize = `${current.fontSize}px`;
    void root.offsetWidth;
    requestAnimationFrame(() => root.classList.remove('theme-switch'));
  };
  apply();
  bridge.onSettings((next) => { current = { fontSize: clampFontSize(next.fontSize), theme: validTheme(next.theme) }; apply(); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', apply);
}