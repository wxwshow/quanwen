const { _electron: electron, expect } = require('@playwright/test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');

const root = path.join(__dirname, '..');
const probe = path.join(root, 'artifacts', 'InputProbe.exe');
// 最近一次注入的有界诊断快照（不含任何密钥或用户数据）。
let lastProbe = null;
const sendInput = (event) => {
  const result = spawnSync(probe, [event], { windowsHide: true, timeout: 5000 });
  lastProbe = { event, status: result.status, signal: result.signal, error: result.error?.message || '', stderr: String(result.stderr || '').slice(0, 200) };
  if (result.error || result.signal || result.status !== 0) {
    throw new Error(`Native input probe failed: ${event} (status=${result.status}, signal=${result.signal || 'none'}, error=${lastProbe.error || 'none'}, stderr=${lastProbe.stderr || 'empty'})`);
  }
};
// 按测试自身 Electron 主进程 PID 统计 Hook 子进程：旧代次被 kill 后应只剩当前一个实例。
// 机器上可能同时运行正式应用（各有其 Hook），全名计数会误报，故按父进程过滤；-1 表示观测本身失败。
const hookProcessCount = (parentPid) => {
  if (!Number.isInteger(parentPid)) return -1;
  const result = spawnSync('powershell', ['-NoProfile', '-Command', `@(Get-CimInstance Win32_Process -Filter "Name='Quanwen.MouseHook.exe'" | Where-Object { $_.ParentProcessId -eq ${parentPid} }).Count`], { windowsHide: true, timeout: 8000, encoding: 'utf8' });
  if (result.error || result.signal || result.status !== 0) return -1;
  const count = Number(String(result.stdout || '').trim());
  return Number.isInteger(count) ? count : -1;
};

