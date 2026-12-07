// 各窗口共用的小组件。单独成模块，解除 app.js 与 chat.js 的循环引用。
import { bridge } from './bridge.js';
import { icon } from './icons.js';
import { animateIn, animateOut, prefersReducedMotion, tapFeedback } from './motion.js';

// 提示条：默认几秒后自动消失；带 action 时可点击（例如“撤销”），停留更久。
export function toast(message, options = {}) {
  document.querySelector('.toast')?.remove();
  const node = document.createElement('div');
  node.className = 'toast';
  node.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = message;
  node.append(text);
  const dismiss = (run) => {
    if (node.classList.contains('is-leaving')) return;
    clearTimeout(timer);
    node.classList.add('is-leaving');
    animateOut(node, { distance: 4, duration: 140, scale: 0.96, onFinish: () => { node.remove(); run?.(); } });
  };
  let timer = 0, remaining = options.duration ?? (options.action ? 7000 : 4000), startedAt = Date.now(), paused = false;
  let hovered = false, focused = false;
  const schedule = () => { clearTimeout(timer); startedAt = Date.now(); timer = setTimeout(() => dismiss(), remaining); };
  const syncPause = () => {
    if (node.classList.contains('is-leaving')) return;
    const shouldPause = hovered || focused;
    if (shouldPause && !paused) {
      paused = true;
      remaining = Math.max(0, remaining - (Date.now() - startedAt));
      clearTimeout(timer);
    } else if (!shouldPause && paused) {
      paused = false;
      schedule();
    }
  };
  node.addEventListener('mouseenter', () => { hovered = true; syncPause(); });
  node.addEventListener('mouseleave', () => { hovered = false; syncPause(); });
  node.addEventListener('focusin', () => { focused = true; syncPause(); });
  node.addEventListener('focusout', () => {
    if (!node.contains(document.activeElement)) { focused = false; syncPause(); }
  });
  if (options.action) {
    node.classList.add('has-action');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-action';
    button.textContent = options.action.label;
    button.addEventListener('click', () => dismiss(options.action.run));
    node.append(button);
  }
  document.body.append(node);
  animateIn(node, { distance: document.body.classList.contains('chat-body') ? -8 : 8, duration: 260, scale: 0.95, spring: true });
  schedule();
}

export function windowControls() {
  return `<div class="window-controls"><button class="icon-button" data-minimize aria-label="最小化" title="最小化">${icon('minus')}</button><button class="icon-button close-button" data-close aria-label="关闭窗口" title="关闭">${icon('close')}</button></div>`;
}

export function bindWindowControls() {
  document.querySelector('[data-close]')?.addEventListener('click', () => bridge.closeWindow());
  document.querySelector('[data-minimize]')?.addEventListener('click', () => bridge.minimizeWindow());
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch { return false; }
}

// 在按钮原地给出“已完成”的反馈，不用弹提示打断视线。
export function flashButton(button, html, ms = 1600) {
  if (!button) return;
  clearTimeout(button.flashTimer);
  clearTimeout(button.flashRemoveTimer);
  let original = button.querySelector(':scope > .button-original');
  if (!original) {
    original = document.createElement('span');
    original.className = 'button-original';
    original.innerHTML = button.innerHTML;
    button.replaceChildren(original);
  }
  let feedback = button.querySelector(':scope > .button-feedback');
  if (!feedback) {
    feedback = document.createElement('span');
    feedback.className = 'button-feedback';
    feedback.setAttribute('aria-hidden', 'true');
    button.append(feedback);
  }
  feedback.innerHTML = html;
  button.classList.add('is-done');
  tapFeedback(button, 0.94);
  button.flashTimer = setTimeout(() => {
    button.classList.remove('is-done');
    tapFeedback(button, 0.97);
    if (prefersReducedMotion()) feedback.remove();
    else button.flashRemoveTimer = setTimeout(() => feedback.remove(), 110);
  }, ms);
}
