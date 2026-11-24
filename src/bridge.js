import { providers, protocols } from './providers.json';
import { rules, clampFontSize, validTheme, validLanguage } from './rules.js';

const DEFAULTS = { baseUrl: '', model: '', provider: 'custom', protocol: 'openai', hasKey: false, shortcut: 'Control+Shift+Space', keyboardMode: 'tap', mouseButton: 'none', mouseMode: 'hold', fontSize: rules.fontSize.default, theme: 'light', systemPrompt: '', answerLanguage: 'auto', native: false, inputReady: false };
let demoSettings = { ...DEFAULTS, ...JSON.parse(sessionStorage.getItem('quanwen-preview-settings') || '{}') };
const listeners = new Map();
const on = (name, callback) => {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(callback);
  return () => listeners.get(name)?.delete(callback);
};
const emit = (name, payload) => listeners.get(name)?.forEach((callback) => callback(payload));
let stopped = false;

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
    if (demoSettings.hasKey && !apiKey && !clearKey && input.baseUrl && new URL(input.baseUrl).origin !== new URL(demoSettings.baseUrl).origin) throw new Error('API 服务地址已更换，请填写对应服务的 API Key，或移除已存密钥后保存。');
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
    sessionStorage.setItem('quanwen-preview-image', JSON.stringify({ dataUrl: canvas.toDataURL('image/jpeg', rules.image.jpegQuality / 100), width: canvas.width, height: canvas.height }));
    sessionStorage.removeItem('quanwen-preview-messages'); location.search = '?view=chat';
  },
  getChat: async () => ({ image: JSON.parse(sessionStorage.getItem('quanwen-preview-image') || 'null'), messages: JSON.parse(sessionStorage.getItem('quanwen-preview-messages') || '[]'), version: 1, settings: demoSettings }),
  sendChat: async ({ text }) => {
    stopped = false;
    const response = '这是圈问的交互预览，**不会调用真实 API**。\n\n在 Windows 桌面版中，你可以：\n\n- 圈选任意软件里的内容\n- 添加画笔或箭头标注\n- 直接向自己配置的视觉模型提问\n\n回答会像这样出现在选区旁边，支持 `Markdown` 排版，你也可以继续追问。';
    let answer = '';
    for (let i = 0; i < response.length; i += 3) {
      if (stopped) break;
      const chunk = response.slice(i, i + 3); answer += chunk;
      listeners.get('delta')?.forEach((callback) => callback({ text: chunk, version: 1 }));
      await new Promise((resolve) => setTimeout(resolve, 22));
    }
    if (answer) {
      const messages = JSON.parse(sessionStorage.getItem('quanwen-preview-messages') || '[]');
      messages.push({ role: 'user', content: text }, { role: 'assistant', content: answer });
      sessionStorage.setItem('quanwen-preview-messages', JSON.stringify(messages));
    }
    return { text: answer, stopped };
  },
  cancelChat: async () => { stopped = true; },
  clearChat: async () => { sessionStorage.removeItem('quanwen-preview-messages'); return preview.getChat(); },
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
