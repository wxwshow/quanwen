'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { normalizeConfig, getChatEndpoint, getRequestEndpoint, validateMessages, streamChat } = require('../electron/api.cjs');
const { protocols, providers } = require('../src/providers.json');

const KEY = 'sk-local-test-secret-123456';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5xkAAAAASUVORK5CYII=';
const image = (url = PNG) => ({ type: 'image_url', image_url: { url } });
const user = (content = '请解释这张截图。') => ({ role: 'user', content });
const delta = (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
const completion = (content) => JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] });

async function localServer(t, handler) {
  const errors = [];
  const server = http.createServer((req, res) => {
    // Ephemeral ports may be reused before fetch evicts a closed keep-alive socket.
    res.setHeader('Connection', 'close');
    Promise.resolve().then(() => handler(req, res)).catch((error) => {
      errors.push(error);
      res.destroy();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
    assert.deepEqual(errors, []);
  });
  return `http://127.0.0.1:${server.address().port}`;
}

function request(baseUrl, extra = {}) {
  return streamChat({ config: { baseUrl, model: 'vision-local' }, apiKey: KEY, messages: [user()], ...extra });
}

async function responseServer(t, contentType, body, status = 200) {
  return localServer(t, async (req, res) => {
    // 先读完请求体再回复。否则服务器回完就关连接，客户端还在上传请求体时会收到 RST，
    // 高负载下（例如和 UI 测试并行）就会偶发变成"网络失败"而不是预期的 API 错误。
    for await (const _chunk of req);
    if (contentType) res.setHeader('Content-Type', contentType);
    res.writeHead(status);
    res.end(body);
  });
}

async function rejectsSafely(promise, pattern) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, pattern);
    assert.doesNotMatch(`${error.message}\n${error.stack}`, new RegExp(KEY));
    assert.equal(error.cause, undefined);
    return true;
  });
}

test('normalizeConfig trims and returns only four supported fields with backward-compatible defaults', () => {
  const input = { baseUrl: '  HTTPS://EXAMPLE.COM:443/custom/v2///  ', model: '  vision-model  ', apiKey: KEY, extra: true };
  assert.deepEqual(normalizeConfig(input), {
    baseUrl: 'https://example.com/custom/v2', model: 'vision-model', protocol: 'openai', provider: 'custom',
  });
  assert.equal(input.model, '  vision-model  ');
  assert.deepEqual(normalizeConfig({ baseUrl: 'https://example.com', model: 'x'.repeat(128) }), {
    baseUrl: 'https://example.com', model: 'x'.repeat(128), protocol: 'openai', provider: 'custom',
  });
});

test('normalizeConfig accepts only the three explicit local HTTP hostnames', () => {
  for (const baseUrl of ['http://localhost:1234/v1', 'http://127.0.0.1:8080/v2', 'http://[::1]:1234/api', 'http://LOCALHOST/']) {
    assert.ok(normalizeConfig({ baseUrl, model: 'test' }).baseUrl.startsWith('http://'));
  }
  for (const baseUrl of ['http://example.com/v1', 'http://192.168.1.2/v1', 'http://0.0.0.0', 'http://127.0.0.2',
    'http://localhost.evil.test', 'http://localhost.', 'http://127.1', 'http://2130706433', 'http://0x7f000001',
    'http://[::ffff:127.0.0.1]']) {
    assert.throws(() => normalizeConfig({ baseUrl, model: 'test' }), /HTTPS/);
  }
});

test('normalizeConfig rejects invalid schemes, credentials, URL components and control characters', () => {
  for (const baseUrl of [null, 42, '', ' ', 'example.com/v1', '//example.com', 'https:example.com',
    'file:///tmp/api', 'ftp://example.com', 'javascript:alert(1)', 'https://', 'https://[::1',
    'https://example.com:99999', 'https://user:password@example.com/v1', 'https://user@example.com',
    'https://@example.com', 'https://example.com?key=x', 'https://example.com?',
    'https://example.com#fragment', 'https://example.com#', 'https://example.com/\r\nv1',
    '\nhttps://example.com', 'https://example.com\r', 'https://exa\tmple.com',
    'https://example.com/has space', 'https://example.com\u0000', 'https://example.com\\v1']) {
    assert.throws(() => normalizeConfig({ baseUrl, model: 'test' }), { name: 'Error' }, String(baseUrl));
  }
});

test('normalizeConfig rejects invalid objects and model names', () => {
  for (const input of [undefined, null, [], 'config', 42, {}]) assert.throws(() => normalizeConfig(input));
  for (const model of [null, undefined, 12, '', ' \t ', 'x'.repeat(129), 'hello\nworld', 'hello\rworld', '\nhello', 'hello\r']) {
    assert.throws(() => normalizeConfig({ baseUrl: 'https://example.com/v1', model }));
  }
});

test('getChatEndpoint respects caller-supplied version and existing endpoint', () => {
  const cases = [
    ['https://example.com', 'https://example.com/chat/completions'],
    ['https://example.com/v1/', 'https://example.com/v1/chat/completions'],
    ['https://example.com/custom/v2///', 'https://example.com/custom/v2/chat/completions'],
    [' https://example.com/chat/completions/ ', 'https://example.com/chat/completions'],
    ['https://example.com/v9/chat/completions', 'https://example.com/v9/chat/completions'],
    ['http://[::1]:8080/v1', 'http://[::1]:8080/v1/chat/completions'],
  ];
  for (const [input, expected] of cases) assert.equal(getChatEndpoint(input), expected);
  assert.throws(() => getChatEndpoint('https://example.com/v1?apiKey=secret'));
  assert.throws(() => getChatEndpoint('http://example.com/v1'));
});

