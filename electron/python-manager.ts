/**
 * Python 支持（主进程）：探测解释器 / 运行脚本或内联代码 / 调自定义模块 / 装包。
 *
 * 为什么放主进程：渲染进程（contextIsolation）拿不到 Node 能力，执行器只能经
 * preload 暴露的 electronAPI.python.* 调用；真正起 python.exe、收 stdout/stderr/退出码
 * 都在这里做，渲染进程只负责把面板字段翻译成参数。
 *
 * 自定义模块目录：<userData>/python-modules（用到时才创建）。它总被塞进 PYTHONPATH，
 * 所以往里面丢一个 mylib.py，任何 Python 组件里 `import mylib` 都能直接用。
 */
import { app, ipcMain, shell } from 'electron';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface PythonInterpreterInfo {
  ok: boolean;
  /** 启动用的可执行文件绝对路径（py 启动器时是 py.exe） */
  exePath: string;
  /** 启动参数前缀：py 启动器要带 -3 */
  prefixArgs: string[];
  /** 版本号，例如 3.12.1 */
  version: string;
  /** 真实解释器 python.exe（py 启动器通过 sys.executable 解析出来） */
  realPath: string;
  /** 给人看的命令，例如 "py -3" */
  label: string;
  error?: string;
}

export interface ProcessResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  timedOut: boolean;
  durationMs: number;
  error?: string;
}

// ==================== 纯函数（自测直接覆盖） ====================

/** 「py -3 --version」这类输出 → 版本号（拿不到返回空串） */
export function parsePythonVersion(output: string): string {
  const m = /Python\s+(\d+\.\d+(?:\.\d+)?)/i.exec(String(output || ''));
  return m ? m[1] : '';
}

/**
 * 面板上的「命令行参数」→ 参数数组。
 * 支持三种写法：JSON 数组 ["a","b"]、空格/换行分隔、带引号的参数 "C:\我的 目录\a.txt"。
 */
export function splitPythonArgs(raw: any): string[] {
  if (Array.isArray(raw)) return raw.map((x) => String(x)).filter((s) => s.length > 0);
  const text = String(raw ?? '').trim();
  if (!text) return [];
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return parsed.map((x) => (typeof x === 'string' ? x : JSON.stringify(x)));
      }
    } catch { /* 不是合法 JSON，按分隔符拆 */ }
  }
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const v = m[1] ?? m[2] ?? m[3];
    if (v) out.push(v);
  }
  return out;
}

/** 面板上的「模块目录」（一行一个 / 逗号 / 分号分隔）→ 目录数组 */
export function splitModuleDirs(raw: any): string[] {
  const list = Array.isArray(raw) ? raw.map((x) => String(x)) : String(raw ?? '').split(/[\r\n;,]+/);
  return list.map((s) => s.trim().replace(/^"|"$/g, '')).filter((s) => s.length > 0);
}

/** pip install 的命令行参数（渲染层只传结构化选项，拼参数这件事集中在主进程） */
export function buildPipInstallArgs(opts: {
  packages?: string[];
  requirements?: string;
  upgrade?: boolean;
  userSite?: boolean;
  mirrorUrl?: string;
}): string[] {
  const args = ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input'];
  if (opts.upgrade) args.push('--upgrade');
  if (opts.userSite) args.push('--user');
  const mirror = String(opts.mirrorUrl || '').trim();
  if (mirror) args.push('-i', mirror);
  const requirements = String(opts.requirements || '').trim();
  if (requirements) args.push('-r', requirements);
  for (const pkg of opts.packages || []) {
    const name = String(pkg).trim();
    if (name) args.push(name);
  }
  return args;
}

/** pip uninstall 的命令行参数 */
export function buildPipUninstallArgs(opts: { packages?: string[]; requirements?: string }): string[] {
  const args = ['-m', 'pip', 'uninstall', '-y', '--disable-pip-version-check'];
  const requirements = String(opts.requirements || '').trim();
  if (requirements) args.push('-r', requirements);
  for (const pkg of opts.packages || []) {
    const name = String(pkg).trim();
    if (name) args.push(name);
  }
  return args;
}

