/**
 * Python 执行器：把面板字段翻译成 electronAPI.python.* 调用。
 *
 * 真正起 python.exe / pip 的是主进程（electron/python-manager.ts）——渲染进程在
 * contextIsolation 下拿不到 Node 能力，只能经 preload 调用；没有桌面版（无 GUI 自测）
 * 时这里不报错崩流程，只提示「需要 Electron 桌面版」并降级。
 *
 * 「调用自定义模块」的做法：渲染层不拼用户代码进脚本，而是生成一个固定不变的运行器脚本，
 * 模块名/函数名/参数全部走 stdin 的 JSON 传给它 —— 中文、引号、换行都不会破坏脚本。
 */
import { ExecutionContext } from './activity-router';
import { getApi } from './io-helpers';

type RegisterFn = (type: string, fn: (ctx: ExecutionContext) => Promise<any>) => void;

/** pip 下载源预设（面板「下载源」选项 → 实际 -i 地址；空串 = 用官方源） */
export const PYTHON_MIRRORS: Record<string, string> = {
  tsinghua: 'https://pypi.tuna.tsinghua.edu.cn/simple',
  aliyun: 'https://mirrors.aliyun.com/pypi/simple/',
  tencent: 'https://mirrors.cloud.tencent.com/pypi/simple',
  ustc: 'https://pypi.mirrors.ustc.edu.cn/simple/',
  official: '',
  custom: '',
};

