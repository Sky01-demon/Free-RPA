/**
 * 系统交互执行器（剪贴板 / 命令行 / 系统信息 / 对话框 / 日志）。
 *
 * 这些能力都在主进程（Electron），渲染进程通过 preload 暴露的 electronAPI 调用；
 * 没有桌面版时（例如无 GUI 自测）不报错崩流程，只提示「需要 Electron 桌面版」并降级。
 */
import { ExecutionContext } from './activity-router';
import { getApi } from './io-helpers';
import { isDialogHostMounted, parseDialogOptions, parseFormFields, pushToast, requestForm, requestInput, requestSelect } from '../ui-dialogs';

type RegisterFn = (type: string, fn: (ctx: ExecutionContext) => Promise<any>) => void;

/** 「文件类型过滤」字符串 → Electron filters：[{name, extensions}] */
export function parseFileFilters(raw: any): { name: string; extensions: string[] }[] | undefined {
  const text = String(raw ?? '').trim();
  if (!text) return undefined;
  const filters: { name: string; extensions: string[] }[] = [];
  for (const group of text.split('|')) {
    const [name, exts] = group.split(':');
    if (!exts) continue;
    const extensions = exts.split(',').map((e) => e.trim().replace(/^\*\./, '').replace(/^\*/, '')).filter(Boolean);
    if (extensions.length) filters.push({ name: (name || '文件').trim(), extensions });
  }
  return filters.length ? filters : undefined;
}

/** 系统信息字段 → 值（主进程返回的原始对象里挑一个字段，并做人类可读化） */
export function pickSystemField(info: any, field: string): any {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  switch (field) {
    case 'time': return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    case 'date': return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    case 'timestamp': return Date.now();
    case 'username': return info?.username ?? '';
    case 'hostname': return info?.hostname ?? '';
    case 'platform': return info?.platform ? `${info.platform} ${info.release || ''}`.trim() : '';
    case 'ip': return info?.ip ?? '';
    case 'cpus': return info?.cpus ?? 0;
    case 'memory': return info?.totalMemoryGb ?? 0;
    case 'tempDir': return info?.tempDir ?? '';
    default: return '';
  }
}

