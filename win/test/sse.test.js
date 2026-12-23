'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { SSEParser, parseChunkEvents } = require('../src/shared/sse');
const { ChatError } = require('../src/shared/errors');

test('UTF-8 任意分块与 CRLF（对齐 macOS core_tests.byteChunks）', () => {
  const stream = '\uFEFF: keepalive\r\ndata: {"choices":[{"delta":{"content":"你好🌿"}}]}\r\n\r\ndata: [DONE]\r\n\r\n';
  const bytes = Buffer.from(stream, 'utf8');
  for (let size = 1; size <= 12; size += 1) {
    const parser = new SSEParser();
    const events = [];
    for (let offset = 0; offset < bytes.length; offset += size) {
      events.push(...parser.feed(bytes.subarray(offset, Math.min(offset + size, bytes.length))));
    }
    assert.equal(events.length, 2, `chunk size ${size}`);
    assert.deepEqual(parseChunkEvents(events[0]), [{ type: 'text', value: '你好🌿' }]);
    assert.deepEqual(parseChunkEvents(events[1]), [{ type: 'done' }]);
  }
});

test('多 data 行、注释、空 data、usage 与 finish_reason', () => {
  const parser = new SSEParser();
  const events = parser.feed(Buffer.from('event: message\n: comment\ndata: first\ndata: second\n\ndata:\n\n', 'utf8'));
  assert.deepEqual(events, ['first\nsecond', '']);

  const payload = '{"choices":[{"delta":{"reasoning_content":"思考"},"finish_reason":"length"}],"usage":{"total_tokens":42}}';
  assert.deepEqual(parseChunkEvents(payload), [
    { type: 'reasoning', value: '思考' },
    { type: 'finish', value: 'length' },
    { type: 'usage', value: 42 },
  ]);
  assert.throws(() => parseChunkEvents('{"error":{}}'), (error) => error instanceof ChatError && error.code === 'malformedStream');
});

test('delta.reasoning 别名与空 choice 兼容', () => {
  assert.deepEqual(parseChunkEvents('{"choices":[{"delta":{"reasoning":"想"}}]}'), [{ type: 'reasoning', value: '想' }]);
  assert.deepEqual(parseChunkEvents('{"choices":[],"usage":{"total_tokens":7}}'), [{ type: 'usage', value: 7 }]);
  assert.deepEqual(parseChunkEvents('{"choices":[{"delta":{"content":""},"finish_reason":"stop"}]}'), [{ type: 'finish', value: 'stop' }]);
});

test('坏 JSON 与非法 UTF-8 抛 malformedStream', () => {
  assert.throws(() => parseChunkEvents('not json'), (error) => error instanceof ChatError && error.code === 'malformedStream');
  const parser = new SSEParser();
  assert.throws(() => parser.feed(Uint8Array.from([0x64, 0x61, 0x74, 0x61, 0x3a, 0x20, 0xff, 0xfe, 0x0a])),
    (error) => error instanceof ChatError && error.code === 'malformedStream');
});

test('超长单行触发 malformedStream 上限保护', () => {
  const parser = new SSEParser();
  const big = new Uint8Array(1024 * 1024 + 2);
  big.fill(0x61);
  assert.throws(() => parser.feed(big), (error) => error instanceof ChatError && error.code === 'malformedStream');
});
