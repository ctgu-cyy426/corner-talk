'use strict';

const path = require('path');
const {
  BrowserWindow, Tray, Menu, screen, nativeImage, nativeTheme, globalShortcut, ipcMain,
} = require('electron');
const { WindowPlacement: WP } = require('../shared/placement');
const { resolveTheme } = require('../shared/themes');
const { appMenuTemplate } = require('../shared/app-menu');

const MODIFIER_ACCELERATORS = { Alt: 'Alt', CtrlAlt: 'CommandOrControl+Alt', CtrlShift: 'CommandOrControl+Shift' };
const KEY_ACCELERATORS = { Space: 'Space', K: 'K', J: 'J', Enter: 'Return' };

/**
 * 窗口协调器（对应 macOS 版 windows/window_coordinator.swift）：
 * - 右下角悬浮图标窗口（48×48 视觉尺寸，透明无边框、不可聚焦、不占任务栏）
 * - 圆角气泡聊天窗口（透明无边框，支持八方向自绘缩放与投影留白）
 * - 设置窗口（常规标题栏窗口，关闭时隐藏）
 * - 系统托盘与全局快捷键
 * - 点击外部收起（未图钉固定时）与后台生成
 */
class WindowCoordinator {
  constructor(options) {
    this.state = options.state;
    this.prefs = options.prefs;
    this.isPackaged = Boolean(options.isPackaged);
    this.iconPath = options.iconPath;
    this.trayIconPath = options.trayIconPath;
    this.preloadPath = options.preloadPath;
    this.rendererDir = options.rendererDir;

    this.iconWindow = null;
    this.chatWindow = null;
    this.settingsWindow = null;
    this.tray = null;
    this.chatPanelFrame = null;
    this.chatWorkArea = null;
    this.baseChatSize = WP.sanitizedChatSize({
      width: Number(this.prefs.get('chatBaseWidth', WP.defaultChatSize.width)),
      height: Number(this.prefs.get('chatBaseHeight', WP.defaultChatSize.height)),
    });
    this.iconDrag = null;
    this.resizeSession = null;
    this.modalCount = 0;
    this.lastBlurHideAt = 0;
    this.quitting = false;
    this.suppressBlur = 0;

    this.chatLoaded = false;
    this.iconLoaded = false;
    this.settingsLoaded = false;

    this.hotKeyRegistered = false;
    this.hotKeyAccelerator = null;
    this.pendingAsks = new Map();
    this.askSeq = 0;
  }

  // ---------- 初始化 ----------

  createWindows() {
    this.createIconWindow();
    this.createChatWindow();
    this.createTray();
    this.attachIpc();
    this.restoreIconPosition();
    this.applyTheme();
    nativeTheme.on('updated', () => {
      this.applyTheme();
      this.broadcastState(this.state.viewState());
    });
    screen.on('display-removed', () => this.handleDisplayChange());
    screen.on('display-added', () => this.handleDisplayChange());
    screen.on('display-metrics-changed', () => this.handleDisplayChange());
    this.iconWindow.showInactive();
  }

  createIconWindow() {
    this.iconWindow = new BrowserWindow({
      width: WP.iconWindowSize, height: WP.iconWindowSize,
      frame: false, transparent: true, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, alwaysOnTop: true, focusable: false, hasShadow: false,
      show: false, backgroundColor: '#00000000', title: 'CornerTalk', acceptFirstMouse: true,
      webPreferences: {
        preload: this.preloadPath, contextIsolation: true, nodeIntegration: false,
        sandbox: false, backgroundThrottling: false, spellcheck: false,
      },
    });
    this.iconWindow.setAlwaysOnTop(true, 'floating');
    this.iconWindow.setMenu(null);
    this.iconWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    this.iconWindow.webContents.on('will-navigate', (event) => event.preventDefault());
    this.iconWindow.webContents.once('did-finish-load', () => {
      this.iconLoaded = true;
      this.sendIconState();
    });
    this.iconWindow.loadFile(path.join(this.rendererDir, 'icon.html'));
  }

