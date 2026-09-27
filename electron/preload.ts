import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  // Window controls
  minimize: () => ipcRenderer.invoke('window-minimize'),
  maximize: () => ipcRenderer.invoke('window-maximize'),
  close: () => ipcRenderer.invoke('window-close'),

  // Dialogs
  openFile: () => ipcRenderer.invoke('dialog-open-file'),
  saveFile: (defaultName?: string) => ipcRenderer.invoke('dialog-save-file', defaultName),

  // 系统交互组件：剪贴板 / 命令行 / 系统信息 / 消息框 / 确认框 / 选择路径
  clipboardRead: () => ipcRenderer.invoke('system:clipboard-read'),
  clipboardWrite: (text: string) => ipcRenderer.invoke('system:clipboard-write', text),
  runSystemCommand: (command: string, workDir?: string, timeoutSec?: number) => ipcRenderer.invoke('system:run-command', command, workDir, timeoutSec),
  getSystemInfo: () => ipcRenderer.invoke('system:info'),
  notify: (opts: { title?: string; message?: string }) => ipcRenderer.invoke('system:notify', opts),
  showMessage: (opts: { type?: string; title?: string; message?: string }) => ipcRenderer.invoke('dialog:message', opts),
  showConfirm: (opts: { title?: string; message?: string }) => ipcRenderer.invoke('dialog:confirm', opts),
  selectPath: (opts: { mode?: string; title?: string; filters?: any; defaultPath?: string }) => ipcRenderer.invoke('dialog:select-path', opts),

  // File IO (for file executors)
  readFile: (filePath: string, encoding?: string) => ipcRenderer.invoke('file-read', filePath, encoding),
  writeFile: (filePath: string, content: string, opts?: { encoding?: string; mode?: 'overwrite' | 'append' }) =>
    ipcRenderer.invoke('file-write', filePath, content, opts),

  // 文件/文件夹操作组件
  fsExists: (target: string) => ipcRenderer.invoke('fs:exists', target),
  fsCopy: (source: string, target: string, overwrite?: boolean) => ipcRenderer.invoke('fs:copy', source, target, overwrite),
  fsMove: (source: string, target: string, overwrite?: boolean) => ipcRenderer.invoke('fs:move', source, target, overwrite),
  fsDelete: (target: string, useTrash?: boolean) => ipcRenderer.invoke('fs:delete', target, useTrash),
  fsMkdir: (dir: string, recursive?: boolean) => ipcRenderer.invoke('fs:mkdir', dir, recursive),
  fsList: (dir: string, opts?: { filter?: string; recursive?: boolean }) => ipcRenderer.invoke('fs:list', dir, opts),
  fsPath: (operation: string, path1: string, path2?: string) => ipcRenderer.invoke('fs:path', operation, path1, path2),

  // Desktop automation (真实桌面控制，主进程 PowerShell 实现)
  desktopClick: (opts: { x: number; y: number; button?: string; clickType?: string; clickCount?: number; duration?: number }) =>
    ipcRenderer.invoke('desktop:click', opts),
  desktopKeys: (text: string) => ipcRenderer.invoke('desktop:keys', text),
  desktopHotkey: (keys: string) => ipcRenderer.invoke('desktop:hotkey', keys),
  desktopScroll: (opts: { x?: number; y?: number; direction?: string; amount?: number }) => ipcRenderer.invoke('desktop:scroll', opts),
  desktopWindow: (opts: { action?: string; title?: string }) => ipcRenderer.invoke('desktop:window', opts),
  screenshot: () => ipcRenderer.invoke('desktop:screenshot'),

  // Browser extension (浏览器拾取插件：策略安装/卸载/诊断 + 可接管的真实浏览器启动)
  installBrowserExtension: (browser?: 'chrome' | 'edge') => ipcRenderer.invoke('extension:auto-install', browser),
  uninstallBrowserExtension: (appId?: string, browser?: 'chrome' | 'edge') => ipcRenderer.invoke('extension:auto-uninstall', appId, browser),
  diagnoseBrowserExtension: () => ipcRenderer.invoke('extension:diagnose'),
  openExtensionsPage: (browser: 'chrome' | 'edge') => ipcRenderer.invoke('extension:open-extensions-page', browser),
  launchBrowserWithExtension: (browser: 'chrome' | 'edge' | 'chromium') => ipcRenderer.invoke('extension:launch-browser', browser),
  // 让插件直接在浏览器里开始拾取（桌面版发起，影刀式交互）
  startExtensionPick: (hintUrl?: string) => ipcRenderer.invoke('extension:start-pick', { hintUrl }),
  // 插件未连接时自动启动「免启用」拾取浏览器再拾取（零点击）
  pickReady: (hintUrl?: string) => ipcRenderer.invoke('extension:pick-ready', { hintUrl }),
  getExtensionStatus: () => ipcRenderer.invoke('extension:bridge-status'),

  // Workflow execution
  runWorkflow: (data: any) => ipcRenderer.invoke('workflow-run', data),
  stopWorkflow: () => ipcRenderer.invoke('workflow-stop'),

  // Browser automation
  browser: {
    open: (url: string, kind?: 'internal' | 'chrome' | 'edge', opts?: { headless?: boolean; timeout?: number; newTab?: boolean; waitUntil?: string; proxy?: string; userDataDir?: string }) =>
      ipcRenderer.invoke('browser:open', url, kind, opts),
    navigate: (pageId: string, url: string, waitUntil?: string) => ipcRenderer.invoke('browser:navigate', pageId, url, waitUntil),
    // index：相似元素组取第几个（1 起，省略/0 = 第 1 个）；frameSel：所在 iframe（name/网址片段/CSS）
    click: (pageId: string, selector: string, clickType?: string, selectorType?: string, index?: number, frameSel?: string) => ipcRenderer.invoke('browser:click', pageId, selector, clickType, selectorType, index, frameSel),
    type: (pageId: string, selector: string, text: string, delay?: number, selectorType?: string, clearFirst?: boolean, index?: number, frameSel?: string) =>
      ipcRenderer.invoke('browser:type', pageId, selector, text, delay, selectorType, clearFirst, index, frameSel),
    extract: (pageId: string, selector: string, attribute?: string, selectorType?: string, extractAll?: boolean, index?: number, frameSel?: string) =>
      ipcRenderer.invoke('browser:extract', pageId, selector, attribute, selectorType, extractAll, index, frameSel),
    executeJs: (pageId: string, code: string) => ipcRenderer.invoke('browser:executeJs', pageId, code),
    // 下拉框：元素查找与选中都在主进程（index = 相似元素组里第几个，1 起）
    selectOption: (pageId: string, selector: string, selectBy?: string, value?: string, selectorType?: string, index?: number, frameSel?: string) => ipcRenderer.invoke('browser:selectOption', pageId, selector, selectBy, value, selectorType, index, frameSel),
    screenshot: (pageId: string, opts?: { fullPage?: boolean; selector?: string }) => ipcRenderer.invoke('browser:screenshot', pageId, opts),
    waitForElement: (pageId: string, selector: string, timeout?: number, selectorType?: string, waitType?: string, index?: number, frameSel?: string) =>
      ipcRenderer.invoke('browser:waitForElement', pageId, selector, timeout, selectorType, waitType, index, frameSel),
    // 单次即时查元素状态（不等）：给「判断元素是否存在」用
    elementState: (pageId: string, selector: string, selectorType?: string, index?: number, frameSel?: string) =>
      ipcRenderer.invoke('browser:elementState', pageId, selector, selectorType, index, frameSel),
    startPick: (pageId: string) => ipcRenderer.invoke('browser:startPick', pageId),
    hover: (pageId: string, selector: string, selectorType?: string, index?: number, frameSel?: string) => ipcRenderer.invoke('browser:hover', pageId, selector, selectorType, index, frameSel),
    drag: (pageId: string, source: string, target: string, selectorType?: string, sourceIndex?: number, targetIndex?: number, frameSel?: string) =>
      ipcRenderer.invoke('browser:drag', pageId, source, target, selectorType, sourceIndex, targetIndex, frameSel),
    upload: (pageId: string, selector: string, filePaths: string, selectorType?: string, index?: number, frameSel?: string) =>
      ipcRenderer.invoke('browser:upload', pageId, selector, filePaths, selectorType, index, frameSel),
    // 下载文件：等页面的 download 事件并把文件保存下来（triggerSelector 留空=只等不点）
    download: (pageId: string, opts: { triggerSelector?: string; triggerSelectorType?: string; triggerIndex?: number; frameSel?: string; savePath: string; timeoutSec?: number }) =>
      ipcRenderer.invoke('browser:download', pageId, opts),
    handleDialog: (pageId: string, action?: string, promptText?: string, timeout?: number) => ipcRenderer.invoke('browser:handleDialog', pageId, action, promptText, timeout),
    waitForLoad: (pageId: string, state?: string, timeout?: number) => ipcRenderer.invoke('browser:waitForLoad', pageId, state, timeout),
    scroll: (pageId: string, direction: string, amount?: number) => ipcRenderer.invoke('browser:scroll', pageId, direction, amount),
    getHtml: (pageId: string) => ipcRenderer.invoke('browser:getHtml', pageId),
    getLinks: (pageId: string) => ipcRenderer.invoke('browser:getLinks', pageId),
    getFormFields: (pageId: string) => ipcRenderer.invoke('browser:getFormFields', pageId),
    close: (pageId: string) => ipcRenderer.invoke('browser:close', pageId),
    closeAll: () => ipcRenderer.invoke('browser:closeAll'),
    getPages: () => ipcRenderer.invoke('browser:getPages'),
    setActive: (pageId: string) => ipcRenderer.invoke('browser:setActive', pageId),
    getActivePage: () => ipcRenderer.invoke('browser:getActivePage'),

    // Event listeners
    onScreenshot: (callback: (data: { pageId: string; dataUrl: string; title: string; url: string }) => void) => {
      ipcRenderer.on('browser:screenshot', (_, data) => callback(data));
      return () => ipcRenderer.removeAllListeners('browser:screenshot');
    },
    onPageOpened: (callback: (data: { pageId: string; url: string; title: string }) => void) => {
      ipcRenderer.on('browser:page-opened', (_, data) => callback(data));
      return () => ipcRenderer.removeAllListeners('browser:page-opened');
    },
    onPageClosed: (callback: (data: { pageId: string }) => void) => {
      ipcRenderer.on('browser:page-closed', (_, data) => callback(data));
      return () => ipcRenderer.removeAllListeners('browser:page-closed');
    },
    onAction: (callback: (data: any) => void) => {
      ipcRenderer.on('browser:action', (_, data) => callback(data));
      return () => ipcRenderer.removeAllListeners('browser:action');
    },
    onTitleChanged: (callback: (data: { pageId: string; title: string }) => void) => {
      ipcRenderer.on('browser:title-changed', (_, data) => callback(data));
      return () => ipcRenderer.removeAllListeners('browser:title-changed');
    },
    onActiveChanged: (callback: (data: { pageId: string; url?: string; title?: string }) => void) => {
      ipcRenderer.on('browser:active-changed', (_, data) => callback(data));
      return () => ipcRenderer.removeAllListeners('browser:active-changed');
    },
  },

  // 邮件自动化（SMTP 发送 / IMAP 收取 / 附件下载）
  mail: {
    send: (opts: any) => ipcRenderer.invoke('mail:send', opts),
    receive: (opts: any) => ipcRenderer.invoke('mail:receive', opts),
    attachments: (opts: any) => ipcRenderer.invoke('mail:attachments', opts),
  },

  // 办公文档（PDF 提取/合并/拆分；Word 读取/生成/转PDF）
  office: {
    pdfExtractText: (filePath: string) => ipcRenderer.invoke('pdf:extract-text', filePath),
    pdfMerge: (paths: string, outPath: string) => ipcRenderer.invoke('pdf:merge', paths, outPath),
    pdfSplit: (filePath: string, outDir: string, mode: string, range?: string) => ipcRenderer.invoke('pdf:split', filePath, outDir, mode, range),
    wordExtractText: (filePath: string, format?: string) => ipcRenderer.invoke('word:extract-text', filePath, format),
    wordCreate: (filePath: string, content: string, title?: string) => ipcRenderer.invoke('word:create', filePath, content, title),
    wordToPdf: (filePath: string, outPath?: string) => ipcRenderer.invoke('word:to-pdf', filePath, outPath),
  },

  // 数据库（mysql / postgres / mssql / sqlite）
  db: {
    connect: (opts: any) => ipcRenderer.invoke('db:connect', opts),
    query: (handle: string, sqlText: string, params?: any[]) => ipcRenderer.invoke('db:query', handle, sqlText, params),
    close: (handle: string) => ipcRenderer.invoke('db:close', handle),
  },

  // 进程管理（启动程序 / 结束进程 / 进程列表）
  process: {
    start: (opts: any) => ipcRenderer.invoke('process:start', opts),
    kill: (target: string) => ipcRenderer.invoke('process:kill', target),
    list: (nameFilter?: string) => ipcRenderer.invoke('process:list', nameFilter),
  },

  // Python（自定义脚本 / 自定义模块 / pip 装包）
  python: {
    detect: (opts?: { interpreter?: string; interpreterPath?: string; refresh?: boolean }) => ipcRenderer.invoke('python:detect', opts),
    run: (opts: any) => ipcRenderer.invoke('python:run', opts),
    pipInstall: (opts: any) => ipcRenderer.invoke('python:pip-install', opts),
    listPackages: (opts?: { interpreter?: string; interpreterPath?: string }) => ipcRenderer.invoke('python:pip-list', opts),
    pipUninstall: (opts: any) => ipcRenderer.invoke('python:pip-uninstall', opts),
    modulesDir: () => ipcRenderer.invoke('python:modules-dir'),
    openModulesDir: () => ipcRenderer.invoke('python:open-modules-dir'),
  },

  // 失败自动截图（流程报错时主进程截全屏留证）
  flow: {
    errorScreenshot: (nodeLabel?: string) => ipcRenderer.invoke('flow:error-screenshot', nodeLabel),
    openErrorScreenshots: () => ipcRenderer.invoke('flow:open-error-screenshots'),
  },

  // Scheduled tasks
  scheduler: {
    list: () => ipcRenderer.invoke('scheduler:list'),
    create: (task: any) => ipcRenderer.invoke('scheduler:create', task),
    update: (id: string, patch: any) => ipcRenderer.invoke('scheduler:update', id, patch),
    remove: (id: string) => ipcRenderer.invoke('scheduler:remove', id),
    toggle: (id: string, enabled: boolean) => ipcRenderer.invoke('scheduler:toggle', id, enabled),
    runNow: (id: string) => ipcRenderer.invoke('scheduler:run-now', id),
    // 运行日志：谁跑了、跑成没跑成，窗口关了也查得到
    logs: (id: string) => ipcRenderer.invoke('scheduler:logs', id),
    readLog: (filePath: string) => ipcRenderer.invoke('scheduler:read-log', filePath),
    clearLogs: (id: string) => ipcRenderer.invoke('scheduler:clear-logs', id),
    revealLogs: (id: string) => ipcRenderer.invoke('scheduler:reveal-logs', id),
    onUpdated: (callback: (tasks: any[]) => void) => {
      ipcRenderer.on('scheduler:updated', (_, tasks) => callback(tasks));
      return () => ipcRenderer.removeAllListeners('scheduler:updated');
    },
  },

  // 运行器（机器人模式 / 定时任务共用）：跑什么、跑完了、日志落盘
  runner: {
    source: () => ipcRenderer.invoke('runner:source'),
    finished: (success: boolean, message: string) => ipcRenderer.invoke('runner:finished', success, message),
    log: (line: string) => ipcRenderer.invoke('runner:log', line),
  },

  // 机器人：导出便携 EXE / 在资源管理器里定位
  robot: {
    exportTo: (name: string, workflow: any, parentDir?: string) => ipcRenderer.invoke('robot:export', { name, workflow, parentDir }),
    reveal: (target: string) => ipcRenderer.invoke('robot:reveal', target),
  },

    /** 浏览器退出后自动清掉「已移除」阻止记录的通知 */
    onExtensionAutoCleanup: (callback: (info: any) => void) => {
      ipcRenderer.on('extension:auto-cleanup', (_, info) => callback(info));
      return () => ipcRenderer.removeAllListeners('extension:auto-cleanup');
    },
    onExtensionPick: (callback: (info: any) => void) => {
      ipcRenderer.on('extension:pick', (_, info) => callback(info));
      return () => ipcRenderer.removeAllListeners('extension:pick');
    },

  // Logging
  onLog: (callback: (message: string) => void) => {
    ipcRenderer.on('workflow-log', (_, message) => callback(message));
    return () => ipcRenderer.removeAllListeners('workflow-log');
  },
});
