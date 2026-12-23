'use strict';

const fs = require('fs');
const path = require('path');

const DPAPI_ERROR = '无法访问 Windows 凭据加密（DPAPI），请检查当前用户配置。';

/**
 * API Key 本地加密存储（macOS 版用 Keychain，Windows 版用 DPAPI / safeStorage）。
 * 密文独立保存在 userData/secrets.json，不进入 SQLite、偏好文件或日志。
 * codec 注入 { isAvailable(), encrypt(text), decrypt(buffer) }，便于测试替换。
 */
class SecretStore {
  constructor(options = {}) {
    this.filePath = options.filePath;
    this.codec = options.codec;
    this.data = {};
    this.loaded = false;
  }

  load() {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (this.filePath && fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (parsed && typeof parsed === 'object') this.data = parsed;
      }
    } catch {
      this.data = {};
    }
  }

  persist() {
    if (!this.filePath) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }

  async available() {
    try {
      return Boolean(await this.codec.isAvailable());
    } catch {
      return false;
    }
  }

  async read(reference) {
    this.load();
    const entry = this.data[reference];
    if (!entry) return null;
    try {
      const value = await this.codec.decrypt(Buffer.from(entry, 'base64'));
      return typeof value === 'string' && value.length ? value : null;
    } catch {
      throw new Error(DPAPI_ERROR);
    }
  }

  async save(value, reference) {
    if (!(await this.available())) throw new Error(DPAPI_ERROR);
    const encrypted = await this.codec.encrypt(String(value));
    if (!encrypted || !encrypted.length) throw new Error(DPAPI_ERROR);
    this.load();
    this.data[reference] = Buffer.from(encrypted).toString('base64');
    this.persist();
  }

  async remove(reference) {
    this.load();
    if (!Object.prototype.hasOwnProperty.call(this.data, reference)) return;
    delete this.data[reference];
    this.persist();
  }
}

/**
 * 把 Electron safeStorage 包装成统一的 { isAvailable, encrypt, decrypt } 编解码器。
 * 注意：Electron 45 起 decryptStringAsync 返回 { shouldReEncrypt, result } 对象
 * （旧版同步 decryptString 返回字符串），这里统一解包为字符串，避免上层把解出的对象当成失败。
 */
function createSafeStorageCodec(safeStorage) {
  return {
    async isAvailable() {
      if (typeof safeStorage.isAsyncEncryptionAvailable === 'function') return safeStorage.isAsyncEncryptionAvailable();
      return safeStorage.isEncryptionAvailable();
    },
    async encrypt(text) {
      if (typeof safeStorage.encryptStringAsync === 'function') return safeStorage.encryptStringAsync(text);
      return safeStorage.encryptString(text);
    },
    async decrypt(buffer) {
      if (typeof safeStorage.decryptStringAsync === 'function') {
        const decrypted = await safeStorage.decryptStringAsync(buffer);
        if (decrypted && typeof decrypted === 'object') {
          return typeof decrypted.result === 'string' ? decrypted.result : '';
        }
        return decrypted;
      }
      return safeStorage.decryptString(buffer);
    },
  };
}

module.exports = { SecretStore, DPAPI_ERROR, createSafeStorageCodec };
