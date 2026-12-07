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
  // 保存成功后旧表单（含已提交密钥）随刷新销毁：不得重新捕获为草稿，提示不再 dirty。
  await expect(page.locator('#save-hint')).not.toHaveClass(/dirty/);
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
  // 有待发送截图时，不打字也可以直接发送，且用户气泡不显示多余空文字块；发完后空输入时发送键禁用
  await expect(page.getByRole('button', { name: '发送问题' })).toBeEnabled();
  await page.keyboard.press('Enter');
  await expect(page.locator('.message.user .message-figure')).toHaveCount(1);
  await expect(page.locator('.message.user .message-content')).toBeHidden();
  await expect(page.locator('.message.assistant')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '发送问题' })).toBeVisible();
  await expect(page.getByRole('button', { name: '发送问题' })).toBeDisabled();
  // Esc 可以收回正在生成的回答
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
// ==========================================================================
// Gemini App 升级回归：持久壳层、滑动指示器、思考态、回到底部、胶囊输入、
// FLIP、视觉矩阵、reduced-motion 与预览密钥白名单。
// ==========================================================================

const dragSelect = async (page, from = [190, 120], to = [880, 480]) => {
  await expect(page.locator('#capture-stage')).toBeVisible();
  await page.waitForFunction(() => {
    const image = document.querySelector('#screen-image');
    return image?.style.visibility !== 'hidden' && image.complete && image.naturalWidth > 0;
  });
  await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, { steps: 10 }); await page.mouse.up();
  await expect(page.locator('#annotation-canvas')).toBeVisible();
};

const rectsAligned = (page, indicatorSelector, targetSelector) => page.evaluate(([a, b]) => {
  const indicator = document.querySelector(a);
  const target = document.querySelector(b);
  if (!indicator || !target) return false;
  const i = indicator.getBoundingClientRect();
  const t = target.getBoundingClientRect();
  return Math.abs(i.left - t.left) < 2 && Math.abs(i.top - t.top) < 2 && Math.abs(i.width - t.width) < 2 && Math.abs(i.height - t.height) < 2;
}, [indicatorSelector, targetSelector]);

test('persistent shell keeps node identity, single bindings, drafts, recording cleanup and debounced prefs', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.evaluate(async () => {
    document.querySelector('.nav-dock').dataset.probe = 'dock';
    document.querySelector('.titlebar').dataset.probe = 'title';
    document.querySelector('.main-content').dataset.probe = 'main';
    const { bridge } = await import('/src/bridge.js');
    window.__closeCalls = 0; window.__captureCalls = 0; window.__recordingCalls = [];
    bridge.closeWindow = async () => { window.__closeCalls++; };
    bridge.startCapture = async () => { window.__captureCalls++; };
    bridge.setShortcutRecording = async (value) => { window.__recordingCalls.push(value); };
  });
  // 切页后持久节点身份不变，ARIA 正确
  await page.locator('.nav-item[data-tab="api"]').click();
  await expect(page.locator('#provider')).toBeVisible();
  await page.locator('.nav-item[data-tab="appearance"]').click();
  await expect(page.locator('#font-size')).toBeVisible();
  const identity = await page.evaluate(() => ({
    dock: document.querySelector('.nav-dock').dataset.probe,
    title: document.querySelector('.titlebar').dataset.probe,
    main: document.querySelector('.main-content').dataset.probe,
    navLabel: document.querySelector('.nav-dock nav').getAttribute('aria-label'),
    current: document.querySelector('.nav-item[aria-current="page"]').dataset.tab,
    workspace: document.querySelector('.workspace').getAttribute('aria-label'),
  }));
  expect(identity).toEqual({ dock: 'dock', title: 'title', main: 'main', navLabel: '主导航', current: 'appearance', workspace: '外观' });
  // 窗口控制与圈选委托只绑定一次：多次切页后单击仍只触发一次
  await page.locator('[data-close]').click();
  await page.locator('.nav-item[data-tab="home"]').click();
  await expect(page.locator('.experience-panel')).toBeVisible();
  await page.locator('[data-close]').click();
  await page.locator('[data-capture]').click();
  await page.locator('.nav-item[data-tab="input"]').click();
  await expect(page.locator('#record-shortcut')).toBeVisible();
  await page.locator('.nav-item[data-tab="home"]').click();
  await page.locator('[data-capture]').click();
  expect(await page.evaluate(() => ({ close: window.__closeCalls, capture: window.__captureCalls }))).toEqual({ close: 2, capture: 2 });
  // API 草稿切页不丢
  await page.locator('.nav-item[data-tab="api"]').click();
  await page.locator('#model').fill('draft-model-kept');
  await page.locator('.nav-item[data-tab="appearance"]').click();
  await page.locator('.nav-item[data-tab="api"]').click();
  await expect(page.locator('#model')).toHaveValue('draft-model-kept');
  await expect(page.locator('#save-hint')).toHaveText('有未保存的修改');
  // 提示词防抖保存不因节点移除失效：输入后立刻切页也要落盘
  await page.locator('#system-prompt').fill('切页也要保存的提示词');
  await page.locator('.nav-item[data-tab="appearance"]').click();
  await page.waitForFunction(() => (sessionStorage.getItem('quanwen-preview-settings') || '').includes('切页也要保存的提示词'));
  // 录制中切页：立即关闭录制，回来后按钮不在录制态
  await page.locator('.nav-item[data-tab="input"]').click();
  await page.locator('#record-shortcut').click();
  await expect(page.locator('#record-shortcut')).toHaveClass(/recording/);
  await page.locator('.nav-item[data-tab="home"]').click();
  await expect.poll(() => page.evaluate(() => window.__recordingCalls.join(','))).toBe('true,false');
  await page.locator('.nav-item[data-tab="input"]').click();
  await expect(page.locator('#record-shortcut')).not.toHaveClass(/recording/);
  await expect(page.locator('#record-shortcut')).toContainText('修改');
  expect(errors).toEqual([]);
});

