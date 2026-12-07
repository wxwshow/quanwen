import { providers, protocols } from './providers.json';
import { rules, clampFontSize, validTheme, validLanguage } from './rules.js';

const DEFAULTS = { baseUrl: '', model: '', provider: 'custom', protocol: 'openai', hasKey: false, shortcut: 'Control+Shift+Space', keyboardMode: 'tap', mouseButton: 'none', mouseMode: 'hold', fontSize: rules.fontSize.default, theme: rules.defaultTheme, systemPrompt: '', answerLanguage: 'auto', native: false, inputReady: false };
// 预览设置严格白名单：历史 sessionStorage 可能被污染（如 apiKey / encryptedKey），
// 加载与每次持久化前都只保留下列非敏感字段，敏感字段一律丢弃，绝不写回。
const PERSISTED_STRING_FIELDS = ['baseUrl', 'model', 'provider', 'protocol', 'shortcut', 'keyboardMode', 'mouseButton', 'mouseMode', 'theme', 'systemPrompt', 'answerLanguage'];
function sanitizePreviewSettings(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const clean = {};
  for (const field of PERSISTED_STRING_FIELDS) if (typeof source[field] === 'string') clean[field] = source[field];
  if (typeof source.hasKey === 'boolean') clean.hasKey = source.hasKey && typeof source.baseUrl === 'string' && Boolean(source.baseUrl);
  if (source.fontSize != null && Number.isFinite(Number(source.fontSize))) clean.fontSize = clampFontSize(source.fontSize);
  return clean;
}
const readStoredSettings = () => { try { return JSON.parse(sessionStorage.getItem('quanwen-preview-settings') || '{}'); } catch { return {}; } };
const storedRawSettings = sessionStorage.getItem('quanwen-preview-settings');
const initialSettings = sanitizePreviewSettings(readStoredSettings());
let demoSettings = { ...DEFAULTS, ...initialSettings };
// 加载即清洗：历史存储含白名单外字段（如 apiKey / encryptedKey）或非法 JSON 时，
// 立即只写回白名单结果，不等用户首次保存。
if (storedRawSettings !== null && storedRawSettings !== JSON.stringify(initialSettings)) sessionStorage.setItem('quanwen-preview-settings', JSON.stringify(initialSettings));
// 唯一的持久化出口：内存态与 sessionStorage 都只包含白名单字段。
const commitSettings = (next) => {
  demoSettings = { ...DEFAULTS, ...sanitizePreviewSettings(next) };
  sessionStorage.setItem('quanwen-preview-settings', JSON.stringify(sanitizePreviewSettings(demoSettings)));
  emit('settings', demoSettings);
  return demoSettings;
};
const listeners = new Map();
const on = (name, callback) => {
  if (!listeners.has(name)) listeners.set(name, new Set());
  listeners.get(name).add(callback);
  return () => listeners.get(name)?.delete(callback);
};
const emit = (name, payload) => listeners.get(name)?.forEach((callback) => callback(payload));
let stopped = false;
// 与桌面版主进程同一套规则：image 是待发送的截图，发出后随问题进入 messages。
const KEYS = { image: 'quanwen-preview-image', messages: 'quanwen-preview-messages', archive: 'quanwen-preview-archive', replaced: 'quanwen-preview-replaced', version: 'quanwen-preview-version', last: 'quanwen-preview-last', discarded: 'quanwen-preview-discarded', append: 'quanwen-preview-append', appendNext: 'quanwen-preview-append-next' };
const read = (key, fallback = null) => JSON.parse(sessionStorage.getItem(key) || 'null') ?? fallback;
const write = (key, value) => (value == null ? sessionStorage.removeItem(key) : sessionStorage.setItem(key, JSON.stringify(value)));
// 对话版本号：清空、恢复、换新选区都会变化，旧回答不会再写回新对话。
let chatVersion = Number(sessionStorage.getItem(KEYS.version)) || 1;
const bumpVersion = () => { chatVersion += 1; sessionStorage.setItem(KEYS.version, String(chatVersion)); };
// 只保留“上一段对话”一份：清空或换新选区前存起来，供撤销 / 找回。
function archiveCurrent() {
  const messages = read(KEYS.messages, []);
  if (!messages.length) return false;
  write(KEYS.archive, { messages, image: read(KEYS.image), last: read(KEYS.last) });
  return true;
}

