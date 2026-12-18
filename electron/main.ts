import { app, BrowserWindow, ipcMain, dialog, desktopCapturer, screen, clipboard, shell, Notification } from 'electron';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import * as crypto from 'crypto';
import { execFile } from 'child_process';
import { registerBrowserIPC, browserManager } from './browser-manager';
import { schedulerManager, registerSchedulerIPC } from './scheduler-manager';
import { buildClickScript, buildScrollScript, buildCursorPosScript, buildWindowScript, parseWindowResult } from './desktop-powershell';
import {
  createPickServer,
  verifyExtensionServing,
  readUpdateManifest,
  PickBridge,
  PICK_PORT as EXTENSION_PICK_PORT,
  PICK_BASE,
  type PickServerHandle,
} from './pick-server';
import { readDefaultProfileState, describeDisableReasons, clearExternalUninstallBlock, isUninstallBlocked, isOffStoreBlocked } from './extension-state';
import { buildNameMatcher } from './fs-list-filter';
import { RobotSession, buildPortableRobot, resolveRobotFile, safeRobotName, type PortableRobotResult } from './robot-runner';
import { registerMailIPC } from './mail-manager';
import { registerOfficeIPC } from './office-manager';
import { registerDbIPC } from './db-manager';
import { buildStartProcessScript, buildKillProcessScript, buildListProcessScript } from './process-powershell';
import { registerPythonIPC } from './python-manager';
import { extensionCacheMarkerPath, pinExtensionToToolbar, syncExtensionWorkerCache } from './extension-profile';

let mainWindow: BrowserWindow | null = null;
/** 机器人模式（导出的 exe / --run-robot）下的运行会话；普通编辑器模式恒为 null */
let robotSession: RobotSession | null = null;

/**
 * 「主进程能力」类组件（邮件 / 文档 / 数据库 / 进程 / Python）的 IPC 注册。
 * 只注册一次：重复 ipcMain.handle 同一个通道会直接抛错。
 * 编辑器与机器人模式都要调用——导出的机器人里同样可能有这些组件。
 */
let capabilityIpcRegistered = false;
function registerCapabilityIPC() {
  if (capabilityIpcRegistered) return;
  capabilityIpcRegistered = true;
  registerMailIPC(ipcMain);
  registerOfficeIPC(ipcMain);
  registerDbIPC(ipcMain);
  registerProcessIPC();
  registerPythonIPC(ipcMain);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 600,
    title: 'Free-RPA',
    icon: path.join(__dirname, '../public/icon.ico'),
    // 和界面默认的浅色主题一致：窗口先按这个颜色画，不会先黑一下再变浅（见 src/theme/palette.ts）
    backgroundColor: '#eef1f6',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    frame: false,
    titleBarStyle: 'hidden',
  });

  if (process.env.NODE_ENV === 'development' || process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173');
    mainWindow.webContents.openDevTools();
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Register browser automation IPC
  registerBrowserIPC(mainWindow);
  // Register scheduler IPC and start timers
  registerSchedulerIPC(mainWindow);
  schedulerManager.start();
  // 邮件 / 文档 / 数据库 / 进程管理 / Python
  registerCapabilityIPC();
  // 浏览器插件拾取接收服务
  startExtensionPickServer();
}

// ==================== 浏览器插件：一键安装 / 卸载 / 拾取服务 ====================

// 端口与本地服务地址见 electron/pick-server.ts（EXTENSION_PICK_PORT / PICK_BASE）
const EXT_NAME = 'Free-RPA Picker';

// 【关键修复】为什么不用「扩展策略（ExtensionInstallForcelist）」？
// 实测（Chrome 152 / Edge 153）：新版浏览器在**未受管设备**上会直接忽略 HKCU 策略，
// 连 RestoreOnStartup 这类可见策略都不生效，所以写在 HKCU\...\Policies 下的强制安装永远装不上，
// 而且它还要浏览器去 127.0.0.1 拉包（桌面版没开就永远拉不到）。
//
// 正确做法是「外部扩展注册表」（影刀同款，对应用户参考的 ShadowBot-V2/V3.crx）：
//   HKCU\Software\<Google\Chrome|Microsoft\Edge>\Extensions\<扩展ID>
//     path    = 本地签好名的 CRX3 路径
//     version = 该 CRX 的版本号
// 每个用户可写、无需管理员、不依赖本地服务在线，浏览器下次启动即自动装入。
const EXT_REGISTRY_BASE: Record<'chrome' | 'edge', string> = {
  chrome: 'HKCU\\Software\\Google\\Chrome\\Extensions',
  edge: 'HKCU\\Software\\Microsoft\\Edge\\Extensions',
};
// 旧版本写入但无效的 HKCU 策略位置（本轮已弃用），安装/卸载时顺带清理，避免干扰排查
const LEGACY_POLICY_KEYS: Record<'chrome' | 'edge', string[]> = {
  chrome: [
    'HKCU\\Software\\Policies\\Google\\Chrome\\ExtensionInstallForcelist',
    'HKCU\\Software\\Policies\\Google\\Chrome\\ExtensionInstallSources',
    'HKCU\\Software\\Google\\Chrome\\ExtensionInstallForcelist',
    'HKCU\\Software\\Google\\Chrome\\ExtensionInstallSources',
  ],
  edge: [
    'HKCU\\Software\\Policies\\Microsoft\\Edge\\ExtensionInstallForcelist',
    'HKCU\\Software\\Policies\\Microsoft\\Edge\\ExtensionInstallSources',
    'HKCU\\Software\\Microsoft\\Edge\\ExtensionInstallForcelist',
    'HKCU\\Software\\Microsoft\\Edge\\ExtensionInstallSources',
  ],
};

function collectFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) collectFiles(full, out);
    else out.push(full);
  }
  return out;
}

function copyDirSync(src: string, dest: string) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dest, e.name);
    if (e.isDirectory()) copyDirSync(s, d);
    else fs.copyFileSync(s, d);
  }
}

// 插件源目录：开发态在项目根；打包后在 app.asar 内（Electron 的 fs 可直接读取 asar 路径）
function resolveExtensionSourceDir(): string {
  const candidates = [
    path.join(app.getAppPath(), 'browser-extension'),
    path.join(__dirname, '..', 'browser-extension'),
    path.join(process.resourcesPath || '', 'browser-extension'),
  ];
  for (const dir of candidates) {
    try {
      if (dir && fs.existsSync(path.join(dir, 'manifest.json'))) return dir;
    } catch { /* ignore */ }
  }
  throw new Error('未找到 browser-extension 插件源目录（资源缺失，请重新打包）');
}

function pluginHostDir(): string {
  return path.join(app.getPath('userData'), 'plugin-host');
}

/** 扩展 ID = SHA256(公钥 SPKI) 前 16 字节映射为 a-p */
function appIdFromSpki(spkiDer: Buffer): string {
  return crypto.createHash('sha256').update(spkiDer).digest().subarray(0, 16)
    .toString('hex').replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[parseInt(c, 16)]);
}

// 源目录指纹：源码变化时重新打包（避免改了插件却still用旧 CRX）
function dirFingerprint(dir: string): string {
  const hash = crypto.createHash('sha256');
  for (const f of collectFiles(dir).sort()) {
    hash.update(path.relative(dir, f));
    hash.update(fs.readFileSync(f));
  }
  return hash.digest('hex');
}

function resolveExtensionKeySeed(): string | null {
  const candidates = [
    path.join(app.getAppPath(), 'build-assets', 'extension-key.pem'),
    path.join(__dirname, '..', 'build-assets', 'extension-key.pem'),
    path.join(process.resourcesPath || '', 'build-assets', 'extension-key.pem'),
  ];
  for (const seed of candidates) {
    try { if (seed && fs.existsSync(seed)) return seed; } catch { /* ignore */ }
  }
  return null;
}

async function ensureExtensionPackage(force = false): Promise<{ appId: string; version: string; crxPath: string; xmlPath: string }> {
  const hostDir = pluginHostDir();
  fs.mkdirSync(hostDir, { recursive: true });
  const crxPath = path.join(hostDir, 'extension.crx');
  const zipPath = path.join(hostDir, 'extension.zip');
  const keyPath = path.join(hostDir, 'key.pem');
  const xmlPath = path.join(hostDir, 'updates.xml');
  const src = resolveExtensionSourceDir();
  const manifest = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf-8'));

  // 私钥播种：首次运行（或 key.pem 丢失）时，从应用内置的固定私钥恢复，
  // 对齐影刀做法——扩展 ID 全局固定（fkbmcflmpmibhkelcmfenidfcfljfceh），不随机器变化
  if (!fs.existsSync(keyPath)) {
    const seed = resolveExtensionKeySeed();
    if (!seed) throw new Error('缺少内置插件签名私钥(build-assets/extension-key.pem)，无法打包插件');
    fs.copyFileSync(seed, keyPath);
  }

  // 【一致性校验】manifest.key 必须与签名私钥同源，否则浏览器会拒绝安装（Invalid key）
  let appId = '';
  try {
    const priv = crypto.createPrivateKey(fs.readFileSync(keyPath));
    appId = appIdFromSpki(crypto.createPublicKey(priv).export({ type: 'spki', format: 'der' }) as Buffer);
    if (manifest.key) {
      const manifestAppId = appIdFromSpki(Buffer.from(manifest.key, 'base64'));
      if (manifestAppId !== appId) {
        throw new Error(`插件签名私钥与 manifest.json 的 key 不匹配（私钥=${appId}，manifest=${manifestAppId}）：浏览器会拒绝安装，请恢复 build-assets/extension-key.pem 或更新 manifest.key`);
      }
    }
  } catch (err: any) {
    if (String(err.message || '').includes('不匹配')) throw err;
    throw new Error(`插件签名私钥不可用：${err.message}`);
  }

  // 打包版应用中插件目录在 asar 内，crx3 无法直接读取——先解包到真实目录
  const extSrc = path.join(hostDir, 'ext-src');
  copyDirSync(src, extSrc);
  if (!fs.existsSync(path.join(extSrc, 'manifest.json'))) {
    throw new Error('插件源文件复制失败：缺少 manifest.json');
  }
  if (!fs.existsSync(path.join(extSrc, 'smart-locator.js'))) {
    throw new Error('插件源文件缺失 smart-locator.js：请先执行 npm run electron:compile');
  }

  // 只有源码或产物变化时才重新签名打包（同一版本重复打包对浏览器更新无意义）
  const fingerprint = dirFingerprint(extSrc);
  const stampPath = path.join(hostDir, 'source.hash');
  const stamped = fs.existsSync(stampPath) ? fs.readFileSync(stampPath, 'utf-8').trim() : '';

  // 【版本一致性】外置扩展注册表声明的 version 必须与 CRX 内 manifest.version 完全相同，
  // 否则浏览器报「预期版本是 X，但实际版本是 Y」并拒绝安装（此前安装失败的真正原因）。
  // 因此：源清单版本 与 updates.xml 声明版本 不一致时，也必须重新打包。
  const srcVersion = String(manifest.version || '').trim();
  const declaredVersion = (() => {
    try { return String(readUpdateManifest(hostDir)?.version || '').trim(); } catch { return ''; }
  })();
  const versionMismatch = !!srcVersion && declaredVersion !== srcVersion;

  const needBuild = force || stamped !== fingerprint || versionMismatch
    || !fs.existsSync(crxPath) || !fs.existsSync(xmlPath);

  if (needBuild) {
    const writeCRX3 = require('crx3');
    // 注意：crx3 必须显式传文件数组（仅传 srcPaths 的形式存在 null 管道 bug）
    await writeCRX3(collectFiles(extSrc), {
      crxPath, zipPath, keyPath, xmlPath,
      crxURL: `${PICK_BASE}/extension.crx`,
      browserVersion: '80.0',
      name: EXT_NAME,
    });
    if (!fs.existsSync(crxPath)) throw new Error('CRX 打包失败：未生成 extension.crx');
    fs.writeFileSync(stampPath, fingerprint);
  }

  const parsed = readUpdateManifest(hostDir);
  if (!parsed) throw new Error('无法解析 updates.xml（插件清单损坏，请重试）');
  if (parsed.appId !== appId) throw new Error(`updates.xml 中的扩展 ID(${parsed.appId}) 与签名私钥(${appId}) 不一致`);
  // 打包后再次校验版本一致：不一致说明打包过程异常，必须暴露而不是把错版本写进注册表
  if (srcVersion && String(parsed.version).trim() !== srcVersion) {
    throw new Error(`插件版本不一致：manifest.json 为 ${srcVersion}，但生成的 updates.xml 为 ${parsed.version}。请删除 ${hostDir} 后重试`);
  }
  const crxMagic = fs.readFileSync(crxPath).subarray(0, 4).toString('latin1');
  if (crxMagic !== 'Cr24') throw new Error('生成的文件不是合法 CRX3 包（缺少 Cr24 文件头）');
  // 以 manifest.json 为准返回版本（注册表 version 用它写入，保证与 CRX 内容一致）
  return { appId, version: srcVersion || parsed.version, crxPath, xmlPath };
}

