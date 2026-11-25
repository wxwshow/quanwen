import './style.css';
import { bridge } from './bridge.js';
import { icon, escapeHTML as esc, shortcutLabel } from './icons.js';
import { initCapture } from './capture.js';
import { initChat } from './chat.js';
import { providers, protocols } from './providers.json';
import { initAppearance, THEMES, FONT_MIN, FONT_MAX, FONT_DEFAULT } from './appearance.js';
import { toast, windowControls, bindWindowControls } from './ui.js';
import { animateIn, animateOut, tapFeedback, textFeedback, toggleHidden } from './motion.js';
import { ANSWER_LANGUAGES, rules } from './rules.js';
import { version } from '../package.json';

const app = document.querySelector('#app');
const view = new URLSearchParams(location.search).get('view') || 'home';
bridge.onNotice(toast);
bridge.onWindowShown?.(() => animateIn(document.querySelector('.desktop-shell'), { distance: 4, duration: 200 }));
bridge.onWindowClosing?.((token) => animateOut(document.querySelector('.desktop-shell'), { distance: 4, duration: 120, onFinish: () => bridge.completeWindowClose?.(token) }));

const TABS = [
  { id: 'home', name: '开始使用', icon: 'home' },
  { id: 'api', name: '模型与 API', icon: 'plug' },
  { id: 'input', name: '快捷方式', icon: 'keyboard' },
  { id: 'appearance', name: '外观', icon: 'palette' },
];
const AUTO_SAVE = '改动自动保存';
const savedMessage = (kind) => (bridge.native ? '已保存，立即生效。' : kind === 'input' ? '预览设置已更新；真实全局按键需在桌面版体验。' : '预览设置已更新。');
const trimSlash = (value) => value.replace(/\/+$/, '');

