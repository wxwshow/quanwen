const { app, BrowserWindow, ipcMain, desktopCapturer, screen, safeStorage, Tray, Menu, nativeImage, nativeTheme } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { normalizeConfig, streamChat } = require('./api.cjs');
const { parseShortcut, validateInputSettings } = require('./input.cjs');
const { rules, clampFontSize, validTheme, normalizePreferences, buildSystemPrompt, prepareChatMessages } = require('./settings.cjs');
const { createConfigStore } = require('./config-store.cjs');
const { createScreenGrab } = require('./screen-grab.cjs');

app.setName('圈问');
const DEFAULTS = { baseUrl: '', model: '', provider: 'custom', protocol: 'openai', shortcut: 'Control+Shift+Space', keyboardMode: 'tap', mouseButton: 'none', mouseMode: 'hold', fontSize: rules.fontSize.default, theme: rules.defaultTheme, systemPrompt: '', answerLanguage: 'auto', trayHintShown: false };
const IMAGE_PAYLOAD = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
const MAX_IMAGE_PAYLOAD = 12 * 1024 * 1024;
let settings = { ...DEFAULTS };
let encryptedKey = '';
let mainWindow, chatWindow, overlayWindow, tray, inputProcess;
let inputReady = false;
let inputRecording = false;
let capture = null;
let captureSession = 0;
// 待发送的截图：随下一个问题发出；发出后进入对话记录，这里清空。
let pendingImage = null;
// 最近一次发出的原图（不含标注）：清空对话后重新放回，方便换个问法再问。
let lastOriginal = null;
// 刚被“移除”的截图，供撤销。
let discarded = null;
// 开启后，快捷键、托盘与开始页的圈选都并入当前对话，而不是开新对话。只在本次运行内有效。
let appendCaptures = false;
let chatMessages = [];
let chatVersion = 0;
// 上一段对话：清空或换新选区前存一份，供“撤销 / 回到上一段”找回。只留在内存里。
let archive = null;
let request = null;
let quitting = false;
let startupNotice = '';
let store = null;
const grabber = createScreenGrab(path.join(__dirname, '..', 'assets', 'Quanwen.ScreenGrab.exe'));
const configStore = () => store || (store = createConfigStore(path.join(app.getPath('userData'), 'settings.json')));
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const publicSettings = () => ({ ...settings, hasKey: Boolean(encryptedKey), native: true, inputReady, notice: startupNotice });
const resolvedTheme = () => settings.theme === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : settings.theme;
const WINDOW_BACKGROUND = { light: '#ECF2FA', dark: '#0C1018' };

function send(win, name, data) {
  if (win && !win.isDestroyed()) win.webContents.send(name, data);
}

function showWindow(win, focus = true) {
  if (!win || win.isDestroyed()) return;
  const wasVisible = win.isVisible();
  const wasClosing = win._closing;
  if (wasClosing) win._closeToken = (win._closeToken || 0) + 1;
  win._closing = false;
  win.show();
  if (focus) win.focus();
  if (!wasVisible || wasClosing) setTimeout(() => send(win, 'window:shown'), 20);
}

function requestClose(win) {
  if (!win || win.isDestroyed() || win._closing || quitting) return;
  const token = (win._closeToken || 0) + 1;
  win._closeToken = token;
  win._closing = true;
  if (win === chatWindow) request?.controller.abort();
  send(win, 'window:closing', token);
  setTimeout(() => {
    if (!win.isDestroyed() && win._closing) completeClose(win, token);
  }, 240);
}

function completeClose(win, token) {
  if (!win || win.isDestroyed() || !win._closing) return;
  if (token !== undefined && token !== win._closeToken) return;
  win._closing = false;
  win.hide();
  if (win === mainWindow) showTrayHint();
}

function notify(message) {
  send(mainWindow, 'notice', message);
  send(chatWindow, 'notice', message);
}

function syncWindowBackgrounds() {
  const background = WINDOW_BACKGROUND[resolvedTheme()];
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setBackgroundColor(background);
}

function broadcastSettings() {
  for (const win of [mainWindow, chatWindow, overlayWindow]) send(win, 'settings:changed', publicSettings());
  syncWindowBackgrounds();
}

nativeTheme.on('updated', syncWindowBackgrounds);

