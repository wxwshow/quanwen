// 渲染层与主进程共用同一份 rules.json，避免字号范围、主题等规则各写一份。
import rules from './rules.json';

export { rules };
export const FONT_MIN = rules.fontSize.min;
export const FONT_MAX = rules.fontSize.max;
export const FONT_DEFAULT = rules.fontSize.default;
export const THEMES = rules.themes;
export const ANSWER_LANGUAGES = rules.answerLanguages;

export const clampFontSize = (value, fallback = FONT_DEFAULT) => {
  const size = Math.round(Number(value));
  return Number.isFinite(size) ? Math.min(FONT_MAX, Math.max(FONT_MIN, size)) : fallback;
};
export const validTheme = (value, fallback = 'light') => THEMES.some((item) => item.id === value) ? value : fallback;
export const validLanguage = (value) => ANSWER_LANGUAGES.some((item) => item.id === value) ? value : 'auto';