export function registerSystemExecutors(register: RegisterFn) {
  register('system.clipboard', async (ctx) => {
    const operation = ctx.config.operation || 'read';
    const text = ctx.config.text;
    const resultVar = ctx.config.resultVariable;
    const api = getApi();
    if (!api?.clipboardRead && !api?.clipboardWrite) {
      ctx.log('warn', 'ℹ️ 剪贴板操作需要 Electron 桌面版（当前环境不可用，已跳过）');
      return { text: '', error: '需要 Electron 桌面版' };
    }
    if (operation === 'write') {
      const content = text === undefined || text === null ? '' : String(text);
      const res = await api.clipboardWrite?.(content);
      if (res && res.success === false) {
        ctx.log('warn', `ℹ️ 写入剪贴板失败：${res.error || '未知原因'}`);
        return { text: content, error: res.error };
      }
      if (resultVar) ctx.setVariable(resultVar, content);
      ctx.log('success', `✅ 已写入剪贴板（${content.length} 字符）`);
      return { text: content };
    }
    const read = await api.clipboardRead?.();
    const value = typeof read === 'string' ? read : String(read?.text ?? '');
    if (resultVar) ctx.setVariable(resultVar, value);
    ctx.log('success', `✅ 已读取剪贴板（${value.length} 字符）`);
    return { text: value };
  });

  register('system.runCommand', async (ctx) => {
    const command = ctx.config.command;
    const workDir = ctx.config.workDir;
    const timeout = Number(ctx.config.timeout ?? 30);
    const resultVar = ctx.config.resultVariable;
    if (!command) {
      ctx.log('warn', 'ℹ️ 未填写命令，已跳过');
      return { stdout: '', stderr: '', exitCode: -1 };
    }
    const api = getApi();
    if (!api?.runSystemCommand) {
      ctx.log('warn', 'ℹ️ 执行命令行需要 Electron 桌面版（当前环境不可用，已跳过）');
      return { stdout: '', stderr: '', exitCode: -1, error: '需要 Electron 桌面版' };
    }
    ctx.log('info', `⌨️ 执行命令：${command}`);
    const res = await api.runSystemCommand(String(command), workDir || '', Number.isFinite(timeout) && timeout > 0 ? timeout : 30);
    const result = {
      stdout: String(res?.stdout ?? ''),
      stderr: String(res?.stderr ?? ''),
      exitCode: Number(res?.exitCode ?? -1),
    };
    if (resultVar) ctx.setVariable(resultVar, result);
    if (result.exitCode === 0) ctx.log('success', `✅ 命令完成（输出 ${result.stdout.length} 字符）`);
    else ctx.log('warn', `ℹ️ 命令退出码 ${result.exitCode}：${(result.stderr || result.stdout).slice(0, 200)}`);
    return result;
  });

  register('system.info', async (ctx) => {
    const field = ctx.config.field || 'time';
    const resultVar = ctx.config.resultVariable;
    const api = getApi();
    let info: any = {};
    if (api?.getSystemInfo) {
      try { info = await api.getSystemInfo(); } catch { info = {}; }
    } else {
      ctx.log('warn', 'ℹ️ 详细系统信息需要 Electron 桌面版，已改用浏览器环境可获取的部分');
      info = { platform: typeof navigator !== 'undefined' ? navigator.userAgent : '', tempDir: '' };
    }
    const value = pickSystemField(info, String(field));
    if (resultVar) ctx.setVariable(resultVar, value);
    ctx.log('success', `✅ ${field} = ${typeof value === 'number' ? value : String(value).slice(0, 120)}`);
    return { value };
  });

  register('dialog.message', async (ctx) => {
    const type = ctx.config.type || 'info';
    const title = ctx.config.title;
    const message = ctx.config.message;
    const api = getApi();
    const body = message === undefined || message === null ? '' : String(message);
    if (!api?.showMessage) {
      ctx.log('warn', `ℹ️ 消息对话框需要 Electron 桌面版；消息内容：${body}（已跳过弹窗）`);
      return { confirmed: false, error: '需要 Electron 桌面版' };
    }
    await api.showMessage({ type, title: title === undefined ? '提示' : String(title), message: body });
    ctx.log('success', '✅ 消息对话框已关闭');
    return { confirmed: true };
  });

  register('dialog.confirm', async (ctx) => {
    const title = ctx.config.title;
    const message = ctx.config.message;
    const resultVar = ctx.config.resultVariable;
    const api = getApi();
    const body = message === undefined || message === null ? '' : String(message);
    if (!api?.showConfirm) {
      ctx.log('warn', `ℹ️ 确认对话框需要 Electron 桌面版（已按「取消」处理）；内容：${body}`);
      if (resultVar) ctx.setVariable(resultVar, false);
      return { confirmed: false, error: '需要 Electron 桌面版' };
    }
    const confirmed = !!(await api.showConfirm({ title: title === undefined ? '请确认' : String(title), message: body }));
    if (resultVar) ctx.setVariable(resultVar, confirmed);
    ctx.log(confirmed ? 'success' : 'info', confirmed ? '✅ 用户点了「确定」' : 'ℹ️ 用户点了「取消」');
    return { confirmed };
  });

  register('dialog.selectFile', async (ctx) => {
    const mode = ctx.config.mode || 'openFile';
    const title = ctx.config.title;
    const filters = ctx.config.filters;
    const defaultPath = ctx.config.defaultPath;
    const resultVar = ctx.config.resultVariable;
    const api = getApi();
    const parsedFilters = parseFileFilters(filters);
    if (!api?.selectPath) {
      ctx.log('warn', 'ℹ️ 选择文件对话框需要 Electron 桌面版（已跳过，路径为空）');
      if (resultVar) ctx.setVariable(resultVar, '');
      return { path: '', paths: [] };
    }
    const res = await api.selectPath({
      mode,
      title: title === undefined ? '请选择' : String(title),
      filters: parsedFilters,
      defaultPath: defaultPath === undefined ? '' : String(defaultPath),
    });
    const paths: string[] = res?.canceled ? [] : (res?.paths || (res?.path ? [res.path] : []));
    const path = paths[0] || '';
    if (resultVar) ctx.setVariable(resultVar, mode === 'openFiles' ? paths : path);
    if (!path) ctx.log('info', 'ℹ️ 用户取消了选择');
    else ctx.log('success', `✅ 已选择：${mode === 'openFiles' ? paths.join('; ') : path}`);
    return { path, paths };
  });

  register('dialog.input', async (ctx) => {
    const title = ctx.config.title;
    const message = ctx.config.message;
    const inputTypeRaw = ctx.config.inputType || 'text';
    const inputType = ['text', 'textarea', 'password'].includes(inputTypeRaw) ? inputTypeRaw : 'text';
    const defaultValue = ctx.config.defaultValue;
    const required = !!ctx.config.required;
    const resultVar = ctx.config.resultVariable;
    if (!isDialogHostMounted()) {
      ctx.log('warn', '⚠️ 输入对话框需要界面（无 GUI 环境），已按「取消」处理');
      if (resultVar) ctx.setVariable(resultVar, '');
      return { value: '', confirmed: false, error: '当前环境没有可弹窗的界面' };
    }
    const res = await requestInput({
      title: title === undefined ? '请输入' : String(title),
      message: message === undefined ? '' : String(message),
      inputType,
      defaultValue: defaultValue === undefined || defaultValue === null ? '' : String(defaultValue),
      required,
    });
    const value = res.value ?? '';
    if (resultVar) ctx.setVariable(resultVar, value);
    if (!res.ok) ctx.log('info', 'ℹ️ 用户取消了输入');
    else if (inputType === 'password') ctx.log('success', '✅ 用户已输入密码（内容不入日志）');
    else ctx.log('success', `✅ 用户输入：${value.length > 60 ? value.slice(0, 60) + '…' : value}`);
    return { value, confirmed: res.ok };
  });

  register('dialog.select', async (ctx) => {
    const title = ctx.config.title;
    const message = ctx.config.message;
    const options = parseDialogOptions(ctx.config.options);
    const multiple = !!ctx.config.multiple;
    const resultVar = ctx.config.resultVariable;
    const empty: any = multiple ? [] : '';
    if (!options.length) {
      ctx.log('error', '❌ 选择对话框没有可选项：请在「选项」里一行一个填写，或填 {{列表变量}}');
      if (resultVar) ctx.setVariable(resultVar, empty);
      return { value: empty, confirmed: false, error: '没有可选项' };
    }
    if (!isDialogHostMounted()) {
      ctx.log('warn', '⚠️ 选择对话框需要界面（无 GUI 环境），已按「取消」处理');
      if (resultVar) ctx.setVariable(resultVar, empty);
      return { value: empty, confirmed: false, error: '当前环境没有可弹窗的界面' };
    }
    const res = await requestSelect({
      title: title === undefined ? '请选择' : String(title),
      message: message === undefined ? '' : String(message),
      options,
      multiple,
    });
    const value = res.ok ? res.value : empty;
    if (resultVar) ctx.setVariable(resultVar, value);
    ctx.log(
      res.ok ? 'success' : 'info',
      res.ok ? `✅ 用户选择：${Array.isArray(value) ? value.join('、') : value}（共 ${options.length} 个可选）` : 'ℹ️ 用户取消了选择',
    );
    return { value, confirmed: res.ok };
  });

  register('dialog.form', async (ctx) => {
    const title = ctx.config.title;
    const width = Number(ctx.config.width);
    const resultVar = ctx.config.resultVariable;
    const { fields, errors } = parseFormFields(ctx.config.fields);
    if (errors.length) {
      const detail = errors.join('；');
      ctx.log('error', `❌ 自定义对话框的字段定义有问题：${detail}`);
      if (resultVar) ctx.setVariable(resultVar, null);
      return { values: null, confirmed: false, error: detail };
    }
    if (!isDialogHostMounted()) {
      ctx.log('warn', '⚠️ 自定义对话框需要界面（无 GUI 环境），已按「取消」处理');
      if (resultVar) ctx.setVariable(resultVar, null);
      return { values: null, confirmed: false, error: '当前环境没有可弹窗的界面' };
    }
    const res = await requestForm({
      title: title === undefined ? '请填写' : String(title),
      fields,
      width: Number.isFinite(width) && width > 0 ? width : 480,
    });
    const values = res.ok ? (res.values || {}) : null;
    if (resultVar) ctx.setVariable(resultVar, values);
    if (!res.ok) ctx.log('info', 'ℹ️ 用户取消了表单');
    else {
      const shown = fields
        .map((f) => `${f.label}=${f.type === 'password' ? '••••••' : JSON.stringify((values || {})[f.label] ?? '')}`)
        .join('、');
      ctx.log('success', `✅ 表单已提交：${shown}`);
    }
    return { values, confirmed: res.ok };
  });

  register('dialog.toast', async (ctx) => {
    const typeRaw = ctx.config.type || 'info';
    const type = ['info', 'success', 'warning', 'error'].includes(typeRaw) ? typeRaw : 'info';
    const message = ctx.config.message;
    const seconds = Number(ctx.config.seconds) || 3;
    const body = message === undefined || message === null ? '' : String(message);
    const shown = pushToast(type, body, seconds);
    if (shown) ctx.log('success', `✅ 已提示：${body.length > 60 ? body.slice(0, 60) + '…' : body}（${Math.min(60, Math.max(1, seconds))} 秒后自动消失）`);
    else ctx.log('warn', `⚠️ 没有界面可以显示提示（无 GUI 环境）；内容：${body}`);
    return { shown };
  });

  register('system.notify', async (ctx) => {
    const title = ctx.config.title;
    const message = ctx.config.message;
    const body = message === undefined || message === null ? '' : String(message);
    const api = getApi();
    const finalTitle = title === undefined ? 'Free-RPA' : String(title);
    if (!api?.notify) {
      // 没有桌面能力时不要静默丢通知：有界面就退化成界面气泡，至少让用户看到
      const fallback = pushToast('info', body ? `${finalTitle}：${body}` : finalTitle, 4);
      ctx.log(
        fallback ? 'warn' : 'warn',
        fallback
          ? `ℹ️ 系统通知需要 Electron 桌面版，已改用界面提示：${body.slice(0, 60)}`
          : `⚠️ 系统通知需要 Electron 桌面版；内容：${body}`,
      );
      return { sent: false, error: '需要 Electron 桌面版' };
    }
    try {
      await api.notify({ title: finalTitle, message: body });
      ctx.log('success', '✅ 已发送系统通知');
      return { sent: true };
    } catch (err: any) {
      // 主进程发送失败（通知权限被关等）时同样退化为界面提示，别让用户以为已经提醒过了
      const fallback = pushToast('warning', `${finalTitle}：${body}`, 6);
      ctx.log('warn', `⚠️ 系统通知发送失败：${err.message}${fallback ? '（已改用界面提示）' : ''}`);
      return { sent: false, error: err.message };
    }
  });

  register('system.log', async (ctx) => {
    const message = ctx.config.message;
    const level = ctx.config.level || 'info';
    const text = message === undefined || message === null ? '' : String(message);
    const allowed = ['info', 'success', 'warn', 'error'] as const;
    const useLevel = (allowed as readonly string[]).includes(String(level)) ? (String(level) as typeof allowed[number]) : 'info';
    ctx.log(useLevel, text);
    return { message: text };
  });

  // ---------- 进程管理（启动程序 / 结束进程 / 进程列表）----------
  // 真正的 PowerShell 脚本由主进程生成（electron/process-powershell.ts），
  // 这里只把面板字段交给 electronAPI.process，并把结果回填成变量。

  register('system.startProcess', async (ctx) => {
    const { filePath, args, workDir, waitForExit, windowStyle } = ctx.config;
    const api = getApi();
    const file = String(filePath ?? '').trim();
    if (!file) {
      ctx.log('error', '❌ 缺少「程序/文件路径」');
      return { pid: null, exitCode: undefined, success: false };
    }
    if (!api?.process?.start) {
      ctx.log('warn', `ℹ️ 启动程序需要 Electron 桌面版；目标：${file}`);
      return { pid: null, exitCode: undefined, success: false };
    }
    const wait = waitForExit === true;
    ctx.log('info', `🚀 启动程序：${file}${args ? ' ' + String(args) : ''}${wait ? '（等待退出）' : ''}`);
    const res = await api.process.start({
      filePath: file,
      args: args === undefined || args === null ? '' : String(args),
      workDir: String(workDir ?? ''),
      waitForExit: wait,
      windowStyle: String(windowStyle || 'normal'),
    });
    const pid = res?.pid ?? null;
    const exitCode = res?.exitCode;
    ctx.log('success', wait
      ? `✅ 程序已退出：${file}（退出码 ${exitCode ?? 0}）`
      : `✅ 已启动：${file}${pid ? `（PID ${pid}）` : ''}`);
    return { pid, exitCode, success: true };
  });

  register('system.killProcess', async (ctx) => {
    const target = String(ctx.config.target ?? '').trim();
    const api = getApi();
    if (!target) {
      ctx.log('error', '❌ 缺少「进程名称或 PID」');
      return { killed: 0, success: false };
    }
    if (!api?.process?.kill) {
      ctx.log('warn', `ℹ️ 结束进程需要 Electron 桌面版；目标：${target}`);
      return { killed: 0, success: false };
    }
    ctx.log('info', `🛑 正在结束进程：${target}`);
    const res = await api.process.kill(target);
    const killed = Number(res?.killed || 0);
    ctx.log(killed ? 'success' : 'warn', killed
      ? `✅ 已结束 ${killed} 个进程`
      : `⚠️ 没有结束任何进程（${target}）：确认名称拼写，或改填 PID`);
    return { killed, success: res?.success === true };
  });

  register('system.listProcess', async (ctx) => {
    const nameFilter = String(ctx.config.nameFilter ?? '').trim();
    const resultVariable = ctx.config.resultVariable;
    const api = getApi();
    if (!api?.process?.list) {
      ctx.log('warn', 'ℹ️ 获取进程列表需要 Electron 桌面版');
      return { processes: [], count: 0 };
    }
    ctx.log('info', `📋 正在获取进程列表${nameFilter ? `（名称含「${nameFilter}」）` : ''}`);
    const res = await api.process.list(nameFilter);
    const processes: any[] = Array.isArray(res?.processes) ? res.processes : [];
    if (resultVariable) ctx.setVariable(resultVariable, processes);
    ctx.log('success', `✅ 共 ${processes.length} 个进程，已存入变量 {{${resultVariable}}}（每项含 ProcessName / Id / memMB / MainWindowTitle）`);
    return { processes, count: processes.length };
  });
}
