const { test, expect } = require('@playwright/test');
const path = require('node:path');

test('home and independently configurable keyboard / sidekey trigger modes', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('button', { name: '开始圈选', exact: true })).toBeVisible();
  await page.screenshot({ path: path.join(__dirname, '..', 'artifacts', 'home.png') });
  await page.getByRole('button', { name: '快捷方式', exact: true }).click();
  await page.locator('#record-shortcut').click();
  await page.keyboard.press('Control+Alt+Q');
  await expect(page.locator('#record-shortcut')).toContainText('Q');
  await page.locator('input[name="keyboardMode"][value="hold"]').check();
  await page.locator('#mouse-button').selectOption('back');
  await page.locator('input[name="mouseMode"][value="tap"]').check();
  // 快捷方式改动即保存，没有单独的保存按钮
  await expect(page.getByRole('button', { name: '保存快捷方式' })).toHaveCount(0);
  await expect(page.locator('.toast')).toContainText('预览设置已更新');
  await page.reload();
  await page.getByRole('button', { name: '快捷方式', exact: true }).click();
  await expect(page.locator('input[name="keyboardMode"][value="hold"]')).toBeChecked();
  await expect(page.locator('input[name="mouseMode"][value="tap"]')).toBeChecked();
  await expect(page.locator('#mouse-button')).toHaveValue('back');
  await expect(page.locator('#record-shortcut')).toContainText('Q');
  await page.screenshot({ path: path.join(__dirname, '..', 'artifacts', 'shortcuts.png') });
  await page.locator('#mouse-button').selectOption('none');
  await expect(page.locator('input[name="mouseMode"][value="tap"]')).toBeDisabled();
  await expect(page.locator('#mouse-mode-row')).toBeHidden();
  expect(errors).toEqual([]);
});

test('API form validates insecure endpoints and never persists preview secrets', async ({ page }) => {
  await page.goto('/?tab=api');
  await page.locator('#base-url').fill('http://example.com/v1');
  await page.locator('#model').fill('vision-test');
  await page.locator('#api-key').fill('preview-secret-do-not-store');
  await page.getByRole('button', { name: '保存配置' }).click();
  await expect(page.locator('.toast')).toContainText('HTTPS');
  await page.locator('#base-url').fill('http://127.0.0.1:7777/v1');
  await page.getByRole('button', { name: '保存配置' }).click();
  await expect(page.locator('.toast')).toContainText('预览设置已更新');
  await expect(page.locator('#api-key')).toHaveValue('');
  const stored = await page.evaluate(() => JSON.stringify(sessionStorage));
  expect(stored).not.toContain('preview-secret-do-not-store');
  await page.locator('#clear-key').click();
  await page.getByRole('button', { name: '保存配置' }).click();
  await expect(page.locator('#clear-key')).toHaveCount(0);
});

