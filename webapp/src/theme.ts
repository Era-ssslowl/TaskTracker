import { theme, type ThemeConfig } from 'antd';

/**
 * Тема в духе корпоративных панелей вроде Битрикс24: плотные отступы,
 * небольшой радиус, сине-серая гамма, тёмная шапка над светлым содержимым.
 */

export const HEADER_BG = '#2a3543';
export const HEADER_BG_DARK = '#11161d';

export function buildTheme(dark: boolean): ThemeConfig {
  return {
    algorithm: dark ? theme.darkAlgorithm : theme.defaultAlgorithm,
    token: {
      colorPrimary: '#2067b0',
      colorInfo: '#2067b0',
      borderRadius: 4,
      fontSize: 14,
      // Содержимое лежит на сером фоне, карточки — белые: так граница между
      // списком проектов и задачей видна без лишних рамок.
      colorBgLayout: dark ? '#15191f' : '#eef2f4',
      wireframe: false,
    },
    components: {
      Layout: {
        headerHeight: 48,
        headerPadding: '0 16px',
        headerBg: dark ? HEADER_BG_DARK : HEADER_BG,
        siderBg: dark ? '#1b2027' : '#ffffff',
        bodyBg: dark ? '#15191f' : '#eef2f4',
      },
      Tree: {
        titleHeight: 28,
        nodeHoverBg: dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.035)',
        nodeSelectedBg: dark ? 'rgba(32,103,176,0.35)' : 'rgba(32,103,176,0.12)',
      },
      Card: { bodyPadding: 16 },
      List: { itemPadding: '8px 12px' },
    },
  };
}

/** Переменные для стилей, которые не выражаются токенами antd. */
export function cssVars(dark: boolean): Record<string, string> {
  return {
    '--tt-hover': dark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)',
    '--tt-selected': dark ? 'rgba(32,103,176,0.28)' : 'rgba(32,103,176,0.10)',
    '--tt-accent': '#2067b0',
  };
}
