/**
 * 应用版本号：构建时由 vite 从 package.json 注入（见 vite.config.ts 的 define）。
 *
 * 以前是直接写在界面里的字符串，改了 package.json 界面还是旧版本号；
 * 现在只认 package.json 一处，界面、机器人日志、运行器窗口都读它。
 */
declare const __APP_VERSION__: string;

// 非打包环境（node 自测/脚本）里没有注入，typeof 是安全的兜底
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0-dev';

/** 统一显示形式：Free-RPA v<package.json 里的版本> */
export const APP_LABEL = `Free-RPA v${APP_VERSION}`;
