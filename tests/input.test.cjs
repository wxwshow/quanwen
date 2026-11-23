const test = require('node:test');
const assert = require('node:assert/strict');
const { parseShortcut, validateInputSettings } = require('../electron/input.cjs');

test('keyboard shortcuts map to native key and modifier codes', () => {
  assert.deepEqual(parseShortcut('Control+Shift+Space'), { shortcut: 'Control+Shift+Space', vk: 32, modifiers: 5 });
  assert.equal(parseShortcut('Alt+Q').vk, 81);
  assert.equal(parseShortcut('F8').vk, 119);
  assert.equal(parseShortcut('Control+Alt+F12').modifiers, 3);
  assert.equal(parseShortcut('Shift+9').vk, 57);
});

test('invalid and disruptive keyboard bindings are rejected', () => {
  for (const value of ['', 'Q', 'Control', 'Control+Control+Q', 'Control++', 'Alt+F4', 'Super+L', 'Alt+Tab', 'F25', null, 'Control+Unknown']) assert.throws(() => parseShortcut(value));
});

test('keyboard and mouse modes remain independent and unknown fields are discarded', () => {
  const settings = { shortcut: 'Control+Space', keyboardMode: 'tap', mouseButton: 'back', mouseMode: 'hold' };
  assert.deepEqual(validateInputSettings({ ...settings, unsafe: true }), settings);
  assert.equal(validateInputSettings({ ...settings, keyboardMode: 'hold', mouseMode: 'tap' }).keyboardMode, 'hold');
  for (const change of [{ keyboardMode: 'toggle' }, { mouseMode: '' }, { mouseButton: 'left' }]) assert.throws(() => validateInputSettings({ ...settings, ...change }));
});
