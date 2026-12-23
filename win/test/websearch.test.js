'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppState } = require('../src/main/state');
const { ChatStore } = require('../src/main/store');
const { Prefs } = require('../src/main/prefs');
const { ChatClient } = require('../src/shared/chat-client');
const { ChatError } = require('../src/shared/errors');
const { parseChunkEvents } = require('../src/shared/sse');
const {
  declaredTools, supportsWebSearch, documentedModel, isToolRejection,
  applyServerToolEvent, normalizeServerToolCalls, summarize, summaryText,
} = require('../src/shared/web-tools');

const TOOLS = [{ type: 'deepseek_web_search' }, { type: 'deepseek_read_url' }];

function createHarness(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cornertalk-web-'));
  const store = new ChatStore({ path: path.join(dir, 'chat.sqlite') });
  const prefs = new Prefs(path.join(dir, 'preferences.json'));
  const keys = new Map([['provider.deepseek', 'sk-test']]);
  const secrets = {
    async read(ref) { return keys.has(ref) ? keys.get(ref) : null; },
    async save(value, ref) { keys.set(ref, value); },
    async remove(ref) { keys.delete(ref); },
  };
  const attachments = {
    maxAttachmentsPerMessage: 4,
    dataURI: () => 'data:image/png;base64,AA==',
    remove: () => {},
    exists: () => true,
  };
  const calls = { specs: [] };
  let streamImpl = overrides.stream || (async function* stream() {
    yield { type: 'text', value: '回答' };
    yield { type: 'finish', value: 'stop' };
    yield { type: 'done' };
  });
  const client = {
    async *stream(spec) {
      calls.specs.push(spec);
      yield* streamImpl(spec);
    },
    async testConnection() { return 5; },
    async listModels() { return ['deepseek-flash']; },
  };
  const state = new AppState({
    store, prefs, secrets, attachments, client,
    askUI: async () => true,
    onState: () => {},
  });
  return {
    state, store, prefs, keys, calls, dir,
    setStream(fn) { streamImpl = fn; },
    async cleanup() {
      await state.shutdown();
      store.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function finish(state) {
  const generation = state.generation;
  if (generation && generation.promise) await generation.promise;
}

test('SSE：联网工具的流式事件、最终 server_tool_calls 与 annotations', () => {
  const started = '{"choices":[{"delta":{"server_tool_event":{"type":"call_started","step":0,"call":{"index":0,"id":"srvtoolu_s_1","type":"deepseek_web_search","kind":"search","action":{"type":"search","queries":["TCL AI 大会"]}}}}}]}';
  assert.deepEqual(parseChunkEvents(started), [{
    type: 'toolEvent',
    value: {
      type: 'call_started', step: 0,
      call: {
        index: 0, id: 'srvtoolu_s_1', type: 'deepseek_web_search', kind: 'search',
        action: { type: 'search', queries: ['TCL AI 大会'] },
      },
    },
  }]);

  const last = JSON.stringify({
    choices: [{
      delta: {
        content: '',
        annotations: [{ type: 'url_citation', url_citation: { url: 'https://example.com/a', title: 'A', start_index: 0, end_index: 4 } }],
        server_tool_calls: [{ index: 0, reasoning_content: '', calls: [{ index: 0, id: 'srvtoolu_s_1', type: 'deepseek_web_search', kind: 'search', action: { type: 'search', queries: ['x'] }, status: 'completed', sources: [{ type: 'url', url: 'https://example.com/a', title: 'A' }] }] }],
      },
      finish_reason: 'stop',
    }],
  });
  const events = parseChunkEvents(last);
  assert.deepEqual(events.map((item) => item.type), ['toolCalls', 'annotations', 'finish']);
  assert.equal(events[0].value[0].calls[0].sources[0].url, 'https://example.com/a');
});

test('请求体：DeepSeek 官方接口的模型都声明联网工具（不限 flash），其他服务商不声明', () => {
  const provider = { id: 'deepseek', kind: 'deepSeek', name: 'DeepSeek', baseURL: 'https://api.deepseek.com' };
  const flash = { id: 'm1', providerID: 'deepseek', name: 'Flash', modelID: 'deepseek-flash' };
  const pro = { id: 'm2', providerID: 'deepseek', name: 'Pro', modelID: 'deepseek-v4-pro' };
  const custom = { id: 'c1', kind: 'custom', name: 'Other', baseURL: 'https://example.com/v1' };

  // 官方文档只点名 deepseek-flash，但 V4 Pro 在网页端同样能联网；不支持时由 400/422 触发自动降级。
  assert.equal(supportsWebSearch(provider, flash), true);
  assert.equal(supportsWebSearch(provider, pro), true);
  assert.equal(supportsWebSearch(custom, flash), false);
  assert.equal(supportsWebSearch(null, flash), false);
  assert.equal(documentedModel(flash), true);
  assert.equal(documentedModel(pro), false);

  const on = ChatClient.buildRequest({ provider, model: flash, key: 'k', messages: [], webSearch: true });
  assert.deepEqual(on.body.tools, TOOLS);
  assert.equal(on.body.tool_choice, undefined);
  assert.deepEqual(declaredTools(), TOOLS);

  const proOn = ChatClient.buildRequest({ provider, model: pro, key: 'k', messages: [], webSearch: true });
  assert.deepEqual(proOn.body.tools, TOOLS);

  const off = ChatClient.buildRequest({ provider, model: flash, key: 'k', messages: [], webSearch: false });
  assert.equal(off.body.tools, undefined);

  const other = ChatClient.buildRequest({ provider: custom, model: flash, key: 'k', messages: [], webSearch: true });
  assert.equal(other.body.tools, undefined);

  assert.equal(isToolRejection(400, '{"error":{"message":"tools: other tools cannot be used together"}}'), true);
  assert.equal(isToolRejection(422, ''), true);
  assert.equal(isToolRejection(400, '{"error":{"message":"model not found"}}'), false);
  assert.equal(isToolRejection(401, 'unauthorized'), false);
});

test('工具事件合并与摘要：搜索、打开网页、阅读链接、失败与来源去重', () => {
  let steps = applyServerToolEvent([], {
    type: 'call_started', step: 0,
    call: { index: 0, id: 'a', type: 'deepseek_web_search', kind: 'search', action: { type: 'search', queries: ['q1', 'q2'] } },
  });
  steps = applyServerToolEvent(steps, {
    type: 'call_completed', step: 0,
    call: {
      index: 0, id: 'a', status: 'completed',
      sources: [{ type: 'url', url: 'https://a.example', title: 'A', site_name: 'A 站' }],
    },
  });
  steps = applyServerToolEvent(steps, {
    type: 'call_completed', step: 1,
    call: {
      index: 0, id: 'b', type: 'deepseek_read_url', kind: 'read_link', status: 'failed',
      action: { type: 'read_link', url: 'https://b.example' }, error: { code: 'url_not_accessible' },
    },
  });
  assert.equal(steps.length, 2);
  assert.equal(steps[0].calls[0].status, 'completed');
  assert.equal(steps[0].calls[0].sources.length, 1);

  const normalized = normalizeServerToolCalls(steps);
  const summary = summarize(normalized, [{ type: 'url_citation', url_citation: { url: 'https://a.example', title: 'A' } }]);
  assert.equal(summary.searches, 1);
  assert.equal(summary.links, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.sources.length, 1, '同一 URL 只保留一条');
  assert.equal(summary.sources[0].siteName, 'A 站');
  assert.equal(summaryText(summary), '已搜索 1 次 · 阅读 1 个链接');
  assert.match(summary.items[0].text, /q1、q2/);
  assert.equal(normalizeServerToolCalls(null).length, 0);
});

test('存储：联网开关与服务端工具块可持久化，旧库升级后自动补列', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cornertalk-webstore-'));
  const file = path.join(dir, 'chat.sqlite');
  try {
    const store = new ChatStore({ path: file });
    const now = new Date();
    store.saveConversation({
      id: 'c1', title: '联网', modelID: 'deepseek-flash', draft: '', createdAt: now, updatedAt: now,
      isPinned: false, thinkingEnabled: false, webSearchEnabled: true,
    });
    store.saveMessage({
      id: 'a1', conversationID: 'c1', turnID: 't1', role: 'assistant', content: '答', reasoning: '',
      status: 'complete', providerID: 'deepseek', modelID: 'deepseek-flash', actualModel: 'deepseek-flash',
      createdAt: now, error: null, finishReason: 'stop', totalTokens: 10, attachments: [],
      serverToolCalls: [{ index: 0, reasoning_content: '', calls: [{ index: 0, id: 'x', signature: 'sig' }] }],
      annotations: [{ type: 'url_citation', url_citation: { url: 'https://a.example' } }],
    });
    store.close();

    const reopened = new ChatStore({ path: file });
    assert.equal(reopened.snapshot().conversations[0].webSearchEnabled, true);
    const message = reopened.messages('c1')[0];
    assert.equal(message.serverToolCalls[0].calls[0].signature, 'sig');
    assert.equal(message.annotations[0].url_citation.url, 'https://a.example');
    assert.equal(reopened.hasMigration('v3_web_search'), true);
    assert.equal(reopened.hasMigration('v4_web_search_default_on'), true);
    reopened.close();

    // 缺字段的旧写入方式仍然兼容
    const legacy = new ChatStore({ path: file });
    legacy.saveMessage({
      id: 'a2', conversationID: 'c1', turnID: 't2', role: 'assistant', content: '旧', reasoning: '',
      status: 'complete', providerID: 'deepseek', modelID: 'deepseek-flash', actualModel: 'deepseek-flash',
      createdAt: new Date(), error: null, finishReason: null, totalTokens: null, attachments: [],
    });
    const stored = legacy.messages('c1').find((item) => item.id === 'a2');
    assert.deepEqual(stored.serverToolCalls, []);
    assert.deepEqual(stored.annotations, []);
    legacy.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('模型不可用时给出原因与一键修复：服务商被停用后可直接启用', async () => {
  const h = createHarness();
  try {
    const { state } = h;
    // 复现真实数据：DeepSeek 服务商被停用，两个内置模型都不可用
    state.store.saveProvider({
      id: 'deepseek', kind: 'deepSeek', name: 'DeepSeek', baseURL: 'https://api.deepseek.com', enabled: false,
    });
    await state.load();

    assert.equal(state.enabledModels.length, 0);
    const availability = state.viewState().modelAvailability['deepseek-flash'];
    assert.equal(availability.usable, false);
    assert.equal(availability.reason, 'providerDisabled');
    assert.match(state.notice, /服务商「DeepSeek」已停用/);
    assert.equal(state.noticeAction.label, '启用服务商');
    assert.equal(state.noticeAction.command, 'settings:setProviderEnabled');

    await state.setProviderEnabled('deepseek', true);
    assert.equal(state.modelAvailability(state.selectedModel).usable, true);
    assert.equal(state.enabledModels.length, 2);

    // 停用单个模型也能一键恢复
    await state.setModelEnabled('deepseek-pro', false);
    assert.equal(state.modelAvailability(state.models.find((m) => m.id === 'deepseek-pro')).reason, 'modelDisabled');
    await state.setModelEnabled('deepseek-pro', true);
    assert.equal(state.modelAvailability(state.models.find((m) => m.id === 'deepseek-pro')).usable, true);

    await assert.rejects(state.setProviderEnabled('missing', true), (error) => error.code === 'providerNotFound');
    await assert.rejects(state.setModelEnabled('missing', true), (error) => error.code === 'modelNotFound');
  } finally {
    await h.cleanup();
  }
});

test('联网搜索：请求声明工具、累积工具块与引用，并在下一轮原样回传', async () => {
  const h = createHarness();
  try {
    const { state, calls, store } = h;
    await state.load();
    assert.equal(state.webSearchAvailable, true);
    // 新对话默认开启联网（工具本身不计费，只计模型 Token）
    assert.equal(state.selectedConversation.webSearchEnabled, true);
    assert.equal(state.viewState().webSearchEnabled, true);

    await state.toggleWebSearch();
    assert.equal(state.selectedConversation.webSearchEnabled, false, '点一下即关闭');
    await state.toggleWebSearch();
    assert.equal(state.selectedConversation.webSearchEnabled, true);

    h.setStream(async function* stream() {
      yield {
        type: 'toolEvent',
        value: {
          type: 'call_started', step: 0,
          call: {
            index: 0, id: 'srvtoolu_s_1', type: 'deepseek_web_search', kind: 'search',
            action: { type: 'search', queries: ['2026 TCL AI 技术大会'] },
          },
        },
      };
      yield {
        type: 'toolEvent',
        value: {
          type: 'call_completed', step: 0,
          call: {
            index: 0, id: 'srvtoolu_s_1', status: 'completed',
            sources: [{ type: 'url', url: 'https://example.com/tcl', title: 'TCL 大会', site_name: '示例' }],
          },
        },
      };
      yield { type: 'text', value: '大会在珠海举行。' };
      yield {
        type: 'toolCalls',
        value: [{
          index: 0, reasoning_content: '',
          calls: [{
            index: 0, id: 'srvtoolu_s_1', type: 'deepseek_web_search', kind: 'search',
            action: { type: 'search', queries: ['2026 TCL AI 技术大会'] }, status: 'completed',
            sources: [{ type: 'url', url: 'https://example.com/tcl', title: 'TCL 大会', site_name: '示例' }],
          }],
        }],
      };
      yield { type: 'annotations', value: [{ type: 'url_citation', url_citation: { url: 'https://example.com/tcl', title: 'TCL 大会', start_index: 0, end_index: 4 } }] };
      yield { type: 'finish', value: 'stop' };
      yield { type: 'done' };
    });

    state.setDraft('帮我查一下 2026 TCL AI 技术大会');
    await state.send();
    await finish(state);

    assert.equal(calls.specs.length, 1);
    assert.deepEqual(calls.specs[0].body.tools, TOOLS);
    const answer = state.messages.at(-1);
    assert.equal(answer.status, 'complete');
    assert.equal(answer.serverToolCalls.length, 1);
    assert.equal(answer.serverToolCalls[0].calls[0].sources[0].url, 'https://example.com/tcl');
    assert.equal(answer.annotations.length, 1);

    // 落库后重启仍可展示与回传
    const persisted = store.messages(state.selectedID).at(-1);
    assert.equal(persisted.serverToolCalls[0].calls[0].id, 'srvtoolu_s_1');

    // 第二轮：历史里的 assistant 消息带 server_tool_calls 原样回传
    h.setStream(async function* stream() {
      yield { type: 'text', value: '好的。' };
      yield { type: 'finish', value: 'stop' };
      yield { type: 'done' };
    });
    state.setDraft('再补充两句');
    await state.send();
    await finish(state);
    const history = calls.specs[1].body.messages;
    const assistant = history.find((item) => item.role === 'assistant');
    assert.ok(assistant, '历史里应包含上一轮助手消息');
    assert.equal(assistant.server_tool_calls[0].calls[0].id, 'srvtoolu_s_1');
  } finally {
    await h.cleanup();
  }
});

test('联网搜索：V4 Pro 同样可声明工具；非 DeepSeek 服务商不可用且开关不会静默打开', async () => {
  const h = createHarness();
  try {
    const { state, calls } = h;
    await state.load();
    await state.switchModel('deepseek-pro', false);
    assert.equal(state.webSearchAvailable, true, 'V4 Pro 也允许声明联网工具');
    assert.equal(state.webSearchReason, 'ok');

    state.setDraft('查一下今天的新闻');
    await state.send();
    await finish(state);
    assert.deepEqual(calls.specs.at(-1).body.tools, TOOLS);

    // 换成自定义服务商：不允许声明，点了开关只解释原因
    state.store.saveProvider({ id: 'other', kind: 'custom', name: 'Other', baseURL: 'https://example.com/v1', enabled: true });
    state.store.saveModel({
      id: 'other-model', providerID: 'other', name: 'Other', modelID: 'gpt-x',
      enabled: true, isDefault: false, supportsThinking: false, supportsVision: false,
    });
    state.reload();
    await state.switchModel('other-model', true);
    assert.equal(state.webSearchAvailable, false);
    assert.equal(state.webSearchReason, 'provider');
    const before = state.selectedConversation.webSearchEnabled;
    await state.toggleWebSearch();
    assert.equal(state.selectedConversation.webSearchEnabled, before, '不支持时不静默改开关');
    assert.match(state.notice, /不支持服务端联网搜索/);
  } finally {
    await h.cleanup();
  }
});

test('联网搜索：服务商以 400 拒绝工具时自动去掉 tools 重发，并记住该模型不支持', async () => {
  const h = createHarness();
  try {
    const { state, calls, prefs } = h;
    await state.load();
    await state.switchModel('deepseek-pro', false);

    let attempt = 0;
    h.setStream(async function* stream(spec) {
      attempt += 1;
      if (attempt === 1) {
        const error = new ChatError('http', 400, '{"error":{"message":"tools: deepseek_web_search is not supported"}}');
        throw error;
      }
      yield { type: 'text', value: '没有联网也能回答。' };
      yield { type: 'finish', value: 'stop' };
      yield { type: 'done' };
    });

    state.setDraft('帮我查一下 2026 TCL AI 技术大会');
    await state.send();
    await finish(state);

    assert.equal(calls.specs.length, 2, '第一次带 tools，失败后重发一次');
    assert.deepEqual(calls.specs[0].body.tools, TOOLS);
    assert.equal(calls.specs[1].body.tools, undefined, '重发时不再声明工具');
    const answer = state.messages.at(-1);
    assert.equal(answer.status, 'complete');
    assert.equal(answer.content, '没有联网也能回答。');
    assert.match(state.notice, /不支持联网搜索/);
    assert.deepEqual(prefs.get('webSearchRejectedModels'), ['deepseek-pro']);

    // 记住之后：开关显示为不可用，再点只解释原因，不再白发一次失败请求
    assert.equal(state.webSearchAvailable, false);
    assert.equal(state.webSearchReason, 'rejected');
    await state.toggleWebSearch();
    assert.match(state.notice, /拒绝过联网工具/);

    h.setStream(async function* stream() {
      yield { type: 'text', value: '第二次。' };
      yield { type: 'finish', value: 'stop' };
      yield { type: 'done' };
    });
    state.setDraft('再问一句');
    await state.send();
    await finish(state);
    assert.equal(calls.specs.at(-1).body.tools, undefined);
  } finally {
    await h.cleanup();
  }
});

test('联网搜索：已有会话升级后默认打开联网开关', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cornertalk-webv4-'));
  const file = path.join(dir, 'chat.sqlite');
  let reopened = null;
  try {
    const store = new ChatStore({ path: file });
    const now = new Date();
    store.saveConversation({
      id: 'c1', title: '旧会话', modelID: 'deepseek-flash', draft: '', createdAt: now, updatedAt: now,
      isPinned: false, thinkingEnabled: false, webSearchEnabled: false,
    });
    // 模拟「v3 时代」的旧库：撤销 v4 记录后重新打开，迁移应当把所有会话的联网开关打开。
    store.db.prepare("DELETE FROM schema_migrations WHERE name = 'v4_web_search_default_on'").run();
    store.close();

    reopened = new ChatStore({ path: file });
    assert.equal(reopened.hasMigration('v4_web_search_default_on'), true);
    assert.equal(reopened.snapshot().conversations[0].webSearchEnabled, true);
    reopened.close();
    reopened = null;
  } finally {
    if (reopened) { try { reopened.close(); } catch { /* 已关闭 */ } }
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* Windows 句柄释放延迟 */ }
  }
});