test('validateMessages clones supported payloads and strips every extra field', () => {
  const input = [
    { role: 'user', content: '保留空白\n  hello  ', name: 'user', apiKey: KEY },
    { role: 'assistant', content: '你好', tool_calls: [], extra: true },
    { role: 'user', content: [
      { type: 'text', text: 'what is this?', extra: KEY },
      { type: 'image_url', image_url: { url: PNG, detail: 'high', apiKey: KEY }, ignored: true },
    ], ignored: true },
  ];
  const before = structuredClone(input);
  const result = validateMessages(input);
  assert.deepEqual(result, [
    user('保留空白\n  hello  '),
    { role: 'assistant', content: '你好' },
    user([{ type: 'text', text: 'what is this?' }, image()]),
  ]);
  assert.deepEqual(input, before);
  assert.notEqual(result, input);
  assert.notEqual(result[2], input[2]);
  assert.notEqual(result[2].content, input[2].content);
  assert.notEqual(result[2].content[1].image_url, input[2].content[1].image_url);
});

test('validateMessages enforces message count, roles and content shapes', () => {
  assert.equal(validateMessages(Array.from({ length: 40 }, () => user('x'))).length, 40);
  for (const input of [null, {}, [], 'hello', new Array(1), Array.from({ length: 41 }, () => user()),
    [null], [{}], [{ role: 'system', content: 'x' }], [{ role: 'developer', content: 'x' }],
    [{ role: 'tool', content: 'x' }], [{ role: 'User', content: 'x' }],
    [user(null)], [user(12)], [user({ text: 'x' })], [user([])], [user(new Array(1))],
    [{ role: 'assistant', content: [{ type: 'text', text: 'x' }] }],
    [user([null])], [user([{ type: 'audio', text: 'x' }])], [user([{ type: 'text', text: 4 }])],
    [user([{ type: 'text' }])], [user([{ type: 'image_url', image_url: PNG }])]]) {
    assert.throws(() => validateMessages(input));
  }
});

test('validateMessages enforces per-text and aggregate limits without trimming content', () => {
  assert.equal(validateMessages([user('x'.repeat(16000))])[0].content.length, 16000);
  assert.equal(validateMessages([user('😀'.repeat(8000))])[0].content.length, 16000);
  assert.deepEqual(validateMessages([user('')]), [user('')]);
  assert.equal(validateMessages(Array.from({ length: 5 }, () => user('x'.repeat(16000)))).length, 5);
  assert.throws(() => validateMessages([user('x'.repeat(16001))]), /16000/);
  assert.throws(() => validateMessages([user([{ type: 'text', text: 'x'.repeat(16001) }])]), /16000/);
  assert.throws(() => validateMessages([...Array.from({ length: 5 }, () => user('x'.repeat(16000))), user('x')]), /80000/);
  assert.throws(() => validateMessages([
    { role: 'assistant', content: 'a'.repeat(16000) },
    user(Array.from({ length: 4 }, () => ({ type: 'text', text: 'b'.repeat(16000) }))), user('x'),
  ]), /80000/);
});

test('validateMessages enforces the global image count and PNG data URL format', () => {
  assert.equal(validateMessages([user([image(), image()]), user([image(), image()])]).length, 2);
  assert.throws(() => validateMessages([user([image(), image()]), user([image(), image(), image()])]), /4/);
  for (const url of [undefined, null, 42, 'https://example.com/image.png', 'file:///image.png',
    PNG.replace('image/png', 'image/gif'), PNG.replace('image/png', 'image/svg+xml'), PNG.replace(';base64', ';charset=utf-8;base64'),
    'data:image/png;base64,', 'data:image/png;base64,A', 'data:image/png;base64,AAA',
    'data:image/png;base64,A===', 'data:image/png;base64,AA=A', 'data:image/png;base64,====',
    'data:image/png;base64,AA==AAAA', 'data:image/png;base64,AA-_', 'data:image/png;base64,AA!!',
    'data:image/png;base64,AA==\n', 'data:image/png;base64,AA A',
    'data:image/png;base64,AB==', 'data:image/png;base64,AAB=']) {
    assert.throws(() => validateMessages([user([{ type: 'image_url', image_url: { url } }])]), String(url));
  }
  for (const encoded of ['AA==', 'AAA=', 'AAAA', '////', '++++']) {
    assert.equal(validateMessages([user([image(`data:image/png;base64,${encoded}`)])]).length, 1);
  }
});

test('validateMessages measures 12 MiB against the entire image string', () => {
  const prefix = 'data:image/png;base64,';
  const length = Math.floor((12 * 1024 * 1024 - prefix.length) / 4) * 4;
  const url = prefix + 'A'.repeat(length);
  assert.equal(validateMessages([user([image(url)])])[0].content[0].image_url.url.length, url.length);
  assert.throws(() => validateMessages([user([image(`${url}AAAA`)])]), /12 MiB/);
});