test('nav and segmented indicators slide, interrupt cleanly and stay aligned across resize and reduced motion', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  await expect(page.locator('.nav-indicator')).toHaveAttribute('aria-hidden', 'true');
  await expect.poll(() => rectsAligned(page, '.nav-indicator', '.nav-item[data-tab="home"]')).toBe(true);
  // 快速连续切换：指示器最终对齐最后一个激活项
  await page.locator('.nav-item[data-tab="api"]').click();
  await page.locator('.nav-item[data-tab="input"]').click();
  await page.locator('.nav-item[data-tab="appearance"]').click();
  await expect(page.locator('#font-size')).toBeVisible();
  await expect.poll(() => rectsAligned(page, '.nav-indicator', '.nav-item[data-tab="appearance"]')).toBe(true);
  // 主题分段控制器滑块
  await expect(page.locator('.segmented-indicator')).toHaveCount(1);
  await expect(page.locator('.segmented-indicator')).toHaveAttribute('aria-hidden', 'true');
  await expect.poll(() => rectsAligned(page, '.segmented-indicator', '.theme-choice[aria-pressed="true"]')).toBe(true);
  await page.getByRole('button', { name: '深色', exact: true }).click();
  await expect.poll(() => rectsAligned(page, '.segmented-indicator', '.theme-choice[data-theme-choice="dark"]')).toBe(true);
  // 快捷方式页 radio 分段滑块
  await page.locator('.nav-item[data-tab="input"]').click();
  await expect(page.locator('#record-shortcut')).toBeVisible();
  await expect(page.locator('.segmented-indicator')).toHaveCount(2);
  await page.locator('input[name="keyboardMode"][value="hold"]').check();
  await expect.poll(() => rectsAligned(page, '.segmented .segmented-indicator', 'input[name="keyboardMode"][value="hold"] + span')).toBe(true);
  // 390px 折叠栏：resize 后指示器重定位
  await page.setViewportSize({ width: 390, height: 720 });
  await expect.poll(() => rectsAligned(page, '.nav-indicator', '.nav-item.active')).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // reduced-motion：直接落终态，没有运行中的 WAAPI
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.nav-item[data-tab="api"]').click();
  await expect(page.locator('#provider')).toBeVisible();
  const reduced = await page.evaluate(() => ({
    running: document.querySelector('.nav-indicator').getAnimations().length,
  }));
  expect(reduced.running).toBe(0);
  expect(await rectsAligned(page, '.nav-indicator', '.nav-item[data-tab="api"]')).toBe(true);
  expect(errors).toEqual([]);
});

