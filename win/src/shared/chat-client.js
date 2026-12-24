'use strict';

const { ChatError, CancelledError } = require('./errors');
const { SSEParser, parseChunkEvents } = require('./sse');
const { declaredTools } = require('./web-tools');

const DEFAULT_TIMEOUTS = { firstByte: 30, idle: 60, total: 600 };

/**
 * 与 macOS 版 core/network/chat_client.swift 对齐的 OpenAI 兼容 Chat Completions 客户端。
 * 使用 WHATWG fetch（Electron 主进程内置 Node 24 的全局 fetch），禁用重定向，
 * 支持流式 SSE、首字节/空闲/总时长超时与用户取消。
 */
class ChatClient {
  constructor(options = {}) {
    this.fetchImpl = options.fetchImpl || globalThis.fetch.bind(globalThis);
    this.timeouts = { ...DEFAULT_TIMEOUTS, ...(options.timeouts || {}) };
  }

  static isLocalHost(host) {
    const lower = String(host || '').toLowerCase();
    return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1' || lower === '[::1]';
  }

  static isLocalEndpoint(base) {
    const info = ChatClient.inspectBase(base);
    return Boolean(info.ok && info.local);
  }

  /**
   * 清理粘贴时常见的脏字符：首尾空白、零宽/不换行空格、全角冒号与斜杠。
   * 只做「不可能合法」的字符清理，不猜协议、不补路径，避免把错误地址悄悄改对。
   */
  static normalizeBase(base) {
    return String(base ?? '')
      .replace(/[\u200B-\u200F\u2028\u2029\uFEFF\u00A0]/g, '')
      .replace(/：/g, ':')
      .replace(/／/g, '/')
      .trim();
  }

  /**
   * 校验并解析 Base URL，返回 { ok, code?, url?, raw?, local?, insecure? }。
   * 远程明文 HTTP 现在是允许的（自建 / 内网 OpenAI 兼容服务很常见），
   * 但它意味着密钥与对话内容以明文传输，必须由调用方先征得用户明确同意（见 isInsecureEndpoint）。
   */
  static inspectBase(base) {
    const raw = ChatClient.normalizeBase(base);
    if (!raw) return { ok: false, code: 'invalidURL' };
    if (/\s/.test(raw)) return { ok: false, code: 'urlWhitespace' };
    if (raw.includes('?') || raw.includes('#')) return { ok: false, code: 'urlQuery' };
    let url;
    try {
      url = new URL(raw);
    } catch {
      return { ok: false, code: 'invalidURL' };
    }
    const scheme = url.protocol.toLowerCase();
    if (scheme !== 'https:' && scheme !== 'http:') return { ok: false, code: 'urlScheme' };
    if (!url.hostname) return { ok: false, code: 'invalidURL' };
    if (url.username || url.password) return { ok: false, code: 'urlCredentials' };
    if (url.search || url.hash) return { ok: false, code: 'urlQuery' };
    const local = ChatClient.isLocalHost(url.hostname);
    return { ok: true, url, raw, local, insecure: scheme === 'http:' && !local };
  }

  /** 该地址是否为「远程明文 HTTP」：需要用户明确确认后才能保存 / 测试 / 检测 / 发送。 */
  static isInsecureEndpoint(base) {
    const info = ChatClient.inspectBase(base);
    return Boolean(info.ok && info.insecure);
  }

  static resourceEndpoint(base, tail) {
    const info = ChatClient.inspectBase(base);
    if (!info.ok) throw new ChatError(info.code);
    const url = info.url;
    const cleaned = url.pathname.replace(/^\/+|\/+$/g, '');
    url.pathname = `/${cleaned ? `${cleaned}/` : ''}${tail}`;
    url.search = '';
    url.hash = '';
    return url.toString();
  }

  static endpoint(base) {
    return ChatClient.resourceEndpoint(base, 'chat/completions');
  }

  static modelsEndpoint(base) {
    return ChatClient.resourceEndpoint(base, 'models');
  }

