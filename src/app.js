import './style.css';
import { bridge } from './bridge.js';
import { icon, escapeHTML as esc, shortcutLabel } from './icons.js';
import { initCapture } from './capture.js';
import { initChat } from './chat.js';
import { providers, protocols } from './providers.json';
import { initAppearance, THEMES, FONT_MIN, FONT_MAX, FONT_DEFAULT } from './appearance.js';
import { toast, windowControls, bindWindowControls } from './ui.js';
import { ANSWER_LANGUAGES, rules } from './rules.js';

const app = document.querySelector('#app');
const view = new URLSearchParams(location.search).get('view') || 'home';
bridge.onNotice(toast);

async function initHome() {
  let settings = await bridge.getSettings();
  initAppearance(settings);
  let tab = new URLSearchParams(location.search).get('tab') || 'home';
  let recording = false;
  let stopRecording = null;
  let draftShortcut = settings.shortcut;
  let clearKey = false;

  const keycaps = (shortcut) => shortcutLabel(shortcut).map((key) => `<kbd>${esc(key)}</kbd>`).join('<span class="key-plus">+</span>');
  function render() {
    stopRecording?.();
    app.innerHTML = `<div class="desktop-shell">
      <aside class="sidebar">
        <div class="brand"><span class="brand-icon">${icon('logo')}</span><div><strong>圈问<span class="version">BETA</span></strong><small>圈一下，接着问。</small></div></div>
        <div class="nav-label">你的工作空间</div>
        <nav aria-label="主导航">
          <button data-tab="home" class="nav-item ${tab === 'home' ? 'active' : ''}">${icon('home')}<span>开始使用</span></button>
          <button data-tab="api" class="nav-item ${tab === 'api' ? 'active' : ''}">${icon('plug')}<span>模型与 API</span>${!settings.hasKey ? '<span class="nav-dot"></span>' : ''}</button>
          <button data-tab="input" class="nav-item ${tab === 'input' ? 'active' : ''}">${icon('keyboard')}<span>快捷方式</span></button>
          <button data-tab="appearance" class="nav-item ${tab === 'appearance' ? 'active' : ''}">${icon('palette')}<span>外观</span></button>
        </nav>
        <div class="sidebar-bottom"><div class="local-note">${icon('shield')}<div><strong>你的屏幕，你的选择</strong><p>只发送选区 · 不经中转服务器</p></div></div><div class="build-line"><span>QUANWEN</span><span>v0.1.0</span></div></div>
      </aside>
      <section class="workspace">
        <header class="titlebar"><div class="breadcrumb">个人工具 <span>/</span> ${tab === 'home' ? '开始使用' : tab === 'api' ? '模型与 API' : tab === 'input' ? '快捷方式' : '外观'}</div><div class="titlebar-right"><span class="environment-dot"></span><span>${bridge.native ? 'Windows 桌面版' : '浏览器交互预览'}</span>${windowControls()}</div></header>
        <main class="main-content ${tab === 'home' ? 'home-content' : 'settings-content'}">${tab === 'home' ? homeMarkup() : tab === 'api' ? apiMarkup() : tab === 'input' ? inputMarkup() : appearanceMarkup()}</main>
      </section>
    </div>`;
    bindWindowControls();
    document.querySelectorAll('[data-tab]').forEach((button) => button.addEventListener('click', () => { tab = button.dataset.tab; clearKey = false; render(); }));
    document.querySelectorAll('[data-capture]').forEach((button) => button.addEventListener('click', async () => { button.disabled = true; try { await bridge.startCapture(); } catch (error) { toast(error.message); } finally { button.disabled = false; } }));
    document.querySelector('#settings-form')?.addEventListener('submit', save);
    document.querySelector('#record-shortcut')?.addEventListener('click', recordShortcut);
    document.querySelector('#clear-key')?.addEventListener('click', () => { clearKey = !clearKey; document.querySelector('#clear-key').textContent = clearKey ? '已选择移除（保存后生效）' : '移除已存密钥'; updateApiHelp(); });
    document.querySelector('#provider')?.addEventListener('change', applyProvider);
    document.querySelector('#protocol')?.addEventListener('change', updateApiHelp);
    document.querySelector('#base-url')?.addEventListener('input', updateApiHelp);
    updateApiHelp();
    document.querySelectorAll('input[name="keyboardMode"], input[name="mouseMode"], #mouse-button').forEach((input) => input.addEventListener('change', updateModeHelp));
    updateModeHelp();
    document.querySelectorAll('[data-theme-choice]').forEach((button) => button.addEventListener('click', () => persistAppearance({ theme: button.dataset.themeChoice })));
    const slider = document.querySelector('#font-size');
    slider?.addEventListener('input', () => {
      document.documentElement.style.fontSize = `${slider.value}px`;
      document.querySelector('#font-size-value').textContent = `${slider.value} px`;
      updateFontSteps();
    });
    slider?.addEventListener('change', () => persistAppearance({ fontSize: Number(slider.value) }));
    document.querySelector('#font-decrease')?.addEventListener('click', () => persistAppearance({ fontSize: settings.fontSize - 1 }));
    document.querySelector('#font-increase')?.addEventListener('click', () => persistAppearance({ fontSize: settings.fontSize + 1 }));
    document.querySelector('#appearance-reset')?.addEventListener('click', () => persistAppearance({ fontSize: FONT_DEFAULT, theme: 'light' }));
    updateAppearanceControls();
  }
  function appearanceMarkup() {
    return `<div class="page-heading"><div class="eyebrow">READ IT YOUR WAY</div><h1>看得清楚，才问得下去。</h1><p>配色与字号立即生效，并记住你的选择；开始页、对话与圈选提示同步更新。</p></div>
      <section class="settings-card appearance-card"><div class="card-heading"><span class="setting-symbol">${icon('palette')}</span><div><h2>主题与字号</h2><p>高对比浅色、夜间深色，或跟随系统</p></div><span class="subtle-badge">立即生效</span></div>
      <div class="setting-row"><div><strong>界面主题</strong><p>深色主题适合夜间与暗光环境</p></div><div class="segmented" role="group" aria-label="界面主题">${THEMES.map((item) => `<button type="button" class="theme-choice" data-theme-choice="${item.id}" aria-pressed="${settings.theme === item.id}">${item.name}</button>`).join('')}</div></div>
      <div class="setting-row"><div><strong>字体大小</strong><p>正文、按钮与对话文字一起缩放（${FONT_MIN}–${FONT_MAX} px）</p></div></div>
      <div class="font-row"><button type="button" class="font-step" id="font-decrease" aria-label="减小字号">A−</button><input type="range" id="font-size" min="${FONT_MIN}" max="${FONT_MAX}" step="1" value="${settings.fontSize}" aria-label="字体大小"><button type="button" class="font-step" id="font-increase" aria-label="增大字号">A＋</button><output id="font-size-value" for="font-size">${settings.fontSize} px</output></div>
      <div class="type-specimen"><div class="specimen-question">这句话想表达什么？</div><div class="specimen-answer">${icon('spark')}<span>保持提问，比急着找到答案更重要。好奇心，是理解世界的起点。</span></div><p class="specimen-note">以上是实际字号预览：提问气泡、回答正文与说明文字会随滑杆一起变化。</p></div>
      <div class="appearance-reset-row"><button type="button" class="text-button" id="appearance-reset">${icon('undo')} 恢复默认外观</button></div></section>
      <div class="privacy-callout">${icon('info')}<p>外观只保存在本机，不改变截图内容，也不会发送给模型。对话窗口右上角的 A− / A＋ 可以随时微调字号。</p></div>`;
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
  function homeMarkup() {
    return `<div class="eyebrow"><span class="small-line"></span> 少一点操作，多一点好奇</div>
      <div class="hero-heading"><h1>问题在哪里，<br>就在那里<span>问。</span></h1><p>不必截图、保存、切窗口。<br>圈出屏幕上的一处，和你的 AI 接着聊。</p></div>
      <div class="hero-actions"><button class="button primary capture-button" data-capture>${icon('scan')} 开始圈选 ${icon('arrow')}</button><div class="shortcut-inline">或按 ${keycaps(settings.shortcut)}<button class="text-button" data-tab="input" aria-label="修改快捷方式">${icon('settings')}</button></div></div>
      <div class="experience-panel">
        <div class="demo-document"><div class="demo-top"><span class="mini-dots"><i></i><i></i><i></i></span><span>让思路继续，而不是切换窗口</span></div><div class="demo-doc-content"><div class="demo-overline">A SMALL MOMENT OF CURIOSITY</div><h3>世界很大，问题可以很小。</h3><div class="text-lines"><i></i><i></i><i></i></div><div class="selected-quote"><span>“The important thing is not to stop questioning.”</span><div class="hand-circle"></div><div class="demo-cursor">${icon('arrowUp')}<span>你关心的这一处</span></div></div><div class="text-lines short"><i></i><i></i></div></div></div>
        <div class="demo-conversation"><div class="demo-chat-head"><span class="tiny-logo">${icon('logo')}</span><b>圈问</b><span>就在这里，接着聊</span><span class="online-dot"></span></div><div class="demo-question">这句话想表达什么？</div><div class="demo-answer"><span class="answer-star">${icon('spark')}</span><div>保持提问，比急着找到答案更重要。<br><span>好奇心，是理解世界的起点。</span><i class="typing-caret"></i></div></div><div class="demo-input">还想知道什么？<span>${icon('arrowUp')}</span></div></div>
        <div class="panel-caption"><span class="caption-dot"></span> 圈选 → 提问 → 继续思考</div>
      </div>
      <div class="bottom-strip"><div>${icon('scan')}<span><b>哪里都能问</b><small>网页、文档、代码与图表</small></span></div><div>${icon('plug')}<span><b>用你自己的模型</b><small>国内模型预设 · 多种 API 格式</small></span></div><div>${icon('mouse')}<span><b>顺手，就是好用</b><small>自定义按键与按住 / 按一下</small></span></div></div>
      <div class="setup-status"><span class="status-dot ${settings.hasKey ? 'ready' : ''}"></span><span>${settings.hasKey ? `已配置 ${esc(settings.model)} · 发送前请确认选区没有敏感信息` : '还差一步：连接一个支持图片的模型，就能开始对话。'}</span><button class="text-button" data-tab="api">${settings.hasKey ? '管理模型' : '连接模型'} ${icon('arrow')}</button></div>
      ${!bridge.native ? '<p class="preview-notice">当前为交互预览：不会读取真实桌面、保存密钥或调用真实 API。</p>' : ''}`;
  }
  function apiMarkup() {
    return `<div class="page-heading"><div class="eyebrow">BRING YOUR OWN AI</div><h1>你的模型，你做主。</h1><p>选择常用国内服务，或接入自己的 API。圈问只提供工具，不经中转。</p></div>
      <form id="settings-form"><section class="settings-card api-card"><div class="card-heading"><span class="setting-symbol">${icon('plug')}</span><div><h2>模型连接</h2><p>选好服务商，填入密钥，就能接着问</p></div><span class="subtle-badge">${settings.hasKey ? '已配置' : '待配置'}</span></div>
      <div class="api-choice-grid"><div><label class="field-label" for="provider">服务商预设<span>Provider</span></label><select id="provider" name="provider">${providers.map((item) => `<option value="${esc(item.id)}" ${item.id === settings.provider ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select></div><div><label class="field-label" for="protocol">接口格式<span>API Format</span></label><select id="protocol" name="protocol">${protocols.map((item) => `<option value="${esc(item.id)}" ${item.id === settings.protocol ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select></div></div>
      <p id="provider-hint" class="provider-note" aria-live="polite"></p>
      <label class="field-label" for="base-url">API 地址<span>Base URL</span></label><input id="base-url" name="baseUrl" type="url" placeholder="填写服务商提供的 API 地址" value="${esc(settings.baseUrl)}" spellcheck="false" autocomplete="off" maxlength="2048"><p id="protocol-hint" class="field-help"></p>
      <div class="field-label-row"><label class="field-label" for="api-key">API 密钥<span>API Key</span></label>${settings.hasKey ? '<button type="button" id="clear-key" class="text-button muted">移除已存密钥</button>' : ''}</div><input id="api-key" name="apiKey" type="password" placeholder="${settings.hasKey ? '已加密保存；同一服务留空保持不变' : '粘贴此服务商的 API Key'}" autocomplete="new-password" maxlength="4096"><p id="key-hint" class="field-help"></p>
      <label class="field-label" for="model">模型名称<span>Model ID</span></label><input id="model" name="model" value="${esc(settings.model)}" spellcheck="false" maxlength="128"><p class="field-help">必须支持图片输入；名称可按控制台修改。模型开通、额度与费用由服务商管理。</p>
      </section>
      <section class="settings-card api-card preference-card"><div class="card-heading"><span class="setting-symbol">${icon('message')}</span><div><h2>回答偏好</h2><p>每次提问都会附带，换模型也依然有效</p></div><span class="subtle-badge">可选</span></div>
      <label class="field-label" for="answer-language">回答语言<span>Language</span></label><select id="answer-language" name="answerLanguage">${ANSWER_LANGUAGES.map((item) => `<option value="${esc(item.id)}" ${item.id === (settings.answerLanguage || 'auto') ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select><p class="field-help">「跟随提问语言」时不附加任何语言要求。</p>
      <label class="field-label" for="system-prompt">自定义提示词<span>System Prompt</span></label><textarea id="system-prompt" name="systemPrompt" rows="4" maxlength="${rules.systemPromptMax}" spellcheck="false" placeholder="例如：先给结论，再分点解释；代码问题请给出可运行的示例。">${esc(settings.systemPrompt || '')}</textarea><p class="field-help">留空则不附加。最多 ${rules.systemPromptMax} 字，只发送给上面配置的模型。</p>
      </section><div class="privacy-callout">${icon('lock')}<p>截图不会自动上传。只有你点击发送，选区与当前对话才会发给上述 API；截图和对话不落盘保存。</p></div><div class="form-footer"><span id="save-hint">修改后记得保存</span><button class="button primary" type="submit">${icon('check')} 保存配置</button></div></form>`;
  }
  function updateApiHelp() {
    const select = document.querySelector('#provider');
    if (!select) return;
    const provider = providers.find((item) => item.id === select.value);
    const protocol = protocols.find((item) => item.id === document.querySelector('#protocol').value);
    document.querySelector('#provider-hint').textContent = provider.hint;
    document.querySelector('#protocol-hint').textContent = protocol.hint;
    document.querySelector('#model').placeholder = provider.placeholder;
    let changedOrigin = false;
    try { changedOrigin = settings.hasKey && new URL(document.querySelector('#base-url').value).origin !== new URL(settings.baseUrl).origin; } catch {}
    const hint = document.querySelector('#key-hint');
    hint.classList.toggle('key-warning', changedOrigin && !clearKey);
    hint.textContent = clearKey ? '保存后移除旧密钥；如果同时填写新密钥，将替换为新密钥。' : changedOrigin ? '地址已更换，不会沿用旧密钥。请填写对应服务的 API Key，或移除已存密钥。' : bridge.native ? '使用 Windows 系统加密保存在本机。不同服务商通常需要各自的 Key。' : '浏览器预览不保存密钥，请在桌面版中填写真实密钥。';
  }
  function applyProvider() {
    const provider = providers.find((item) => item.id === document.querySelector('#provider').value);
    if (provider.id !== 'custom') {
      document.querySelector('#base-url').value = provider.baseUrl;
      document.querySelector('#model').value = provider.model;
      document.querySelector('#protocol').value = provider.protocol;
      document.querySelector('#api-key').value = '';
    }
    updateApiHelp();
  }
  const modePicker = (name, value) => `<div class="segmented" role="group" aria-label="${name === 'keyboardMode' ? '键盘触发方式' : '鼠标触发方式'}"><label><input type="radio" name="${name}" value="tap" ${value === 'tap' ? 'checked' : ''}><span>按一下</span></label><label><input type="radio" name="${name}" value="hold" ${value === 'hold' ? 'checked' : ''}><span>按住</span></label></div>`;
  function inputMarkup() {
    draftShortcut = settings.shortcut;
    return `<div class="page-heading"><div class="eyebrow">MAKE IT FEEL NATURAL</div><h1>用你最顺手的方式。</h1><p>一个快捷键，或轻按鼠标侧键。提问不用换姿势。</p></div>
      <form id="settings-form"><section class="settings-card input-card"><div class="card-heading"><span class="setting-symbol">${icon('keyboard')}</span><div><h2>键盘快捷键</h2><p>在任意软件中唤起圈选</p></div></div><div class="setting-row"><div><strong>唤起按键</strong><p>点击右侧按钮，按下你的组合键</p></div><button type="button" id="record-shortcut" class="shortcut-recorder">${keycaps(draftShortcut)}<span>修改</span></button></div><div class="setting-row mode-row"><div><strong>触发方式</strong><p id="keyboard-mode-help"></p></div>${modePicker('keyboardMode', settings.keyboardMode)}</div></section>
      <section class="settings-card input-card"><div class="card-heading"><span class="setting-symbol">${icon('mouse')}</span><div><h2>鼠标侧键</h2><p>手不离开鼠标，也能随时提问</p></div><span class="subtle-badge">Windows</span></div><div class="setting-row"><div><strong>选择侧键</strong><p>启用后会替代该侧键原有的前进 / 后退动作</p></div><select id="mouse-button" name="mouseButton" aria-label="选择鼠标侧键"><option value="none" ${settings.mouseButton === 'none' ? 'selected' : ''}>暂不启用</option><option value="back" ${settings.mouseButton === 'back' ? 'selected' : ''}>后退侧键 · X1</option><option value="forward" ${settings.mouseButton === 'forward' ? 'selected' : ''}>前进侧键 · X2</option></select></div><div class="setting-row mode-row"><div><strong>触发方式</strong><p id="mouse-mode-help"></p></div>${modePicker('mouseMode', settings.mouseMode)}</div></section>
      <div class="privacy-callout">${icon('info')}<p>按住模式：按住唤起键，用鼠标左键拖出选区，松开唤起键即提问。未选中内容时松开，或按 Esc，都会取消。</p></div><div class="form-footer"><span id="save-hint">键盘和侧键可使用不同的触发方式</span><button class="button primary" type="submit">${icon('check')} 保存快捷方式</button></div></form>`;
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
  }
  async function recordShortcut() {
    if (recording) return;
    await bridge.setShortcutRecording(true);
    recording = true;
    const button = document.querySelector('#record-shortcut'); button.classList.add('recording'); button.textContent = '请按组合键…（Esc 取消）';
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
      cleanup();
    };
    const cleanup = () => {
      if (!recording) return;
      recording = false; document.removeEventListener('keydown', onKey, true); window.removeEventListener('blur', cleanup);
      button.classList.remove('recording'); button.innerHTML = `${keycaps(draftShortcut)}<span>修改</span>`;
      stopRecording = null;
      return bridge.setShortcutRecording(false).catch((error) => toast(error.message));
    };
    stopRecording = cleanup; document.addEventListener('keydown', onKey, true); window.addEventListener('blur', cleanup);
  }
  async function save(event) {
    event.preventDefault(); await stopRecording?.();
    const button = event.target.querySelector('[type="submit"]'); button.disabled = true;
    const next = { ...settings };
    if (tab === 'api') {
      next.baseUrl = document.querySelector('#base-url').value.trim(); next.model = document.querySelector('#model').value.trim();
      next.provider = document.querySelector('#provider').value; next.protocol = document.querySelector('#protocol').value;
      next.apiKey = document.querySelector('#api-key').value.trim(); next.clearKey = clearKey;
      next.answerLanguage = document.querySelector('#answer-language').value;
      next.systemPrompt = document.querySelector('#system-prompt').value.trim();
    } else {
      next.shortcut = draftShortcut;
      next.keyboardMode = document.querySelector('input[name="keyboardMode"]:checked').value;
      next.mouseButton = document.querySelector('#mouse-button').value;
      next.mouseMode = document.querySelector('input[name="mouseMode"]:checked').value;
    }
    try { settings = await bridge.saveSettings(next); clearKey = false; render(); toast(bridge.native ? '设置已保存，立即生效。' : '预览设置已更新；真实全局按键需在桌面版体验。'); }
    catch (error) { toast(error.message); } finally { button.disabled = false; }
  }
  bridge.onNavigate((next) => { tab = next; render(); });
  bridge.onSettings((next) => { settings = next; if (tab === 'appearance') updateAppearanceControls(); });
  render();
  if (settings.notice) toast(settings.notice);
}

(view === 'capture' ? initCapture(app) : view === 'chat' ? initChat(app) : initHome()).catch((error) => toast(error.message));