/** pip 输出里「Successfully installed a-1.0 b-2.0」的包列表；顺带数一下「已满足」条数 */
export function parsePipInstalled(output: string): { installed: string[]; alreadySatisfied: number } {
  const text = String(output || '');
  const installed: string[] = [];
  const line = /Successfully installed ([^\r\n]+)/i.exec(text);
  if (line) {
    for (const token of line[1].split(/\s+/)) {
      const t = token.trim();
      if (t && !installed.includes(t)) installed.push(t);
    }
  }
  const alreadySatisfied = (text.match(/Requirement already satisfied/gi) || []).length;
  return { installed, alreadySatisfied };
}

/** pip list 输出 → 包列表（优先 JSON，老版本 pip 退回 freeze 文本） */
export function parsePipListOutput(output: string): { name: string; version: string }[] {
  const text = String(output || '').trim();
  if (!text) return [];
  if (text.startsWith('[') || text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.packages) ? parsed.packages : [];
      return rows
        .map((r: any) => ({ name: String(r?.name ?? '').trim(), version: String(r?.version ?? '').trim() }))
        .filter((r: { name: string }) => r.name.length > 0);
    } catch { /* 落到文本解析 */ }
  }
  const out: { name: string; version: string }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = /^([^\s=]+)==(.+)$/.exec(raw.trim());
    if (m) out.push({ name: m[1], version: m[2] });
  }
  return out;
}

/** pip 是否真的装成功：退出码 0（老 pip 可能把冲突写成警告） */
export function pipSucceeded(exitCode: number, output: string): boolean {
  const text = String(output || '');
  if (exitCode !== 0) return false;
  return !/ERROR: (Could not|Cannot|No matching distribution|Failed)/i.test(text);
}

/** 自定义模块目录（<userData>/python-modules），存在与否都返回路径 */
export function pythonModulesDir(): string {
  try {
    return path.join(app.getPath('userData'), 'python-modules');
  } catch {
    return path.join(os.homedir() || os.tmpdir(), '.free-rpa', 'python-modules');
  }
}

/** 自定义模块目录：确保存在（用户丢 .py 进去就能 import） */
export function ensurePythonModulesDir(): string {
  const dir = pythonModulesDir();
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* 建不出来也不阻断 */ }
  return dir;
}

// ==================== 解释器探测 ====================

/** PATH 里找可执行文件；跳过 WindowsApps（那是应用商店别名，跑它会弹商店） */
export function pathCandidates(exeName: string, pathValue = process.env.PATH || ''): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of String(pathValue).split(path.delimiter)) {
    const dir = raw.trim().replace(/^"|"$/g, '');
    if (!dir || /windowsapps/i.test(dir)) continue;
    for (const ext of ['.exe', '.EXE']) {
      const full = path.join(dir, exeName + ext);
      const key = full.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (fs.existsSync(full)) out.push(full);
    }
  }
  return out;
}

/** 常见安装目录（PATH 里没加 Python 时也能找到） */
export function knownPythonInstalls(): string[] {
  const roots: string[] = [];
  const local = process.env.LOCALAPPDATA || '';
  const profile = process.env.USERPROFILE || '';
  if (local) roots.push(path.join(local, 'Programs', 'Python'));
  for (const pf of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
    if (pf) roots.push(path.join(pf, 'Python'));
  }
  roots.push('C:\\');
  roots.push('D:\\');
  const found: { exe: string; ver: number[] }[] = [];
  for (const root of roots) {
    let entries: string[] = [];
    try { entries = fs.readdirSync(root); } catch { continue; }
    for (const name of entries) {
      const m = /^Python(\d)(\d*)$/i.exec(name);
      if (!m) continue;
      const exe = path.join(root, name, 'python.exe');
      if (fs.existsSync(exe)) found.push({ exe, ver: [Number(m[1]), Number(m[2] || 0)] });
    }
  }
  found.sort((a, b) => (b.ver[0] - a.ver[0]) || (b.ver[1] - a.ver[1]));
  return found.map((f) => f.exe);
}