function demoScreen() {
  const canvas = document.createElement('canvas'); canvas.width = innerWidth; canvas.height = innerHeight;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#F0F4F9'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const x = Math.max(50, (canvas.width - 800) / 2);
  ctx.fillStyle = '#FFFFFF'; ctx.fillRect(x, 50, 800, canvas.height - 100);
  ctx.fillStyle = '#F8FAFD'; ctx.fillRect(x, 50, 800, 52);
  ctx.font = '14px "Segoe UI"'; ctx.fillStyle = '#5F6368'; ctx.fillText('一篇你正在阅读的文章 · 浏览器演示画面', x + 35, 82);
  ctx.fillStyle = '#1F1F1F'; ctx.font = 'bold 34px "Microsoft YaHei"'; ctx.fillText('让好奇心，不被操作打断。', x + 55, 178);
  ctx.font = '18px "Microsoft YaHei"'; ctx.fillStyle = '#444746';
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
    return commitSettings({ ...demoSettings, ...safe, systemPrompt, answerLanguage: validLanguage(input.answerLanguage ?? demoSettings.answerLanguage), hasKey: Boolean(apiKey || (!clearKey && demoSettings.hasKey)) });
  },
  saveAppearance: async (input) => {
    const fontSize = clampFontSize(input?.fontSize, demoSettings.fontSize);
    const theme = validTheme(input?.theme, demoSettings.theme);
    return commitSettings({ ...demoSettings, fontSize, theme });
  },
  startCapture: async (options) => {
    if (options?.append === true) sessionStorage.setItem(KEYS.appendNext, '1'); else sessionStorage.removeItem(KEYS.appendNext);
    sessionStorage.setItem('quanwen-preview-screen', demoScreen()); location.search = '?view=capture';
  },
  getCapture: async () => ({ dataUrl: sessionStorage.getItem('quanwen-preview-screen') || demoScreen(), width: innerWidth, height: innerHeight, hold: new URLSearchParams(location.search).has('hold'), released: false, append: (sessionStorage.getItem(KEYS.appendNext) === '1' || read(KEYS.append, false)) && read(KEYS.messages, []).length > 0 }),
  cancelCapture: async () => { sessionStorage.removeItem(KEYS.appendNext); location.search = ''; },
  finishCapture: async (bounds) => {
    const image = new Image(); image.src = sessionStorage.getItem('quanwen-preview-screen') || demoScreen(); await image.decode();
    const canvas = document.createElement('canvas'); canvas.width = bounds.width; canvas.height = bounds.height;
    canvas.getContext('2d').drawImage(image, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height);
    const wantsAppend = sessionStorage.getItem(KEYS.appendNext) === '1' || read(KEYS.append, false);
    sessionStorage.removeItem(KEYS.appendNext);
    const appended = wantsAppend && read(KEYS.messages, []).length > 0;
    if (!appended) {
      if (archiveCurrent()) sessionStorage.setItem(KEYS.replaced, '1');
      sessionStorage.removeItem(KEYS.messages); sessionStorage.removeItem(KEYS.last);
    }
    write(KEYS.image, { dataUrl: canvas.toDataURL('image/jpeg', rules.image.jpegQuality / 100), width: canvas.width, height: canvas.height });
    sessionStorage.removeItem(KEYS.discarded); bumpVersion(); location.search = '?view=chat';
  },
  getChat: async () => {
    const replaced = sessionStorage.getItem(KEYS.replaced) === '1';
    sessionStorage.removeItem(KEYS.replaced);
    return { image: read(KEYS.image), messages: read(KEYS.messages, []), version: chatVersion, archived: Boolean(read(KEYS.archive)), appendCaptures: read(KEYS.append, false), replaced, settings: demoSettings };
  },
  sendChat: async ({ text, image }) => {
    const pending = read(KEYS.image);
    const trimmed = typeof text === 'string' ? text.trim() : '';
    if (!pending && !read(KEYS.messages, []).length) throw new Error('请先圈选一块屏幕区域。');
    if (typeof text !== 'string' || text.length > rules.questionMax || (!pending && !trimmed)) {
      throw new Error(pending ? `问题不能超过 ${rules.questionMax} 字。` : `请输入不超过 ${rules.questionMax} 字的问题。`);
    }
    if (read(KEYS.messages, []).length >= rules.conversationMax) throw new Error('这段对话已到长度上限，请清空（可撤销）后继续。');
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
      const content = pending
        ? (trimmed ? [{ type: 'text', text: trimmed }, { type: 'image_url', image_url: { url: image || pending.dataUrl } }] : [{ type: 'image_url', image_url: { url: image || pending.dataUrl } }])
        : trimmed;
      messages.push({ role: 'user', content }, { role: 'assistant', content: answer });
      write(KEYS.messages, messages);
      if (pending) { write(KEYS.last, pending); sessionStorage.removeItem(KEYS.image); }
    }
    return { text: answer, stopped };
  },
  cancelChat: async () => { stopped = true; },
  clearChat: async () => {
    stopped = true;
    archiveCurrent();
    write(KEYS.image, read(KEYS.image) || read(KEYS.last));
    ['messages', 'last', 'discarded'].forEach((key) => sessionStorage.removeItem(KEYS[key]));
    bumpVersion();
    return preview.getChat();
  },
  restoreChat: async (options) => {
    const archive = read(KEYS.archive);
    if (!archive) throw new Error('没有可以找回的对话。');
    stopped = true;
    const current = { messages: read(KEYS.messages, []), image: read(KEYS.image), last: read(KEYS.last) };
    if (options?.merge) {
      write(KEYS.messages, [...archive.messages, ...current.messages]);
      write(KEYS.image, current.image || archive.image);
      write(KEYS.last, current.messages.length ? current.last : archive.last);
      sessionStorage.removeItem(KEYS.archive);
    } else {
      write(KEYS.messages, archive.messages); write(KEYS.image, archive.image); write(KEYS.last, archive.last);
      if (current.messages.length) write(KEYS.archive, current); else sessionStorage.removeItem(KEYS.archive);
    }
    sessionStorage.removeItem(KEYS.discarded);
    bumpVersion();
    return preview.getChat();
  },
  discardPending: async (options) => {
    if (options?.undo) {
      if (!read(KEYS.image)) write(KEYS.image, read(KEYS.discarded));
      sessionStorage.removeItem(KEYS.discarded);
    } else if (read(KEYS.image) && read(KEYS.messages, []).length) {
      write(KEYS.discarded, read(KEYS.image)); sessionStorage.removeItem(KEYS.image);
    }
    return preview.getChat();
  },
  setAppendCaptures: async (value) => { if (typeof value !== 'boolean') throw new Error('选项无效。'); write(KEYS.append, value); return value; },
  testConnection: async () => ({ ok: true, ms: 0, preview: true }),
  showSettings: async (tab) => { location.search = `?tab=${encodeURIComponent(tab || 'api')}`; },
  closeWindow: async () => { emit('windowClosing'); },
  completeWindowClose: async () => { location.search = ''; },
  minimizeWindow: async () => {},
  setPinned: async (pinned) => pinned,
  setShortcutRecording: async () => {},
  onCapture: (callback) => on('capture', callback),
  onChat: (callback) => on('chat', callback),
  onDelta: (callback) => on('delta', callback),
  onSettings: (callback) => on('settings', callback),
  onNavigate: (callback) => on('navigate', callback),
  onNotice: (callback) => on('notice', callback),
  onWindowShown: (callback) => on('windowShown', callback),
  onWindowClosing: (callback) => on('windowClosing', callback),
};

export const bridge = window.quanwen || preview;