test('streamChat posts sanitized JSON, a Bearer header and the exact configured endpoint', async (t) => {
  let captured;
  const base = await localServer(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    captured = { url: req.url, method: req.method, headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString()) };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end(`${delta('回答')}data: [DONE]\n\n`);
  });
  const pieces = [];
  const messages = [{ ...user([{ type: 'text', text: 'question', extra: true }, { ...image(), extra: true }]), extra: KEY }];
  const result = await request(`${base}/custom/v3/`, {
    config: { baseUrl: ` ${base}/custom/v3/// `, model: ' vision-local ', secret: true },
    apiKey: `  ${KEY}  `, messages, onDelta: (text) => pieces.push(text),
  });
  assert.equal(result, '回答');
  assert.deepEqual(pieces, ['回答']);
  assert.equal(captured.url, '/custom/v3/chat/completions');
  assert.equal(captured.method, 'POST');
  assert.equal(captured.headers.authorization, `Bearer ${KEY}`);
  assert.equal(captured.headers['content-type'], 'application/json');
  assert.deepEqual(captured.body, { model: 'vision-local', messages: [user([{ type: 'text', text: 'question' }, image()])], stream: true });
  assert.doesNotMatch(JSON.stringify(captured.body), new RegExp(KEY));
});

test('streamChat does not duplicate an existing chat endpoint', async (t) => {
  let path;
  const base = await localServer(t, (req, res) => {
    path = req.url;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(completion('ok'));
  });
  assert.equal(await request(`${base}/chat/completions/`), 'ok');
  assert.equal(path, '/chat/completions');
});

test('SSE handles byte-split UTF-8, CRLF, multiline data, comments, metadata and DONE', { timeout: 10000 }, async (t) => {
  const wire = '\ufeff: heartbeat\r\nretry: 1000\r\nid: 7\r\nevent: message\r\n' +
    'data: {"choices": [\r\ndata: {"delta": {"role": "assistant", "content": ""}}]}\r\n\r\n' +
    delta('你好😀').replaceAll('\n', '\r\n') + delta('，圈问！') +
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\r\n\r\n' +
    'data: {"choices":[],"usage":{"total_tokens":9}}\r\n\r\n' +
    'data: [DONE]\r\n\r\n';
  let disconnected;
  const closed = new Promise((resolve) => { disconnected = resolve; });
  const base = await localServer(t, async (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
    res.on('close', disconnected);
    for (const byte of Buffer.from(wire)) {
      if (res.destroyed) break;
      res.write(Buffer.from([byte]));
      await delay(1);
    }
  });
  const pieces = [];
  assert.equal(await request(base, { onDelta: (text) => pieces.push(text) }), '你好😀，圈问！');
  assert.deepEqual(pieces, ['你好😀', '，圈问！']);
  await closed;
});

test('SSE handles CR-only framing and ignores bytes after DONE', async (t) => {
  const wire = delta('one').replaceAll('\n', '\r') + delta('two').replaceAll('\n', '\r') +
    'data:[DONE]\r\rdata: this is ignored\r\r';
  const base = await responseServer(t, 'text/event-stream', wire);
  assert.equal(await request(base), 'onetwo');
});

test('SSE accepts clean EOF and a final event without a blank terminator', async (t) => {
  for (const body of [delta('complete'), delta('complete').trimEnd(), `${delta('complete')}data: [DONE]`]) {
    const base = await responseServer(t, 'text/event-stream', body);
    assert.equal(await request(base), 'complete');
  }
});

test('JSON fallback emits and returns content, including split Unicode', async (t) => {
  const base = await localServer(t, async (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    const body = Buffer.from(completion('非流式回答😀'));
    const split = body.indexOf(Buffer.from('😀')) + 2;
    res.write(body.subarray(0, split));
    await delay(5);
    res.end(body.subarray(split));
  });
  const pieces = [];
  assert.equal(await request(base, { onDelta: (text) => pieces.push(text) }), '非流式回答😀');
  assert.deepEqual(pieces, ['非流式回答😀']);
});

test('JSON fallback accepts a JSON media subtype and uses only the first completion', async (t) => {
  const body = JSON.stringify({ choices: [{ message: { content: 'first' } }, { message: { content: 'second' } }] });
  const base = await responseServer(t, 'application/vnd.provider+json', body);
  assert.equal(await request(base), 'first');
});

test('401/403 are credential errors and 429 is a quota or rate error, never provider secrets', async (t) => {
  for (const status of [401, 403, 429]) {
    const base = await responseServer(t, 'application/json', JSON.stringify({ error: { message: KEY } }), status);
    await rejectsSafely(request(base), status === 429 ? /配额|频繁/ : /密钥|权限/);
  }
});

test('other HTTP errors include a bounded sanitized provider message and redact secrets', async (t) => {
  const encodedKey = Buffer.from(KEY).toString('base64');
  const body = JSON.stringify({ error: { message: `Temporary failure\r\n\u001b ${KEY} Bearer ${KEY} ${encodedKey} ${'x'.repeat(500)}` } });
  const base = await responseServer(t, 'application/json', body, 503);
  await assert.rejects(request(base), (error) => {
    assert.match(error.message, /HTTP 503/);
    assert.match(error.message, /Temporary failure/);
    assert.match(error.message, /已隐藏/);
    assert.doesNotMatch(error.message, new RegExp(KEY));
    assert.ok(!error.message.includes(encodedKey));
    assert.doesNotMatch(error.message, /[\r\n\u001b]/);
    assert.ok(error.message.length < 240);
    return true;
  });
});