/** 候选解释器（按优先级）：py 启动器 → PATH 里的 python → 常见安装目录 */
export function interpreterCandidates(): { exePath: string; prefixArgs: string[]; label: string }[] {
  const list: { exePath: string; prefixArgs: string[]; label: string }[] = [];
  for (const exe of pathCandidates('py')) list.push({ exePath: exe, prefixArgs: ['-3'], label: 'py -3' });
  for (const exe of pathCandidates('python')) list.push({ exePath: exe, prefixArgs: [], label: 'python' });
  for (const exe of pathCandidates('python3')) list.push({ exePath: exe, prefixArgs: [], label: 'python3' });
  for (const exe of knownPythonInstalls()) list.push({ exePath: exe, prefixArgs: [], label: exe });
  return list;
}

/** 跑一个子进程，收 stdout/stderr/退出码（超时会整棵进程树干掉） */
export function runProcess(
  exe: string,
  args: string[],
  opts: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number; stdin?: string } = {},
): Promise<ProcessResult> {
  return new Promise((resolve) => {
    const started = Date.now();
    const timeoutMs = Math.max(0, Number(opts.timeoutMs || 0));
    let settled = false;
    let timedOut = false;
    let stdout = '';
    let stderr = '';
    let outTruncated = false;
    let errTruncated = false;
    const TRUNC_NOTE = '\n[Free-RPA] 输出超过 16MB，已截断（只保留前 16MB）';
    const finish = (r: Omit<ProcessResult, 'durationMs'>) => {
      if (settled) return;
      settled = true;
      resolve({
        ...r,
        // 截断要如实写在输出里，别让调用方以为拿到的是全部
        stdout: outTruncated ? r.stdout + TRUNC_NOTE : r.stdout,
        stderr: errTruncated ? r.stderr + TRUNC_NOTE : r.stderr,
        durationMs: Date.now() - started,
      });
    };

    let child: any;
    try {
      child = spawn(exe, args, {
        cwd: opts.cwd && fs.existsSync(opts.cwd) ? opts.cwd : undefined,
        env: opts.env || process.env,
        windowsHide: true,
        stdio: [opts.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      });
    } catch (err: any) {
      finish({ stdout: '', stderr: String(err?.message || err), exitCode: -1, timedOut: false, error: String(err?.message || err) });
      return;
    }

    const limit = 16 * 1024 * 1024;
    // setEncoding 内部走 StringDecoder：多字节汉字被管道切成两半时也不会解成乱码
    // （每个 chunk 各自 Buffer.toString('utf-8') 就会）
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    // 截断要切得刚刚好：超过 limit 的部分直接丢掉（不能多留一个 chunk）
    child.stdout?.on('data', (d: string) => {
      if (stdout.length >= limit) { outTruncated = true; return; }
      stdout += d;
      if (stdout.length > limit) { stdout = stdout.slice(0, limit); outTruncated = true; }
    });
    child.stderr?.on('data', (d: string) => {
      if (stderr.length >= limit) { errTruncated = true; return; }
      stderr += d;
      if (stderr.length > limit) { stderr = stderr.slice(0, limit); errTruncated = true; }
    });
    if (opts.stdin !== undefined && child.stdin) {
      try { child.stdin.write(opts.stdin); } catch { /* ignore */ }
      try { child.stdin.end(); } catch { /* ignore */ }
    }

    let timer: NodeJS.Timeout | null = null;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        killTree(child);
      }, timeoutMs);
    }

    child.on('error', (err: any) => {
      if (timer) clearTimeout(timer);
      finish({ stdout, stderr: stderr || String(err?.message || err), exitCode: -1, timedOut, error: String(err?.message || err) });
    });
    child.on('close', (code: number | null) => {
      if (timer) clearTimeout(timer);
      finish({ stdout, stderr, exitCode: typeof code === 'number' ? code : -1, timedOut });
    });
  });
}

