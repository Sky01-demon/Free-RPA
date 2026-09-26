/**
 * 「机器人」：把一条流程变成可以直接运行的程序。
 *
 * 两个方向，一份所有权（都在本文件）：
 *
 * 1) 运行：启动时若处于「机器人模式」——命令行 `--run-robot <文件>`，或 exe 同级目录下有
 *    robot.json（导出的产物就是这样）——就只开一个运行器窗口（渲染端 ?autorun=1），
 *    跑完写好退出码与 robot.log，不启动编辑器、定时任务与插件拾取服务。
 *
 * 2) 导出：把当前安装目录复制成一个便携文件夹（同盘用硬链接，几乎瞬间完成），把 exe
 *    改名成机器人名，并写入 robot.json。整个文件夹可以拷走，双击那个 exe 就是运行这条流程。
 */
import { app, BrowserWindow } from 'electron';
import * as fs from 'fs';
import * as path from 'path';

export const ROBOT_FILE_NAME = 'robot.json';
export const ROBOT_LOG_NAME = 'robot.log';
export const ROBOT_FORMAT = 'free-rpa-robot';

export interface RobotBundle {
  format: string;
  version: number;
  name: string;
  exportedAt: string;
  workflow: any;
}

export interface CopyPlanEntry {
  from: string;
  to: string;
  rel: string;
}

export interface PortableRobotResult {
  ok: boolean;
  canceled?: boolean;
  error?: string;
  outDir?: string;
  exePath?: string;
  files?: number;
  bytes?: number;
  hardlinked?: number;
}

/**
 * 真实文件系统：Electron 给默认 fs 打了 asar 补丁，copyFileSync 会把「以 .asar 结尾的源文件」
 * 当成 asar 包内路径去解析 —— 跨盘导出时兜底复制 app.asar 就会 ENOENT。所以从安装目录
 * 拷出真实文件一律走 original-fs（Electron 自带的未打补丁 fs）；Node/测试环境没有它，退回默认 fs。
 */
let _originalFs: typeof import('fs') | null = null;
function originalFs(): typeof import('fs') {
  if (!_originalFs) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      _originalFs = require('original-fs');
    } catch {
      _originalFs = fs;
    }
  }
  return _originalFs!;
}

/** 需要跳过的文件：卸载程序、备份、日志、以及自测打包产物 */
function shouldSkip(name: string): boolean {
  if (/^Uninstall .*\.exe$/i.test(name)) return true;
  if (/\.bak($|[-_.])/i.test(name)) return true;
  if (/\.log$/i.test(name)) return true;
  if (name === '.selftest-bundle.cjs' || name === '.selftest-bundle.mjs') return true;
  return false;
}

function walkFiles(dir: string, skipDir: string | null, out: string[], depth = 0): void {
  if (depth > 12) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (skipDir && path.resolve(full) === path.resolve(skipDir)) continue;
    // asar 是单文件不是目录：万一出现在源目录里（如自定义发行版），别把它当目录递归，直接当文件拷
    if (/\.asar$/i.test(entry.name)) {
      if (entry.isFile()) out.push(full);
      continue;
    }
    if (entry.isDirectory()) walkFiles(full, skipDir, out, depth + 1);
    else if (entry.isFile() && !shouldSkip(entry.name)) out.push(full);
  }
}

/**
 * 便携导出的复制计划（纯函数，可无 GUI 自测）：源目录 → 目标目录的逐文件映射；
 * exe 从 `Free-RPA.exe` 改名成 `<机器人名>.exe`，其余保持相对路径。
 */
export function planPortableCopy(srcDir: string, targetDir: string, exeName = 'Free-RPA.exe'): CopyPlanEntry[] {
  const files: string[] = [];
  walkFiles(srcDir, targetDir, files);
  const plan: CopyPlanEntry[] = [];
  for (const from of files) {
    const rel = path.relative(srcDir, from);
    const renamed = path.basename(rel) === exeName ? `${path.basename(targetDir)}.exe` : rel;
    plan.push({ from, to: path.join(targetDir, renamed), rel: renamed });
  }
  return plan;
}

