'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { THEMES, THEME_ORDER, resolveTheme } = require('../src/shared/themes');
const { MarkdownExporter, formatDate } = require('../src/shared/markdown-exporter');
const { ChatError, CancelledError, SettingsError, friendlyError, errorText } = require('../src/shared/errors');
const { keyReference, charCount, makeConversation, makeMessage, makePrompt, DEFAULT_PROMPTS } = require('../src/shared/records');

test('三套主题：极光跟随系统深浅色，暖纸固定浅色，石墨固定深色，未知主题回退极光', () => {
  assert.deepEqual(THEME_ORDER, ['aurora', 'paper', 'graphite']);
  for (const id of THEME_ORDER) {
    assert.equal(THEMES[id].id, id);
    assert.ok(THEMES[id].title && THEMES[id].subtitle);
  }
  const auroraLight = resolveTheme('aurora', false);
  assert.equal(auroraLight.dark, false);
  assert.equal(auroraLight.palette.background, 'rgba(240, 247, 255, 0.94)');
  const auroraDark = resolveTheme('aurora', true);
  assert.equal(auroraDark.dark, true);
  assert.equal(auroraDark.palette.background, 'rgba(26, 38, 56, 0.94)');

  const paper = resolveTheme('paper', true);
  assert.equal(paper.dark, false);
  assert.equal(paper.palette.solidBackground, '#FAF5E8');
  const graphite = resolveTheme('graphite', false);
  assert.equal(graphite.dark, true);
  assert.equal(graphite.palette.solidBackground, '#1A1F24');

  const fallback = resolveTheme('missing', true);
  assert.equal(fallback.meta.id, 'aurora');
  assert.equal(fallback.dark, true);
  // 每套配色字段齐全，供 common.js 写入 CSS 变量
  const keys = ['accent', 'accentRgb', 'ink', 'inkRgb', 'iconAccent', 'onAccent', 'background', 'card', 'iconBackground',
    'solidBackground', 'text', 'textRgb', 'border', 'shadow', 'bubble', 'codeBg'];
  for (const id of THEME_ORDER) {
    for (const scheme of ['light', 'dark']) {
      if (!THEMES[id][scheme]) continue;
      for (const key of keys) assert.ok(THEMES[id][scheme][key], `${id}.${scheme}.${key}`);
    }
  }
});

test('Markdown 导出：标题、思考折叠、分隔线、附件与未完成状态标记', () => {
  const conversation = { id: 'c', title: '导出测试', updatedAt: new Date(2026, 0, 2, 3, 4, 5) };
  const messages = [
    { role: 'user', content: '问题', attachments: [{ filename: 'a.png' }, { filename: 'b.jpg' }] },
    {
      role: 'assistant', content: '答案', reasoning: '推理过程', actualModel: 'deepseek-flash', status: 'complete',
    },
    { role: 'divider', content: '' },
    { role: 'user', content: '新问题', attachments: [] },
    { role: 'assistant', content: '', reasoning: '', actualModel: 'deepseek-flash', status: 'failed' },
  ];
  const withReasoning = MarkdownExporter.export(conversation, messages);
  assert.ok(withReasoning.startsWith('# 导出测试\n\n- 更新时间：2026-01-02 03:04\n- 导出自：CornerTalk\n'));
  assert.ok(withReasoning.endsWith('\n'));
  assert.ok(withReasoning.includes('## 你\n\n![a.png](a.png) ![b.jpg](b.jpg)\n\n问题\n'));
  assert.ok(withReasoning.includes('## CornerTalk (`deepseek-flash`)\n\n<details>\n<summary>深度思考</summary>\n\n推理过程\n\n</details>\n\n答案'));
  assert.ok(withReasoning.includes('---\n*已开启新上下文*\n'));
  assert.ok(withReasoning.includes('> 状态：回答失败'));

  const withoutReasoning = MarkdownExporter.export(conversation, messages, { includeReasoning: false });
  assert.ok(!withoutReasoning.includes('<details>'));
  assert.ok(withoutReasoning.includes('答案'));

  assert.equal(formatDate(new Date(2026, 10, 9, 8, 7)), '2026-11-09 08:07');
  assert.equal(formatDate('invalid'), 'NaN-NaN-NaN NaN:NaN');
});

