'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { appMenuTemplate } = require('../src/shared/app-menu');

test('appMenuTemplate：托盘与悬浮图标右键菜单的条目与顺序', () => {
  const template = appMenuTemplate({});
  assert.deepEqual(template.map((item) => item.label || item.type), [
    '打开 CornerTalk',
    '新建对话',
    'separator',
    '设置…',
    'separator',
    '退出 CornerTalk',
  ]);
});

test('appMenuTemplate：每个条目都绑定到对应动作', () => {
  const calls = [];
  const template = appMenuTemplate({
    open: () => calls.push('open'),
    newConversation: () => calls.push('newConversation'),
    openSettings: () => calls.push('openSettings'),
    quit: () => calls.push('quit'),
  });
  for (const item of template) {
    if (item.type === 'separator') continue;
    item.click();
  }
  assert.deepEqual(calls, ['open', 'newConversation', 'openSettings', 'quit']);
});

test('appMenuTemplate：缺省动作不会抛错', () => {
  const template = appMenuTemplate();
  for (const item of template) {
    if (item.type === 'separator') continue;
    assert.equal(typeof item.click, 'function');
    item.click();
  }
});