test('status errors never expose HTML, malformed JSON, oversized bodies or statusText', async (t) => {
  const cases = [
    ['text/html', `<html>${KEY}</html>`],
    ['application/json', `{bad ${KEY}`],
    ['application/json', JSON.stringify({ error: { message: `<script>${KEY}</script>` } })],
    ['application/json', JSON.stringify({ message: 'x'.repeat(17000) })],
    [undefined, KEY],
  ];
  for (const [type, body] of cases) {
    const base = await responseServer(t, type, body, 500);
    await rejectsSafely(request(base), /^API 请求失败（HTTP 500）。$/);
  }
  const base = await localServer(t, (_req, res) => {
    res.statusMessage = KEY;
    res.writeHead(502);
    res.end();
  });
  await rejectsSafely(request(base), /^API 请求失败（HTTP 502）。$/);
});

test('JSON and SSE provider error packets are rejected even after a partial answer', async (t) => {
  const error = JSON.stringify({ error: { message: `provider failed: ${KEY}` } });
  const cases = [
    ['application/json', error],
    ['text/event-stream', `data: ${error}\n\n`],
    ['text/event-stream', `${delta('partial')}data: ${error}\n\n`],
    ['text/event-stream', `event: error\ndata: ${JSON.stringify({ message: KEY })}\n\n`],
    ['text/event-stream', `event: error\ndata: ${KEY}\n\n`],
    ['text/event-stream', 'event: error\n\n'],
  ];
  for (const [type, body] of cases) {
    const base = await responseServer(t, type, body);
    await rejectsSafely(request(base), /API 返回错误/);
  }
});

test('empty and malformed responses reject instead of returning partial or empty success', async (t) => {
  const cases = [
    ['text/event-stream', ''],
    ['text/event-stream', ': keepalive\n\n'],
    ['text/event-stream', 'data: [DONE]\n\n'],
    ['text/event-stream', 'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\ndata: [DONE]\n\n'],
    ['text/event-stream', 'data: {"choices":[],"usage":{}}\n\n'],
    ['text/event-stream', `${delta(' \n\t ')}data: [DONE]\n\n`],
    ['text/event-stream', `data: bad-json ${KEY}\n\n`],
    ['text/event-stream', `${delta('partial')}data: {"choices":`],
    ['text/event-stream', 'data: null\n\n'],
    ['text/event-stream', 'data: {}\n\n'],
    ['text/event-stream', 'data: {"choices":[null]}\n\n'],
    ['text/event-stream', 'data: {"choices":[{"delta":{"content":42}}]}\n\n'],
    ['text/event-stream', 'data: {"choices":[{"message":{"content":"wrong shape"}}]}\n\n'],
    ['text/event-stream', `${delta('partial')}data: {"choices":[{"delta":42,"finish_reason":"stop"}]}\n\n`],
    ['application/json', '{"choices":{"0":{"message":{"content":"wrong shape"}}}}'],
    ['application/json', ''],
    ['application/json', `{"broken":${KEY}`],
    ['application/json', 'null'],
    ['application/json', '{}'],
    ['application/json', '{"choices":[]}'],
    ['application/json', '{"choices":[{"message":{"content":[]}}]}'],
    ['application/json', completion('')],
    ['application/json', completion(' \r\n\t ')],
    ['text/plain', completion('wrong media type')],
    [undefined, completion('missing media type')],
    ['application/json', Buffer.from([0xff])],
    ['text/event-stream', Buffer.concat([Buffer.from(delta('valid')), Buffer.from([0xf0, 0x9f])])],
  ];
  for (const [type, body] of cases) {
    const base = await responseServer(t, type, body);
    await rejectsSafely(request(base), /API/);
  }
  const base = await responseServer(t, null, '', 204);
  await rejectsSafely(request(base), /未返回任何文本/);
});

test('output is capped at 2 MiB for both SSE and JSON, measured in UTF-8 bytes', async (t) => {
  const cap = 2 * 1024 * 1024;
  const exact = `${'你'.repeat(Math.floor(cap / 3))}${'x'.repeat(cap % 3)}`;
  const base = await responseServer(t, 'application/json', completion(exact));
  assert.equal(Buffer.byteLength(await request(base)), cap);
  for (const [type, body] of [
    ['application/json', completion(`${exact}x`)],
    ['text/event-stream', `${delta(exact)}${delta('x')}data: [DONE]\n\n`],
  ]) {
    const url = await responseServer(t, type, body);
    let delivered = 0;
    await rejectsSafely(request(url, { onDelta: (text) => { delivered += Buffer.byteLength(text); } }), /2 MiB/);
    assert.ok(delivered <= cap);
  }
});

test('SSE framing and JSON envelopes also have a bounded transport size', async (t) => {
  for (const type of ['text/event-stream', 'application/json']) {
    const base = await localServer(t, (_req, res) => {
      res.writeHead(200, { 'Content-Type': type });
      res.end(' '.repeat(32 * 1024 * 1024 + 1));
    });
    await rejectsSafely(request(base), /响应过大/);
  }
});

test('redirects are not followed and credentials never reach the target', async (t) => {
  let targetRequests = 0;
  const target = await localServer(t, (_req, res) => {
    targetRequests += 1;
    res.end(completion('should not be reached'));
  });
  const source = await localServer(t, (_req, res) => {
    res.writeHead(307, { Location: `${target}/redirected?secret=${KEY}` });
    res.end();
  });
  await rejectsSafely(request(source), /请求失败/);
  assert.equal(targetRequests, 0);
});