test('thinking shimmer precedes the first token, then yields to streamed markdown with focusable copy', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: '开始圈选', exact: true }).click();
  await dragSelect(page);
  // 同步提交并立即采样：首帧 rAF 之前正文必须为空，思考态可见
  const initial = await page.evaluate(() => {
    const input = document.querySelector('#question');
    input.value = '思考态检查';
    document.querySelector('#chat-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const thinking = document.querySelector('.message.assistant.streaming .thinking-state');
    const content = document.querySelector('.message.assistant.streaming .message-content');
    const copy = document.querySelector('.message.assistant.streaming .copy-answer');
    return {
      present: Boolean(thinking),
      ariaHidden: thinking?.getAttribute('aria-hidden'),
      bars: thinking ? thinking.querySelectorAll('.thinking-bars i').length : 0,
      shimmer: thinking ? getComputedStyle(thinking.querySelector('.thinking-bars i')).animationName : '',
      sparkSpin: thinking ? getComputedStyle(thinking.querySelector('.thinking-spark .icon')).animationName : '',
      contentEmpty: content ? content.textContent === '' : false,
      copyTabIndex: copy ? copy.tabIndex : null,
    };
  });
  expect(initial.present).toBe(true);
  expect(initial.ariaHidden).toBe('true');
  expect(initial.bars).toBe(3);
  expect(initial.shimmer).toBe('shimmer');
  expect(initial.sparkSpin).toBe('spin');
  expect(initial.contentEmpty).toBe(true);
  expect(initial.copyTabIndex).toBe(-1);
  // 首字到达：思考态移除，Markdown 正文流式渲染
  await expect(page.locator('.message.assistant .message-content')).toContainText('这是圈问');
  await expect(page.locator('.thinking-state')).toHaveCount(0);
  await expect(page.locator('.message.assistant .message-content strong')).toHaveText('不会调用真实 API');
  // 完成后复制可见且可聚焦，且回答光晕退出
  await expect(page.getByRole('button', { name: '发送问题' })).toBeVisible();
  await expect(page.locator('.chat-window')).not.toHaveClass(/is-answering/);
  const copy = page.locator('.message.assistant .copy-answer').last();
  await expect(copy).toBeVisible();
  await expect.poll(() => copy.evaluate((node) => node.tabIndex)).toBe(0);
  // 停止后发送按钮恢复，光晕也立刻退出
  await page.locator('#question').fill('再来一次');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '停止回答' })).toBeVisible();
  await expect(page.locator('.chat-window')).toHaveClass(/is-answering/);
  await page.getByRole('button', { name: '停止回答' }).click();
  await expect(page.getByRole('button', { name: '发送问题' })).toBeVisible();
  await expect(page.locator('.chat-window')).not.toHaveClass(/is-answering/);
  expect(errors).toEqual([]);
});