  /** 解析 GET /models 的响应：兼容 OpenAI 风格 `data[].id` 与 Ollama/LM Studio 风格 `models[].name`。 */
  static parseModelList(payload) {
    const list = Array.isArray(payload?.data)
      ? payload.data
      : (Array.isArray(payload?.models) ? payload.models : null);
    if (!list) throw new ChatError('malformedStream');
    const ids = [];
    const seen = new Set();
    for (const item of list) {
      let id = null;
      if (typeof item === 'string') id = item;
      else if (item && typeof item === 'object') id = item.id || item.name || item.model || null;
      if (typeof id !== 'string') continue;
      const trimmed = id.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      ids.push(trimmed);
    }
    return ids.sort((a, b) => a.localeCompare(b));
  }

  static buildRequest({
    provider, model, key, messages, thinkingEnabled = false, stream = true, maxTokens = null, webSearch = false,
  }) {
    const url = ChatClient.endpoint(provider.baseURL);
    const headers = {
      'Content-Type': 'application/json',
      Accept: stream ? 'text/event-stream' : 'application/json',
    };
    if (typeof key === 'string' && key.length > 0) headers.Authorization = `Bearer ${key}`;
    const body = { model: model.modelID, messages, stream };
    if (maxTokens != null) body.max_tokens = maxTokens;
    if (model.supportsThinking) body.thinking = { type: thinkingEnabled ? 'enabled' : 'disabled' };
    if (stream && provider.kind === 'deepSeek') body.stream_options = { include_usage: true };
    // 联网搜索 / 阅读链接由服务端完成：声明工具即可，不能用 tool_choice 强制；
    // 只对 DeepSeek 官方协议的服务商声明，其他 OpenAI 兼容服务商收到未知 tools 会直接报错。
    if (webSearch && provider && provider.kind === 'deepSeek') body.tools = declaredTools();
    return { url, headers, body };
  }

  /** 读取失败响应体（用于判断是否由联网工具引起），任何异常都退化为空字符串。 */
  static async errorBody(response) {
    try {
      if (response && typeof response.text === 'function') return String(await response.text() || '');
    } catch { /* 响应体可能已被消费 */ }
    return '';
  }

  static validateStatus(code, body = '') {
    if (code >= 200 && code < 300) return;
    if (code === 401) throw new ChatError('unauthorized');
    if (code === 403) throw new ChatError('forbidden');
    if (code === 429) throw new ChatError('rateLimited');
    if (code >= 500 && code < 600) throw new ChatError('serverError');
    throw new ChatError('http', code, body);
  }

