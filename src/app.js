import './style.css';
import { bridge } from './bridge.js';
import { icon, escapeHTML as esc, shortcutLabel } from './icons.js';
import { initCapture } from './capture.js';
import { initChat } from './chat.js';
import { providers, protocols } from './providers.json';
import { initAppearance, THEMES, FONT_MIN, FONT_MAX, FONT_DEFAULT } from './appearance.js';
import { toast, windowControls, bindWindowControls } from './ui.js';
import { animateIn, animateOut, bindSpecular, moveIndicator, prefersReducedMotion, staggerIn, tapFeedback, textFeedback, toggleHidden } from './motion.js';
import { ANSWER_LANGUAGES, rules } from './rules.js';
import { version } from '../package.json';

const app = document.querySelector('#app');
const view = new URLSearchParams(location.search).get('view') || 'home';
bridge.onNotice(toast);
bridge.onWindowShown?.(() => animateIn(document.querySelector('.desktop-shell'), { distance: 10, duration: 280, scale: 0.985, spring: true }));
bridge.onWindowClosing?.((token) => animateOut(document.querySelector('.desktop-shell'), { distance: 6, duration: 140, scale: 0.985, onFinish: () => bridge.completeWindowClose?.(token) }));

const TABS = [
  { id: 'home', name: '开始使用', icon: 'home', tone: 'blue' },
  { id: 'api', name: '模型与 API', icon: 'plug', tone: 'indigo' },
  { id: 'input', name: '快捷方式', icon: 'keyboard', tone: 'purple' },
  { id: 'appearance', name: '外观', icon: 'palette', tone: 'pink' },
];
const AUTO_SAVE = '改动自动保存';
const savedMessage = (kind) => (bridge.native ? '已保存，立即生效。' : kind === 'input' ? '预览设置已更新；真实全局按键需在桌面版体验。' : '预览设置已更新。');
const trimSlash = (value) => value.replace(/\/+$/, '');
const macSelect = (inner) => `<span class="mac-select">${inner}<span class="mac-select-chevron" aria-hidden="true">${icon('chevronsUpDown')}</span></span>`;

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
  // 页面代次：切页 / 原地刷新都会递增，旧的退出动画回调与异步保存不得覆盖新页。
  let pageGeneration = 0;
  let pageCleanup = null;

  const keycaps = (shortcut) => shortcutLabel(shortcut).map((key) => `<kbd>${esc(key)}</kbd>`).join('<span class="key-plus">+</span>');
  const pageName = () => TABS.find((item) => item.id === tab).name;

  // 持久 DOM 壳层：完全无侧边栏，顶部居中悬浮 Liquid Glass 药丸导航岛。
  app.innerHTML = `<div class="desktop-shell spatial-shell">
    <header class="titlebar glass-topbar">
      <div class="titlebar-brand">
        <span class="brand-icon">${icon('logo')}</span>
        <span class="brand-name">圈问</span>
        <span class="version">v${esc(version)}</span>
      </div>
      <div class="nav-dock liquid-pill">
        <nav aria-label="主导航"><span class="nav-indicator" aria-hidden="true"></span>${TABS.map((item) => `<button data-tab="${item.id}" class="nav-item" aria-label="${item.name}" title="${item.name}"><span class="nav-icon" data-tone="${item.tone}">${icon(item.icon)}</span><span class="nav-text">${item.name}</span></button>`).join('')}</nav>
      </div>
      <div class="titlebar-right">${bridge.native ? '' : '<span class="preview-pill"><span class="environment-dot"></span><span>预览</span></span>'}${windowControls()}</div>
    </header>
    <section class="workspace" aria-label="${esc(pageName())}">
      <main class="main-content"></main>
    </section>
  </div>`;
  const mainContent = app.querySelector('.main-content');
  const workspace = app.querySelector('.workspace');
  const navIndicator = app.querySelector('.nav-indicator');
  bindWindowControls();
  bindSpecular(app);

  // 稳定事件只委托绑定一次：悬浮岛与页内导航（[data-tab]）、圈选按钮（[data-capture]）。
  app.addEventListener('click', (event) => {
    const tabButton = event.target.closest('[data-tab]');
    if (tabButton) { showPage(tabButton.dataset.tab); return; }
    const captureButton = event.target.closest('[data-capture]');
    if (captureButton) {
      tapFeedback(captureButton, 0.95);
      captureButton.disabled = true;
      bridge.startCapture().catch((error) => toast(error.message)).finally(() => { if (captureButton.isConnected) captureButton.disabled = false; });
    }
  });

  // 悬浮岛尺寸变化（窄屏、字号调整、字体加载）后液态透镜直接重定位，不产生滑动动画。
  const snapNavIndicator = () => moveIndicator(navIndicator, app.querySelector('.nav-item.active'), { duration: 0 });
  const navObserver = new ResizeObserver(snapNavIndicator);
  navObserver.observe(app.querySelector('.nav-dock nav'));
  app.querySelectorAll('.nav-item').forEach((item) => navObserver.observe(item));
  window.addEventListener('resize', snapNavIndicator, { passive: true });
  document.fonts?.ready?.then(snapNavIndicator);
  const syncScrollTitle = () => document.documentElement.classList.toggle('is-scrolled', window.scrollY > 12);
  window.addEventListener('scroll', syncScrollTitle, { passive: true });
  syncScrollTitle();

  function syncShell() {
    app.querySelectorAll('.nav-item').forEach((button) => {
      const active = button.dataset.tab === tab;
      button.classList.toggle('active', active);
      if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    });
    const apiButton = app.querySelector('.nav-item[data-tab="api"]');
    const dot = apiButton.querySelector('.nav-dot');
    if (!settings.hasKey && !dot) apiButton.insertAdjacentHTML('beforeend', '<span class="nav-dot" title="尚未连接模型"></span>');
    if (settings.hasKey && dot) dot.remove();
    workspace.setAttribute('aria-label', pageName());
    mainContent.className = `main-content ${tab === 'home' ? 'home-content' : 'settings-content'}`;
    moveIndicator(navIndicator, app.querySelector('.nav-item.active'));
  }

  // 分段控制器滑块：radio 组对准选中的 span，主题组对准 aria-pressed=true 的按钮。
  function positionSegmented(options) {
    document.querySelectorAll('.segmented').forEach((group) => {
      const indicator = group.querySelector('.segmented-indicator');
      if (!indicator) return;
      const target = group.querySelector('input:checked + span') || group.querySelector('[aria-pressed="true"]');
      moveIndicator(indicator, target, options);
    });
  }

  function teardownPage({ captureApiDraft = true } = {}) {
    stopRecording?.();
    // 保存成功后的原地刷新传 captureApiDraft:false：草稿已按提交快照裁决，重新捕获会把旧密钥捞回来。
    if (tab === 'api') { if (captureApiDraft) captureDraft(); flushPreferences(); }
    pageCleanup?.();
    pageCleanup = null;
  }
  function flushPreferences() {
    if (!prefTimer) return;
    clearTimeout(prefTimer); prefTimer = 0;
    const prefs = readPreferences();
    if (prefs.answerLanguage) savePreferences(prefs);
  }
  function buildView() {
    const node = document.createElement('div');
    node.className = 'page-view';
    node.innerHTML = tab === 'home' ? homeMarkup() : tab === 'api' ? apiMarkup() : tab === 'input' ? inputMarkup() : appearanceMarkup();
    return node;
  }
  function bindPage() {
    pageCleanup = tab === 'api' ? bindApi() : tab === 'input' ? bindInput() : tab === 'appearance' ? bindAppearance() : null;
  }
  function mountPage({ enter = true, direction = 0 } = {}) {
    mainContent.replaceChildren(buildView());
    bindPage();
    if (enter) {
      const viewNode = mainContent.firstElementChild;
      if (direction !== 0) {
        animateIn(viewNode, { x: direction * 26, distance: 0, duration: 290, scale: 0.988 });
        staggerIn(viewNode.querySelectorAll('.glass-status-pill, .settings-card'), { x: direction * 10, distance: 6, duration: 260, stagger: 38, startDelay: 24, scale: 0.985 });
      } else {
        animateIn(viewNode, { distance: 10, duration: 220, scale: 0.992 });
      }
    }
  }
  function cancelViewMotion() {
    mainContent.firstElementChild?.getAnimations()
      .filter((animation) => animation.id === 'motion-enter' || animation.id === 'motion-exit')
      .forEach((animation) => animation.cancel());
  }
  function showPage(next) {
    const target = TABS.some((item) => item.id === next) ? next : 'home';
    if (target === tab && mainContent.firstElementChild) return;
    const prevIndex = TABS.findIndex((item) => item.id === tab);
    const nextIndex = TABS.findIndex((item) => item.id === target);
    const direction = nextIndex >= prevIndex ? 1 : -1;
    teardownPage();
    tab = target;
    const generation = ++pageGeneration;
    syncShell();
    cancelViewMotion();
    const oldView = mainContent.firstElementChild;
    const mount = () => { if (generation === pageGeneration) mountPage({ enter: true, direction }); };
    if (oldView && !prefersReducedMotion()) {
      // 退场中的旧页立即不可交互：避免用户在退场窗口里把输入打进即将销毁的节点。
      oldView.inert = true;
      animateOut(oldView, { x: -direction * 16, distance: 0, duration: 115, scale: 0.986, onFinish: mount });
    } else mount();
  }
  // 原地刷新当前页（保存成功 / 保存失败回滚），不播放切页退出动画。
  function refreshPage(options) {
    teardownPage(options);
    pageGeneration++;
    syncShell();
    cancelViewMotion();
    mountPage({ enter: false });
  }

  // ---------- 开始使用（Liquid Glass 居中光学舞台 + 悬浮状态玻璃胶囊） ----------
  function homeMarkup() {
    const shortcutBroken = bridge.native && !settings.inputReady;
    const shortcut = shortcutBroken
      ? `<div class="shortcut-inline"><span class="shortcut-warning">${icon('info')} 快捷键暂未生效</span><button class="text-button" data-tab="input">重新设置 ${icon('chevronRight')}</button></div>`
      : `<button type="button" class="shortcut-capsule liquid-pill" data-tab="input" title="修改快捷方式" aria-label="修改快捷方式"><span class="shortcut-capsule-keys">${keycaps(settings.shortcut)}</span></button>`;
    const themeLabel = THEMES.find((item) => item.id === settings.theme)?.name || '跟随系统';
    const mouseLabel = settings.mouseButton === 'back' ? '后退侧键' : settings.mouseButton === 'forward' ? '前进侧键' : '';
    const triggerSummary = `${settings.keyboardMode === 'hold' ? '按住' : '按一下'}键盘${mouseLabel ? ` · ${mouseLabel}` : ''}`;
    return `<section class="experience-panel liquid-slab glass-launchpad" data-specular>
        <div class="glass-hero">
          <div class="optical-orb" aria-hidden="true">
            <div class="optical-orb-ring"></div>
            <div class="optical-orb-core">${icon('scan')}</div>
          </div>
          <h1>随时圈出屏幕上的一处</h1>
          <p class="glass-hero-sub">不存截图，不切窗口。按下唤起键，透明光学镜头即刻在选区旁展开对话。</p>
          <div class="hero-actions">
            <button class="button primary capture-button" data-capture>${icon('scan')} 开始圈选 ${icon('arrow')}</button>
            ${shortcut}
          </div>
        </div>
        <div class="glass-status-grid">
          <button type="button" class="glass-status-pill liquid-pill" data-tab="api" data-specular>
            <span class="status-dot ${settings.hasKey ? 'ready' : ''}"></span>
            <span class="pill-meta"><small>视觉模型</small><strong>${settings.hasKey ? esc(settings.model) : '待连接模型'}</strong></span>
            <span class="mac-chevron">${icon('chevronRight')}</span>
          </button>
          <button type="button" class="glass-status-pill liquid-pill" data-tab="input" data-specular>
            <span class="status-dot sky"></span>
            <span class="pill-meta"><small>触发模式</small><strong>${esc(triggerSummary)}</strong></span>
            <span class="mac-chevron">${icon('chevronRight')}</span>
          </button>
          <button type="button" class="glass-status-pill liquid-pill" data-tab="appearance" data-specular>
            <span class="status-dot violet"></span>
            <span class="pill-meta"><small>外观材质</small><strong>${esc(themeLabel)} · ${settings.fontSize} px</strong></span>
            <span class="mac-chevron">${icon('chevronRight')}</span>
          </button>
        </div>
      </section>
      <p class="mac-footnote center-footnote">${icon('shield')}<span>${bridge.native ? 'API Key 经系统加密仅存本机 · 截图与对话只留在内存，不经任何中转服务器。' : '当前为浏览器交互预览 · 不会读取真实桌面、保存密钥或调用真实 API。'}</span></p>`;
  }

  // ---------- 模型与 API（macOS System Settings 分组列表） ----------
  const apiValues = () => apiDraft || { provider: settings.provider, protocol: settings.protocol, baseUrl: settings.baseUrl, model: settings.model, apiKey: '' };
  function apiMarkup() {
    const v = apiValues();
    const custom = v.provider === 'custom';
    return `<div class="mac-page-head"><div><h1>模型与 API</h1><p>选择国内常用服务或粘贴自有网关地址，圈问只提供工具，不经中转。</p></div></div>
      <form id="settings-form">
        <div class="mac-section-header"><span>模型连接</span><span class="subtle-badge ${settings.hasKey ? 'ok' : ''}">${settings.hasKey ? '已连接' : '待连接'}</span></div>
        <section class="settings-card mac-group liquid-slab api-card" data-specular>
          <div class="mac-row">
            <label class="field-label" for="provider">服务商<span>Provider</span></label>
            <div class="mac-row-control">${macSelect(`<select id="provider" name="provider">${providers.map((item) => `<option value="${esc(item.id)}" ${item.id === v.provider ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select>`)}</div>
          </div>
          <div class="mac-row protocol-field" ${custom ? '' : 'hidden'}>
            <label class="field-label" for="protocol">接口格式<span>API Format</span></label>
            <div class="mac-row-control">${macSelect(`<select id="protocol" name="protocol">${protocols.map((item) => `<option value="${esc(item.id)}" ${item.id === v.protocol ? 'selected' : ''}>${esc(item.shortName || item.name)}</option>`).join('')}</select>`)}</div>
          </div>
          <div class="mac-note-row"><p id="provider-hint" class="provider-note" aria-live="polite"></p></div>
          <div class="mac-row-stack">
            <label class="field-label" for="base-url">API 地址<span>Base URL</span></label>
            <input id="base-url" name="baseUrl" type="url" placeholder="粘贴服务商提供的 API 地址，会自动识别格式" value="${esc(v.baseUrl)}" spellcheck="false" autocomplete="off" maxlength="2048">
            <p id="detect-note" class="field-help detect-note" aria-live="polite" hidden></p>
            <p id="protocol-hint" class="field-help" ${custom ? '' : 'hidden'}></p>
          </div>
          <div class="mac-row-stack">
            <div class="field-label-row"><label class="field-label" for="api-key">密钥<span>API Key</span></label>${settings.hasKey ? '<button type="button" id="clear-key" class="text-button muted" aria-pressed="false">移除已存密钥</button>' : ''}</div>
            <input id="api-key" name="apiKey" type="password" value="${esc(v.apiKey || '')}" placeholder="${settings.hasKey ? '已加密保存；同一服务留空即保持不变' : '粘贴该服务商的密钥'}" autocomplete="new-password" maxlength="4096">
            <p id="key-hint" class="field-help"></p>
          </div>
          <div class="mac-row-stack">
            <label class="field-label" for="model">模型名称<span>Model ID</span></label>
            <input id="model" name="model" value="${esc(v.model)}" spellcheck="false" maxlength="128">
            <p class="field-help">必须支持图片输入。模型开通、额度与费用由服务商管理。</p>
          </div>
          <div class="mac-footer-row">
            <div class="form-footer"><span id="save-hint" class="save-hint" aria-live="polite"></span><button class="button primary" type="submit">${icon('check')} 保存配置</button></div>
            <div id="api-status" class="api-status" role="status" hidden></div>
          </div>
        </section>
        <p class="mac-footnote">${icon('lock')}<span>截图不会自动上传。只有你点击发送，选区与当前对话才会发给上述 API；保存后会自动试连确认可用。</span></p>
      </form>
      <div class="mac-section-header"><span>回答偏好</span><span class="subtle-badge" id="pref-status" aria-live="polite">${AUTO_SAVE}</span></div>
      <section class="settings-card mac-group liquid-slab api-card preference-card" data-specular>
        <div class="mac-row">
          <div class="mac-row-copy"><label class="field-label" for="answer-language">回答语言<span>Language</span></label><small>选「跟随提问语言」时不附加语言要求</small></div>
          <div class="mac-row-control">${macSelect(`<select id="answer-language" name="answerLanguage">${ANSWER_LANGUAGES.map((item) => `<option value="${esc(item.id)}" ${item.id === (settings.answerLanguage || 'auto') ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select>`)}</div>
        </div>
        <div class="mac-row-stack">
          <label class="field-label" for="system-prompt">自定义提示词<span>System Prompt</span></label>
          <textarea id="system-prompt" name="systemPrompt" rows="4" maxlength="${rules.systemPromptMax}" spellcheck="false" placeholder="例如：先给结论，再分点解释；代码问题请给出可运行的示例。">${esc(settings.systemPrompt || '')}</textarea>
          <p class="field-help">留空则不附加；最多 ${rules.systemPromptMax} 字，换模型也依然有效。</p>
        </div>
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
    const controller = new AbortController();
    const { signal } = controller;
    const form = document.querySelector('#settings-form');
    form.addEventListener('submit', saveApi, { signal });
    form.addEventListener('input', (event) => { if (event.target.id === 'base-url') detectFromUrl(); captureDraft(); }, { signal });
    document.querySelector('#provider').addEventListener('change', () => { applyProvider(); captureDraft(); }, { signal });
    document.querySelector('#protocol').addEventListener('change', () => { autoProtocol = false; updateApiHelp(); captureDraft(); }, { signal });
    document.querySelector('#clear-key')?.addEventListener('click', () => { clearKey = !clearKey; syncClearKey(); updateApiHelp(); captureDraft(); }, { signal });
    document.querySelector('#answer-language').addEventListener('change', () => savePreferences(), { signal });
    const prompt = document.querySelector('#system-prompt');
    prompt.addEventListener('input', () => { clearTimeout(prefTimer); setPrefStatus('停止输入后自动保存'); prefTimer = setTimeout(() => { prefTimer = 0; savePreferences(); }, 900); }, { signal });
    prompt.addEventListener('blur', () => { clearTimeout(prefTimer); prefTimer = 0; savePreferences(); }, { signal });
    syncClearKey();
    updateApiHelp();
    return () => controller.abort();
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
    toggleHidden(document.querySelector('.protocol-field'), !custom, { collapse: true, duration: 220 });
    document.querySelector('#provider-hint').textContent = provider.hint;
    const protocolHint = document.querySelector('#protocol-hint');
    toggleHidden(protocolHint, !custom, { distance: 3, duration: 150 });
    protocolHint.textContent = autoProtocol ? `已按地址自动选择「${protocol.name}」。${protocol.hint}` : protocol.hint;
    const note = document.querySelector('#detect-note');
    toggleHidden(note, !detectedNote, { distance: 3, duration: 150 });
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
    const generation = pageGeneration;
    button.disabled = true;
    button.classList.add('is-busy');
    button.setAttribute('aria-busy', 'true');
    const form = readApiForm();
    const submitted = { ...form };
    const next = { ...settings, ...form, baseUrl: form.baseUrl.trim(), model: form.model.trim(), apiKey: form.apiKey.trim(), clearKey, ...readPreferences() };
    try {
      settings = await bridge.saveSettings(next);
      // 竞态处理：保存期间用户继续编辑的字段要保留为草稿；没有新编辑则让旧表单
      //（含已提交的密钥）随刷新销毁，绝不把已保存密钥重新捕获回草稿。
      const current = generation === pageGeneration && tab === 'api' && document.querySelector('#provider') ? readApiForm() : apiDraft;
      const edited = Boolean(current) && Object.keys(submitted).some((key) => (current[key] || '') !== (submitted[key] || ''));
      apiDraft = edited ? { ...current, apiKey: current.apiKey === submitted.apiKey ? '' : current.apiKey } : null;
      clearKey = false; autoProtocol = false; detectedNote = ''; apiStatus = null;
      // 保存期间用户已切走：只更新侧栏状态，不强制覆盖新页。
      if (generation === pageGeneration && tab === 'api') refreshPage({ captureApiDraft: false }); else syncShell();
      toast(savedMessage());
      if (bridge.native && settings.hasKey) testConnection();
    } catch (error) { toast(error.message); }
    finally { if (button.isConnected) { button.disabled = false; button.classList.remove('is-busy'); button.removeAttribute('aria-busy'); } }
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
  async function savePreferences(snapshot) {
    // 切页时节点即将移除：调用方先取好快照再传入，防抖保存不因节点移除失效。
    const prefs = snapshot || readPreferences();
    if (!prefs.answerLanguage) return;
    // 没有新改动就不动状态：避免失焦和定时两次触发时，把刚显示的“已保存”又盖回默认文字。
    if (prefs.answerLanguage === (settings.answerLanguage || 'auto') && prefs.systemPrompt === (settings.systemPrompt || '')) { if (document.querySelector('#pref-status')?.textContent !== '已保存') setPrefStatus(AUTO_SAVE); return; }
    setPrefStatus('正在保存…');
    try { settings = await bridge.saveSettings({ ...settings, ...prefs }); setPrefStatus('已保存'); }
    catch (error) { setPrefStatus('保存失败'); toast(error.message); }
  }

  // ---------- 快捷方式（macOS 分组列表，每项改动即保存） ----------
  const modePicker = (name, value) => `<div class="segmented" role="group" aria-label="${name === 'keyboardMode' ? '键盘触发方式' : '鼠标触发方式'}"><span class="segmented-indicator" aria-hidden="true"></span><label><input type="radio" name="${name}" value="tap" ${value === 'tap' ? 'checked' : ''}><span>按一下</span></label><label><input type="radio" name="${name}" value="hold" ${value === 'hold' ? 'checked' : ''}><span>按住</span></label></div>`;
  function inputMarkup() {
    draftShortcut = settings.shortcut;
    return `<div class="mac-page-head"><div><h1>快捷方式</h1><p>一个快捷键，或轻按鼠标侧键，提问不用换姿势。</p></div></div>
      <div class="mac-section-header"><span>键盘快捷键</span><span class="subtle-badge">${AUTO_SAVE}</span></div>
      <section class="settings-card mac-group liquid-slab input-card" data-specular>
        <div class="setting-row mac-row"><div><strong>唤起按键</strong><p>点击右侧按钮，按下你的组合键或 F1–F24</p></div><button type="button" id="record-shortcut" class="shortcut-recorder">${keycaps(draftShortcut)}<span>修改</span></button></div>
        <div class="setting-row mac-row mode-row"><div><strong>触发方式</strong><p id="keyboard-mode-help"></p></div>${modePicker('keyboardMode', settings.keyboardMode)}</div>
      </section>
      <div class="mac-section-header"><span>鼠标侧键</span><span class="subtle-badge">${AUTO_SAVE}</span></div>
      <section class="settings-card mac-group liquid-slab input-card" data-specular>
        <div class="setting-row mac-row"><div><strong>选择侧键</strong><p>启用后会替代该侧键原有的前进 / 后退动作</p></div><div class="mac-row-control">${macSelect(`<select id="mouse-button" name="mouseButton" aria-label="选择鼠标侧键"><option value="none" ${settings.mouseButton === 'none' ? 'selected' : ''}>暂不启用</option><option value="back" ${settings.mouseButton === 'back' ? 'selected' : ''}>后退侧键 · X1</option><option value="forward" ${settings.mouseButton === 'forward' ? 'selected' : ''}>前进侧键 · X2</option></select>`)}</div></div>
        <div class="setting-row mac-row mode-row" id="mouse-mode-row"><div><strong>触发方式</strong><p id="mouse-mode-help"></p></div>${modePicker('mouseMode', settings.mouseMode)}</div>
      </section>
      <p class="mac-footnote">${icon('info')}<span>按住模式：按住唤起键，用鼠标左键拖出选区，松开唤起键即提问。未选中内容时松开，或按 Esc、点右键，都会取消。</span></p>`;
  }
  function bindInput() {
    const controller = new AbortController();
    const { signal } = controller;
    document.querySelector('#record-shortcut').addEventListener('click', recordShortcut, { signal });
    document.querySelectorAll('input[name="keyboardMode"], input[name="mouseMode"], #mouse-button').forEach((input) => input.addEventListener('change', () => { updateModeHelp(); saveInput(); }, { signal }));
    updateModeHelp();
    const observer = new ResizeObserver(() => positionSegmented({ duration: 0 }));
    document.querySelectorAll('.segmented').forEach((node) => observer.observe(node));
    return () => { controller.abort(); observer.disconnect(); };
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
    if (row) toggleHidden(row, disabled, { collapse: true, duration: 220 });
    positionSegmented();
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
    catch (error) { toast(error.message); if (tab === 'input') refreshPage(); }
  }
  async function recordShortcut() {
    if (recording) return;
    const generation = pageGeneration;
    const button = document.querySelector('#record-shortcut');
    await bridge.setShortcutRecording(true);
    // await 期间用户可能已切页：立即关闭录制，不进入录制态。
    if (generation !== pageGeneration || !button?.isConnected) { bridge.setShortcutRecording(false).catch(() => {}); return; }
    recording = true;
    button.classList.add('recording'); button.textContent = '请按组合键…（Esc 取消）'; textFeedback(button);
    const controller = new AbortController();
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
      recording = false; controller.abort();
      button.classList.remove('recording'); button.innerHTML = `${keycaps(draftShortcut)}<span>修改</span>`; tapFeedback(button);
      stopRecording = null;
      return bridge.setShortcutRecording(false).catch((error) => toast(error.message));
    };
    stopRecording = cleanup;
    document.addEventListener('keydown', onKey, { capture: true, signal: controller.signal });
    window.addEventListener('blur', cleanup, { signal: controller.signal });
  }

  // ---------- 外观（macOS 显示与文字大小风格，每项改动即保存） ----------
  function appearanceMarkup() {
    const ticks = Array.from({ length: FONT_MAX - FONT_MIN + 1 }, () => '<i></i>').join('');
    return `<div class="mac-page-head"><div><h1>外观</h1><p>配色与字号立即生效，开始页、对话窗与圈选提示同步更新。</p></div></div>
      <div class="mac-section-header"><span>主题与字号</span><span class="subtle-badge">${AUTO_SAVE}</span></div>
      <section class="settings-card mac-group liquid-slab appearance-card" data-specular>
        <div class="setting-row mac-row"><div><strong>界面主题</strong><p>跟随系统时，Windows 切换深浅色会自动同步</p></div><div class="segmented" role="group" aria-label="界面主题"><span class="segmented-indicator" aria-hidden="true"></span>${THEMES.map((item) => `<button type="button" class="theme-choice" data-theme-choice="${item.id}" aria-pressed="${settings.theme === item.id}">${item.name}</button>`).join('')}</div></div>
        <div class="mac-row-stack">
          <div class="font-head"><div><strong>字体大小</strong><p>正文、按钮与对话文字一起缩放（${FONT_MIN}–${FONT_MAX} px）</p></div><output id="font-size-value" for="font-size">${settings.fontSize} px</output></div>
          <div class="font-row">
            <button type="button" class="font-step" id="font-decrease" aria-label="减小字号">A−</button>
            <div class="slider-shell"><input type="range" id="font-size" min="${FONT_MIN}" max="${FONT_MAX}" step="1" value="${settings.fontSize}" aria-label="字体大小"><div class="slider-ticks" aria-hidden="true">${ticks}</div></div>
            <button type="button" class="font-step" id="font-increase" aria-label="增大字号">A＋</button>
          </div>
          <div class="type-specimen"><div class="specimen-question">这句话想表达什么？</div><div class="specimen-answer">${icon('gemini')}<span>保持提问，比急着找到答案更重要。好奇心，是理解世界的起点。</span></div><p class="specimen-note">实际字号预览：提问气泡、回答正文与说明文字会随滑杆实时变化。</p></div>
          <div class="appearance-reset-row"><button type="button" class="text-button" id="appearance-reset">${icon('undo')} 恢复默认外观</button></div>
        </div>
      </section>
      <p class="mac-footnote">${icon('info')}<span>外观只保存在本机，不改变截图内容，也不会发送给模型。对话窗口顶部的 A− / A＋ 可随时微调字号。</span></p>`;
  }
  function bindAppearance() {
    const controller = new AbortController();
    const { signal } = controller;
    document.querySelectorAll('[data-theme-choice]').forEach((button) => button.addEventListener('click', () => persistAppearance({ theme: button.dataset.themeChoice }), { signal }));
    const slider = document.querySelector('#font-size');
    slider.addEventListener('input', () => {
      document.documentElement.style.fontSize = `${slider.value}px`;
      document.querySelector('#font-size-value').textContent = `${slider.value} px`;
      updateFontSteps();
    }, { signal });
    slider.addEventListener('change', () => persistAppearance({ fontSize: Number(slider.value) }), { signal });
    document.querySelector('#font-decrease').addEventListener('click', () => persistAppearance({ fontSize: settings.fontSize - 1 }), { signal });
    document.querySelector('#font-increase').addEventListener('click', () => persistAppearance({ fontSize: settings.fontSize + 1 }), { signal });
    document.querySelector('#appearance-reset').addEventListener('click', () => persistAppearance({ fontSize: FONT_DEFAULT, theme: 'system' }), { signal });
    updateAppearanceControls();
    const observer = new ResizeObserver(() => positionSegmented({ duration: 0 }));
    document.querySelectorAll('.segmented').forEach((node) => observer.observe(node));
    return () => { controller.abort(); observer.disconnect(); };
  }
  function updateFontSteps() {
    const slider = document.querySelector('#font-size');
    if (!slider) return;
    const value = Number(slider.value);
    const pct = ((value - FONT_MIN) / (FONT_MAX - FONT_MIN)) * 100;
    slider.style.setProperty('--slider-pct', `${pct}%`);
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
    positionSegmented();
  }
  async function persistAppearance(patch) {
    try { settings = await bridge.saveAppearance(patch); updateAppearanceControls(); }
    catch (error) { toast(error.message); }
  }

  bridge.onNavigate((next) => showPage(next));
  bridge.onSettings((next) => { settings = next; syncShell(); if (tab === 'appearance') updateAppearanceControls(); });
  syncShell();
  mountPage();
  if (settings.notice) toast(settings.notice);
}

(view === 'capture' ? initCapture(app) : view === 'chat' ? initChat(app) : initHome()).catch((error) => toast(error.message));
