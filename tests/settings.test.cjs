'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { rules, clampFontSize, validTheme, normalizePreferences, buildSystemPrompt } = require('../electron/settings.cjs');
const { createConfigStore } = require('../electron/config-store.cjs');

test('appearance rules come from the shared rules file', () => {
  assert.equal(clampFontSize(rules.fontSize.min - 5), rules.fontSize.min);
  assert.equal(clampFontSize(rules.fontSize.max + 5), rules.fontSize.max);
  assert.equal(clampFontSize('abc'), rules.fontSize.default);
  assert.equal(clampFontSize('abc', 19), 19);
  assert.equal(validTheme('dark'), 'dark');
  assert.equal(validTheme('neon'), 'light');
  assert.equal(validTheme('neon', 'system'), 'system');
});

test('answer preferences are normalized, bounded and combined into one system prompt', () => {
  assert.deepEqual(normalizePreferences({}), { systemPrompt: '', answerLanguage: 'auto' });
  assert.deepEqual(normalizePreferences({ systemPrompt: '  先给结论\r\n再解释  ', answerLanguage: 'zh' }), { systemPrompt: '先给结论\n再解释', answerLanguage: 'zh' });
  assert.equal(normalizePreferences({ answerLanguage: 'fr', systemPrompt: 42 }).answerLanguage, 'auto');
  assert.throws(() => normalizePreferences({ systemPrompt: 'x'.repeat(rules.systemPromptMax + 1) }), /提示词/);
  assert.equal(buildSystemPrompt({ systemPrompt: '', answerLanguage: 'auto' }), '');
  assert.equal(buildSystemPrompt({ systemPrompt: '简洁', answerLanguage: 'auto' }), '简洁');
  assert.equal(buildSystemPrompt({ systemPrompt: '简洁', answerLanguage: 'zh' }), '简洁\n\n请始终使用简体中文回答。');
  assert.equal(buildSystemPrompt({ answerLanguage: 'en' }), 'Always answer in English.');
});

test('config store serializes saves and never leaves temporary files behind', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'quanwen-store-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = createConfigStore(path.join(dir, 'nested', 'settings.json'));
  const order = [];
  let state = 0;
  await Promise.all(Array.from({ length: 12 }, (_, index) => store.exclusive(async () => {
    const seen = state;
    await new Promise((resolve) => setTimeout(resolve, 2));
    state = seen + 1;
    order.push(index);
    await store.write({ index, state });
  })));
  assert.deepEqual(order, Array.from({ length: 12 }, (_, index) => index));
  assert.deepEqual(await store.read(), { index: 11, state: 12 });
  assert.deepEqual(await fs.readdir(path.join(dir, 'nested')), ['settings.json']);
  await assert.rejects(store.exclusive(async () => { throw new Error('boom'); }), /boom/);
  assert.equal(await store.exclusive(async () => 'still works'), 'still works');
});