/**
 * 解析 Windows 系统自带命令的绝对路径。
 *
 * 关键坑：打包后的应用从桌面快捷方式启动时，进程 PATH 里可能**没有 System32**，
 * 此时 execFile('reg.exe') 会直接抛 `spawn reg.exe ENOENT` ——「一键安装插件」
 * 会卡在「注册到 Chrome」这一步失败（而开发态因为 PATH 完整看不出问题）。
 * 因此所有系统命令一律走绝对路径，并在不同架构/环境下做多路径回退。
 */
const SYSTEM_EXE_CACHE = new Map<string, string>();
function systemExe(name: string): string {
  const cached = SYSTEM_EXE_CACHE.get(name);
  if (cached) return cached;
  const winDir = process.env.SystemRoot || process.env.windir || 'C:\Windows';
  const candidates = [
    path.join(winDir, 'System32', name),
    path.join(winDir, 'Sysnative', name),   // 32 位进程在 64 位系统上访问 System32 的别名
    path.join(winDir, 'SysWOW64', name),    // 64 位进程调用 32 位工具
    path.join(winDir, name),
  ];
  for (const c of candidates) {
    try { if (fs.existsSync(c)) { SYSTEM_EXE_CACHE.set(name, c); return c; } } catch { /* ignore */ }
  }
  // 都找不到时退回裸名（至少保留原行为）
  SYSTEM_EXE_CACHE.set(name, name);
  return name;
}

function regExec(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(systemExe('reg.exe'), args, (err, stdout) => (err ? reject(err) : resolve(stdout || '')));
  });
}

// 清掉旧版本写入的无效 HKCU 策略。只删「确实属于本插件」的条目：
//  - 值是本服务的更新地址（<appId>;http://127.0.0.1:27419/updates.xml 或 http://127.0.0.1:27419/*）
//  - 或值名就是本插件 ID
// 其余用户自有策略一概不动。
async function clearLegacyPolicyKeys(browser: 'chrome' | 'edge', appId: string): Promise<number> {
  let cleaned = 0;
  for (const key of LEGACY_POLICY_KEYS[browser]) {
    try {
      const listing = await regExec(['query', key]);
      for (const line of listing.split(/\r?\n/)) {
        const m = line.match(/^\s+(\S+)\s+REG_SZ\s+(\S+)\s*$/);
        if (!m) continue;
        const [, valueName, valueData] = m;
        const isOurs = valueData.includes(PICK_BASE) || (!!appId && valueName === appId);
        if (!isOurs) continue;
        await regExec(['delete', key, '/v', valueName, '/f']).catch(() => {});
        cleaned++;
      }
    } catch { /* 键不存在 */ }
  }
  return cleaned;
}

/** 读取外部扩展注册表里本插件的 path/version（未注册返回 null） */
async function readExternalRegistration(browser: 'chrome' | 'edge', appId: string): Promise<{ path: string; version: string } | null> {
  try {
    const key = `${EXT_REGISTRY_BASE[browser]}\\${appId}`;
    const out = await regExec(['query', key]);
    const pathVal = (out.match(/path\s+REG_SZ\s+(.+)/) || [])[1];
    const versionVal = (out.match(/version\s+REG_SZ\s+(.+)/) || [])[1];
    if (!pathVal) return null;
    return { path: pathVal.trim(), version: (versionVal || '').trim() };
  } catch { return null; }
}

// 插件在默认配置里的真实状态读取在 ./extension-state（含 disable_reasons 语义），便于无 GUI 自测

/** 浏览器是否正在运行（提示「完全退出后重开」的依据） */
function isBrowserRunning(browser: 'chrome' | 'edge'): boolean {
  try {
    const out = require('child_process').execFileSync(
      systemExe('tasklist.exe'), ['/FI', `IMAGENAME eq ${browser === 'edge' ? 'msedge.exe' : 'chrome.exe'}`],
      { timeout: 8000, windowsHide: true },
    );
    return String(out).toLowerCase().includes(browser === 'edge' ? 'msedge.exe' : 'chrome.exe');
  } catch { return false; }
}

/**
 * 浏览器退出后自动清掉「已移除」阻止记录。
 * Chromium 会在退出时把 external_uninstalls 写回文件，所以只能等它退出后再清；
 * 用户从「一键安装」到「关闭浏览器」之间不必再回来点一次。
 */
function watchForBrowserClose(browsers: ('chrome' | 'edge')[], appId: string, timeoutMs = 10 * 60 * 1000) {
  const pending = new Set(browsers);
  const started = Date.now();
  const timer = setInterval(() => {
    for (const b of [...pending]) {
      if (isBrowserRunning(b)) continue;
      const cleared = clearExternalUninstallBlock(b, appId, app.getPath('home'));
      pending.delete(b);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('extension:auto-cleanup', { browser: b, cleared });
      }
    }
    if (!pending.size || Date.now() - started > timeoutMs) clearInterval(timer);
  }, 5000);
  timer.unref?.();
}

/** 浏览器的扩展管理页（新版已是标签页 URL，直接打开即可）；带 id 时直达该插件的详情，用户只需拨一下开关 */
function extensionsPageUrl(browser: 'chrome' | 'edge', appId?: string): string {
  const base = browser === 'edge' ? 'edge://extensions/' : 'chrome://extensions/';
  return appId ? `${base}?id=${appId}` : base;
}

ipcMain.handle('extension:open-extensions-page', async (_, browser: 'chrome' | 'edge') => {
  const exe = findBrowserExe(browser);
  if (!exe) return { success: false, error: `未找到 ${browser === 'edge' ? 'Edge' : 'Chrome'}` };
  // 带上插件 ID：Chrome/Edge 会直接展开该插件的卡片，省得用户在列表里找
  const appId = readUpdateManifest(pluginHostDir())?.appId || '';
  const url = extensionsPageUrl(browser, appId);
  // 先给已运行的浏览器开新标签；没在运行就直接拉起
  try {
    await new Promise<void>((resolve, reject) => {
      execFile(exe, [url], { timeout: 10000, windowsHide: true }, (err) => (err ? reject(err) : resolve()));
    });
  } catch {
    try { const { spawn } = require('child_process'); spawn(exe, [url], { detached: true, stdio: 'ignore' }).unref(); } catch { /* ignore */ }
  }
  return { success: true, url };
});

function sleepMs(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// 本地插件服务自检：浏览器拉取策略插件时必须能访问 updates.xml / extension.crx
async function ensurePickServer(): Promise<void> {
  for (let i = 0; i < 20 && !pickServerListening; i++) await sleepMs(150);
  if (pickServerListening) return;
  // 兜底：可能已有其它实例占用端口并正常提供服务（用浏览器同款查询串探测）
  try {
    const res = await verifyExtensionServing(PICK_BASE, 2000);
    if (res.ok) return;
  } catch { /* fallthrough */ }
  throw new Error(`本地插件服务未就绪（端口 ${EXTENSION_PICK_PORT} 可能被其他程序占用），请重启 Free-RPA 后重试`);
}

// ==================== 真实浏览器接管（网页对象传递） ====================

/** 申请一个空闲端口给浏览器调试协议用 */
function freeTcpPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(port));
    });
  });
}

function httpGetJson(url: string, timeoutMs = 2000): Promise<any> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.on('data', (c: Buffer) => { body += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (err) { reject(err); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('调试端口无响应')));
    req.on('error', reject);
  });
}

/** 等待 Chrome/Edge 的调试端口就绪 */
async function waitForCdp(port: number, timeoutMs = 25000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const info = await httpGetJson(`http://127.0.0.1:${port}/json/version`, 1500);
      if (info?.webSocketDebuggerUrl || info?.Browser) return true;
    } catch { /* retry */ }
    await sleepMs(400);
  }
  return false;
}

