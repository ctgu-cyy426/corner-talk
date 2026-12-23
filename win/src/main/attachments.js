'use strict';

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { ChatError } = require('../shared/errors');

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'bmp', 'gif', 'webp', 'ico']);

/**
 * 图片附件存储（对应 macOS 版 AttachmentStore）。
 * 目录：%APPDATA%/CornerTalk/attachments；落盘前等比缩放至最长边 ≤ 1600，
 * 有透明通道存 PNG，否则 JPEG 0.82；消息里只保存元数据。
 */
class AttachmentStore {
  constructor(options = {}) {
    this.directory = options.directory;
    this.nativeImage = options.nativeImage;
    this.maxAttachmentsPerMessage = 4;
    this.maxDimension = 1600;
  }

  /** 附件文件是否仍在磁盘上（用于恢复草稿附件时过滤失效记录）。 */
  exists(attachment) {
    if (!attachment || typeof attachment.filename !== 'string') return false;
    if (!/^[A-Za-z0-9-]+\.(png|jpg|jpeg)$/.test(attachment.filename)) return false;
    return fs.existsSync(path.join(this.directory, attachment.filename));
  }

  url(attachment) {
    return path.join(this.directory, attachment.filename);
  }

  static isImagePath(filePath) {
    const ext = path.extname(String(filePath || '')).replace('.', '').toLowerCase();
    return IMAGE_EXTENSIONS.has(ext);
  }

  savePath(filePath) {
    if (!AttachmentStore.isImagePath(filePath)) throw new ChatError('invalidAttachment');
    let image;
    try {
      image = this.nativeImage.createFromPath(filePath);
    } catch {
      throw new ChatError('invalidAttachment');
    }
    return this.saveImage(image);
  }

  saveBuffer(buffer) {
    let image;
    try {
      image = this.nativeImage.createFromBuffer(buffer);
    } catch {
      throw new ChatError('invalidAttachment');
    }
    return this.saveImage(image);
  }

  saveDataURL(dataURL) {
    let image;
    try {
      image = this.nativeImage.createFromDataURL(dataURL);
    } catch {
      throw new ChatError('invalidAttachment');
    }
    return this.saveImage(image);
  }

  saveImage(image) {
    if (!image || image.isEmpty()) throw new ChatError('invalidAttachment');
    let resized = image;
    const size = image.getSize();
    const longest = Math.max(size.width, size.height);
    if (longest > this.maxDimension && longest > 0) {
      const scale = this.maxDimension / longest;
      const width = Math.max(1, Math.round(size.width * scale));
      const height = Math.max(1, Math.round(size.height * scale));
      resized = image.resize({ width, height, quality: 'best' });
    }
    const finalSize = resized.getSize();
    const hasAlpha = AttachmentStore.hasTransparency(resized);
    let data;
    let ext;
    let mimeType;
    if (hasAlpha) {
      data = resized.toPNG();
      ext = 'png';
      mimeType = 'image/png';
    } else {
      data = resized.toJPEG(82);
      ext = 'jpg';
      mimeType = 'image/jpeg';
    }
    if (!data || data.length === 0) throw new ChatError('invalidAttachment');
    fs.mkdirSync(this.directory, { recursive: true });
    const id = randomUUID();
    const filename = `${id}.${ext}`;
    const target = path.join(this.directory, filename);
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, target);
    return { id, filename, mimeType, width: finalSize.width, height: finalSize.height };
  }

  image(attachment) {
    try {
      const image = this.nativeImage.createFromPath(this.url(attachment));
      return image && !image.isEmpty() ? image : null;
    } catch {
      return null;
    }
  }

  dataURI(attachment) {
    try {
      const data = fs.readFileSync(this.url(attachment));
      if (!data.length) return null;
      return `data:${attachment.mimeType};base64,${data.toString('base64')}`;
    } catch {
      return null;
    }
  }

  remove(attachments) {
    for (const item of attachments || []) {
      try { fs.unlinkSync(this.url(item)); } catch { /* 文件可能已不存在 */ }
    }
  }

  /**
   * 检测透明通道：nativeImage.toBitmap() 的像素为 4 字节对齐（RGB(A)/BGR(A)），
   * 第 4 字节均为 alpha，扫描到任意 alpha < 255 即认为带透明通道。
   */
  static hasTransparency(image) {
    try {
      const bitmap = image.toBitmap();
      if (!bitmap || bitmap.length < 4) return false;
      for (let i = 3; i < bitmap.length; i += 4) {
        if (bitmap[i] < 255) return true;
      }
      return false;
    } catch {
      return false;
    }
  }
}

module.exports = { AttachmentStore, IMAGE_EXTENSIONS };
