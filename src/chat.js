import { bridge } from './bridge.js';
import { icon, escapeHTML as esc } from './icons.js';
import { toast, windowControls, bindWindowControls } from './app.js';
import { initAppearance, FONT_MIN, FONT_MAX, FONT_DEFAULT } from './appearance.js';

export async function initChat(app) {
  document.body.classList.add('chat-body');
  if (bridge.native) document.body.classList.add('native-chat');
  let state = await bridge.getChat();
  initAppearance(state.settings);
  let busy = false, pinned = true, currentAnswer = null, activeTool = null, strokes = [], draft = null, baseImage = null;
  let conversation = state.messages || [];

  function render() {
    app.innerHTML = `<section class="chat-window"><header class="chat-titlebar"><div class="chat-brand"><span class="tiny-logo">${icon('logo')}</span><b>圈问</b><span class="chat-subtitle">就在这里，接着聊</span></div>${windowControls()}</header>
      <div class="chat-toolbar"><button class="model-button" id="chat-settings">${icon('plug')}<span>${esc(state.settings?.hasKey ? state.settings.model : '连接你的模型')}</span>${icon('settings')}</button><div><div class="font-stepper" role="group" aria-label="字体大小"><button class="font-step" id="font-decrease" title="减小字号" aria-label="减小字号">A−</button><span id="font-size-label">${state.settings?.fontSize ?? FONT_DEFAULT}</span><button class="font-step" id="font-increase" title="增大字号" aria-label="增大字号">A＋</button></div><button class="icon-button ${pinned ? 'is-active' : ''}" id="pin-chat" title="窗口置顶" aria-label="窗口置顶" aria-pressed="${pinned}">${icon('pin')}</button><button class="icon-button" id="clear-chat" title="清空对话" aria-label="清空对话">${icon('trash')}</button></div></div>
      <div class="chat-scroll" id="chat-scroll"><div class="selection-card"><div class="selection-card-heading"><span><i class="status-dot ready"></i> ${state.image ? '已圈选的内容' : '还没有选区'}</span><button class="text-button" id="recapture">${icon('scan')} 重新圈选</button></div>${state.image ? '<div class="image-preview"><canvas id="annotation-canvas" aria-label="选区图片，可使用画笔和箭头标注"></canvas></div><div class="annotation-tools"><span>标注重点</span><button class="icon-button" data-tool="pen" title="画笔" aria-label="画笔">' + icon('pen') + '</button><button class="icon-button" data-tool="arrow" title="箭头" aria-label="箭头">' + icon('arrow') + '</button><button class="icon-button" id="undo-annotation" title="撤销标注" aria-label="撤销标注">' + icon('undo') + '</button><small>仅选区会被发送</small></div>' : '<div class="empty-image">圈出屏幕的一处，再开始提问。</div>'}</div>
      <div class="chat-welcome" ${conversation.length ? 'hidden' : ''}><span class="welcome-spark">${icon('spark')}</span><h2>这一处，你想知道什么？</h2><p>解释概念、翻译文字，或一起找出问题。</p><div class="suggestions"><button data-prompt="请解释图片中的内容。">解释一下</button><button data-prompt="请准确提取图片中的文字，保留原有结构。">提取文字</button><button data-prompt="请将图片中的文字翻译成中文。">翻译成中文</button></div></div>
      <div id="messages" aria-live="polite" aria-relevant="additions text"></div></div>
      <footer class="chat-footer">${!bridge.native ? '<div class="chat-preview-label">交互预览 · 不会调用真实 API</div>' : '<div class="chat-privacy">' + icon('lock') + ' 直接发送给你的 API，不经过圈问服务器</div>'}<form id="chat-form"><textarea id="question" rows="2" maxlength="16000" placeholder="问问这一处…" aria-label="输入问题"></textarea><div class="composer-bottom"><span>Enter 发送 · Shift + Enter 换行</span><button class="send-button" id="send-message" type="submit" aria-label="发送问题">${icon('arrowUp')}</button></div></form><div class="chat-footnote">AI 也可能出错，请核实重要信息。</div></footer></section>`;
    bindWindowControls();
    conversation.forEach((message) => appendMessage(message.role, typeof message.content === 'string' ? message.content : message.content.find((part) => part.type === 'text')?.text || ''));
    document.querySelector('#chat-settings').addEventListener('click', () => bridge.showSettings('api'));
    document.querySelector('#font-decrease').addEventListener('click', () => adjustFont(-1));
    document.querySelector('#font-increase').addEventListener('click', () => adjustFont(1));
    updateFontControls();
    document.querySelector('#recapture').addEventListener('click', async () => { if (busy) return toast('请先停止当前回答。'); try { await bridge.startCapture(); } catch (error) { toast(error.message); } });
    document.querySelector('#pin-chat').addEventListener('click', async () => { pinned = await bridge.setPinned(!pinned); const button = document.querySelector('#pin-chat'); button.classList.toggle('is-active', pinned); button.setAttribute('aria-pressed', String(pinned)); });
    document.querySelector('#clear-chat').addEventListener('click', async () => { if (busy) return toast('请先停止当前回答。'); state = await bridge.clearChat(); conversation = []; render(); });
    document.querySelector('#chat-form').addEventListener('submit', (event) => { event.preventDefault(); if (busy) bridge.cancelChat(); else ask(); });
    document.querySelector('#question').addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); if (!busy) ask(); } });
    document.querySelectorAll('[data-prompt]').forEach((button) => button.addEventListener('click', () => { document.querySelector('#question').value = button.dataset.prompt; ask(); }));
    document.querySelectorAll('[data-tool]').forEach((button) => button.addEventListener('click', () => {
      if (conversation.length || busy) return toast('图片已进入对话；需要修改标注时请先清空对话。');
      activeTool = activeTool === button.dataset.tool ? null : button.dataset.tool;
      document.querySelectorAll('[data-tool]').forEach((item) => { item.classList.toggle('is-active', item.dataset.tool === activeTool); item.setAttribute('aria-pressed', String(item.dataset.tool === activeTool)); });
      document.querySelector('#annotation-canvas').classList.toggle('drawing', Boolean(activeTool));
    }));
    document.querySelector('#undo-annotation')?.addEventListener('click', () => { if (conversation.length || busy) return toast('请先清空对话，再修改标注。'); strokes.pop(); redraw(); });
    loadImage();
    document.querySelector('#question').focus();
  }

  async function loadImage() {
    if (!state.image) return;
    baseImage = new Image(); baseImage.src = state.image.dataUrl;
    await baseImage.decode();
    const canvas = document.querySelector('#annotation-canvas'); canvas.width = baseImage.naturalWidth; canvas.height = baseImage.naturalHeight;
    redraw();
    const point = (event) => { const rect = canvas.getBoundingClientRect(); return { x: (event.clientX - rect.left) * canvas.width / rect.width, y: (event.clientY - rect.top) * canvas.height / rect.height }; };
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !activeTool || busy || conversation.length) return;
      event.preventDefault(); canvas.setPointerCapture(event.pointerId);
      draft = { tool: activeTool, points: [point(event)], width: Math.max(3, canvas.width / canvas.getBoundingClientRect().width * 2.5) };
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!draft) return;
      if (draft.tool === 'pen') draft.points.push(point(event)); else draft.points[1] = point(event);
      redraw();
    });
    const end = () => { if (draft) { if (draft.points.length > 1) strokes.push(draft); draft = null; redraw(); } };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
  }
  function redraw() {
    const canvas = document.querySelector('#annotation-canvas'); if (!canvas || !baseImage) return;
    const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(baseImage, 0, 0);
    for (const stroke of [...strokes, ...(draft ? [draft] : [])]) {
      ctx.strokeStyle = '#e8584d'; ctx.lineWidth = stroke.width; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath();
      ctx.moveTo(stroke.points[0].x, stroke.points[0].y); stroke.points.slice(1).forEach((p) => ctx.lineTo(p.x, p.y)); ctx.stroke();
      if (stroke.tool === 'arrow' && stroke.points[1]) {
        const [a, b] = stroke.points; const angle = Math.atan2(b.y - a.y, b.x - a.x), length = stroke.width * 5;
        ctx.beginPath(); ctx.moveTo(b.x - length * Math.cos(angle - 0.48), b.y - length * Math.sin(angle - 0.48)); ctx.lineTo(b.x, b.y); ctx.lineTo(b.x - length * Math.cos(angle + 0.48), b.y - length * Math.sin(angle + 0.48)); ctx.stroke();
      }
    }
  }
  function appendMessage(role, text) {
    const node = document.createElement('article'); node.className = `message ${role}`;
    const heading = document.createElement('div'); heading.className = 'message-label'; heading.innerHTML = role === 'assistant' ? `${icon('spark')} 圈问` : '你';
    const content = document.createElement('div'); content.className = 'message-content'; content.textContent = text;
    node.append(heading, content);
    if (role === 'assistant') {
      const copy = document.createElement('button'); copy.className = 'text-button copy-answer'; copy.innerHTML = `${icon('copy')} 复制`; copy.setAttribute('aria-label', '复制回答');
      copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(content.textContent); toast('回答已复制。'); } catch { toast('无法访问剪贴板，请选择文字后复制。'); } }); node.append(copy);
    }
    document.querySelector('#messages').append(node); return node;
  }
  function scrollToBottom() { const container = document.querySelector('#chat-scroll'); container.scrollTop = container.scrollHeight; }
  function setBusy(value) {
    busy = value;
    const button = document.querySelector('#send-message'); button.innerHTML = icon(value ? 'stop' : 'arrowUp'); button.setAttribute('aria-label', value ? '停止回答' : '发送问题'); button.classList.toggle('is-stopping', value);
    document.querySelectorAll('[data-prompt]').forEach((item) => { item.disabled = value; });
  }
  async function ask() {
    const input = document.querySelector('#question'); const text = input.value.trim(); if (!text || busy) return;
    if (!state.image) return toast('请先圈选一块屏幕区域。');
    if (bridge.native && !state.settings?.hasKey) { toast('请先连接支持图片的模型，截图不会自动发送。'); await bridge.showSettings('api'); return; }
    if (conversation.length >= 38) return toast('当前对话过长，请清空后继续。');
    const image = document.querySelector('#annotation-canvas').toDataURL('image/png');
    const userNode = appendMessage('user', text); currentAnswer = appendMessage('assistant', ''); currentAnswer.classList.add('streaming');
    document.querySelector('.chat-welcome').hidden = true; input.value = ''; setBusy(true); scrollToBottom();
    try {
      const result = await bridge.sendChat({ text, image });
      currentAnswer.querySelector('.message-content').textContent = result.text;
      if (result.text) conversation.push({ role: 'user', content: text }, { role: 'assistant', content: result.text });
      else { userNode.remove(); currentAnswer.remove(); input.value = text; }
      if (result.stopped) toast(result.timedOut ? '请求超时，已保留收到的回答。' : '已停止回答。');
    } catch (error) {
      userNode.remove(); currentAnswer.remove(); input.value = text;
      const notice = document.createElement('div'); notice.className = 'chat-error'; notice.setAttribute('role', 'alert'); notice.textContent = `${error.message} 问题已保留，可以重试。`; document.querySelector('#messages').append(notice);
    } finally { currentAnswer?.classList.remove('streaming'); currentAnswer = null; setBusy(false); input.focus(); scrollToBottom(); }
  }
  function updateFontControls() {
    const size = state.settings?.fontSize ?? FONT_DEFAULT;
    const label = document.querySelector('#font-size-label');
    if (label) label.textContent = String(size);
    const minus = document.querySelector('#font-decrease'), plus = document.querySelector('#font-increase');
    if (minus) minus.disabled = size <= FONT_MIN;
    if (plus) plus.disabled = size >= FONT_MAX;
  }
  async function adjustFont(delta) {
    try { state.settings = await bridge.saveAppearance({ fontSize: (state.settings?.fontSize ?? FONT_DEFAULT) + delta }); updateFontControls(); }
    catch (error) { toast(error.message); }
  }
  bridge.onDelta(({ text, version }) => {
    if (version !== state.version || !currentAnswer) return;
    currentAnswer.querySelector('.message-content').textContent += text; scrollToBottom();
  });
  bridge.onChat((next) => { state = next; conversation = next.messages || []; activeTool = null; strokes = []; draft = null; render(); });
  bridge.onSettings((settings) => { state.settings = settings; const label = document.querySelector('#chat-settings span'); if (label) label.textContent = settings.hasKey ? settings.model : '连接你的模型'; updateFontControls(); });
  render();
}