// 从地址推断服务商与接口格式：用户粘贴地址即可，不必再对照文档手动选格式。
function detectEndpoint(value) {
  let url;
  try { url = new URL(String(value).trim()); } catch { return {}; }
  const path = trimSlash(url.pathname);
  const href = `${url.origin}${path}`.toLowerCase();
  const preset = providers.find((item) => item.baseUrl && href.startsWith(trimSlash(item.baseUrl).toLowerCase()));
  let protocol;
  if (path.endsWith('/chat/completions') || /\/compatible-mode\//.test(path)) protocol = 'openai';
  else if (path.endsWith('/responses')) protocol = 'responses';
  else if (path.endsWith('/messages') || url.hostname === 'api.anthropic.com') protocol = 'anthropic';
  else if (path.endsWith('/services/aigc/multimodal-generation/generation')) protocol = 'dashscope';
  return { provider: preset?.id, protocol: protocol || preset?.protocol };
}

async function initHome() {
  let settings = await bridge.getSettings();
  initAppearance(settings);
  const requested = new URLSearchParams(location.search).get('tab');
  let tab = TABS.some((item) => item.id === requested) ? requested : 'home';
  let recording = false;
  let stopRecording = null;
  let draftShortcut = settings.shortcut;
  // 模型与 API 的未保存修改：切换页面不会丢，保存成功后才清掉。
  let apiDraft = null;
  let clearKey = false;
  let autoProtocol = false;
  let detectedNote = '';
  let apiStatus = null;
  let prefTimer = 0;

  const keycaps = (shortcut) => shortcutLabel(shortcut).map((key) => `<kbd>${esc(key)}</kbd>`).join('<span class="key-plus">+</span>');
  const pageName = () => TABS.find((item) => item.id === tab).name;

  function render() {
    stopRecording?.();
    app.innerHTML = `<div class="desktop-shell">
      <aside class="sidebar">
        <div class="brand"><span class="brand-icon">${icon('logo')}</span><div><strong>圈问<span class="version">BETA</span></strong><small>圈一下，接着问。</small></div></div>
        <div class="nav-label">你的工作空间</div>
        <nav aria-label="主导航">${TABS.map((item) => `<button data-tab="${item.id}" class="nav-item ${tab === item.id ? 'active' : ''}" ${tab === item.id ? 'aria-current="page"' : ''}>${icon(item.icon)}<span>${item.name}</span>${item.id === 'api' && !settings.hasKey ? '<span class="nav-dot" title="尚未连接模型"></span>' : ''}</button>`).join('')}</nav>
        <div class="sidebar-bottom"><div class="local-note">${icon('shield')}<div><strong>你的屏幕，你的选择</strong><p>只发选区 · 不经中转</p></div></div><div class="build-line"><span>QUANWEN</span><span>v${esc(version)}</span></div></div>
      </aside>
      <section class="workspace" aria-label="${esc(pageName())}">
        <header class="titlebar"><div class="titlebar-left"></div><div class="titlebar-right">${bridge.native ? '' : '<span class="environment-dot"></span><span>浏览器交互预览</span>'}${windowControls()}</div></header>
        <main class="main-content ${tab === 'home' ? 'home-content' : 'settings-content'}">${tab === 'home' ? homeMarkup() : tab === 'api' ? apiMarkup() : tab === 'input' ? inputMarkup() : appearanceMarkup()}</main>
      </section>
    </div>`;
    animateIn(document.querySelector('.main-content'), { distance: 6, duration: 220 });
    bindWindowControls();
    document.querySelectorAll('[data-tab]').forEach((button) => button.addEventListener('click', () => { tab = button.dataset.tab; render(); }));
    document.querySelectorAll('[data-capture]').forEach((button) => button.addEventListener('click', async () => { button.disabled = true; try { await bridge.startCapture(); } catch (error) { toast(error.message); } finally { button.disabled = false; } }));
    if (tab === 'api') bindApi();
    if (tab === 'input') bindInput();
    if (tab === 'appearance') bindAppearance();
  }

  // ---------- 开始使用 ----------
  function homeMarkup() {
    // 快捷键没注册成功时，在它出现的地方直接说明，而不是让用户自己猜为什么按了没反应。
    const shortcutBroken = bridge.native && !settings.inputReady;
    const shortcut = shortcutBroken
      ? `<div class="shortcut-inline"><span class="shortcut-warning">${icon('info')} 快捷键暂未生效</span><button class="text-button" data-tab="input">重新设置 ${icon('arrow')}</button></div>`
      : `<div class="shortcut-inline">或按 ${keycaps(settings.shortcut)}<button class="text-button" data-tab="input" aria-label="修改快捷方式" title="修改快捷方式">${icon('settings')}</button></div>`;
    return `<div class="eyebrow"><span class="small-line"></span> 少一点操作，多一点好奇</div>
      <div class="hero-heading"><h1>问题在哪里，<br>就在那里<span>问。</span></h1><p>不必截图、保存、切窗口。<br>圈出屏幕上的一处，和你的 AI 接着聊。</p></div>
      <div class="hero-actions"><button class="button primary capture-button" data-capture>${icon('scan')} 开始圈选 ${icon('arrow')}</button>${shortcut}</div>
      <div class="experience-panel">
        <div class="demo-document"><div class="demo-top"><span class="mini-dots"><i></i><i></i><i></i></span><span>让思路继续，而不是切换窗口</span></div><div class="demo-doc-content"><div class="demo-overline">A SMALL MOMENT OF CURIOSITY</div><h3>世界很大，问题可以很小。</h3><div class="text-lines"><i></i><i></i><i></i></div><div class="selected-quote"><span>“The important thing is not to stop questioning.”</span><div class="hand-circle"></div><div class="demo-cursor">${icon('arrowUp')}<span>你关心的这一处</span></div></div><div class="text-lines short"><i></i><i></i></div></div></div>
        <div class="demo-conversation"><div class="demo-chat-head"><span class="tiny-logo">${icon('logo')}</span><b>圈问</b><span>就在这里，接着聊</span><span class="online-dot"></span></div><div class="demo-question">这句话想表达什么？</div><div class="demo-answer"><span class="answer-star">${icon('spark')}</span><div>保持提问，比急着找到答案更重要。<br><span>好奇心，是理解世界的起点。</span><i class="typing-caret"></i></div></div><div class="demo-input">还想知道什么？<span>${icon('arrowUp')}</span></div></div>
        <div class="panel-caption"><span class="caption-dot"></span> 圈选 → 提问 → 继续思考</div>
      </div>
      <div class="bottom-strip"><div>${icon('scan')}<span><b>哪里都能问</b><small>网页、文档、代码与图表</small></span></div><div>${icon('plug')}<span><b>用你自己的模型</b><small>国内模型预设 · 多种 API 格式</small></span></div><div>${icon('mouse')}<span><b>顺手，就是好用</b><small>自定义按键与按住 / 按一下</small></span></div></div>
      <div class="setup-status"><span class="status-dot ${settings.hasKey ? 'ready' : ''}"></span><span>${settings.hasKey ? `已连接 ${esc(settings.model)} · 发送前请确认选区没有敏感信息` : '还差一步：连接一个支持图片的模型，就能开始对话。'}</span><button class="text-button" data-tab="api">${settings.hasKey ? '管理模型' : '连接模型'} ${icon('arrow')}</button></div>
      ${!bridge.native ? '<p class="preview-notice">当前为交互预览：不会读取真实桌面、保存密钥或调用真实 API。</p>' : ''}`;
  }

  // ---------- 模型与 API ----------
  const apiValues = () => apiDraft || { provider: settings.provider, protocol: settings.protocol, baseUrl: settings.baseUrl, model: settings.model, apiKey: '' };
  function apiMarkup() {
    const v = apiValues();
    const custom = v.provider === 'custom';
    return `<div class="page-heading"><div class="eyebrow">BRING YOUR OWN AI</div><h1>你的模型，你做主。</h1><p>选择常用国内服务，或粘贴自己的 API 地址。圈问只提供工具，不经中转。</p></div>
      <form id="settings-form"><section class="settings-card api-card"><div class="card-heading"><span class="setting-symbol">${icon('plug')}</span><div><h2>模型连接</h2><p>选好服务商，填入密钥，就能接着问</p></div><span class="subtle-badge">${settings.hasKey ? '已连接' : '待连接'}</span></div>
      <div class="api-choice-grid ${custom ? '' : 'single'}"><div><label class="field-label" for="provider">服务商<span>Provider</span></label><select id="provider" name="provider">${providers.map((item) => `<option value="${esc(item.id)}" ${item.id === v.provider ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select></div><div class="protocol-field" ${custom ? '' : 'hidden'}><label class="field-label" for="protocol">接口格式<span>API Format</span></label><select id="protocol" name="protocol">${protocols.map((item) => `<option value="${esc(item.id)}" ${item.id === v.protocol ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select></div></div>
      <p id="provider-hint" class="provider-note" aria-live="polite"></p>
      <label class="field-label" for="base-url">API 地址<span>Base URL</span></label><input id="base-url" name="baseUrl" type="url" placeholder="粘贴服务商提供的 API 地址，会自动识别格式" value="${esc(v.baseUrl)}" spellcheck="false" autocomplete="off" maxlength="2048"><p id="detect-note" class="field-help detect-note" aria-live="polite" hidden></p><p id="protocol-hint" class="field-help" ${custom ? '' : 'hidden'}></p>
      <div class="field-label-row"><label class="field-label" for="api-key">密钥<span>API Key</span></label>${settings.hasKey ? '<button type="button" id="clear-key" class="text-button muted" aria-pressed="false">移除已存密钥</button>' : ''}</div><input id="api-key" name="apiKey" type="password" value="${esc(v.apiKey || '')}" placeholder="${settings.hasKey ? '已加密保存；同一服务留空即保持不变' : '粘贴该服务商的密钥'}" autocomplete="new-password" maxlength="4096"><p id="key-hint" class="field-help"></p>
      <label class="field-label" for="model">模型名称<span>Model ID</span></label><input id="model" name="model" value="${esc(v.model)}" spellcheck="false" maxlength="128"><p class="field-help">必须支持图片输入。模型开通、额度与费用由服务商管理。</p>
      <div class="form-footer"><span id="save-hint" class="save-hint" aria-live="polite"></span><button class="button primary" type="submit">${icon('check')} 保存配置</button></div>
      <div id="api-status" class="api-status" role="status" hidden></div>
      </section><div class="privacy-callout">${icon('lock')}<p>截图不会自动上传。只有你点击发送，选区与当前对话才会发给上述 API；保存配置后会自动发一条极短的测试消息确认连接。截图和对话不落盘保存。</p></div></form>
      <section class="settings-card api-card preference-card"><div class="card-heading"><span class="setting-symbol">${icon('message')}</span><div><h2>回答偏好</h2><p>每次提问都会附带，换模型也依然有效</p></div><span class="subtle-badge" id="pref-status" aria-live="polite">${AUTO_SAVE}</span></div>
      <label class="field-label" for="answer-language">回答语言<span>Language</span></label><select id="answer-language" name="answerLanguage">${ANSWER_LANGUAGES.map((item) => `<option value="${esc(item.id)}" ${item.id === (settings.answerLanguage || 'auto') ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select><p class="field-help">选「跟随提问语言」时，不附加任何语言要求。</p>
      <label class="field-label" for="system-prompt">自定义提示词<span>System Prompt</span></label><textarea id="system-prompt" name="systemPrompt" rows="4" maxlength="${rules.systemPromptMax}" spellcheck="false" placeholder="例如：先给结论，再分点解释；代码问题请给出可运行的示例。">${esc(settings.systemPrompt || '')}</textarea><p class="field-help">留空则不附加；最多 ${rules.systemPromptMax} 字，只发送给上面连接的模型。</p>
      </section>`;
  }
  const readApiForm = () => ({
    provider: document.querySelector('#provider').value,
    protocol: document.querySelector('#protocol').value,
    baseUrl: document.querySelector('#base-url').value,
    model: document.querySelector('#model').value,
    apiKey: document.querySelector('#api-key').value,
  });
  function isApiDirty() {
    if (!document.querySelector('#provider')) return Boolean(apiDraft) || clearKey;
    const form = readApiForm();
    return clearKey || Boolean(form.apiKey.trim()) || form.provider !== settings.provider || form.protocol !== settings.protocol
      || trimSlash(form.baseUrl.trim()) !== trimSlash(settings.baseUrl || '') || form.model.trim() !== (settings.model || '');
  }
  function captureDraft() { apiDraft = isApiDirty() ? readApiForm() : null; updateSaveHint(); }
  const readPreferences = () => {
    const language = document.querySelector('#answer-language');
    const prompt = document.querySelector('#system-prompt');
    return language && prompt ? { answerLanguage: language.value, systemPrompt: prompt.value.trim() } : {};
  };

  function bindApi() {
    const form = document.querySelector('#settings-form');
    form.addEventListener('submit', saveApi);
    form.addEventListener('input', (event) => { if (event.target.id === 'base-url') detectFromUrl(); captureDraft(); });
    document.querySelector('#provider').addEventListener('change', () => { applyProvider(); captureDraft(); });
    document.querySelector('#protocol').addEventListener('change', () => { autoProtocol = false; updateApiHelp(); captureDraft(); });
    document.querySelector('#clear-key')?.addEventListener('click', () => { clearKey = !clearKey; syncClearKey(); updateApiHelp(); captureDraft(); });
    document.querySelector('#answer-language').addEventListener('change', savePreferences);
    const prompt = document.querySelector('#system-prompt');
    prompt.addEventListener('input', () => { clearTimeout(prefTimer); setPrefStatus('停止输入后自动保存'); prefTimer = setTimeout(savePreferences, 900); });
    prompt.addEventListener('blur', () => { clearTimeout(prefTimer); savePreferences(); });
    syncClearKey();
    updateApiHelp();
  }
  function syncClearKey() {
    const button = document.querySelector('#clear-key');
    if (!button) return;
    button.textContent = clearKey ? '已选择移除（保存后生效，再点一次取消）' : '移除已存密钥';
    button.setAttribute('aria-pressed', String(clearKey));
  }
  function detectFromUrl() {
    const providerSelect = document.querySelector('#provider');
    if (providerSelect.value !== 'custom') return;
    const found = detectEndpoint(document.querySelector('#base-url').value);
    const protocolSelect = document.querySelector('#protocol');
    detectedNote = '';
    if (found.provider && found.provider !== 'custom') {
      const preset = providers.find((item) => item.id === found.provider);
      providerSelect.value = preset.id;
      protocolSelect.value = preset.protocol;
      const model = document.querySelector('#model');
      if (!model.value.trim()) model.value = preset.model;
      autoProtocol = false;
      detectedNote = `已按地址识别为「${preset.name}」，接口格式已自动设置。`;
    } else if (found.protocol && found.protocol !== protocolSelect.value) {
      protocolSelect.value = found.protocol;
      autoProtocol = true;
    }
    updateApiHelp();
  }
  function applyProvider() {
    const provider = providers.find((item) => item.id === document.querySelector('#provider').value);
    detectedNote = '';
    autoProtocol = false;
    if (provider.id !== 'custom') {
      document.querySelector('#base-url').value = provider.baseUrl;
      document.querySelector('#model').value = provider.model;
      document.querySelector('#protocol').value = provider.protocol;
      // 换了服务商就不该沿用刚输入的密钥
      document.querySelector('#api-key').value = '';
    }
    updateApiHelp();
  }
  function updateApiHelp() {
    const select = document.querySelector('#provider');
    if (!select) return;
    const provider = providers.find((item) => item.id === select.value);
    const protocol = protocols.find((item) => item.id === document.querySelector('#protocol').value);
    const custom = provider.id === 'custom';
    // 预设服务商的接口格式是确定的，只有自定义服务才需要看到格式选项与格式说明。
    toggleHidden(document.querySelector('.protocol-field'), !custom, { distance: 3, duration: 140 });
    document.querySelector('.api-choice-grid').classList.toggle('single', !custom);
    document.querySelector('#provider-hint').textContent = provider.hint;
    const protocolHint = document.querySelector('#protocol-hint');
    toggleHidden(protocolHint, !custom, { distance: 3, duration: 140 });
    protocolHint.textContent = autoProtocol ? `已按地址自动选择「${protocol.name}」。${protocol.hint}` : protocol.hint;
    const note = document.querySelector('#detect-note');
    toggleHidden(note, !detectedNote, { distance: 3, duration: 140 });
    note.textContent = detectedNote;
    document.querySelector('#model').placeholder = provider.placeholder;
    let changedOrigin = false;
    try { changedOrigin = settings.hasKey && new URL(document.querySelector('#base-url').value).origin !== new URL(settings.baseUrl).origin; } catch {}
    const hint = document.querySelector('#key-hint');
    hint.classList.toggle('key-warning', changedOrigin && !clearKey);
    hint.textContent = clearKey ? '保存后移除旧密钥；如果同时填写新密钥，会直接替换。' : changedOrigin ? '地址已更换，不会沿用旧密钥。请填写该服务的密钥，或移除已存密钥。' : bridge.native ? '使用 Windows 系统加密，只保存在本机。不同服务商通常需要各自的密钥。' : '浏览器预览不保存密钥，请在桌面版中填写真实密钥。';
    updateSaveHint();
    renderApiStatus();
  }
  function updateSaveHint() {
    const node = document.querySelector('#save-hint');
    if (!node) return;
    const dirty = isApiDirty();
    node.classList.toggle('dirty', dirty);
    node.textContent = dirty ? '有未保存的修改' : settings.hasKey ? '' : '填好后保存，就能开始提问';
  }
  async function saveApi(event) {
    event.preventDefault();
    const button = event.target.querySelector('[type="submit"]');
    button.disabled = true;
    button.classList.add('is-busy');
    button.setAttribute('aria-busy', 'true');
    const form = readApiForm();
    const next = { ...settings, ...form, baseUrl: form.baseUrl.trim(), model: form.model.trim(), apiKey: form.apiKey.trim(), clearKey, ...readPreferences() };
    try {
      settings = await bridge.saveSettings(next);
      clearKey = false; apiDraft = null; autoProtocol = false; detectedNote = ''; apiStatus = null;
      render();
      toast(savedMessage());
      if (bridge.native && settings.hasKey) testConnection();
    } catch (error) { toast(error.message); }
    finally { button.disabled = false; button.classList.remove('is-busy'); button.removeAttribute('aria-busy'); }
  }
  // 保存后替用户试一次：填错地址或密钥当场就知道，不用等第一次提问才发现。
  async function testConnection() {
    apiStatus = { kind: 'pending', text: '正在发送一条极短的测试消息…' };
    renderApiStatus();
    try {
      const result = await bridge.testConnection();
      apiStatus = { kind: 'ok', text: `连接正常，模型 ${(result.ms / 1000).toFixed(1)} 秒内开始回复。` };
    } catch (error) {
      apiStatus = { kind: 'error', text: `连接失败：${error.message}`, retry: true };
    }
    renderApiStatus();
  }
  function renderApiStatus() {
    const node = document.querySelector('#api-status');
    if (!node) return;
    toggleHidden(node, !apiStatus, { distance: 3, duration: 140 });
    if (!apiStatus) return;
    const changed = node.dataset.kind !== apiStatus.kind;
    node.dataset.kind = apiStatus.kind;
    node.className = `api-status ${apiStatus.kind}`;
    node.textContent = apiStatus.text;
    if (changed) textFeedback(node);
    if (apiStatus.retry) {
      const retry = document.createElement('button');
      retry.type = 'button'; retry.className = 'text-button'; retry.textContent = '重新测试';
      retry.addEventListener('click', testConnection);
      node.append(retry);
    }
  }
  function setPrefStatus(text) { const node = document.querySelector('#pref-status'); if (node) { node.textContent = text; textFeedback(node); } }
  async function savePreferences() {
    const prefs = readPreferences();
    if (!prefs.answerLanguage) return;
    // 没有新改动就不动状态：避免失焦和定时两次触发时，把刚显示的“已保存”又盖回默认文字。
    if (prefs.answerLanguage === (settings.answerLanguage || 'auto') && prefs.systemPrompt === (settings.systemPrompt || '')) { if (document.querySelector('#pref-status')?.textContent !== '已保存') setPrefStatus(AUTO_SAVE); return; }
    setPrefStatus('正在保存…');
    try { settings = await bridge.saveSettings({ ...settings, ...prefs }); setPrefStatus('已保存'); }
    catch (error) { setPrefStatus('保存失败'); toast(error.message); }
  }

  // ---------- 快捷方式（每项改动即保存） ----------
  const modePicker = (name, value) => `<div class="segmented" role="group" aria-label="${name === 'keyboardMode' ? '键盘触发方式' : '鼠标触发方式'}"><label><input type="radio" name="${name}" value="tap" ${value === 'tap' ? 'checked' : ''}><span>按一下</span></label><label><input type="radio" name="${name}" value="hold" ${value === 'hold' ? 'checked' : ''}><span>按住</span></label></div>`;
  function inputMarkup() {
    draftShortcut = settings.shortcut;
    return `<div class="page-heading"><div class="eyebrow">MAKE IT FEEL NATURAL</div><h1>用你最顺手的方式。</h1><p>一个快捷键，或轻按鼠标侧键。提问不用换姿势。</p></div>
      <section class="settings-card input-card"><div class="card-heading"><span class="setting-symbol">${icon('keyboard')}</span><div><h2>键盘快捷键</h2><p>在任意软件中唤起圈选</p></div><span class="subtle-badge">${AUTO_SAVE}</span></div><div class="setting-row"><div><strong>唤起按键</strong><p>点击右侧按钮，按下你的组合键</p></div><button type="button" id="record-shortcut" class="shortcut-recorder">${keycaps(draftShortcut)}<span>修改</span></button></div><div class="setting-row mode-row"><div><strong>触发方式</strong><p id="keyboard-mode-help"></p></div>${modePicker('keyboardMode', settings.keyboardMode)}</div></section>
      <section class="settings-card input-card"><div class="card-heading"><span class="setting-symbol">${icon('mouse')}</span><div><h2>鼠标侧键</h2><p>手不离开鼠标，也能随时提问</p></div><span class="subtle-badge">${AUTO_SAVE}</span></div><div class="setting-row"><div><strong>选择侧键</strong><p>启用后会替代该侧键原有的前进 / 后退动作</p></div><select id="mouse-button" name="mouseButton" aria-label="选择鼠标侧键"><option value="none" ${settings.mouseButton === 'none' ? 'selected' : ''}>暂不启用</option><option value="back" ${settings.mouseButton === 'back' ? 'selected' : ''}>后退侧键 · X1</option><option value="forward" ${settings.mouseButton === 'forward' ? 'selected' : ''}>前进侧键 · X2</option></select></div><div class="setting-row mode-row" id="mouse-mode-row"><div><strong>触发方式</strong><p id="mouse-mode-help"></p></div>${modePicker('mouseMode', settings.mouseMode)}</div></section>
      <div class="privacy-callout">${icon('info')}<p>按住模式：按住唤起键，用鼠标左键拖出选区，松开唤起键即提问。未选中内容时松开，或按 Esc、点右键，都会取消。</p></div>`;
  }
  function bindInput() {
    document.querySelector('#record-shortcut').addEventListener('click', recordShortcut);
    document.querySelectorAll('input[name="keyboardMode"], input[name="mouseMode"], #mouse-button').forEach((input) => input.addEventListener('change', () => { updateModeHelp(); saveInput(); }));
    updateModeHelp();
  }
  function updateModeHelp() {
    for (const device of ['keyboard', 'mouse']) {
      const help = document.querySelector(`#${device}-mode-help`);
      if (!help) continue;
      const mode = document.querySelector(`input[name="${device}Mode"]:checked`).value;
      help.textContent = mode === 'hold' ? '按住进入圈选，松开后弹出对话' : '按一下进入圈选，选好后弹出对话';
    }
    const disabled = document.querySelector('#mouse-button')?.value === 'none';
    document.querySelectorAll('input[name="mouseMode"]').forEach((input) => { input.disabled = disabled; });
    const row = document.querySelector('#mouse-mode-row');
    if (row) toggleHidden(row, disabled, { distance: 4, duration: 150 });
  }
  async function saveInput() {
    const next = {
      ...settings,
      shortcut: draftShortcut,
      keyboardMode: document.querySelector('input[name="keyboardMode"]:checked').value,
      mouseButton: document.querySelector('#mouse-button').value,
      mouseMode: document.querySelector('input[name="mouseMode"]:checked').value,
    };
    try { settings = await bridge.saveSettings(next); toast(savedMessage('input')); }
    catch (error) { toast(error.message); render(); }
  }
  async function recordShortcut() {
    if (recording) return;
    await bridge.setShortcutRecording(true);
    recording = true;
    const button = document.querySelector('#record-shortcut'); button.classList.add('recording'); button.textContent = '请按组合键…（Esc 取消）'; textFeedback(button);
    const onKey = (event) => {
      event.preventDefault(); event.stopPropagation();
      if (event.key === 'Escape') return cleanup();
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
      const map = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' };
      let key = map[event.key] || event.key;
      if (/^Key[A-Z]$/.test(event.code)) key = event.code.slice(3);
      if (/^Digit\d$/.test(event.code)) key = event.code.slice(5);
      if (!(event.ctrlKey || event.altKey || event.shiftKey) && !/^F([1-9]|1\d|2[0-4])$/.test(key)) return toast('请使用 Ctrl / Alt / Shift 组合键，或 F1–F24。');
      if (event.metaKey || (event.altKey && ['Tab', 'F4'].includes(key))) return toast('请避开 Windows 系统快捷键。');
      const supported = /^(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Enter|Tab|Backspace|Home|End|PageUp|PageDown|Up|Down|Left|Right|Insert|Delete)$/;
      if (!supported.test(key)) return toast('暂不支持这个按键，请选择字母、数字、空格或功能键。');
      draftShortcut = [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', key].filter(Boolean).join('+');
      Promise.resolve(cleanup()).then(() => { if (draftShortcut !== settings.shortcut) saveInput(); });
    };
    const cleanup = () => {
      if (!recording) return;
      recording = false; document.removeEventListener('keydown', onKey, true); window.removeEventListener('blur', cleanup);
      button.classList.remove('recording'); button.innerHTML = `${keycaps(draftShortcut)}<span>修改</span>`; tapFeedback(button);
      stopRecording = null;
      return bridge.setShortcutRecording(false).catch((error) => toast(error.message));
    };
    stopRecording = cleanup; document.addEventListener('keydown', onKey, true); window.addEventListener('blur', cleanup);
  }

  // ---------- 外观（每项改动即保存） ----------
  function appearanceMarkup() {
    return `<div class="page-heading"><div class="eyebrow">READ IT YOUR WAY</div><h1>看得清楚，才问得下去。</h1><p>配色与字号立即生效，开始页、对话与圈选提示同步更新。</p></div>
      <section class="settings-card appearance-card"><div class="card-heading"><span class="setting-symbol">${icon('palette')}</span><div><h2>主题与字号</h2><p>浅色、深色，或跟随系统</p></div><span class="subtle-badge">${AUTO_SAVE}</span></div>
      <div class="setting-row"><div><strong>界面主题</strong><p>跟随系统时，Windows 切换深浅色会自动同步</p></div><div class="segmented" role="group" aria-label="界面主题">${THEMES.map((item) => `<button type="button" class="theme-choice" data-theme-choice="${item.id}" aria-pressed="${settings.theme === item.id}">${item.name}</button>`).join('')}</div></div>
      <div class="setting-row"><div><strong>字体大小</strong><p>正文、按钮与对话文字一起缩放（${FONT_MIN}–${FONT_MAX} px）</p></div></div>
      <div class="font-row"><button type="button" class="font-step" id="font-decrease" aria-label="减小字号">A−</button><input type="range" id="font-size" min="${FONT_MIN}" max="${FONT_MAX}" step="1" value="${settings.fontSize}" aria-label="字体大小"><button type="button" class="font-step" id="font-increase" aria-label="增大字号">A＋</button><output id="font-size-value" for="font-size">${settings.fontSize} px</output></div>
      <div class="type-specimen"><div class="specimen-question">这句话想表达什么？</div><div class="specimen-answer">${icon('spark')}<span>保持提问，比急着找到答案更重要。好奇心，是理解世界的起点。</span></div><p class="specimen-note">实际字号预览：提问气泡、回答正文与说明文字会随滑杆一起变化。</p></div>
      <div class="appearance-reset-row"><button type="button" class="text-button" id="appearance-reset">${icon('undo')} 恢复默认外观</button></div></section>
      <div class="privacy-callout">${icon('info')}<p>外观只保存在本机，不改变截图内容，也不会发送给模型。对话窗口右上角的 A− / A＋ 可以随时微调字号。</p></div>`;
  }
  function bindAppearance() {
    document.querySelectorAll('[data-theme-choice]').forEach((button) => button.addEventListener('click', () => persistAppearance({ theme: button.dataset.themeChoice })));
    const slider = document.querySelector('#font-size');
    slider.addEventListener('input', () => {
      document.documentElement.style.fontSize = `${slider.value}px`;
      document.querySelector('#font-size-value').textContent = `${slider.value} px`;
      updateFontSteps();
    });
    slider.addEventListener('change', () => persistAppearance({ fontSize: Number(slider.value) }));
    document.querySelector('#font-decrease').addEventListener('click', () => persistAppearance({ fontSize: settings.fontSize - 1 }));
    document.querySelector('#font-increase').addEventListener('click', () => persistAppearance({ fontSize: settings.fontSize + 1 }));
    document.querySelector('#appearance-reset').addEventListener('click', () => persistAppearance({ fontSize: FONT_DEFAULT, theme: 'system' }));
    updateAppearanceControls();
  }
  function updateFontSteps() {
    const slider = document.querySelector('#font-size');
    if (!slider) return;
    const value = Number(slider.value);
    document.querySelector('#font-decrease').disabled = value <= FONT_MIN;
    document.querySelector('#font-increase').disabled = value >= FONT_MAX;
  }
  function updateAppearanceControls() {
    const slider = document.querySelector('#font-size');
    if (!slider) return;
    slider.value = String(settings.fontSize);
    document.querySelector('#font-size-value').textContent = `${settings.fontSize} px`;
    document.querySelectorAll('[data-theme-choice]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.themeChoice === settings.theme)));
    updateFontSteps();
  }
  async function persistAppearance(patch) {
    try { settings = await bridge.saveAppearance(patch); updateAppearanceControls(); }
    catch (error) { toast(error.message); }
  }

  bridge.onNavigate((next) => { tab = TABS.some((item) => item.id === next) ? next : 'home'; render(); });
  bridge.onSettings((next) => { settings = next; if (tab === 'appearance') updateAppearanceControls(); });
  render();
  if (settings.notice) toast(settings.notice);
}

(view === 'capture' ? initCapture(app) : view === 'chat' ? initChat(app) : initHome()).catch((error) => toast(error.message));