/** 面板选的下载源 → -i 地址；「自定义」时用下面填的地址 */
export function resolveMirrorUrl(mirror: any, customUrl: any): string {
  const key = String(mirror ?? '').trim();
  if (key === 'custom') return String(customUrl ?? '').trim();
  if (key in PYTHON_MIRRORS) return PYTHON_MIRRORS[key];
  if (/^https?:\/\//i.test(key)) return key;
  return PYTHON_MIRRORS.tsinghua;
}

/**
 * 「要安装的包 / requirements.txt」面板文本 → { packages, requirements }。
 *
 * 难点是 requirements.txt 的路径可能含空格/中文（Windows 上很常见），不能按空格硬拆：
 *   1. 成对引号里的整段先摘出来（路径含空格时的标准写法）——以 .txt 结尾的当 requirements；
 *   2. 剩下的按换行/逗号/分号切段：整段是「盘符/根部开头的 .txt 路径」→ 整条当 requirements（裸路径也认）；
 *   3. 其余按空白拆成包名；单个 token 以 .txt 结尾（如 requirements.txt）也当路径。
 */
export function parsePackageSpecs(raw: any): { packages: string[]; requirements: string } {
  const text = Array.isArray(raw) ? raw.join('\n') : String(raw ?? '');
  let requirements = '';
  const packages: string[] = [];
  const stripQuotes = (s: string) => s.trim().replace(/^["']|[ "']$/g, '');
  const addPackage = (token: string) => {
    const v = stripQuotes(token);
    if (v && !packages.includes(v)) packages.push(v);
  };
  const setRequirements = (value: string) => {
    const v = stripQuotes(value);
    if (v && !requirements) requirements = v;
  };

  // 1) 成对引号里的整段先摘出来（路径含空格时用户会用引号括住）
  let rest = '';
  for (const part of text.split(/("[^"]*"|'[^']*')/)) {
    if (!part) continue;
    const quoted = /^"([^"]*)"$/.exec(part) || /^'([^']*)'$/.exec(part);
    if (quoted) {
      if (/\.txt$/i.test(quoted[1].trim())) setRequirements(quoted[1]);
      else addPackage(quoted[1]);
      rest += ' '; // 摘走的引号段留个空档，别让前后文本黏成一体
      continue;
    }
    rest += part;
  }

  // 2) + 3)
  for (const entry of rest.split(/[\r\n;,]+/).map((s) => s.trim()).filter(Boolean)) {
    if (/\.txt$/i.test(entry) && /^([a-zA-Z]:[\\/]|\\\\|\/)/.test(entry)) {
      setRequirements(entry);
      continue;
    }
    for (const token of entry.split(/\s+/)) {
      if (!token) continue;
      if (/\.txt$/i.test(token)) setRequirements(token);
      else addPackage(token);
    }
  }
  return { packages, requirements };
}

/** JSON 参数输入 → 值（位置参数要数组、关键字参数要对象，写得随意点也尽量解释得通） */
export function parseJsonInput(raw: any, expect: 'array' | 'object'): { value: any; error?: string } {
  const fallback = expect === 'array' ? [] : {};
  const text = String(raw ?? '').trim();
  if (!text) return { value: fallback };
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch (err: any) {
    return { value: fallback, error: `不是合法 JSON：${String(err?.message || err)}` };
  }
  if (expect === 'array') return { value: Array.isArray(parsed) ? parsed : [parsed] };
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return { value: parsed };
  return { value: fallback, error: '关键字参数要写成 JSON 对象，例如 {"debug": true}' };
}

/** stdout 里最后一段合法 JSON（字符串/数字也算）；找不到返回 found=false */
export function parseLastJsonOutput(stdout: string): { value: any; found: boolean } {
  const text = String(stdout ?? '').trim();
  if (!text) return { value: undefined, found: false };
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line || !/^[[{"\-\d]/.test(line)) continue;
    try { return { value: JSON.parse(line), found: true }; } catch { /* 继续往前找 */ }
  }
  try { return { value: JSON.parse(text), found: true }; } catch { /* 整段也不是 JSON */ }
  return { value: undefined, found: false };
}

/**
 * 「调用自定义模块」的运行器脚本：固定内容，参数从 stdin 的 JSON 读。
 * 约定：stdout 只输出一行结果信封 {"ok":true,"result":...}；
 * 用户函数自己的 print 被重定向到 stderr，不会污染信封。
 */
export function buildModuleRunnerScript(): string {
  return [
    '# Free-RPA：导入自定义模块并调用函数（参数从 stdin 读 JSON，结果以 JSON 信封打印到 stdout）',
    'import contextlib',
    'import importlib',
    'import importlib.util',
    'import json',
    'import os',
    'import sys',
    'import traceback',
    '',
    '',
    'def _load_module(name_or_path):',
    '    """模块名 → import；.py 路径 → 按文件加载"""',
    '    if name_or_path.lower().endswith(".py") and os.path.isfile(name_or_path):',
    '        mod_name = os.path.splitext(os.path.basename(name_or_path))[0]',
    '        spec = importlib.util.spec_from_file_location(mod_name, name_or_path)',
    '        if spec is None or spec.loader is None:',
    '            raise ImportError("无法按文件加载模块：%s" % name_or_path)',
    '        module = importlib.util.module_from_spec(spec)',
    '        spec.loader.exec_module(module)',
    '        return module',
    '    return importlib.import_module(name_or_path)',
    '',
    '',
    'def _resolve_function(module, dotted):',
    '    """支持 "func" 和 "类.方法" 两种写法"""',
    '    target = module',
    '    for part in dotted.split("."):',
    '        target = getattr(target, part)',
    '    return target',
    '',
    '',
    'def _emit(payload):',
    '    sys.stdout.write(json.dumps(payload, ensure_ascii=False, default=str) + "\\n")',
    '    sys.stdout.flush()',
    '',
    '',
    'def main():',
    '    try:',
    '        payload = json.loads(sys.stdin.read() or "{}")',
    '    except Exception as exc:',
    '        _emit({"ok": False, "error": "参数不是合法 JSON：%s" % exc})',
    '        return 2',
    '    module_name = str(payload.get("module") or "").strip()',
    '    function_name = str(payload.get("function") or "").strip()',
    '    call_args = payload.get("args") or []',
    '    call_kwargs = payload.get("kwargs") or {}',
    '    if not isinstance(call_args, list):',
    '        call_args = [call_args]',
    '    if not isinstance(call_kwargs, dict):',
    '        call_kwargs = {}',
    '    if not module_name:',
    '        _emit({"ok": False, "error": "未填写模块名或模块文件路径"})',
    '        return 2',
    '    # 工作目录也放进 sys.path：模块放在工作目录里时不用额外配置',
    '    cwd = os.getcwd()',
    '    if cwd and cwd not in sys.path:',
    '        sys.path.insert(0, cwd)',
    '    try:',
    '        with contextlib.redirect_stdout(sys.stderr):',
    '            module = _load_module(module_name)',
    '            if not function_name:',
    '                result = None',
    '                note = "只导入模块，未调用函数"',
    '            else:',
    '                func = _resolve_function(module, function_name)',
    '                if not callable(func):',
    '                    raise TypeError("%s 不是可调用的函数 / 方法" % function_name)',
    '                result = func(*call_args, **call_kwargs)',
    '                note = ""',
    '    except BaseException as exc:',
    '        _emit({"ok": False, "error": "%s: %s" % (type(exc).__name__, exc), "traceback": traceback.format_exc()})',
    '        return 1',
    '    _emit({"ok": True, "result": result, "note": note})',
    '    return 0',
    '',
    '',
    'if __name__ == "__main__":',
    '    sys.exit(main())',
  ].join('\n');
}

/** 运行器 stdout 里的结果信封（从后往前找，用户代码万一也打了 stdout 也不影响） */
export function parsePythonEnvelope(stdout: string): { ok: boolean; result?: any; error?: string; traceback?: string; note?: string } | null {
  const lines = String(stdout ?? '').split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line || line[0] !== '{') continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object' && typeof parsed.ok === 'boolean') return parsed;
    } catch { /* 继续往前找 */ }
  }
  return null;
}

/** 解释器字段（面板两个字段在所有 Python 组件里语义一致，抽出来少写几遍） */
function interpreterPayload(config: Record<string, any>) {
  return {
    interpreter: String(config.interpreter || 'auto'),
    interpreterPath: String(config.interpreterPath || ''),
  };
}

function tail(text: any, lines = 3): string {
  return String(text ?? '').split(/\r?\n/).filter((s) => s.trim()).slice(-lines).join(' ').slice(0, 400);
}

export function registerPythonExecutors(register: RegisterFn) {
  register('python.run', async (ctx) => {
    const { source, scriptPath, code, args, outputMode, resultVariable, workDir, moduleDirs, timeout } = ctx.config;
    const interp = interpreterPayload(ctx.config);
    const empty = { stdout: '', stderr: '', exitCode: -1, result: null as any, success: false };

    const mode = String(source || 'script') === 'code' ? 'code' : 'script';
    const scriptText = String(scriptPath ?? '').trim();
    const codeText = String(code ?? '');
    if (mode === 'script' && !scriptText) {
      ctx.log('warn', 'ℹ️ 未填写 Python 脚本路径，已跳过');
      return { ...empty, error: '未填写脚本路径' };
    }
    if (mode === 'code' && !codeText.trim()) {
      ctx.log('warn', 'ℹ️ 内联 Python 代码为空，已跳过');
      return { ...empty, error: '内联代码为空' };
    }

    const api = getApi();
    if (!api?.python?.run) {
      ctx.log('warn', 'ℹ️ 运行 Python 需要 Electron 桌面版（当前环境不可用，已跳过）');
      return { ...empty, error: '需要 Electron 桌面版' };
    }

    const payload = {
      ...interp,
      source: mode,
      scriptPath: mode === 'script' ? scriptText : '',
      code: mode === 'code' ? codeText : '',
      args: args === undefined || args === null ? '' : String(args),
      workDir: String(workDir ?? ''),
      moduleDirs: String(moduleDirs ?? ''),
      timeoutSec: Number(timeout ?? 300),
    };
    ctx.log('info', `🐍 运行 Python（${mode === 'code' ? '内联代码' : scriptText}）…`);

    let res: any = null;
    try {
      res = await api.python.run(payload);
    } catch (err: any) {
      const msg = String(err?.message || err);
      ctx.log('warn', `ℹ️ Python 调用失败：${msg}`);
      return { ...empty, error: msg };
    }

    const stdout = String(res?.stdout ?? '');
    const stderr = String(res?.stderr ?? '');
    const exitCode = Number(res?.exitCode ?? -1);
    const success = res?.ok === true;
    let result: any = stdout;
    if (String(outputMode || 'text') === 'json') {
      const parsed = parseLastJsonOutput(stdout);
      result = parsed.found ? parsed.value : null;
      if (!parsed.found) ctx.log('warn', 'ℹ️ stdout 里没有合法 JSON，result 为空（可先用「输出解析=文本」看原始输出）');
    }

    const out = { stdout, stderr, exitCode, result, success };
    if (resultVariable) ctx.setVariable(String(resultVariable), out);
    if (success) {
      ctx.log('success', `✅ Python 执行完成（退出码 0，输出 ${stdout.length} 字符，耗时 ${Number(res?.durationMs || 0)} ms）`);
    } else {
      ctx.log('warn', `ℹ️ Python 退出码 ${exitCode}：${tail(res?.error || stderr || stdout)}`);
    }
    return { ...out, error: success ? '' : String(res?.error || tail(stderr || stdout)) };
  });

  register('python.callModule', async (ctx) => {
    const { module, function: functionName, args, kwargs, resultVariable, moduleDirs, workDir, timeout } = ctx.config;
    const interp = interpreterPayload(ctx.config);
    const empty = { result: null as any, resultJson: '', success: false, error: '需要 Electron 桌面版', stderr: '' };

    const moduleName = String(module ?? '').trim();
    const fnName = String(functionName ?? '').trim();
    if (!moduleName) {
      ctx.log('warn', 'ℹ️ 未填写要调用的 Python 模块，已跳过');
      return { ...empty, error: '未填写模块名/模块文件' };
    }
    const parsedArgs = parseJsonInput(args, 'array');
    const parsedKwargs = parseJsonInput(kwargs, 'object');
    if (parsedArgs.error || parsedKwargs.error) {
      const msg = parsedArgs.error || parsedKwargs.error || '';
      ctx.log('warn', `ℹ️ 参数不是合法 JSON，已跳过：${msg}`);
      return { ...empty, error: msg };
    }

    const api = getApi();
    if (!api?.python?.run) {
      ctx.log('warn', 'ℹ️ 调用 Python 模块需要 Electron 桌面版（当前环境不可用，已跳过）');
      return { ...empty, error: '需要 Electron 桌面版' };
    }

    const payload = {
      ...interp,
      source: 'code',
      scriptPath: '',
      code: buildModuleRunnerScript(),
      workDir: String(workDir ?? ''),
      moduleDirs: String(moduleDirs ?? ''),
      timeoutSec: Number(timeout ?? 300),
      stdin: JSON.stringify({
        module: moduleName,
        function: fnName,
        args: parsedArgs.value,
        kwargs: parsedKwargs.value,
      }),
    };
    ctx.log('info', `🐍 调用 Python 模块 ${moduleName}${fnName ? `.${fnName}()` : '（只导入）'}…`);

    let res: any = null;
    try {
      res = await api.python.run(payload);
    } catch (err: any) {
      const msg = String(err?.message || err);
      ctx.log('warn', `ℹ️ 模块调用失败：${msg}`);
      return { ...empty, error: msg };
    }

    const stdout = String(res?.stdout ?? '');
    const stderr = String(res?.stderr ?? '');
    const envelope = parsePythonEnvelope(stdout);
    const success = res?.ok === true && envelope?.ok === true;
    const error = success ? '' : String(envelope?.error || res?.error || tail(stderr || stdout));
    let resultJson = '';
    if (success) {
      try { resultJson = JSON.stringify(envelope?.result ?? null); } catch { resultJson = ''; }
    }
    const out = {
      result: success ? (envelope?.result ?? null) : null,
      resultJson,
      success,
      error,
      stderr,
    };
    if (resultVariable) ctx.setVariable(String(resultVariable), out);
    if (success) {
      const note = envelope?.note ? `（${envelope.note}）` : '';
      ctx.log('success', `✅ ${moduleName}${fnName ? `.${fnName}` : ''} 调用成功${note}${resultJson ? `：${resultJson.slice(0, 200)}` : ''}`);
    } else {
      ctx.log('warn', `ℹ️ ${moduleName} 调用失败：${error.slice(0, 300)}`);
      if (envelope?.traceback) ctx.log('info', `ℹ️ 模块报错堆栈：${tail(envelope.traceback, 4)}`);
    }
    return out;
  });

  register('python.pipInstall', async (ctx) => {
    const { packages, mirror, mirrorUrl, upgrade, userSite, timeout, resultVariable } = ctx.config;
    const interp = interpreterPayload(ctx.config);
    const empty = { success: false, installed: [] as string[], exitCode: -1, output: '' };

    const spec = parsePackageSpecs(packages);
    if (!spec.packages.length && !spec.requirements) {
      ctx.log('warn', 'ℹ️ 没有填写要安装的包（或 requirements.txt 路径），已跳过');
      return { ...empty, error: '未填写要安装的包' };
    }

    const api = getApi();
    if (!api?.python?.pipInstall) {
      ctx.log('warn', 'ℹ️ 安装 Python 包需要 Electron 桌面版（当前环境不可用，已跳过）');
      return { ...empty, error: '需要 Electron 桌面版' };
    }

    const url = resolveMirrorUrl(mirror, mirrorUrl);
    const target = spec.requirements ? `requirements.txt：${spec.requirements}` : spec.packages.join(' ');
    ctx.log('info', `🐍 pip 安装 ${target}${url ? `（源：${url}）` : '（官方源）'}${upgrade ? '（升级到最新版）' : ''}…`);

    let res: any = null;
    try {
      res = await api.python.pipInstall({
        ...interp,
        packages: spec.packages,
        requirements: spec.requirements,
        upgrade: !!upgrade,
        userSite: !!userSite,
        mirrorUrl: url,
        timeoutSec: Number(timeout ?? 600),
      });
    } catch (err: any) {
      const msg = String(err?.message || err);
      ctx.log('warn', `ℹ️ pip 调用失败：${msg}`);
      return { ...empty, error: msg };
    }

    const installed: string[] = Array.isArray(res?.installed) ? res.installed.map((x: any) => String(x)) : [];
    const output = String(res?.output ?? '');
    const exitCode = Number(res?.exitCode ?? -1);
    const success = res?.ok === true || res?.success === true;
    const out = { success, installed, exitCode, output };
    if (resultVariable) ctx.setVariable(String(resultVariable), out);
    if (success) {
      ctx.log('success', installed.length
        ? `✅ 安装完成：${installed.join(', ')}`
        : `✅ pip 执行完成（没有新装的包，可能已经装好了）`);
    } else {
      ctx.log('warn', `ℹ️ pip 安装失败（退出码 ${exitCode}）：${tail(res?.error || output)}`);
    }
    return { ...out, error: success ? '' : String(res?.error || tail(output)) };
  });

  register('python.checkEnv', async (ctx) => {
    const { listPackages, resultVariable } = ctx.config;
    const interp = interpreterPayload(ctx.config);
    const empty = { available: false, version: '', path: '', packages: [] as any[], modulesDir: '' };

    const api = getApi();
    if (!api?.python?.detect) {
      ctx.log('warn', 'ℹ️ 检查 Python 环境需要 Electron 桌面版（当前环境不可用，已跳过）');
      return { ...empty, error: '需要 Electron 桌面版' };
    }

    let info: any = null;
    try {
      info = await api.python.detect({ ...interp });
    } catch (err: any) {
      const msg = String(err?.message || err);
      ctx.log('warn', `ℹ️ 探测 Python 失败：${msg}`);
      return { ...empty, error: msg };
    }

    const available = info?.ok === true;
    let packages: any[] = [];
    let modulesDir = '';
    try {
      const dirRes = await api.python.modulesDir?.();
      modulesDir = String(dirRes?.dir || '');
    } catch { modulesDir = ''; }

    if (available && listPackages) {
      ctx.log('info', '🐍 正在读取已安装的包（pip list）…');
      try {
        const listed = await api.python.listPackages?.({ ...interp });
        packages = Array.isArray(listed?.packages) ? listed.packages : [];
      } catch (err: any) {
        ctx.log('warn', `ℹ️ 读取已安装的包失败：${String(err?.message || err)}`);
      }
    }

    const out = {
      available,
      version: String(info?.version || ''),
      path: String(info?.realPath || info?.exePath || ''),
      packages,
      modulesDir,
    };
    if (resultVariable) ctx.setVariable(String(resultVariable), out);
    if (available) {
      ctx.log('success', `✅ 已找到 Python ${out.version}（${out.path || info?.label || ''}）${packages.length ? `，已安装 ${packages.length} 个包` : ''}`);
      if (modulesDir) ctx.log('info', `📁 自定义模块目录：${modulesDir}（丢 .py 进去就能 import）`);
    } else {
      ctx.log('warn', `ℹ️ 没有可用的 Python：${String(info?.error || '未找到解释器')}`);
    }
    return { ...out, error: available ? '' : String(info?.error || '未找到 Python 解释器') };
  });

  register('python.openModulesDir', async (ctx) => {
    const { resultVariable } = ctx.config;
    const empty = { dir: '', opened: false };

    const api = getApi();
    if (!api?.python?.openModulesDir) {
      ctx.log('warn', 'ℹ️ 打开 Python 模块目录需要 Electron 桌面版（当前环境不可用，已跳过）');
      return { ...empty, error: '需要 Electron 桌面版' };
    }

    let res: any = null;
    try {
      res = await api.python.openModulesDir();
    } catch (err: any) {
      const msg = String(err?.message || err);
      ctx.log('warn', `ℹ️ 打开模块目录失败：${msg}`);
      return { ...empty, error: msg };
    }

    // 严格看主进程回的 ok：拿不到明确成功就不谎报「已打开」
    const out = { dir: String(res?.dir || ''), opened: res?.ok === true };
    if (resultVariable) ctx.setVariable(String(resultVariable), out.dir);
    ctx.log(out.opened ? 'success' : 'warn', out.opened
      ? `✅ 已打开自定义模块目录：${out.dir}（把 mylib.py 放进去，Python 组件里直接 import mylib）`
      : `ℹ️ 无法打开模块目录：${String(res?.error || out.dir)}`);
    return { ...out, error: out.opened ? '' : String(res?.error || '打开失败') };
  });
}
