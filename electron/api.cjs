'use strict';

const { protocols, providers } = require('../src/providers.json');
const rules = require('../src/rules.json');

const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const MAX_IMAGE_LENGTH = 12 * 1024 * 1024;
const MAX_SYSTEM_LENGTH = rules.systemPromptMax + 200;
// 截图默认以 JPEG 发送（体积远小于 PNG）；PNG / WebP 仍然兼容。
const IMAGE_DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,/;

function splitDataUrl(url) {
  const match = IMAGE_DATA_URL.exec(url);
  return { mediaType: match[1], data: url.slice(match[0].length) };
}

class ApiError extends Error {}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeBaseUrl(input) {
  if (typeof input !== 'string' || /[\r\n]/.test(input)) {
    throw new ApiError('API 地址无效，请填写 HTTP 或 HTTPS 地址。');
  }
  const value = input.trim();
  const authority = /^https?:\/\/([^/?#]*)/i.exec(value)?.[1];
  if (!authority || /[\u0000-\u0020\u007f\\?#]/.test(value) || authority.includes('@')) {
    throw new ApiError('API 地址不能包含凭据、查询参数、片段或空白字符。');
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ApiError('API 地址格式无效。');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new ApiError('API 地址无效。');
  }
  if (url.protocol === 'http:' && !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(authority)) {
    throw new ApiError('非本机 API 地址必须使用 HTTPS。');
  }
  return url.href.replace(/\/+$/, '');
}

function normalizeConfig(input) {
  if (!isRecord(input)) throw new ApiError('API 配置无效。');
  const baseUrl = normalizeBaseUrl(input.baseUrl);
  if (typeof input.model !== 'string' || /[\r\n]/.test(input.model)) {
    throw new ApiError('模型名称无效。');
  }
  const model = input.model.trim();
  if (!model || model.length > 128) throw new ApiError('模型名称不能为空，且不能超过 128 个字符。');
  const protocol = input.protocol === undefined ? 'openai' : input.protocol;
  const provider = input.provider === undefined ? 'custom' : input.provider;
  if (!providers.some((preset) => preset.id === provider)) throw new ApiError('API 服务商无效。');
  getRequestEndpoint(baseUrl, protocol);
  return { baseUrl, model, protocol, provider };
}

function getChatEndpoint(baseUrl) {
  const normalized = normalizeBaseUrl(baseUrl);
  return normalized.endsWith('/chat/completions') ? normalized : `${normalized}/chat/completions`;
}

function getRequestEndpoint(baseUrl, protocol = 'openai') {
  if (!protocols.some((format) => format.id === protocol)) throw new ApiError('API 接口格式无效。');
  const normalized = normalizeBaseUrl(baseUrl);
  const suffixes = {
    openai: '/chat/completions',
    responses: '/responses',
    anthropic: '/messages',
    dashscope: '/services/aigc/multimodal-generation/generation',
  };
  const complete = Object.keys(suffixes).find((format) => normalized.endsWith(suffixes[format]));
  if ((complete && complete !== protocol) ||
      (protocol === 'dashscope' && /\/compatible-mode\/v1(?:\/|$)/.test(new URL(normalized).pathname))) {
    throw new ApiError('API 地址与所选接口格式不匹配，请检查完整端点和接口格式。');
  }
  if (protocol === 'openai') return getChatEndpoint(normalized);
  if (complete) return normalized;
  if (protocol === 'anthropic' && !normalized.endsWith('/v1')) return `${normalized}/v1/messages`;
  return `${normalized}${suffixes[protocol]}`;
}

function validateMessages(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > 40) {
    throw new ApiError('对话必须包含 1 至 40 条消息。');
  }
  let textLength = 0;
  let imageCount = 0;
  const text = (value) => {
    if (typeof value !== 'string' || value.length > 16000) {
      throw new ApiError('每段消息文本不能超过 16000 个字符。');
    }
    textLength += value.length;
    if (textLength > rules.conversationTextMax) throw new ApiError(`对话文本总长度不能超过 ${rules.conversationTextMax} 个字符。`);
    return value;
  };
  const result = [];
  for (const message of input) {
    if (!isRecord(message) || !['user', 'assistant'].includes(message.role)) {
      throw new ApiError('仅支持用户和助手消息。');
    }
    if (typeof message.content === 'string') {
      result.push({ role: message.role, content: text(message.content) });
      continue;
    }
    if (message.role !== 'user' || !Array.isArray(message.content) || message.content.length === 0) {
      throw new ApiError('消息内容格式无效。');
    }
    const content = [];
    for (const part of message.content) {
      if (!isRecord(part)) throw new ApiError('消息内容格式无效。');
      if (part.type === 'text') {
        content.push({ type: 'text', text: text(part.text) });
      } else if (part.type === 'image_url') {
        imageCount += 1;
        if (imageCount > 4) throw new ApiError('一次对话最多包含 4 张图片。');
        const url = isRecord(part.image_url) ? part.image_url.url : undefined;
        if (typeof url !== 'string' || url.length > MAX_IMAGE_LENGTH || !IMAGE_DATA_URL.test(url)) {
          throw new ApiError('图片必须是 PNG、JPEG 或 WebP 的 Base64 数据地址，且每张图片字符串不能超过 12 MiB。');
        }
        const encoded = splitDataUrl(url).data;
        if (!encoded || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) ||
            Buffer.from(encoded, 'base64').toString('base64') !== encoded) {
          throw new ApiError('图片 Base64 数据无效。');
        }
        content.push({ type: 'image_url', image_url: { url } });
      } else {
        throw new ApiError('不支持此消息内容类型。');
      }
    }
    result.push({ role: message.role, content });
  }
  return result;
}

function buildRequest(config, messages, apiKey, system = '') {
  const { model, protocol, provider } = config;
  const preset = providers.find((entry) => entry.id === provider);
  // Only packaged preset data is trusted; never forward arbitrary config options.
  const fixedOptions = preset?.protocol === protocol && isRecord(preset.requestOptions) ? preset.requestOptions : {};
  const headers = { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' };
  if (protocol === 'anthropic') {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
  } else {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const parts = (content) => typeof content === 'string' ? [{ type: 'text', text: content }] : content;
  let body;
  if (protocol === 'dashscope') {
    headers['X-DashScope-SSE'] = 'enable';
    const converted = messages.map(({ role, content }) => ({
      role,
      content: parts(content).map((part) => part.type === 'text' ? { text: part.text } : { image: part.image_url.url }),
    }));
    body = {
      model,
      input: { messages: system ? [{ role: 'system', content: [{ text: system }] }, ...converted] : converted },
      parameters: { incremental_output: true, ...fixedOptions },
    };
  } else if (protocol === 'anthropic') {
    body = {
      model, max_tokens: rules.anthropicMaxTokens, stream: true,
      ...(system ? { system } : {}),
      messages: messages.map(({ role, content }) => ({
        role,
        content: typeof content === 'string' ? content : content.map((part) => {
          if (part.type === 'text') return part;
          const { mediaType, data } = splitDataUrl(part.image_url.url);
          return { type: 'image', source: { type: 'base64', media_type: mediaType, data } };
        }),
      })),
      ...fixedOptions,
    };
  } else if (protocol === 'responses') {
    body = {
      model, stream: true, store: false,
      ...(system ? { instructions: system } : {}),
      input: messages.map(({ role, content }) => ({
        role,
        content: role === 'assistant' ? content : parts(content).map((part) => part.type === 'text' ? {
          type: 'input_text', text: part.text,
        } : { type: 'input_image', image_url: part.image_url.url }),
      })),
      ...fixedOptions,
    };
  } else {
    body = { model, messages: system ? [{ role: 'system', content: system }, ...messages] : messages, stream: true, ...fixedOptions };
  }
  return { headers, body: JSON.stringify(body) };
}

function abortError() {
  // Do not forward signal.reason: callers can put credentials in arbitrary abort reasons.
  return new DOMException('请求已取消。', 'AbortError');
}

function checkAbort(signal) {
  if (signal?.aborted) throw abortError();
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError('API 返回了无效的 JSON 数据。');
  }
}

function providerMessage(payload, apiKey) {
  const value = isRecord(payload?.error) ? payload.error.message : payload?.message;
  if (typeof value !== 'string') return '';
  let safe = value;
  for (const secret of new Set([apiKey, encodeURIComponent(apiKey), Buffer.from(apiKey).toString('base64')])) {
    safe = safe.split(secret).join('[已隐藏]');
  }
  safe = safe.replace(/Bearer\s+\S+/gi, 'Bearer [已隐藏]')
    .replace(/sk-[A-Za-z0-9_-]+/g, '[已隐藏]')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  if (/[<>]/.test(safe)) return '';
  return safe.slice(0, 200);
}

function providerError(payload, apiKey) {
  const detail = providerMessage(payload, apiKey);
  return new ApiError(`API 返回错误${detail ? `：${detail}` : '。'}`);
}

function textBlocks(content, type = 'text') {
  if (!Array.isArray(content)) throw new ApiError('API 返回的文本格式无效。');
  return content.map((part) => {
    if (!isRecord(part) || typeof part.type !== 'string') throw new ApiError('API 返回的文本格式无效。');
    // Thinking, signatures, tool calls and other non-text blocks are never answers.
    if (part.type !== type) return '';
    if (typeof part.text !== 'string') throw new ApiError('API 返回的文本格式无效。');
    return part.text;
  }).join('');
}

function openaiText(content) {
  return typeof content === 'string' ? content : textBlocks(content);
}

function dashscopeText(payload) {
  const choices = payload.output?.choices;
  if (!Array.isArray(choices)) throw new ApiError('API 响应中缺少 output.choices。');
  if (choices.length === 0) return '';
  const content = choices[0]?.message?.content;
  if (!Array.isArray(content)) throw new ApiError('API 返回的文本格式无效。');
  return content.map((part) => {
    if (!isRecord(part)) throw new ApiError('API 返回的文本格式无效。');
    if ((part.type != null && part.type !== 'text') || part.text === undefined) return '';
    if (typeof part.text !== 'string') throw new ApiError('API 返回的文本格式无效。');
    return part.text;
  }).join('');
}

function responsesText(payload) {
  if (!Array.isArray(payload?.output)) throw new ApiError('API 响应中没有有效的文本内容。');
  return payload.output.map((item) => {
    if (!isRecord(item)) throw new ApiError('API 响应格式无效。');
    return item.type === 'message' ? textBlocks(item.content, 'output_text') : '';
  }).join('');
}

function createResponseParser(protocol, emit, apiKey) {
  let hasResponseDelta = false;
  const checkError = (payload, type) => {
    if (!isRecord(payload)) throw new ApiError('API 响应格式无效。');
    if (payload.error != null || payload.type === 'error' || type === 'error' ||
        (protocol === 'dashscope' && payload.code != null && payload.code !== '')) {
      throw providerError(payload, apiKey);
    }
    if (protocol === 'responses') {
      const response = isRecord(payload.response) ? payload.response : payload;
      if (['response.failed', 'response.incomplete'].includes(type) || response.error != null ||
          ['failed', 'incomplete'].includes(response.status)) throw providerError(response, apiKey);
    }
  };
  return {
    json(payload) {
      checkError(payload, payload?.type);
      if (protocol === 'dashscope') emit(dashscopeText(payload));
      else if (protocol === 'anthropic') emit(textBlocks(payload.content));
      else if (protocol === 'responses') emit(responsesText(payload));
      else {
        if (!Array.isArray(payload.choices) || !isRecord(payload.choices[0]?.message)) {
          throw new ApiError('API 响应中没有有效的文本内容。');
        }
        emit(openaiText(payload.choices[0].message.content));
      }
    },
    event(payload, eventType) {
      const type = payload.type || eventType;
      checkError(payload, type);
      if (protocol === 'dashscope') {
        emit(dashscopeText(payload));
      } else if (protocol === 'anthropic') {
        if (type === 'message_stop') return true;
        if (type === 'content_block_start' || type === 'content_block_delta') {
          const block = type === 'content_block_start' ? payload.content_block : payload.delta;
          if (!isRecord(block) || typeof block.type !== 'string') throw new ApiError('API 流式响应格式无效。');
          if (block.type === (type === 'content_block_start' ? 'text' : 'text_delta')) {
            if (typeof block.text !== 'string') throw new ApiError('API 返回的文本格式无效。');
            emit(block.text);
          }
        }
      } else if (protocol === 'responses') {
        if (type === 'response.output_text.delta') {
          if (typeof payload.delta !== 'string') throw new ApiError('API 返回的文本格式无效。');
          emit(payload.delta);
          if (payload.delta) hasResponseDelta = true;
        } else if (type === 'response.completed') {
          // Some gateways send only the completed response. Never replay text already streamed.
          if (!hasResponseDelta) emit(responsesText(payload.response));
          return true;
        }
      } else {
        if (!Array.isArray(payload.choices)) throw new ApiError('API 流式响应缺少 choices。');
        if (payload.choices.length === 0) return;
        const choice = payload.choices[0];
        if (!isRecord(choice) || (choice.delta != null && !isRecord(choice.delta)) ||
            (choice.delta == null && typeof choice.finish_reason !== 'string')) {
          throw new ApiError('API 流式响应格式无效。');
        }
        if (choice.delta?.content != null) emit(openaiText(choice.delta.content));
      }
    },
  };
}

async function readText(reader, limit, signal) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const parts = [];
  let bytes = 0;
  while (true) {
    checkAbort(signal);
    const { done, value } = await reader.read();
    checkAbort(signal);
    if (done) break;
    bytes += value.byteLength;
    if (bytes > limit) throw new ApiError('API 响应过大，已停止接收。');
    try {
      parts.push(decoder.decode(value, { stream: true }));
    } catch {
      throw new ApiError('API 返回了无效的 UTF-8 数据。');
    }
  }
  try {
    parts.push(decoder.decode());
  } catch {
    throw new ApiError('API 返回了无效的 UTF-8 数据。');
  }
  return parts.join('');
}

async function readSse(reader, onEvent, apiKey, signal) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let lineParts = [];
  let skipLF = false;
  let data = [];
  let eventType = '';
  let finished = false;

