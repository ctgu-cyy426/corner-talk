'use strict';

/**
 * Windows 版窗口几何（屏幕坐标：左上角为原点，y 向下）。
 * 算法对齐 macOS 版 windows/window_placement.swift，并适配 Windows 任务栏：
 * 悬浮图标停靠在工作区（workArea）右下角，位于任务栏上方，不会被任务栏遮挡。
 */
const WindowPlacement = {
  defaultIconInset: 12,
  iconVisualSize: 48,
  iconWindowSize: 56,
  iconWindowInset: 4, // 悬浮图标窗口四周留白，容纳悬停放大与描边
  defaultChatSize: { width: 460, height: 640 },
  minBaseChatSize: { width: 380, height: 440 },
  sidebarWidth: 180,
  chatCornerRadius: 22,
  chatShadowMargin: 16, // 透明窗口内留给投影的外边距
  chatGapAboveIcon: 12,

  clamp(origin, size, frame) {
    const maxX = Math.max(frame.x, frame.x + frame.width - size.width);
    const maxY = Math.max(frame.y, frame.y + frame.height - size.height);
    return {
      x: Math.min(Math.max(origin.x, frame.x), maxX),
      y: Math.min(Math.max(origin.y, frame.y), maxY),
    };
  },

  /** 图标允许活动的区域：整个工作区（避开任务栏），而不是含任务栏的物理屏幕。 */
  iconBounds(display) {
    const work = display.workArea;
    return { x: work.x, y: work.y, width: work.width, height: work.height };
  },

  iconOrigin(right, bottom, size, frame) {
    const safeRight = Number.isFinite(right) ? Math.max(0, right) : WindowPlacement.defaultIconInset;
    const safeBottom = Number.isFinite(bottom) ? Math.max(0, bottom) : WindowPlacement.defaultIconInset;
    return WindowPlacement.clamp({
      x: frame.x + frame.width - size.width - safeRight,
      y: frame.y + frame.height - size.height - safeBottom,
    }, size, frame);
  },

  sanitizedChatSize(size) {
    const base = WindowPlacement.minBaseChatSize;
    const fallback = WindowPlacement.defaultChatSize;
    const w = size && Number.isFinite(size.width) ? Math.max(base.width, size.width) : fallback.width;
    const h = size && Number.isFinite(size.height) ? Math.max(base.height, size.height) : fallback.height;
    return { width: w, height: h };
  },

  chatFrame(iconRect, workArea, baseSize, sidebarVisible) {
    const clean = WindowPlacement.sanitizedChatSize(baseSize);
    const expandedWidth = clean.width + WindowPlacement.sidebarWidth;
    let width;
    if (sidebarVisible && workArea.width >= WindowPlacement.minBaseChatSize.width + WindowPlacement.sidebarWidth) {
      width = Math.min(expandedWidth, workArea.width);
    } else {
      width = Math.min(clean.width, workArea.width);
    }
    const height = Math.min(clean.height, Math.max(240, workArea.height - 72));
    const size = { width, height };
    const desired = {
      x: iconRect.x + iconRect.width - width,
      y: iconRect.y - WindowPlacement.chatGapAboveIcon - height,
    };
    const origin = WindowPlacement.clamp(desired, size, workArea);
    return { x: origin.x, y: origin.y, width, height };
  },

  /**
   * 命中面板四条直边与四个圆角弧带，避开内部按钮区域。
   * 返回命中的边集合（'left' | 'right' | 'top' | 'bottom'）。
   */
  resizeEdges(point, size, options = {}) {
    const cornerRadius = options.cornerRadius ?? WindowPlacement.chatCornerRadius;
    const edgeThickness = options.edgeThickness ?? 7;
    const cornerThickness = options.cornerThickness ?? 11.5;
    if (!(size.width > 0 && size.height > 0)) return [];
    if (point.x < 0 || point.x > size.width || point.y < 0 || point.y > size.height) return [];
    const r = Math.min(cornerRadius, size.width / 2, size.height / 2);
    const inner = Math.max(0, r - cornerThickness);
    const inner2 = inner * inner;
    const inLeft = point.x <= r;
    const inRight = point.x >= size.width - r;
    const inTop = point.y <= r;
    const inBottom = point.y >= size.height - r;
    if ((inLeft || inRight) && (inTop || inBottom)) {
      const cx = inLeft ? r : size.width - r;
      const cy = inTop ? r : size.height - r;
      const dx = point.x - cx;
      const dy = point.y - cy;
      if (dx * dx + dy * dy < inner2) return [];
      return [inLeft ? 'left' : 'right', inTop ? 'top' : 'bottom'];
    }
    const edges = [];
    if (point.x <= edgeThickness) edges.push('left');
    else if (point.x >= size.width - edgeThickness) edges.push('right');
    if (point.y <= edgeThickness) edges.push('top');
    else if (point.y >= size.height - edgeThickness) edges.push('bottom');
    return edges;
  },

  /**
   * 拖动单边或对角时固定对侧边/角，支持同时改变宽高并限制在工作区内。
   */
  resizedFrame({ startFrame, delta, edges, minSize, maxSize, workArea }) {
    const minW = Math.max(1, minSize.width);
    const minH = Math.max(1, minSize.height);
    const maxW = Math.max(minW, maxSize.width);
    const maxH = Math.max(minH, maxSize.height);
    let x = startFrame.x;
    let width = startFrame.width;
    if (edges.includes('left')) {
      const rightX = startFrame.x + startFrame.width;
      const limitW = Math.max(minW, Math.min(maxW, rightX - workArea.x));
      width = Math.round(Math.min(Math.max(startFrame.width - delta.x, minW), limitW));
      x = rightX - width;
    } else if (edges.includes('right')) {
      const limitW = Math.max(minW, Math.min(maxW, workArea.x + workArea.width - x));
      width = Math.round(Math.min(Math.max(startFrame.width + delta.x, minW), limitW));
    }
    let y = startFrame.y;
    let height = startFrame.height;
    if (edges.includes('top')) {
      const bottomY = startFrame.y + startFrame.height;
      const limitH = Math.max(minH, Math.min(maxH, bottomY - workArea.y));
      height = Math.round(Math.min(Math.max(startFrame.height - delta.y, minH), limitH));
      y = bottomY - height;
    } else if (edges.includes('bottom')) {
      const limitH = Math.max(minH, Math.min(maxH, workArea.y + workArea.height - y));
      height = Math.round(Math.min(Math.max(startFrame.height + delta.y, minH), limitH));
    }
    return { x, y, width, height };
  },

  /** 面板矩形 → 实际窗口矩形（四周扩出投影留白）。 */
  panelToWindow(panel, margin = WindowPlacement.chatShadowMargin) {
    return { x: panel.x - margin, y: panel.y - margin, width: panel.width + margin * 2, height: panel.height + margin * 2 };
  },

  /** 实际窗口矩形 → 面板矩形。 */
  windowToPanel(windowRect, margin = WindowPlacement.chatShadowMargin) {
    return {
      x: windowRect.x + margin, y: windowRect.y + margin,
      width: Math.max(1, windowRect.width - margin * 2), height: Math.max(1, windowRect.height - margin * 2),
    };
  },

  /** 悬浮图标窗口矩形 → 48×48 视觉图标矩形。 */
  visualIconRect(iconWindowRect) {
    const inset = WindowPlacement.iconWindowInset;
    return {
      x: iconWindowRect.x + inset, y: iconWindowRect.y + inset,
      width: WindowPlacement.iconVisualSize, height: WindowPlacement.iconVisualSize,
    };
  },

  /** 48×48 视觉图标矩形 → 悬浮图标窗口矩形。 */
  iconWindowRect(visualRect) {
    const inset = WindowPlacement.iconWindowInset;
    return { x: visualRect.x - inset, y: visualRect.y - inset, width: WindowPlacement.iconWindowSize, height: WindowPlacement.iconWindowSize };
  },
};

module.exports = { WindowPlacement };