/** 执行复制计划：优先硬链接（同盘瞬间完成、不额外占空间），跨盘/失败则用 original-fs 真复制（绕开 asar 补丁，见 originalFs 注释） */
export function executePortableCopy(plan: CopyPlanEntry[]): { files: number; bytes: number; hardlinked: number } {
  const raw = originalFs();
  let bytes = 0;
  let hardlinked = 0;
  for (const entry of plan) {
    raw.mkdirSync(path.dirname(entry.to), { recursive: true });
    try {
      raw.linkSync(entry.from, entry.to);
      hardlinked++;
    } catch {
      // 跨盘（EXDEV）等场景硬链接必失败，走真复制兜底
      raw.copyFileSync(entry.from, entry.to);
    }
    try {
      bytes += fs.statSync(entry.from).size;
    } catch { /* 统计失败不影响导出 */ }
  }
  return { files: plan.length, bytes, hardlinked };
}

/** 机器人名 → 可用的文件夹/文件名词干（去掉 Windows 非法字符，避免空名） */
export function safeRobotName(raw: unknown): string {
  const cleaned = String(raw ?? '').replace(/[\\/:*?"<>|]/g, '_').replace(/[\r\n\t]/g, ' ').trim();
  return cleaned.replace(/[. ]+$/, '').slice(0, 60) || '我的机器人';
}

/** 机器人文件（导出格式）或流程文件（编辑器保存的 .rpa/.json）→ 统一的运行输入 */
export function normalizeRobotBundle(raw: string): { name: string; workflow: any } {
  let json: any;
  try {
    json = JSON.parse(raw);
  } catch (err: any) {
    throw new Error(`机器人文件不是合法的 JSON：${err.message}`);
  }
  if (json && json.format === ROBOT_FORMAT && json.workflow) {
    return { name: String(json.name || '我的机器人'), workflow: json.workflow };
  }
  if (!json || !Array.isArray(json.nodes)) {
    throw new Error('文件里没有流程节点（既不是导出的机器人文件，也不是流程文件）');
  }
  return { name: String(json.name || '我的机器人'), workflow: json };
}

/**
 * 解析启动参数，判断是不是机器人模式：
 * - `--run-robot <文件>`（命令行/计划任务用，跑完自动退出）
 * - exe 同级目录下存在 robot.json（双击导出产物用，跑完保留窗口看结果）
 */
export function resolveRobotFile(argv: string[], exeDir: string, fileExists: (p: string) => boolean): { file: string; autoClose: boolean } | null {
  const idx = argv.findIndex((a) => a === '--run-robot' || a === '--robot');
  if (idx >= 0 && argv[idx + 1]) {
    return { file: path.resolve(argv[idx + 1]), autoClose: true };
  }
  const beside = path.join(exeDir, ROBOT_FILE_NAME);
  if (fileExists(beside)) return { file: beside, autoClose: false };
  return null;
}

/**
 * 导出便携机器人：把当前安装目录复制成 <parentDir>/<名称>/，写入 robot.json 并把
 * exe 改名成 <名称>.exe。同盘用硬链接，所以“复制 360MB”通常是瞬间完成的。
 */
export function buildPortableRobot(opts: {
  srcDir: string;
  parentDir: string;
  name: string;
  workflow: any;
  /** 源程序文件名（默认取当前进程的 exe）；显式传入才能无 GUI 自测 */
  exeName?: string;
}): PortableRobotResult {
  const name = safeRobotName(opts.name);
  const outDir = path.join(opts.parentDir, name);
  if (fs.existsSync(outDir)) {
    return { ok: false, error: `目标已存在：${outDir}\n换个名字，或先把那个文件夹删掉。` };
  }
  if (!fs.existsSync(path.join(opts.srcDir, 'resources', 'app.asar'))) {
    return { ok: false, error: '当前不是打包版程序，导出不了便携运行器（请在安装好的 Free-RPA.exe 里用这个功能）' };
  }
  const exeName = opts.exeName || path.basename(app.getPath('exe'));
  const plan = planPortableCopy(opts.srcDir, outDir, exeName);
  if (!plan.length) return { ok: false, error: `没找到要复制的程序文件：${opts.srcDir}` };

  const stats = executePortableCopy(plan);
  const bundle: RobotBundle = {
    format: ROBOT_FORMAT,
    version: 1,
    name,
    exportedAt: new Date().toISOString(),
    workflow: opts.workflow,
  };
  fs.writeFileSync(path.join(outDir, ROBOT_FILE_NAME), JSON.stringify(bundle, null, 2), 'utf-8');

  const exePath = path.join(outDir, `${name}.exe`);
  if (!fs.existsSync(exePath)) {
    return { ok: false, error: `导出后没找到运行程序：${exePath}`, outDir };
  }
  return { ok: true, outDir, exePath, files: stats.files + 1, bytes: stats.bytes, hardlinked: stats.hardlinked };
}

// ==================== 运行会话（主进程侧） ====================

export interface RunnerPayload {
  kind: 'robot';
  title: string;
  workflowJson: string;
  autoClose: boolean;
  /** 主程序的版本号（排查问题时先看日志第一行就够） */
  appVersion: string;
}

export class RobotSession {
  readonly file: string;
  readonly name: string;
  readonly autoClose: boolean;
  private workflowJson: string;
  private win: BrowserWindow | null = null;
  private finished = false;
  private logLines: string[] = [];

  constructor(file: string, opts: { autoClose: boolean }) {
    const raw = fs.readFileSync(file, 'utf-8');
    const parsed = normalizeRobotBundle(raw);
    this.file = file;
    this.name = parsed.name;
    this.workflowJson = JSON.stringify(parsed.workflow, null, 2);
    this.autoClose = opts.autoClose;
  }

  private get logPath(): string {
    return path.join(path.dirname(this.file), ROBOT_LOG_NAME);
  }

  get window(): BrowserWindow | null {
    return this.win;
  }

  payload(): RunnerPayload {
    return { kind: 'robot', title: this.name, workflowJson: this.workflowJson, autoClose: this.autoClose, appVersion: app.getVersion() };
  }

  /** 启动登记：robot.log 第一行就写清「哪个版本、跑的是哪个机器人」 */
  startLog(): void {
    this.appendLog(`[info] Free-RPA v${app.getVersion()} 机器人「${this.name}」开始运行`);
  }

  appendLog(line: string): void {
    this.logLines.push(line);
    if (this.logLines.length > 4000) this.logLines = this.logLines.slice(-2000);
    try {
      fs.appendFileSync(this.logPath, `${new Date().toISOString()} ${line}\n`, 'utf-8');
    } catch { /* 目录不可写就不落盘，不影响运行 */ }
  }

  async open(): Promise<void> {
    this.win = new BrowserWindow({
      width: 960,
      height: 680,
      title: `Free-RPA 机器人 - ${this.name}`,
      backgroundColor: '#1e1e1e',
      icon: path.join(__dirname, '../public/icon.ico'),
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    this.win.on('closed', () => {
      this.win = null;
      // 用户手动关掉窗口时给一个明确的退出码（还没跑完就关 = 中断）
      if (!this.finished) app.exit(2);
    });
    if (process.env.NODE_ENV === 'development' || process.env.VITE_DEV_SERVER_URL) {
      const base = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
      await this.win.loadURL(`${base}?autorun=1&robot=1`);
    } else {
      await this.win.loadFile(path.join(__dirname, '../dist/index.html'), { query: { autorun: '1', robot: '1' } });
    }
  }

  /** 运行结束：写日志、置退出码；命令行模式直接退出，双击模式留着窗口给用户看结果 */
  finish(success: boolean, message: string): void {
    if (this.finished) return;
    this.finished = true;
    this.appendLog(`${success ? '[成功]' : '[失败]'} ${message}`);
    if (this.autoClose) {
      setTimeout(() => app.exit(success ? 0 : 1), 200);
    } else if (this.win && !this.win.isDestroyed()) {
      this.win.setTitle(`Free-RPA 机器人 - ${this.name}（${success ? '运行成功' : '运行失败'}）`);
    }
  }
}