test('错误提示：错误码映射中文消息，friendlyError 与 errorText 剥离 Electron 前缀', () => {
  const http = new ChatError('http', 418);
  assert.equal(http.code, 'http');
  assert.equal(http.message, '服务商返回 HTTP 418，请检查服务地址与模型配置。');
  assert.equal(new ChatError('unauthorized').message, 'API Key 无效或已过期，请在设置中检查。');
  assert.equal(new ChatError('unknown-code').message, '请求未能完成，请检查服务配置后重试。');
  assert.equal(friendlyError(http), http.message);
  assert.equal(friendlyError(new CancelledError()), '已停止');
  assert.equal(friendlyError(new Error('自定义错误')), '自定义错误');
  assert.equal(friendlyError(null), '请求未能完成，请检查服务配置后重试。');
  assert.equal(errorText(new Error("Error invoking remote method 'cmd': Error: 服务商暂时不可用，请稍后手动重试。")), '服务商暂时不可用，请稍后手动重试。');
  assert.equal(errorText("Error invoking remote method 'cmd': Error: 纯文本原样返回"), "Error invoking remote method 'cmd': Error: 纯文本原样返回");
  assert.equal(errorText('普通文本'), '普通文本');
  assert.equal(errorText(null), '未知错误');
  assert.equal(new SettingsError('missingKey', 'DeepSeek').message, '请先配置 DeepSeek 的 API Key。');
  assert.equal(new SettingsError('duplicateCommand', 'idea').message, '触发词 /idea 已存在，请换一个。');
  assert.equal(new SettingsError('emptyModel').message, '显示名称和 model ID 不能为空。');
});

test('记录工厂与默认数据：Key 引用、字符计数、默认指令字段完整', () => {
  assert.equal(keyReference({ id: 'deepseek' }), 'provider.deepseek');
  assert.equal(charCount('你好🌿'), 3);
  assert.equal(charCount(''), 0);
  assert.equal(charCount(null), 0);

  const conversation = makeConversation({ title: '测试' });
  assert.equal(conversation.title, '测试');
  assert.equal(conversation.isPinned, false);
  assert.equal(conversation.thinkingEnabled, false);
  assert.ok(conversation.id);
  assert.ok(conversation.createdAt instanceof Date);

  const message = makeMessage({ role: 'assistant', status: 'generating' });
  assert.deepEqual(message.attachments, []);
  assert.equal(message.error, null);
  assert.equal(message.finishReason, null);
  assert.equal(message.totalTokens, null);

  const prompt = makePrompt({ title: '标题', slashCommand: 'cmd' });
  assert.equal(prompt.symbol, 'sparkles');
  assert.equal(prompt.pinnedToWelcome, false);

  assert.equal(DEFAULT_PROMPTS.length, 4);
  const commands = DEFAULT_PROMPTS.map((item) => item.slashCommand);
  assert.equal(new Set(commands).size, commands.length);
  const symbols = DEFAULT_PROMPTS.map((item) => item.symbol);
  for (const symbol of symbols) assert.ok(typeof symbol === 'string' && symbol.length > 0);
  assert.equal(DEFAULT_PROMPTS.filter((item) => item.pinnedToWelcome).length, 3);
});

test('图标资源存在（打包与托盘使用）', () => {
  const dir = path.join(__dirname, '..', 'resources');
  assert.ok(fs.existsSync(path.join(dir, 'AppIcon.png')));
  const ico = fs.readFileSync(path.join(dir, 'AppIcon.ico'));
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.ok(ico.readUInt16LE(4) >= 6);
});
