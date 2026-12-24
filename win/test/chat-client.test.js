'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ChatClient } = require('../src/shared/chat-client');
const { ContextBuilder } = require('../src/shared/context');
const { ChatError, CancelledError } = require('../src/shared/errors');

const streamFetch = (payload, { chunkSize = 1, status = 200 } = {}) => async (_url, init) => {
  const bytes = Buffer.from(payload, 'utf8');
  let closed = false;
  const stream = new ReadableStream({
    start(controller) {
      if (init.signal) {
        init.signal.addEventListener('abort', () => {
          if (closed) return;
          closed = true;
          try { controller.error(new DOMException('Aborted', 'AbortError')); } catch { /* 已关闭 */ }
        });
      }
      for (let i = 0; i < bytes.length; i += chunkSize) {
        controller.enqueue(new Uint8Array(bytes.subarray(i, i + chunkSize)));
      }
      closed = true;
      controller.close();
    },
  });
  return new Response(stream, { status, headers: { 'Content-Type': 'text/event-stream' } });
};

const hangingFetch = () => (_url, init) => new Promise((_resolve, reject) => {
  if (init.signal) {
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
  }
});

/** 先发一段内容然后停住不关闭，用于验证空闲/总时长超时与取消。 */
const stallingFetch = (firstChunk) => (_url, init) => new Promise((resolve) => {
  const bytes = Buffer.from(firstChunk, 'utf8');
  let controllerRef = null;
  let closed = false;
  const stream = new ReadableStream({
    start(controller) {
      controllerRef = controller;
      const handleAbort = () => {
        if (closed) return;
        closed = true;
        try { controller.error(new DOMException('Aborted', 'AbortError')); } catch { /* 已关闭 */ }
      };
      if (init.signal) {
        if (init.signal.aborted) handleAbort();
        else init.signal.addEventListener('abort', handleAbort);
      }
      controller.enqueue(new Uint8Array(bytes));
    },
  });
  resolve(new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
  void controllerRef;
});

const collect = async (iterable) => {
  const events = [];
  for await (const event of iterable) events.push(event);
  return events;
};

test('地址拼接：保留路径、放行远程 HTTP（标记为明文）并按原因拒绝非法 URL', () => {
  assert.equal(ChatClient.endpoint('https://ark.cn-beijing.volces.com/api/v3/'),
    'https://ark.cn-beijing.volces.com/api/v3/chat/completions');
  assert.equal(new URL(ChatClient.endpoint('https://api.deepseek.com')).pathname, '/chat/completions');
  assert.equal(ChatClient.endpoint('http://localhost:11434/v1'), 'http://localhost:11434/v1/chat/completions');
  assert.equal(ChatClient.endpoint('http://127.0.0.1:1234/v1'), 'http://127.0.0.1:1234/v1/chat/completions');
  assert.equal(ChatClient.isLocalEndpoint('http://[::1]:8080/v1'), true);

  // 远程 OpenAI 兼容服务（自建 / 内网）允许明文 HTTP，但会被标记为 insecure，由上层先征得同意
  assert.equal(ChatClient.endpoint('http://ai-m.internal:8000/v1'), 'http://ai-m.internal:8000/v1/chat/completions');
  assert.equal(ChatClient.isInsecureEndpoint('http://ai-m.internal:8000/v1'), true);
  assert.equal(ChatClient.isInsecureEndpoint('http://10.0.0.5:8000/v1'), true);
  assert.equal(ChatClient.isInsecureEndpoint('https://api.deepseek.com'), false);
  assert.equal(ChatClient.isInsecureEndpoint('http://localhost:11434/v1'), false);
  assert.equal(ChatClient.isInsecureEndpoint('not a url'), false);

  // 粘贴脏字符：零宽字符、全角冒号斜杠、首尾空白会被清理；真正的空格必须报错而不是被悄悄删掉
  assert.equal(ChatClient.normalizeBase('  http\u200b://ai-m.internal/v1  '), 'http://ai-m.internal/v1');
  assert.equal(ChatClient.endpoint('http：／／ai-m.internal/v1'), 'http://ai-m.internal/v1/chat/completions');
  assert.throws(() => ChatClient.endpoint('http://ai-m t/v1'), (error) => error instanceof ChatError && error.code === 'urlWhitespace');

  const cases = [
    ['https://user:secret@example.com', 'urlCredentials'],
    ['https://example.com?key=x', 'urlQuery'],
    ['https://example.com/#fragment', 'urlQuery'],
    ['', 'invalidURL'],
    ['ai-m.internal/v1', 'invalidURL'],
    ['ftp://example.com', 'urlScheme'],
  ];
  for (const [url, code] of cases) {
    assert.throws(() => ChatClient.endpoint(url), (error) => error instanceof ChatError && error.code === code, url);
  }
});

test('请求体只发送支持的字段：stream_options、thinking、本机免密钥与多模态编码', () => {
  const provider = { id: 'doubao', kind: 'doubao', name: '豆包', baseURL: 'https://example.com/api/v3' };
  const model = { id: 'm1', providerID: 'doubao', name: '测试', modelID: 'user-model', supportsThinking: true, supportsVision: false };
  const spec = ChatClient.buildRequest({ provider, model, key: 'unit-test-placeholder', messages: [] });
  assert.equal(spec.url, 'https://example.com/api/v3/chat/completions');
  assert.equal(spec.headers.Authorization, 'Bearer unit-test-placeholder');
  assert.equal(spec.headers.Accept, 'text/event-stream');
  assert.equal(spec.body.stream_options, undefined);
  assert.deepEqual(spec.body.thinking, { type: 'disabled' });
  assert.equal(spec.body.model, 'user-model');
  const enabled = ChatClient.buildRequest({ provider, model, key: 'k', messages: [], thinkingEnabled: true });
  assert.deepEqual(enabled.body.thinking, { type: 'enabled' });

  const deepSeek = { id: 'deepseek-flash', providerID: 'deepseek', name: 'Flash', modelID: 'deepseek-flash', supportsThinking: true };
  const dsSpec = ChatClient.buildRequest({ provider: { id: 'deepseek', kind: 'deepSeek', baseURL: 'https://api.deepseek.com' }, model: deepSeek, key: 'k', messages: [] });
  assert.deepEqual(dsSpec.body.stream_options, { include_usage: true });
  const nonStream = ChatClient.buildRequest({ provider: { id: 'deepseek', kind: 'deepSeek', baseURL: 'https://api.deepseek.com' }, model: deepSeek, key: 'k', messages: [], stream: false, maxTokens: 1 });
  assert.equal(nonStream.body.stream_options, undefined);
  assert.equal(nonStream.body.stream, false);
  assert.equal(nonStream.body.max_tokens, 1);
  assert.equal(nonStream.headers.Accept, 'application/json');

  const local = { id: 'ollama', kind: 'custom', name: 'Ollama', baseURL: 'http://localhost:11434/v1' };
  const localModel = { id: 'm2', providerID: 'ollama', name: 'Local', modelID: 'llama3', supportsThinking: false, supportsVision: true };
  const attachment = { id: '1', filename: '1.jpg', mimeType: 'image/jpeg', width: 10, height: 10 };
  const visionMessages = ContextBuilder.build([], '看图', [attachment], { dataURIResolver: () => 'data:image/jpeg;base64,AA==' });
  const localSpec = ChatClient.buildRequest({ provider: local, model: localModel, key: null, messages: visionMessages });
  assert.equal(localSpec.headers.Authorization, undefined);
  assert.equal(localSpec.body.thinking, undefined);
  assert.equal(localSpec.body.stream_options, undefined);
  const parts = localSpec.body.messages.at(-1).content;
  assert.equal(parts.length, 2);
  assert.equal(parts[0].type, 'text');
  assert.equal(parts[1].type, 'image_url');
  assert.equal(parts[1].image_url.url, 'data:image/jpeg;base64,AA==');
});

test('错误状态不自动重试，映射为对应错误码', () => {
  assert.doesNotThrow(() => ChatClient.validateStatus(200));
  assert.doesNotThrow(() => ChatClient.validateStatus(204));
  const cases = [[401, 'unauthorized'], [403, 'forbidden'], [429, 'rateLimited'], [500, 'serverError'], [503, 'serverError'], [404, 'http'], [302, 'http']];
  for (const [code, expected] of cases) {
    assert.throws(() => ChatClient.validateStatus(code), (error) => error instanceof ChatError && error.code === expected, String(code));
  }
});

test('流式正文、中文分块、终结与用量', async () => {
  const payload = 'data: {"choices":[{"delta":{"content":"你好🌿"}}]}\r\n\r\n'
    + 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n'
    + 'data: {"choices":[],"usage":{"total_tokens":7}}\n\n'
    + 'data: [DONE]\n\n';
  for (const chunkSize of [1, 2, 3, 5, 64]) {
    const client = new ChatClient({ fetchImpl: streamFetch(payload, { chunkSize }) });
    const events = await collect(client.stream({ url: 'https://unit.test/chat/completions', headers: {}, body: {} }));
    assert.deepEqual(events, [
      { type: 'text', value: '你好🌿' },
      { type: 'finish', value: 'stop' },
      { type: 'usage', value: 7 },
      { type: 'done' },
    ], `chunkSize ${chunkSize}`);
  }
});

test('异常 EOF 判失败，有 finish_reason 可正常完成', async () => {
  const eofClient = new ChatClient({ fetchImpl: streamFetch('data: {"choices":[{"delta":{"content":"未完"}}]}\n\n') });
  await assert.rejects(collect(eofClient.stream({ url: 'https://unit.test/', headers: {}, body: {} })),
    (error) => error instanceof ChatError && error.code === 'unexpectedEOF');

  const finishClient = new ChatClient({ fetchImpl: streamFetch('data: {"choices":[{"delta":{"content":"已完"},"finish_reason":"stop"}]}\n\n') });
  const events = await collect(finishClient.stream({ url: 'https://unit.test/', headers: {}, body: {} }));
  assert.equal(events.map((e) => e.value || e.type).join('|'), '已完|stop');
});

test('HTTP 错误映射（401/403/429/503）', async () => {
  for (const [status, expected] of [[401, 'unauthorized'], [403, 'forbidden'], [429, 'rateLimited'], [503, 'serverError']]) {
    const client = new ChatClient({ fetchImpl: streamFetch('', { status }) });
    await assert.rejects(collect(client.stream({ url: 'https://unit.test/', headers: {}, body: {} })),
      (error) => error instanceof ChatError && error.code === expected, String(status));
  }
});

test('首字节、流空闲与总时长分别限制', async () => {
  const first = new ChatClient({ fetchImpl: hangingFetch(), timeouts: { firstByte: 0.08, idle: 1, total: 5 } });
  await assert.rejects(collect(first.stream({ url: 'https://unit.test/', headers: {}, body: {} })),
    (error) => error instanceof ChatError && error.code === 'firstByteTimeout');

  const idle = new ChatClient({ fetchImpl: stallingFetch('data: {"choices":[{"delta":{"content":"半"}}]}\n\n'), timeouts: { firstByte: 1, idle: 0.1, total: 5 } });
  await assert.rejects(collect(idle.stream({ url: 'https://unit.test/', headers: {}, body: {} })),
    (error) => error instanceof ChatError && error.code === 'idleTimeout');

  const total = new ChatClient({ fetchImpl: stallingFetch('data: {"choices":[{"delta":{"content":"半"}}]}\n\n'), timeouts: { firstByte: 1, idle: 5, total: 0.12 } });
  await assert.rejects(collect(total.stream({ url: 'https://unit.test/', headers: {}, body: {} })),
    (error) => error instanceof ChatError && error.code === 'totalTimeout');
});

test('消费者取消不会继续请求：抛出 CancelledError', async () => {
  const client = new ChatClient({ fetchImpl: hangingFetch(), timeouts: { firstByte: 5, idle: 5, total: 10 } });
  const controller = new AbortController();
  const pending = collect(client.stream({ url: 'https://unit.test/', headers: {}, body: {} }, { signal: controller.signal }));
  setTimeout(() => controller.abort(), 30);
  await assert.rejects(pending, (error) => error instanceof CancelledError);

  const already = new AbortController();
  already.abort();
  await assert.rejects(collect(client.stream({ url: 'https://unit.test/', headers: {}, body: {} }, { signal: already.signal })),
    (error) => error instanceof CancelledError);
});

test('提前结束迭代会取消底层读取', async () => {
  const payload = 'data: {"choices":[{"delta":{"content":"第一段"}}]}\n\n'
    + 'data: {"choices":[{"delta":{"content":"第二段"}}]}\n\n'
    + 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n';
  let cancelled = false;
  const fetchImpl = async () => {
    const bytes = Buffer.from(payload, 'utf8');
    const stream = new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 4) controller.enqueue(new Uint8Array(bytes.subarray(i, i + 4)));
      },
      cancel() { cancelled = true; },
    });
    return new Response(stream, { status: 200 });
  };
  const client = new ChatClient({ fetchImpl });
  const iterator = client.stream({ url: 'https://unit.test/', headers: {}, body: {} });
  const first = await iterator.next();
  assert.deepEqual(first.value, { type: 'text', value: '第一段' });
  await iterator.return();
  assert.equal(cancelled, true);
});