  createChatWindow() {
    const initial = WP.panelToWindow({ x: 0, y: 0, ...this.baseChatSize });
    this.chatWindow = new BrowserWindow({
      width: initial.width, height: initial.height,
      frame: false, transparent: true, resizable: false, movable: false,
      minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, alwaysOnTop: true, hasShadow: false, show: false,
      backgroundColor: '#00000000', title: 'CornerTalk',
      webPreferences: {
        preload: this.preloadPath, contextIsolation: true, nodeIntegration: false,
        sandbox: false, backgroundThrottling: false, spellcheck: false,
      },
    });
    this.chatWindow.setAlwaysOnTop(true, 'floating');
    this.chatWindow.setMenu(null);
    this.chatWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    this.chatWindow.webContents.on('will-navigate', (event) => event.preventDefault());
    this.chatWindow.webContents.once('did-finish-load', () => {
      this.chatLoaded = true;
      this.sendStateTo(this.chatWindow, this.state.viewState());
    });
    this.chatWindow.on('blur', () => {
      if (this.quitting || this.suppressBlur > 0 || this.modalCount > 0) return;
      if (this.state.isPinned) return;
      if (!this.chatWindow.isVisible()) return;
      this.lastBlurHideAt = Date.now();
      this.hideChat();
    });
    this.chatWindow.on('close', (event) => {
      if (!this.quitting) {
        event.preventDefault();
        this.hideChat();
      }
    });
    this.chatWindow.loadFile(path.join(this.rendererDir, 'chat.html'));
  }

  createTray() {
    try {
      const image = nativeImage.createFromPath(this.trayIconPath);
      this.tray = new Tray(image.isEmpty() ? nativeImage.createFromPath(this.iconPath) : image);
    } catch {
      this.tray = new Tray(nativeImage.createFromPath(this.iconPath));
    }
    this.tray.setToolTip('CornerTalk');
    this.tray.setContextMenu(Menu.buildFromTemplate(this.buildAppMenu()));
    this.tray.on('click', () => {
      // 左键点击托盘时若聊天窗口刚因失焦收起，不立刻又弹出来。
      if (Date.now() - this.lastBlurHideAt < 350) return;
      this.toggleChat();
    });
  }

  /** 托盘与悬浮图标右键菜单共用同一份模板。 */
  buildAppMenu() {
    return appMenuTemplate({
      open: () => this.showChat(),
      newConversation: () => {
        Promise.resolve(this.state.newConversation()).then(() => {
          this.state.emit();
          this.showChat();
        });
      },
      openSettings: () => this.openSettings(),
      quit: () => this.requestQuit(),
    });
  }

