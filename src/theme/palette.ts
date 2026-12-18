/**
 * Free-RPA 设计令牌：浅色 / 深色两套，单一来源。
 *
 * 这里是唯一写颜色的地方 —— CSS 变量在启动时由 applyThemeTokens 注入到 :root，
 * antd 的主题由 buildAntdTheme 从同一份令牌推导。所以 index.css 和各个组件里
 * 只写 var(--xxx)，不写十六进制；换主题、调配色都只改这个文件。
 */
import { theme as antdTheme, type ThemeConfig } from 'antd';

export type ThemeName = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'free-rpa.theme';

type Tokens = Record<string, string>;

const shared: Tokens = {
  '--radius-sm': '6px',
  '--radius': '8px',
  '--radius-lg': '12px',
  '--font-ui': "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', Roboto, 'Helvetica Neue', Arial, sans-serif",
  '--font-mono': "'JetBrains Mono', 'Cascadia Code', ui-monospace, SFMono-Regular, Consolas, 'Courier New', monospace",
};

/**
 * 浅色（默认）：接近影刀那种「白底 + 浅灰分隔 + 蓝色强调」的清爽感。
 * --xxx-text 是「当文字用」的版本：同一种状态色在白底上要压暗一点才看得清，
 * 而圆点、底色这类色块仍然用 --xxx 本身。
 */
const light: Tokens = {
  ...shared,
  '--bg-app': '#eef1f6',
  '--bg-canvas': '#f6f8fb',
  '--bg-panel': '#ffffff',
  '--bg-elevated': '#f4f6f9',
  '--bg-hover': '#eef1f6',
  '--bg-active': '#e3e8f0',
  '--bg-input': '#ffffff',
  '--bg-sunken': '#f1f4f8',
  '--border': '#e3e7ed',
  '--border-strong': '#cdd5e0',

  '--text-1': '#1b2430',
  '--text-2': '#455265',
  '--text-3': '#768196',
  '--text-4': '#a3adbb',

  '--accent': '#2f6fed',
  '--accent-strong': '#1f5ad8',
  '--accent-soft': 'rgba(47, 111, 237, 0.10)',
  '--accent-text': '#245fd8',
  '--purple': '#7c5cff',
  '--purple-text': '#6647e8',
  '--ok': '#16a34a',
  '--ok-text': '#12833c',
  '--warn': '#f5a524',
  '--warn-text': '#9a6206',
  '--err': '#e5484d',
  '--err-text': '#cf3030',
  '--cyan': '#0891b2',
  '--cyan-text': '#0e7490',
  '--run': '#16a34a',
  '--run-strong': '#12833c',

  /* 画布上的点阵、连线、箭头 */
  '--grid-dot': '#d6dce6',
  '--edge': '#b7c0cd',
  '--edge-arrow': '#9aa5b5',
  /* 「彩色图标上写字」：浅色主题里把组件色压暗一点，保证在浅色底上够清楚 */
  '--on-tint': 'color-mix(in srgb, var(--c) 78%, #0b1220)',

  '--shadow-1': '0 1px 2px rgba(16, 24, 40, 0.05)',
  '--shadow-2': '0 4px 16px rgba(16, 24, 40, 0.08)',
  '--shadow-3': '0 16px 40px rgba(16, 24, 40, 0.14)',

  '--scroll-thumb': 'rgba(27, 36, 48, 0.18)',
  '--scroll-thumb-hover': 'rgba(27, 36, 48, 0.32)',
};

const dark: Tokens = {
  ...shared,
  '--bg-app': '#0d1017',
  '--bg-canvas': '#11151d',
  '--bg-panel': '#161b25',
  '--bg-elevated': '#1c222e',
  '--bg-hover': '#232b39',
  '--bg-active': '#2a3445',
  '--bg-input': '#0f141c',
  '--bg-sunken': '#0f141b',
  '--border': '#242c3a',
  '--border-strong': '#333e50',

  '--text-1': '#e9edf4',
  '--text-2': '#a6b0c0',
  '--text-3': '#76849b',
  '--text-4': '#505e72',

  '--accent': '#4d9cff',
  '--accent-strong': '#2f7dff',
  '--accent-soft': 'rgba(77, 156, 255, 0.14)',
  '--accent-text': '#8fc0ff',
  '--purple': '#9277ff',
  '--purple-text': '#b9a6ff',
  '--ok': '#3ddc97',
  '--ok-text': '#78e6b4',
  '--warn': '#ffb454',
  '--warn-text': '#ffd9a3',
  '--err': '#ff6b6b',
  '--err-text': '#ff8f8f',
  '--cyan': '#3fc9d6',
  '--cyan-text': '#7fe3ec',
  '--run': '#2fc98b',
  '--run-strong': '#25b57b',

  '--grid-dot': '#1f2734',
  '--edge': '#3a4a63',
  '--edge-arrow': '#5b708f',
  '--on-tint': 'var(--c)',

  '--shadow-1': '0 1px 2px rgba(0, 0, 0, 0.4)',
  '--shadow-2': '0 4px 14px rgba(0, 0, 0, 0.45)',
  '--shadow-3': '0 12px 32px rgba(0, 0, 0, 0.55)',

  '--scroll-thumb': 'rgba(255, 255, 255, 0.12)',
  '--scroll-thumb-hover': 'rgba(255, 255, 255, 0.22)',
};

