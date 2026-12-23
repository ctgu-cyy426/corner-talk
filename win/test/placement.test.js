'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { WindowPlacement: WP } = require('../src/shared/placement');

test('图标偏移、钳制与侧栏展开尺寸（对齐 macOS transport_tests.placement）', () => {
  const frame = { x: -1200, y: 40, width: 1200, height: 760 };
  const size = { width: 48, height: 48 };
  // Windows 版 y 向下：bottom 表示距工作区底边的距离
  assert.deepEqual(WP.iconOrigin(24, 24, size, frame), { x: -72, y: 728 });
  assert.deepEqual(WP.clamp({ x: 900, y: -500 }, size, frame), { x: -48, y: 40 });
  const chat = WP.chatFrame({ x: -60, y: 52, width: 48, height: 48 }, frame, { width: 500, height: 640 }, true);
  assert.equal(chat.width, 680);
  // 负坐标工作区：被钳制在工作区内
  assert.equal(chat.x, -692);
  assert.equal(chat.y, 40);
});

test('chatFrame 不展开侧栏、超出工作区时钳制、高度受限', () => {
  const work = { x: 0, y: 0, width: 1865, height: 1002 };
  const icon = { x: 1865 - 12 - 48, y: 1002 - 12 - 48, width: 48, height: 48 };
  const collapsed = WP.chatFrame(icon, work, { width: 460, height: 640 }, false);
  assert.equal(collapsed.width, 460);
  assert.equal(collapsed.height, 640);
  assert.equal(collapsed.x + collapsed.width, icon.x + icon.width);
  assert.equal(collapsed.y + collapsed.height + WP.chatGapAboveIcon, icon.y);

  // 图标靠左上角时，弹窗被钳制在工作区内
  const corner = WP.chatFrame({ x: 0, y: 0, width: 48, height: 48 }, work, { width: 460, height: 640 }, true);
  assert.equal(corner.x, 0);
  assert.equal(corner.y, 0);

  // 工作区很窄时不允许展开侧栏
  const narrow = WP.chatFrame({ x: 0, y: 0, width: 48, height: 48 }, { x: 0, y: 0, width: 500, height: 600 }, { width: 460, height: 640 }, true);
  assert.equal(narrow.width, 460);
  // 工作区高度不足时高度受限（至少保留 240）
  const short = WP.chatFrame({ x: 0, y: 0, width: 48, height: 48 }, { x: 0, y: 0, width: 1000, height: 500 }, { width: 460, height: 640 }, false);
  assert.equal(short.height, 428);
});

test('sanitizedChatSize 保底与非法值回退', () => {
  assert.deepEqual(WP.sanitizedChatSize({ width: 100, height: 100 }), { width: 380, height: 440 });
  assert.deepEqual(WP.sanitizedChatSize({ width: NaN, height: Infinity }), { width: 460, height: 640 });
  assert.deepEqual(WP.sanitizedChatSize({ width: 700, height: 800 }), { width: 700, height: 800 });
  assert.deepEqual(WP.sanitizedChatSize(null), { width: 460, height: 640 });
});

test('resizeEdges 命中直边、圆角弧带与内部留空', () => {
  const size = { width: 460, height: 640 };
  assert.deepEqual(WP.resizeEdges({ x: 3, y: 300 }, size), ['left']);
  assert.deepEqual(WP.resizeEdges({ x: 458, y: 300 }, size), ['right']);
  assert.deepEqual(WP.resizeEdges({ x: 200, y: 2 }, size), ['top']);
  assert.deepEqual(WP.resizeEdges({ x: 200, y: 638 }, size), ['bottom']);
  assert.deepEqual(WP.resizeEdges({ x: 1, y: 1 }, size), ['left', 'top']);
  assert.deepEqual(WP.resizeEdges({ x: 459, y: 639 }, size), ['right', 'bottom']);
  // 圆角弧带（距圆心 10.5px 之外）仍属于角部命中区
  assert.deepEqual(WP.resizeEdges({ x: 12, y: 12 }, size), ['left', 'top']);
  // 圆角内部（弧线内侧）不触发缩放
  assert.deepEqual(WP.resizeEdges({ x: 18, y: 18 }, size), []);
  // 四条边之外的内部区域
  assert.deepEqual(WP.resizeEdges({ x: 200, y: 300 }, size), []);
  assert.deepEqual(WP.resizeEdges({ x: -1, y: 300 }, size), []);
  assert.deepEqual(WP.resizeEdges({ x: 200, y: 700 }, size), []);
  assert.deepEqual(WP.resizeEdges({ x: 200, y: 300 }, { width: 0, height: 0 }), []);
});

