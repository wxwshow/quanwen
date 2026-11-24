'use strict';

// 主进程侧的设置规则，与渲染层共用 src/rules.json。
const rules = require('../src/rules.json');

const clampFontSize = (value, fallback = rules.fontSize.default) => {
  const size = Math.round(Number(value));
  return Number.isFinite(size) ? Math.min(rules.fontSize.max, Math.max(rules.fontSize.min, size)) : fallback;
};
const validTheme = (value, fallback = 'light') => rules.themes.some((item) => item.id === value) ? value : fallback;

function normalizePreferences(input = {}) {
  const systemPrompt = typeof input.systemPrompt === 'string' ? input.systemPrompt.replace(/\r\n?/g, '\n').trim() : '';
  if (systemPrompt.length > rules.systemPromptMax) throw new Error(`自定义提示词不能超过 ${rules.systemPromptMax} 个字符。`);
  const answerLanguage = rules.answerLanguages.some((item) => item.id === input.answerLanguage) ? input.answerLanguage : 'auto';
  return { systemPrompt, answerLanguage };
}

function buildSystemPrompt(settings = {}) {
  const language = rules.answerLanguages.find((item) => item.id === settings.answerLanguage)?.instruction || '';
  return [typeof settings.systemPrompt === 'string' ? settings.systemPrompt.trim() : '', language].filter(Boolean).join('\n\n');
}

module.exports = { rules, clampFontSize, validTheme, normalizePreferences, buildSystemPrompt };