function makeWindow(view, options) {
  const isTransparent = view === 'chat';
  const win = new BrowserWindow({
    ...(isTransparent
      ? { transparent: true, backgroundColor: '#00000000', hasShadow: false, roundedCorners: false }
      : { backgroundColor: WINDOW_BACKGROUND[resolvedTheme()] }),
    show: false, frame: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
    ...options,
  });
  // 自家窗口排除在系统截屏外，圈选前的隐藏等待只需覆盖 DWM 合成的一两帧。
  if (view !== 'capture') win.setContentProtection(true);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  if (process.env.QUANWEN_DEV_URL) win.loadURL(`${process.env.QUANWEN_DEV_URL}/?view=${view}`);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'), { query: { view } });
  return win;
}

function showMain(tab = 'home') {
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = makeWindow('home', { width: 1120, height: 790, minWidth: 920, minHeight: 680, title: '圈问' });
    mainWindow.once('ready-to-show', () => { showWindow(mainWindow); send(mainWindow, 'navigate', tab); });
    mainWindow.on('close', (event) => { if (!quitting) { event.preventDefault(); requestClose(mainWindow); } });
    mainWindow.on('blur', () => { if (inputRecording) { inputRecording = false; startInput(settings).catch((error) => notify(error.message)); } });
  } else {
    showWindow(mainWindow); send(mainWindow, 'navigate', tab);
  }
}

async function readSettings() {
  try {
    const data = await configStore().read();
    settings = { ...DEFAULTS, ...validateInputSettings({ ...DEFAULTS, ...data }) };
    settings.fontSize = clampFontSize(data.fontSize);
    settings.theme = validTheme(data.theme, DEFAULTS.theme);
    settings.trayHintShown = data.trayHintShown === true;
    try { Object.assign(settings, normalizePreferences(data)); } catch { Object.assign(settings, normalizePreferences({})); }
    if (data.baseUrl && data.model) Object.assign(settings, normalizeConfig(data));
    encryptedKey = typeof data.encryptedKey === 'string' ? data.encryptedKey : '';
    if (encryptedKey) safeStorage.decryptString(Buffer.from(encryptedKey, 'base64'));
  } catch (error) {
    if (error.code !== 'ENOENT') startupNotice = '本地配置无法读取，请重新保存 API 或快捷键设置。';
    encryptedKey = '';
  }
}

