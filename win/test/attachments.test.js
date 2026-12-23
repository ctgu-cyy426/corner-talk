'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AttachmentStore, IMAGE_EXTENSIONS } = require('../src/main/attachments');
const { ChatError } = require('../src/shared/errors');

/** 模拟 Electron nativeImage 的最小实现：记录写入内容并模拟尺寸/透明通道。 */
function makeFakeNativeImage({ width = 800, height = 600, alpha = false, empty = false } = {}) {
  const image = {
    width, height, alpha, empty, resizedTo: null,
    isEmpty() { return this.empty; },
    getSize() { return { width: this.width, height: this.height }; },
    resize(options) {
      const next = makeFakeNativeImage({ width: options.width, height: options.height, alpha: this.alpha, empty: this.empty });
      next.resizedTo = options;
      return next;
    },
    toBitmap() {
      const bitmap = Buffer.alloc(this.width * this.height * 4, 255);
      if (this.alpha && bitmap.length >= 4) bitmap[3] = 0;
      return bitmap;
    },
    toPNG() { return Buffer.from(`PNG:${this.width}x${this.height}`); },
    toJPEG(quality) { return Buffer.from(`JPG:${this.width}x${this.height}:q${quality}`); },
  };
  return image;
}

function makeStore(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cornertalk-attach-'));
  const calls = { fromPath: [], fromBuffer: [] };
  const nativeImage = {
    createFromPath(filePath) {
      calls.fromPath.push(filePath);
      if (options.fromPathReturnsEmpty) return makeFakeNativeImage({ empty: true });
      return options.fromPathImage || makeFakeNativeImage();
    },
    createFromBuffer(buffer) {
      calls.fromBuffer.push(buffer);
      if (options.fromBufferThrows) throw new Error('bad image');
      return options.fromBufferImage || makeFakeNativeImage();
    },
    createFromDataURL() { return options.fromDataURLImage || makeFakeNativeImage(); },
  };
  const store = new AttachmentStore({ directory: path.join(dir, 'attachments'), nativeImage });
  return { store, dir, calls };
}

test('无透明像素的图片存为 JPEG 0.82，带透明通道存为 PNG，并限制最长边 1600', () => {
  const { store, dir } = makeStore();
  try {
    const jpeg = store.saveImage(makeFakeNativeImage({ width: 800, height: 600, alpha: false }));
    assert.equal(jpeg.mimeType, 'image/jpeg');
    assert.ok(jpeg.filename.endsWith('.jpg'));
    assert.equal(jpeg.width, 800);
    const jpegData = fs.readFileSync(path.join(dir, 'attachments', jpeg.filename), 'utf8');
    assert.equal(jpegData, 'JPG:800x600:q82');

    const png = store.saveImage(makeFakeNativeImage({ width: 300, height: 200, alpha: true }));
    assert.equal(png.mimeType, 'image/png');
    assert.ok(png.filename.endsWith('.png'));
    const pngData = fs.readFileSync(path.join(dir, 'attachments', png.filename), 'utf8');
    assert.equal(pngData, 'PNG:300x200');

    // 最长边超过 1600 时等比缩放
    const huge = store.saveImage(makeFakeNativeImage({ width: 4000, height: 2000, alpha: false }));
    assert.equal(huge.width, 1600);
    assert.equal(huge.height, 800);
    assert.ok(fs.readFileSync(path.join(dir, 'attachments', huge.filename), 'utf8').startsWith('JPG:1600x800'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('savePath 校验扩展名，saveDataURL 走 dataURL 解析，空图片报 invalidAttachment', () => {
  const { store, dir, calls } = makeStore({ fromPathReturnsEmpty: true });
  try {
    assert.equal(AttachmentStore.isImagePath('a/b/c.PNG'), true);
    assert.equal(AttachmentStore.isImagePath('a/b/c.svg'), false);
    assert.equal(AttachmentStore.isImagePath(''), false);
    assert.ok(IMAGE_EXTENSIONS.has('webp'));

    assert.throws(() => store.savePath('notes.txt'), (error) => error instanceof ChatError && error.code === 'invalidAttachment');
    assert.equal(calls.fromPath.length, 0);
    assert.throws(() => store.savePath('empty.png'), (error) => error instanceof ChatError && error.code === 'invalidAttachment');
    assert.deepEqual(calls.fromPath, ['empty.png']);

    assert.throws(() => store.saveImage(null), (error) => error instanceof ChatError && error.code === 'invalidAttachment');
    assert.throws(() => store.saveImage(makeFakeNativeImage({ empty: true })), (error) => error instanceof ChatError && error.code === 'invalidAttachment');

    const fromData = store.saveDataURL('data:image/png;base64,AAAA');
    assert.ok(fromData.filename.endsWith('.jpg')); // 假图片的 alpha=false → JPEG
    assert.equal(fromData.width, 800);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('dataURI 与 remove 清理附件文件，损坏/缺失文件安全返回 null', () => {
  const { store, dir } = makeStore();
  try {
    const saved = store.saveImage(makeFakeNativeImage({ width: 20, height: 10, alpha: false }));
    const uri = store.dataURI(saved);
    assert.equal(uri, `data:image/jpeg;base64,${fs.readFileSync(path.join(dir, 'attachments', saved.filename)).toString('base64')}`);
    assert.ok(store.image(saved) !== null);
    assert.equal(store.dataURI({ ...saved, filename: 'missing.jpg' }), null);

    store.remove([saved, { filename: 'not-there.jpg' }, null]);
    assert.equal(fs.existsSync(path.join(dir, 'attachments', saved.filename)), false);
    store.remove(null);
    assert.equal(store.dataURI(saved), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
