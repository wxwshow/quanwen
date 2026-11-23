const { app, BrowserWindow, ipcMain, desktopCapturer, screen, safeStorage, Tray, Menu, nativeImage, nativeTheme } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { normalizeConfig, streamChat } = require('./api.cjs');
const { parseShortcut, validateInputSettings } = require('./input.cjs');

app.setName('圈问');
const DEFAULTS = { baseUrl: '', model: '', provider: 'custom', protocol: 'openai', shortcut: 'Control+Shift+Space', keyboardMode: 'tap', mouseButton: 'none', mouseMode: 'hold', fontSize: 16, theme: 'light' };
let settings = { ...DEFAULTS };
let encryptedKey = '';
let mainWindow, chatWindow, overlayWindow, tray, inputProcess;
let inputReady = false;
let inputRecording = false;
let grabProcess = null;
let grabReady = false;
let grabJob = null;
let capture = null;
let captureSession = 0;
let chatImage = null;
let chatMessages = [];
let chatVersion = 0;
let request = null;
let quitting = false;
let startupNotice = '';
const configPath = () => path.join(app.getPath('userData'), 'settings.json');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const publicSettings = () => ({ ...settings, hasKey: Boolean(encryptedKey), native: true, inputReady, notice: startupNotice });
const clampFontSize = (value) => { const size = Math.round(Number(value)); return Number.isFinite(size) ? Math.min(22, Math.max(14, size)) : 16; };
const validTheme = (value) => ['light', 'dark', 'system'].includes(value) ? value : 'light';
const resolvedTheme = () => settings.theme === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : settings.theme;

function send(win, name, data) {
  if (win && !win.isDestroyed()) win.webContents.send(name, data);
}

function notify(message) {
  send(mainWindow, 'notice', message);
  send(chatWindow, 'notice', message);
}