test('domestic presets fill editable fields and retain protocol selection after reload', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?tab=api');
  const { providers } = require('../src/providers.json');
  for (const preset of providers.filter((item) => item.id !== 'custom')) {
    await page.locator('#provider').selectOption(preset.id);
    await expect(page.locator('#base-url')).toHaveValue(preset.baseUrl);
    await expect(page.locator('#model')).toHaveValue(preset.model);
    await expect(page.locator('#protocol')).toHaveValue(preset.protocol);
    await expect(page.locator('#provider-hint')).toHaveText(preset.hint);
    await expect(page.locator('#protocol')).toBeHidden();
  }
  await page.locator('#provider').selectOption('qwen-native');
  await page.locator('#model').fill('my-vision-endpoint');
  await page.locator('#api-key').fill('preview-native-key');
  await page.getByRole('button', { name: '保存配置' }).click();
  await expect(page.locator('.toast')).toContainText('预览设置已更新');
  await page.reload();
  await expect(page.locator('#provider')).toHaveValue('qwen-native');
  await expect(page.locator('#protocol')).toHaveValue('dashscope');
  await expect(page.locator('#model')).toHaveValue('my-vision-endpoint');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(__dirname, '..', 'artifacts', 'api-presets.png'), fullPage: true });
  await page.locator('#provider').selectOption('custom');
  await expect(page.locator('#model')).toHaveValue('my-vision-endpoint');
  await expect(page.locator('#protocol')).toBeVisible();
  for (const protocol of ['anthropic', 'responses', 'openai']) {
    await page.locator('#protocol').selectOption(protocol);
    await page.getByRole('button', { name: '保存配置' }).click();
    await expect(page.locator('.toast')).toContainText('预览设置已更新');
    await page.reload();
    await expect(page.locator('#protocol')).toHaveValue(protocol);
  }
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain('preview-native-key');
  // 粘贴完整地址时自动识别接口格式与服务商，并提示有未保存的修改
  await page.locator('#base-url').fill('https://gateway.example.com/v1/messages');
  await expect(page.locator('#protocol')).toHaveValue('anthropic');
  await expect(page.locator('#protocol-hint')).toContainText('已按地址自动选择');
  await expect(page.locator('#save-hint')).toHaveText('有未保存的修改');
  await page.locator('#base-url').fill('https://open.bigmodel.cn/api/paas/v4');
  await expect(page.locator('#provider')).toHaveValue('zhipu');
  await expect(page.locator('#detect-note')).toContainText('智谱');
  // 未保存的修改切换页面后仍在
  await page.getByRole('button', { name: '外观', exact: true }).click();
  await page.getByRole('button', { name: '模型与 API', exact: true }).click();
  await expect(page.locator('#provider')).toHaveValue('zhipu');
  await expect(page.locator('#save-hint')).toHaveText('有未保存的修改');
  expect(errors).toEqual([]);
});