test('invalid request options and credentials fail before making a request', async (t) => {
  let calls = 0;
  const base = await localServer(t, (_req, res) => {
    calls += 1;
    res.end();
  });
  for (const apiKey of [undefined, null, 12, '', '  ', 'key\r\nInjected: yes', '\nkey', 'key\r', 'key value', 'key\u0000', '密钥']) {
    await rejectsSafely(request(base, { apiKey }), /密钥/);
  }
  await rejectsSafely(request(base, { messages: [user([image('https://example.com/p.png')])] }), /图片/);
  await rejectsSafely(request(base, { config: { baseUrl: 'http://example.com', model: 'test' } }), /HTTPS/);
  await rejectsSafely(request(base, { onDelta: 42 }), /回调/);
  await rejectsSafely(request(base, { signal: {} }), /信号/);
  await rejectsSafely(streamChat(), /参数/);
  assert.equal(calls, 0);
});

test('pre-aborted signals reject with AbortError without exposing the reason or starting fetch', async (t) => {
  let calls = 0;
  const base = await localServer(t, (_req, res) => { calls += 1; res.end(); });
  const controller = new AbortController();
  controller.abort(new Error(KEY));
  await assert.rejects(request(base, { signal: controller.signal }), (error) => {
    assert.equal(error.name, 'AbortError');
    assert.equal(error.message, '请求已取消。');
    assert.equal(error.cause, undefined);
    return true;
  });
  assert.equal(calls, 0);
});

test('cancellation interrupts a request still waiting for headers', { timeout: 5000 }, async (t) => {
  let notify;
  const seen = new Promise((resolve) => { notify = resolve; });
  const base = await localServer(t, () => notify());
  const controller = new AbortController();
  const pending = request(base, { signal: controller.signal });
  const rejected = assert.rejects(pending, { name: 'AbortError', message: '请求已取消。' });
  await seen;
  controller.abort(KEY);
  await rejected;
});

test('cancellation interrupts an idle SSE reader and disconnects the server', { timeout: 5000 }, async (t) => {
  let notifyDelta;
  let notifyClose;
  const seen = new Promise((resolve) => { notifyDelta = resolve; });
  const closed = new Promise((resolve) => { notifyClose = resolve; });
  const base = await localServer(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.on('close', notifyClose);
    res.write(delta('partial'));
  });
  const controller = new AbortController();
  const pieces = [];
  const pending = request(base, { signal: controller.signal, onDelta: (text) => { pieces.push(text); notifyDelta(); } });
  const rejected = assert.rejects(pending, { name: 'AbortError', message: '请求已取消。' });
  await seen;
  controller.abort(new Error(KEY));
  await rejected;
  await closed;
  assert.deepEqual(pieces, ['partial']);
});

test('cancellation from onDelta stops buffered events immediately', async (t) => {
  const base = await responseServer(t, 'text/event-stream', `${delta('one')}${delta('two')}data: [DONE]\n\n`);
  const controller = new AbortController();
  const pieces = [];
  await assert.rejects(request(base, {
    signal: controller.signal,
    onDelta: (text) => { pieces.push(text); controller.abort(KEY); },
  }), { name: 'AbortError' });
  assert.deepEqual(pieces, ['one']);
});

test('cancellation interrupts JSON and HTTP-error body reads', { timeout: 5000 }, async (t) => {
  for (const status of [200, 500]) {
    let notify;
    const seen = new Promise((resolve) => { notify = resolve; });
    const base = await localServer(t, (_req, res) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.write('{"choices":[');
      notify();
    });
    const controller = new AbortController();
    const pending = request(base, { signal: controller.signal });
    const rejected = assert.rejects(pending, { name: 'AbortError' });
    await seen;
    await delay(10);
    controller.abort(KEY);
    await rejected;
  }
});

test('network and callback exceptions are replaced with safe Chinese errors', async (t) => {
  const broken = await localServer(t, (req) => req.socket.destroy());
  await rejectsSafely(request(broken), /请求失败/);
  const base = await responseServer(t, 'text/event-stream', `${delta('ok')}data: [DONE]\n\n`);
  await rejectsSafely(request(base, { onDelta: () => { throw new Error(KEY); } }), /接收回答/);
});

const FORMATS = ['openai', 'dashscope', 'anthropic', 'responses'];
const sse = (payload, type = '') => `${type ? `event: ${type}\n` : ''}data: ${JSON.stringify(payload)}\n\n`;
const blocks = (text) => [{ type: 'text', text }];
const responseOutput = (text) => ({
  status: 'completed',
  output: [
    { type: 'reasoning', summary: [{ type: 'summary_text', text: '不可显示的推理' }] },
    { type: 'function_call', arguments: '{"text":"不可显示的工具参数"}' },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] },
  ],
});
function jsonPayload(protocol, text) {
  if (protocol === 'dashscope') return { output: { choices: [{ message: { content: [{ text }] } }] } };
  if (protocol === 'anthropic') return { type: 'message', content: blocks(text) };
  if (protocol === 'responses') return responseOutput(text);
  return { choices: [{ message: { content: text } }] };
}
function streamDelta(protocol, text) {
  if (protocol === 'dashscope') return sse(jsonPayload(protocol, text));
  if (protocol === 'anthropic') return sse({ type: 'content_block_delta', delta: { type: 'text_delta', text } }, 'content_block_delta');
  if (protocol === 'responses') return sse({ type: 'response.output_text.delta', delta: text }, 'response.output_text.delta');
  return delta(text);
}
function streamEnd(protocol, text = '') {
  if (protocol === 'dashscope') return ''; // Native DashScope can end at EOF without [DONE].
  if (protocol === 'anthropic') return sse({ type: 'message_stop' }, 'message_stop');
  if (protocol === 'responses') return sse({ type: 'response.completed', response: responseOutput(text) }, 'response.completed');
  return 'data: [DONE]\n\n';
}
function protocolRequest(baseUrl, protocol, extra = {}) {
  return request(baseUrl, { config: { baseUrl, model: 'vision-local', protocol, provider: 'custom' }, ...extra });
}

