import { bridge } from './bridge.js';
import { icon, escapeHTML as esc } from './icons.js';
import { toast, windowControls, bindWindowControls, copyText, flashButton } from './ui.js';
import { initAppearance, FONT_MIN, FONT_MAX, FONT_DEFAULT } from './appearance.js';
import { createMarkdownAppender } from './markdown.js';
import { rules } from './rules.js';
import { animateIn, animateOut, bindSpecular, flip, prefersReducedMotion, staggerIn, tapFeedback, textFeedback, toggleHidden } from './motion.js';

const ANNOTATION_QUALITY = rules.image.jpegQuality / 100;
const FOLLOW_THRESHOLD = 48;
const SUGGESTIONS = [
  ['解释一下', '请解释图片中的内容。'],
  ['提取文字', '请准确提取图片中的文字，保留原有结构。'],
  ['翻译成中文', '请将图片中的文字翻译成中文。'],
];
const textOf = (content) => (typeof content === 'string' ? content : content?.find?.((part) => part.type === 'text')?.text || '');
const imageOf = (content) => (Array.isArray(content) ? content.find((part) => part.type === 'image_url')?.image_url?.url : undefined);
const markdownAppenders = new WeakMap();

export async function initChat(app) {
  document.body.classList.add('chat-body');
  if (bridge.native) {
    document.documentElement.classList.add('native-chat-root');
    document.body.classList.add('native-chat');
  }
  bindSpecular(app);
  bridge.onWindowShown?.(() => animateIn(document.querySelector('.chat-window'), { distance: 8, duration: 260, scale: 0.975, spring: true }));
  bridge.onWindowClosing?.((token) => animateOut(document.querySelector('.chat-window'), { distance: 5, duration: 130, scale: 0.98, onFinish: () => bridge.completeWindowClose?.(token) }));
  let state = await bridge.getChat();
  initAppearance(state.settings);
  let busy = false, pinned = true, currentAnswer = null, activeTool = null, strokes = [], draft = null, baseImage = null;
  let answerText = '', frame = 0, turn = 0, imageToken = 0, activeAsk = 0;
  let conversation = state.messages || [];
  // 滚动跟随：followMode 区分“用户上翻阅读”与“程序贴底”。autoScroll 标记程序滚动窗口，
  // 期间的 scroll 事件不算用户意图；用户 wheel/touch/按键上翻立即解除。
  let followMode = true, autoScroll = false, smoothScroll = false, autoScrollTimer = 0, lastScrollTop = 0, userScrollUpUntil = 0;
  let renderController = null, autosizeFrame = 0;
  const viewTimers = new Set();
  const later = (fn, ms) => { const timer = setTimeout(() => { viewTimers.delete(timer); fn(); }, ms); viewTimers.add(timer); return timer; };

  const q = () => document.querySelector('#question');
  const needsModel = () => bridge.native && !state.settings?.hasKey;
  const inConversation = () => conversation.length > 0;

  function welcomeMarkup() {
    // 没连模型时，建议问题点了也没用：直接告诉用户差哪一步，并给出那一步的入口。
    if (needsModel()) return `<div class="chat-welcome welcome-setup" ${inConversation() ? 'hidden' : ''}><span class="welcome-spark">${icon('plug')}</span><h2>还差一步：连接模型</h2><p>选区已经准备好。连接一个支持图片的模型后，就能直接提问。</p><button class="button primary" id="connect-model">${icon('plug')} 连接模型</button></div>`;
    return `<div class="chat-welcome" ${inConversation() ? 'hidden' : ''}><span class="welcome-spark">${icon('gemini')}</span><h2>这一处，你想知道什么？</h2><p>解释概念、翻译文字，或一起找出问题。</p><div class="suggestions">${SUGGESTIONS.map(([label, prompt]) => `<button data-prompt="${esc(prompt)}">${label}</button>`).join('')}</div></div>`;
  }

  function render() {
    const keep = q()?.value || '';
    // 视图重建前清理旧监听、完成定时器与未执行的帧回调，旧视图不再影响新视图。
    renderController?.abort();
    renderController = new AbortController();
    const { signal } = renderController;
    for (const timer of viewTimers) clearTimeout(timer);
    viewTimers.clear();
    clearTimeout(autoScrollTimer); autoScroll = false; smoothScroll = false; followMode = true; lastScrollTop = 0; userScrollUpUntil = 0;
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    if (autosizeFrame) { cancelAnimationFrame(autosizeFrame); autosizeFrame = 0; }
    app.innerHTML = `<section class="chat-window liquid-slab" data-specular><span class="chat-aura-rim" aria-hidden="true"></span>
      <header class="chat-toolbar"><button class="model-button liquid-pill" id="chat-settings" title="模型与 API 设置"><span class="status-dot ${state.settings?.hasKey ? 'ready' : ''}"></span><span>${esc(state.settings?.hasKey ? state.settings.model : '连接你的模型')}</span>${icon('chevronsUpDown')}</button><div class="chat-head-actions"><div class="font-stepper liquid-pill" role="group" aria-label="字体大小"><button class="font-step" id="font-decrease" title="减小字号" aria-label="减小字号">A−</button><span id="font-size-label">${state.settings?.fontSize ?? FONT_DEFAULT}</span><button class="font-step" id="font-increase" title="增大字号" aria-label="增大字号">A＋</button></div><button class="icon-button liquid-pill ${pinned ? 'is-active' : ''}" id="pin-chat" title="${pinned ? '取消置顶' : '窗口置顶'}" aria-label="窗口置顶" aria-pressed="${pinned}">${icon('pin')}</button><button class="icon-button liquid-pill" id="clear-chat" title="清空对话（可撤销）" aria-label="清空对话" ${inConversation() ? '' : 'hidden'}>${icon('trash')}</button>${windowControls()}</div></header>
      <div class="chat-scroll-region"><div class="chat-scroll" id="chat-scroll"><div class="chat-column"><div id="messages" aria-live="polite" aria-relevant="additions text"></div><div id="pending-slot"></div>${welcomeMarkup()}</div></div><button class="back-to-bottom" id="back-to-bottom" aria-label="回到底部" aria-controls="chat-scroll" hidden>${icon('arrowDown')}</button></div>
      <footer class="chat-footer">${!bridge.native ? '<div class="chat-preview-label">交互预览 · 不会调用真实 API</div>' : ''}<p id="context-meter" class="context-meter" role="status" hidden></p><div class="composer-tools" id="composer-tools" hidden><button type="button" class="text-button composer-action-pill" id="add-capture" title="圈选一张新截图，随下一个问题发送">${icon('scan')} 再圈一张</button><label class="append-toggle" title="开启后，用快捷键、托盘或开始页圈选的截图也会并入这段对话，而不是开始新对话"><span class="mac-switch"><input type="checkbox" id="append-captures" ${state.appendCaptures ? 'checked' : ''}><span class="mac-switch-track" aria-hidden="true"></span></span><span>之后的截图都并入这段对话</span></label></div><form id="chat-form"><span class="composer-glow" aria-hidden="true"></span><textarea id="question" rows="2" maxlength="${rules.questionMax}" placeholder="问问这一处…" aria-label="输入问题"></textarea><div class="composer-bottom"><span class="composer-meta"><span class="composer-hint">Enter 发送 · </span>${bridge.native ? '直连你的 API · ' : ''}AI 也可能出错，请核实</span><button class="send-button" id="send-message" type="submit" aria-label="发送问题"><span class="send-icon send-icon-send" aria-hidden="true">${icon('arrowUp')}</span><span class="send-icon send-icon-stop" aria-hidden="true">${icon('stop')}</span></button></div></form></footer></section>`;
    animateIn(document.querySelector('.chat-column'), { distance: 5, duration: 190 });
    bindWindowControls();
    conversation.forEach((message) => appendMessage(message.role, message.content));
    document.querySelector('#chat-settings').addEventListener('click', () => bridge.showSettings('api'));
    document.querySelector('#connect-model')?.addEventListener('click', () => bridge.showSettings('api'));
    document.querySelector('#font-decrease').addEventListener('click', () => adjustFont(-1));
    document.querySelector('#font-increase').addEventListener('click', () => adjustFont(1));
    updateFontControls();
    document.querySelector('#pin-chat').addEventListener('click', async () => {
      pinned = await bridge.setPinned(!pinned);
      const button = document.querySelector('#pin-chat');
      if (!button) return;
      button.classList.toggle('is-active', pinned); button.setAttribute('aria-pressed', String(pinned)); button.title = pinned ? '取消置顶' : '窗口置顶';
    });
    document.querySelector('#clear-chat').addEventListener('click', clearConversation);
    // 对话里的“再圈一张”总是并入这段对话；正在回答时也能直接圈，系统会先停止回答并保留已收到的部分。
    document.querySelector('#add-capture').addEventListener('click', () => startCapture({ append: true }));
    document.querySelector('#append-captures').addEventListener('change', async (event) => {
      try { state.appendCaptures = await bridge.setAppendCaptures(event.target.checked); }
      catch (error) { event.target.checked = !event.target.checked; toast(error.message); }
    });
    document.querySelector('#chat-form').addEventListener('submit', (event) => { event.preventDefault(); if (busy) bridge.cancelChat(); else ask(); });
    const question = q();
    question.value = keep;
    question.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); if (!busy) ask(); } });
    question.addEventListener('input', () => { autosize(); syncComposer(); });
    document.querySelector('#messages').addEventListener('click', async (event) => {
      const button = event.target.closest('[data-copy-code]');
      if (!button) return;
      if (await copyText(button.closest('.md-code')?.querySelector('code')?.textContent ?? '')) flashButton(button, '已复制');
      else toast('无法访问剪贴板，请选择文字后复制。');
    });
    document.querySelectorAll('[data-prompt]').forEach((button) => button.addEventListener('click', () => { question.value = button.dataset.prompt; ask(); }));
    // 滚动跟随与“回到底部”：只在用户上翻时出现，点击平滑回底并把焦点还给输入框。
    const scrollNode = scroller();
    scrollNode.addEventListener('scroll', syncFollow, { signal, passive: true });
    scrollNode.addEventListener('scrollend', () => { if (autoScroll && smoothScroll) { autoScroll = false; smoothScroll = false; clearTimeout(autoScrollTimer); syncFollow(); } }, { signal, passive: true });
    scrollNode.addEventListener('wheel', (event) => {
      // 滚轮事件发生在 scrollTop 实际变化之前：先立刻退出跟随，绝不同步调 syncFollow() 把 followMode 改回 true。
      if (event.deltaY < 0) { autoScroll = false; smoothScroll = false; clearTimeout(autoScrollTimer); followMode = false; userScrollUpUntil = performance.now() + 260; }
    }, { signal, passive: true });
    scrollNode.addEventListener('touchmove', () => { autoScroll = false; smoothScroll = false; clearTimeout(autoScrollTimer); }, { signal, passive: true });
    scrollNode.addEventListener('keydown', (event) => {
      if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) { autoScroll = false; smoothScroll = false; clearTimeout(autoScrollTimer); followMode = false; userScrollUpUntil = performance.now() + 260; }
    }, { signal });
    document.querySelector('#back-to-bottom').addEventListener('click', () => {
      userScrollUpUntil = 0;
      followMode = true;
      scrollToBottom(true);
      toggleHidden(document.querySelector('#back-to-bottom'), true, { distance: 4, duration: 140 });
      q()?.focus({ preventScroll: true });
    }, { signal });
    renderPending();
    autosize();
    syncComposer();
    // 欢迎页轻盈入场：星芒、问候与建议词交错浮入；历史消息不重复长 stagger。
    const welcome = document.querySelector('.chat-welcome');
    if (welcome && !welcome.hidden) {
      staggerIn([welcome.querySelector('.welcome-spark'), welcome.querySelector('h2'), welcome.querySelector('p'), ...welcome.querySelectorAll('.suggestions > button'), welcome.querySelector('#connect-model')], { distance: 8, duration: 260, stagger: 55 });
    }
    question.focus();
    scrollToBottom();
  }

  async function startCapture(options) {
    try { await bridge.startCapture(options); } catch (error) { toast(error.message); }
  }

  // 待发送的截图：对话开始前放在最上面；对话进行中放在最新消息下方，随下一个问题发送。
  function renderPending() {
    const slot = document.querySelector('#pending-slot');
    if (!slot) return;
    const token = ++imageToken;
    activeTool = null; draft = null; baseImage = null;
    const appended = inConversation();
    if (!state.image) {
      slot.innerHTML = appended ? '' : `<div class="selection-card empty-selection-card"><div class="selection-card-heading"><span>还没有选区</span><button class="text-button" id="recapture">${icon('scan')} 开始圈选</button></div><div class="empty-image">圈出屏幕的一处，再开始提问。</div></div>`;
    } else {
      const action = appended
        ? `<button class="text-button muted" id="discard-pending" title="不发送这张截图（可撤销）">${icon('close')} 移除</button>`
        : `<button class="text-button" id="recapture" title="换一块区域">${icon('scan')} 重新圈选</button>`;
      slot.innerHTML = `<div class="selection-card ${appended ? 'pending-card' : ''}"><div class="selection-card-heading"><span>${appended ? '新截图 · 将随下一个问题发送' : '已圈选区域'}</span>${action}</div><div class="image-preview"><canvas id="annotation-canvas" aria-label="选区图片，可使用画笔和箭头标注" style="aspect-ratio:${state.image.width} / ${state.image.height}"></canvas></div><div class="annotation-tools liquid-pill"><button class="markup-pill" data-tool="pen" title="画笔" aria-label="画笔" aria-pressed="false">${icon('pen')}<span>画笔</span></button><button class="markup-pill" data-tool="arrow" title="箭头" aria-label="箭头" aria-pressed="false">${icon('arrow')}<span>箭头</span></button><button class="markup-pill" id="undo-annotation" title="撤销标注（Ctrl+Z）" aria-label="撤销标注">${icon('undo')}<span>撤销</span></button></div></div>`;
    }
    animateIn(slot.querySelector('.selection-card'), { distance: 8, duration: 260, scale: 0.985 });
    slot.querySelector('#recapture')?.addEventListener('click', () => startCapture());
    slot.querySelector('#discard-pending')?.addEventListener('click', discardPending);
    slot.querySelectorAll('[data-tool]').forEach((button) => button.addEventListener('click', () => {
      tapFeedback(button, 0.9);
      activeTool = activeTool === button.dataset.tool ? null : button.dataset.tool;
      slot.querySelectorAll('[data-tool]').forEach((item) => { item.classList.toggle('is-active', item.dataset.tool === activeTool); item.setAttribute('aria-pressed', String(item.dataset.tool === activeTool)); });
      slot.querySelector('#annotation-canvas')?.classList.toggle('drawing', Boolean(activeTool));
    }));
    slot.querySelector('#undo-annotation')?.addEventListener('click', undoStroke);
    if (state.image) loadImage(token);
    syncComposer();
  }

  // 发送键只在能发送时可按（有文字或有待发送截图均可发）；提示与工具只在用得上时出现。
  function syncComposer() {
    const input = q();
    const button = document.querySelector('#send-message');
    const full = updateMeter();
    const canSend = Boolean(input?.value.trim() || state.image);
    if (button && !busy) button.disabled = !canSend || full;
    const hint = document.querySelector('.composer-hint');
    if (hint) toggleHidden(hint, inConversation(), { distance: 2, duration: 120 });
    const clear = document.querySelector('#clear-chat');
    if (clear) toggleHidden(clear, !inConversation() && !busy, { distance: 2, duration: 120 });
    const tools = document.querySelector('#composer-tools');
    if (tools) toggleHidden(tools, !inConversation(), { distance: 5, duration: 180 });
    const toggle = document.querySelector('#append-captures');
    if (toggle) toggle.checked = Boolean(state.appendCaptures);
    if (input) input.placeholder = state.image && inConversation()
      ? '问问这张新截图，或直接按 Enter 发送…'
      : inConversation()
        ? '继续追问…'
        : state.image
          ? '问问这一处，或直接按 Enter 发送…'
          : '问问这一处…';
  }
  // 快到长度上限时提前说，不等发送失败；到上限时把唯一的出路直接放在提醒里。
  function updateMeter() {
    const node = document.querySelector('#context-meter');
    if (!node) return false;
    const roundsLeft = Math.floor((rules.conversationMax - conversation.length) / 2);
    const used = conversation.reduce((sum, message) => sum + textOf(message.content).length, 0) / rules.conversationTextMax;
    const full = roundsLeft <= 0 || used >= 1;
    let text = '';
    if (full) text = '这段对话已到长度上限。可以圈选新截图开始新对话，或';
    else if (roundsLeft <= 3) text = `这段对话还能再问 ${roundsLeft} 轮。`;
    else if (used >= 0.8) text = '这段对话的文字快到长度上限了，再问几轮后需要清空或开始新对话。';
    const changed = node.dataset.text !== text || node.dataset.full !== String(full);
    toggleHidden(node, !text, { distance: 3, duration: 140 });
    if (!text) { node.dataset.text = ''; node.dataset.full = 'false'; return false; }
    if (!changed) return full;
    node.dataset.text = text;
    node.dataset.full = String(full);
    node.textContent = text;
    node.classList.toggle('full', full);
    textFeedback(node);
    if (full) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'text-button'; button.textContent = '清空后继续（可撤销）';
      button.addEventListener('click', clearConversation);
      node.append(' ', button);
    }
    return full;
  }
  function autosize() {
    // 在 rAF 中测量自动增高，避免同一帧内多次输入事件反复强制布局。
    if (autosizeFrame) return;
    autosizeFrame = requestAnimationFrame(() => {
      autosizeFrame = 0;
      const input = q();
      if (!input) return;
      const prevHeight = input.offsetHeight;
      input.style.height = 'auto';
      input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
      if (input.offsetHeight !== prevHeight && followMode) scrollToBottom();
    });
  }
  function undoStroke() {
    if (busy || !state.image || !strokes.length) return;
    strokes.pop(); redraw();
  }

  async function loadImage(token) {
    const image = new Image(); image.src = state.image.dataUrl;
    try { await image.decode(); } catch { return; }
    if (token !== imageToken) return; // 期间已换了别的截图
    const canvas = document.querySelector('#annotation-canvas'); if (!canvas) return;
    baseImage = image;
    canvas.width = baseImage.naturalWidth; canvas.height = baseImage.naturalHeight;
    redraw();
    // 图片解码后卡片才有真实高度：对话中新加的截图要整张（含标注工具）露出来。
    if (inConversation()) scrollToBottom();
    const point = (event) => { const rect = canvas.getBoundingClientRect(); return { x: (event.clientX - rect.left) * canvas.width / rect.width, y: (event.clientY - rect.top) * canvas.height / rect.height }; };
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !activeTool || busy || !state.image) return;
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
      ctx.strokeStyle = '#007AFF'; ctx.lineWidth = stroke.width; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath();
      ctx.moveTo(stroke.points[0].x, stroke.points[0].y); stroke.points.slice(1).forEach((p) => ctx.lineTo(p.x, p.y)); ctx.stroke();
      if (stroke.tool === 'arrow' && stroke.points[1]) {
        const [a, b] = stroke.points; const angle = Math.atan2(b.y - a.y, b.x - a.x), length = stroke.width * 5;
        ctx.beginPath(); ctx.moveTo(b.x - length * Math.cos(angle - 0.48), b.y - length * Math.sin(angle - 0.48)); ctx.lineTo(b.x, b.y); ctx.lineTo(b.x - length * Math.cos(angle + 0.48), b.y - length * Math.sin(angle + 0.48)); ctx.stroke();
      }
    }
  }

  function setContent(node, text) {
    node.rawText = text;
    // 首个可见字符到达：思考态柔和淡出，正文开始流式渲染。
    const thinking = node.querySelector('.thinking-state');
    if (thinking && text && !thinking.classList.contains('is-hiding')) {
      thinking.classList.add('is-hiding');
      later(() => thinking.remove(), prefersReducedMotion() ? 0 : 180);
    }
    const content = node.querySelector('.message-content');
    if (node.classList.contains('assistant')) {
      let append = markdownAppenders.get(content);
      if (!append) { append = createMarkdownAppender(content); markdownAppenders.set(content, append); }
      append(text);
    } else content.textContent = text;
  }
  function appendMessage(role, value) {
    const node = document.createElement('article'); node.className = `message ${role}`;
    const heading = document.createElement('div'); heading.className = 'message-label'; heading.innerHTML = role === 'assistant' ? `${icon('gemini')} 圈问` : '你';
    node.append(heading);
    // 每张截图都留在它随之发送的那个问题里，往回翻就能看到当时问的是哪张。
    const imageUrl = role === 'user' ? imageOf(value) : undefined;
    if (imageUrl) {
      const figure = document.createElement('button');
      figure.type = 'button'; figure.className = 'message-figure'; figure.title = '点击放大 / 收起';
      figure.setAttribute('aria-label', '放大查看随这个问题发送的截图');
      figure.setAttribute('aria-expanded', 'false');
      const img = document.createElement('img'); img.src = imageUrl; img.alt = '随这个问题发送的截图';
      figure.append(img);
      figure.addEventListener('click', () => {
        // 可中断 FLIP：快速二次点击从当前视觉状态继续；reduced-motion 只切换状态。
        flip(figure, () => {
          const open = figure.classList.toggle('expanded');
          figure.setAttribute('aria-expanded', String(open));
          figure.setAttribute('aria-label', open ? '收起查看随这个问题发送的截图' : '放大查看随这个问题发送的截图');
        });
      });
      node.append(figure);
    }
    const content = document.createElement('div'); content.className = 'message-content';
    node.append(content);
    if (role === 'assistant') {
      const copy = document.createElement('button'); copy.className = 'text-button copy-answer'; copy.innerHTML = `${icon('copy')} 复制`; copy.setAttribute('aria-label', '复制回答');
      copy.addEventListener('click', async () => {
        if (await copyText(node.rawText || content.textContent)) flashButton(copy, `${icon('check')} 已复制`);
        else toast('无法访问剪贴板，请选择文字后复制。');
      });
      node.append(copy);
    }
    setContent(node, textOf(value));
    document.querySelector('#messages').append(node); return node;
  }

  const scroller = () => document.querySelector('#chat-scroll');
  const nearBottom = () => { const c = scroller(); return !c || c.scrollHeight - c.scrollTop - c.clientHeight < FOLLOW_THRESHOLD; };
  // 程序贴底：autoScroll 窗口内的 scroll 事件不视为用户上翻；平滑滚动期间持续保活直到 scrollend 或到达底部。
  function scrollToBottom(smooth = false) {
    const c = scroller(); if (!c) return;
    const animated = smooth && !prefersReducedMotion();
    autoScroll = true; smoothScroll = animated; clearTimeout(autoScrollTimer);
    autoScrollTimer = setTimeout(() => { autoScroll = false; smoothScroll = false; }, animated ? 1200 : 120);
    c.scrollTo({ top: c.scrollHeight, behavior: animated ? 'smooth' : 'auto' });
  }
  function syncFollow() {
    const c = scroller();
    const top = c ? c.scrollTop : 0;
    const movingDown = top > lastScrollTop;
    lastScrollTop = top;
    const button = document.querySelector('#back-to-bottom');
    if (nearBottom()) {
      // 用户刚向上滚轮的首帧可能仍在 48px 阈值内，此时只隐藏按钮，不提前把 followMode 改回 true 以免流式输出拽回底部。
      if (movingDown || performance.now() >= userScrollUpUntil) followMode = true;
      autoScroll = false; smoothScroll = false; clearTimeout(autoScrollTimer);
      if (button) toggleHidden(button, true, { distance: 6, duration: 140, scale: 0.9 });
    } else if (autoScroll && smoothScroll) {
      clearTimeout(autoScrollTimer);
      autoScrollTimer = setTimeout(() => { autoScroll = false; smoothScroll = false; }, 320);
    } else if (!autoScroll) {
      followMode = false;
      if (button) toggleHidden(button, false, { distance: 6, duration: 240, scale: 0.9, spring: true });
    }
  }

  // 流式片段按帧合并渲染；跟随只由 followMode 决定（用户上翻即退出跟随）。
  // 不再附加 nearBottom 判断：点“回到底部”后的平滑滚动途中内容还在增长，
  // 中途不在底部不应放弃跟随，否则永远落不到真正的底部。
  function flushAnswer() {
    frame = 0;
    if (!currentAnswer) return;
    const follow = followMode;
    setContent(currentAnswer, answerText);
    if (follow) scrollToBottom();
  }
  function scheduleFlush() { if (!frame) frame = requestAnimationFrame(flushAnswer); }

  function setBusy(value) {
    busy = value;
    document.querySelector('.chat-window')?.classList.toggle('is-answering', value);
    const button = document.querySelector('#send-message');
    if (button) {
      tapFeedback(button, 0.92);
      button.setAttribute('aria-label', value ? '停止回答' : '发送问题');
      button.title = value ? '停止回答（Esc）' : '发送（Enter）';
      button.classList.toggle('is-stopping', value);
      button.disabled = false;
    }
    document.querySelectorAll('[data-prompt]').forEach((item) => { item.disabled = value; });
    syncComposer();
  }
  async function ask() {
    const input = q(); const text = input.value.trim(); const pending = state.image;
    if ((!text && !pending) || busy) return;
    if (!pending && !inConversation()) return toast('请先圈选一块屏幕区域。');
    if (needsModel()) { toast(`请先连接支持图片的模型，${text ? '问题' : '选区'}已为你保留。`); await bridge.showSettings('api'); return; }
    if (conversation.length >= rules.conversationMax) return toast('这段对话已到长度上限，请清空（可撤销）后继续。');
    document.querySelectorAll('.chat-error').forEach((node) => animateOut(node, { distance: 3, duration: 120, onFinish: () => node.remove() }));
    const myTurn = ++turn;
    const myAsk = ++activeAsk;
    // 只有画过标注才重新导出；否则主进程直接复用已压缩好的选区 JPEG。
    const canvas = document.querySelector('#annotation-canvas');
    const annotated = pending && strokes.length && canvas && baseImage ? canvas.toDataURL('image/jpeg', ANNOTATION_QUALITY) : undefined;
    const userContent = pending
      ? (text ? [{ type: 'text', text }, { type: 'image_url', image_url: { url: annotated || pending.dataUrl } }] : [{ type: 'image_url', image_url: { url: annotated || pending.dataUrl } }])
      : text;
    const saved = pending ? { image: pending, strokes } : null;
    // 发送失败或没收到任何回答时，把截图和标注原样放回待发送。
    const restorePending = () => { if (saved && !state.image) { state.image = saved.image; renderPending(); strokes = saved.strokes; redraw(); } };
    const userNode = appendMessage('user', userContent);
    animateIn(userNode, { distance: 16, duration: 300, scale: 0.96, spring: true });
    currentAnswer = appendMessage('assistant', ''); currentAnswer.classList.add('streaming');
    const answerNode = currentAnswer;
    // Gemini 思考态：星芒旋转呼吸 + 蓝紫 shimmer 骨架；首个可见字符到达后淡出。
    const thinking = document.createElement('div');
    thinking.className = 'thinking-state';
    thinking.setAttribute('aria-hidden', 'true');
    thinking.innerHTML = `<span class="thinking-spark">${icon('gemini')}</span><span class="thinking-bars"><i></i><i></i><i></i></span>`;
    answerNode.append(thinking);
    // streaming 期间“复制”不可聚焦，也不进入无障碍树；完成后恢复。
    const answerCopy = answerNode.querySelector('.copy-answer');
    if (answerCopy) { answerCopy.tabIndex = -1; answerCopy.setAttribute('aria-hidden', 'true'); }
    answerText = '';
    // 截图已移进问题气泡；直接清空待发送区，避免第一次提问时闪出“还没有选区”。
    if (pending) { state.image = null; strokes = []; imageToken++; baseImage = null; activeTool = null; document.querySelector('#pending-slot').innerHTML = ''; }
    toggleHidden(document.querySelector('.chat-welcome'), true, { distance: 4, duration: 140 }); input.value = ''; autosize(); setBusy(true); userScrollUpUntil = 0; followMode = true; scrollToBottom();
    try {
      const result = await bridge.sendChat(annotated ? { text, image: annotated } : { text });
      if (myTurn !== turn) return; // 期间对话已被清空或替换，这个回答不再属于当前界面
      if (frame) { cancelAnimationFrame(frame); frame = 0; }
      const follow = followMode;
      setContent(answerNode, result.text);
      if (follow) scrollToBottom();
      if (result.text) conversation.push({ role: 'user', content: userContent }, { role: 'assistant', content: result.text });
      else { userNode.remove(); answerNode.remove(); restorePending(); if (text && !q().value) q().value = text; }
      if (result.stopped && result.timedOut) toast('请求超时，已保留收到的回答。');
    } catch (error) {
      if (myTurn !== turn) return;
      if (frame) { cancelAnimationFrame(frame); frame = 0; }
      userNode.remove(); answerNode.remove(); restorePending(); if (text && !q().value) q().value = text;
      const notice = document.createElement('div'); notice.className = 'chat-error'; notice.setAttribute('role', 'alert'); notice.textContent = `${error.message} ${text ? '问题' : '截图'}已保留，可以直接重试。`; document.querySelector('#messages').append(notice); animateIn(notice, { distance: 4, duration: 180 });
      scrollToBottom();
    } finally {
      // 收尾只处理本次提问自己的节点；更新的提问已接管时不碰全局状态。
      if (answerNode.isConnected) {
        answerNode.classList.add('is-completing');
        later(() => {
          answerNode.classList.remove('streaming', 'is-completing');
          const copy = answerNode.querySelector('.copy-answer');
          if (copy) { copy.removeAttribute('tabindex'); copy.removeAttribute('aria-hidden'); }
        }, prefersReducedMotion() ? 0 : 140);
      }
      if (myAsk === activeAsk) {
        if (frame) { cancelAnimationFrame(frame); frame = 0; }
        currentAnswer = null;
        setBusy(false);
        if (!inConversation()) toggleHidden(document.querySelector('.chat-welcome'), false, { distance: 4, duration: 160 });
        if (myTurn === turn && inConversation() && !state.image) renderPending();
        q()?.focus(); autosize(); syncComposer();
      }
    }
  }

  // 清空可撤销：误点也能找回。
  async function clearConversation() {
    turn++;
    if (busy) await bridge.cancelChat().catch(() => {});
    try { state = await bridge.clearChat(); } catch (error) { return toast(error.message); }
    conversation = []; strokes = [];
    render();
    toast('对话已清空', { action: { label: '撤销', run: () => restoreConversation(false) } });
  }
  // merge=false：撤销清空；merge=true：把刚圈的新截图并入上一段对话。
  async function restoreConversation(merge) {
    turn++;
    if (busy) await bridge.cancelChat().catch(() => {});
    try {
      state = await bridge.restoreChat({ merge });
      conversation = state.messages || [];
      strokes = []; draft = null; activeTool = null;
      render();
    } catch (error) { toast(error.message); }
  }
  async function discardPending() {
    try { state.image = (await bridge.discardPending()).image; } catch (error) { return toast(error.message); }
    strokes = [];
    renderPending();
    toast('已移除这张截图', { action: { label: '撤销', run: async () => {
      try { state.image = (await bridge.discardPending({ undo: true })).image; renderPending(); scrollToBottom(); }
      catch (error) { toast(error.message); }
    } } });
  }

  function updateFontControls() {
    const size = state.settings?.fontSize ?? FONT_DEFAULT;
    const label = document.querySelector('#font-size-label');
    if (label) { label.textContent = String(size); textFeedback(label); }
    const minus = document.querySelector('#font-decrease'), plus = document.querySelector('#font-increase');
    if (minus) minus.disabled = size <= FONT_MIN;
    if (plus) plus.disabled = size >= FONT_MAX;
  }
  async function adjustFont(delta) {
    try { state.settings = await bridge.saveAppearance({ fontSize: (state.settings?.fontSize ?? FONT_DEFAULT) + delta }); updateFontControls(); }
    catch (error) { toast(error.message); }
  }

  const replacedToast = () => toast('已开始新的对话', { action: { label: '并入上一段', run: () => restoreConversation(true) } });

  // Esc 随时收回正在生成的回答；Ctrl+Z 撤销最后一笔标注（输入框里仍是撤销文字）；焦点在空白区时 Enter 也可直接发图。
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && busy) { event.preventDefault(); bridge.cancelChat(); return; }
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229 && event.target === document.body && state.image && !busy) { event.preventDefault(); ask(); return; }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && event.target !== q() && strokes.length && state.image && !busy) { event.preventDefault(); undoStroke(); }
  });
  bridge.onDelta(({ text, version }) => {
    if (version !== state.version || !currentAnswer) return;
    answerText += text; scheduleFlush();
  });
  bridge.onChat((next) => {
    turn++;
    state = next; conversation = next.messages || []; activeTool = null; strokes = []; draft = null; baseImage = null;
    render();
    if (next.replaced) replacedToast();
  });
  bridge.onSettings((settings) => {
    const hadKey = Boolean(state.settings?.hasKey);
    state.settings = settings;
    // 刚连上模型时，把“连接模型”的引导换成可以直接提问的界面。
    if (hadKey !== Boolean(settings.hasKey) && !busy) { render(); return; }
    const label = document.querySelector('#chat-settings span:nth-of-type(2)'); if (label) label.textContent = settings.hasKey ? settings.model : '连接你的模型';
    const dot = document.querySelector('#chat-settings .status-dot'); if (dot) dot.classList.toggle('ready', Boolean(settings.hasKey));
    updateFontControls();
  });
  render();
  if (state.replaced) replacedToast();
}