/** 超时/中止时把整棵进程树干掉（Windows 上 python 可能又起了子进程） */
function killTree(child: any) {
  try {
    if (process.platform === 'win32' && child?.pid) {
      const { execFile } = require('child_process');
      execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => { /* ignore */ });
    }
  } catch { /* ignore */ }
  try { child?.kill?.('SIGKILL'); } catch { /* ignore */ }
}

const detectCache = new Map<string, PythonInterpreterInfo>();

/**
 * 探测解释器。mode：auto（自动） / py / python / custom（用 customPath）。
 * 结果按 mode+customPath 缓存；refresh=true 时重新探测。
 */
export async function detectPython(mode?: string, customPath?: string, refresh = false): Promise<PythonInterpreterInfo> {
  const key = `${mode || 'auto'}|${customPath || ''}`;
  if (!refresh && detectCache.has(key)) return detectCache.get(key)!;

  const probe = async (exePath: string, prefixArgs: string[], label: string): Promise<PythonInterpreterInfo | null> => {
    const res = await runProcess(exePath, [...prefixArgs, '--version'], { timeoutMs: 8000 });
    const raw = `${res.stdout} ${res.stderr}`.trim();
    const version = parsePythonVersion(raw);
    if (!version || res.exitCode !== 0 || res.timedOut) return null;
    let realPath = exePath;
    if (prefixArgs.length) {
      const exeRes = await runProcess(exePath, [...prefixArgs, '-c', 'import sys;print(sys.executable)'], { timeoutMs: 8000 });
      const guess = (exeRes.stdout || '').trim().split(/\r?\n/).pop() || '';
      if (exeRes.exitCode === 0 && guess) realPath = guess;
    }
    return { ok: true, exePath, prefixArgs, version, realPath, label };
  };

  const wanted = String(mode || 'auto');
  if (wanted === 'custom') {
    let exe = String(customPath || '').trim().replace(/^"|"$/g, '');
    if (exe && fs.existsSync(exe) && fs.statSync(exe).isDirectory()) exe = path.join(exe, 'python.exe');
    const info = exe && fs.existsSync(exe)
      ? await probe(exe, [], exe)
      : null;
    const result: PythonInterpreterInfo = info || {
      ok: false, exePath: '', prefixArgs: [], version: '', realPath: '', label: '',
      error: exe ? `自定义解释器不可用：${exe}（文件不存在或不是 Python）` : '未填写自定义解释器路径',
    };
    detectCache.set(key, result);
    return result;
  }

  const candidates = wanted === 'py'
    ? pathCandidates('py').map((exe) => ({ exePath: exe, prefixArgs: ['-3'], label: 'py -3' }))
    : wanted === 'python'
      ? [...pathCandidates('python'), ...pathCandidates('python3'), ...knownPythonInstalls()].map((exe) => ({ exePath: exe, prefixArgs: [], label: exe }))
      : interpreterCandidates();

  for (const cand of candidates) {
    const info = await probe(cand.exePath, cand.prefixArgs, cand.label);
    if (info) {
      detectCache.set(key, info);
      return info;
    }
  }
  const result: PythonInterpreterInfo = {
    ok: false, exePath: '', prefixArgs: [], version: '', realPath: '', label: '',
    error: '未在本机找到 Python 解释器（可在面板里填「自定义解释器路径」，或先安装 Python 3 并勾选 Add to PATH）',
  };
  detectCache.set(key, result);
  return result;
}

// ==================== 运行 / 装包 ====================

export interface PythonRunRequest {
  interpreter?: string;
  interpreterPath?: string;
  source?: 'script' | 'code';
  scriptPath?: string;
  code?: string;
  args?: string[] | string;
  workDir?: string;
  moduleDirs?: string[] | string;
  /** 从标准输入喂给脚本的内容（「调用自定义模块」靠它把 JSON 参数传进去） */
  stdin?: string;
  /** <=0 表示不限时；未填 = 300 秒 */
  timeoutSec?: number;
  /** 是否每次都重新探测解释器 */
  refreshInterpreter?: boolean;
}