const conversation = [
  user([{ type: 'text', text: '解释截图' }, image()]),
  { role: 'assistant', content: '这是截图的回答' },
  user('请继续解释'),
];
function expectedBody(protocol, fixedOptions = {}) {
  if (protocol === 'dashscope') return {
    model: 'vision-local', input: { messages: [
      { role: 'user', content: [{ text: '解释截图' }, { image: PNG }] },
      { role: 'assistant', content: [{ text: '这是截图的回答' }] },
      { role: 'user', content: [{ text: '请继续解释' }] },
    ] }, parameters: { incremental_output: true, ...fixedOptions },
  };
  if (protocol === 'anthropic') return {
    model: 'vision-local', max_tokens: 8192, stream: true, messages: [
      { role: 'user', content: [{ type: 'text', text: '解释截图' }, {
        type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG.split(',')[1] },
      }] },
      { role: 'assistant', content: '这是截图的回答' },
      user('请继续解释'),
    ], ...fixedOptions,
  };
  if (protocol === 'responses') return {
    model: 'vision-local', stream: true, store: false, input: [
      { role: 'user', content: [{ type: 'input_text', text: '解释截图' }, { type: 'input_image', image_url: PNG }] },
      { role: 'assistant', content: '这是截图的回答' },
      { role: 'user', content: [{ type: 'input_text', text: '请继续解释' }] },
    ], ...fixedOptions,
  };
  return { model: 'vision-local', messages: conversation, stream: true, ...fixedOptions };
}

test('normalizeConfig validates protocol and provider IDs from packaged presets and discards caller options', () => {
  assert.deepEqual(protocols.map(({ id }) => id).sort(), [...FORMATS].sort());
  for (const { id: protocol } of protocols) {
    for (const { id: provider } of providers) {
      const safe = { baseUrl: 'https://example.com/v1', model: 'vision', protocol, provider };
      assert.deepEqual(normalizeConfig({
        ...safe, apiKey: KEY, requestOptions: { enable_thinking: true }, max_tokens: 1, store: true,
      }), safe);
    }
  }
  for (const field of ['protocol', 'provider']) {
    for (const value of [null, '', 42, true, [], {}, 'unknown', '__proto__', 'constructor', ' openai ', 'OPENAI']) {
      assert.throws(() => normalizeConfig({ baseUrl: 'https://example.com', model: 'vision', [field]: value }), /API/);
    }
  }
  const legacy = normalizeConfig({ baseUrl: 'https://example.com', model: 'vision', provider: 'qwen-native' });
  assert.equal(legacy.protocol, 'openai'); // Selecting a provider never silently changes the protocol.
  assert.equal(normalizeConfig({ baseUrl: 'https://example.com', model: 'vision', protocol: 'responses' }).provider, 'custom');
});

test('getRequestEndpoint appends only the selected protocol path and preserves complete endpoints', () => {
  const base = 'https://example.com';
  const native = '/services/aigc/multimodal-generation/generation';
  const cases = [
    ['openai', '', '/chat/completions'],
    ['openai', '/custom/v9', '/custom/v9/chat/completions'],
    ['openai', '/v1/chat/completions///', '/v1/chat/completions'],
    ['responses', '', '/responses'],
    ['responses', '/custom/v9/', '/custom/v9/responses'],
    ['responses', '/v1/responses///', '/v1/responses'],
    ['anthropic', '', '/v1/messages'],
    ['anthropic', '/v1///', '/v1/messages'],
    ['anthropic', '/proxy/', '/proxy/v1/messages'],
    ['anthropic', '/proxy/v1', '/proxy/v1/messages'],
    ['anthropic', '/messages/', '/messages'],
    ['anthropic', '/proxy/v2/messages///', '/proxy/v2/messages'],
    ['dashscope', '/api/v1/', `/api/v1${native}`],
    ['dashscope', `/api/v1${native}///`, `/api/v1${native}`],
  ];
  for (const [protocol, input, expected] of cases) assert.equal(getRequestEndpoint(base + input, protocol), base + expected);
  assert.equal(getRequestEndpoint(`${base}/v7/`), getChatEndpoint(`${base}/v7/`));
  for (const protocol of [null, '', {}, '__proto__', 'unknown']) assert.throws(() => getRequestEndpoint(base, protocol), /接口格式/);
  for (const protocol of FORMATS) {
    assert.throws(() => getRequestEndpoint('http://example.com/v1', protocol), /HTTPS/);
    assert.throws(() => getRequestEndpoint(`${base}/v1?secret=x`, protocol));
  }
});

