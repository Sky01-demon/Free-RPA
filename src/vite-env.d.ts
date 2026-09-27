/// <reference types="vite/client" />

interface ElectronBrowserAPI {
  open: (url: string) => Promise<{ pageId: string; title: string }>;
  navigate: (pageId: string, url: string) => Promise<void>;
  click: (pageId: string, selector: string, clickType?: string) => Promise<{ success: boolean; text?: string }>;
  type: (pageId: string, selector: string, text: string, delay?: number) => Promise<{ success: boolean }>;
  extract: (pageId: string, selector: string, attribute?: string) => Promise<{ success: boolean; data: any }>;
  executeJs: (pageId: string, code: string) => Promise<{ success: boolean; result: any }>;
  screenshot: (pageId: string) => Promise<{ success: boolean; dataUrl?: string }>;
  waitForElement: (pageId: string, selector: string, timeout?: number, selectorType?: string, waitType?: string, index?: number) => Promise<{ found: boolean }>;
  /** 单次即时查元素状态（不等）：判断元素是否存在用 */
  elementState: (pageId: string, selector: string, selectorType?: string, index?: number) => Promise<{ exists: boolean; visible: boolean; error?: string }>;
  scroll: (pageId: string, direction: string, amount?: number) => Promise<{ success: boolean }>;
  getHtml: (pageId: string) => Promise<string>;
  getLinks: (pageId: string) => Promise<{ text: string; href: string }[]>;
  getFormFields: (pageId: string) => Promise<{ selector: string; type: string; name: string; placeholder: string; value: string }[]>;
  close: (pageId: string) => Promise<void>;
  closeAll: () => Promise<void>;
  getPages: () => Promise<{ id: string; url: string; title: string; kind?: string; active?: boolean }[]>;
  setActive: (pageId: string) => Promise<void>;
  getActivePage: () => Promise<{ pageId: string; url: string; title: string; kind: string } | null>;
  hover: (pageId: string, selector: string, selectorType?: string) => Promise<{ success: boolean; error?: string }>;
  drag: (pageId: string, source: string, target: string, selectorType?: string) => Promise<{ success: boolean; error?: string }>;
  upload: (pageId: string, selector: string, filePaths: string, selectorType?: string) => Promise<{ success: boolean; count: number; error?: string }>;
  handleDialog: (pageId: string, action?: string, promptText?: string, timeout?: number) => Promise<{ handled: boolean; message?: string; error?: string }>;
  waitForLoad: (pageId: string, state?: string, timeout?: number) => Promise<{ success: boolean; state: string; error?: string }>;
  onScreenshot: (callback: (data: { pageId: string; dataUrl: string; title: string; url: string }) => void) => () => void;
  onPageOpened: (callback: (data: { pageId: string; url: string; title: string }) => void) => () => void;
  onPageClosed: (callback: (data: { pageId: string }) => void) => () => void;
  onAction: (callback: (data: any) => void) => () => void;
  onTitleChanged: (callback: (data: { pageId: string; title: string }) => void) => () => void;
  onActiveChanged: (callback: (data: { pageId: string; url?: string; title?: string }) => void) => () => void;
}

interface Window {
  electronAPI?: {
    minimize: () => Promise<void>;
    maximize: () => Promise<void>;
    close: () => Promise<void>;
    openFile: () => Promise<any>;
    // 系统交互组件（剪贴板/命令行/系统信息/对话框）
    clipboardRead: () => Promise<string>;
    clipboardWrite: (text: string) => Promise<{ success: boolean; error?: string }>;
    runSystemCommand: (command: string, workDir?: string, timeoutSec?: number) => Promise<{ stdout: string; stderr: string; exitCode: number }>;
    getSystemInfo: () => Promise<any>;
    showMessage: (opts: { type?: string; title?: string; message?: string }) => Promise<{ success: boolean }>;
    showConfirm: (opts: { title?: string; message?: string }) => Promise<boolean>;
    selectPath: (opts: { mode?: string; title?: string; filters?: any; defaultPath?: string }) => Promise<{ canceled: boolean; paths: string[] }>;
    // 文件/文件夹操作组件
    fsExists: (target: string) => Promise<{ exists: boolean; isFile: boolean; isDir: boolean; size: number; mtime?: string }>;
    fsCopy: (source: string, target: string, overwrite?: boolean) => Promise<{ success: boolean; path?: string; error?: string }>;
    fsMove: (source: string, target: string, overwrite?: boolean) => Promise<{ success: boolean; path?: string; error?: string }>;
    fsDelete: (target: string, useTrash?: boolean) => Promise<{ success: boolean; missing?: boolean; error?: string }>;
    fsMkdir: (dir: string, recursive?: boolean) => Promise<{ success: boolean; path?: string; existed?: boolean; error?: string }>;
    fsList: (dir: string, opts?: { filter?: string; recursive?: boolean }) => Promise<{ success: boolean; files: string[]; dirs: string[]; error?: string }>;
    fsPath: (operation: string, path1: string, path2?: string) => Promise<{ result: string; error?: string }>;
    saveFile: (defaultName?: string) => Promise<any>;
    runWorkflow: (data: any) => Promise<any>;
    stopWorkflow: () => Promise<any>;
    browser: ElectronBrowserAPI;
    // 浏览器拾取插件：策略安装/卸载/诊断 + 可接管真实浏览器启动
    installBrowserExtension: (browser?: 'chrome' | 'edge') => Promise<{ success: boolean; appId?: string; steps?: any[]; error?: string }>;
    uninstallBrowserExtension: (appId?: string, browser?: 'chrome' | 'edge') => Promise<{ success: boolean }>;
    diagnoseBrowserExtension: () => Promise<{ success: boolean; appId?: string; steps?: any[]; actionNeeded?: { type: string; browsers: string[] } | null }>;
    openExtensionsPage: (browser: 'chrome' | 'edge') => Promise<{ success: boolean; url?: string; error?: string }>;
    launchBrowserWithExtension: (browser: 'chrome' | 'edge' | 'chromium') => Promise<{ success: boolean; steps?: any[]; error?: string; pageId?: string; openedUrl?: string }>;
    startExtensionPick: (hintUrl?: string) => Promise<{ ok: boolean; error?: string; data?: any; mode?: string }>;
    pickReady: (hintUrl?: string) => Promise<{ ok: boolean; error?: string; data?: any; mode?: 'own-browser' | 'managed-browser'; steps?: any[]; pageId?: string }>;
    onExtensionPick: (callback: (info: any) => void) => () => void;
    // Python（运行自定义脚本/模块、pip 装包）
    python?: {
      detect: (opts?: { interpreter?: string; interpreterPath?: string; refresh?: boolean }) => Promise<{ ok: boolean; version: string; label: string; realPath: string; error?: string }>;
      run: (opts: any) => Promise<any>;
      pipInstall: (opts: any) => Promise<any>;
      listPackages: (opts?: { interpreter?: string; interpreterPath?: string }) => Promise<any>;
      pipUninstall: (opts: any) => Promise<any>;
      modulesDir: () => Promise<{ dir: string }>;
      openModulesDir: () => Promise<{ dir: string; ok: boolean; error?: string }>;
    };
    onLog: (callback: (message: string) => void) => () => void;
  };
}