test('changing API origin cannot silently reuse a saved key', async ({ page }) => {
  await page.goto('/?tab=api');
  await page.locator('#provider').selectOption('qwen');
  await page.locator('#api-key').fill('preview-qwen-key');
  await page.getByRole('button', { name: '保存配置' }).click();
  await expect(page.locator('.toast')).toContainText('预览设置已更新');
  await page.locator('#api-key').fill('unsaved-old-key');
  await page.locator('#provider').selectOption('zhipu');
  await expect(page.locator('#api-key')).toHaveValue('');
  await expect(page.locator('#key-hint')).toContainText('不会沿用旧密钥');
  await page.getByRole('button', { name: '保存配置' }).click();
  await expect(page.locator('.toast')).toContainText('地址已更换');
  const stored = await page.evaluate(() => JSON.parse(sessionStorage.getItem('quanwen-preview-settings')));
  expect(stored.provider).toBe('qwen');
  await page.locator('#api-key').fill('preview-zhipu-key');
  await page.getByRole('button', { name: '保存配置' }).click();
  await expect(page.locator('.toast')).toContainText('预览设置已更新');
  await page.reload();
  await expect(page.locator('#provider')).toHaveValue('zhipu');
  await page.locator('#provider').selectOption('qwen');
  await page.locator('#clear-key').click();
  await page.getByRole('button', { name: '保存配置' }).click();
  await expect(page.locator('#clear-key')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toMatch(/preview-qwen-key|preview-zhipu-key|unsaved-old-key/);
});

test('API form stays usable at the minimum desktop window size', async ({ page }) => {
  await page.setViewportSize({ width: 920, height: 680 });
  await page.goto('/?tab=api');
  await page.locator('#provider').selectOption('qwen');
  await page.locator('#api-key').fill('preview-only');
  await page.getByRole('button', { name: '保存配置' }).click();
  await expect(page.locator('.toast')).toContainText('预览设置已更新');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('appearance theme and font size apply live, persist and stay readable', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?tab=appearance');
  await expect(page.locator('#font-size')).toHaveValue('16');
  const setSlider = (value) => page.locator('#font-size').evaluate((node, size) => {
    node.value = String(size);
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await setSlider(20);
  await expect(page.locator('#font-size-value')).toHaveText('20 px');
  expect(await page.evaluate(() => document.documentElement.style.fontSize)).toBe('20px');
  await page.getByRole('button', { name: '深色', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(__dirname, '..', 'artifacts', 'appearance-dark.png'), fullPage: true });
  await page.reload();
  await expect(page.locator('#font-size')).toHaveValue('20');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.goto('/?view=chat');
  await expect(page.locator('#font-size-label')).toHaveText('20');
  await page.getByRole('button', { name: '增大字号' }).click();
  await expect(page.locator('#font-size-label')).toHaveText('21');
  expect(await page.evaluate(() => document.documentElement.style.fontSize)).toBe('21px');
  await page.screenshot({ path: path.join(__dirname, '..', 'artifacts', 'chat-large-dark.png') });
  await page.getByRole('button', { name: '减小字号' }).click();
  await expect(page.locator('#font-size-label')).toHaveText('20');
  await page.goto('/?tab=appearance');
  await setSlider(22);
  await page.goto('/?tab=api');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.goto('/?tab=appearance');
  await page.getByRole('button', { name: '恢复默认外观' }).click();
  await expect(page.locator('#font-size')).toHaveValue('16');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(errors).toEqual([]);
});

test('capture selection opens conversation, supports annotations, streaming, stop and follow-up', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/'); await page.getByRole('button', { name: '开始圈选', exact: true }).click();
  await expect(page.locator('#capture-stage')).toBeVisible();
  await page.mouse.move(190, 120); await page.mouse.down(); await page.mouse.move(880, 480, { steps: 12 }); await page.mouse.up();
  await expect(page.locator('#annotation-canvas')).toBeVisible();
  await page.getByRole('button', { name: '画笔', exact: true }).click();
  const canvas = page.locator('#annotation-canvas'); const box = await canvas.boundingBox();
  const before = await canvas.evaluate((node) => node.toDataURL());
  await page.mouse.move(box.x + 25, box.y + 45); await page.mouse.down(); await page.mouse.move(box.x + 120, box.y + 70, { steps: 8 }); await page.mouse.up();
  expect(await canvas.evaluate((node) => node.toDataURL())).not.toBe(before);
  await page.getByRole('button', { name: '撤销标注' }).click();
  expect(await canvas.evaluate((node) => node.toDataURL())).toBe(before);
  await page.getByRole('button', { name: '箭头', exact: true }).click();
  await page.mouse.move(box.x + 45, box.y + 40); await page.mouse.down(); await page.mouse.move(box.x + 170, box.y + 85, { steps: 7 }); await page.mouse.up();
  expect(await canvas.evaluate((node) => node.toDataURL())).not.toBe(before);
  await page.locator('#question').fill('解释这个选区'); await page.getByRole('button', { name: '发送问题' }).click();
  await expect(page.locator('.message.assistant .message-content')).toContainText('这是圈问');
  await page.getByRole('button', { name: '停止回答' }).click();
  await expect(page.getByRole('button', { name: '发送问题' })).toBeVisible();
  await page.locator('#question').fill('继续说明'); await page.keyboard.press('Enter');
  await expect(page.locator('.message.assistant')).toHaveCount(2);
  await expect(page.locator('.message.assistant').last()).toContainText('继续追问');
  await expect(page.locator('.message.assistant').last().locator('.message-content li')).toHaveCount(3);
  await expect(page.locator('.message.assistant').last().locator('.message-content strong')).toHaveText('不会调用真实 API');
  await expect(page.getByRole('button', { name: '发送问题' })).toBeVisible();
  await page.screenshot({ path: path.join(__dirname, '..', 'artifacts', 'chat.png') });
  await expect(page.locator('.annotation-tools')).toBeHidden();
  await page.getByRole('button', { name: '清空对话' }).click();
  await expect(page.locator('.message')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '清空对话' })).toBeHidden();
  await page.locator('.toast').getByRole('button', { name: '撤销' }).click();
  await expect(page.locator('.message.assistant')).toHaveCount(2);
  await page.getByRole('button', { name: '清空对话' }).click();
  await expect(page.locator('.message')).toHaveCount(0);
  await expect(page.locator('.chat-welcome')).toBeVisible();
  await expect(page.locator('.annotation-tools')).toBeVisible();
  // 空输入时发送键不可按；Esc 可以收回正在生成的回答
  await expect(page.getByRole('button', { name: '发送问题' })).toBeDisabled();
  await page.locator('#question').fill('再解释一次'); await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '停止回答' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '发送问题' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('several screenshots can share one conversation and every one stays with its question', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  const drag = async (from, to) => {
    await expect(page.locator('#capture-stage')).toBeVisible();
    await page.waitForFunction(() => {
      const image = document.querySelector('#screen-image');
      return image?.style.visibility !== 'hidden' && image.complete && image.naturalWidth > 0;
    });
    await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, { steps: 8 }); await page.mouse.up();
  };
  const answered = () => expect(page.getByRole('button', { name: '发送问题' })).toBeVisible({ timeout: 15000 });
  await page.goto('/'); await page.getByRole('button', { name: '开始圈选', exact: true }).click();
  await drag([150, 110], [700, 420]);
  await expect(page.locator('#annotation-canvas')).toBeVisible();
  await expect(page.locator('#composer-tools')).toBeHidden();
  await page.locator('#question').fill('第一张是什么'); await page.keyboard.press('Enter');
  await answered();
  await expect(page.locator('.message.user .message-figure')).toHaveCount(1);
  await expect(page.locator('#annotation-canvas')).toHaveCount(0);
  // 对话里“再圈一张”：截图并入这段对话，随下一个问题发送
  await page.getByRole('button', { name: '再圈一张' }).click();
  await expect(page.locator('#capture-stage')).toBeVisible();
  await drag([220, 160], [760, 470]);
  await expect(page.locator('.pending-card')).toContainText('将随下一个问题发送');
  await expect(page.locator('.message.assistant')).toHaveCount(1);
  // 移除可以撤销
  await page.getByRole('button', { name: '移除' }).click();
  await expect(page.locator('.pending-card')).toHaveCount(0);
  await page.locator('.toast').getByRole('button', { name: '撤销' }).click();
  await expect(page.locator('.pending-card')).toBeVisible();
  await page.locator('#question').fill('和第一张比呢'); await page.keyboard.press('Enter');
  await answered();
  await expect(page.locator('.message.user .message-figure')).toHaveCount(2);
  await expect(page.locator('.pending-card')).toHaveCount(0);
  // 从别处圈选默认开新对话，可以一键并入上一段
  await page.goto('/'); await page.getByRole('button', { name: '开始圈选', exact: true }).click();
  await drag([120, 100], [640, 380]);
  await expect(page.locator('.message')).toHaveCount(0);
  await page.locator('.toast').getByRole('button', { name: '并入上一段' }).click();
  await expect(page.locator('.message.assistant')).toHaveCount(2);
  await expect(page.locator('.pending-card')).toBeVisible();
  // 打开开关后，之后的圈选都直接并入
  await page.locator('#append-captures').check();
  await page.locator('#question').fill('第三张呢'); await page.keyboard.press('Enter');
  await answered();
  await page.goto('/'); await page.getByRole('button', { name: '开始圈选', exact: true }).click();
  await drag([180, 130], [600, 360]);
  await expect(page.locator('.message.assistant')).toHaveCount(3);
  await expect(page.locator('.pending-card')).toBeVisible();
  await expect(page.locator('#append-captures')).toBeChecked();
  await page.screenshot({ path: path.join(__dirname, '..', 'artifacts', 'chat-multi.png') });
  expect(errors).toEqual([]);
});

test('hold selection waits for release and empty selections cancel', async ({ page }) => {
  await page.goto('/?view=capture&hold=1');
  await expect(page.locator('#capture-stage')).toBeVisible();
  await page.mouse.move(200, 140); await page.mouse.down(); await page.mouse.move(700, 450, { steps: 8 }); await page.mouse.up();
  await expect(page.locator('#capture-stage')).toBeVisible();
  await expect(page.locator('.capture-tip')).toContainText('选区已就绪');
  await page.keyboard.press('Space');
  await expect(page.locator('#annotation-canvas')).toBeVisible();
  await page.goto('/?view=capture&hold=1'); await expect(page.locator('#capture-stage')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: '开始圈选', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '开始圈选', exact: true }).click(); await expect(page.locator('#capture-stage')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '开始圈选', exact: true })).toBeVisible();
});

