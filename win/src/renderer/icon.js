/* 悬浮图标窗口：点击切换聊天，解锁后按住拖动（主进程按工作区钳制） */
(function () {
  'use strict';

  const api = window.cornerTalk;
  const floating = document.getElementById('floating');
  const markSlot = document.getElementById('markSlot');
  markSlot.innerHTML = window.CTIcons.mark(34);

  let state = { theme: 'aurora', iconLocked: true, isGenerating: false };
  let pointerId = null;
  let dragging = false;
  let moved = false;
  let startX = 0;
  let startY = 0;

  function render() {
    floating.classList.toggle('generating', Boolean(state.isGenerating));
    floating.classList.toggle('dragging', dragging);
  }

  api.onState((snapshot) => {
    state = { ...state, ...snapshot };
    window.CT.applyTheme(state.theme);
    render();
  });
  // 启动时主动拉一次，避免错过主进程最早推送的那一帧（主题与生成中状态）。
  window.CT.invoke('ui:getState').then((result) => {
    if (result && result.ok && result.data) {
      state = { ...state, ...result.data };
      window.CT.applyTheme(state.theme);
      render();
    }
  });

  floating.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    pointerId = event.pointerId;
    startX = event.screenX;
    startY = event.screenY;
    moved = false;
    dragging = false;
    try { floating.setPointerCapture(pointerId); } catch { /* 忽略 */ }
    if (!state.iconLocked) {
      dragging = true;
      api.icon.dragStart();
      render();
    }
    event.preventDefault();
  });

  floating.addEventListener('pointermove', (event) => {
    if (pointerId === null || event.pointerId !== pointerId) return;
    const dx = event.screenX - startX;
    const dy = event.screenY - startY;
    if (dragging) {
      if (!moved && Math.abs(dx) + Math.abs(dy) > 4) moved = true;
      if (moved) api.icon.dragMove();
    }
  });

  function finish(event) {
    if (pointerId === null || event.pointerId !== pointerId) return;
    try { floating.releasePointerCapture(pointerId); } catch { /* 忽略 */ }
    pointerId = null;
    if (dragging) {
      dragging = false;
      render();
      if (moved) api.icon.dragEnd();
      else api.icon.click();
    } else {
      api.icon.click();
    }
  }

  floating.addEventListener('pointerup', finish);
  floating.addEventListener('pointercancel', (event) => {
    if (pointerId === null || event.pointerId !== pointerId) return;
    pointerId = null;
    if (dragging) {
      dragging = false;
      render();
      api.icon.dragEnd();
    }
  });

  floating.addEventListener('contextmenu', (event) => event.preventDefault());
})();
