// 各窗口共用的小组件。单独成模块，解除 app.js 与 chat.js 的循环引用。
import { bridge } from './bridge.js';
import { icon } from './icons.js';

export function toast(message) {
  document.querySelector('.toast')?.remove();
  const node = document.createElement('div'); node.className = 'toast'; node.setAttribute('role', 'status'); node.textContent = message;
  document.body.append(node); setTimeout(() => node.remove(), 4500);
}

export function windowControls() {
  return `<div class="window-controls"><button class="icon-button" data-minimize aria-label="最小化">${icon('minus')}</button><button class="icon-button close-button" data-close aria-label="关闭窗口">${icon('close')}</button></div>`;
}

export function bindWindowControls() {
  document.querySelector('[data-close]')?.addEventListener('click', () => bridge.closeWindow());
  document.querySelector('[data-minimize]')?.addEventListener('click', () => bridge.minimizeWindow());
}

export async function copyText(text, done = '已复制。') {
  try { await navigator.clipboard.writeText(text); toast(done); }
  catch { toast('无法访问剪贴板，请选择文字后复制。'); }
}
