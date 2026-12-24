'use strict';

/**
 * 托盘菜单与悬浮图标右键菜单共用的模板（纯数据，不依赖 Electron，便于单元测试）。
 * actions: { open, newConversation, openSettings, quit }，均为函数。
 */
function appMenuTemplate(actions = {}) {
  const safe = (fn) => (typeof fn === 'function' ? fn : () => {});
  return [
    { label: '打开 CornerTalk', click: safe(actions.open) },
    { label: '新建对话', click: safe(actions.newConversation) },
    { type: 'separator' },
    { label: '设置…', click: safe(actions.openSettings) },
    { type: 'separator' },
    { label: '退出 CornerTalk', click: safe(actions.quit) },
  ];
}

module.exports = { appMenuTemplate };
