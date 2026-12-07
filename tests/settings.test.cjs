'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { rules, clampFontSize, validTheme, normalizePreferences, buildSystemPrompt, compactHistory, prepareChatMessages, OMITTED_IMAGE, IMAGE_ONLY_PROMPT } = require('../electron/settings.cjs');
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

test('compactHistory keeps only the newest screenshots and replaces older ones with text', () => {
  const shot = (n) => ({ role: 'user', content: [{ type: 'text', text: `第 ${n} 张` }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${n}` } }] });
  const answer = (n) => ({ role: 'assistant', content: `回答 ${n}` });
  const history = [shot(1), answer(1), shot(2), answer(2), { role: 'user', content: '追问' }, answer(3), shot(3), answer(4), shot(4)];
  const snapshot = JSON.stringify(history);
  const compact = compactHistory(history, 3);
  assert.equal(JSON.stringify(history), snapshot, 'input must not be mutated');
  assert.equal(compact.length, history.length);
  const images = compact.flatMap((m) => Array.isArray(m.content) ? m.content.filter((p) => p.type === 'image_url') : []);
  assert.deepEqual(images.map((p) => p.image_url.url.slice(-1)), ['2', '3', '4']);
  assert.deepEqual(compact[0].content, [{ type: 'text', text: '第 1 张' }, { type: 'text', text: OMITTED_IMAGE }]);
  assert.equal(compact[4], history[4]);
  const single = [shot(9)];
  assert.equal(compactHistory(single, 3)[0], single[0]);
  assert.ok(rules.image.maxInContext >= 1 && rules.image.maxInContext <= 4);
});

test('prepareChatMessages adds a compatible fallback prompt for image-only turns without mutating history', () => {
  const imageOnly = (n) => ({ role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${n}` } }] });
  const answer = (n) => ({ role: 'assistant', content: `回答 ${n}` });
  const history = [imageOnly(1), answer(1), imageOnly(2), answer(2), imageOnly(3)];
  const snapshot = JSON.stringify(history);

  const defaultPrepared = prepareChatMessages(history, { keep: 2, hasSystemPrompt: false });
  assert.equal(JSON.stringify(history), snapshot, 'input must not be mutated');
  assert.deepEqual(defaultPrepared[0].content, [{ type: 'text', text: OMITTED_IMAGE }]);
  assert.equal(defaultPrepared[2].content[0].text, IMAGE_ONLY_PROMPT.followUp);
  assert.equal(defaultPrepared[2].content[1].type, 'image_url');
  assert.equal(defaultPrepared[4].content[0].text, IMAGE_ONLY_PROMPT.followUp);

  const firstDefault = prepareChatMessages([imageOnly(1)], { keep: 2, hasSystemPrompt: false });
  assert.equal(firstDefault[0].content[0].text, IMAGE_ONLY_PROMPT.first);

  const withSystem = prepareChatMessages([imageOnly(1), answer(1), imageOnly(2)], { keep: 2, hasSystemPrompt: true });
  assert.equal(withSystem[0].content[0].text, IMAGE_ONLY_PROMPT.firstWithSystem);
  assert.equal(withSystem[2].content[0].text, IMAGE_ONLY_PROMPT.followUpWithSystem);

  const withText = [{ role: 'user', content: [{ type: 'text', text: '翻译一下' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AA==' } }] }];
  assert.equal(prepareChatMessages(withText, { keep: 2 })[0], withText[0]);
});
