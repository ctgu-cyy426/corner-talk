'use strict';

const { ChatError } = require('./errors');

/**
 * 按字节处理 SSE，避免网络分块切断 UTF-8 字符。
 * 对齐 macOS 版 core/network/sse_parser.swift 的行为：
 * - 支持 BOM、CRLF、注释、event、多行 data
 * - 单行上限 1 MiB，单事件 data 上限 4 MiB
 * - 以空行分隔事件；裸 `\n`（LF）作为行结束符
 */
const decoder = new TextDecoder('utf-8', { fatal: true });
const MAX_LINE_BYTES = 1_048_576;
const MAX_EVENT_BYTES = 4_194_304;

class SSEParser {
  constructor() {
    this.line = [];
    this.dataLines = [];
    this.eventSize = 0;
    this.firstLine = true;
  }

  feed(bytes) {
    const events = [];
    const input = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    for (let i = 0; i < input.length; i += 1) {
      const byte = input[i];
      if (byte === 10) {
        if (this.line.length && this.line[this.line.length - 1] === 13) this.line.pop();
        let text;
        try {
          text = decoder.decode(Uint8Array.from(this.line));
        } catch {
          throw new ChatError('malformedStream');
        }
        if (this.firstLine) {
          this.firstLine = false;
          if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
        }
        this.line.length = 0;
        if (text.length === 0) {
          if (this.dataLines.length) events.push(this.dataLines.join('\n'));
          this.dataLines = [];
          this.eventSize = 0;
        } else if (text === 'data' || text.startsWith('data:')) {
          let value = text === 'data' ? '' : text.slice(5);
          if (value[0] === ' ') value = value.slice(1);
          this.eventSize += Buffer.byteLength(value, 'utf8');
          if (this.eventSize > MAX_EVENT_BYTES) throw new ChatError('malformedStream');
          this.dataLines.push(value);
        }
      } else {
        this.line.push(byte);
        if (this.line.length > MAX_LINE_BYTES) throw new ChatError('malformedStream');
      }
    }
    return events;
  }
}

/**
 * 解析单条 SSE data 负载，输出 ChatEvent：
 * { type: 'text'|'reasoning', value } / { type: 'finish', value } / { type: 'usage', value: number } / { type: 'done' }
 * DeepSeek 服务端工具（联网搜索 / 阅读链接）扩展：
 * { type: 'toolEvent', value } / { type: 'toolCalls', value } / { type: 'annotations', value }
 */
function parseChunkEvents(payload) {
  if (payload.trim() === '[DONE]') return [{ type: 'done' }];
  let chunk;
  try {
    chunk = JSON.parse(payload);
  } catch {
    throw new ChatError('malformedStream');
  }
  if (!chunk || typeof chunk !== 'object' || (chunk.choices == null && chunk.usage == null)) {
    throw new ChatError('malformedStream');
  }
  const events = [];
  const choice = Array.isArray(chunk.choices) ? chunk.choices[0] : null;
  if (choice && typeof choice === 'object') {
    const delta = choice.delta && typeof choice.delta === 'object' ? choice.delta : {};
    if (typeof delta.content === 'string' && delta.content.length) {
      events.push({ type: 'text', value: delta.content });
    }
    const reasoning = typeof delta.reasoning_content === 'string' && delta.reasoning_content.length
      ? delta.reasoning_content
      : (typeof delta.reasoning === 'string' ? delta.reasoning : '');
    if (reasoning.length) events.push({ type: 'reasoning', value: reasoning });
    // DeepSeek 联网工具：流式过程中的单步事件（call_started / call_completed / step_reasoning_done）
    if (delta.server_tool_event && typeof delta.server_tool_event === 'object') {
      events.push({ type: 'toolEvent', value: delta.server_tool_event });
    }
    // 最后一个 chunk 一次性下发完整的 server_tool_calls（含 signature）与 annotations（引用）
    if (Array.isArray(delta.server_tool_calls) && delta.server_tool_calls.length) {
      events.push({ type: 'toolCalls', value: delta.server_tool_calls });
    }
    if (Array.isArray(delta.annotations) && delta.annotations.length) {
      events.push({ type: 'annotations', value: delta.annotations });
    }
    if (choice.finish_reason != null) events.push({ type: 'finish', value: String(choice.finish_reason) });
  }
  if (chunk.usage && typeof chunk.usage === 'object' && chunk.usage.total_tokens != null) {
    events.push({ type: 'usage', value: Number(chunk.usage.total_tokens) });
  }
  return events;
}

module.exports = { SSEParser, parseChunkEvents };