function buildPythonEnv(extraDirs: string[]): NodeJS.ProcessEnv {
  const dirs = extraDirs.filter((d) => d && fs.existsSync(d));
  const inherited = String(process.env.PYTHONPATH || '').split(path.delimiter).filter(Boolean);
  const merged: string[] = [];
  for (const d of [...dirs, ...inherited]) if (!merged.includes(d)) merged.push(d);
  return {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    PYTHONUNBUFFERED: '1',
    PYTHONPATH: merged.join(path.delimiter),
  };
}

function resolveTimeoutMs(timeoutSec: any): number {
  if (timeoutSec === undefined || timeoutSec === null || timeoutSec === '') return 300 * 1000;
  const n = Number(timeoutSec);
  if (!Number.isFinite(n)) return 300 * 1000;
  return n <= 0 ? 0 : n * 1000;
}

export async function pythonRun(req: PythonRunRequest) {
  const modulesDir = ensurePythonModulesDir();
  const interpreter = await detectPython(req.interpreter, req.interpreterPath, !!req.refreshInterpreter);
  if (!interpreter.ok) {
    return {
      ok: false, stdout: '', stderr: interpreter.error || '未找到 Python 解释器', exitCode: -1,
      timedOut: false, durationMs: 0, interpreter, modulesDir, command: '', error: interpreter.error || '未找到 Python 解释器',
    };
  }

  const args = splitPythonArgs(req.args);
  const timeoutMs = resolveTimeoutMs(req.timeoutSec);
  const moduleDirs = splitModuleDirs(req.moduleDirs);
  const workDir = String(req.workDir || '').trim().replace(/^"|"$/g, '');
  let tempFile = '';
  let scriptFile = '';

  try {
    if (req.source === 'code') {
      const dir = path.join(os.tmpdir(), 'free-rpa-python');
      fs.mkdirSync(dir, { recursive: true });
      tempFile = path.join(dir, `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.py`);
      fs.writeFileSync(tempFile, String(req.code ?? ''), 'utf-8');
      scriptFile = tempFile;
    } else {
      scriptFile = String(req.scriptPath || '').trim().replace(/^"|"$/g, '');
      if (!scriptFile) {
        const msg = '未填写 Python 脚本路径';
        return { ok: false, stdout: '', stderr: msg, exitCode: -1, timedOut: false, durationMs: 0, interpreter, modulesDir, command: '', error: msg };
      }
      if (!fs.existsSync(scriptFile)) {
        const msg = `脚本文件不存在：${scriptFile}`;
        return { ok: false, stdout: '', stderr: msg, exitCode: -1, timedOut: false, durationMs: 0, interpreter, modulesDir, command: '', error: msg };
      }
      if (fs.statSync(scriptFile).isDirectory()) {
        const msg = `脚本路径是目录而不是 .py 文件：${scriptFile}`;
        return { ok: false, stdout: '', stderr: msg, exitCode: -1, timedOut: false, durationMs: 0, interpreter, modulesDir, command: '', error: msg };
      }
    }

    // 工作目录填了就必须真的用它：不存在/不是目录时明确报错，
    // 不能静默换到脚本目录去跑（那样用户写的相对路径会落到意外的地方）
    if (workDir) {
      const bad = !fs.existsSync(workDir)
        ? `工作目录不存在：${workDir}`
        : (!fs.statSync(workDir).isDirectory() ? `工作目录不是文件夹：${workDir}` : '');
      if (bad) {
        return { ok: false, stdout: '', stderr: bad, exitCode: -1, timedOut: false, durationMs: 0, interpreter, modulesDir, command: '', error: bad };
      }
    }

    // 模块目录 + 工作目录都进 sys.path：自定义模块直接 import，不用写 sys.path.append
    const env = buildPythonEnv([modulesDir, ...moduleDirs, workDir]);
    const argv = [...interpreter.prefixArgs, scriptFile, ...args];
    const res = await runProcess(interpreter.exePath, argv, {
      cwd: workDir || path.dirname(scriptFile),
      env,
      timeoutMs,
      stdin: req.stdin,
    });
    const command = [interpreter.exePath, ...argv].join(' ');
    return {
      ...res,
      ok: res.exitCode === 0 && !res.timedOut,
      interpreter,
      modulesDir,
      command,
      scriptFile,
      error: res.timedOut ? `执行超时（${Math.round(timeoutMs / 1000)} 秒，已强制结束）` : res.error,
      stderr: res.timedOut ? `${res.stderr}\n[Free-RPA] 执行超时，进程已结束`.trim() : res.stderr,
    };
  } finally {
    if (tempFile) { try { fs.unlinkSync(tempFile); } catch { /* ignore */ } }
  }
}