  const dispatch = () => {
    const payload = data.join('\n');
    const type = eventType;
    const hasData = data.length > 0;
    data = [];
    eventType = '';
    if (type === 'error') {
      let error;
      try { error = JSON.parse(payload); } catch {}
      throw providerError(error, apiKey);
    }
    if (!hasData) return;
    if (payload.trim() === '[DONE]') {
      finished = true;
      return;
    }
    const event = parseJson(payload);
    if (!isRecord(event)) throw new ApiError('API 流式响应格式无效。');
    finished = onEvent(event, type) === true;
  };
  const line = (value) => {
    if (value === '') return dispatch();
    if (value.startsWith(':')) return;
    const colon = value.indexOf(':');
    const field = colon < 0 ? value : value.slice(0, colon);
    let content = colon < 0 ? '' : value.slice(colon + 1);
    if (content.startsWith(' ')) content = content.slice(1);
    if (field === 'data') data.push(content);
    if (field === 'event') eventType = content;
  };
  const consume = (text) => {
    let start = 0;
    if (skipLF && text.length > 0) {
      if (text[0] === '\n') start = 1;
      skipLF = false;
    }
    const newline = /[\r\n]/g;
    newline.lastIndex = start;
    let match;
    while (!finished && (match = newline.exec(text))) {
      lineParts.push(text.slice(start, match.index));
      const value = lineParts.join('');
      lineParts = [];
      start = match.index + 1;
      if (match[0] === '\r') {
        if (text[start] === '\n') start += 1;
        else if (start === text.length) skipLF = true;
      }
      newline.lastIndex = start;
      line(value);
    }
    if (!finished && start < text.length) lineParts.push(text.slice(start));
  };
  const decode = (value, stream) => {
    try {
      return decoder.decode(value, { stream });
    } catch {
      throw new ApiError('API 返回了无效的 UTF-8 数据。');
    }
  };

