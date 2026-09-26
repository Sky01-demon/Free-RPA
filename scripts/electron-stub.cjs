// 无 GUI 自测/体检用：把 `electron` 换成一个空实现。
//
// 原因：自测要复用主进程里的纯逻辑（例如 browser-manager 的脚本构造器），而这些模块
// 顶层 `import { ipcMain } from 'electron'`。在普通 Node 里 require('electron') 会去找
// Electron 二进制（开发机没装 node_modules/electron/dist 时直接抛错），所以打包时把
// electron 别名到这个桩，保证自测/体检在无 Electron 的环境下也能跑。
const os = require('os');

module.exports = {
  app: {
    getPath: () => os.tmpdir(),
    getAppPath: () => process.cwd(),
    on: () => {},
    whenReady: () => Promise.resolve(),
    quit: () => {},
  },
  ipcMain: { handle: () => {}, on: () => {}, removeHandler: () => {} },
  BrowserWindow: class BrowserWindow {},
  dialog: {
    showSaveDialog: async () => ({ canceled: true }),
    showOpenDialog: async () => ({ canceled: true }),
  },
  shell: { openPath: async () => '', openExternal: async () => {} },
  net: {},
};