export interface PythonPipRequest {
  interpreter?: string;
  interpreterPath?: string;
  /** 包名列表（渲染层已按逗号/空格/换行拆好） */
  packages?: string[];
  /** requirements.txt 路径（填了它就不用 packages） */
  requirements?: string;
  upgrade?: boolean;
  userSite?: boolean;
  mirrorUrl?: string;
  timeoutSec?: number;
}

export async function pythonPipInstall(req: PythonPipRequest) {
  const modulesDir = ensurePythonModulesDir();
  const packages = (Array.isArray(req.packages) ? req.packages : splitPythonArgs(req.packages)).map((p) => String(p).trim()).filter(Boolean);
  const requirements = String(req.requirements || '').trim();
  if (!packages.length && !requirements) {
    const msg = '没有要安装的包：请填包名（如 requests）或 requirements.txt 路径';
    return { ok: false, installed: [], alreadySatisfied: 0, output: msg, exitCode: -1, timedOut: false, interpreter: null, modulesDir, error: msg };
  }
  if (requirements && !fs.existsSync(requirements)) {
    const msg = `requirements.txt 不存在：${requirements}`;
    return { ok: false, installed: [], alreadySatisfied: 0, output: msg, exitCode: -1, timedOut: false, interpreter: null, modulesDir, error: msg };
  }

  const interpreter = await detectPython(req.interpreter, req.interpreterPath);
  if (!interpreter.ok) {
    const msg = interpreter.error || '未找到 Python 解释器';
    return { ok: false, installed: [], alreadySatisfied: 0, output: msg, exitCode: -1, timedOut: false, interpreter, modulesDir, error: msg };
  }

  const pipArgs = buildPipInstallArgs({
    packages,
    requirements,
    upgrade: !!req.upgrade,
    userSite: !!req.userSite,
    mirrorUrl: req.mirrorUrl,
  });
  const argv = [...interpreter.prefixArgs, ...pipArgs];
  const res = await runProcess(interpreter.exePath, argv, {
    env: buildPythonEnv([modulesDir]),
    timeoutMs: resolveTimeoutMs(req.timeoutSec === undefined ? 600 : req.timeoutSec),
  });
  const output = `${res.stdout}${res.stderr ? `\n${res.stderr}` : ''}`.trim();
  const parsed = parsePipInstalled(output);
  const ok = pipSucceeded(res.exitCode, output) && !res.timedOut;
  return {
    ok,
    success: ok,
    installed: parsed.installed,
    alreadySatisfied: parsed.alreadySatisfied,
    output,
    exitCode: res.exitCode,
    timedOut: res.timedOut,
    durationMs: res.durationMs,
    command: [interpreter.exePath, ...argv].join(' '),
    interpreter,
    modulesDir,
    error: res.timedOut ? '安装超时（已强制结束）' : ok ? '' : output.split(/\r?\n/).filter(Boolean).slice(-1)[0] || '安装失败',
  };
}

export async function pythonPipList(req: { interpreter?: string; interpreterPath?: string } = {}) {
  const interpreter = await detectPython(req.interpreter, req.interpreterPath);
  if (!interpreter.ok) {
    return { ok: false, packages: [], error: interpreter.error || '未找到 Python 解释器', interpreter, modulesDir: ensurePythonModulesDir() };
  }
  const modulesDir = ensurePythonModulesDir();
  const argv = [...interpreter.prefixArgs, '-m', 'pip', 'list', '--format=json', '--disable-pip-version-check'];
  let res = await runProcess(interpreter.exePath, argv, { env: buildPythonEnv([modulesDir]), timeoutMs: 120000 });
  if (res.exitCode !== 0) {
    res = await runProcess(interpreter.exePath, [...interpreter.prefixArgs, '-m', 'pip', 'list', '--format=freeze', '--disable-pip-version-check'], {
      env: buildPythonEnv([modulesDir]),
      timeoutMs: 120000,
    });
  }
  const packages = parsePipListOutput(res.stdout);
  const output = `${res.stdout}${res.stderr ? `\n${res.stderr}` : ''}`.trim();
  return { ok: res.exitCode === 0 && packages.length > 0, packages, output, interpreter, modulesDir, error: res.exitCode === 0 ? '' : output };
}