function findBrowserExe(browser: 'chrome' | 'edge'): string | null {
  const candidates = browser === 'edge' ? [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ] : [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(app.getPath('home'), 'AppData', 'Local', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ];
  return candidates.find((c) => { try { return fs.existsSync(c); } catch { return false; } }) || null;
}

/** 专用浏览器配置目录（Chrome 136+ 不允许对默认配置开调试端口，必须独立目录） */
/** 可启动的真实浏览器：chrome / edge（系统安装）/ chromium（随应用分发的免手动插件版） */
type LaunchBrowserKind = 'chrome' | 'edge' | 'chromium';

function pickerProfileDir(browser: LaunchBrowserKind): string {
  const name = browser === 'edge' ? 'picker-profile-edge' : browser === 'chromium' ? 'picker-profile-chromium' : 'picker-profile-chrome';
  return path.join(app.getPath('userData'), name);
}

/**
 * 定位 Playwright 自带的 Chromium（随应用/依赖分发）。
 * Chrome 137+ 官方品牌版已移除 --load-extension，且非商店扩展装入后强制「待用户确认」；
 * Chromium 没有这两条限制 —— 实测可直接 --load-extension 加载并立即生效（Service Worker 即起）。
 */
function findChromiumExe(): string | null {
  const candidates: string[] = [];
  // 1) Playwright 运行时目录（应用内 / 系统缓存）
  try {
    const pw = require('playwright');
    const exe = pw.chromium?.executablePath?.();
    if (exe) candidates.push(exe);
  } catch { /* ignore */ }
  const home = app.getPath('home');
  const localApp = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const pwRoots = [
    path.join(localApp, 'ms-playwright'),
    path.join(home, '.box-agent', 'browsers'),
    path.join(process.resourcesPath || '', 'ms-playwright'),
  ];
  for (const root of pwRoots) {
    try {
      if (!fs.existsSync(root)) continue;
      for (const d of fs.readdirSync(root)) {
        if (!/^chromium-/.test(d)) continue;
        candidates.push(path.join(root, d, 'chrome-win64', 'chrome.exe'));
        candidates.push(path.join(root, d, 'chrome-win', 'chrome.exe'));
      }
    } catch { /* ignore */ }
  }
  // 2) 系统 Chromium / Chrome for Testing（--load-extension 未被移除的构建）
  candidates.push(
    'C:\Program Files\Chromium\Application\chrome.exe',
    'C:\Program Files (x86)\Chromium\Application\chrome.exe',
    path.join(localApp, 'Chromium', 'Application', 'chrome.exe'),
  );
  for (const c of candidates) {
    try { if (c && fs.existsSync(c)) return c; } catch { /* ignore */ }
  }
  return null;
}

/**
 * 清理浏览器配置目录里的残留单例锁。
 *
 * 症状：上次浏览器未干净退出（用户直接关窗口、进程被杀），SingletonLock/lockfile
 * 会留在专用配置目录；下次带 --remote-debugging-port 启动时，Chromium 认为该配置
 * 「已被占用」，新进程把请求转交给（不存在的）旧实例后立即退出 —— 调试端口永远
 * 不监听，表现为「点了按钮一直没反应，25 秒后报等待超时」。
 * 必须在启动前清掉，否则用专用配置的启动方式会永久失效。
 */
function clearStaleProfileLocks(profileDir: string): string[] {
  const cleared: string[] = [];
  const names = ['SingletonLock', 'SingletonCookie', 'SingletonSocket', 'lockfile'];
  for (const n of names) {
    const p = path.join(profileDir, n);
    try {
      if (!fs.existsSync(p)) continue;
      // 这些是符号链接/普通文件，直接删即可（浏览器未运行时无副作用）
      fs.rmSync(p, { recursive: true, force: true });
      cleared.push(n);
    } catch { /* 文件被占用时跳过，交给后续进程检测报错 */ }
  }
  return cleared;
}

/** 读取 ensureExtensionPackage 写下的插件源码指纹（没有则返回空串） */
function extensionFingerprint(): string {
  try {
    return fs.readFileSync(path.join(pluginHostDir(), 'source.hash'), 'utf-8').trim();
  } catch {
    return '';
  }
}

/**
 * 找出「已用该配置运行」的浏览器实例的调试端口。
 *
 * 关键坑（「点了没反应」的真正原因）：Chromium 系浏览器以 --user-data-dir 做单例，
 * 当同配置已有实例在运行时，再次带 --remote-debugging-port 启动，新进程会把命令行
 * 转交给已有实例后**立即退出** —— 新端口永远不会监听，表现为等满超时、界面毫无反应。
 * 所以启动前必须先探测：已有实例就复用它原本的端口，而不是开新端口空等。
 *
 * 探测方式：枚举该浏览器进程命令行，取带本配置目录且带 --remote-debugging-port 的那个。
 */
function findRunningDebugPort(browser: LaunchBrowserKind, profileDir: string): number | null {
  const exeName = browser === 'edge' ? 'msedge.exe' : 'chrome.exe';
  try {
    const { execFileSync } = require('child_process');
    // 用 PowerShell CIM 取命令行（tasklist 拿不到完整参数）
    const out = execFileSync(systemExe('powershell.exe'), [
      '-NoProfile', '-NonInteractive', '-Command',
      `Get-CimInstance Win32_Process -Filter "Name='${exeName}'" | Select-Object -ExpandProperty CommandLine`,
    ], { encoding: 'utf-8', timeout: 8000 });
    const norm = (v: string) => v.replace(/[\\/]+/g, '\\').toLowerCase();
    const wantProfile = norm(profileDir);
    for (const line of out.split(/\r?\n/)) {
      if (!line || !line.includes('--remote-debugging-port')) continue;
      if (!norm(line).includes(wantProfile)) continue;
      const m = line.match(/--remote-debugging-port=(\d+)/);
      if (m) return parseInt(m[1], 10);
    }
  } catch { /* 查询失败按「无实例」处理 */ }
  return null;
}

/** 该端口上是否有可用的调试服务 */
async function debugPortAlive(port: number): Promise<boolean> {
  try {
    const info = await httpGetJson(`http://127.0.0.1:${port}/json/version`, 1200);
    return !!(info?.webSocketDebuggerUrl || info?.Browser);
  } catch { return false; }
}

/** 插件是否已装进该专用配置（策略强制安装会落到每个配置） */
function extensionInstalledInProfile(browser: LaunchBrowserKind, appId: string): boolean {
  const dir = path.join(pickerProfileDir(browser), 'Default', 'Extensions', appId);
  try { return fs.existsSync(dir) && fs.readdirSync(dir).length > 0; } catch { return false; }
}

// 启动「可被流程接管的真实浏览器」：专用配置 + 调试端口（CDP），
// 启动后把浏览器里所有标签页登记为「网页对象」，支持用户手工新开的标签页。
// 注：Chrome 137+ 已彻底移除 --load-extension，所以系统 Chrome/Edge 上的插件只能靠「一键安装插件」
// （外部扩展注册表）装入，且首次必须在扩展页点一次「启用」；随应用分发的 Chromium 没有这两条限制，
// 插件随启动直接加载 —— 这就是「零点击」拾取路径。
async function launchBrowserWithExtension(browser: LaunchBrowserKind = 'chromium', opts: { openUrl?: string } = {}) {
  const steps: { name: string; ok: boolean; detail?: string }[] = [];
  try {
    const isChromium = browser === 'chromium';
    const label = isChromium ? '内置 Chromium' : browser === 'edge' ? 'Edge' : 'Chrome';
    // 1. 找浏览器
    const exe = isChromium ? findChromiumExe() : findBrowserExe(browser);
    if (!exe) {
      steps.push({
        name: '查找浏览器',
        ok: false,
        detail: isChromium
          ? '未找到内置 Chromium（Playwright 浏览器未安装，请执行 npx playwright install chromium）'
          : `未找到 ${label}`,
      });
      return { success: false, steps };
    }
    steps.push({ name: '查找浏览器', ok: true, detail: exe });

    // 2. 准备插件包（Chromium 用 --load-extension 直接加载 ext-src，无需注册表与手动确认）
    const pkg = await ensureExtensionPackage();
    const extSrc = path.join(pluginHostDir(), 'ext-src');
    const installed = isChromium
      ? fs.existsSync(path.join(extSrc, 'manifest.json'))
      : extensionInstalledInProfile(browser, pkg.appId);
    steps.push({
      name: '插件状态',
      ok: true,
      detail: installed
        ? (isChromium
          ? `拾取插件将随浏览器启动自动加载（${pkg.appId}），无需任何手动确认`
          : `拾取插件已就绪（${pkg.appId}）`)
        : '该专用配置里还没装拾取插件；非商店来源的插件装上也多半会被禁止启用（实测 Chrome 153 的开关是置灰的），要用插件拾取请改用「免启用拾取浏览器」（零点击）',
    });

    // 3. 启动浏览器：优先复用「已用该配置运行」的实例，避免单例转交导致端口空等
    const profile = pickerProfileDir(browser);
    fs.mkdirSync(profile, { recursive: true });
    const { spawn } = require('child_process');
    let port = 0;
    let reused = false;
    let child: any = null;

    // 3a) 已有实例在跑？直接复用它原本的调试端口（同配置二次启动会转交后退出，开新端口必然空等）
    const runningPort = findRunningDebugPort(browser, profile);
    if (runningPort && await debugPortAlive(runningPort)) {
      port = runningPort;
      reused = true;
      steps.push({ name: `复用已运行的 ${label}`, ok: true, detail: `该配置已在运行，复用调试端口 127.0.0.1:${port}` });
      // 复用的实例如果还是旧版插件（应用刚升级过），本次启动加载不了新插件 —— 如实提示怎么刷新
      if (isChromium) {
        const fp = extensionFingerprint();
        let marker = '';
        try {
          const mf = extensionCacheMarkerPath(profile);
          if (fs.existsSync(mf)) marker = fs.readFileSync(mf, 'utf-8').trim();
        } catch { /* ignore */ }
        if (fp && marker !== fp) {
          steps.push({
            name: '插件版本提示',
            ok: true,
            detail: '拾取浏览器正在运行旧版插件；关闭该浏览器窗口后重新打开即可加载最新版（图标固定与使用说明页也会同时生效）',
          });
        }
      }
    } else {
      // 3b) 没有可用实例：清掉上次残留的单例锁，再以新端口启动
      const cleared = clearStaleProfileLocks(profile);
      if (cleared.length) steps.push({ name: '清理残留锁', ok: true, detail: `已清除 ${cleared.join('、')}（上次未正常退出的遗留）` });
      if (isChromium) {
        // 扩展脚本缓存只在插件版本变化时重置（整目录一起清）。
        // 旧实现每次启动都只删 ScriptCache —— 注册记录还在、脚本缓存没了，SW 会偶发整次会话都起不来。
        const sync = syncExtensionWorkerCache(profile, extensionFingerprint());
        if (sync.reset) {
          steps.push({
            name: '同步插件脚本缓存',
            ok: true,
            detail: sync.reason === 'extension-updated'
              ? '插件版本有更新，已重置扩展缓存，确保跑的是当前版本的拾取插件'
              : '首次使用该配置，已重置扩展缓存',
          });
        }
        // 把靶心图标固定到工具栏：不固定的话插件虽然已经加载，但工具栏上看不到它，用户会以为「没有插件」
        const pinned = pinExtensionToToolbar(profile, pkg.appId);
        steps.push({
          name: '固定插件图标',
          ok: pinned,
          detail: pinned
            ? '插件图标已固定在浏览器右上角工具栏（蓝色靶心）'
            : '未能写入工具栏固定配置；可在浏览器右上角扩展菜单里找到「Free-RPA 元素拾取器」',
        });
      }
      port = await freeTcpPort();
      const launchArgs = [
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${profile}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-session-crashed-bubble',
      ];
      if (isChromium) {
        // Chromium 未移除 --load-extension：插件随启动直接加载，无需注册表、无需手动点「启用」
        launchArgs.push(`--disable-extensions-except=${extSrc}`, `--load-extension=${extSrc}`);
      }
      // 注：这个 Chromium 会忽略命令行里的网址参数，所以目标网址改为接管后由桌面版导航过去
      launchArgs.push('about:blank');
      child = spawn(exe, launchArgs, { detached: true, stdio: 'ignore' });
      child.unref();
      steps.push({ name: `启动 ${label}`, ok: true, detail: `调试端口 ${port}，独立配置 ${profile}` });
    }

    // 4. 等待调试端口就绪
    let ready = await waitForCdp(port, reused ? 4000 : 12000);
    if (!ready && !reused) {
      // 可能被单例转交给了别的实例：再探测一次真实端口后重试
      const fallback = findRunningDebugPort(browser, profile);
      if (fallback && fallback !== port && await debugPortAlive(fallback)) {
        port = fallback;
        ready = true;
        steps.push({ name: '改用已有实例', ok: true, detail: `新进程被转交给已运行实例，已复用其调试端口 ${port}` });
      }
    }
    if (!ready) {
      const alive = (() => {
        try {
          const o = require('child_process').execFileSync(systemExe('tasklist.exe'), ['/FI', `PID eq ${child?.pid}`], { encoding: 'utf-8' });
          return !!child && o.includes(String(child.pid));
        } catch { return false; }
      })();
      const hint = alive
        ? `浏览器进程仍在但调试端口未监听：该配置可能被另一个 ${label} 实例占用，请完全退出 ${label} 后重试，或改用「拾取浏览器（推荐）」`
        : `浏览器进程已退出：${label} 拒绝了调试模式启动（残留锁或安全软件拦截），已自动清理残留锁，请再点一次`;
      steps.push({ name: '调试端口就绪', ok: false, detail: hint });
      try { child?.kill(); } catch { /* ignore */ }
      return { success: false, steps };
    }
    steps.push({ name: '调试端口就绪', ok: true, detail: `127.0.0.1:${port}` });

    // 5. 接管标签页 → 变成流程可用的「网页对象」
    let count = 0;
    let firstPageId = '';
    try {
      const res = await browserManager.attachCdp(browser, port);
      count = res.count;
      firstPageId = res.pageIds[res.pageIds.length - 1] || res.pageIds[0] || '';
      steps.push({ name: '接管标签页', ok: true, detail: `${count} 个标签页已成为「网页对象」（之后手工新开的标签页也会自动纳入）` });
    } catch (err: any) {
      steps.push({ name: '接管标签页', ok: false, detail: err.message });
      return { success: false, steps };
    }

    // 5b. 带过去的网址：命令行参数会被这个 Chromium 忽略，所以接管后主动导航
    let openedUrl = '';
    let startPageOpened = false;
    const wantUrl = (opts.openUrl || '').trim();
    const startUrl = `${PICK_BASE}/start`;
    const currentUrl = (() => {
      try { return browserManager.getPages().find((p) => p.id === firstPageId)?.url || ''; } catch { return ''; }
    })();
    const isStartPage = currentUrl.startsWith(startUrl);
    const blankPage = !currentUrl || /^(about:blank|chrome:\/\/newtab|chrome:\/\/new-tab-page|chrome:\/\/)/i.test(currentUrl);
    if (/^https?:\/\//i.test(wantUrl)) {
      if (firstPageId) {
        try {
          await browserManager.navigateTo(firstPageId, wantUrl, 'domcontentloaded');
          openedUrl = wantUrl;
          steps.push({ name: '打开目标页面', ok: true, detail: wantUrl });
        } catch (err: any) {
          steps.push({ name: '打开目标页面', ok: false, detail: `已在浏览器里手动打开即可：${err.message}` });
        }
      } else {
        steps.push({ name: '打开目标页面', ok: false, detail: '没有可用的标签页' });
      }
    } else if (firstPageId && (blankPage || !reused || isStartPage)) {
      // 没有指定目标网址时，绝不能停在 about:blank —— 用户看到的就是一片空白、以为浏览器坏了。
      // 改为打开本地「使用说明页」：能直接输入网址、打开示例页试用拾取、看插件连接状态。
      if (isStartPage) {
        startPageOpened = true;
        steps.push({ name: '使用说明页', ok: true, detail: '当前停在拾取浏览器的使用说明页；请先打开要操作的网页' });
      } else {
        try {
          await browserManager.navigateTo(firstPageId, startUrl, 'domcontentloaded');
          openedUrl = startUrl;
          startPageOpened = true;
          steps.push({ name: '打开使用说明页', ok: true, detail: '浏览器里已打开使用说明页：可输入网址、也可点示例页试用拾取' });
        } catch (err: any) {
          steps.push({ name: '打开使用说明页', ok: false, detail: `可在浏览器地址栏手动打开 ${startUrl}：${err.message}` });
        }
      }
    }

    // 5c. 给这个浏览器里的插件打标「我是桌面版启动的拾取浏览器」（插件 service worker 会稍后才起）
    if (isChromium) {
      const marked = await markManagedPickerBrowser(pkg.appId);
      steps.push({
        name: '标记拾取浏览器',
        ok: marked,
        detail: marked
          ? '插件已标记：拾取时能准确区分「你自己的浏览器」与「免启用拾取浏览器」'
          : '插件还没就绪，未能打标；拾取仍可用，但「在哪个浏览器里拾取」可能显示不准',
      });
    }

    steps.push({
      name: '完成',
      ok: true,
      detail: '浏览器右上角有蓝色靶心插件图标（点击即可拾取）；标签页在「获取已打开网页」节点里也能选到。',
    });
    return { success: true, steps, exe, profile, port, pages: count, pageId: firstPageId, openedUrl, startPageOpened, extensionInstalled: installed };
  } catch (err: any) {
    steps.push({ name: '出错', ok: false, detail: err.message });
    return { success: false, steps, error: err.message };
  }
}

ipcMain.handle('extension:launch-browser', async (_, browser: LaunchBrowserKind = 'chromium') => launchBrowserWithExtension(browser));

/**
 * 给刚启动的内置拾取浏览器里的插件打上「桌面版启动」标记。
 * 插件的 service worker 可能比 CDP 接管晚一步起来，所以重试几秒。
 */
async function markManagedPickerBrowser(appId: string): Promise<boolean> {
  // 插件 service worker 的启动受扩展缓存、机器负载影响，慢的时候要几秒；
  // 多等一会儿（最多 10 秒），别因为「刚好还没起来」就报「未能打标」。
  for (let i = 0; i < 20; i++) {
    if (await browserManager.markManagedPicker('chromium', appId)) return true;
    await sleepMs(500);
  }
  return false;
}

/**
 * 「拾取就绪」：把环境准备到「此刻就能拾取」的状态，再让插件开始拾取。
 *
 * 顺序（全部自动，用户只需在网页上点一下元素）：
 *   1. 插件已经连上 → 直接发起拾取（用自己的浏览器，保留登录态，最佳体验）
 *   2. 插件没连上（常见：已装入系统 Chrome/Edge 但还没在扩展页点「启用」）
 *      → 启动随应用分发的 Chromium：插件随启动自动加载、无需注册表、无需点确认，
 *        顺手把当前页面带过去，然后发起拾取
 */
ipcMain.handle('extension:pick-ready', async (_, opts?: { hintUrl?: string }) => {
  const hintUrl = (opts?.hintUrl || '').trim();
  const status = pickBridge.status();
  if (status.connected) {
    const r = await pickBridge.send({ type: 'start-pick' }, { hintUrl, timeoutMs: 180000, waitForClientMs: 3000 });
    if (!r.noClient) {
      // 按真实来源判定：插件自报它是不是桌面版启动的「免启用拾取浏览器」
      // （以前只要「有客户端连上」就报 own-browser，会把应用自己启动的浏览器说成用户自己的）
      return { ...r, mode: r.managed ? 'managed-browser' : 'own-browser' };
    }
    // 没有插件在长轮询（客户端只是 30 秒内「最近出现过」，例如刚关掉浏览器）→ 继续走下面的兜底路径
  }

  // 没连上 → 用免启用拾取浏览器兜底
  const launch = await launchBrowserWithExtension('chromium', { openUrl: hintUrl });
  if (!launch.success) {
    const last = [...(launch.steps || [])].reverse().find((s) => !s.ok);
    return {
      ok: false,
      mode: 'managed-browser',
      steps: launch.steps,
      error: `拾取插件未连接，且无法启动免启用拾取浏览器：${last?.detail || launch.error || '未知原因'}`,
    };
  }
  // 没指定目标网页、且浏览器停在「使用说明页」：先别发起拾取 ——
  // 否则拾取器会注入到说明页，用户点链接/输入框都被当成选元素（体验很怪）。
  // 让用户先在浏览器里打开目标网页，再回来点一次「浏览器插件拾取」即可。
  if (launch.startPageOpened) {
    return {
      ok: false,
      mode: 'managed-browser',
      steps: launch.steps,
      pageId: launch.pageId,
      startPageOpened: true,
      error: '拾取浏览器已打开（当前是使用说明页）：请先在浏览器里打开要操作的网页，然后回来再点一次「浏览器插件拾取」',
    };
  }
  // 等插件的长轮询接上（Chromium 里插件随启动加载，通常 1~3 秒）。
  // 这里必须等「真的有人挂着等指令」，否则刚关掉浏览器留下的 30 秒陈旧记录会让等待直接跳过。
  for (let i = 0; i < 30 && pickBridge.status().waiters === 0; i++) await sleepMs(500);
  if (pickBridge.status().waiters === 0) {
    return {
      ok: false,
      mode: 'managed-browser',
      steps: launch.steps,
      error: '拾取浏览器已启动，但插件还没连上本地服务；请稍等几秒后重试（或点「插件 ▾ → 诊断插件安装状态」）',
    };
  }
  // 只把「我们自己刚导航过去的那个页面」当作目标页；没导航成功就不指定目标，
  // 让插件在它当前标签上拾取并按实际情况回报（绝不假装是目标页）
  const r = await pickBridge.send({ type: 'start-pick' }, { hintUrl: launch.openedUrl, timeoutMs: 180000, waitForClientMs: 3000 });
  return { ...r, mode: 'managed-browser', steps: launch.steps, pageId: launch.pageId };
});

ipcMain.handle('extension:auto-install', async (_, browser?: 'chrome' | 'edge') => {
  const steps: { name: string; ok: boolean; detail?: string }[] = [];
  try {
    const pkg = await ensureExtensionPackage();
    steps.push({ name: '打包插件 (CRX3)', ok: true, detail: `扩展ID: ${pkg.appId} v${pkg.version}` });

    // 插件包必须真实存在且是 CRX3——注册表只引用路径，文件不在就永远装不上
    const crxOk = fs.existsSync(pkg.crxPath)
      && fs.readFileSync(pkg.crxPath).subarray(0, 4).toString('latin1') === 'Cr24';
    steps.push({ name: '插件包完整', ok: crxOk, detail: crxOk ? pkg.crxPath : '未找到合法 extension.crx，请重新点击安装' });
    if (!crxOk) return { success: false, appId: pkg.appId, steps, error: '插件包缺失' };

    const targets: ('chrome' | 'edge')[] = browser ? [browser] : ['chrome', 'edge'];
    let okAll = true;
    const watched: ('chrome' | 'edge')[] = [];     // 浏览器还开着、需要等退出后再处理的
    const pendingEnable: ('chrome' | 'edge')[] = []; // 已装入但需要用户点一次「启用」的
    const offStoreBlocked: ('chrome' | 'edge')[] = []; // 已装入但被浏览器锁死（开关置灰）
    const removedIn: ('chrome' | 'edge')[] = [];   // 浏览器记着「装过又被移除」，重启后才能重装
    for (const b of targets) {
      const label = b === 'edge' ? 'Edge' : 'Chrome';
      try {
        const running = isBrowserRunning(b);
        // 0) 清除「用户已移除」阻止记录：外部扩展被移除后会被记入 external_uninstalls，
        //    之后注册表写得再对浏览器也不再重装——必须清掉自己的 ID 才能装回。
        //    注意：浏览器运行中改 Preferences 会在它退出时被写回，所以运行时清不掉，
        //    这时如实报告并等它退出（见 watched 观察器），绝不谎报已清除。
        const blocked = isUninstallBlocked(b, pkg.appId, app.getPath('home'));
        const unblocked = running ? 0 : clearExternalUninstallBlock(b, pkg.appId, app.getPath('home'));
        if (blocked.blocked) {
          if (unblocked > 0) {
            steps.push({ name: `${label}「已移除」阻止记录`, ok: true, detail: `已清除 ${unblocked} 个配置（就是它让之前「装了也不出现」）` });
          } else if (running) {
            watched.push(b);
            steps.push({ name: `${label}「已移除」阻止记录`, ok: false, detail: '存在，但浏览器正在运行无法清除（Chromium 会在退出时把该记录写回）。关闭浏览器后会自动清掉' });
          } else {
            steps.push({ name: `${label}「已移除」阻止记录`, ok: false, detail: '存在但清除失败（配置被占用），请关闭浏览器后重试' });
          }
        }
        // 1) 清理旧版本写入的 HKCU 策略（新版浏览器在未受管设备上忽略它，留着只会干扰排查）
        const cleaned = await clearLegacyPolicyKeys(b, pkg.appId);
        // 2) 写外部扩展注册表：path + version（影刀同款，每个用户可写、无需管理员）
        const key = `${EXT_REGISTRY_BASE[b]}\\${pkg.appId}`;
        await regExec(['add', key, '/v', 'path', '/t', 'REG_SZ', '/d', pkg.crxPath, '/f']);
        await regExec(['add', key, '/v', 'version', '/t', 'REG_SZ', '/d', pkg.version, '/f']);
        // 3) 回读校验，避免“写了个空壳”
        const reg = await readExternalRegistration(b, pkg.appId);
        const ok = !!reg && reg.path === pkg.crxPath && reg.version === pkg.version;
        if (!ok) okAll = false;
        steps.push({
          name: `注册到 ${label}`,
          ok,
          detail: ok
            ? `${EXT_REGISTRY_BASE[b]}\\${pkg.appId} → ${pkg.crxPath}${cleaned ? `（顺带清理了 ${cleaned} 项旧策略）` : ''}`
            : '注册表写入校验失败',
        });

        // 4) 浏览器里的真实状态（注册表只是“投递”，装没装要看浏览器自己的状态文件）
        const state = readDefaultProfileState(b, pkg.appId, app.getPath('home'));
        if (!state.installed) {
          if (running) {
            watched.push(b);
            steps.push({ name: `${label} 浏览器内状态`, ok: false, detail: '尚未装入：浏览器正在运行，注册表要等它下次启动才读。完全退出后重新打开即可装入' });
          } else if (state.removedAfterInstall || blocked.blocked) {
            okAll = false;
            // 与「诊断」路径同口径：这不是死局，完全退出浏览器后重开会自动重装；
            // 也把它算进 needRestart，让弹窗给出可行动作（以前只有一句「请查看上方明细」）。
            removedIn.push(b);
            steps.push({
              name: `${label} 浏览器内状态`,
              ok: false,
              detail: '尚未装入：浏览器还记着这个插件「装过又被移除」，会自动忽略再次投递（external_uninstalls / 幽灵记录）——请完全退出该浏览器（含托盘后台）后重新打开；若仍不出现，再点一次「一键安装插件」，或改用「免启用拾取浏览器」（零点击）',
            });
          } else {
            okAll = false;
            steps.push({ name: `${label} 浏览器内状态`, ok: false, detail: '尚未装入：重新打开浏览器即可自动装入' });
          }
        } else if (state.enabled === true) {
          steps.push({ name: `${label} 浏览器内状态`, ok: true, detail: `已装入并已启用 v${state.version}（${state.bestProfile}），可以拾取` });
        } else if (isOffStoreBlocked(state.disableReasons)) {
          offStoreBlocked.push(b);
          steps.push({
            name: `${label} 浏览器内状态`,
            ok: false,
            detail: `已装入 v${state.version}，但浏览器把这个非商店插件标为可疑安装并禁止启用（开关置灰，详情页只有「保留 / 移除」）——请改用「免启用拾取浏览器」或桌面版内置窗口拾取`,
          });
        } else {
          pendingEnable.push(b);
          steps.push({
            name: `${label} 浏览器内状态`,
            ok: false,
            detail: `已装入 v${state.version} 但未启用 —— ${describeDisableReasons(state.disableReasons) || '在扩展页点一次「启用」'}`,
          });
        }
      } catch (err: any) {
        okAll = false;
        steps.push({ name: `注册到 ${label}`, ok: false, detail: err.message });
      }
    }

    // 浏览器还开着：等它退出后自动清掉阻止记录（用户不必自己再点一次）
    if (watched.length) watchForBrowserClose([...new Set(watched)], pkg.appId);

    // 拾取时需要本地服务在跑；服务没起来不影响“安装成功”，但要提醒
    let serverHint = '';
    try {
      await ensurePickServer();
    } catch (err: any) {
      serverHint = `（拾取前请确保 Free-RPA 在运行：${err.message}）`;
    }

    const nameOf = (b: 'chrome' | 'edge') => (b === 'edge' ? 'Edge' : 'Chrome');
    const needRestart = [...new Set([
      ...watched.filter((b) => !pendingEnable.includes(b) && !offStoreBlocked.includes(b)),
      ...removedIn,
    ])];
    steps.push({
      name: '完成',
      ok: okAll && pendingEnable.length === 0 && offStoreBlocked.length === 0,
      detail: offStoreBlocked.length
        ? `插件已装入 ${offStoreBlocked.map(nameOf).join('、')}，但浏览器把这个非商店插件标为可疑安装并禁止启用（开关置灰）。请改用「免启用拾取浏览器」（零点击）或桌面版内置窗口拾取；也可以在扩展页点「移除」清掉那张卡片。`
        : pendingEnable.length
          ? `插件已装入 ${pendingEnable.map(nameOf).join('、')}，但浏览器要求你点一次「启用」（非商店扩展的安全确认，只此一次；启用后会跨版本自动更新）。`
          : needRestart.length
            ? `已注册到 ${needRestart.map(nameOf).join('、')}；请完全退出该浏览器（含托盘后台进程）后重新打开，插件会自动装入。${serverHint}`
            : okAll
              ? `插件已就绪，可以拾取。${serverHint}`
              : '存在失败步骤，请查看上方明细',
    });
    return {
      success: okAll && pendingEnable.length === 0 && offStoreBlocked.length === 0,
      appId: pkg.appId,
      version: pkg.version,
      crxPath: pkg.crxPath,
      steps,
      actionNeeded: offStoreBlocked.length
        ? { type: 'off-store-blocked', browsers: offStoreBlocked }
        : pendingEnable.length
          ? { type: 'enable-in-browser', browsers: pendingEnable }
          : needRestart.length
            ? { type: 'restart-browser', browsers: needRestart }
            : null,
    };
  } catch (err: any) {
    steps.push({ name: '出错', ok: false, detail: err.message });
    return { success: false, steps, error: err.message };
  }
});

// 安装诊断：不改动任何东西，只回报现状，便于定位「装了但没出现」
ipcMain.handle('extension:diagnose', async () => {
  const steps: { name: string; ok: boolean; detail?: string }[] = [];
  let appId = '';
  let version = '';
  const pendingEnable: ('chrome' | 'edge')[] = [];
  const offStoreBlocked: ('chrome' | 'edge')[] = [];
  const removedIn: ('chrome' | 'edge')[] = [];
  try {
    const pkg = await ensureExtensionPackage();
    appId = pkg.appId;
    version = pkg.version;
    const crxOk = fs.existsSync(pkg.crxPath)
      && fs.readFileSync(pkg.crxPath).subarray(0, 4).toString('latin1') === 'Cr24';
    steps.push({ name: '插件包', ok: crxOk, detail: `${pkg.appId} v${pkg.version} → ${pkg.crxPath}` });
  } catch (err: any) {
    steps.push({ name: '插件包', ok: false, detail: err.message });
    return { success: false, steps };
  }

  for (const b of ['chrome', 'edge'] as const) {
    const label = b === 'edge' ? 'Edge' : 'Chrome';
    const reg = await readExternalRegistration(b, appId);
    const regOk = !!reg && reg.version === version;
    steps.push({
      name: `${label} 安装注册`,
      ok: regOk,
      detail: reg
        ? `${reg.path}（版本 ${reg.version}${reg.version === version ? '' : `，与当前包 ${version} 不一致：重开浏览器会自动更新`}）`
        : '未注册：请点「插件 ▾ → 一键安装插件」',
    });
    const state = readDefaultProfileState(b, appId, app.getPath('home'));
    const running = isBrowserRunning(b);
    const blocked = isUninstallBlocked(b, appId, app.getPath('home'));
    if (blocked.blocked) {
      steps.push({
        name: `${label}「已移除」阻止记录`,
        ok: false,
        detail: `存在（${blocked.profiles.join('、')}）：这是「重启浏览器也不出现」的真正原因，点「插件 ▾ → 一键安装插件」会帮你清掉它（需先完全退出浏览器）`,
      });
    }
    steps.push({
      name: `${label} 浏览器内状态`,
      ok: state.installed && state.enabled !== false,
      detail: !state.installed
        ? blocked.blocked
          ? '未装入：被上面的「已移除」阻止记录挡住，重装前必须先清掉它'
          : state.removedAfterInstall
            ? '装过但已被浏览器移除（多见于安装后未重启浏览器就动过注册表）：完全退出浏览器后重新打开会自动重装'
            : (running ? '未装入：浏览器正在运行，请完全退出后重新打开，会自动装入' : '未装入：重新打开浏览器即可自动装入')
        : state.enabled === true
          ? `已装入并已启用 v${state.version}（${state.bestProfile}），可以拾取`
          : isOffStoreBlocked(state.disableReasons)
            ? `已装入 v${state.version}，但浏览器把这个非商店插件标为可疑安装并禁止启用（开关置灰，详情页只有「保留 / 移除」）——请改用「免启用拾取浏览器」或内置窗口拾取`
            : `已装入 v${state.version}，但未启用 —— ${describeDisableReasons(state.disableReasons) || '在扩展页点一次「启用」'}${running ? '（改完开关记得刷新扩展页/重启浏览器）' : ''}`,
    });
    if (state.installed && state.enabled === false) {
      if (isOffStoreBlocked(state.disableReasons)) offStoreBlocked.push(b);
      else pendingEnable.push(b);
    }
    if (!state.installed && state.removedAfterInstall) {
      removedIn.push(b);
    }
  }

  try {
    await ensurePickServer();
    steps.push({ name: '拾取服务', ok: true, detail: `${PICK_BASE} 在线` });
  } catch (err: any) {
    steps.push({ name: '拾取服务', ok: false, detail: `${err.message}（拾取时才会用到，安装本身不受影响）` });
  }

  const allOk = steps.every((s) => s.ok);
  return {
    success: allOk,
    appId,
    version,
    steps,
    actionNeeded: offStoreBlocked.length
      ? { type: 'off-store-blocked', browsers: offStoreBlocked }
      : pendingEnable.length
        ? { type: 'enable-in-browser', browsers: pendingEnable }
        : removedIn.length
          ? { type: 'restart-browser', browsers: removedIn }
          : null,
  };
});

ipcMain.handle('extension:auto-uninstall', async (_, appId?: string, browser?: 'chrome' | 'edge') => {
  const results: any[] = [];
  const targets: ('chrome' | 'edge')[] = browser ? [browser] : ['chrome', 'edge'];
  const id = appId || readUpdateManifest(pluginHostDir())?.appId || '';
  for (const b of targets) {
    const label = b === 'edge' ? 'Edge' : 'Chrome';
    let ok = true;
    try {
      // 1) 删掉外部扩展注册（浏览器下次启动不再自动装入/更新）
      if (id) await regExec(['delete', `${EXT_REGISTRY_BASE[b]}\\${id}`, '/f']).catch(() => {});
      // 2) 清掉旧版本写的无效 HKCU 策略
      await clearLegacyPolicyKeys(b, id);
      const still = id ? await readExternalRegistration(b, id) : null;
      if (still) ok = false;
    } catch {
      ok = false;
    }
    results.push({ name: label, ok });
  }
  return {
    success: results.every((r) => r.ok),
    browsers: results,
    note: '已取消自动装入；已在浏览器里装好的插件请在 chrome://extensions 或 edge://extensions 里手动移除',
  };
});

let pickServerListening = false;
let pickServerHandle: PickServerHandle | null = null;
// 插件指令通道：桌面版主动让插件在浏览器里开始拾取（影刀同款交互，只是把 nativeMessaging 换成长轮询）
const pickBridge = new PickBridge();

ipcMain.handle('extension:start-pick', async (_, opts?: { hintUrl?: string }) => {
  const status = pickBridge.status();
  if (!status.connected) {
    return {
      ok: false,
      error: '拾取插件未连接。请在浏览器扩展页确认「Free-RPA 元素拾取器」已启用，并保持至少一个网页标签打开；也可用「拾取 Edge / Chrome」启动可接管的浏览器。',
    };
  }
  return pickBridge.send({ type: 'start-pick' }, { hintUrl: opts?.hintUrl, timeoutMs: 180000, waitForClientMs: 3000 });
});

ipcMain.handle('extension:bridge-status', async () => pickBridge.status());

/**
 * 插件拾取结果入口：
 *  - 把拾取到的标签页绑定为「当前网页对象」（pageId），后续节点无需再选页面
 *  - 转发给渲染进程的拾取弹窗（候选定位器、元素库）
 */
function handleExtensionPick(info: any) {
  let pageId = '';
  try {
    const matched = browserManager.matchPage({ url: info?.pageUrl || info?.url, title: info?.pageTitle || info?.title });
    if (matched) {
      pageId = matched.pageId;
      browserManager.setActivePage(matched.pageId);
    }
  } catch { /* ignore */ }
  const payload = { ...info, pageId, source: 'extension' };
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('extension:pick', payload);
  }
}