  while (!finished) {
    checkAbort(signal);
    const { done, value } = await reader.read();
    checkAbort(signal);
    if (done) {
      consume(decode(undefined, false));
      if (!finished && lineParts.length > 0) line(lineParts.join(''));
      if (!finished) dispatch();
      break;
    }
    bytes += value.byteLength;
    if (bytes > MAX_RESPONSE_BYTES) throw new ApiError('API 响应过大，已停止接收。');
    consume(decode(value, true));
  }
}

async function streamChat(options) {
  let reader;
  let controller;
  let signal;
  let abort;
  try {
    if (!isRecord(options)) throw new ApiError('请求参数无效。');
    const config = normalizeConfig(options.config);
    const messages = validateMessages(options.messages);
    if (typeof options.apiKey !== 'string' || /[\r\n]/.test(options.apiKey) ||
        !/^[\x21-\x7e]+$/.test(options.apiKey.trim())) {
      throw new ApiError('请填写有效的 API 密钥。');
    }
    const apiKey = options.apiKey.trim();
    const onDelta = options.onDelta;
    if (onDelta !== undefined && typeof onDelta !== 'function') throw new ApiError('文本回调必须是函数。');
    if (options.system !== undefined && (typeof options.system !== 'string' || options.system.length > MAX_SYSTEM_LENGTH)) {
      throw new ApiError('自定义提示词无效或过长。');
    }
    const system = (options.system || '').trim();
    if (options.signal != null && !(options.signal instanceof AbortSignal)) throw new ApiError('取消信号无效。');
    signal = options.signal;
    checkAbort(signal);
    controller = new AbortController();
    abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const response = await globalThis.fetch(getRequestEndpoint(config.baseUrl, config.protocol), {
      method: 'POST',
      redirect: 'error',
      ...buildRequest(config, messages, apiKey, system),
      signal: controller.signal,
    });
    checkAbort(signal);
    const mediaType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const isJson = mediaType === 'application/json' || /^application\/[\w.+-]+\+json$/.test(mediaType);
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw new ApiError('API 密钥无效或无访问权限，请检查密钥和模型权限。');
      if (response.status === 429) throw new ApiError('API 配额不足或请求过于频繁，请检查余额或稍后重试。');
      let detail = '';
      if (isJson && response.body) {
        reader = response.body.getReader();
        try {
          detail = providerMessage(JSON.parse(await readText(reader, 16 * 1024, signal)), apiKey);
        } catch {}
        checkAbort(signal);
      }
      throw new ApiError(`API 请求失败（HTTP ${response.status}）${detail ? `：${detail}` : '。'}`);
    }
    if (!response.body) throw new ApiError('API 未返回任何文本。');
    reader = response.body.getReader();
    const parts = [];
    let outputBytes = 0;
    const emit = (text) => {
      checkAbort(signal);
      if (!text) return;
      outputBytes += Buffer.byteLength(text, 'utf8');
      if (outputBytes > MAX_OUTPUT_BYTES) throw new ApiError('回答超过 2 MiB，已停止接收。');
      parts.push(text);
      if (onDelta) {
        try { onDelta(text); } catch { throw new ApiError('接收回答时发生错误。'); }
      }
      checkAbort(signal);
    };
    const parser = createResponseParser(config.protocol, emit, apiKey);
    if (isJson) {
      parser.json(parseJson(await readText(reader, MAX_RESPONSE_BYTES, signal)));
    } else if (mediaType === 'text/event-stream') {
      await readSse(reader, parser.event, apiKey, signal);
    } else {
      throw new ApiError('API 返回了不支持的响应格式。');
    }
    checkAbort(signal);
    const output = parts.join('');
    if (!output.trim()) throw new ApiError('API 未返回任何文本。');
    return output;
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') throw abortError();
    if (error instanceof ApiError) throw error;
    throw new ApiError('请求失败，请检查网络连接和 API 地址。');
  } finally {
    if (abort) signal?.removeEventListener('abort', abort);
    controller?.abort();
    if (reader) {
      try { await reader.cancel(); } catch {}
      reader.releaseLock();
    }
  }
}

module.exports = { normalizeConfig, getChatEndpoint, getRequestEndpoint, validateMessages, streamChat };
