const paths = {
  logo: '<path d="M18.5 6.3c-3.3-3.2-9.7-2.8-12.8.6-3.2 3.6-3.3 8.7.4 11.5 3.5 2.6 9.4 1.4 12-2.3 2.4-3.3 1.6-6.9-1-8.4-2.9-1.8-7.1-.9-8.6 1.9"/><path d="m15 19 3.7 1.2-.6-4"/>',
  scan: '<path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3"/><path d="M8 8h8v8H8z"/>',
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M9 21v-8h6v8"/>',
  plug: '<path d="M8 3v5m8-5v5M6 8h12v3a6 6 0 0 1-12 0zm6 9v4"/>',
  keyboard: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 12h.01M10 12h.01M14 12h.01M18 12h.01M7 16h10"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  arrowUp: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  minus: '<path d="M5 12h14"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  shield: '<path d="M12 3 3 7v5c0 5 9 9 9 9s9-4 9-9V7z"/><path d="m8 12 3 3 5-6"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  mouse: '<rect x="6" y="2" width="12" height="20" rx="6"/><path d="M12 2v7M6 10h12"/>',
  spark: '<path d="m12 3 2.6 6.4L21 12l-6.4 2.6L12 21l-2.6-6.4L3 12l6.4-2.6z"/>',
  message: '<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l-2 2V11.5a9.5 9.5 0 0 1 19 0Z"/><path d="M7 10h8m-8 4h5"/>',
  settings: '<path d="M4 7h16M4 17h16"/><circle cx="8" cy="7" r="3"/><circle cx="16" cy="17" r="3"/>',
  pin: '<path d="m16 3 5 5-4 1-3 5-1 4-7-7 4-1 5-3zM8 16l-5 5"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
  pen: '<path d="m15 4 5 5M4 20l5-1L21 7a2 2 0 0 0-5-5L4 14z"/>',
  undo: '<path d="M3 10h11a6 6 0 0 1 0 12M3 10l5-5m-5 5 5 5"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.6 0 2.4-1 2.4-2.2 0-1.4-1-2-1-3.2 0-1.2 1-2.1 2.3-2.1H18a3.5 3.5 0 0 0 3-3.5C21 6.2 17 3 12 3z"/><path d="M7.8 10.2h.01M11 7.3h.01M15.2 8.6h.01"/>',
  arrowDown: '<path d="M12 5v14m6-6-6 6-6-6"/>',
  chevronRight: '<path d="m9 6 6 6-6 6"/>',
  chevronsUpDown: '<path d="m8 9 4-4 4 4M8 15l4 4 4-4"/>',
};
// Gemini 四角星芒：凹边四角星 + 蓝紫渐变填充。渐变 ID 每次生成唯一值，避免同页多个实例互相引用。
let gradientSerial = 0;
const geminiIcon = (cls) => {
  const id = `qw-gemini-${++gradientSerial}`;
  return `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false"><defs><linearGradient id="${id}" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse"><stop style="stop-color:var(--brand)"/><stop offset=".52" style="stop-color:var(--spark-mid)"/><stop offset="1" style="stop-color:var(--accent)"/></linearGradient></defs><path fill="url(#${id})" d="M12 2c.8 5.2 4.8 9.2 10 10-5.2.8-9.2 4.8-10 10-.8-5.2-4.8-9.2-10-10 5.2-.8 9.2-4.8 10-10z"/></svg>`;
};
export const icon = (name, cls = '') => name === 'gemini' ? geminiIcon(cls) : `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[name] || paths.spark}</svg>`;
export const escapeHTML = (text = '') => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const shortcutLabel = (value) => value.replace('Control', 'Ctrl').replace('Space', '空格').replace('Super', 'Win').split('+');