test('mismatched endpoints and invalid config reject before any fetch', async (t) => {
  let calls = 0;
  const base = await localServer(t, (_req, res) => { calls += 1; res.end(); });
  const complete = {
    openai: '/v1/chat/completions', responses: '/v1/responses', anthropic: '/v1/messages',
    dashscope: '/api/v1/services/aigc/multimodal-generation/generation',
  };
  for (const protocol of FORMATS) {
    for (const [owner, path] of Object.entries(complete)) {
      if (owner === protocol) continue;
      assert.throws(() => getRequestEndpoint(`${base}${path}/`, protocol), /不匹配/);
      await rejectsSafely(protocolRequest(`${base}${path}/`, protocol), /不匹配/);
    }
  }
  await rejectsSafely(protocolRequest(`${base}/compatible-mode/v1///`, 'dashscope'), /不匹配/);
  await rejectsSafely(protocolRequest(base, 'invalid'), /接口格式/);
  await rejectsSafely(request(base, { config: { baseUrl: base, model: 'x', provider: 'invalid' } }), /服务商/);
  assert.equal(calls, 0);
});

for (const protocol of FORMATS) {
  test(`${protocol}: exact endpoint, credentials, PNG/history conversion and protocol-scoped preset options`, async (t) => {
    const paths = {
      openai: '/custom/v3/chat/completions', dashscope: '/api/v1/services/aigc/multimodal-generation/generation',
      anthropic: '/proxy/v1/messages', responses: '/v1/responses',
    };
    const bases = { openai: '/custom/v3', dashscope: '/api/v1', anthropic: '/proxy', responses: '/v1' };
    const received = [];
    const base = await localServer(t, async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      received.push({ path: req.url, method: req.method, headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString()) });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(jsonPayload(protocol, '回答')));
    });
    for (const preset of providers) {
      // The same preset on another protocol must not leak its requestOptions.
      const fixedOptions = preset.protocol === protocol ? preset.requestOptions || {} : {};
      const config = {
        baseUrl: `${base}${bases[protocol]}/`, model: 'vision-local', provider: preset.id, protocol,
        requestOptions: { enable_thinking: true, thinking: { type: 'enabled' }, store: true, apiKey: KEY },
        enable_thinking: true, headers: { Authorization: KEY },
      };
      const messages = structuredClone(conversation);
      messages[0].content[1].image_url.detail = 'high';
      messages[1].tool_calls = [{ secret: KEY }];
      assert.equal(await request(base, { config, messages, apiKey: ` ${KEY} ` }), '回答');
      const captured = received.at(-1);
      assert.equal(captured.path, paths[protocol]);
      assert.equal(captured.method, 'POST');
      assert.equal(captured.headers['content-type'], 'application/json');
      assert.equal(captured.headers.accept, 'text/event-stream, application/json');
      assert.equal(captured.headers.authorization, protocol === 'anthropic' ? undefined : `Bearer ${KEY}`);
      assert.equal(captured.headers['x-api-key'], protocol === 'anthropic' ? KEY : undefined);
      assert.equal(captured.headers['anthropic-version'], protocol === 'anthropic' ? '2023-06-01' : undefined);
      assert.equal(captured.headers['x-dashscope-sse'], protocol === 'dashscope' ? 'enable' : undefined);
      assert.deepEqual(captured.body, expectedBody(protocol, fixedOptions));
      assert.doesNotMatch(JSON.stringify(captured.body), new RegExp(KEY));
      // Full endpoint input is also used without appending anything or probing alternatives.
      assert.equal(await request(base, { config: { ...config, baseUrl: `${base}${paths[protocol]}/` }, messages }), '回答');
      assert.equal(received.at(-1).path, paths[protocol]);
    }
    assert.equal(received.length, providers.length * 2);
  });

  test(`${protocol}: streams split Unicode, ignores reasoning and never repeats the final answer`, { timeout: 10000 }, async (t) => {
    const noise = {
      openai: sse({ choices: [{ delta: { reasoning_content: '不可作为答复' } }] }),
      dashscope: sse({ output: { choices: [{ message: { content: [{ type: 'reasoning', text: '不可作为答复' }], reasoning_content: '不可作为答复' } }] } }),
      anthropic: sse({ type: 'ping' }) + sse({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: '不可作为答复' } }),
      responses: sse({ type: 'response.reasoning_summary_text.delta', delta: '不可作为答复' }),
    };
    const buffer = Buffer.from(noise[protocol] + streamDelta(protocol, '你') + streamDelta(protocol, '好🙂') + streamEnd(protocol, '你好🙂') + (protocol === 'dashscope' ? '' : 'data: INVALID AFTER STOP\n\n'));
    const base = await localServer(t, async (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (let i = 0; i < buffer.length; i += 7) { res.write(buffer.subarray(i, i + 7)); await delay(1); }
      res.end();
    });
    const chunks = [];
    assert.equal(await protocolRequest(base, protocol, { onDelta: (text) => chunks.push(text) }), '你好🙂');
    assert.deepEqual(chunks, ['你', '好🙂']);
  });

  test(`${protocol}: reports redacted errors even after text and rejects malformed or empty responses`, async (t) => {
    const errors = {
      openai: { error: { message: `wrong ${KEY}` } },
      dashscope: { code: 'InvalidParameter', message: `wrong ${KEY}` },
      anthropic: { type: 'error', error: { type: 'api_error', message: `wrong ${KEY}` } },
      responses: { type: 'response.failed', response: { status: 'failed', error: { message: `wrong ${KEY}` } } },
    };
    const base = await responseServer(t, 'text/event-stream', streamDelta(protocol, '片段') + sse(errors[protocol]));
    const chunks = [];
    await rejectsSafely(protocolRequest(base, protocol, { onDelta: (text) => chunks.push(text) }), /API 返回错误/);
    assert.deepEqual(chunks, ['片段']);
    for (const payload of [{}, jsonPayload(protocol, ''), jsonPayload(protocol, 123)]) {
      const invalid = await responseServer(t, 'application/json', JSON.stringify(payload));
      await rejectsSafely(protocolRequest(invalid, protocol), /API/);
    }
  });

  test(`${protocol}: cancellation stops buffered chunks without exposing abort reasons`, async (t) => {
    const base = await responseServer(t, 'text/event-stream', streamDelta(protocol, '首段') + streamDelta(protocol, '不会收到'));
    const controller = new AbortController();
    const chunks = [];
    await assert.rejects(protocolRequest(base, protocol, {
      signal: controller.signal,
      onDelta: (text) => { chunks.push(text); controller.abort(KEY); },
    }), (error) => error.name === 'AbortError' && !error.message.includes(KEY));
    assert.deepEqual(chunks, ['首段']);
  });
}

