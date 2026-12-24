'use strict';

const fs = require('fs');
const path = require('path');
const { errorText } = require('../shared/errors');

const FILENAME_PATTERN = /^[A-Za-z0-9-]+\.(png|jpg|jpeg)$/;

/**
 * IPC 命令路由：渲染进程只发命令名和纯数据，业务全部在 state 上执行。
 * 统一返回 { ok, data?, error? }，避免 Electron 包装 invoke 异常丢失中文提示。
 * 只读命令不触发状态广播，防止渲染层与主进程互相触发刷新。
 */
function createCommandHandler(state, deps) {
  const readOnly = new Set([
    'ui:getImage', 'ui:openExternal', 'ui:setDraft', 'ui:getState', 'settings:providerInUse', 'settings:hasProviderKey',
    'settings:testConnection',
  ]);

  const findMessage = (id) => state.messages.find((item) => item.id === id) || null;

  const routes = {
    // ---- 界面 ----
    'ui:getState': () => state.viewState(),
    'ui:togglePin': () => { state.isPinned = !state.isPinned; return state.isPinned; },
    'ui:toggleSidebar': () => { state.toggleSidebar(); },
    'ui:setSidebarVisible': ({ visible }) => { state.setSidebarVisible(Boolean(visible)); },
    'ui:focusSearch': () => { state.focusSearch(); },
    'ui:requestModelMenu': () => { state.requestModelMenu(); },
    'ui:newConversation': async ({ modelID } = {}) => { await state.newConversation(modelID || null); },
    'ui:selectConversation': async ({ id }) => { await state.select(id); },
    'ui:renameConversation': async ({ id, title }) => { await state.rename(id, title); },
    'ui:deleteConversation': async ({ id }) => { await state.deleteConversation(id); },
    'ui:togglePinConversation': async ({ id }) => { await state.togglePinConversation(id); },
    'ui:toggleThinking': async () => { await state.toggleThinking(); },
    'ui:toggleWebSearch': async () => { await state.toggleWebSearch(); },
    'ui:insertDivider': async () => { await state.insertContextDivider(); },
    'ui:deleteMessage': async ({ id }) => { await state.deleteMessage(id); },
    'ui:deleteTurn': async ({ turnID }) => { await state.deleteTurn(turnID); },
    'ui:setDraft': ({ value }) => { state.setDraft(String(value ?? '')); },
    'ui:send': async () => { await state.send(); },
    'ui:stop': () => { state.stop(); },
    'ui:retry': async ({ messageID }) => {
      const message = findMessage(messageID);
      if (message) await state.send({ retrying: message });
    },
    'ui:editAndResend': async ({ messageID, content }) => {
      const message = findMessage(messageID);
      if (message) await state.editAndResend(message, content);
    },
    'ui:switchModel': async ({ id, newSession }) => { await state.switchModel(id, Boolean(newSession)); },
    'ui:clearNotice': () => { state.clearNotice(); },
    'ui:hide': () => { state.requestHide(); },
    'ui:openSettings': ({ tab } = {}) => { state.openSettings(tab || null); },
    'ui:exportMarkdownFile': async ({ conversationID } = {}) => { await state.exportMarkdownToFile(conversationID || null); },
    'ui:copyMarkdown': async ({ conversationID } = {}) => { await state.copyMarkdown(conversationID || null); },
    'ui:setSearch': ({ value }) => { state.setSearch(String(value ?? '')); },
    'ui:pasteClipboard': () => { state.pasteClipboardIntoDraft(); },
    'ui:addAttachmentPath': ({ path: filePath }) => { state.addAttachmentFromPath(filePath); },
    'ui:addAttachmentDataURL': ({ dataURL }) => { state.addAttachmentFromDataURL(dataURL); },
    'ui:removeDraftAttachment': ({ id }) => { state.removeDraftAttachment(id); },
    'ui:pickImages': async () => {
      const files = await deps.pickImageFiles();
      for (const file of files) state.addAttachmentFromPath(file);
      if (files.length) state.focusRequest += 1;
    },
    'ui:getImage': ({ filename }) => {
      if (typeof filename !== 'string' || !FILENAME_PATTERN.test(filename)) return null;
      const file = path.join(state.attachments.directory, filename);
      try {
        const data = fs.readFileSync(file);
        if (!data.length) return null;
        const mime = filename.endsWith('.png') ? 'image/png' : 'image/jpeg';
        return `data:${mime};base64,${data.toString('base64')}`;
      } catch {
        return null;
      }
    },
    'ui:openExternal': async ({ url }) => {
      let parsed;
      try { parsed = new URL(String(url)); } catch { return false; }
      if (!['https:', 'http:', 'mailto:'].includes(parsed.protocol.toLowerCase())) return false;
      await deps.openExternal(parsed.toString());
      return true;
    },

    // ---- 设置 ----
    'settings:saveProvider': async ({ provider, key, removeKey, allowInsecure }) => {
      await state.saveProvider(provider, key ?? '', Boolean(removeKey), { allowInsecure: Boolean(allowInsecure) });
    },
    'settings:deleteProvider': async ({ id }) => state.deleteProvider(id),
    'settings:providerInUse': async ({ id }) => state.providerInUse(id),
    'settings:hasProviderKey': async ({ providerID }) => {
      const provider = state.providers.find((item) => item.id === providerID);
      if (!provider) return false;
      return state.hasProviderKey(provider);
    },
    'settings:testConnection': async ({ provider, model, pendingKey, allowInsecure }) => state.testConnection(
      provider, model, pendingKey ?? '', { allowInsecure: Boolean(allowInsecure) },
    ),
    'settings:listModels': async ({ provider, pendingKey, allowInsecure }) => state.listProviderModels(
      provider, pendingKey ?? '', { allowInsecure: Boolean(allowInsecure) },
    ),
    'settings:saveModel': async ({ model }) => { await state.saveModel(model); },
    'settings:deleteModel': async ({ id }) => state.deleteModel(id),
    'settings:setProviderEnabled': async ({ id, enabled }) => { await state.setProviderEnabled(id, Boolean(enabled)); },
    'settings:setModelEnabled': async ({ id, enabled }) => { await state.setModelEnabled(id, Boolean(enabled)); },
    'settings:savePrompt': async ({ prompt }) => { await state.savePrompt(prompt); },
    'settings:deletePrompt': async ({ id }) => { await state.deletePrompt(id); },
    'settings:resetPrompts': async () => { await state.resetDefaultPrompts(); },
    'settings:setPreference': ({ key, value }) => { state.applyPreference(key, value); },
    'settings:resetIconPosition': () => { state.requestResetIconPosition(); },
    'settings:setLogin': async ({ enabled }) => deps.setLogin(Boolean(enabled)),
    'settings:openLoginSettings': async () => { await deps.openLoginSettings(); },
    'settings:openDataFolder': async () => { await deps.openDataFolder(); },
  };

  return async function handleCommand(_event, payload) {
    const cmd = payload && payload.cmd;
    const args = (payload && payload.payload) || {};
    if (typeof cmd !== 'string' || !Object.prototype.hasOwnProperty.call(routes, cmd)) {
      return { ok: false, error: `未知命令：${String(cmd)}` };
    }
    try {
      const data = await routes[cmd](args);
      return { ok: true, data: data === undefined ? null : data };
    } catch (error) {
      return { ok: false, error: errorText(error) };
    } finally {
      if (!readOnly.has(cmd)) {
        try { state.emit(); } catch { /* 忽略广播失败 */ }
      }
    }
  };
}

module.exports = { createCommandHandler };
