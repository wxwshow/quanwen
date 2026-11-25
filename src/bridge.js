import { providers, protocols } from './providers.json';
import { rules, clampFontSize, validTheme, validLanguage } from './rules.js';

const DEFAULTS = { baseUrl: '', model: '', provider: 'custom', protocol: 'openai', hasKey: false, shortcut: 'Control+Shift+Space', keyboardMode: 'tap', mouseButton: 'none', mouseMode: 'hold', fontSize: rules.fontSize.default, theme: rules.defaultTheme, systemPrompt: '', answerLanguage: 'auto', native: false, inputReady: false };
let demoSettings = { ...DEFAULTS, ...JSON.parse(sessionStorage.getItem('quanwen-preview-settings') || '{}') };
const listeners = new Map();
const on = (name, callback) => {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(callback);
  return () => listeners.get(name)?.delete(callback);
};
const emit = (name, payload) => listeners.get(name)?.forEach((callback) => callback(payload));
let stopped = false;
const KEYS = { image: 'quanwen-preview-image', messages: 'quanwen-preview-messages', archive: 'quanwen-preview-archive', replaced: 'quanwen-preview-replaced', version: 'quanwen-preview-version' };
const read = (key, fallback = null) => JSON.parse(sessionStorage.getItem(key) || 'null') ?? fallback;
const write = (key, value) => sessionStorage.setItem(key, JSON.stringify(value));
// 对话版本号：清空、恢复、换新选区都会变化，旧回答不会再写回新对话。
let chatVersion = Number(sessionStorage.getItem(KEYS.version)) || 1;
const bumpVersion = () => { chatVersion += 1; sessionStorage.setItem(KEYS.version, String(chatVersion)); };
// 只保留“上一段对话”一份：清空或换新选区前存起来，供撤销 / 找回。
function archiveCurrent() {
  const image = read(KEYS.image);
  const messages = read(KEYS.messages, []);
  if (image && messages.length) { write(KEYS.archive, { image, messages }); return true; }
  return false;
}

function demoScreen() {
  const canvas = document.createElement('canvas'); canvas.width = innerWidth; canvas.height = innerHeight;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#e9ede7'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const x = Math.max(50, (canvas.width - 800) / 2);
  ctx.fillStyle = '#fff'; ctx.fillRect(x, 50, 800, canvas.height - 100);
  ctx.fillStyle = '#f6f7f4'; ctx.fillRect(x, 50, 800, 52);
  ctx.font = '14px "Segoe UI"'; ctx.fillStyle = '#78837b'; ctx.fillText('一篇你正在阅读的文章 · 浏览器演示画面', x + 35, 82);
  ctx.fillStyle = '#263e34'; ctx.font = 'bold 34px "Microsoft YaHei"'; ctx.fillText('让好奇心，不被操作打断。', x + 55, 178);
  ctx.font = '18px "Microsoft YaHei"'; ctx.fillStyle = '#617068';
  ['阅读文档、研究图表，或是排查一段代码。', '有时候，问题就在眼前，表达它却需要好几个步骤。', '', 'What if asking a question was as simple as pointing?', '', '圈出你想问的内容，让 AI 跟上你的思路。', '这是一张本地演示画面，不是你的真实桌面。'].forEach((line, i) => ctx.fillText(line, x + 55, 244 + i * 44));
  return canvas.toDataURL('image/png');
}