test('JSON text blocks skip thinking and tool content across protocols', async (t) => {
  const payloads = {
    openai: { choices: [{ message: { content: [{ type: 'text', text: '正文' }, { type: 'thinking', text: '隐藏' }] } }] },
    dashscope: { output: { choices: [{ message: { content: [{ text: '正文' }, { type: 'thinking', text: '隐藏' }] } }] } },
    anthropic: { content: [{ type: 'thinking', thinking: '隐藏', signature: 'signature' }, { type: 'text', text: '正文' }] },
    responses: { output: [{ type: 'reasoning', summary: [{ type: 'summary_text', text: '隐藏' }] }, { type: 'message', content: [{ type: 'output_text', text: '正文' }] }] },
  };
  for (const protocol of FORMATS) {
    const base = await responseServer(t, 'application/json', JSON.stringify(payloads[protocol]));
    assert.equal(await protocolRequest(base, protocol), '正文');
  }
});

test('Anthropic accepts initial text and event-named deltas without rendering signatures', async (t) => {
  const body = sse({ type: 'content_block_start', content_block: { type: 'text', text: '前缀' } })
    + sse({ delta: { type: 'text_delta', text: '后文' } }, 'content_block_delta')
    + sse({ type: 'content_block_delta', delta: { type: 'signature_delta', signature: 'hidden' } })
    + streamEnd('anthropic');
  const base = await responseServer(t, 'text/event-stream', body);
  assert.equal(await protocolRequest(base, 'anthropic'), '前缀后文');
});

test('Responses accepts completed-only gateways and rejects incomplete status with or without streaming', async (t) => {
  const complete = await responseServer(t, 'text/event-stream', streamEnd('responses', '完整回答'));
  assert.equal(await protocolRequest(complete, 'responses'), '完整回答');
  const payload = { ...responseOutput('截断回答'), status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } };
  const json = await responseServer(t, 'application/json', JSON.stringify(payload));
  await rejectsSafely(protocolRequest(json, 'responses'), /API 返回错误/);
  const streamed = await responseServer(t, 'text/event-stream', streamDelta('responses', '片段') + sse({ type: 'response.incomplete', response: payload }));
  await rejectsSafely(protocolRequest(streamed, 'responses'), /API 返回错误/);
});

test('validateMessages accepts JPEG and WebP screenshots in addition to PNG', () => {
  for (const type of ['jpeg', 'webp', 'png']) {
    const url = PNG.replace('image/png', `image/${type}`);
    assert.equal(validateMessages([user([image(url)])])[0].content[0].image_url.url, url);
  }
});

test('system prompts map to each protocol and are omitted when empty', async (t) => {
  const received = [];
  const base = await localServer(t, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push(JSON.parse(Buffer.concat(chunks).toString()));
    const protocol = req.url.endsWith('/messages') ? 'anthropic' : req.url.endsWith('/responses') ? 'responses'
      : req.url.endsWith('/generation') ? 'dashscope' : 'openai';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(jsonPayload(protocol, '回答')));
  });
  const system = '请始终使用简体中文回答。';
  const jpeg = PNG.replace('image/png', 'image/jpeg');
  const messages = [user([{ type: 'text', text: '解释截图' }, image(jpeg)])];
  const bases = { openai: '/v1', dashscope: '/api/v1', anthropic: '/proxy', responses: '/v1' };
  for (const protocol of FORMATS) {
    await request(base, { config: { baseUrl: `${base}${bases[protocol]}`, model: 'vision-local', protocol }, messages, system: `  ${system}  ` });
    const body = received.at(-1);
    if (protocol === 'openai') assert.deepEqual(body.messages[0], { role: 'system', content: system });
    if (protocol === 'dashscope') assert.deepEqual(body.input.messages[0], { role: 'system', content: [{ text: system }] });
    if (protocol === 'anthropic') {
      assert.equal(body.system, system);
      assert.equal(body.messages[0].content[1].source.media_type, 'image/jpeg');
    }
    if (protocol === 'responses') assert.equal(body.instructions, system);
    await request(base, { config: { baseUrl: `${base}${bases[protocol]}`, model: 'vision-local', protocol }, messages, system: '' });
    const plain = received.at(-1);
    assert.equal(JSON.stringify(plain).includes(system), false);
    assert.equal('system' in plain || 'instructions' in plain, false);
  }
  await rejectsSafely(request(base, { system: 42 }), /提示词/);
  await rejectsSafely(request(base, { system: 'x'.repeat(10000) }), /提示词/);
});