(async () => {
  const compiler = path.join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  await fs.mkdir(path.join(root, 'artifacts'), { recursive: true });
  const compilation = spawnSync(compiler, ['/nologo', '/out:' + probe, path.join(__dirname, 'InputProbe.cs')], { windowsHide: true, stdio: 'inherit' });
  if (compilation.status !== 0) throw new Error('Native test input probe could not compile.');
  const electronExecutable = require('electron');
  const requests = [];
  const server = http.createServer((req, res) => {
    let data = '';
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => {
      requests.push(JSON.parse(data));
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const text = '本机测试服务已收到选区。';
      const packet = req.url.endsWith('/messages') ? { type: 'content_block_delta', delta: { type: 'text_delta', text } }
        : req.url.endsWith('/responses') ? { type: 'response.output_text.delta', delta: text }
        : req.url.endsWith('/generation') ? { output: { choices: [{ message: { content: [{ text }] } }] } }
        : { choices: [{ delta: { content: text } }] };
      res.write('data: ' + JSON.stringify(packet) + '\n\n');
      if (req.url.endsWith('/messages')) res.end('data: {"type":"message_stop"}\n\n');
      else if (req.url.endsWith('/responses')) res.end('data: {"type":"response.completed","response":{"status":"completed"}}\n\n');
      else if (req.url.endsWith('/generation')) res.end();
      else res.end('data: [DONE]\n\n');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let app;
  try {
    app = await electron.launch({ executablePath: electronExecutable, args: [path.join(__dirname, 'desktop-harness.cjs')], cwd: root, timeout: 20000, env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, QUANWEN_DEV_URL: undefined } });
  } catch (error) { server.close(); throw error; }
  let userData;
  const rendererErrors = [];
  app.on('window', (page) => page.on('pageerror', (error) => rendererErrors.push(error.message)));
  try {
    const home = await app.firstWindow();
    await expect(home.getByRole('button', { name: '开始圈选', exact: true })).toBeVisible();
    userData = await app.evaluate(({ app }) => app.getPath('userData'));
    const electronPid = await app.evaluate(() => process.pid);
    const initial = await home.evaluate(() => window.quanwen.getSettings());
    expect(initial.inputReady).toBe(true);
    expect(initial.notice).toBe('');
    const key = 'local-test-secret-not-a-real-key';
    const settings = { ...initial, baseUrl: `http://127.0.0.1:${server.address().port}/v1`, model: 'local-vision-test', apiKey: key, shortcut: 'F8', keyboardMode: 'hold', mouseButton: 'back', mouseMode: 'hold' };
    await home.evaluate((value) => window.quanwen.saveSettings(value), settings);
    const saved = await fs.readFile(path.join(userData, 'settings.json'), 'utf8');
    expect(saved).not.toContain(key);
    expect(JSON.parse(saved).encryptedKey).toBeTruthy();
    expect(JSON.parse(saved).protocol).toBe('openai');
    expect(JSON.parse(saved).provider).toBe('custom');
    const otherBase = settings.baseUrl.replace('127.0.0.1', 'localhost');
    const changedOrigin = await home.evaluate(async (baseUrl) => {
      const previous = await window.quanwen.getSettings();
      try { await window.quanwen.saveSettings({ ...previous, baseUrl }); return ''; }
      catch (error) { return error.message; }
    }, otherBase);
    expect(changedOrigin).toContain('地址已更换');
    expect((await home.evaluate(() => window.quanwen.getSettings())).baseUrl).toBe(settings.baseUrl);
    for (const protocol of ['dashscope', 'anthropic', 'responses']) {
      await home.evaluate(async (protocol) => {
        const previous = await window.quanwen.getSettings();
        return window.quanwen.saveSettings({ ...previous, protocol });
      }, protocol);
      const configured = JSON.parse(await fs.readFile(path.join(userData, 'settings.json'), 'utf8'));
      expect(configured.protocol).toBe(protocol);
      expect(configured.encryptedKey).toBe(JSON.parse(saved).encryptedKey);
    }
    const mismatch = await home.evaluate(async () => {
      const previous = await window.quanwen.getSettings();
      try { await window.quanwen.saveSettings({ ...previous, baseUrl: previous.baseUrl + '/chat/completions' }); return ''; }
      catch (error) { return error.message; }
    });
    expect(mismatch).toContain('不匹配');
    await home.evaluate(async () => {
      const previous = await window.quanwen.getSettings();
      await window.quanwen.saveSettings({ ...previous, protocol: 'openai', provider: 'qwen' });
    });
    await home.screenshot({ path: path.join(root, 'artifacts', 'desktop-home.png') });

    await app.evaluate(async ({ BrowserWindow, screen }) => {
      const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      global.testCover = new BrowserWindow({ ...display.bounds, frame: false, backgroundColor: '#e9efe4', webPreferences: { nodeIntegration: false, contextIsolation: true } });
      await global.testCover.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<html><body style="font:28px sans-serif;background:#e9efe4;color:#355641;padding:80px"><h1>圈问 · 本机交互测试</h1><p>这是受控测试窗口，不包含用户资料。</p><p>Screen capture and local API integration test.</p></body></html>'));
      // 等待 cover 真正获得焦点（focus 事件唤醒 + isFocused 复核），有界 5s；避免在窗口激活过渡期注入全局按键。
      const focused = new Promise((resolve) => global.testCover.once('focus', resolve));
      global.testCover.show(); global.testCover.focus();
      const deadline = Date.now() + 5000;
      while (!global.testCover.isFocused() && Date.now() < deadline) await Promise.race([focused, new Promise((resolve) => setTimeout(resolve, 50))]);
      if (!global.testCover.isFocused()) throw new Error('Test cover window did not gain focus within 5s.');
    });

    // 就绪门：最后一次 saveSettings 会重启 MouseHook（inputReady 先置 false，新代次装好钩子后才置 true），
    // 注入前有界复查当前代次 ready 与生效配置，并确认旧代次进程已退出（只剩一个 Hook 实例）。
    await expect.poll(async () => (await home.evaluate(() => window.quanwen.getSettings())).inputReady, { timeout: 5000, intervals: [100] }).toBe(true);
    const preInjection = await home.evaluate(() => window.quanwen.getSettings());
    expect(preInjection.shortcut).toBe('F8');
    expect(preInjection.keyboardMode).toBe('hold');
    expect(preInjection.notice).toBe('');
    await expect.poll(() => hookProcessCount(electronPid), { timeout: 6000, intervals: [200], message: '测试主进程的 MouseHook 子进程数未收敛到 1（旧代次未退出或当前代次缺失）' }).toBe(1);

    const firstWindow = app.waitForEvent('window');
    sendInput('key-down');
    const coldStart = Date.now();
    let overlay;
    try {
      overlay = await Promise.race([
        firstWindow,
        new Promise((resolve, reject) => { setTimeout(() => reject(new Error('cold-start overlay timeout')), 30000).unref(); }),
      ]);
    } catch (error) {
      // 首次 key-down→overlay 失败：不重发按键，立即收集有界、无密钥/无 userData 的诊断后失败。
      const diag = { elapsedMs: Date.now() - coldStart, lastProbe, hookProcesses: hookProcessCount(electronPid), rendererErrors: rendererErrors.slice(0, 5) };
      try { diag.windows = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((win) => ({ title: win.getTitle(), visible: win.isVisible(), focused: win.isFocused() }))); } catch (e) { diag.windows = 'unavailable: ' + e.message; }
      try { diag.cover = await app.evaluate(() => (global.testCover && !global.testCover.isDestroyed()) ? { visible: global.testCover.isVisible(), focused: global.testCover.isFocused() } : null); } catch (e) { diag.cover = 'unavailable: ' + e.message; }
      try { const state = await home.evaluate(() => window.quanwen.getSettings()); diag.input = { inputReady: state.inputReady, shortcut: state.shortcut, keyboardMode: state.keyboardMode, notice: state.notice }; } catch (e) { diag.input = 'unavailable: ' + e.message; }
      throw new Error(`First F8 injection produced no overlay window: ${error.message}. Diagnostics: ${JSON.stringify(diag)}`);
    }
    let captureSession = 0;
    const captureReady = async () => {
      await expect.poll(async () => overlay.evaluate(async () => (await window.quanwen.getCapture())?.session ?? 0), { intervals: [10] }).toBeGreaterThan(captureSession);
      captureSession = await overlay.evaluate(async () => (await window.quanwen.getCapture()).session);
      await overlay.waitForFunction((session) => {
        const stage = document.querySelector('#capture-stage');
        const image = document.querySelector('#screen-image');
        return stage?.dataset.session === String(session) && image?.style.visibility !== 'hidden' && image.complete && image.naturalWidth > 0;
      }, captureSession);
    };
    const openCapture = async (trigger) => { if (trigger) trigger(); await captureReady(); };
    await captureReady();
    console.log(`cold capture ready in ${Date.now() - coldStart}ms (first overlay creation)`);
    await overlay.mouse.move(80, 85); await overlay.mouse.down(); await overlay.mouse.move(640, 330, { steps: 10 }); await overlay.mouse.up();
    await expect(overlay.locator('.capture-tip')).toContainText('选区已就绪');
    const newWindow = app.waitForEvent('window');
    sendInput('key-up');
    const chat = await newWindow;
    await expect(chat.locator('#annotation-canvas')).toBeVisible();
    await chat.locator('#question').fill('请说明图片内容');
    await chat.getByRole('button', { name: '发送问题' }).click();
    await expect(chat.locator('.message.assistant')).toContainText('本机测试服务已收到选区');
    expect(requests).toHaveLength(1);
    expect(requests[0].messages[0].content[1].image_url.url).toMatch(/^data:image\/jpeg;base64,/);
    expect(requests[0].enable_thinking).toBe(false);
    await chat.locator('#question').fill('继续解释'); await chat.keyboard.press('Enter');
    await expect(chat.locator('.message.assistant')).toHaveCount(2);
    await expect(chat.getByRole('button', { name: '发送问题' })).toBeVisible();
    expect(requests[1].messages).toHaveLength(3);
    await chat.screenshot({ path: path.join(root, 'artifacts', 'desktop-chat.png') });

    for (const protocol of ['dashscope', 'anthropic', 'responses']) {
      await home.evaluate(async (protocol) => {
        const previous = await window.quanwen.getSettings();
        await window.quanwen.saveSettings({ ...previous, protocol, provider: protocol === 'dashscope' ? 'qwen-native' : 'custom' });
      }, protocol);
      await chat.getByRole('button', { name: '清空对话' }).click();
      await expect(chat.locator('.message')).toHaveCount(0);
      await chat.locator('#question').fill(`用 ${protocol} 解释图片`);
      await chat.getByRole('button', { name: '发送问题' }).click();
      await expect(chat.locator('.message.assistant')).toContainText('本机测试服务已收到选区');
      await expect(chat.getByRole('button', { name: '发送问题' })).toBeVisible();
      const first = requests.at(-1);
      if (protocol === 'dashscope') {
        expect(first.input.messages[0].content[1].image).toMatch(/^data:image\/jpeg;base64,/);
        expect(first.parameters).toEqual({ incremental_output: true, enable_thinking: false });
      } else if (protocol === 'anthropic') {
        expect(first.messages[0].content[1].source.media_type).toBe('image/jpeg');
        expect(first.messages[0].content[1].source.data).toBeTruthy();
      } else {
        expect(first.input[0].content[1].image_url).toMatch(/^data:image\/jpeg;base64,/);
        expect(first.store).toBe(false);
      }
      await chat.locator('#question').fill('继续解释'); await chat.keyboard.press('Enter');
      await expect(chat.locator('.message.assistant')).toHaveCount(2);
      await expect(chat.getByRole('button', { name: '发送问题' })).toBeVisible();
      const second = requests.at(-1);
      const history = protocol === 'dashscope' ? second.input.messages : protocol === 'responses' ? second.input : second.messages;
      expect(history).toHaveLength(3);
      expect(history[1].role).toBe('assistant');
      expect(history[2].role).toBe('user');
    }

    await home.evaluate(() => window.quanwen.saveAppearance({ fontSize: 18, theme: 'dark' }));
    const appearanceStored = JSON.parse(await fs.readFile(path.join(userData, 'settings.json'), 'utf8'));
    expect(appearanceStored.fontSize).toBe(18);
    expect(appearanceStored.theme).toBe('dark');
    expect(appearanceStored.encryptedKey).toBe(JSON.parse(saved).encryptedKey);
    await expect.poll(() => chat.evaluate(() => document.documentElement.style.fontSize)).toBe('18px');
    expect(await chat.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
    await chat.locator('#font-increase').click();
    await expect.poll(() => chat.evaluate(() => document.documentElement.style.fontSize)).toBe('19px');
    await home.evaluate(() => window.quanwen.saveAppearance({ fontSize: 16, theme: 'light' }));
    await expect.poll(() => chat.evaluate(() => document.documentElement.style.fontSize)).toBe('16px');

    const homeUrl = home.url();
    const homeWindowId = await app.evaluate(({ BrowserWindow }, url) => BrowserWindow.getAllWindows().find((win) => win.webContents.getURL() === url).id, homeUrl);
    await home.evaluate(() => window.quanwen.closeWindow());
    await home.evaluate(() => window.quanwen.showSettings('appearance'));
    await home.waitForTimeout(380);
    const reopened = await app.evaluate(({ BrowserWindow }, id) => {
      const win = BrowserWindow.fromId(id);
      return { visible: win.isVisible(), minimized: win.isMinimized() };
    }, homeWindowId);
    expect(reopened).toEqual({ visible: true, minimized: false });
    await expect(home.locator('.desktop-shell')).toHaveCSS('opacity', '1');

    sendInput('mouse-down');
    const warmStart = Date.now();
    await captureReady();
    console.log(`warm capture ready in ${Date.now() - warmStart}ms (reused overlay window)`);
    await overlay.mouse.move(120, 100); await overlay.mouse.down(); await overlay.mouse.move(700, 370, { steps: 10 }); await overlay.mouse.up();
    await expect(overlay.locator('.capture-tip')).toContainText('选区已就绪');
    const previousVersion = await chat.evaluate(async () => (await window.quanwen.getChat()).version);
    sendInput('mouse-up');
    await expect.poll(async () => (await chat.evaluate(() => window.quanwen.getChat())).version).toBe(previousVersion + 1);
    await expect(chat.locator('.chat-welcome')).toBeVisible();

    await openCapture(() => sendInput('mouse-down'));
    sendInput('mouse-up');
    await expect.poll(async () => overlay.evaluate(() => window.quanwen.getCapture())).toBeNull();
    expect((await chat.evaluate(() => window.quanwen.getChat())).version).toBe(previousVersion + 1);

    await home.evaluate(async () => { const settings = await window.quanwen.getSettings(); await window.quanwen.saveSettings({ ...settings, keyboardMode: 'tap', mouseMode: 'tap' }); });
    await openCapture(() => { sendInput('key-down'); sendInput('key-up'); });
    await overlay.mouse.move(100, 90); await overlay.mouse.down(); await overlay.mouse.move(580, 300, { steps: 6 }); await overlay.mouse.up();
    await expect.poll(async () => (await chat.evaluate(() => window.quanwen.getChat())).version).toBe(previousVersion + 2);
    await openCapture(() => { sendInput('mouse-down'); sendInput('mouse-up'); });
    expect((await overlay.evaluate(() => window.quanwen.getCapture())).hold).toBe(false);
    await overlay.mouse.move(150, 110); await overlay.mouse.down(); await overlay.mouse.move(620, 350, { steps: 6 }); await overlay.mouse.up();
    await expect.poll(async () => (await chat.evaluate(() => window.quanwen.getChat())).version).toBe(previousVersion + 3);
    expect(rendererErrors).toEqual([]);
    console.log('PASS: native launch, encrypted key, cross-origin key protection, protocol persistence, appearance persistence and live font scaling, keyboard/mouse hold and tap, reused fast capture overlay, empty-selection cancel, screenshot, four local API formats and follow-ups.');
  } finally {
    // 清理注入尽力而为：探针失败不能阻断 app/server/userData 清理，也不能掩盖原始失败原因。
    try { sendInput('key-up'); } catch (error) { console.error('cleanup key-up failed:', error.message); }
    try { sendInput('mouse-up'); } catch (error) { console.error('cleanup mouse-up failed:', error.message); }
    await app.close(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
    if (userData) await fs.rm(userData, { recursive: true, force: true, maxRetries: 3 });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