/**
 * 启动时对账：注册表里的版本停留在大旧版本时，浏览器会一直用旧插件。
 * 只在「已经注册过且指向我们的 CRX」时更新版本号——绝不因为启动就替用户安装插件。
 */
async function syncExtensionRegistration(): Promise<void> {
  try {
    const pkg = await ensureExtensionPackage();
    for (const b of ['chrome', 'edge'] as const) {
      const reg = await readExternalRegistration(b, pkg.appId);
      if (!reg) continue;
      if (reg.path !== pkg.crxPath) continue; // 指向别处就不动它
      // 「已移除」阻止记录只能在浏览器退出时清：启动应用时浏览器多半没开，顺手清掉，
      // 用户就不用「关浏览器→再点一次安装」来回折腾了
      if (!isBrowserRunning(b)) clearExternalUninstallBlock(b, pkg.appId, app.getPath('home'));
      if ((reg.version || '') === pkg.version) continue;
      await regExec(['add', `${EXT_REGISTRY_BASE[b]}\\${pkg.appId}`, '/v', 'version', '/t', 'REG_SZ', '/d', pkg.version, '/f']).catch(() => {});
    }
  } catch { /* 插件包/注册表不可用时静默跳过，不影响应用启动 */ }
}

function startExtensionPickServer() {
  pickServerHandle = createPickServer({
    getHostDir: () => pluginHostDir(),
    onPick: handleExtensionPick,
    port: EXTENSION_PICK_PORT,
    bridge: pickBridge,
  });
  pickServerHandle.server.on('listening', () => { pickServerListening = true; });
  pickServerHandle.server.on('close', () => { pickServerListening = false; });
  // 端口被占用（可能已有实例在运行）时静默跳过，安装前自检会给出提示
  pickServerHandle.server.on('error', () => { pickServerListening = false; });
  pickServerHandle.server.listen(EXTENSION_PICK_PORT, '127.0.0.1');
}