test('back-to-bottom appears only when reading up, never yanks during streaming, and honors reduced motion', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/?view=chat');
  await page.evaluate(() => {
    const messages = [];
    for (let i = 0; i < 14; i++) {
      messages.push({ role: 'user', content: `第 ${i + 1} 个问题：这段内容用来把对话撑长，方便测试上翻阅读与回到底部按钮的行为。` });
      messages.push({ role: 'assistant', content: `第 ${i + 1} 个回答：保持提问，比急着找到答案更重要。\n\n- 第一点\n- 第二点\n- 第三点` });
    }
    sessionStorage.setItem('quanwen-preview-messages', JSON.stringify(messages));
  });
  await page.reload();
  await expect(page.locator('.message')).toHaveCount(28);
  const scroller = page.locator('#chat-scroll');
  await expect(page.locator('#back-to-bottom')).toBeHidden();
  await expect(page.locator('#back-to-bottom')).toHaveAttribute('aria-controls', 'chat-scroll');
  // 用户上翻：按钮出现
  await scroller.hover();
  await page.mouse.wheel(0, -600);
  await expect(page.locator('#back-to-bottom')).toBeVisible();
  // 流式期间上翻不被拽回
  await page.locator('#question').fill('流式期间上翻');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '停止回答' })).toBeVisible();
  await scroller.hover();
  await page.mouse.wheel(0, -900);
  await expect(page.locator('#back-to-bottom')).toBeVisible();
  const before = await scroller.evaluate((node) => node.scrollTop);
  await page.waitForTimeout(350);
  const after = await scroller.evaluate((node) => node.scrollTop);
  // 滚轮惯性可能继续向上滑，但流式输出绝不能把视图向下拽回底部
  expect(after).toBeLessThanOrEqual(before + 8);
  expect(await scroller.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeGreaterThan(100);
  // 点击回到底部：平滑到底、按钮隐藏、焦点回输入框
  await page.locator('#back-to-bottom').click();
  await expect(page.locator('#back-to-bottom')).toBeHidden();
  await expect.poll(() => scroller.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(4);
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('question');
  await expect(page.getByRole('button', { name: '发送问题' })).toBeVisible({ timeout: 15000 });
  // 近底小幅上翻：仍视为跟随，按钮不出现
  await scroller.hover();
  await page.mouse.wheel(0, -20);
  await page.waitForTimeout(180);
  await expect(page.locator('#back-to-bottom')).toBeHidden();
  // reduced-motion：瞬时到底
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await scroller.hover();
  await page.mouse.wheel(0, -600);
  await expect(page.locator('#back-to-bottom')).toBeVisible();
  await page.locator('#back-to-bottom').click();
  expect(await scroller.evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(4);
  await expect(page.locator('#back-to-bottom')).toBeHidden();
  expect(errors).toEqual([]);
});

test('capsule composer glow, autogrow cap, send/stop cross-fade and toolbar toggle races', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?view=chat');
  const glow = page.locator('.composer-glow');
  await expect(glow).toHaveAttribute('aria-hidden', 'true');
  // 聊天页加载后可能自动聚焦输入框：先失焦，确认光晕随焦点呼吸而不是常亮。
  await page.evaluate(() => document.activeElement?.blur());
  await expect.poll(() => glow.evaluate((node) => parseFloat(getComputedStyle(node).opacity))).toBe(0);
  await page.locator('#question').focus();
  await expect.poll(() => glow.evaluate((node) => parseFloat(getComputedStyle(node).opacity))).toBe(1);
  // 多行自动增高，上限 160px
  await page.locator('#question').fill('很多行\n'.repeat(40));
  await expect.poll(() => page.locator('#question').evaluate((node) => node.getBoundingClientRect().height)).toBeGreaterThan(60);
  expect(await page.locator('#question').evaluate((node) => node.getBoundingClientRect().height)).toBeLessThanOrEqual(161);
  await page.locator('#question').fill('');
  const send = page.locator('#send-message');
  await expect(send).toBeDisabled();
  await expect(send).toHaveAttribute('aria-label', '发送问题');
  // 发送/停止：圆形胶囊、图标交叉渐变与 ARIA 切换
  await page.goto('/');
  await page.getByRole('button', { name: '开始圈选', exact: true }).click();
  await dragSelect(page);
  await page.locator('#question').fill('胶囊输入检查');
  await page.keyboard.press('Enter');
  await expect(send).toHaveAttribute('aria-label', '停止回答');
  await expect(send).toHaveClass(/is-stopping/);
  await expect.poll(() => send.locator('.send-icon-stop').evaluate((node) => parseFloat(getComputedStyle(node).opacity))).toBe(1);
  await expect.poll(() => send.locator('.send-icon-send').evaluate((node) => parseFloat(getComputedStyle(node).opacity))).toBe(0);
  await send.click();
  await expect(send).toHaveAttribute('aria-label', '发送问题');
  await expect.poll(() => send.locator('.send-icon-send').evaluate((node) => parseFloat(getComputedStyle(node).opacity))).toBe(1);
  // 工具条快速显隐竞态：清空后立刻撤销，最终状态一致可用
  await expect(page.locator('#composer-tools')).toBeVisible();
  await page.getByRole('button', { name: '清空对话' }).click();
  await page.locator('.toast').getByRole('button', { name: '撤销' }).click();
  await expect(page.locator('#composer-tools')).toBeVisible();
  await expect(page.locator('#composer-tools')).not.toHaveAttribute('aria-hidden', 'true');
  expect(await page.locator('#composer-tools').evaluate((node) => node.style.pointerEvents)).toBe('');
  await expect(page.locator('#append-captures')).toBeVisible();
  expect(errors).toEqual([]);
});

