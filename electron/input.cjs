const KEY_CODES = { Space: 32, Enter: 13, Tab: 9, Backspace: 8, Home: 36, End: 35, PageUp: 33, PageDown: 34, Up: 38, Down: 40, Left: 37, Right: 39, Insert: 45, Delete: 46 };

function parseShortcut(shortcut) {
  if (typeof shortcut !== 'string' || shortcut.length > 80) throw new Error('请录制一个有效的快捷键。');
  const parts = shortcut.split('+');
  const key = parts.pop();
  const modifiers = { Control: 1, Alt: 2, Shift: 4, Super: 8 };
  if (new Set(parts).size !== parts.length || parts.some((item) => !modifiers[item])) throw new Error('快捷键修饰键无效。');
  const mask = parts.reduce((result, item) => result | modifiers[item], 0);
  let vk = KEY_CODES[key];
  if (/^[A-Z0-9]$/.test(key)) vk = key.charCodeAt(0);
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) vk = 111 + Number(key.slice(1));
  if (!vk || (!mask && !/^F\d+$/.test(key))) throw new Error('请使用组合键或 F1–F24，避免占用日常输入。');
  if (parts.includes('Super') || (parts.includes('Alt') && ['Tab', 'F4'].includes(key)) || (mask === 5 && key === 'Escape')) throw new Error('请避开 Windows 系统快捷键。');
  return { vk, modifiers: mask, shortcut: [...parts, key].join('+') };
}

function validateInputSettings(input) {
  const { shortcut } = parseShortcut(input.shortcut);
  if (!['tap', 'hold'].includes(input.keyboardMode) || !['tap', 'hold'].includes(input.mouseMode)) throw new Error('请选择按一下或按住模式。');
  if (!['none', 'back', 'forward'].includes(input.mouseButton)) throw new Error('请选择可用的鼠标侧键。');
  return { shortcut, keyboardMode: input.keyboardMode, mouseButton: input.mouseButton, mouseMode: input.mouseMode };
}

module.exports = { parseShortcut, validateInputSettings };