  /**
   * 在悬浮图标上弹出右键菜单。
   * 图标窗口默认 focusable: false（不抢焦点），而原生菜单需要可聚焦的宿主窗口，
   * 因此弹出期间临时打开可聚焦，菜单关闭后恢复。
   */
  popupIconMenu(payload) {
    if (!this.iconWindow || this.iconWindow.isDestroyed()) return;
    const bounds = this.iconWindow.getBounds();
    const options = {
      window: this.iconWindow,
      callback: () => {
        if (this.iconWindow && !this.iconWindow.isDestroyed()) {
          try { this.iconWindow.setFocusable(false); } catch { /* 忽略 */ }
        }
        // 菜单里选了「打开 / 新建对话」时，把焦点交还给聊天窗口，避免它失焦后被收起。
        if (this.chatWindow && !this.chatWindow.isDestroyed() && this.chatWindow.isVisible()) {
          try { this.chatWindow.focus(); } catch { /* 忽略 */ }
        }
      },
    };
    const x = Number(payload?.x);
    const y = Number(payload?.y);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      options.x = Math.round(x - bounds.x);
      options.y = Math.round(y - bounds.y);
    }
    try { this.iconWindow.setFocusable(true); } catch { /* 忽略 */ }
    Menu.buildFromTemplate(this.buildAppMenu()).popup(options);
  }

  /** 由 main.js 注入退出流程（先落盘再真正退出）。 */
  requestQuit() {
    if (this.onQuitRequest) this.onQuitRequest();
  }

  // ---------- 显示 / 隐藏 ----------

  toggleChat() {
    if (this.chatWindow && this.chatWindow.isVisible()) this.hideChat();
    else this.showChat();
  }

  showChat() {
    if (!this.chatWindow) return;
    this.positionChat();
    // 从托盘 / 悬浮图标右键菜单打开时，菜单关闭会让焦点短暂回到宿主窗口，
    // 聊天窗口随即失焦并被 blur 逻辑收起。这里给一个很短的保护期，避免「闪一下就没了」。
    this.suppressBlur += 1;
    this.chatWindow.show();
    this.chatWindow.focus();
    this.state.focusRequest += 1;
    this.state.emit();
    setTimeout(() => { this.suppressBlur = Math.max(0, this.suppressBlur - 1); }, 450);
  }

  hideChat() {
    if (!this.chatWindow || !this.chatWindow.isVisible()) return;
    this.chatWindow.hide();
    Promise.resolve(this.state.flushDraft()).catch(() => {});
  }

  // ---------- 图标位置 ----------

  displayForIcon() {
    const bounds = this.iconWindow ? this.iconWindow.getBounds() : null;
    if (bounds) {
      const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
      const found = screen.getAllDisplays().find((display) => {
        const area = display.workArea;
        return center.x >= area.x && center.x <= area.x + area.width && center.y >= area.y && center.y <= area.y + area.height;
      });
      if (found) return found;
      return screen.getDisplayMatching(bounds);
    }
    return screen.getPrimaryDisplay();
  }

  restoreIconPosition() {
    const savedID = this.prefs.get('screenID', null);
    const displays = screen.getAllDisplays();
    let display = displays.find((item) => String(item.id) === String(savedID));
    if (!display) display = screen.getPrimaryDisplay();
    const bounds = WP.iconBounds(display);
    const savedRight = Number(this.prefs.get('iconRightFromScreen', WP.defaultIconInset));
    const savedBottom = Number(this.prefs.get('iconBottomFromScreen', WP.defaultIconInset));
    const right = Number.isFinite(savedRight) ? savedRight : WP.defaultIconInset;
    const bottom = Number.isFinite(savedBottom) ? savedBottom : WP.defaultIconInset;
    const size = { width: WP.iconVisualSize, height: WP.iconVisualSize };
    const visual = WP.iconOrigin(right, bottom, size, bounds);
    const winRect = WP.iconWindowRect(visual);
    this.iconWindow.setBounds({
      x: Math.round(winRect.x), y: Math.round(winRect.y), width: WP.iconWindowSize, height: WP.iconWindowSize,
    });
  }

  saveIconPosition() {
    if (!this.iconWindow) return;
    const display = this.displayForIcon();
    const bounds = WP.iconBounds(display);
    const visual = WP.visualIconRect(this.iconWindow.getBounds());
    this.prefs.set('screenID', String(display.id));
    this.prefs.set('iconRightFromScreen', Math.round(bounds.x + bounds.width - (visual.x + visual.width)));
    this.prefs.set('iconBottomFromScreen', Math.round(bounds.y + bounds.height - (visual.y + visual.height)));
  }

  resetIconPosition() {
    const display = this.displayForIcon();
    this.prefs.set('screenID', String(display.id));
    this.prefs.set('iconRightFromScreen', WP.defaultIconInset);
    this.prefs.set('iconBottomFromScreen', WP.defaultIconInset);
    this.restoreIconPosition();
    this.positionChat();
  }

  handleDisplayChange() {
    if (!this.iconWindow) return;
    // 显示器断开后回退到主屏并保持图标在工作区内
    const displays = screen.getAllDisplays();
    const bounds = this.iconWindow.getBounds();
    const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const visible = displays.some((display) => {
      const area = display.workArea;
      return center.x >= area.x && center.x <= area.x + area.width && center.y >= area.y && center.y <= area.y + area.height;
    });
    if (!visible) {
      const primary = screen.getPrimaryDisplay();
      const area = WP.iconBounds(primary);
      const right = Number(this.prefs.get('iconRightFromScreen', WP.defaultIconInset));
      const bottom = Number(this.prefs.get('iconBottomFromScreen', WP.defaultIconInset));
      const visual = WP.iconOrigin(Number.isFinite(right) ? right : WP.defaultIconInset,
        Number.isFinite(bottom) ? bottom : WP.defaultIconInset,
        { width: WP.iconVisualSize, height: WP.iconVisualSize }, area);
      const winRect = WP.iconWindowRect(visual);
      this.iconWindow.setBounds({ x: Math.round(winRect.x), y: Math.round(winRect.y), width: WP.iconWindowSize, height: WP.iconWindowSize });
    }
    this.positionChat();
  }

  // ---------- 聊天窗口定位与缩放 ----------

  positionChat() {
    if (!this.chatWindow) return;
    const display = this.displayForIcon();
    const iconVisual = WP.visualIconRect(this.iconWindow.getBounds());
    const baseSize = WP.sanitizedChatSize({
      width: Number(this.prefs.get('chatBaseWidth', this.baseChatSize.width)),
      height: Number(this.prefs.get('chatBaseHeight', this.baseChatSize.height)),
    });
    this.baseChatSize = baseSize;
    const panel = WP.chatFrame(iconVisual, display.workArea, baseSize, this.state.sidebarVisible);
    this.applyPanelFrame(panel, display);
  }

  applyPanelFrame(panel, display) {
    this.chatPanelFrame = panel;
    this.chatWorkArea = display.workArea;
    const winRect = WP.panelToWindow(panel, WP.chatShadowMargin);
    this.chatWindow.setBounds({
      x: Math.round(winRect.x), y: Math.round(winRect.y), width: Math.round(winRect.width), height: Math.round(winRect.height),
    });
  }

  minSizeForChat(workArea) {
    const minWidth = this.state.sidebarVisible && workArea.width >= WP.minBaseChatSize.width + WP.sidebarWidth
      ? WP.minBaseChatSize.width + WP.sidebarWidth
      : WP.minBaseChatSize.width;
    return {
      width: Math.min(minWidth, workArea.width),
      height: Math.min(WP.minBaseChatSize.height, workArea.height),
    };
  }

  beginChatResize(edges) {
    if (!this.chatPanelFrame || !this.chatWorkArea) return;
    const display = screen.getDisplayMatching({
      x: Math.round(this.chatPanelFrame.x), y: Math.round(this.chatPanelFrame.y),
      width: Math.round(this.chatPanelFrame.width), height: Math.round(this.chatPanelFrame.height),
    });
    const workArea = display.workArea;
    this.resizeSession = {
      startFrame: { ...this.chatPanelFrame },
      workArea: { ...workArea },
      display,
      edges: Array.isArray(edges) ? edges : [],
      minSize: this.minSizeForChat(workArea),
      maxSize: { width: workArea.width, height: workArea.height },
    };
  }

  moveChatResize(delta) {
    if (!this.resizeSession) return;
    const session = this.resizeSession;
    const frame = WP.resizedFrame({
      startFrame: session.startFrame,
      delta: { x: Number(delta?.x) || 0, y: Number(delta?.y) || 0 },
      edges: session.edges,
      minSize: session.minSize,
      maxSize: session.maxSize,
      workArea: session.workArea,
    });
    this.applyPanelFrame(frame, session.display);
    this.persistBaseSizeFromFrame(frame);
  }

  endChatResize() {
    this.resizeSession = null;
  }

  persistBaseSizeFromFrame(frame) {
    const includesSidebar = this.state.sidebarVisible && frame.width > 500;
    const rawBaseWidth = includesSidebar ? frame.width - WP.sidebarWidth : frame.width;
    const base = WP.sanitizedChatSize({ width: rawBaseWidth, height: frame.height });
    this.baseChatSize = base;
    this.prefs.set('chatBaseWidth', base.width);
    this.prefs.set('chatBaseHeight', base.height);
  }

  // ---------- 主题 ----------

  applyTheme() {
    if (!this.state) return;
    const resolved = resolveTheme(this.state.theme, nativeTheme.shouldUseDarkColors);
    const desired = resolved.meta.mode === 'auto' ? 'system' : resolved.meta.mode;
    if (nativeTheme.themeSource !== desired) nativeTheme.themeSource = desired;
    if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
      this.settingsWindow.setBackgroundColor(resolved.palette.solidBackground);
    }
  }

  // ---------- 设置窗口 ----------

  openSettings(tab = null) {
    this.hideChat();
    if (!this.settingsWindow || this.settingsWindow.isDestroyed()) {
      const resolved = resolveTheme(this.state.theme, nativeTheme.shouldUseDarkColors);
      this.settingsWindow = new BrowserWindow({
        width: 760, height: 600, useContentSize: true, resizable: false, maximizable: false,
        minimizable: true, show: false, autoHideMenuBar: true, title: 'CornerTalk · 设置',
        backgroundColor: resolved.palette.solidBackground, icon: this.iconPath,
        webPreferences: {
          preload: this.preloadPath, contextIsolation: true, nodeIntegration: false,
          sandbox: false, spellcheck: false,
        },
      });
      this.settingsWindow.setMenuBarVisibility(false);
      this.settingsWindow.setMenu(null);
      this.settingsWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      this.settingsWindow.webContents.on('will-navigate', (event) => event.preventDefault());
      this.settingsWindow.webContents.once('did-finish-load', () => {
        this.settingsLoaded = true;
        if (this.settingsWindow && this.settingsWindow.isVisible()) {
          this.sendStateTo(this.settingsWindow, this.state.viewState());
          this.settingsWindow.webContents.send('settings:tab', this.pendingSettingsTab);
        }
      });
      this.settingsWindow.on('close', (event) => {
        if (!this.quitting) {
          event.preventDefault();
          this.settingsWindow.hide();
        }
      });
      this.settingsWindow.loadFile(path.join(this.rendererDir, 'settings.html'));
    }
    this.applyTheme();
    this.pendingSettingsTab = tab || null;
    this.settingsWindow.show();
    this.settingsWindow.focus();
    const snapshot = this.state.viewState();
    snapshot.settingsTabRequest = tab || null;
    this.sendStateTo(this.settingsWindow, snapshot);
    if (this.settingsLoaded && tab) this.settingsWindow.webContents.send('settings:tab', tab);
  }

  // ---------- 状态广播 ----------

  sendStateTo(win, snapshot) {
    if (!win || win.isDestroyed()) return;
    if (win.webContents.isLoading()) {
      win.webContents.once('did-finish-load', () => {
        if (!win.isDestroyed()) win.webContents.send('state', snapshot);
      });
      return;
    }
    win.webContents.send('state', snapshot);
  }

  sendIconState() {
    if (!this.iconWindow || this.iconWindow.isDestroyed() || !this.iconLoaded) return;
    this.iconWindow.webContents.send('state', {
      theme: this.state.theme,
      iconLocked: this.state.iconLocked,
      isGenerating: this.state.isGenerating,
      isCurrentGenerating: this.state.isCurrentGenerating,
    });
  }

  broadcastState(snapshot) {
    if (this.chatLoaded && this.chatWindow && !this.chatWindow.isDestroyed()) {
      this.chatWindow.webContents.send('state', snapshot);
    }
    if (this.settingsLoaded && this.settingsWindow && !this.settingsWindow.isDestroyed() && this.settingsWindow.isVisible()) {
      this.settingsWindow.webContents.send('state', snapshot);
    }
    this.sendIconState();
  }

  // ---------- 主进程 → 聊天渲染层的确认询问 ----------

  askChat(question) {
    return new Promise((resolve) => {
      if (!this.chatWindow || this.chatWindow.isDestroyed()) {
        resolve(false);
        return;
      }
      const id = ++this.askSeq;
      this.pendingAsks.set(id, resolve);
      if (!this.chatWindow.isVisible()) this.showChat();
      const send = () => {
        if (this.chatWindow && !this.chatWindow.isDestroyed()) this.chatWindow.webContents.send('ui:ask', { ...question, id });
      };
      if (this.chatLoaded) send();
      else this.chatWindow.webContents.once('did-finish-load', send);
    });
  }

  // ---------- 全局快捷键 ----------

  static accelerator(key, modifiers) {
    const mod = MODIFIER_ACCELERATORS[modifiers] || MODIFIER_ACCELERATORS.Alt;
    const code = KEY_ACCELERATORS[key] || KEY_ACCELERATORS.Space;
    return `${mod}+${code}`;
  }

  registerShortcut() {
    if (this.hotKeyRegistered && this.hotKeyAccelerator) {
      try { globalShortcut.unregister(this.hotKeyAccelerator); } catch { /* 忽略 */ }
      this.hotKeyRegistered = false;
    }
    const accelerator = WindowCoordinator.accelerator(this.state.shortcutKey, this.state.shortcutModifiers);
    let ok = false;
    try {
      ok = globalShortcut.register(accelerator, () => this.toggleChat());
    } catch {
      ok = false;
    }
    if (ok) {
      this.hotKeyRegistered = true;
      this.hotKeyAccelerator = accelerator;
      this.state.shortcutError = null;
    } else {
      this.state.shortcutError = `快捷键 ${accelerator} 注册失败，可能已被其他应用占用。请更换组合。`;
      this.state.notice = this.state.shortcutError;
    }
    this.state.emit();
  }

  // ---------- IPC（拖拽/缩放/询问回复） ----------

  attachIpc() {
    ipcMain.on('icon:dragStart', () => {
      if (this.state.iconLocked || !this.iconWindow) return;
      const cursor = screen.getCursorScreenPoint();
      this.iconDrag = {
        startCursor: cursor,
        startVisual: WP.visualIconRect(this.iconWindow.getBounds()),
        moved: false,
      };
    });
    ipcMain.on('icon:dragMove', () => {
      if (!this.iconDrag || !this.iconWindow) return;
      this.iconDrag.moved = true;
      const cursor = screen.getCursorScreenPoint();
      const displays = screen.getAllDisplays();
      const display = displays.find((item) => {
        const area = item.workArea;
        return cursor.x >= area.x && cursor.x <= area.x + area.width && cursor.y >= area.y && cursor.y <= area.y + area.height;
      }) || screen.getDisplayNearestPoint(cursor);
      const bounds = WP.iconBounds(display);
      const desired = {
        x: this.iconDrag.startVisual.x + (cursor.x - this.iconDrag.startCursor.x),
        y: this.iconDrag.startVisual.y + (cursor.y - this.iconDrag.startCursor.y),
      };
      const clamped = WP.clamp(desired, { width: WP.iconVisualSize, height: WP.iconVisualSize }, bounds);
      const winRect = WP.iconWindowRect(clamped);
      this.iconWindow.setBounds({
        x: Math.round(winRect.x), y: Math.round(winRect.y), width: WP.iconWindowSize, height: WP.iconWindowSize,
      });
    });
    ipcMain.on('icon:dragEnd', () => {
      if (!this.iconDrag) return;
      this.iconDrag = null;
      this.saveIconPosition();
      this.positionChat();
    });
    ipcMain.on('icon:click', () => {
      // 图标解锁时渲染层按下就会先发 dragStart；没拖动就松手时它发的是 click。
      // 旧实现这里直接 return，导致单击被吞掉，而且 iconDrag 永远不清除，之后所有单击都失效。
      if (this.iconDrag) {
        const moved = this.iconDrag.moved;
        this.iconDrag = null;
        // 真的拖动过却还收到 click：按拖动收尾处理，不再切换聊天窗口。
        if (moved) {
          this.saveIconPosition();
          this.positionChat();
          return;
        }
      }
      this.toggleChat();
    });
    ipcMain.on('icon:contextMenu', (_event, payload) => this.popupIconMenu(payload));

    ipcMain.on('chat:resizeStart', (_event, payload) => this.beginChatResize(payload?.edges));
    ipcMain.on('chat:resizeMove', (_event, payload) => this.moveChatResize(payload?.delta));
    ipcMain.on('chat:resizeEnd', () => this.endChatResize());

    ipcMain.on('ui:answer', (_event, payload) => {
      const id = payload && payload.id;
      const resolve = this.pendingAsks.get(id);
      if (resolve) {
        this.pendingAsks.delete(id);
        resolve(Boolean(payload.value));
      }
    });
  }

  // ---------- 清理 ----------

  prepareQuit() {
    this.quitting = true;
    for (const resolve of this.pendingAsks.values()) resolve(false);
    this.pendingAsks.clear();
    try { globalShortcut.unregisterAll(); } catch { /* 忽略 */ }
    this.hotKeyRegistered = false;
    if (this.tray) {
      try { this.tray.destroy(); } catch { /* 忽略 */ }
      this.tray = null;
    }
    for (const win of [this.iconWindow, this.chatWindow, this.settingsWindow]) {
      if (win && !win.isDestroyed()) {
        try { win.destroy(); } catch { /* 忽略 */ }
      }
    }
  }
}

module.exports = { WindowCoordinator };