// 机器人模式：--run-robot <文件>，或 exe 同级目录下有 robot.json（导出的产物）
const robotArg = resolveRobotFile(process.argv, path.dirname(app.getPath('exe')), (p) => {
  try { return fs.statSync(p).isFile(); } catch { return false; }
});

// 编辑器模式单实例：双击两次图标时，第二个实例直接退出，避免两个实例互抢同一份用户数据
// （缓存/SQLite 会报「拒绝访问」）。机器人模式不受限——多个机器人可以并行跑。
const gotEditorLock = robotArg ? true : app.requestSingleInstanceLock();
if (!gotEditorLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

app.whenReady().then(async () => {
  if (!gotEditorLock) return; // 第二个编辑器实例：正在退出，不建窗口
  if (robotArg) {
    try {
      robotSession = new RobotSession(robotArg.file, { autoClose: robotArg.autoClose });
      robotSession.startLog();
      await robotSession.open();
      // 浏览器类组件要用的 IPC 必须注册；邮件/文档/数据库/Python 这些主进程能力同样要注册
      // （导出的机器人里也可能有这些组件）。定时任务与插件拾取服务在机器人模式不启动。
      if (robotSession.window) registerBrowserIPC(robotSession.window);
      registerCapabilityIPC();
      console.log(`[robot] 已加载机器人「${robotSession.name}」（${robotArg.file}）`);
    } catch (err: any) {
      dialog.showErrorBox('机器人启动失败', String(err?.message || err));
      app.exit(1);
    }
    return;
  }
  createWindow();
  // 不阻塞窗口：后台对账插件注册表版本 + 预热插件包
  void syncExtensionRegistration();
});

app.on('before-quit', () => {
  schedulerManager.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// ==================== 机器人运行器：统一入口 + 导出便携 EXE ====================
//
// 运行器窗口只有两个来源：机器人模式（本条），或定时任务（schedulerManager）。
// 渲染端的 FlowRunner 只问「我要跑什么」，不需要知道自己是被谁拉起来的。

ipcMain.handle('runner:source', (e) => {
  if (robotSession) return robotSession.payload();
  // 归一化：定时任务也返回 {kind,title,workflowJson}，运行器不必区分来源
  const info = schedulerManager.getRunInfo(e.sender.id);
  if (!info) return null;
  return { kind: 'schedule' as const, title: info.title, workflowJson: info.workflowJson, appVersion: app.getVersion() };
});

ipcMain.handle('runner:finished', (e, success: boolean, message: string) => {
  const text = String(message ?? '');
  if (robotSession) { robotSession.finish(!!success, text); return; }
  schedulerManager.finishRun(e.sender.id, !!success, text);
});

ipcMain.handle('runner:log', (e, line: string) => {
  const text = String(line ?? '');
  // 两边的日志都要留下：机器人写 robot.log，定时任务写任务自己的运行日志目录
  if (robotSession) { robotSession.appendLog(text); return; }
  schedulerManager.appendLog(e.sender.id, text);
});

ipcMain.handle('robot:export', async (_, opts?: { name?: string; workflow?: any; parentDir?: string }): Promise<PortableRobotResult> => {
  const name = safeRobotName(opts?.name);
  const exeDir = path.dirname(app.getPath('exe'));
  if (!fs.existsSync(path.join(exeDir, 'resources', 'app.asar'))) {
    return { ok: false, error: '当前不是打包版程序（开发模式）：请用安装好的 Free-RPA.exe 导出' };
  }
  if (!opts?.workflow || !Array.isArray(opts.workflow.nodes)) {
    return { ok: false, error: '流程是空的：先拖几个组件再导出' };
  }
  // 指定目录时直接导出（脚本/回归用），否则弹出选择框
  let parentDir = opts.parentDir;
  if (!parentDir) {
    const picked = await dialog.showOpenDialog(mainWindow!, {
      title: `选择导出位置（会新建文件夹「${name}」）`,
      buttonLabel: '导出到这里',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled || !picked.filePaths?.[0]) return { ok: false, canceled: true };
    parentDir = picked.filePaths[0];
  }
  return buildPortableRobot({ srcDir: exeDir, parentDir, name, workflow: opts.workflow });
});

ipcMain.handle('system:notify', (_, opts?: { title?: string; message?: string }) => {
  try {
    if (!Notification.isSupported()) return false;
    new Notification({ title: String(opts?.title || 'Free-RPA'), body: String(opts?.message || '') }).show();
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('robot:reveal', (_, target: string) => {
  const p = String(target || '');
  if (!p) return false;
  try {
    if (fs.existsSync(p) && fs.statSync(p).isFile()) shell.showItemInFolder(p);
    else shell.openPath(p);
    return true;
  } catch { return false; }
});

// Window controls
ipcMain.handle('window-minimize', () => mainWindow?.minimize());
ipcMain.handle('window-maximize', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize();
  } else {
    mainWindow?.maximize();
  }
});
ipcMain.handle('window-close', () => mainWindow?.close());

// File dialogs
ipcMain.handle('dialog-open-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    properties: ['openFile'],
    filters: [
      { name: 'RPA Flow Files', extensions: ['rpa', 'json'] },
    ],
  });
  return result;
});

ipcMain.handle('dialog-save-file', async (_, defaultName?: string) => {
  const result = await dialog.showSaveDialog(mainWindow!, {
    defaultPath: defaultName || 'workflow.json',
    filters: [
      { name: 'RPA Flow Files', extensions: ['rpa', 'json'] },
    ],
  });
  return result;
});

// ==================== 系统交互组件（剪贴板 / 命令行 / 系统信息 / 对话框） ====================

ipcMain.handle('system:clipboard-read', () => clipboard.readText());
ipcMain.handle('system:clipboard-write', (_, text: string) => {
  try {
    clipboard.writeText(String(text ?? ''));
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('system:run-command', async (_, command: string, workDir?: string, timeoutSec?: number) => {
  const cmd = String(command || '');
  if (!cmd.trim()) return { stdout: '', stderr: '命令为空', exitCode: -1 };
  const timeoutMs = Math.max(1, Number(timeoutSec) || 30) * 1000;
  const cwd = workDir && fs.existsSync(workDir) ? workDir : undefined;
  return await new Promise((resolve) => {
    const { exec } = require('child_process');
    exec(cmd, { cwd, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err: any, stdout: string, stderr: string) => {
      resolve({
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? '') || (err && !stdout ? String(err.message || '') : ''),
        exitCode: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
      });
    });
  });
});

ipcMain.handle('system:info', () => {
  let ip = '';
  try {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const item of list || []) {
        if (!item.internal && item.family === 'IPv4') { ip = item.address; break; }
      }
      if (ip) break;
    }
  } catch { /* ignore */ }
  return {
    username: (() => { try { return os.userInfo().username; } catch { return ''; } })(),
    hostname: os.hostname(),
    platform: os.platform() === 'win32' ? 'Windows' : os.platform(),
    release: os.release(),
    ip,
    cpus: os.cpus().length,
    totalMemoryGb: Math.round((os.totalmem() / 1024 / 1024 / 1024) * 10) / 10,
    tempDir: os.tmpdir(),
  };
});

ipcMain.handle('dialog:message', async (_, opts?: { type?: string; title?: string; message?: string }) => {
  const raw = String(opts?.type || 'info');
  const type = (['info', 'warning', 'error', 'question'].includes(raw) ? raw : 'info') as 'info' | 'warning' | 'error' | 'question';
  await dialog.showMessageBox(mainWindow!, {
    type,
    title: opts?.title || '提示',
    message: opts?.message || '',
    buttons: ['确定'],
    noLink: true,
  });
  return { success: true };
});

ipcMain.handle('dialog:confirm', async (_, opts?: { title?: string; message?: string }) => {
  const res = await dialog.showMessageBox(mainWindow!, {
    type: 'question',
    title: opts?.title || '请确认',
    message: opts?.message || '',
    buttons: ['确定', '取消'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  return res.response === 0;
});

ipcMain.handle('dialog:select-path', async (_, opts?: { mode?: string; title?: string; filters?: any; defaultPath?: string }) => {
  const mode = opts?.mode || 'openFile';
  const title = opts?.title || '请选择';
  const defaultPath = opts?.defaultPath || undefined;
  const filters = Array.isArray(opts?.filters) && opts!.filters.length ? opts!.filters : undefined;
  if (mode === 'openFolder') {
    const res = await dialog.showOpenDialog(mainWindow!, { title, defaultPath, properties: ['openDirectory'] });
    return { canceled: res.canceled, paths: res.filePaths || [] };
  }
  if (mode === 'saveFile') {
    const res = await dialog.showSaveDialog(mainWindow!, { title, defaultPath, filters });
    return { canceled: res.canceled, paths: res.filePath ? [res.filePath] : [] };
  }
  const res = await dialog.showOpenDialog(mainWindow!, {
    title, defaultPath, filters,
    properties: mode === 'openFiles' ? ['openFile', 'multiSelections'] : ['openFile'],
  });
  return { canceled: res.canceled, paths: res.filePaths || [] };
});

// ==================== 文件操作组件（复制/移动/删除/文件夹/列表/路径） ====================

ipcMain.handle('fs:exists', async (_, target: string) => {
  try {
    const st = await fs.promises.stat(target);
    return { exists: true, isFile: st.isFile(), isDir: st.isDirectory(), size: st.size, mtime: st.mtime.toISOString() };
  } catch {
    return { exists: false, isFile: false, isDir: false, size: 0, mtime: '' };
  }
});

ipcMain.handle('fs:copy', async (_, source: string, target: string, overwrite = true) => {
  try {
    if (!fs.existsSync(source)) return { success: false, error: `源不存在: ${source}` };
    if (fs.existsSync(target) && !overwrite) return { success: false, error: `目标已存在: ${target}` };
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    if (fs.statSync(source).isDirectory()) await fs.promises.cp(source, target, { recursive: true, force: !!overwrite });
    else await fs.promises.copyFile(source, target);
    return { success: true, path: target };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('fs:move', async (_, source: string, target: string, overwrite = true) => {
  try {
    if (!fs.existsSync(source)) return { success: false, error: `源不存在: ${source}` };
    if (fs.existsSync(target)) {
      if (!overwrite) return { success: false, error: `目标已存在: ${target}` };
      // 同盘下 Node 的 rename 不能直接覆盖目录，先删掉旧目标（影刀同款语义：覆盖）
      await fs.promises.rm(target, { recursive: true, force: true });
    }
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    try {
      await fs.promises.rename(source, target);
    } catch {
      // 跨盘 rename 会失败：退化成复制 + 删除
      if (fs.statSync(source).isDirectory()) await fs.promises.cp(source, target, { recursive: true, force: true });
      else await fs.promises.copyFile(source, target);
      await fs.promises.rm(source, { recursive: true, force: true });
    }
    return { success: true, path: target };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('fs:delete', async (_, target: string, useTrash = false) => {
  try {
    if (!fs.existsSync(target)) return { success: false, error: `不存在: ${target}`, missing: true };
    const isDir = fs.statSync(target).isDirectory();
    if (useTrash) {
      try {
        await shell.trashItem(target);
        return { success: true, isDir };
      } catch { /* 回收站不可用 → 直接删除 */ }
    }
    await fs.promises.rm(target, { recursive: true, force: true });
    return { success: true, isDir };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('fs:mkdir', async (_, dir: string, recursive = true) => {
  try {
    await fs.promises.mkdir(dir, { recursive: !!recursive });
    return { success: true, path: dir };
  } catch (err: any) {
    if (err.code === 'EEXIST') return { success: true, path: dir, existed: true };
    return { success: false, error: err.message };
  }
});

ipcMain.handle('fs:list', async (_, dir: string, opts?: { filter?: string; recursive?: boolean }) => {
  // 过滤规则见 electron/fs-list-filter.ts（通配符 + 扩展名简写），「批量重命名」用的是同一份
  const matched = buildNameMatcher(opts?.filter);
  const files: string[] = [];
  const dirs: string[] = [];
  const walk = async (current: string, depth: number) => {
    let entries: any[] = [];
    try { entries = await fs.promises.readdir(current, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(current, e.name);
      if (e.isDirectory()) {
        dirs.push(full);
        if (opts?.recursive && depth < 12) await walk(full, depth + 1);
      } else if (matched(e.name)) {
        files.push(full);
      }
    }
  };
  if (!fs.existsSync(dir)) return { success: false, files: [], dirs: [], error: `目录不存在: ${dir}` };
  await walk(dir, 0);
  return { success: true, files, dirs };
});

ipcMain.handle('fs:path', async (_, operation: string, path1: string, path2?: string) => {
  const a = String(path1 ?? '');
  const b = String(path2 ?? '');
  try {
    switch (operation) {
      case 'join': return { result: path.join(a, b) };
      case 'dirname': return { result: path.dirname(a) };
      case 'basename': return { result: path.basename(a) };
      case 'extname': return { result: path.extname(a) };
      case 'absolute': return { result: path.resolve(a) };
      case 'relative': return { result: path.relative(a, b) };
      case 'normalize': return { result: path.normalize(a) };
      default: return { result: a, error: `未知路径操作: ${operation}` };
    }
  } catch (err: any) {
    return { result: a, error: err.message };
  }
});

// File IO IPC (for file executors)
ipcMain.handle('file-read', async (_, filePath: string, encoding?: string) => {
  const enc = String(encoding || 'utf-8').toLowerCase();
  if (enc === 'base64') return await fs.promises.readFile(filePath, 'base64');
  if (['gbk', 'gb2312', 'gb18030'].includes(enc)) {
    const buf = await fs.promises.readFile(filePath);
    try {
      return new TextDecoder('gbk').decode(buf);
    } catch {
      return buf.toString('utf-8');
    }
  }
  return await fs.promises.readFile(filePath, enc as BufferEncoding);
});

ipcMain.handle('file-write', async (_, filePath: string, content: string, opts?: { encoding?: string; mode?: 'overwrite' | 'append' }) => {
  const encoding = String(opts?.encoding || 'utf-8').toLowerCase() as BufferEncoding;
  const flag = opts?.mode === 'append' ? 'a' : 'w';
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true }).catch(() => {});
  await fs.promises.writeFile(filePath, content ?? '', { encoding, flag });
  return { success: true, bytes: Buffer.byteLength(content ?? '', encoding === 'base64' ? 'base64' : 'utf-8') };
});

// ---------- 桌面自动化（通过 PowerShell，无需额外依赖） ----------

function runPowerShell(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(systemExe('powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script],
      (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

// ---------- 进程管理（启动程序 / 结束进程 / 进程列表） ----------

function registerProcessIPC() {
  ipcMain.handle('process:start', async (_, opts: any) => {
    const script = buildStartProcessScript({
      filePath: opts?.filePath,
      args: opts?.args,
      workDir: opts?.workDir,
      waitForExit: opts?.waitForExit === true,
      windowStyle: opts?.windowStyle,
    });
    const out = await runPowerShell(script);
    const pid = /PID:(\d+)/.exec(String(out) || '');
    const exitCode = /EXIT:(-?\d+)/.exec(String(out) || '');
    return { success: true, pid: pid ? Number(pid[1]) : null, exitCode: exitCode ? Number(exitCode[1]) : undefined };
  });

  ipcMain.handle('process:kill', async (_, target: string) => {
    const out = await runPowerShell(buildKillProcessScript(target));
    try {
      const r = JSON.parse(String(out).trim().split(/\r?\n/).filter(Boolean).pop() || '{}');
      return { success: Number(r.killed) > 0, killed: Number(r.killed) || 0, target };
    } catch {
      return { success: false, killed: 0, target };
    }
  });

  ipcMain.handle('process:list', async (_, nameFilter?: string) => {
    const out = await runPowerShell(buildListProcessScript(nameFilter));
    try {
      let list = JSON.parse(String(out).trim());
      if (!Array.isArray(list)) list = [list]; // 只有一条时 PowerShell 输出的是对象不是数组
      return { success: true, processes: list.filter((p: any) => p && p.ProcessName) };
    } catch {
      return { success: false, processes: [] };
    }
  });
}

// ---------- 失败自动截图（排障留证：流程报错时把当前屏幕截下来） ----------

/** 失败截图保存目录：<用户数据>/error-screenshots/ */
export function errorScreenshotDir(): string {
  return path.join(app.getPath('userData'), 'error-screenshots');
}

/**
 * 失败时自动截**全屏**存档（被自动化的浏览器/程序往往不在本应用窗口里，只截自己没有排障价值）。
 * 文件名带时间戳与节点标签；失败本身不能再抛（不能因为排障动作让错误信息变味）。
 */
export async function captureErrorScreenshot(nodeLabel: string): Promise<string | null> {
  try {
    const primary = screen.getPrimaryDisplay();
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: primary.size.width, height: primary.size.height },
    });
    const src = sources.find(s => s.display_id === String(primary.id)) || sources[0];
    if (!src || src.thumbnail.isEmpty()) return null;
    const dir = errorScreenshotDir();
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
    const safeLabel = String(nodeLabel || '节点').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);
    const file = path.join(dir, `err_${stamp}_${safeLabel}.png`);
    fs.writeFileSync(file, src.thumbnail.toPNG());
    return file;
  } catch {
    return null;
  }
}

ipcMain.handle('flow:error-screenshot', async (_, nodeLabel?: string) => captureErrorScreenshot(nodeLabel || ''));
ipcMain.handle('flow:open-error-screenshots', () => {
  try { fs.mkdirSync(errorScreenshotDir(), { recursive: true }); shell.openPath(errorScreenshotDir()); } catch { /* 打不开就算了 */ }
  return { success: true };
});


// 转义 SendKeys 特殊字符
function escapeSendKeys(text: string): Promise<string> | string {
  return String(text ?? '').replace(/([+^%~(){}[\]])/g, '{$1}').replace(/'/g, "''");
}

// 'ctrl+shift+s' → '^+s'；命名键转 SendKeys 记号
function hotkeyToSendKeys(keys: string): string {
  let mods = '';
  let key = '';
  for (const part of String(keys || '').split('+')) {
    const p = part.trim().toLowerCase();
    if (p === 'ctrl' || p === 'control') mods += '^';
    else if (p === 'alt') mods += '%';
    else if (p === 'shift') mods += '+';
    else if (p === 'win' || p === 'meta' || p === 'cmd') { /* SendKeys 不支持 Win 键 */ }
    else key = p;
  }
  if (!key) return mods;
  const named: Record<string, string> = {
    enter: '{ENTER}', tab: '{TAB}', esc: '{ESC}', escape: '{ESC}',
    backspace: '{BS}', delete: '{DEL}', del: '{DEL}', insert: '{INS}', ins: '{INS}',
    home: '{HOME}', end: '{END}', pageup: '{PGUP}', pagedown: '{PGDN}',
    up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}', space: ' ',
  };
  if (named[key]) return mods + named[key];
  if (/^f([1-9]|1[0-2])$/.test(key)) return mods + '{' + key.toUpperCase() + '}';
  return mods + key.toUpperCase();
}

/** 当前光标位置（平滑移动用） */
async function getCursorPos(): Promise<{ x: number; y: number } | null> {
  try {
    const out = await runPowerShell(buildCursorPosScript());
    const [x, y] = String(out).trim().split(',').map(Number);
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  } catch { /* ignore */ }
  return null;
}

ipcMain.handle('desktop:click', async (_, opts: { x: number; y: number; button?: string; clickType?: string; clickCount?: number; duration?: number }) => {
  // 平滑移动需要知道起点，先问一下当前光标位置
  const from = Number(opts?.duration) > 0 ? await getCursorPos() : null;
  await runPowerShell(buildClickScript({ ...opts, from }));
  return { success: true };
});

// 鼠标滚轮（direction: down/up 纵向，right/left 横向；x/y 为滚轮位置）
ipcMain.handle('desktop:scroll', async (_, opts: { x?: number; y?: number; direction?: string; amount?: number }) => {
  await runPowerShell(buildScrollScript(opts || {}));
  return { success: true };
});

// 窗口操作：windowTitle 为空时操作本应用窗口；填写后在系统窗口里按标题模糊匹配
ipcMain.handle('desktop:window', async (_, opts: { action?: string; title?: string }) => {
  const action = String(opts?.action || 'maximize').toLowerCase();
  const title = String(opts?.title || '').trim();

  if (!title) {
    if (!mainWindow || mainWindow.isDestroyed()) return { success: false, error: '主窗口不可用' };
    if (action === 'minimize') mainWindow.minimize();
    else if (action === 'maximize') mainWindow.maximize();
    else if (action === 'restore') { if (mainWindow.isMaximized()) mainWindow.unmaximize(); mainWindow.show(); }
    else if (action === 'close') mainWindow.close();
    else if (action === 'activate') { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
    return { success: true, target: '本应用窗口' };
  }

  try {
    const out = await runPowerShell(buildWindowScript(action, title));
    const parsed = parseWindowResult(out);
    if (parsed.error === 'not-found') return { success: false, error: `未找到标题包含「${title}」的窗口` };
    if (parsed.error) return { success: false, error: `窗口操作失败: ${action}` };
    return { success: true, target: title };
  } catch (err: any) {
    return { success: false, error: `窗口操作失败: ${err.message}` };
  }
});

ipcMain.handle('desktop:keys', async (_, text: string) => {
  const escaped = escapeSendKeys(text);
  const script = `$s = New-Object -ComObject WScript.Shell; $s.SendKeys('${escaped}')`;
  await runPowerShell(script);
  return { success: true };
});

ipcMain.handle('desktop:hotkey', async (_, keys: string) => {
  const combo = hotkeyToSendKeys(keys);
  if (!combo) return { success: false, error: '无法识别的快捷键: ' + keys };
  const script = `$s = New-Object -ComObject WScript.Shell; $s.SendKeys('${combo.replace(/'/g, "''")}')`;
  await runPowerShell(script);
  return { success: true };
});

ipcMain.handle('desktop:screenshot', async () => {
  const primary = screen.getPrimaryDisplay();
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: primary.size.width, height: primary.size.height },
  });
  const src = sources.find(s => s.display_id === String(primary.id)) || sources[0];
  if (!src) return { success: false };
  return { success: true, dataUrl: `data:image/png;base64,${src.thumbnail.toPNG().toString('base64')}` };
});

// Workflow execution IPC
ipcMain.handle('workflow-run', async (_, workflowData) => {
  console.log('Running workflow:', workflowData.name);
  return { success: true, message: 'Workflow execution started' };
});

ipcMain.handle('workflow-stop', async () => {
  return { success: true, message: 'Workflow stopped' };
});
