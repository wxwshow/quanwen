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

const OMITTED_IMAGE = '（这里原本附有一张截图，为节省篇幅已省略原图，请参考你当时的回答。）';
const IMAGE_ONLY_PROMPT = {
  first: '请结合这张截图直接说明或解答其中的主要内容。',
  followUp: '请结合上文与这张新截图继续说明或解答。',
  firstWithSystem: '请按要求处理这张截图。',
  followUpWithSystem: '请结合上文并按要求处理这张新截图。',
};

// 只保留最近 keep 张截图的原图，更早的截图换成一句文字说明；不修改传入的对话。
function compactHistory(messages, keep = rules.image.maxInContext) {
  let kept = 0;
  const out = new Array(messages.length);
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    const hasImage = Array.isArray(message.content) && message.content.some((part) => part?.type === 'image_url');
    if (!hasImage || kept < keep) { if (hasImage) kept++; out[i] = message; continue; }
    out[i] = { role: message.role, content: message.content.map((part) => part?.type === 'image_url' ? { type: 'text', text: OMITTED_IMAGE } : part) };
  }
  return out;
}

// 发给模型前做两件事：压缩较早截图，并为“不打字直接发图”的消息补一段兼容所有接口格式的中性引导语。
function prepareChatMessages(messages, { keep = rules.image.maxInContext, hasSystemPrompt = false } = {}) {
  return compactHistory(messages, keep).map((message, index) => {
    if (message.role !== 'user' || !Array.isArray(message.content)) return message;
    const hasImage = message.content.some((part) => part?.type === 'image_url');
    const hasText = message.content.some((part) => part?.type === 'text' && typeof part.text === 'string' && part.text.trim());
    if (!hasImage || hasText) return message;
    const prompt = index === 0
      ? (hasSystemPrompt ? IMAGE_ONLY_PROMPT.firstWithSystem : IMAGE_ONLY_PROMPT.first)
      : (hasSystemPrompt ? IMAGE_ONLY_PROMPT.followUpWithSystem : IMAGE_ONLY_PROMPT.followUp);
    return {
      role: message.role,
      content: [{ type: 'text', text: prompt }, ...message.content.filter((part) => part?.type !== 'text')],
    };
  });
}

module.exports = { rules, clampFontSize, validTheme, normalizePreferences, buildSystemPrompt, compactHistory, prepareChatMessages, OMITTED_IMAGE, IMAGE_ONLY_PROMPT };
