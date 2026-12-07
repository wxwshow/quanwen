import { bridge } from './bridge.js';
import { FONT_MIN, FONT_MAX, FONT_DEFAULT, THEMES, clampFontSize, validTheme } from './rules.js';

export { FONT_MIN, FONT_MAX, FONT_DEFAULT, THEMES, clampFontSize, validTheme };
export const resolveTheme = (theme) => theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme;

export function initAppearance(initial) {
  let current = { fontSize: clampFontSize(initial?.fontSize), theme: validTheme(initial?.theme) };
  let appliedTheme;
  const apply = () => {
    const root = document.documentElement;
    const theme = resolveTheme(current.theme);
    const themeChanged = appliedTheme !== undefined && theme !== appliedTheme;
    // 主题切换帧内禁用过渡，避免旧主题背景与新主题文字交叉淡化出低对比中间态。
    if (themeChanged) root.classList.add('theme-switch');
    root.dataset.theme = theme;
    root.style.fontSize = `${current.fontSize}px`;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0C1018' : '#ECF2FA');
    appliedTheme = theme;
    if (themeChanged) {
      void root.offsetWidth;
      requestAnimationFrame(() => root.classList.remove('theme-switch'));
    }
  };
  apply();
  bridge.onSettings((next) => { current = { fontSize: clampFontSize(next.fontSize), theme: validTheme(next.theme) }; apply(); });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', apply);
  // macOS 窗口失焦态：失去焦点时侧栏高亮与主强调色自然柔和退灰
  const syncFocus = () => document.documentElement.classList.toggle('window-inactive', !document.hasFocus());
  window.addEventListener('focus', syncFocus);
  window.addEventListener('blur', syncFocus);
}
