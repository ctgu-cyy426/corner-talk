'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ContextBuilder, SYSTEM_PROMPT } = require('../src/shared/context');
const { ChatError } = require('../src/shared/errors');

function history(count, { lastFailed = true } = {}) {
  const list = [];
  for (let index = 0; index < count; index += 1) {
    const turn = String(index);
    list.push({ conversationID: 'c', turnID: turn, role: 'user', content: `问${index}` });
    list.push({
      conversationID: 'c', turnID: turn, role: 'assistant', content: `答${index}`,
      status: lastFailed && index === count - 1 ? 'failed' : 'complete',
    });
  }
  return list;
}

test('上下文按完整轮次裁剪，失败、停止与中断不进入上下文', () => {
  const list = history(25);
  const context = ContextBuilder.build(list, '当前');
  assert.equal(context.length, 42);
  assert.equal(context[0].role, 'system');
  assert.equal(context[0].content, SYSTEM_PROMPT);
  assert.equal(context[1].content, '问4');
  assert.equal(context.at(-1).content, '当前');
  assert.ok(!context.some((item) => item.content === '答24'));

  for (const status of ['cancelled', 'interrupted', 'generating', 'failed']) {
    const withStatus = history(1, { lastFailed: false });
    withStatus[1].status = status;
    const built = ContextBuilder.build(withStatus, '继续');
    assert.deepEqual(built.map((m) => m.role), ['system', 'user'], status);
    assert.equal(built.at(-1).content, '继续');
  }
});

test('字符数上限：保留最近的完整轮次，且不超过限制', () => {
  const list = history(25);
  const maxCharacters = ContextBuilder.system.length + 10;
  const small = ContextBuilder.build(list, '当前', [], { maxCharacters });
  const total = small.reduce((sum, item) => sum + ContextBuilder.contentCharacters(item.content), 0);
  assert.ok(total <= maxCharacters);
  assert.equal((small.length - 2) % 2, 0);
  assert.equal(small[0].role, 'system');
  assert.equal(small.at(-1).content, '当前');
  assert.ok(small.length <= 4);
  assert.equal(small.length, 4); // 上限内至少还能保留最后一轮（问23/答23）
  assert.equal(small[1].role, 'user');
  assert.equal(small[2].role, 'assistant');
});

test('最后一条分隔线之后的对话才进入上下文', () => {
  const list = history(3, { lastFailed: false });
  list.push({ conversationID: 'c', turnID: 'd', role: 'divider', content: '' });
  list.push({ conversationID: 'c', turnID: 'n', role: 'user', content: '新问' });
  list.push({ conversationID: 'c', turnID: 'n', role: 'assistant', content: '新答', status: 'complete' });
  const divided = ContextBuilder.build(list, '继续');
  assert.equal(divided.length, 4);
  assert.equal(divided[1].content, '新问');
  const info = ContextBuilder.inspect(list, '继续');
  assert.equal(info.turns, 1);
  assert.equal(info.exceedsLimit, false);
  assert.ok(info.ratio > 0 && info.ratio < 1);
});

test('输入超过 24,000 字符抛 inputTooLong', () => {
  assert.throws(() => ContextBuilder.build([], '字'.repeat(24001)),
    (error) => error instanceof ChatError && error.code === 'inputTooLong');
  assert.equal(ContextBuilder.inspect([], '字'.repeat(24001)).exceedsLimit, true);
});

test('多模态内容只统计文本片段，图片由 dataURI 解析器提供', () => {
  const attachment = { id: '1', filename: '1.jpg', mimeType: 'image/jpeg' };
  const content = ContextBuilder.makeUserContent('看图', [attachment], () => 'data:image/jpeg;base64,AA==');
  assert.ok(Array.isArray(content));
  assert.equal(ContextBuilder.contentCharacters(content), 2);
  assert.equal(ContextBuilder.contentCharacters('abc'), 3);
  const noResolver = ContextBuilder.makeUserContent('看图', [attachment], null);
  assert.equal(noResolver, '看图');
  const emptyText = ContextBuilder.makeUserContent('', [attachment], () => 'data:image/png;base64,AA==');
  assert.equal(emptyText.length, 1);
  assert.equal(emptyText[0].type, 'image_url');
});

test('inspect 统计轮次与字符占用，受 maxTurns 限制', () => {
  const list = history(25, { lastFailed: false });
  const info = ContextBuilder.inspect(list, '');
  assert.equal(info.turns, 20);
  assert.equal(info.maxTurns, 20);
  assert.ok(info.characters > 0);
  const custom = ContextBuilder.inspect(list, 'abc', 5, 24000);
  assert.equal(custom.turns, 5);
  assert.equal(custom.exceedsLimit, false);
});