test('motion tokens, reduced motion, and narrow / wide layouts stay stable', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const tokens = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return [style.getPropertyValue('--motion-fast').trim(), style.getPropertyValue('--motion-base').trim(), style.getPropertyValue('--ease-out').trim()];
  });
  expect(tokens).toEqual(['110ms', '180ms', 'cubic-bezier(.22,1,.36,1)']);
  await page.locator('.nav-item[data-tab="api"]').click();
  expect(await page.locator('#provider').evaluate((node) => parseFloat(getComputedStyle(node).transitionDuration))).toBeGreaterThan(0);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?tab=appearance');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: path.join(__dirname, '..', 'artifacts', 'home-wide.png'), fullPage: true });

  await page.setViewportSize({ width: 390, height: 720 });
  await page.goto('/?view=chat');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: path.join(__dirname, '..', 'artifacts', 'chat-narrow.png') });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.locator('.nav-item[data-tab="input"]').click();
  await page.locator('#record-shortcut').click();
  await page.keyboard.press('Control+Alt+Q');
  await expect(page.locator('.toast')).toBeVisible();
  const duration = await page.locator('.toast').evaluate((node) => parseFloat(getComputedStyle(node).animationDuration));
  expect(duration).toBeLessThanOrEqual(0.001);
  await page.screenshot({ path: path.join(__dirname, '..', 'artifacts', 'motion-reduced.png') });
  expect(errors).toEqual([]);
});