test('figure FLIP keeps ARIA through rapid interruptions and reduced motion; annotation tools stay exclusive', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  await page.getByRole('button', { name: '开始圈选', exact: true }).click();
  await dragSelect(page);
  await page.locator('#question').fill('放大收起检查');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '发送问题' })).toBeVisible({ timeout: 15000 });
  const figure = page.locator('.message-figure').first();
  await expect(figure).toHaveAttribute('aria-expanded', 'false');
  // 同步点击并采样：FLIP 动画以 motion-flip 为 ID，可被二次点击中断
  const opened = await figure.evaluate((node) => {
    node.click();
    return { expanded: node.getAttribute('aria-expanded'), label: node.getAttribute('aria-label'), ids: node.getAnimations().map((a) => a.id) };
  });
  expect(opened.expanded).toBe('true');
  expect(opened.label).toContain('收起');
  expect(opened.ids).toContain('motion-flip');
  // 等展开动画进入中段再二次点击：视觉尺寸已明显不同于收起态，FLIP 必须从中断处继续。
  //（若紧挨着首次点击就再点，视觉状态还等于目标态，不产生动画才是正确行为。）
  await page.waitForTimeout(120);
  const closed = await figure.evaluate((node) => {
    node.click();
    return { expanded: node.getAttribute('aria-expanded'), label: node.getAttribute('aria-label'), ids: node.getAnimations().map((a) => a.id) };
  });
  expect(closed.expanded).toBe('false');
  expect(closed.label).toContain('放大');
  expect(closed.ids).toContain('motion-flip');
  await expect.poll(() => figure.evaluate((node) => node.getAnimations().filter((a) => a.id === 'motion-flip').length)).toBe(0);
  // reduced-motion：只切换状态，不产生 FLIP 动画
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const reduced = await figure.evaluate((node) => {
    node.click();
    return { expanded: node.getAttribute('aria-expanded'), ids: node.getAnimations().map((a) => a.id) };
  });
  expect(reduced.expanded).toBe('true');
  expect(reduced.ids).not.toContain('motion-flip');
  // 标注工具 ARIA 互斥
  await page.getByRole('button', { name: '再圈一张' }).click();
  await dragSelect(page, [220, 160], [760, 470]);
  const pen = page.getByRole('button', { name: '画笔', exact: true });
  const arrow = page.getByRole('button', { name: '箭头', exact: true });
  await pen.click();
  await expect(pen).toHaveAttribute('aria-pressed', 'true');
  await arrow.click();
  await expect(pen).toHaveAttribute('aria-pressed', 'false');
  await expect(arrow).toHaveAttribute('aria-pressed', 'true');
  await arrow.click();
  await expect(arrow).toHaveAttribute('aria-pressed', 'false');
  expect(errors).toEqual([]);
});