const preview = {
  native: false,
  getSettings: async () => demoSettings,
  saveSettings: async (input) => {
    if ((input.baseUrl || input.model || input.apiKey) && (!input.baseUrl || !input.model)) throw new Error('请完整填写 API 地址和模型名称。');
    if (input.baseUrl) {
      let url; try { url = new URL(input.baseUrl); } catch { throw new Error('请输入有效的 API 地址。'); }
      if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw new Error('远程 API 请使用 HTTPS；本机服务可以使用 HTTP。');
    }
    if (!protocols.some((item) => item.id === input.protocol) || !providers.some((item) => item.id === input.provider)) throw new Error('请选择支持的服务商和接口格式。');
    const systemPrompt = typeof input.systemPrompt === 'string' ? input.systemPrompt.trim() : demoSettings.systemPrompt;
    if (systemPrompt.length > rules.systemPromptMax) throw new Error(`自定义提示词不能超过 ${rules.systemPromptMax} 个字符。`);
    // 外观由 saveAppearance 单独负责，这里不接收可能过期的字号与主题。
    const { apiKey, clearKey, fontSize: _fontSize, theme: _theme, ...safe } = input;
    if (demoSettings.hasKey && !apiKey && !clearKey && input.baseUrl && new URL(input.baseUrl).origin !== new URL(demoSettings.baseUrl).origin) throw new Error('API 地址已更换，请填写该服务的密钥，或移除已存密钥后保存。');
    if (demoSettings.hasKey && !clearKey && (!input.baseUrl || !input.model)) throw new Error('请填写 API 地址和模型名称，或移除已存密钥。');
    demoSettings = { ...demoSettings, ...safe, systemPrompt, answerLanguage: validLanguage(input.answerLanguage ?? demoSettings.answerLanguage), hasKey: Boolean(apiKey || (!clearKey && demoSettings.hasKey)) };
    sessionStorage.setItem('quanwen-preview-settings', JSON.stringify(demoSettings));
    emit('settings', demoSettings);
    return demoSettings;
  },
  saveAppearance: async (input) => {
    const fontSize = clampFontSize(input?.fontSize, demoSettings.fontSize);
    const theme = validTheme(input?.theme, demoSettings.theme);
    demoSettings = { ...demoSettings, fontSize, theme };
    sessionStorage.setItem('quanwen-preview-settings', JSON.stringify(demoSettings));
    emit('settings', demoSettings);
    return demoSettings;
  },
  startCapture: async () => { sessionStorage.setItem('quanwen-preview-screen', demoScreen()); location.search = '?view=capture'; },
  getCapture: async () => ({ dataUrl: sessionStorage.getItem('quanwen-preview-screen') || demoScreen(), width: innerWidth, height: innerHeight, hold: new URLSearchParams(location.search).has('hold'), released: false }),
  cancelCapture: async () => { location.search = ''; },
  finishCapture: async (bounds) => {
    const image = new Image(); image.src = sessionStorage.getItem('quanwen-preview-screen') || demoScreen(); await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = bounds.width; canvas.height = bounds.height;
    canvas.getContext('2d').drawImage(image, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height);
    if (archiveCurrent()) sessionStorage.setItem(KEYS.replaced, '1');
    write(KEYS.image, { dataUrl: canvas.toDataURL('image/jpeg', rules.image.jpegQuality / 100), width: canvas.width, height: canvas.height });
    sessionStorage.removeItem(KEYS.messages); bumpVersion(); location.search = '?view=chat';
  },
  getChat: async () => {
    const replaced = sessionStorage.getItem(KEYS.replaced) === '1';
    sessionStorage.removeItem(KEYS.replaced);
    return { image: read(KEYS.image), messages: read(KEYS.messages, []), version: chatVersion, archived: Boolean(read(KEYS.archive)), replaced, settings: demoSettings };
  },
  sendChat: async ({ text }) => {
    stopped = false;
    const version = chatVersion;
    const response = '这是圈问的交互预览，**不会调用真实 API**。\n\n在 Windows 桌面版中，你可以：\n\n- 圈选任意软件里的内容\n- 添加画笔或箭头标注\n- 直接向自己配置的视觉模型提问\n\n回答会像这样出现在选区旁边，支持 `Markdown` 排版，你也可以继续追问。';
    let answer = '';
    for (let i = 0; i < response.length; i += 3) {
      if (stopped || version !== chatVersion) break;
      const chunk = response.slice(i, i + 3); answer += chunk;
      listeners.get('delta')?.forEach((callback) => callback({ text: chunk, version }));
      await new Promise((resolve) => setTimeout(resolve, 22));
    }
    if (answer && version === chatVersion) {
      const messages = read(KEYS.messages, []);
      messages.push({ role: 'user', content: text }, { role: 'assistant', content: answer });
      write(KEYS.messages, messages);
    }
    return { text: answer, stopped };
  },
  cancelChat: async () => { stopped = true; },
  clearChat: async () => { stopped = true; archiveCurrent(); sessionStorage.removeItem(KEYS.messages); bumpVersion(); return preview.getChat(); },
  restoreChat: async () => {
    const archive = read(KEYS.archive);
    if (!archive) throw new Error('没有可以找回的对话。');
    stopped = true;
    const current = { image: read(KEYS.image), messages: read(KEYS.messages, []) };
    write(KEYS.image, archive.image); write(KEYS.messages, archive.messages);
    if (current.image && current.messages.length) write(KEYS.archive, current); else sessionStorage.removeItem(KEYS.archive);
    bumpVersion();
    return preview.getChat();
  },
  testConnection: async () => ({ ok: true, ms: 0, preview: true }),
  showSettings: async (tab) => { location.search = `?tab=${encodeURIComponent(tab || 'api')}`; },
  closeWindow: async () => { location.search = ''; },
  minimizeWindow: async () => {},
  setPinned: async (pinned) => pinned,
  setShortcutRecording: async () => {},
  onCapture: (callback) => on('capture', callback),
  onChat: (callback) => on('chat', callback),
  onDelta: (callback) => on('delta', callback),
  onSettings: (callback) => on('settings', callback),
  onNavigate: (callback) => on('navigate', callback),
  onNotice: (callback) => on('notice', callback),
};

export const bridge = window.quanwen || preview;
