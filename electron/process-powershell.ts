/**
 * 进程管理（启动程序 / 结束进程 / 进程列表）的 PowerShell 脚本生成器（Windows）。
 *
 * 与 desktop-powershell.ts 同一套约定：脚本是字符串拼出来的，抽成纯函数单独成模块，
 * selftest 才能逐个做语法校验与转义校验，避免「拼错一个引号 → 运行时才炸」。
 */

/** PowerShell 单引号字符串转义（'' 即字面量 '） */
export function psQuote(s: string): string {
  return `'${String(s ?? '').replace(/'/g, "''")}'`;
}

export interface StartProcessOptions {
  filePath: string;
  /** 命令行参数：按空格拆分传给 ArgumentList（含空格的单个参数自己加引号） */
  args?: string;
  workDir?: string;
  /** 等待程序退出（长驻程序别开，否则流程一直停在这） */
  waitForExit?: boolean;
  windowStyle?: 'normal' | 'hidden' | 'minimized' | 'maximized';
}

/** 启动程序：输出 PID:<id>，等待退出时再输出 EXIT:<code> */
export function buildStartProcessScript(opts: StartProcessOptions): string {
  const file = String(opts.filePath || '').trim();
  if (!file) throw new Error('缺少要启动的程序路径');
  const args = String(opts.args || '').trim();
  const argList = args ? ` -ArgumentList @(${args.split(/\s+/).map(psQuote).join(', ')})` : '';
  const workDir = opts.workDir ? ` -WorkingDirectory ${psQuote(opts.workDir)}` : '';
  const style = opts.windowStyle && opts.windowStyle !== 'normal' ? ` -WindowStyle ${opts.windowStyle}` : '';
  const wait = opts.waitForExit ? ' -Wait' : '';
  return [
    `$p = Start-Process -FilePath ${psQuote(file)}${argList}${workDir}${style}${wait} -PassThru`,
    'Write-Output ("PID:" + $p.Id)',
    'if ($p.HasExited) { Write-Output ("EXIT:" + $p.ExitCode) }',
  ].join('; ');
}

/**
 * 结束进程：按名称（自动去掉 .exe 后缀，可能匹配多个）或 PID。
 * Stop-Process 本身就是强杀（Windows 没有可靠的「优雅关闭」通道），输出 JSON @{killed=n; target=…}。
 */
export function buildKillProcessScript(target: string): string {
  const t = String(target || '').trim();
  if (!t) throw new Error('缺少要结束的进程（名称或 PID）');
  const isPid = /^\d+$/.test(t);
  const matcher = isPid ? `-Id ${parseInt(t, 10)}` : `-Name ${psQuote(t.replace(/\.exe$/i, ''))}`;
  return [
    '$targets = @(Get-Process ' + matcher + ' -ErrorAction SilentlyContinue)',
    '$n = $targets.Count',
    'if ($n -gt 0) { $targets | Stop-Process -Force -ErrorAction SilentlyContinue }',
    'Write-Output (@{killed = $n; target = ' + psQuote(t) + '} | ConvertTo-Json -Compress)',
  ].join('\r\n');
}

/** 进程列表：名称过滤（包含匹配，可空）→ JSON 数组（最多 200 条） */
export function buildListProcessScript(nameFilter?: string): string {
  const f = String(nameFilter || '').trim();
  const where = f ? ` | Where-Object { $_.ProcessName -like ${psQuote('*' + f.replace(/[*?]/g, '') + '*')} }` : '';
  return [
    `$list = @(Get-Process${where} | Select-Object -First 200 ProcessName, Id, @{n = "memMB"; e = { [math]::Round($_.WorkingSet64 / 1MB, 1) }}, MainWindowTitle)`,
    'Write-Output ($list | ConvertTo-Json -Compress -Depth 3)',
  ].join('\r\n');
}