  /** 发送极短探活请求（15 秒超时、非流式、max_tokens=1），返回耗时毫秒。 */
  async testConnection(provider, model, key, options = {}) {
    const timeoutMs = options.timeoutMs ?? 15000;
    const spec = ChatClient.buildRequest({
      provider, model, key,
      messages: [{ role: 'user', content: 'hi' }],
      thinkingEnabled: false, stream: false, maxTokens: 1,
    });
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    const start = Date.now();
    try {
      let response;
      try {
        response = await this.fetchImpl(spec.url, {
          method: 'POST', headers: spec.headers, body: JSON.stringify(spec.body),
          redirect: 'error', signal: controller.signal,
        });
      } catch (error) {
        if (timedOut || (error && error.name === 'AbortError')) throw new ChatError('requestTimeout');
        throw new ChatError('network');
      }
      ChatClient.validateStatus(response.status);
      let text;
      try {
        text = await response.text();
      } catch (error) {
        if (timedOut || (error && error.name === 'AbortError')) throw new ChatError('requestTimeout');
        throw new ChatError('malformedStream');
      }
      if (!text) throw new ChatError('malformedStream');
      try {
        JSON.parse(text);
      } catch {
        throw new ChatError('malformedStream');
      }
      return Math.max(1, Date.now() - start);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * 查询服务商可用模型：GET {baseURL}/models（15 秒超时），返回去重排序后的模型 ID 数组。
   * 仅用于设置页的“检测可用模型”，不参与聊天请求。
   */
  async listModels(provider, key, options = {}) {
    const timeoutMs = options.timeoutMs ?? 15000;
    const url = ChatClient.modelsEndpoint(provider.baseURL);
    const headers = { Accept: 'application/json' };
    if (typeof key === 'string' && key.length > 0) headers.Authorization = `Bearer ${key}`;
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    try {
      let response;
      try {
        response = await this.fetchImpl(url, { method: 'GET', headers, redirect: 'error', signal: controller.signal });
      } catch (error) {
        if (timedOut || (error && error.name === 'AbortError')) throw new ChatError('requestTimeout');
        throw new ChatError('network');
      }
      ChatClient.validateStatus(response.status);
      let text;
      try {
        text = await response.text();
      } catch (error) {
        if (timedOut || (error && error.name === 'AbortError')) throw new ChatError('requestTimeout');
        throw new ChatError('malformedStream');
      }
      if (!text) throw new ChatError('malformedStream');
      let payload;
      try {
        payload = JSON.parse(text);
      } catch {
        throw new ChatError('malformedStream');
      }
      return ChatClient.parseModelList(payload);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * 流式回答：逐事件产出 { type: 'text'|'reasoning'|'finish'|'usage'|'done', value? }。
   * 仅有收到 finish_reason 才视为正常结束，否则抛 unexpectedEOF。
   */
  async * stream(spec, options = {}) {
    const timeouts = { ...this.timeouts, ...(options.timeouts || {}) };
    const externalSignal = options.signal;
    if (externalSignal && externalSignal.aborted) throw new CancelledError();
    const controller = new AbortController();
    let abortReason = null;
    let userCancelled = false;
    const onExternalAbort = () => { userCancelled = true; controller.abort(); };
    if (externalSignal) externalSignal.addEventListener('abort', onExternalAbort, { once: true });

    const failWith = (reason) => {
      if (!abortReason && !userCancelled) {
        abortReason = reason;
        controller.abort();
      }
    };
    let firstByteTimer = setTimeout(() => failWith('firstByteTimeout'), timeouts.firstByte * 1000);
    let idleTimer = null;
    const totalTimer = setTimeout(() => failWith('totalTimeout'), timeouts.total * 1000);
    const mapAbort = () => {
      if (userCancelled || (externalSignal && externalSignal.aborted)) return new CancelledError();
      if (abortReason) return new ChatError(abortReason);
      return new ChatError('network');
    };
    const touch = () => {
      if (firstByteTimer) { clearTimeout(firstByteTimer); firstByteTimer = null; }
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => failWith('idleTimeout'), timeouts.idle * 1000);
    };

    let reader = null;
    try {
      let response;
      try {
        response = await this.fetchImpl(spec.url, {
          method: 'POST', headers: spec.headers, body: JSON.stringify(spec.body),
          redirect: 'error', signal: controller.signal,
        });
      } catch (error) {
        if (error instanceof ChatError || error instanceof CancelledError) throw error;
        if (userCancelled || (externalSignal && externalSignal.aborted) || abortReason || (error && error.name === 'AbortError')) {
          throw mapAbort();
        }
        throw new ChatError('network');
      }
      if (response.status < 200 || response.status >= 300) {
        ChatClient.validateStatus(response.status, await ChatClient.errorBody(response));
      }
      if (!response.body || typeof response.body.getReader !== 'function') throw new ChatError('malformedStream');
      reader = response.body.getReader();
      const parser = new SSEParser();
      let terminated = false;
      for (;;) {
        let chunk;
        try {
          chunk = await reader.read();
        } catch (error) {
          if (error instanceof CancelledError) throw error;
          if (userCancelled || (externalSignal && externalSignal.aborted) || abortReason || (error && error.name === 'AbortError')) {
            throw mapAbort();
          }
          throw new ChatError('network');
        }
        if (chunk.done) break;
        const value = chunk.value;
        if (!value || value.length === 0) continue;
        touch();
        const payloads = parser.feed(value);
        for (const payload of payloads) {
          for (const event of parseChunkEvents(payload)) {
            if (event.type === 'finish') terminated = true;
            yield event;
            if (event.type === 'done') return;
          }
        }
      }
      if (!terminated) throw new ChatError('unexpectedEOF');
    } finally {
      if (firstByteTimer) clearTimeout(firstByteTimer);
      if (idleTimer) clearTimeout(idleTimer);
      clearTimeout(totalTimer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
      if (reader) {
        try { await reader.cancel(); } catch { /* 连接可能已关闭 */ }
      }
    }
  }
}

module.exports = { ChatClient, DEFAULT_TIMEOUTS };
