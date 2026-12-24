'use strict';

/**
 * 与 macOS 版 ChatError / SettingsError 对应的错误码与中文提示。
 * code 仅用于程序判断，message 直接展示给用户。
 */
const CHAT_ERROR_MESSAGES = {
  invalidURL: '服务地址无法解析，请填写形如 https://host/v1 的完整地址。',
  urlWhitespace: '服务地址中包含空格或不可见字符，请删除后重试。',
  urlQuery: '服务地址不能包含查询参数（?）或片段（#），密钥请填在 API Key 一栏。',
  urlScheme: '服务地址必须以 http:// 或 https:// 开头。',
  urlCredentials: '服务地址不能包含账号或密码（user:pass@），请只保留主机与路径。',
  inputTooLong: '当前输入超过 24,000 字符的上下文限制，请缩短内容后重试。',
  unauthorized: 'API Key 无效或已过期，请在设置中检查。',
  forbidden: '账号没有该模型的访问权限，请检查模型开通状态。',
  rateLimited: '服务商请求限流或额度不足，请稍后手动重试。',
  serverError: '服务商暂时不可用，请稍后手动重试。',
  malformedStream: '收到无法解析的流式响应。',
  unexpectedEOF: '连接提前结束，回答尚未完成。',
  firstByteTimeout: '30 秒内未收到响应，请检查网络后重试。',
  idleTimeout: '服务商超过 60 秒未返回内容，回答已中止。',
  totalTimeout: '本次回答超过 10 分钟，已中止。',
  visionUnsupported: '当前模型未开启图片输入（Vision），请在设置中启用或移除图片。',
  tooManyAttachments: '单条消息最多附加 4 张图片。',
  invalidAttachment: '无法读取所选图片，请确认文件格式有效。',
  network: '网络连接失败，请检查网络后手动重试。',
  requestTimeout: '网络请求超时，可手动重试。',
  requestFailed: '请求未能完成，请检查服务配置后重试。',
  storage: '无法打开本地数据，请检查磁盘空间与目录权限。',
};

class ChatError extends Error {
  constructor(code, detail, body = '') {
    let message = CHAT_ERROR_MESSAGES[code] || CHAT_ERROR_MESSAGES.requestFailed;
    if (code === 'http') message = `服务商返回 HTTP ${detail}，请检查服务地址与模型配置。`;
    super(message);
    this.name = 'ChatError';
    this.code = code;
    this.detail = detail;
    this.body = typeof body === 'string' ? body : '';
  }
}

/** 用户主动停止生成时抛出，与真实错误区分。 */
class CancelledError extends Error {
  constructor() {
    super('已停止');
    this.name = 'CancelledError';
    this.code = 'cancelled';
  }
}

const SETTINGS_ERRORS = {
  emptyModel: '显示名称和 model ID 不能为空。',
  emptyProviderName: '服务商名称不能为空。',
  insecureURL: '该地址是远程明文 HTTP：API Key 与对话内容将以明文传输。确认风险后才能继续。',
  invalidPrompt: '标题、触发词（不含空格）和提示内容均不能为空。',
  modelNotFound: '模型不存在或已被删除。',
  modelBusy: '该模型正在回答中，请先停止生成再删除。',
  providerNotFound: '服务商不存在或已被删除。',
  providerBusy: '该服务商正在回答中，请先停止生成再修改。',
  lastModel: '至少保留一个模型，无法删除最后一个模型。',
  deleteModelFailed: '删除模型失败，请稍后重试。',
};

class SettingsError extends Error {
  constructor(code, argument) {
    let message = SETTINGS_ERRORS[code] || '设置无法保存。';
    if (code === 'missingKey') message = `请先配置 ${argument} 的 API Key。`;
    if (code === 'duplicateCommand') message = `触发词 /${argument} 已存在，请换一个。`;
    super(message);
    this.name = 'SettingsError';
    this.code = code;
  }
}

function friendlyError(error) {
  if (error instanceof ChatError) return error.message;
  if (error instanceof CancelledError) return '已停止';
  if (error && error.name === 'AbortError') return CHAT_ERROR_MESSAGES.requestTimeout;
  if (error && error.name === 'TypeError') return CHAT_ERROR_MESSAGES.network;
  if (error && typeof error.message === 'string' && error.message) return error.message;
  return CHAT_ERROR_MESSAGES.requestFailed;
}

/** 把任意错误转成可跨 IPC 传输的纯文本，避免 Electron 包装后丢失中文提示。 */
function errorText(error) {
  if (!error) return '未知错误';
  if (typeof error === 'string') return error;
  if (error.message) return String(error.message).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
  return String(error);
}

module.exports = {
  CHAT_ERROR_MESSAGES,
  ChatError,
  CancelledError,
  SettingsError,
  friendlyError,
  errorText,
};
