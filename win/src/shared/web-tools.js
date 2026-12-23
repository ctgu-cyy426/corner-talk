'use strict';

/**
 * DeepSeek 服务端工具（联网搜索 deepseek_web_search / 阅读链接 deepseek_read_url）
 * 在 Chat Completions 协议下的请求声明、流式事件整理与展示摘要。
 *
 * 协议要点（api-docs.deepseek.com「联网工具」）：
 * - 请求体 tools 里声明工具，是否联网由模型判断；不能用 tool_choice 强制。
 * - 流式过程中通过 delta.server_tool_event 下发 call_started / call_completed / step_reasoning_done。
 * - 完整 server_tool_calls（含 signature）与 annotations 只在带 finish_reason 的最后一个 chunk 里下发。
 * - 多轮对话要把 assistant 消息连同 server_tool_calls 原样回传，signature 用于还原阅读过的网页。
 */

const WEB_SEARCH_TOOL = 'deepseek_web_search';
const READ_URL_TOOL = 'deepseek_read_url';

/** 请求体里声明的工具列表。 */
function declaredTools() {
  return [{ type: WEB_SEARCH_TOOL }, { type: READ_URL_TOOL }];
}

/**
 * 是否可以声明这两个服务端工具。
 *
 * 官方文档只明确写了「请使用 deepseek-flash 模型」，但并没有说其他模型一定不支持，
 * 而 V4 Pro 这类模型在网页端同样能联网。因此这里按服务商判断：只要是 DeepSeek 官方
 * 协议的服务商就声明工具；若某个模型/账号实际不支持，服务端会返回 400/422，
 * 由调用方识别后自动去掉 tools 重发，并把该模型记为「不支持联网」，不再反复踩坑。
 */
function supportsWebSearch(provider, model) {
  if (!provider || !model) return false;
  return provider.kind === 'deepSeek';
}

/** 官方文档明确写明支持联网工具的模型（用于文案提示，不作为开关条件）。 */
function documentedModel(model) {
  return /flash/i.test(String(model?.modelID || ''));
}

/**
 * 判断一次 HTTP 失败是否由联网工具引起（400/422 且响应体提到工具/搜索）。
 * body 为空时按「无法排除」处理，交给上层做一次不带工具的重发。
 */
function isToolRejection(status, body) {
  if (status !== 400 && status !== 422) return false;
  const text = String(body || '').toLowerCase();
  if (!text) return true;
  return /tool|web_search|read_url|search|搜索|工具/.test(text);
}

function cloneSteps(list) {
  return (Array.isArray(list) ? list : []).map((step) => ({
    ...step,
    calls: (Array.isArray(step?.calls) ? step.calls : []).map((call) => ({ ...call })),
  }));
}

function ensureStep(steps, stepIndex) {
  const index = Number.isInteger(stepIndex) ? stepIndex : steps.length;
  let step = steps.find((item) => item.index === index);
  if (!step) {
    step = { index, reasoning_content: '', calls: [] };
    steps.push(step);
    steps.sort((a, b) => a.index - b.index);
  }
  return step;
}

/** 把一条 delta.server_tool_event 合并进已有的 server_tool_calls 结构（返回新数组，不改原对象）。 */
function applyServerToolEvent(list, event) {
  const steps = cloneSteps(list);
  if (!event || typeof event !== 'object') return steps;
  if (event.type === 'step_reasoning_done') {
    ensureStep(steps, event.step);
    return steps;
  }
  const call = event.call;
  if (!call || typeof call !== 'object') return steps;
  const step = ensureStep(steps, event.step);
  const callIndex = Number.isInteger(call.index) ? call.index : step.calls.length;
  const position = step.calls.findIndex((item) => item.index === callIndex
    || (call.id && item.id === call.id));
  const merged = { ...(position >= 0 ? step.calls[position] : {}), ...call, index: callIndex };
  if (position >= 0) step.calls[position] = merged;
  else step.calls.push(merged);
  return steps;
}

/** 最终 chunk 的完整 server_tool_calls 优先；缺失时保留流式累积的结果。 */
function normalizeServerToolCalls(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((step) => step && typeof step === 'object')
    .map((step, position) => ({
      index: Number.isInteger(step.index) ? step.index : position,
      reasoning_content: typeof step.reasoning_content === 'string' ? step.reasoning_content : '',
      calls: (Array.isArray(step.calls) ? step.calls : [])
        .filter((call) => call && typeof call === 'object')
        .map((call, callPosition) => ({ ...call, index: Number.isInteger(call.index) ? call.index : callPosition })),
    }));
}

function describeCall(call) {
  const action = call?.action || {};
  switch (action.type) {
    case 'search': {
      const queries = Array.isArray(action.queries) ? action.queries.filter(Boolean) : [];
      return queries.length ? `搜索：${queries.join('、')}` : '搜索';
    }
    case 'open_page': return `打开网页：${action.url || ''}`;
    case 'find_in_page': return `页内查找：${action.pattern || ''}（${action.url || ''}）`;
    case 'read_link': return `阅读链接：${action.url || ''}`;
    default: return action.type ? String(action.type) : '工具调用';
  }
}

function collectSources(list, annotations) {
  const sources = [];
  const seen = new Set();
  const push = (url, title, siteName) => {
    if (typeof url !== 'string' || !url || seen.has(url)) return;
    seen.add(url);
    sources.push({ url, title: title || url, siteName: siteName || '' });
  };
  for (const step of Array.isArray(list) ? list : []) {
    for (const call of Array.isArray(step?.calls) ? step.calls : []) {
      for (const source of Array.isArray(call?.sources) ? call.sources : []) {
        push(source?.url, source?.title, source?.site_name);
      }
      if (call?.page) push(call.page.url, call.page.title, '');
    }
  }
  for (const annotation of Array.isArray(annotations) ? annotations : []) {
    const citation = annotation?.url_citation;
    if (citation) push(citation.url, citation.title, '');
  }
  return sources;
}

/** 供界面展示的摘要：搜索/打开网页/阅读链接次数、失败次数、步骤文案与来源列表。 */
function summarize(list, annotations = []) {
  const steps = Array.isArray(list) ? list : [];
  const items = [];
  let searches = 0;
  let pages = 0;
  let links = 0;
  let failed = 0;
  for (const step of steps) {
    for (const call of Array.isArray(step?.calls) ? step.calls : []) {
      const action = call?.action?.type;
      if (call?.status === 'failed') failed += 1;
      if (action === 'search') searches += 1;
      else if (action === 'open_page' || action === 'find_in_page') pages += 1;
      else if (action === 'read_link') links += 1;
      items.push({ text: describeCall(call), status: call?.status || 'completed' });
    }
  }
  return {
    searches, pages, links, failed, items, sources: collectSources(steps, annotations),
  };
}

/** 头部一句话：例如「已搜索 2 次 · 打开 3 个网页 · 阅读 1 个链接」。 */
function summaryText(summary) {
  const parts = [];
  if (summary.searches) parts.push(`搜索 ${summary.searches} 次`);
  if (summary.pages) parts.push(`打开 ${summary.pages} 个网页`);
  if (summary.links) parts.push(`阅读 ${summary.links} 个链接`);
  if (!parts.length) return summary.items.length ? '联网工具调用' : '';
  return `已${parts.join(' · ')}`;
}

module.exports = {
  WEB_SEARCH_TOOL,
  READ_URL_TOOL,
  declaredTools,
  supportsWebSearch,
  documentedModel,
  isToolRejection,
  applyServerToolEvent,
  normalizeServerToolCalls,
  collectSources,
  summarize,
  summaryText,
  describeCall,
};
