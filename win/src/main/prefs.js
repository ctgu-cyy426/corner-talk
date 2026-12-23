'use strict';

const fs = require('fs');
const path = require('path');

/** 非敏感偏好（窗口位置与尺寸、主题、字号、快捷键、同意记录等），对应 macOS 版 UserDefaults。 */
class Prefs {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = {};
    try {
      if (filePath && fs.existsSync(filePath)) {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (parsed && typeof parsed === 'object') this.data = parsed;
      }
    } catch {
      this.data = {};
    }
  }

  get(key, fallback = undefined) {
    return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : fallback;
  }

  set(key, value) {
    this.data[key] = value;
    this.flush();
  }

  flush() {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, this.filePath);
    } catch {
      // 偏好写入失败不影响主流程
    }
  }
}

module.exports = { Prefs };