test('visual matrix: 390/1440, 20/22px, light/dark stay overflow-free with stable screenshots', async ({ page }) => {
  test.setTimeout(180000);
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const artifacts = path.join(__dirname, '..', 'artifacts');
  const markers = { home: '.experience-panel', api: '#provider', input: '#record-shortcut', appearance: '#font-size' };
  for (const [width, height] of [[390, 720], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    for (const fontSize of [20, 22]) {
      for (const theme of ['light', 'dark']) {
        await page.goto('/');
        await page.evaluate(([size, mode]) => {
          sessionStorage.setItem('quanwen-preview-settings', JSON.stringify({ fontSize: size, theme: mode }));
        }, [fontSize, theme]);
        await page.reload();
        for (const tab of ['home', 'api', 'input', 'appearance']) {
          await page.locator(`.nav-item[data-tab="${tab}"]`).click();
          await page.waitForSelector(markers[tab]);
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        }
        await page.locator('.nav-item[data-tab="home"]').click();
        await page.waitForSelector(markers.home);
        await page.screenshot({ path: path.join(artifacts, `matrix-home-${width}-${fontSize}-${theme}.png`), fullPage: true });
        // 长多图对话
        await page.goto('/?view=chat');
        await page.evaluate(() => {
          const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 180;
          const ctx = canvas.getContext('2d'); ctx.fillStyle = '#4285F4'; ctx.fillRect(0, 0, 320, 180);
          ctx.fillStyle = '#FFFFFF'; ctx.font = '20px sans-serif'; ctx.fillText('截图示例', 40, 90);
          const url = canvas.toDataURL('image/png');
          const messages = [];
          for (let i = 0; i < 6; i++) {
            messages.push({ role: 'user', content: [{ type: 'text', text: `第 ${i + 1} 张截图是什么？` }, { type: 'image_url', image_url: { url } }] });
            messages.push({ role: 'assistant', content: `第 ${i + 1} 个回答：**保持提问**，比急着找到答案更重要。\n\n- 第一点\n- 第二点` });
          }
          sessionStorage.setItem('quanwen-preview-messages', JSON.stringify(messages));
        });
        await page.reload();
        await expect(page.locator('.message-figure')).toHaveCount(6);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        // 回到底部按钮不越界、不遮输入框；工具栏不越界
        await page.locator('#chat-scroll').hover();
        await page.mouse.wheel(0, -500);
        await expect(page.locator('#back-to-bottom')).toBeVisible();
        const geometry = await page.evaluate(() => {
          const button = document.querySelector('#back-to-bottom').getBoundingClientRect();
          const form = document.querySelector('#chat-form').getBoundingClientRect();
          const toolbar = document.querySelector('.chat-toolbar').getBoundingClientRect();
          return {
            buttonInside: button.left >= 0 && button.right <= innerWidth,
            buttonAboveForm: button.bottom <= form.top,
            toolbarInside: toolbar.left >= 0 && toolbar.right <= innerWidth + 1,
            formInside: form.left >= 0 && form.right <= innerWidth,
          };
        });
        expect(geometry).toEqual({ buttonInside: true, buttonAboveForm: true, toolbarInside: true, formInside: true });
        await page.screenshot({ path: path.join(artifacts, `matrix-chat-${width}-${fontSize}-${theme}.png`) });
        // 清掉对话，避免影响下一轮
        await page.evaluate(() => sessionStorage.removeItem('quanwen-preview-messages'));
      }
    }
  }
  expect(errors).toEqual([]);
});

test('reduced motion neutralizes new components and the collapsed sidebar keeps accessible names', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 720 });
  await page.goto('/');
  // 折叠态导航按钮有可访问名称
  const names = await page.locator('.nav-item').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
  expect(names).toEqual(['开始使用', '模型与 API', '快捷方式', '外观']);
  await page.locator('.nav-item[data-tab="input"]').click();
  await expect(page.locator('#record-shortcut')).toBeVisible();
  const durations = await page.evaluate(() => Array.from(document.querySelectorAll('.nav-indicator, .segmented-indicator'))
    .map((node) => parseFloat(getComputedStyle(node).animationDuration) || 0));
  expect(durations.length).toBeGreaterThan(0);
  for (const value of durations) expect(value).toBeLessThanOrEqual(0.001);
  // 思考态动画在 reduced-motion 下时长归零
  await page.goto('/');
  await page.getByRole('button', { name: '开始圈选', exact: true }).click();
  await dragSelect(page, [60, 90], [330, 420]);
  const thinking = await page.evaluate(() => {
    const input = document.querySelector('#question');
    input.value = '减少动效思考态';
    document.querySelector('#chat-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const state = document.querySelector('.thinking-state');
    const durations = [
      getComputedStyle(state.querySelector('.thinking-bars i')).animationDuration,
      getComputedStyle(state.querySelector('.thinking-spark')).animationDuration,
      getComputedStyle(state.querySelector('.thinking-spark .icon')).animationDuration,
    ].map((value) => parseFloat(value) || 0);
    const hiddenTools = document.querySelector('#composer-tools');
    const backButton = document.querySelector('#back-to-bottom');
    return { durations, toolsHidden: hiddenTools.hidden, backHidden: backButton.hidden, toolsUnfocusable: hiddenTools.offsetParent === null };
  });
  for (const value of thinking.durations) expect(value).toBeLessThanOrEqual(0.001);
  expect(thinking.toolsHidden).toBe(true);
  expect(thinking.backHidden).toBe(true);
  expect(thinking.toolsUnfocusable).toBe(true);
  await expect(page.locator('.message.assistant .message-content')).toContainText('这是圈问');
  await expect(page.locator('.thinking-state')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('legacy polluted preview settings are sanitized on load and never written back', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  const { providers } = require('../src/providers.json');
  const qwen = providers.find((item) => item.id === 'qwen');
  await page.goto('/');
  await page.evaluate((preset) => {
    sessionStorage.setItem('quanwen-preview-settings', JSON.stringify({
      provider: 'qwen', protocol: preset.protocol, baseUrl: preset.baseUrl, model: preset.model,
      hasKey: true, apiKey: 'legacy-plain-secret', encryptedKey: 'legacy-cipher-secret', token: 'legacy-token-secret',
      fontSize: 18, theme: 'dark',
    }));
  }, qwen);
  await page.reload();
  // 加载阶段立即清洗：任何保存发生之前，storage 里就不允许再残留污染字段。
  const storedOnLoad = await page.evaluate(() => sessionStorage.getItem('quanwen-preview-settings'));
  expect(storedOnLoad).not.toMatch(/legacy-plain-secret|legacy-cipher-secret|legacy-token-secret|apiKey|encryptedKey|token/);
  expect(JSON.parse(storedOnLoad).hasKey).toBe(true);
  // 加载后内存态不含敏感字段
  const loaded = await page.evaluate(async () => {
    const { bridge } = await import('/src/bridge.js');
    const settings = await bridge.getSettings();
    return { apiKey: settings.apiKey, encryptedKey: settings.encryptedKey, token: settings.token, hasKey: settings.hasKey, fontSize: settings.fontSize };
  });
  expect(loaded.apiKey).toBeUndefined();
  expect(loaded.encryptedKey).toBeUndefined();
  expect(loaded.token).toBeUndefined();
  expect(loaded.hasKey).toBe(true);
  expect(loaded.fontSize).toBe(18);
  // 保存外观：持久化前白名单清洗，历史污染字段被清除
  await page.locator('.nav-item[data-tab="appearance"]').click();
  await page.getByRole('button', { name: '深色', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const afterAppearance = await page.evaluate(() => sessionStorage.getItem('quanwen-preview-settings'));
  expect(afterAppearance).not.toMatch(/legacy-plain-secret|legacy-cipher-secret|legacy-token-secret|apiKey|encryptedKey/);
  // 保存 API：同样不写回敏感字段
  await page.locator('.nav-item[data-tab="api"]').click();
  await page.locator('#model').fill('qwen-vl-plus-latest');
  await page.getByRole('button', { name: '保存配置' }).click();
  await expect(page.locator('.toast')).toContainText('预览设置已更新');
  const afterApi = await page.evaluate(() => sessionStorage.getItem('quanwen-preview-settings'));
  expect(afterApi).not.toMatch(/legacy-plain-secret|legacy-cipher-secret|legacy-token-secret|apiKey|encryptedKey/);
  expect(JSON.parse(afterApi).model).toBe('qwen-vl-plus-latest');
  expect(errors).toEqual([]);
});

test('api save race: edits during an in-flight save survive as draft while the submitted key is discarded', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?tab=api');
  await page.locator('#base-url').fill('http://127.0.0.1:7777/v1');
  await page.locator('#model').fill('vision-race');
  await page.locator('#api-key').fill('race-secret-do-not-keep');
  // 给保存加一道闸：第一次调用挂起，等我们在“保存中”完成编辑后再放行；后续调用走原逻辑。
  await page.evaluate(async () => {
    const { bridge } = await import('/src/bridge.js');
    const original = bridge.saveSettings;
    let gated = false;
    window.__releaseSave = null;
    bridge.saveSettings = (input) => {
      if (gated) return original(input);
      gated = true;
      return new Promise((resolve, reject) => { window.__releaseSave = () => original(input).then(resolve, reject); });
    };
  });
  await page.getByRole('button', { name: '保存配置' }).click();
  await expect(page.locator('#settings-form [type="submit"]')).toHaveAttribute('aria-busy', 'true');
  // 保存仍在途：继续编辑模型名（新编辑必须保留为草稿）
  await page.locator('#model').fill('vision-race-edited');
  await page.evaluate(() => window.__releaseSave());
  await expect(page.locator('.toast')).toContainText('预览设置已更新');
  await expect(page.locator('#model')).toHaveValue('vision-race-edited');
  // 已提交的旧密钥不得重新捕获回草稿；相对已保存配置仍有差异，提示保持 dirty。
  await expect(page.locator('#api-key')).toHaveValue('');
  await expect(page.locator('#save-hint')).toHaveClass(/dirty/);
  const stored = await page.evaluate(() => sessionStorage.getItem('quanwen-preview-settings'));
  expect(stored).not.toContain('race-secret-do-not-keep');
  expect(JSON.parse(stored).model).toBe('vision-race');
  // 再次保存草稿：新模型生效，同源留空密钥保持不变，提示回到非 dirty。
  await page.getByRole('button', { name: '保存配置' }).click();
  await expect(page.locator('.toast')).toContainText('预览设置已更新');
  await expect(page.locator('#api-key')).toHaveValue('');
  await expect(page.locator('#save-hint')).not.toHaveClass(/dirty/);
  const storedAgain = await page.evaluate(() => sessionStorage.getItem('quanwen-preview-settings'));
  expect(JSON.parse(storedAgain).model).toBe('vision-race-edited');
  expect(JSON.parse(storedAgain).hasKey).toBe(true);
  expect(storedAgain).not.toContain('race-secret-do-not-keep');
  expect(errors).toEqual([]);
});

test('protocol select labels stay fully readable at 390px with 20-22px font', async ({ page }) => {
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  const { protocols } = require('../src/providers.json');
  await page.setViewportSize({ width: 390, height: 720 });
  for (const fontSize of [20, 22]) {
    await page.goto('/?tab=api');
    await page.evaluate((size) => sessionStorage.setItem('quanwen-preview-settings', JSON.stringify({ fontSize: size })), fontSize);
    await page.reload();
    await expect(page.locator('#protocol')).toBeVisible();
    // option value 与完整 hint 契约不变
    const values = await page.locator('#protocol option').evaluateAll((nodes) => nodes.map((node) => node.value));
    expect(values).toEqual(protocols.map((item) => item.id));
    for (const protocol of protocols) {
      await page.locator('#protocol').selectOption(protocol.id);
      await expect(page.locator('#protocol')).toHaveValue(protocol.id);
      await expect(page.locator('#protocol-hint')).toHaveText(protocol.hint);
      // 当前选中项文字必须完整放得下（按实际渲染字体测量，预留内边距与下拉箭头）
      const fit = await page.evaluate(() => {
        const select = document.querySelector('#protocol');
        const style = getComputedStyle(select);
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const text = select.selectedOptions[0].textContent;
        return { text, width: ctx.measureText(text).width, available: select.clientWidth - 36 };
      });
      expect(fit.width).toBeLessThanOrEqual(fit.available);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  expect(errors).toEqual([]);
});