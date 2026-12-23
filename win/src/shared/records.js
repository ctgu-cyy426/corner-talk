'use strict';

const crypto = require('crypto');

const newID = () => crypto.randomUUID();

const PROVIDER_KINDS = {
  deepSeek: { title: 'DeepSeek', builtIn: true },
  doubao: { title: '豆包 · 火山方舟', builtIn: true },
  custom: { title: '自定义（OpenAI 兼容）', builtIn: false },
};

const MESSAGE_STATUS_TITLES = {
  generating: '正在回答',
  complete: '已完成',
  failed: '回答失败',
  cancelled: '已停止',
  interrupted: '上次回答中断',
};

const DEFAULT_PROVIDERS = [
  { id: 'deepseek', kind: 'deepSeek', name: 'DeepSeek', baseURL: 'https://api.deepseek.com', enabled: true },
  { id: 'doubao', kind: 'doubao', name: '豆包 · 火山方舟', baseURL: 'https://ark.cn-beijing.volces.com/api/v3', enabled: true },
];

const DEFAULT_MODELS = [
  {
    id: 'deepseek-flash', providerID: 'deepseek', name: 'DeepSeek Flash', modelID: 'deepseek-flash',
    enabled: true, isDefault: true, supportsThinking: true, supportsVision: false,
  },
  {
    id: 'deepseek-pro', providerID: 'deepseek', name: 'DeepSeek V4 Pro', modelID: 'deepseek-v4-pro',
    enabled: true, isDefault: false, supportsThinking: true, supportsVision: false,
  },
];

const DEFAULT_PROMPTS = [
  {
    id: 'preset-idea', title: '接住一个灵感', subtitle: '把零散的念头，理成清晰的方向',
    slashCommand: 'idea', symbol: 'lightbulb',
    template: '我有一个想法，想请你帮我一起梳理：', pinnedToWelcome: true, sortOrder: 0,
  },
  {
    id: 'preset-polish', title: '让表达更清楚', subtitle: '写作、润色，找到恰好的措辞',
    slashCommand: 'polish', symbol: 'alignleft',
    template: '请帮我润色下面这段文字，保留我的语气：\n', pinnedToWelcome: true, sortOrder: 1,
  },
  {
    id: 'preset-debug', title: '拆开一个难题', subtitle: '代码与问题，一步一步来',
    slashCommand: 'debug', symbol: 'braces',
    template: '我遇到了一个问题，请帮我分析可能的原因：\n', pinnedToWelcome: true, sortOrder: 2,
  },
  {
    id: 'preset-tr', title: '自然翻译', subtitle: '中英互译，表达地道准确',
    slashCommand: 'tr', symbol: 'globe',
    template: '请将以下内容翻译成自然流畅的中文（若已是中文则译为地道英文）：\n', pinnedToWelcome: false, sortOrder: 3,
  },
];

const PROMPT_SYMBOLS = ['sparkles', 'lightbulb', 'alignleft', 'braces', 'globe', 'doc', 'terminal', 'wand'];

function attachmentID() {
  return newID();
}

function makeConversation(overrides = {}) {
  const now = new Date();
  return {
    id: newID(), title: '新的对话', modelID: '', draft: '',
    createdAt: now, updatedAt: now, isPinned: false, thinkingEnabled: false, webSearchEnabled: true,
    ...overrides,
  };
}

function makeMessage(overrides = {}) {
  return {
    id: newID(), conversationID: '', turnID: '', role: 'user', content: '', reasoning: '',
    status: 'complete', providerID: '', modelID: '', actualModel: '', createdAt: new Date(),
    error: null, finishReason: null, totalTokens: null, attachments: [],
    serverToolCalls: [], annotations: [],
    ...overrides,
  };
}

function makePrompt(overrides = {}) {
  return {
    id: newID(), title: '', subtitle: '', slashCommand: '', symbol: 'sparkles',
    template: '', pinnedToWelcome: false, sortOrder: 0, ...overrides,
  };
}

function makeProvider(overrides = {}) {
  return { id: '', kind: 'custom', name: '', baseURL: '', enabled: true, ...overrides };
}

function makeModel(overrides = {}) {
  return {
    id: newID(), providerID: '', name: '', modelID: '', enabled: true,
    isDefault: false, supportsThinking: true, supportsVision: false, ...overrides,
  };
}

function keyReference(provider) {
  return `provider.${provider.id}`;
}

/** 以 Unicode 码点计数，尽量贴近 Swift String.count（字素簇）的直觉。 */
function charCount(text) {
  if (!text) return 0;
  let count = 0;
  for (const _ of text) count += 1; // eslint-disable-line no-unused-vars
  return count;
}

module.exports = {
  newID,
  attachmentID,
  PROVIDER_KINDS,
  MESSAGE_STATUS_TITLES,
  DEFAULT_PROVIDERS,
  DEFAULT_MODELS,
  DEFAULT_PROMPTS,
  PROMPT_SYMBOLS,
  makeConversation,
  makeMessage,
  makePrompt,
  makeProvider,
  makeModel,
  keyReference,
  charCount,
};
