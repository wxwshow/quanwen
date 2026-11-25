// 各窗口共用的小组件。单独成模块，解除 app.js 与 chat.js 的循环引用。
import { bridge } from './bridge.js';
import { icon } from './icons.js';

// 提示条：默认几秒后自动消失；带 action 时可点击（例如“撤销”），停留更久。
export function toast(message, options = {}) {
  document.querySelector('.toast')?.remove();
  const node = document.createElement('div');
  node.className = 'toast';
  node.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = message;
  node.append(text);
  if (options.action) {
    node.classList.add('has-action');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-action';
    button.textContent = options.action.label;
    button.addEventListener('click', () => { node.remove(); options.action.run(); });
    node.append(button);
  }
  document.body.append(node);
  setTimeout(() => node.remove(), options.duration ?? (options.action ? 7000 : 4000));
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
  if (button.originalHTML === undefined) button.originalHTML = button.innerHTML;
  button.innerHTML = html;
  button.classList.add('done');
  button.flashTimer = setTimeout(() => { button.innerHTML = button.originalHTML; button.classList.remove('done'); button.originalHTML = undefined; }, ms);
}
