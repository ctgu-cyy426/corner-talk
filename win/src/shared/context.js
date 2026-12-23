'use strict';

const { ChatError } = require('./errors');
const { charCount } = require('./records');

const SYSTEM_PROMPT = '你是 CornerTalk，一位细心、直接、友好的个人 AI 助手。默认使用中文回答，代码和专有名词保留原文。';

function activeMessages(messages) {
  let lastDivider = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'divider') { lastDivider = i; break; }
  }
  return lastDivider >= 0 ? messages.slice(lastDivider + 1) : messages;
}

function makeUserContent(text, attachments, dataURIResolver) {
  if (!attachments || attachments.length === 0 || typeof dataURIResolver !== 'function') return text;
  const uris = attachments.map((item) => dataURIResolver(item)).filter((uri) => typeof uri === 'string' && uri.length > 0);
  if (uris.length === 0) return text;
  const parts = [];
  if (text) parts.push({ type: 'text', text });
  for (const uri of uris) parts.push({ type: 'image_url', image_url: { url: uri } });
  return parts;
}

/** WireContent 的字符数：纯文本计全文；多模态数组只计文本片段。 */
function contentCharacters(content) {
  if (typeof content === 'string') return charCount(content);
  if (Array.isArray(content)) {
    return content.reduce((sum, part) => (part && part.type === 'text' ? sum + charCount(part.text || '') : sum), 0);
  }
  return 0;
}

function inspect(messages, draft = '', maxTurns = 20, maxCharacters = 24000) {
  const active = activeMessages(messages);
  let turnCharacters = [];
  for (const user of active) {
    if (user.role !== 'user') continue;
    const assistant = active.find((item) => item.turnID === user.turnID && item.role === 'assistant' && item.status === 'complete');
    if (!assistant) continue;
    turnCharacters.push(charCount(user.content || '') + charCount(assistant.content || ''));
  }
  turnCharacters = turnCharacters.slice(Math.max(0, turnCharacters.length - Math.max(0, maxTurns)));
  const base = charCount(SYSTEM_PROMPT) + charCount(draft || '');
  let characters = base + turnCharacters.reduce((a, b) => a + b, 0);
  while (characters > maxCharacters && turnCharacters.length > 0) {
    characters -= turnCharacters.shift();
  }
  return {
    turns: turnCharacters.length,
    maxTurns,
    characters,
    maxCharacters,
    exceedsLimit: base > maxCharacters,
    ratio: Math.min(1, characters / Math.max(1, maxCharacters)),
  };
}

/**
 * 构建发往 OpenAI 兼容端点的 messages 数组：
 * 仅携带最后一条分隔线之后的完整成功轮次，默认最多 20 轮、文本合计 24000 字符。
 * includeToolCalls 为真时，助手消息会带上 DeepSeek 服务端工具块（server_tool_calls），
 * 供多轮对话原样回传（signature 用于还原阅读过的网页）。
 */
function build(messages, input, attachments = [], options = {}) {
  const {
    maxTurns = 20,
    maxCharacters = 24000,
    dataURIResolver = null,
    includeToolCalls = false,
  } = options;
  if (charCount(SYSTEM_PROMPT) + charCount(input || '') > maxCharacters) throw new ChatError('inputTooLong');
  const active = activeMessages(messages);
  let turns = [];
  for (const user of active) {
    if (user.role !== 'user') continue;
    const assistant = active.find((item) => item.turnID === user.turnID && item.role === 'assistant' && item.status === 'complete');
    if (!assistant) continue;
    const userContent = makeUserContent(user.content || '', user.attachments || [], dataURIResolver);
    const assistantMessage = { role: 'assistant', content: assistant.content || '' };
    if (includeToolCalls && Array.isArray(assistant.serverToolCalls) && assistant.serverToolCalls.length) {
      assistantMessage.server_tool_calls = assistant.serverToolCalls;
    }
    turns.push([
      { role: 'user', content: userContent },
      assistantMessage,
    ]);
  }
  turns = turns.slice(Math.max(0, turns.length - Math.max(0, maxTurns)));
  let count = charCount(SYSTEM_PROMPT) + charCount(input || '')
    + turns.reduce((sum, turn) => sum + turn.reduce((s, message) => s + contentCharacters(message.content), 0), 0);
  while (count > maxCharacters && turns.length > 0) {
    const removed = turns.shift();
    count -= removed.reduce((s, message) => s + contentCharacters(message.content), 0);
  }
  const current = makeUserContent(input || '', attachments, dataURIResolver);
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    ...turns.flat(),
    { role: 'user', content: current },
  ];
}

module.exports = {
  ContextBuilder: { system: SYSTEM_PROMPT, activeMessages, inspect, build, makeUserContent, contentCharacters },
  SYSTEM_PROMPT,
  activeMessages,
  inspect,
  build,
  contentCharacters,
};