async function startInput(next) {
  if (inputProcess) { inputProcess.kill(); inputProcess = null; }
  inputReady = false;
  if (process.platform !== 'win32') throw new Error('当前原型的全局键盘与鼠标唤起仅支持 Windows。');
  const key = parseShortcut(next.shortcut);
  const button = next.mouseButton === 'back' ? '1' : next.mouseButton === 'forward' ? '2' : '0';
  const child = spawn(path.join(__dirname, '..', 'assets', 'Quanwen.MouseHook.exe'), [button, String(process.pid), String(key.vk), String(key.modifiers)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  inputProcess = child;
  await new Promise((resolve, reject) => {
    let ready = false;
    let pending = '';
    const timeout = setTimeout(() => { child.kill(); reject(new Error('全局按键初始化超时，请重启圈问。')); }, 5000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      pending += chunk;
      const lines = pending.split(/\r?\n/); pending = lines.pop();
      for (const line of lines) {
        if (line === 'ready') { ready = true; inputReady = true; clearTimeout(timeout); resolve(); }
        else if (line.startsWith('error:')) { clearTimeout(timeout); reject(new Error('全局按键注册失败，请换一个快捷键。')); }
        else if (ready && !inputRecording) handleInput(line);
      }
    });
    child.on('error', () => { clearTimeout(timeout); reject(new Error('无法启动按键组件，请运行 npm run build 后重试。')); });
    child.on('exit', () => {
      clearTimeout(timeout);
      if (inputProcess === child) { inputReady = false; inputProcess = null; if (!quitting && ready) notify('全局按键组件已停止，请重新保存快捷方式设置。'); }
      if (!ready) reject(new Error('全局按键组件启动失败。'));
    });
  });
}

function handleInput(line) {
  const [device, phase] = line.split(':');
  if (!['key', 'mouse'].includes(device)) return;
  const mode = device === 'key' ? settings.keyboardMode : settings.mouseMode;
  if (phase === 'down') {
    if (capture) { if (mode === 'tap') cancelCapture(); return; }
    beginCapture(mode === 'hold' ? device : null).catch((error) => notify(error.message));
  } else if (phase === 'up' && capture?.holdDevice === device) {
    capture.released = true;
    if (capture.ready) send(overlayWindow, 'capture:ready', { release: true });
  }
}

// 把显示器的 DIP 区域换算成物理像素。多显示器缩放比例不同时，
// 副屏的物理原点 ≠ DIP 原点 × 缩放，必须用系统换算，否则会截歪。
function physicalBounds(display) {
  if (process.platform === 'win32' && typeof screen.dipToScreenRect === 'function') {
    const rect = screen.dipToScreenRect(null, display.bounds);
    return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
  }
  const scale = display.scaleFactor;
  return { x: Math.round(display.bounds.x * scale), y: Math.round(display.bounds.y * scale), width: Math.round(display.size.width * scale), height: Math.round(display.size.height * scale) };
}

function ensureOverlay(display) {
  if (overlayWindow && !overlayWindow.isDestroyed()) return { win: overlayWindow, loaded: Promise.resolve() };
  const win = makeWindow('capture', { ...display.bounds, resizable: false, movable: false, skipTaskbar: true, alwaysOnTop: true, title: '圈问 · 选择区域' });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.on('closed', () => { if (overlayWindow === win) overlayWindow = null; });
  const loaded = new Promise((resolve) => win.once('ready-to-show', resolve));
  overlayWindow = win;
  return { win, loaded };
}

async function beginCapture(holdDevice = null, append = appendCaptures) {
  if (capture) return;
  // 不打断：正在回答时直接停止，已收到的部分保留在原对话里，之后仍可找回。
  if (request) request.controller.abort();
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const state = { display, holdDevice, append: Boolean(append), released: false, ready: false, image: null, dataUrl: '', session: ++captureSession, previousMain: mainWindow?.isVisible(), previousChat: chatWindow?.isVisible() };
  capture = state;
  mainWindow?.hide(); chatWindow?.hide();
  // 选区窗口的创建/页面加载与截屏并行，且跨次复用，避免每次圈选都冷启动。
  const overlay = ensureOverlay(display);
  try {
    await delay(60);
    if (capture !== state) return;
    if (state.holdDevice && state.released) { cancelCapture(); return; }
    // 原生 GDI 截屏为毫秒级；desktopCapturer 在 Windows 上约需数百毫秒，仅作兜底。
    const pixels = physicalBounds(display);
    const jpeg = await grabber.grab(pixels, 90);
    if (capture !== state) return;
    if (jpeg) {
      const decoded = nativeImage.createFromBuffer(jpeg);
      if (!decoded.isEmpty()) { state.image = decoded; state.dataUrl = `data:image/jpeg;base64,${jpeg.toString('base64')}`; }
    }
    if (!state.image) {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: pixels.width, height: pixels.height } });
      if (capture !== state) return;
      const source = sources.find((item) => item.display_id === String(display.id));
      if (!source || source.thumbnail.isEmpty()) throw new Error('无法读取这块屏幕，请检查系统屏幕录制权限。');
      state.image = source.thumbnail;
      state.dataUrl = `data:image/jpeg;base64,${state.image.toJPEG(90).toString('base64')}`;
    }
    await overlay.loaded;
    if (capture !== state) return;
    state.ready = true;
    overlay.win.setBounds({ ...display.bounds });
    overlay.win.show(); overlay.win.focus();
    send(overlay.win, 'capture:ready', { release: state.released, session: state.session });
  } catch (error) { cancelCapture(); throw error; }
}

function endOverlay() {
  if (overlayWindow && !overlayWindow.isDestroyed()) { overlayWindow.hide(); send(overlayWindow, 'capture:ready', { ended: true }); }
}

function cancelCapture() {
  const previous = capture;
  capture = null;
  endOverlay();
  if (previous?.previousChat) showWindow(chatWindow);
  else if (previous?.previousMain) showWindow(mainWindow);
}

