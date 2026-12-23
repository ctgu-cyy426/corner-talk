/* 渲染进程公共工具：主题变量注入、DOM 辅助、文本转义、时间格式化 */
(function () {
  'use strict';

  const api = window.cornerTalk;

  function rgba(rgb, alpha) { return `rgba(${rgb}, ${alpha})`; }

  let currentTheme = 'aurora';

  function applyTheme(themeID) {
    currentTheme = themeID || 'aurora';
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const { palette, dark } = api.getTheme(currentTheme, prefersDark);
    const root = document.documentElement;
    root.dataset.theme = currentTheme;
    root.dataset.scheme = dark ? 'dark' : 'light';
    const style = root.style;
    const set = (name, value) => style.setProperty(name, value);
    set('--accent', palette.accent);
    set('--accent-rgb', palette.accentRgb);
    set('--ink', palette.ink);
    set('--ink-rgb', palette.inkRgb);
    set('--icon-accent', palette.iconAccent);
    set('--on-accent', palette.onAccent);
    set('--bg', palette.background);
    set('--card', palette.card);
    set('--icon-bg', palette.iconBackground);
    set('--text', palette.text);
    set('--text-rgb', palette.textRgb);
    set('--border', palette.border);
    set('--shadow', palette.shadow);
    set('--bubble', palette.bubble);
    set('--code-bg', palette.codeBg);
    set('--solid', palette.solidBackground);
    set('--accent-soft', rgba(palette.accentRgb, 0.07));
    set('--accent-2', rgba(palette.accentRgb, 0.11));
    set('--accent-3', rgba(palette.accentRgb, 0.15));
    set('--accent-4', rgba(palette.accentRgb, 0.24));
    set('--line', rgba(palette.textRgb, 0.13));
    set('--line-soft', rgba(palette.textRgb, 0.07));
    set('--muted', rgba(palette.textRgb, 0.64));
    set('--faint', rgba(palette.textRgb, 0.42));
    set('--field-bg', dark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.72)');
    set('--field-border', rgba(palette.textRgb, dark ? 0.2 : 0.15));
    set('--hover', rgba(palette.textRgb, 0.07));
    set('--sheet-bg', palette.solidBackground);
    set('color-scheme', dark ? 'dark' : 'light');
  }

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    applyTheme(currentTheme);
    window.dispatchEvent(new CustomEvent('ct-theme'));
  });

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function formatDay(value) {
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  }

  /** 统一的命令调用：返回 { ok, data, error } 并默认不抛异常。 */
  async function invoke(cmd, payload) {
    try {
      const result = await api.invoke(cmd, payload || {});
      return result || { ok: false, error: '无响应' };
    } catch (error) {
      return { ok: false, error: (error && error.message) || String(error) };
    }
  }

  /** 复制文本并返回短暂反馈：按钮文案先变为“已复制”，1.5 秒后复原。 */
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(String(text == null ? '' : text));
      return true;
    } catch {
      return false;
    }
  }

  function withCopyFeedback(button, idleLabel, action) {
    const original = idleLabel || button.textContent;
    const timerKey = '__copyTimer';
    button.addEventListener('click', async () => {
      const ok = await action();
      if (!ok) return;
      button.textContent = '已复制';
      button.classList.add('copied');
      if (button[timerKey]) clearTimeout(button[timerKey]);
      button[timerKey] = setTimeout(() => {
        button.textContent = original;
        button.classList.remove('copied');
      }, 1500);
    });
  }

  /** 图片缓存：通过主进程读取附件文件（带文件名白名单校验）。 */
  const imageCache = new Map();
  function getImage(filename) {
    if (!filename) return Promise.resolve(null);
    if (imageCache.has(filename)) return imageCache.get(filename);
    const promise = invoke('ui:getImage', { filename }).then((r) => (r.ok ? r.data : null));
    imageCache.set(filename, promise);
    return promise;
  }

  window.CT = {
    api, applyTheme, esc, formatDay, invoke, copyText, withCopyFeedback, getImage, rgba,
    icon: (name, size, cls) => window.CTIcons.icon(name, size, cls),
    mark: (size, color) => window.CTIcons.mark(size, color),
  };
})();