export async function pythonPipUninstall(req: { interpreter?: string; interpreterPath?: string; packages?: string[]; requirements?: string; timeoutSec?: number }) {
  const modulesDir = ensurePythonModulesDir();
  const packages = (Array.isArray(req.packages) ? req.packages : []).map((p) => String(p).trim()).filter(Boolean);
  const requirements = String(req.requirements || '').trim();
  if (!packages.length && !requirements) {
    const msg = '没有要卸载的包';
    return { ok: false, removed: [], output: msg, exitCode: -1, interpreter: null, modulesDir, error: msg };
  }

  const interpreter = await detectPython(req.interpreter, req.interpreterPath);
  if (!interpreter.ok) {
    const msg = interpreter.error || '未找到 Python 解释器';
    return { ok: false, removed: [], output: msg, exitCode: -1, interpreter, modulesDir, error: msg };
  }

  const argv = [...interpreter.prefixArgs, ...buildPipUninstallArgs({ packages, requirements })];
  const res = await runProcess(interpreter.exePath, argv, {
    env: buildPythonEnv([modulesDir]),
    timeoutMs: resolveTimeoutMs(req.timeoutSec === undefined ? 300 : req.timeoutSec),
  });
  const output = `${res.stdout}${res.stderr ? `\n${res.stderr}` : ''}`.trim();
  const removed: string[] = [];
  const line = /Successfully uninstalled ([^\r\n]+)/i.exec(output);
  if (line) for (const token of line[1].split(/\s+/)) { const t = token.trim(); if (t && !removed.includes(t)) removed.push(t); }
  const ok = res.exitCode === 0 && !res.timedOut;
  return {
    ok,
    success: ok,
    removed,
    output,
    exitCode: res.exitCode,
    timedOut: res.timedOut,
    interpreter,
    modulesDir,
    error: res.timedOut ? '卸载超时（已强制结束）' : ok ? '' : output.split(/\r?\n/).filter(Boolean).slice(-1)[0] || '卸载失败',
  };
}

export function pythonDetectInfo(mode?: string, customPath?: string, refresh = false) {
  return detectPython(mode, customPath, refresh);
}

export function registerPythonIPC(ipcMain: any) {
  ipcMain.handle('python:detect', async (_e: any, opts?: { interpreter?: string; interpreterPath?: string; refresh?: boolean }) =>
    detectPython(opts?.interpreter, opts?.interpreterPath, !!opts?.refresh));
  ipcMain.handle('python:run', async (_e: any, req?: PythonRunRequest) => pythonRun(req || {}));
  ipcMain.handle('python:pip-install', async (_e: any, req?: PythonPipRequest) => pythonPipInstall(req || {}));
  ipcMain.handle('python:pip-list', async (_e: any, req?: { interpreter?: string; interpreterPath?: string }) => pythonPipList(req || {}));
  ipcMain.handle('python:pip-uninstall', async (_e: any, req?: { interpreter?: string; interpreterPath?: string; packages?: string[]; requirements?: string; timeoutSec?: number }) => pythonPipUninstall(req || {}));
  ipcMain.handle('python:modules-dir', () => ({ dir: ensurePythonModulesDir() }));
  ipcMain.handle('python:open-modules-dir', async () => {
    const dir = ensurePythonModulesDir();
    let error = '';
    try { error = String(await shell.openPath(dir) || ''); } catch (err: any) { error = String(err?.message || err); }
    return { dir, ok: !error, error };
  });
}