function finishCapture(bounds) {
  if (!capture?.image) throw new Error('选区已失效，请重新圈选。');
  const { display, image, append: wantsAppend } = capture;
  if (!bounds || !['x', 'y', 'width', 'height'].every((key) => Number.isFinite(bounds[key]))) throw new Error('选区无效。');
  const x = Math.max(0, Math.min(display.size.width, bounds.x));
  const y = Math.max(0, Math.min(display.size.height, bounds.y));
  const width = Math.min(bounds.width, display.size.width - x);
  const height = Math.min(bounds.height, display.size.height - y);
  if (width < 12 || height < 12) { cancelCapture(); return; }
  const size = image.getSize();
  const sx = size.width / display.size.width, sy = size.height / display.size.height;
  let cropped = image.crop({ x: Math.floor(x * sx), y: Math.floor(y * sy), width: Math.max(1, Math.floor(width * sx)), height: Math.max(1, Math.floor(height * sy)) });
  const cropSize = cropped.getSize();
  const maxEdge = rules.image.maxEdge;
  if (Math.max(cropSize.width, cropSize.height) > maxEdge) cropped = cropped.resize({ ...(cropSize.width > cropSize.height ? { width: maxEdge } : { height: maxEdge }), quality: 'best' });
  // JPEG 体积通常只有 PNG 的 1/4～1/10，上传更快、更省 token，对文字截图的可读性影响很小。
  const jpeg = cropped.toJPEG(rules.image.jpegQuality);
  const finalSize = cropped.getSize();
  const nextImage = { dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}`, width: finalSize.width, height: finalSize.height };
  // 并入：截图挂到当前对话，随下一个问题发送；否则开新对话，旧对话存档可一键找回或并入。
  const appended = wantsAppend && chatMessages.length > 0;
  let replaced = false;
  if (!appended) { replaced = archiveCurrent(); chatMessages = []; lastOriginal = null; }
  pendingImage = nextImage; discarded = null; chatVersion++;
  capture = null;
  endOverlay();
  const area = display.workArea;
  const winWidth = Math.min(476, area.width), winHeight = Math.min(716, area.height);
  const targetX = display.bounds.x + x + width + 14;
  const leftX = display.bounds.x + x - winWidth - 14;
  const px = targetX + winWidth <= area.x + area.width ? targetX : leftX >= area.x ? leftX : area.x + area.width - winWidth;
  const py = Math.max(area.y, Math.min(display.bounds.y + y, area.y + area.height - winHeight));
  if (!chatWindow || chatWindow.isDestroyed()) {
    chatWindow = makeWindow('chat', { width: winWidth, height: winHeight, minWidth: 360, minHeight: 480, x: Math.round(px), y: Math.round(py), alwaysOnTop: true, title: '圈问 · 对话' });
    chatWindow.once('ready-to-show', () => { showWindow(chatWindow); chatWindow.focus(); });
    chatWindow.on('close', (event) => {
      if (!quitting) { event.preventDefault(); requestClose(chatWindow); }
    });
  } else {
    chatWindow.setBounds({ x: Math.round(px), y: Math.round(py), width: winWidth, height: winHeight });
    send(chatWindow, 'chat:ready', { ...chatState(), replaced, appended }); showWindow(chatWindow);
  }
}

function chatState() { return { image: pendingImage, messages: chatMessages, version: chatVersion, archived: Boolean(archive), appendCaptures, settings: publicSettings() }; }

const hasChat = () => Boolean(pendingImage || chatMessages.length);

function archiveCurrent() {
  if (!chatMessages.length) return false;
  archive = { messages: chatMessages, pendingImage, lastOriginal };
  return true;
}

function clearChat() {
  // 正在回答也能直接清空：先停止，版本号变化后旧回答不会再写回。
  request?.controller.abort();
  archiveCurrent();
  // 最近的截图重新放回待发送，换个问法就能接着问。
  pendingImage = pendingImage || lastOriginal;
  lastOriginal = null; discarded = null;
  chatMessages = []; chatVersion++;
  return chatState();
}

// merge=false：撤销清空 / 回到上一段；merge=true：把刚圈的新截图并入上一段对话。
function restoreChat(options = {}) {
  request?.controller.abort();
  if (!archive) throw new Error('没有可以找回的对话。');
  const current = { messages: chatMessages, pendingImage, lastOriginal };
  if (options?.merge) {
    chatMessages = [...archive.messages, ...current.messages];
    pendingImage = current.pendingImage || archive.pendingImage;
    lastOriginal = current.messages.length ? current.lastOriginal : archive.lastOriginal;
    archive = null;
  } else {
    ({ messages: chatMessages, pendingImage, lastOriginal } = archive);
    archive = current.messages.length ? current : null;
  }
  discarded = null; chatVersion++;
  return chatState();
}

function discardPending(options = {}) {
  if (options?.undo) {
    if (discarded && !pendingImage) pendingImage = discarded;
    discarded = null;
  } else if (pendingImage && chatMessages.length) {
    discarded = pendingImage; pendingImage = null;
  }
  return chatState();
}

function setAppendCaptures(value) {
  if (typeof value !== 'boolean') throw new Error('选项无效。');
  appendCaptures = value;
  return appendCaptures;
}

// 保存配置后自动试连：发一条极短的消息，收到第一个字就停，尽量少花额度。
async function testConnection() {
  if (!encryptedKey || !settings.baseUrl || !settings.model) throw new Error('请先填写 API 地址、密钥和模型名称。');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  const started = Date.now();
  let firstByte = 0;
  try {
    const apiKey = safeStorage.decryptString(Buffer.from(encryptedKey, 'base64'));
    await streamChat({ config: settings, apiKey, messages: [{ role: 'user', content: '请只回复一个字：好' }], signal: controller.signal, onDelta: () => { if (!firstByte) { firstByte = Date.now(); controller.abort(); } } });
    firstByte ||= Date.now();
  } catch (error) {
    if (!firstByte) throw controller.signal.aborted ? new Error('20 秒内没有回应，请检查网络或 API 地址。') : error;
  } finally { clearTimeout(timer); }
  return { ok: true, ms: firstByte - started };
}

async function saveSettings(input) {
  if (!input || typeof input !== 'object') throw new Error('配置无效。');
  // 外观由 appearance:save 负责；这里始终沿用最新的字号与主题，避免旧页面数据把它们覆盖回去。
  const next = {
    ...validateInputSettings(input), baseUrl: '', model: '', provider: 'custom', protocol: 'openai',
    fontSize: settings.fontSize, theme: settings.theme, trayHintShown: settings.trayHintShown,
    ...normalizePreferences({ systemPrompt: input.systemPrompt ?? settings.systemPrompt, answerLanguage: input.answerLanguage ?? settings.answerLanguage }),
  };
  if (input.baseUrl || input.model || input.apiKey) Object.assign(next, normalizeConfig(input));
  let nextKey = encryptedKey;
  if (input.clearKey) nextKey = '';
  if (input.apiKey) {
    if (typeof input.apiKey !== 'string' || !input.apiKey.trim() || input.apiKey.length > 4096 || /[\r\n]/.test(input.apiKey)) throw new Error('密钥格式不正确。');
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统加密不可用，无法安全保存密钥。');
    nextKey = safeStorage.encryptString(input.apiKey.trim()).toString('base64');
  }
  if (nextKey && (!next.baseUrl || !next.model)) throw new Error('请填写 API 地址和模型名称，或移除已存密钥。');
  if (encryptedKey && !input.apiKey && !input.clearKey && next.baseUrl && new URL(next.baseUrl).origin !== new URL(settings.baseUrl).origin) throw new Error('API 地址已更换，请填写该服务的密钥，或移除已存密钥后保存。');
  const old = settings;
  try {
    await startInput(next);
    await configStore().write({ ...next, encryptedKey: nextKey });
  } catch (error) { await startInput(old).catch(() => {}); throw error; }
  settings = next; encryptedKey = nextKey; startupNotice = '';
  broadcastSettings();
  return publicSettings();
}

async function saveAppearance(input) {
  if (!input || typeof input !== 'object') throw new Error('外观设置无效。');
  const next = { ...settings, fontSize: clampFontSize(input.fontSize ?? settings.fontSize, settings.fontSize), theme: validTheme(input.theme ?? settings.theme, settings.theme) };
  await configStore().write({ ...next, encryptedKey });
  settings = next;
  broadcastSettings();
  return publicSettings();
}

async function sendChat(payload) {
  if (request) throw new Error('请等待当前回答结束。');
  if (!hasChat()) throw new Error('请先圈选一块屏幕区域。');
  const sentImage = pendingImage;
  if (typeof payload?.text !== 'string' || payload.text.length > rules.questionMax || (!sentImage && !payload.text.trim())) {
    throw new Error(sentImage ? `问题不能超过 ${rules.questionMax} 字。` : `请输入不超过 ${rules.questionMax} 字的问题。`);
  }
  if (!encryptedKey || !settings.baseUrl || !settings.model) throw new Error('请先在设置中填写 API 地址、密钥和支持图片的模型。');
  if (chatMessages.length >= rules.conversationMax) throw new Error('这段对话已到长度上限，请清空（可撤销）后继续。');
  const trimmed = payload.text.trim();
  let content = trimmed;
  if (sentImage) {
    let image = sentImage.dataUrl;
    if (payload.image) {
      if (typeof payload.image !== 'string' || payload.image.length > MAX_IMAGE_PAYLOAD || !IMAGE_PAYLOAD.test(payload.image)) throw new Error('标注图片无效或过大。');
      image = payload.image;
    }
    content = trimmed
      ? [{ type: 'text', text: trimmed }, { type: 'image_url', image_url: { url: image } }]
      : [{ type: 'image_url', image_url: { url: image } }];
  }
  const user = { role: 'user', content };
  const controller = new AbortController();
  const active = { controller, version: chatVersion }; request = active;
  // 空闲超时：只要还在持续输出就不打断；另设总时长上限兜底。
  const idleReason = new Error('idle-timeout');
  const totalReason = new Error('total-timeout');
  let idleTimer = null;
  const touch = () => { clearTimeout(idleTimer); idleTimer = setTimeout(() => controller.abort(idleReason), rules.request.idleTimeoutMs); };
  const totalTimer = setTimeout(() => controller.abort(totalReason), rules.request.totalTimeoutMs);
  touch();
  let answer = '';
  // 期间对话被清空或换了新选区，就不再写回旧回答。截图随回答一起进入记录，不再待发送。
  const commit = () => {
    if (active.version !== chatVersion) return;
    chatMessages.push(user, { role: 'assistant', content: answer });
    if (sentImage && pendingImage === sentImage) { lastOriginal = sentImage; pendingImage = null; }
  };
  try {
    const apiKey = safeStorage.decryptString(Buffer.from(encryptedKey, 'base64'));
    await streamChat({
      // 只把最近几张截图的原图发给模型，更早的换成文字说明；不打字直接发图时自动补兼容各接口的引导语。
      config: settings, apiKey,
      messages: prepareChatMessages([...chatMessages, user], { keep: rules.image.maxInContext, hasSystemPrompt: Boolean(settings.systemPrompt?.trim()) }),
      system: buildSystemPrompt(settings), signal: controller.signal,
      onDelta: (text) => { touch(); answer += text; send(chatWindow, 'chat:delta', { text, version: active.version }); },
    });
    commit();
    return { text: answer };
  } catch (error) {
    if (controller.signal.aborted) {
      if (answer) commit();
      return { text: answer, stopped: true, timedOut: [idleReason, totalReason].includes(controller.signal.reason) };
    }
    throw error;
  } finally { clearTimeout(idleTimer); clearTimeout(totalTimer); if (request === active) request = null; }
}

function registerIPC() {
  const bind = (name, allowed, callback) => ipcMain.handle(name, async (event, payload) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || !allowed().includes(win) || event.senderFrame !== event.sender.mainFrame) throw new Error('请求来源无效。');
    try { return await callback(payload, win); }
    catch (error) { throw new Error(error.message || '操作失败，请重试。'); }
  });
  const all = () => [mainWindow, chatWindow, overlayWindow].filter(Boolean);
  bind('settings:get', all, () => publicSettings());
  // 两类保存共用同一把锁：读取最新状态、写盘、更新内存整体串行，互不覆盖。
  bind('settings:save', () => [mainWindow], (input) => configStore().exclusive(() => saveSettings(input)));
  bind('appearance:save', all, (input) => configStore().exclusive(() => saveAppearance(input)));
  // 对话里的“再圈一张”明确要并入；其他入口跟随“之后的截图都并入这段对话”开关。
  bind('capture:start', () => [mainWindow, chatWindow], (options) => beginCapture(null, options?.append === true || appendCaptures));
  bind('capture:cancel', () => [overlayWindow], () => cancelCapture());
  bind('capture:get', () => [overlayWindow], () => capture?.image ? { dataUrl: capture.dataUrl, width: capture.display.size.width, height: capture.display.size.height, hold: Boolean(capture.holdDevice), released: capture.released, session: capture.session, append: capture.append && chatMessages.length > 0 } : null);
  bind('capture:finish', () => [overlayWindow], (bounds) => finishCapture(bounds));
  bind('chat:get', () => [chatWindow], () => chatState());
  bind('chat:clear', () => [chatWindow], () => clearChat());
  bind('chat:restore', () => [chatWindow], (options) => restoreChat(options));
  bind('chat:discard', () => [chatWindow], (options) => discardPending(options));
  bind('chat:append', () => [chatWindow], (value) => setAppendCaptures(value));
  bind('api:test', () => [mainWindow], () => testConnection());
  bind('chat:send', () => [chatWindow], (payload) => sendChat(payload));
  bind('chat:cancel', () => [chatWindow], () => request?.controller.abort());
  bind('window:settings', () => [chatWindow, mainWindow], (tab) => showMain(['home', 'api', 'input', 'appearance'].includes(tab) ? tab : 'api'));
  bind('window:close', all, (_payload, win) => { if (win === overlayWindow) cancelCapture(); else requestClose(win); });
  bind('window:close-complete', all, (payload, win) => completeClose(win, payload));
  bind('window:minimize', () => [mainWindow, chatWindow], (_payload, win) => win.minimize());
  bind('window:pin', () => [chatWindow], (pinned, win) => { if (typeof pinned !== 'boolean') throw new Error('置顶选项无效。'); win.setAlwaysOnTop(pinned); return pinned; });
  bind('shortcut:recording', () => [mainWindow], async (recording) => {
    if (Boolean(recording) === inputRecording) return;
    inputRecording = Boolean(recording);
    if (inputRecording) { const child = inputProcess; inputProcess = null; inputReady = false; child?.kill(); }
    else await startInput(settings);
  });
}

// 第一次关掉主窗口时说明圈问仍在后台：不然用户会以为程序退出了，或找不到它。只提示一次。
function showTrayHint() {
  if (settings.trayHintShown || !tray || process.platform !== 'win32') return;
  const key = settings.shortcut.replace('Control', 'Ctrl').replace('Space', '空格').replace('Super', 'Win');
  tray.displayBalloon({ iconType: 'info', title: '圈问仍在后台运行', content: inputReady ? `按 ${key} 随时圈选；右键托盘图标可以打开或退出。` : '右键托盘图标可以圈选、打开设置或退出。' });
  settings = { ...settings, trayHintShown: true };
  configStore().exclusive(() => configStore().write({ ...settings, encryptedKey })).catch(() => {});
}

function trayIcon() {
  const pixels = Buffer.alloc(32 * 32 * 4);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const distance = Math.hypot(x - 15.5, y - 15.5);
    const index = (y * 32 + x) * 4;
    // createFromBitmap 使用 BGRA 顺序：底色 Google 蓝 #4285F4，圆环白色。
    if (distance < 15) { const ring = distance > 7 && distance < 10; pixels[index] = ring ? 255 : 244; pixels[index + 1] = ring ? 255 : 133; pixels[index + 2] = ring ? 255 : 66; pixels[index + 3] = 255; }
  }
  return nativeImage.createFromBitmap(pixels, { width: 32, height: 32 });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => showMain());
  app.whenReady().then(async () => {
    await readSettings(); registerIPC();
    tray = new Tray(trayIcon());
    tray.setToolTip('圈问 · 圈一下，接着问');
    tray.setContextMenu(Menu.buildFromTemplate([{ label: '圈选屏幕', click: () => beginCapture().catch((error) => notify(error.message)) }, { label: '回到对话', click: () => { if (chatWindow && !chatWindow.isDestroyed() && hasChat()) { showWindow(chatWindow); } else beginCapture().catch((error) => notify(error.message)); } }, { label: '打开圈问', click: () => showMain() }, { label: '快捷方式设置', click: () => showMain('input') }, { type: 'separator' }, { label: '退出圈问', click: () => app.quit() }]));
    tray.on('double-click', () => showMain());
    nativeTheme.on('updated', () => { if (settings.theme === 'system') broadcastSettings(); });
    await startInput(settings).catch((error) => { startupNotice = error.message; });
    await grabber.start().catch(() => {});
    showMain();
  });
  app.on('before-quit', () => { quitting = true; request?.controller.abort(); inputProcess?.kill(); grabber.stop(); });
  app.on('window-all-closed', () => {});
  app.on('activate', () => showMain());
}