test('long streamed markdown keeps the complete rendering without horizontal overflow', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 720 });
  await page.goto('/?view=chat');
  const result = await page.evaluate(async () => {
    const { createMarkdownAppender, renderMarkdown } = await import('/src/markdown.js');
    const source = Array.from({ length: 120 }, (_, index) => `### 第 ${index + 1} 段\n\n包含 **重点**、\`代码\` 和[链接](https://example.com)。\n\n- 第一项\n- 第二项\n\n- 跨空行的列表项\n\n\`\`\`js\nconst value = ${index};\n\`\`\`\n`).join('\n');
    const node = document.createElement('div');
    node.className = 'message-content';
    document.querySelector('#messages').append(node);
    const append = createMarkdownAppender(node);
    for (let offset = 0; offset < source.length; offset += 720) {
      append(source.slice(0, offset));
      await new Promise(requestAnimationFrame);
    }
    append(source);
    const expected = document.createElement('div');
    expected.innerHTML = renderMarkdown(source);
    const matches = node.innerHTML === expected.innerHTML;
    const codeSource = `\`\`\`js\n${Array.from({ length: 400 }, (_, index) => `const value${index} = ${index};`).join('\n')}\n\`\`\``;
    node.replaceChildren();
    const appendCode = createMarkdownAppender(node);
    for (let offset = 0; offset < codeSource.length; offset += 900) {
      appendCode(codeSource.slice(0, offset));
      await new Promise(requestAnimationFrame);
    }
    appendCode(codeSource);
    expected.innerHTML = renderMarkdown(codeSource);
    const codeMatches = node.innerHTML === expected.innerHTML;
    const trickySource = '- item\n  ```\ncode\n\nparagraph\n```\n\nafter\n```\nreal code\n```\n';
    node.replaceChildren();
    const appendTricky = createMarkdownAppender(node);
    for (let offset = 0; offset < trickySource.length; offset += 3) {
      appendTricky(trickySource.slice(0, offset));
      await new Promise(requestAnimationFrame);
    }
    appendTricky(trickySource);
    expected.innerHTML = renderMarkdown(trickySource);
    const trickyMatches = node.innerHTML === expected.innerHTML;
    const cases = [
      '| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |',
      '- a\n  1. b\n  - c\n  2. d\n- e\n\nparagraph',
      '- a\n  continuation\n\n- b\n\ntext',
      '3. three\n4. four\n\n1. one',
    ];
    const caseMatches = [];
    for (const value of cases) {
      node.replaceChildren();
      const appendCase = createMarkdownAppender(node);
      for (let offset = 0; offset <= value.length; offset++) appendCase(value.slice(0, offset));
      expected.innerHTML = renderMarkdown(value);
      caseMatches.push(node.innerHTML === expected.innerHTML);
    }
    return {
      matches,
      codeMatches,
      trickyMatches,
      caseMatches,
      overflow: document.documentElement.scrollWidth > innerWidth,
      characters: source.length + codeSource.length + trickySource.length,
    };
  });
  expect(result.matches).toBe(true);
  expect(result.codeMatches).toBe(true);
  expect(result.trickyMatches).toBe(true);
  expect(result.caseMatches).toEqual([true, true, true, true]);
  expect(result.overflow).toBe(false);
  expect(result.characters).toBeGreaterThan(10000);
  expect(errors).toEqual([]);
});

