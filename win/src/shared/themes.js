'use strict';

/**
 * 三套主题与 macOS 版 design/talk_theme.swift 的配色一一对应。
 * 极光玻璃跟随系统深浅色（mode: 'auto'），暖纸奶油固定浅色，午夜石墨固定深色。
 * 渲染层通过 applyTheme 把当前配色写入 CSS 变量，主进程用来设置原生窗口底色。
 */
const THEMES = {
  aurora: {
    id: 'aurora', title: '极光玻璃', subtitle: '一点清透，一点灵感', mode: 'auto',
    light: {
      accent: '#8CBFF2', accentRgb: '140, 191, 242',
      ink: '#2E66A6', inkRgb: '46, 102, 166',
      iconAccent: '#2975E6', onAccent: '#1F4773',
      background: 'rgba(240, 247, 255, 0.94)', card: 'rgba(250, 252, 255, 0.85)',
      iconBackground: '#F5FAFF', solidBackground: '#F0F7FF',
      text: '#1B2A3A', textRgb: '27, 42, 58',
      border: 'rgba(255, 255, 255, 0.55)', shadow: 'rgba(37, 72, 120, 0.28)',
      bubble: 'rgba(140, 191, 242, 0.16)', codeBg: 'rgba(240, 246, 253, 0.92)',
    },
    dark: {
      accent: '#8CBFF2', accentRgb: '140, 191, 242',
      ink: '#A3D1FF', inkRgb: '163, 209, 255',
      iconAccent: '#2975E6', onAccent: '#1F4773',
      background: 'rgba(26, 38, 56, 0.94)', card: 'rgba(36, 51, 71, 0.85)',
      iconBackground: '#212E3D', solidBackground: '#1A2638',
      text: '#E9F1FB', textRgb: '233, 241, 251',
      border: 'rgba(255, 255, 255, 0.16)', shadow: 'rgba(0, 0, 0, 0.5)',
      bubble: 'rgba(140, 191, 242, 0.16)', codeBg: 'rgba(24, 34, 48, 0.92)',
    },
  },
  paper: {
    id: 'paper', title: '暖纸奶油', subtitle: '像翻开一本随手笔记', mode: 'light',
    light: {
      accent: '#B05738', accentRgb: '176, 87, 56',
      ink: '#B05738', inkRgb: '176, 87, 56',
      iconAccent: '#B05738', onAccent: '#FFFFFF',
      background: '#FAF5E8', card: '#FFFCF5',
      iconBackground: '#FFFCF5', solidBackground: '#FAF5E8',
      text: '#3B2F26', textRgb: '59, 47, 38',
      border: 'rgba(176, 87, 56, 0.14)', shadow: 'rgba(90, 58, 36, 0.26)',
      bubble: 'rgba(176, 87, 56, 0.10)', codeBg: '#F6EFE0',
    },
  },
  graphite: {
    id: 'graphite', title: '午夜石墨', subtitle: '留一盏安静的夜灯', mode: 'dark',
    dark: {
      accent: '#75C9B8', accentRgb: '117, 201, 184',
      ink: '#75C9B8', inkRgb: '117, 201, 184',
      iconAccent: '#33A68A', onAccent: '#FFFFFF',
      background: '#1A1F24', card: '#262B30',
      iconBackground: '#262B30', solidBackground: '#1A1F24',
      text: '#E8EEEC', textRgb: '232, 238, 236',
      border: 'rgba(255, 255, 255, 0.10)', shadow: 'rgba(0, 0, 0, 0.55)',
      bubble: 'rgba(117, 201, 184, 0.13)', codeBg: '#1E2429',
    },
  },
};

const THEME_ORDER = ['aurora', 'paper', 'graphite'];

/** 解析某主题在当前深浅模式下的具体配色。 */
function resolveTheme(themeID, systemPrefersDark) {
  const theme = THEMES[themeID] || THEMES.aurora;
  if (theme.mode === 'dark') return { meta: theme, palette: theme.dark, dark: true };
  if (theme.mode === 'light') return { meta: theme, palette: theme.light, dark: false };
  return systemPrefersDark ? { meta: theme, palette: theme.dark, dark: true } : { meta: theme, palette: theme.light, dark: false };
}

module.exports = { THEMES, THEME_ORDER, resolveTheme };
