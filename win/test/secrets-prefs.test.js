'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SecretStore, DPAPI_ERROR, createSafeStorageCodec } = require('../src/main/secrets');
const { Prefs } = require('../src/main/prefs');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cornertalk-secret-'));
}

/** 测试用可逆编解码：前缀 + 反转字节，模拟 DPAPI 的密文/明文转换。 */
const fakeCodec = {
  available: true,
  async isAvailable() { return fakeCodec.available; },
  async encrypt(text) {
    return Buffer.concat([Buffer.from('enc:'), Buffer.from(Buffer.from(text, 'utf8')).reverse()]);
  },
  async decrypt(buffer) {
    if (!buffer.subarray(0, 4).equals(Buffer.from('enc:'))) throw new Error('bad cipher');
    return Buffer.from(buffer.subarray(4)).reverse().toString('utf8');
  },
};

test('API Key 加密落盘：保存、读取、重启后仍可解密、移除', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'secrets.json');
  try {
    const secrets = new SecretStore({ filePath: file, codec: fakeCodec });
    assert.equal(await secrets.read('provider.deepseek'), null);
    await secrets.save('sk-test-1234', 'provider.deepseek');
    assert.equal(await secrets.read('provider.deepseek'), 'sk-test-1234');

    // 磁盘上不应出现明文
    const raw = fs.readFileSync(file, 'utf8');
    assert.ok(!raw.includes('sk-test-1234'));
    assert.ok(raw.includes('provider.deepseek'));

    // 新实例从文件加载并解密
    const reopened = new SecretStore({ filePath: file, codec: fakeCodec });
    assert.equal(await reopened.read('provider.deepseek'), 'sk-test-1234');
    // 不同服务商的密钥互不干扰
    await reopened.save('sk-other', 'provider.doubao');
    assert.equal(await reopened.read('provider.deepseek'), 'sk-test-1234');
    await reopened.remove('provider.deepseek');
    assert.equal(await reopened.read('provider.deepseek'), null);
    assert.equal(await reopened.read('provider.doubao'), 'sk-other');
    // 移除不存在的引用不报错
    await reopened.remove('provider.missing');
    await reopened.remove('provider.missing');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('DPAPI 不可用或密文损坏时给出明确中文错误', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'secrets.json');
  try {
    const unavailable = new SecretStore({ filePath: file, codec: { ...fakeCodec, async isAvailable() { return false; } } });
    await assert.rejects(unavailable.save('sk', 'provider.x'), (error) => error.message === DPAPI_ERROR);

    const working = new SecretStore({ filePath: file, codec: fakeCodec });
    await working.save('sk', 'provider.x');
    fs.writeFileSync(file, JSON.stringify({ 'provider.x': Buffer.from('garbage').toString('base64') }), 'utf8');
    const broken = new SecretStore({ filePath: file, codec: fakeCodec });
    await assert.rejects(broken.read('provider.x'), (error) => error.message === DPAPI_ERROR);

    // 损坏的 JSON 文件按空处理
    fs.writeFileSync(file, '{not json', 'utf8');
    const recovered = new SecretStore({ filePath: file, codec: fakeCodec });
    assert.equal(await recovered.read('provider.x'), null);
    await recovered.save('sk-new', 'provider.x');
    assert.equal(await recovered.read('provider.x'), 'sk-new');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('safeStorage 适配：decryptStringAsync 返回 { shouldReEncrypt, result } 时也能读出密钥', async () => {
  const dir = tempDir();
  const file = path.join(dir, 'secrets.json');
  // 模拟 Electron 45 的异步 API 返回值形态（不是字符串，而是对象）
  const asyncSafeStorage = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (text) => fakeCodec.encrypt(text),
    decryptStringAsync: async (buffer) => ({ shouldReEncrypt: false, result: await fakeCodec.decrypt(buffer) }),
  };
  try {
    const secrets = new SecretStore({ filePath: file, codec: createSafeStorageCodec(asyncSafeStorage) });
    await secrets.save('sk-electron-45', 'provider.deepseek');
    assert.equal(await secrets.read('provider.deepseek'), 'sk-electron-45');

    // 旧版同步 API（返回字符串）保持兼容
    const syncSafeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (text) => Buffer.from(text, 'utf8'),
      decryptString: (buffer) => buffer.toString('utf8'),
    };
    const legacy = new SecretStore({ filePath: path.join(dir, 'legacy.json'), codec: createSafeStorageCodec(syncSafeStorage) });
    await legacy.save('sk-legacy', 'provider.deepseek');
    assert.equal(await legacy.read('provider.deepseek'), 'sk-legacy');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Prefs：默认值、写入即落盘、重启后读取、损坏文件回退为空', () => {
  const dir = tempDir();
  const file = path.join(dir, 'preferences.json');
  try {
    const prefs = new Prefs(file);
    assert.equal(prefs.get('theme', 'aurora'), 'aurora');
    prefs.set('theme', 'paper');
    prefs.set('approvedEndpoints', ['deepseek|https://api.deepseek.com']);
    prefs.set('chatBaseWidth', 520);
    const reopened = new Prefs(file);
    assert.equal(reopened.get('theme'), 'paper');
    assert.deepEqual(reopened.get('approvedEndpoints'), ['deepseek|https://api.deepseek.com']);
    assert.equal(reopened.get('chatBaseWidth'), 520);
    assert.equal(reopened.get('iconLocked', true), true);

    fs.writeFileSync(file, 'broken', 'utf8');
    const fallback = new Prefs(file);
    assert.equal(fallback.get('theme', 'aurora'), 'aurora');
    // 无路径时仅在内存中工作，不抛异常
    const memory = new Prefs(null);
    memory.set('a', 1);
    assert.equal(memory.get('a'), 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
