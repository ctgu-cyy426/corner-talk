'use strict';

/**
 * 由 resources/AppIcon.png 生成多尺寸 resources/AppIcon.ico（PNG 编码的多帧 ICO，Vista+ 支持）。
 * 运行：npm run make-icon
 */
const fs = require('node:fs');
const path = require('node:path');
const { app, nativeImage } = require('electron');

const SIZES = [16, 24, 32, 48, 64, 128, 256];

function buildIco(frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  const entries = [];
  let offset = 6 + frames.length * 16;
  for (const { size, png } of frames) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...frames.map((frame) => frame.png)]);
}

app.whenReady().then(() => {
  const source = path.join(__dirname, '..', 'resources', 'AppIcon.png');
  const target = path.join(__dirname, '..', 'resources', 'AppIcon.ico');
  const image = nativeImage.createFromPath(source);
  if (image.isEmpty()) {
    console.error('无法读取源图标：' + source);
    app.exit(1);
    return;
  }
  const frames = SIZES.map((size) => ({
    size,
    png: image.resize({ width: size, height: size, quality: 'best' }).toPNG(),
  }));
  fs.writeFileSync(target, buildIco(frames));
  console.log('已生成 ' + target + '（' + SIZES.join('/') + '）');
  app.exit(0);
});