test('resizedFrame 固定对侧边/角，并限制在工作区与最小/最大尺寸内', () => {
  const startFrame = { x: 100, y: 100, width: 460, height: 500 };
  const workArea = { x: 0, y: 0, width: 1000, height: 800 };
  const minSize = { width: 380, height: 440 };
  const maxSize = { width: 1000, height: 800 };

  // 右边缘向右拖 40 → 宽度 +40，左/上不变
  assert.deepEqual(
    WP.resizedFrame({ startFrame, delta: { x: 40, y: 0 }, edges: ['right'], minSize, maxSize, workArea }),
    { x: 100, y: 100, width: 500, height: 500 });

  // 左边缘向左拖 50 → 对侧右边固定，x 减小、宽度 +50
  assert.deepEqual(
    WP.resizedFrame({ startFrame, delta: { x: -50, y: 0 }, edges: ['left'], minSize, maxSize, workArea }),
    { x: 50, y: 100, width: 510, height: 500 });

  // 上边缘向上拖 30 → 底边固定，y 减小、高度 +30
  assert.deepEqual(
    WP.resizedFrame({ startFrame, delta: { x: 0, y: -30 }, edges: ['top'], minSize, maxSize, workArea }),
    { x: 100, y: 70, width: 460, height: 530 });

  // 下边缘向下拖 30 → y 不变、高度 +30
  assert.deepEqual(
    WP.resizedFrame({ startFrame, delta: { x: 0, y: 30 }, edges: ['bottom'], minSize, maxSize, workArea }),
    { x: 100, y: 100, width: 460, height: 530 });

  // 右下角同时变化
  assert.deepEqual(
    WP.resizedFrame({ startFrame, delta: { x: 20, y: 25 }, edges: ['right', 'bottom'], minSize, maxSize, workArea }),
    { x: 100, y: 100, width: 480, height: 525 });

  // 缩小到低于最小尺寸时被钳制
  assert.deepEqual(
    WP.resizedFrame({ startFrame, delta: { x: -500, y: -500 }, edges: ['right', 'bottom'], minSize, maxSize, workArea }),
    { x: 100, y: 100, width: 380, height: 440 });

  // 左边拖过工作区左边界时，宽度不超过「右边 - 工作区左边界」
  assert.deepEqual(
    WP.resizedFrame({ startFrame, delta: { x: -300, y: 0 }, edges: ['left'], minSize, maxSize, workArea }),
    { x: 0, y: 100, width: 560, height: 500 });

  // 右边拖过工作区右边界
  assert.deepEqual(
    WP.resizedFrame({ startFrame, delta: { x: 900, y: 0 }, edges: ['right'], minSize, maxSize, workArea }),
    { x: 100, y: 100, width: 900, height: 500 });

  // 上边拖过工作区顶部：底边 600 固定，最高到工作区顶部
  assert.deepEqual(
    WP.resizedFrame({ startFrame, delta: { x: 0, y: -900 }, edges: ['top'], minSize, maxSize, workArea }),
    { x: 100, y: 0, width: 460, height: 600 });

  // 下边拖过工作区底部
  assert.deepEqual(
    WP.resizedFrame({ startFrame, delta: { x: 0, y: 900 }, edges: ['bottom'], minSize, maxSize, workArea }),
    { x: 100, y: 100, width: 460, height: 700 });

  // 未命中任何边时保持原样
  assert.deepEqual(
    WP.resizedFrame({ startFrame, delta: { x: 50, y: 50 }, edges: [], minSize, maxSize, workArea }),
    startFrame);
});

test('面板与窗口、视觉图标与图标窗口的换算互为逆运算', () => {
  const panel = { x: 123.4, y: 56.7, width: 460, height: 640 };
  const win = WP.panelToWindow(panel);
  assert.deepEqual(win, { x: 107.4, y: 40.7, width: 492, height: 672 });
  assert.deepEqual(WP.windowToPanel(win), { x: 123.4, y: 56.7, width: 460, height: 640 });

  const visual = { x: 1800, y: 930, width: 48, height: 48 };
  const iconWin = WP.iconWindowRect(visual);
  assert.deepEqual(iconWin, { x: 1796, y: 926, width: 56, height: 56 });
  assert.deepEqual(WP.visualIconRect(iconWin), visual);

  // iconBounds 使用工作区（避开任务栏）
  const display = { workArea: { x: 0, y: 0, width: 1865, height: 1002 }, bounds: { x: 0, y: 0, width: 1865, height: 1049 } };
  assert.deepEqual(WP.iconBounds(display), { x: 0, y: 0, width: 1865, height: 1002 });
});