function makeWindow(view, options) {
  const win = new BrowserWindow({
    backgroundColor: resolvedTheme() === 'dark' ? '#0e1411' : '#f4f3ed', show: false, frame: false,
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
    mainWindow.once('ready-to-show', () => { mainWindow.show(); send(mainWindow, 'navigate', tab); });
    mainWindow.on('close', (event) => { if (!quitting) { event.preventDefault(); mainWindow.hide(); } });
    mainWindow.on('blur', () => { if (inputRecording) { inputRecording = false; startInput(settings).catch((error) => notify(error.message)); } });
  } else {
    mainWindow.show(); mainWindow.focus(); send(mainWindow, 'navigate', tab);
  }
}

async function readSettings() {
  try {
    const data = JSON.parse(await fs.readFile(configPath(), 'utf8'));
    settings = { ...DEFAULTS, ...validateInputSettings({ ...DEFAULTS, ...data }) };
    settings.fontSize = clampFontSize(settings.fontSize);
    settings.theme = validTheme(settings.theme);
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

function stopGrab() {
  const child = grabProcess;
  grabProcess = null; grabReady = false;
  if (grabJob) { clearTimeout(grabJob.timer); const job = grabJob; grabJob = null; job.reject(new Error('截屏组件已停止。')); }
  child?.kill();
}

async function startGrab() {
  if (grabProcess || process.platform !== 'win32') return;
  const child = spawn(path.join(__dirname, '..', 'assets', 'Quanwen.ScreenGrab.exe'), [String(process.pid)], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  grabProcess = child;
  let pending = Buffer.alloc(0);
  let settle;
  const ready = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  const timeout = setTimeout(() => { stopGrab(); settle.reject(new Error('截屏组件初始化超时。')); }, 5000);
  const failJob = (message) => { if (grabJob) { clearTimeout(grabJob.timer); const job = grabJob; grabJob = null; job.reject(new Error(message)); } };
  child.stdout.on('data', (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    for (;;) {
      if (grabJob && grabJob.bytes != null) {
        if (pending.length < grabJob.bytes) break;
        const data = Buffer.from(pending.subarray(0, grabJob.bytes));
        pending = pending.subarray(grabJob.bytes);
        const job = grabJob; grabJob = null; clearTimeout(job.timer);
        job.resolve(data);
        continue;
      }
      const index = pending.indexOf(10);
      if (index < 0) break;
      const line = pending.subarray(0, index).toString('utf8').trim();
      pending = pending.subarray(index + 1);
      if (line === 'ready') { grabReady = true; clearTimeout(timeout); settle.resolve(); }
      else if (line.startsWith('ok ') && grabJob) {
        const bytes = Number(line.slice(3));
        if (!Number.isInteger(bytes) || bytes < 1 || bytes > 64 * 1024 * 1024) { stopGrab(); failJob('截屏数据无效。'); }
        else grabJob.bytes = bytes;
      } else if (line.startsWith('error:')) { clearTimeout(timeout); settle.reject(new Error('截屏组件启动失败。')); failJob('截屏失败。'); }
    }
  });
  child.on('error', () => { clearTimeout(timeout); settle.reject(new Error('截屏组件不可用。')); stopGrab(); });
  child.on('exit', () => {
    clearTimeout(timeout);
    if (grabProcess === child) { grabProcess = null; grabReady = false; }
    settle.reject(new Error('截屏组件已退出。'));
    failJob('截屏组件已退出。');
  });
  await ready;
}

async function grabScreen(display) {
  if (!grabProcess) startGrab().catch(() => {});
  if (!grabReady || !grabProcess || grabJob) return null;
  const scale = display.scaleFactor;
  const command = `grab ${Math.round(display.bounds.x * scale)} ${Math.round(display.bounds.y * scale)} ${Math.round(display.size.width * scale)} ${Math.round(display.size.height * scale)} 90\n`;
  const job = {};
  const result = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
  job.timer = setTimeout(() => { if (grabJob === job) { grabJob = null; stopGrab(); } reject(new Error('截屏超时。')); }, 3000);
  grabJob = job;
  try { grabProcess.stdin.write(command); return await result; }
  catch { return null; }
  finally { if (grabJob === job) { clearTimeout(job.timer); grabJob = null; } }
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

async function beginCapture(holdDevice = null) {
  if (capture) return;
  if (request) throw new Error('请先停止当前回答，再圈选新的区域。');
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const state = { display, holdDevice, released: false, ready: false, image: null, dataUrl: '', session: ++captureSession, previousMain: mainWindow?.isVisible(), previousChat: chatWindow?.isVisible() };
  capture = state;
  mainWindow?.hide(); chatWindow?.hide();
  // 选区窗口的创建/页面加载与截屏并行，且跨次复用，避免每次圈选都冷启动。
  const overlay = ensureOverlay(display);
  try {
    await delay(60);
    if (capture !== state) return;
    if (state.holdDevice && state.released) { cancelCapture(); return; }
    // 原生 GDI 截屏为毫秒级；desktopCapturer 在 Windows 上约需数百毫秒，仅作兜底。
    const jpeg = await grabScreen(display);
    if (capture !== state) return;
    if (jpeg) {
      const decoded = nativeImage.createFromBuffer(jpeg);
      if (!decoded.isEmpty()) { state.image = decoded; state.dataUrl = `data:image/jpeg;base64,${jpeg.toString('base64')}`; }
    }
    if (!state.image) {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(display.size.width * display.scaleFactor), height: Math.round(display.size.height * display.scaleFactor) } });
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
  if (previous?.previousChat) chatWindow?.show();
  else if (previous?.previousMain) mainWindow?.show();
}

function finishCapture(bounds) {
  if (!capture?.image) throw new Error('选区已失效，请重新圈选。');
  const { display, image } = capture;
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
  if (Math.max(cropSize.width, cropSize.height) > 2200) cropped = cropped.resize(cropSize.width > cropSize.height ? { width: 2200 } : { height: 2200 });
  chatImage = { dataUrl: cropped.toDataURL(), width: cropped.getSize().width, height: cropped.getSize().height };
  chatMessages = []; chatVersion++;
  capture = null;
  endOverlay();
  const area = display.workArea;
  const winWidth = Math.min(440, area.width), winHeight = Math.min(680, area.height);
  const targetX = display.bounds.x + x + width + 14;
  const leftX = display.bounds.x + x - winWidth - 14;
  const px = targetX + winWidth <= area.x + area.width ? targetX : leftX >= area.x ? leftX : area.x + area.width - winWidth;
  const py = Math.max(area.y, Math.min(display.bounds.y + y, area.y + area.height - winHeight));
  if (!chatWindow || chatWindow.isDestroyed()) {
    chatWindow = makeWindow('chat', { width: winWidth, height: winHeight, minWidth: 360, minHeight: 480, x: Math.round(px), y: Math.round(py), alwaysOnTop: true, title: '圈问 · 对话' });
    chatWindow.once('ready-to-show', () => { chatWindow.show(); chatWindow.focus(); });
    chatWindow.on('close', (event) => {
      if (!quitting) { event.preventDefault(); request?.controller.abort(); chatWindow.hide(); }
    });
  } else {
    chatWindow.setBounds({ x: Math.round(px), y: Math.round(py), width: winWidth, height: winHeight });
    send(chatWindow, 'chat:ready', chatState()); chatWindow.show(); chatWindow.focus();
  }
}

function chatState() { return { image: chatImage, messages: chatMessages, version: chatVersion, settings: publicSettings() }; }

function registerIPC() {
  const bind = (name, allowed, callback) => ipcMain.handle(name, async (event, payload) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || !allowed().includes(win) || event.senderFrame !== event.sender.mainFrame) throw new Error('请求来源无效。');
    try { return await callback(payload, win); }
    catch (error) { throw new Error(error.message || '操作失败，请重试。'); }
  });
  const all = () => [mainWindow, chatWindow, overlayWindow].filter(Boolean);
  bind('settings:get', all, () => publicSettings());
  bind('settings:save', () => [mainWindow], async (input) => {
    if (!input || typeof input !== 'object') throw new Error('配置无效。');
    const next = { ...validateInputSettings(input), baseUrl: '', model: '', provider: 'custom', protocol: 'openai', fontSize: clampFontSize(input.fontSize ?? settings.fontSize), theme: validTheme(input.theme ?? settings.theme) };
    if (input.baseUrl || input.model || input.apiKey) Object.assign(next, normalizeConfig(input));
    let nextKey = encryptedKey;
    if (input.clearKey) nextKey = '';
    if (input.apiKey) {
      if (typeof input.apiKey !== 'string' || !input.apiKey.trim() || input.apiKey.length > 4096 || /[\r\n]/.test(input.apiKey)) throw new Error('API Key 格式不正确。');
      if (!safeStorage.isEncryptionAvailable()) throw new Error('系统加密不可用，无法安全保存 API Key。');
      nextKey = safeStorage.encryptString(input.apiKey.trim()).toString('base64');
    }
    if (nextKey && (!next.baseUrl || !next.model)) throw new Error('请填写 API 地址和模型名称，或移除已存密钥。');
    if (encryptedKey && !input.apiKey && !input.clearKey && next.baseUrl && new URL(next.baseUrl).origin !== new URL(settings.baseUrl).origin) throw new Error('API 服务地址已更换，请填写对应服务的 API Key，或移除已存密钥后保存。');
    const old = settings;
    try {
      await startInput(next);
      await fs.mkdir(app.getPath('userData'), { recursive: true });
      await fs.writeFile(`${configPath()}.tmp`, JSON.stringify({ ...next, encryptedKey: nextKey }), { mode: 0o600 });
      await fs.rename(`${configPath()}.tmp`, configPath());
    } catch (error) { await startInput(old).catch(() => {}); throw error; }
    settings = next; encryptedKey = nextKey; startupNotice = '';
    send(mainWindow, 'settings:changed', publicSettings()); send(chatWindow, 'settings:changed', publicSettings());
    return publicSettings();
  });
  bind('appearance:save', all, async (input) => {
    if (!input || typeof input !== 'object') throw new Error('外观设置无效。');
    const next = { ...settings, fontSize: clampFontSize(input.fontSize ?? settings.fontSize), theme: validTheme(input.theme ?? settings.theme) };
    await fs.mkdir(app.getPath('userData'), { recursive: true });
    await fs.writeFile(`${configPath()}.tmp`, JSON.stringify({ ...next, encryptedKey }), { mode: 0o600 });
    await fs.rename(`${configPath()}.tmp`, configPath());
    settings = next;
    for (const win of all()) send(win, 'settings:changed', publicSettings());
    return publicSettings();
  });
  bind('capture:start', () => [mainWindow, chatWindow], () => beginCapture());
  bind('capture:cancel', () => [overlayWindow], () => cancelCapture());
  bind('capture:get', () => [overlayWindow], () => capture?.image ? { dataUrl: capture.dataUrl, width: capture.display.size.width, height: capture.display.size.height, hold: Boolean(capture.holdDevice), released: capture.released, session: capture.session } : null);
  bind('capture:finish', () => [overlayWindow], (bounds) => finishCapture(bounds));
  bind('chat:get', () => [chatWindow], () => chatState());
  bind('chat:clear', () => [chatWindow], () => { if (request) throw new Error('请先停止回答。'); chatMessages = []; chatVersion++; return chatState(); });
  bind('chat:send', () => [chatWindow], async (payload) => {
    if (request) throw new Error('请等待当前回答结束。');
    if (!chatImage) throw new Error('请先圈选一块屏幕区域。');
    if (typeof payload?.text !== 'string' || !payload.text.trim() || payload.text.length > 16000) throw new Error('请输入不超过 16000 字的问题。');
    if (!encryptedKey || !settings.baseUrl || !settings.model) throw new Error('请先在设置中填写 API 地址、Key 和支持图片的模型。');
    if (chatMessages.length >= 38) throw new Error('当前对话过长，请清空对话后继续。');
    let image = chatImage.dataUrl;
    if (!chatMessages.length && payload.image) {
      if (typeof payload.image !== 'string' || payload.image.length > 12 * 1024 * 1024 || !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(payload.image)) throw new Error('标注图片无效或过大。');
      image = payload.image;
    }
    const user = { role: 'user', content: chatMessages.length ? payload.text.trim() : [{ type: 'text', text: payload.text.trim() }, { type: 'image_url', image_url: { url: image } }] };
    const controller = new AbortController();
    const active = { controller, version: chatVersion }; request = active;
    const timeout = setTimeout(() => controller.abort(new Error('请求超时，请重试。')), 120000);
    let answer = '';
    try {
      const apiKey = safeStorage.decryptString(Buffer.from(encryptedKey, 'base64'));
      await streamChat({ config: settings, apiKey, messages: [...chatMessages, user], signal: controller.signal, onDelta: (text) => { answer += text; send(chatWindow, 'chat:delta', { text, version: active.version }); } });
      chatMessages.push(user, { role: 'assistant', content: answer });
      return { text: answer };
    } catch (error) {
      if (controller.signal.aborted) {
        if (answer) chatMessages.push(user, { role: 'assistant', content: answer });
        return { text: answer, stopped: true, timedOut: Boolean(controller.signal.reason?.message === '请求超时，请重试。') };
      }
      throw error;
    } finally { clearTimeout(timeout); if (request === active) request = null; }
  });
  bind('chat:cancel', () => [chatWindow], () => request?.controller.abort());
  bind('window:settings', () => [chatWindow, mainWindow], (tab) => showMain(['home', 'api', 'input'].includes(tab) ? tab : 'api'));
  bind('window:close', all, (_payload, win) => { if (win === overlayWindow) cancelCapture(); else win.close(); });
  bind('window:minimize', () => [mainWindow, chatWindow], (_payload, win) => win.minimize());
  bind('window:pin', () => [chatWindow], (pinned, win) => { if (typeof pinned !== 'boolean') throw new Error('置顶选项无效。'); win.setAlwaysOnTop(pinned); return pinned; });
  bind('shortcut:recording', () => [mainWindow], async (recording) => {
    if (Boolean(recording) === inputRecording) return;
    inputRecording = Boolean(recording);
    if (inputRecording) { const child = inputProcess; inputProcess = null; inputReady = false; child?.kill(); }
    else await startInput(settings);
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => showMain());
  app.whenReady().then(async () => {
    await readSettings(); registerIPC();
    const pixels = Buffer.alloc(32 * 32 * 4);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const distance = Math.hypot(x - 15.5, y - 15.5);
      const index = (y * 32 + x) * 4;
      if (distance < 15) { const ring = distance > 7 && distance < 10; pixels[index] = ring ? 226 : 26; pixels[index + 1] = ring ? 239 : 107; pixels[index + 2] = ring ? 230 : 74; pixels[index + 3] = 255; }
    }
    tray = new Tray(nativeImage.createFromBitmap(pixels, { width: 32, height: 32 }));
    tray.setToolTip('圈问 · 圈一下，接着问');
    tray.setContextMenu(Menu.buildFromTemplate([{ label: '圈选屏幕', click: () => beginCapture().catch((error) => notify(error.message)) }, { label: '打开圈问', click: () => showMain() }, { label: '快捷方式设置', click: () => showMain('input') }, { type: 'separator' }, { label: '退出圈问', click: () => app.quit() }]));
    tray.on('double-click', () => showMain());
    await startInput(settings).catch((error) => { startupNotice = error.message; });
    await startGrab().catch(() => {});
    showMain();
  });
  app.on('before-quit', () => { quitting = true; request?.controller.abort(); inputProcess?.kill(); stopGrab(); });
  app.on('window-all-closed', () => {});
  app.on('activate', () => showMain());
}