export const TOKENS: Record<ThemeName, Tokens> = { light, dark };

export function readStoredTheme(): ThemeName {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(THEME_STORAGE_KEY) : null;
    return v === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function storeTheme(name: ThemeName) {
  try { localStorage.setItem(THEME_STORAGE_KEY, name); } catch { /* 隐私模式等场景写不进去，不影响使用 */ }
}

/** 把一套令牌写进 :root（CSS 变量 + data-theme），样式表里全部用 var() 取值 */
export function applyThemeTokens(name: ThemeName) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = name;
  const tokens = TOKENS[name];
  for (const key of Object.keys(tokens)) root.style.removeProperty(key);
  for (const [key, value] of Object.entries(tokens)) root.style.setProperty(key, value);
}

/** antd 主题：与上面的令牌同源，组件库和自己画的面板才是同一个设计系统 */
export function buildAntdTheme(name: ThemeName): ThemeConfig {
  const t = TOKENS[name];
  return {
    algorithm: name === 'dark' ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    token: {
      colorPrimary: t['--accent'],
      colorInfo: t['--accent'],
      colorSuccess: t['--ok'],
      colorWarning: t['--warn'],
      colorError: t['--err'],
      colorBgBase: name === 'dark' ? t['--bg-app'] : t['--bg-panel'],
      colorBgContainer: t['--bg-panel'],
      colorBgElevated: name === 'dark' ? t['--bg-elevated'] : '#ffffff',
      colorBgLayout: t['--bg-app'],
      colorBgSpotlight: name === 'dark' ? t['--bg-elevated'] : '#ffffff',
      colorBorder: t['--border-strong'],
      colorBorderSecondary: t['--border'],
      colorText: t['--text-1'],
      colorTextSecondary: t['--text-2'],
      colorTextTertiary: t['--text-3'],
      colorTextQuaternary: t['--text-4'],
      borderRadius: 8,
      borderRadiusSM: 6,
      fontSize: 13,
      fontSizeSM: 12,
      controlHeight: 32,
      controlHeightSM: 26,
      boxShadow: t['--shadow-2'],
      boxShadowSecondary: t['--shadow-3'],
      fontFamily: t['--font-ui'],
    },
    components: {
      Input: {
        colorBgContainer: t['--bg-input'],
        colorBorder: t['--border-strong'],
        colorText: t['--text-1'],
        activeBorderColor: t['--accent'],
        hoverBorderColor: t['--border-strong'],
        paddingInline: 8,
      },
      InputNumber: { colorBgContainer: t['--bg-input'], colorBorder: t['--border-strong'] },
      Select: {
        colorBgContainer: t['--bg-input'],
        colorBorder: t['--border-strong'],
        optionSelectedBg: t['--accent-soft'],
        optionActiveBg: t['--bg-hover'],
      },
      Table: {
        colorBgContainer: 'transparent',
        headerBg: 'transparent',
        headerColor: t['--text-3'],
        rowHoverBg: t['--bg-hover'],
        borderColor: t['--border'],
      },
      Tabs: {
        colorBgContainer: 'transparent',
        itemSelectedColor: t['--text-1'],
        itemColor: t['--text-3'],
      },
      Button: {
        defaultBg: 'transparent',
        defaultBorderColor: t['--border-strong'],
        defaultColor: t['--text-2'],
        primaryShadow: 'none',
        fontWeight: 500,
      },
      Switch: { colorPrimary: t['--accent'] },
      Tooltip: {
        colorBgSpotlight: name === 'dark' ? '#0a0e15' : '#1b2430',
        colorTextLightSolid: name === 'dark' ? t['--text-1'] : '#ffffff',
      },
      Modal: { contentBg: t['--bg-panel'], headerBg: 'transparent' },
      Collapse: { contentBg: 'transparent', headerBg: 'transparent' },
      Segmented: { itemSelectedBg: t['--bg-panel'] },
    },
  };
}