test('animated hidden states remain usable when interrupted', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?view=chat');
  const state = await page.evaluate(async () => {
    const { toggleHidden } = await import('/src/motion.js');
    const node = document.createElement('div');
    node.hidden = true;
    document.body.append(node);
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    toggleHidden(node, false);
    await wait(20);
    toggleHidden(node, true);
    await wait(20);
    toggleHidden(node, false);
    await wait(260);
    return { hidden: node.hidden, pointerEvents: node.style.pointerEvents, ariaHidden: node.hasAttribute('aria-hidden') };
  });
  expect(state).toEqual({ hidden: false, pointerEvents: '', ariaHidden: false });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const reduced = await page.evaluate(async () => {
    const { toggleHidden } = await import('/src/motion.js');
    const node = document.createElement('div');
    node.hidden = true;
    document.body.append(node);
    toggleHidden(node, false);
    return node.hidden;
  });
  expect(reduced).toBe(false);
  expect(errors).toEqual([]);
});

test('motion helpers preserve centered geometry and feedback interruptions stay coherent', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/?view=chat');
  const result = await page.evaluate(async () => {
    const { animateIn, animateOut } = await import('/src/motion.js');
    const { flashButton, toast } = await import('/src/ui.js');
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const frame = () => new Promise(requestAnimationFrame);
    const centered = document.createElement('div');
    centered.style.cssText = 'position:fixed;left:50%;top:40%;transform:translateX(-50%);width:80px;height:30px';
    document.body.append(centered);
    const baseTransform = getComputedStyle(centered).transform;
    const enter = animateIn(centered, { duration: 300 });
    await frame(); await frame();
    const enterTransform = getComputedStyle(centered).transform;
    enter.cancel();
    const exit = animateOut(centered, { duration: 300 });
    await frame(); await frame();
    const exitTransform = getComputedStyle(centered).transform;
    exit.cancel();
    centered.remove();

    const button = document.createElement('button');
    button.textContent = '复制';
    document.body.append(button);
    flashButton(button, '已复制', 20);
    await wait(60);
    const feedbackDuringFade = button.querySelector('.button-feedback')?.isConnected === true;
    await wait(180);
    const feedbackRemoved = button.querySelector('.button-feedback') === null;
    button.remove();

    document.querySelector('.toast')?.remove();
    toast('停留检查', { duration: 120, action: { label: '撤销', run() {} } });
    const notice = document.querySelector('.toast');
    const action = notice.querySelector('.toast-action');
    notice.dispatchEvent(new MouseEvent('mouseenter'));
    action.focus();
    notice.dispatchEvent(new MouseEvent('mouseleave'));
    await wait(180);
    const remainedWhileFocused = notice.isConnected;
    action.blur();
    notice.dispatchEvent(new MouseEvent('mouseleave'));
    await wait(340);
    return {
      baseTransform,
      enterTransform,
      exitTransform,
      feedbackDuringFade,
      feedbackRemoved,
      remainedWhileFocused,
      removedAfterBlur: !notice.isConnected,
    };
  });
  expect(result.enterTransform).toBe(result.baseTransform);
  expect(result.exitTransform).toBe(result.baseTransform);
  expect(result.feedbackDuringFade).toBe(true);
  expect(result.feedbackRemoved).toBe(true);
  expect(result.remainedWhileFocused).toBe(true);
  expect(result.removedAfterBlur).toBe(true);
  expect(errors).toEqual([]);
});