test('检测可用模型：/models 地址、鉴权头、解析与去重排序、错误映射', async () => {
  assert.equal(ChatClient.modelsEndpoint('https://api.deepseek.com'), 'https://api.deepseek.com/models');
  assert.equal(ChatClient.modelsEndpoint('https://ark.cn-beijing.volces.com/api/v3/'), 'https://ark.cn-beijing.volces.com/api/v3/models');
  assert.equal(ChatClient.modelsEndpoint('http://127.0.0.1:1234/v1'), 'http://127.0.0.1:1234/v1/models');
  assert.equal(ChatClient.modelsEndpoint('http://example.com/v1'), 'http://example.com/v1/models');
  assert.throws(() => ChatClient.modelsEndpoint('http://example.com/v1?key=x'), (error) => error instanceof ChatError && error.code === 'urlQuery');

  const seen = [];
  const client = new ChatClient({
    fetchImpl: async (url, init) => {
      seen.push({ url, method: init.method, auth: init.headers.Authorization });
      return new Response(JSON.stringify({
        object: 'list',
        data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }, { id: 'deepseek-chat' }, { id: '  ' }, { nope: 1 }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  const models = await client.listModels({ baseURL: 'https://api.deepseek.com' }, 'sk-unit');
  assert.deepEqual(models, ['deepseek-chat', 'deepseek-reasoner']);
  assert.deepEqual(seen, [{ url: 'https://api.deepseek.com/models', method: 'GET', auth: 'Bearer sk-unit' }]);

  // 本机免密钥与 Ollama 风格 models[].name
  let localAuth = 'unset';
  const local = new ChatClient({
    fetchImpl: async (_url, init) => {
      localAuth = init.headers.Authorization;
      return new Response(JSON.stringify({ models: [{ name: 'qwen2.5:7b' }, { name: 'llama3' }] }), { status: 200 });
    },
  });
  assert.deepEqual(await local.listModels({ baseURL: 'http://localhost:11434/v1' }, null), ['llama3', 'qwen2.5:7b']);
  assert.equal(localAuth, undefined);

  const bad = new ChatClient({ fetchImpl: async () => new Response('{}', { status: 401 }) });
  await assert.rejects(bad.listModels({ baseURL: 'https://unit.test' }, 'k'), (error) => error instanceof ChatError && error.code === 'unauthorized');
  const weird = new ChatClient({ fetchImpl: async () => new Response('{"ok":true}', { status: 200 }) });
  await assert.rejects(weird.listModels({ baseURL: 'https://unit.test' }, 'k'), (error) => error instanceof ChatError && error.code === 'malformedStream');
  const slow = new ChatClient({ fetchImpl: hangingFetch() });
  await assert.rejects(slow.listModels({ baseURL: 'https://unit.test' }, 'k', { timeoutMs: 60 }),
    (error) => error instanceof ChatError && error.code === 'requestTimeout');
});

test('测试连接：成功返回耗时，鉴权失败抛错，空响应与超时分别映射', async () => {
  const provider = { id: 'ok', kind: 'custom', name: 'OK', baseURL: 'https://unit.test/ping' };
  const model = { id: 'm', providerID: 'ok', name: 'M', modelID: 'm', supportsThinking: false };
  const okClient = new ChatClient({
    fetchImpl: async () => new Response('{"choices":[{"message":{"content":"ok"}}]}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
  });
  const ms = await okClient.testConnection(provider, model, 'k');
  assert.ok(ms >= 1);

  const badClient = new ChatClient({ fetchImpl: async () => new Response('{}', { status: 401 }) });
  await assert.rejects(badClient.testConnection(provider, model, 'k'), (error) => error instanceof ChatError && error.code === 'unauthorized');

  const emptyClient = new ChatClient({ fetchImpl: async () => new Response('', { status: 200 }) });
  await assert.rejects(emptyClient.testConnection(provider, model, 'k'), (error) => error instanceof ChatError && error.code === 'malformedStream');

  const slowClient = new ChatClient({ fetchImpl: hangingFetch() });
  await assert.rejects(slowClient.testConnection(provider, model, 'k', { timeoutMs: 60 }),
    (error) => error instanceof ChatError && error.code === 'requestTimeout');
});
