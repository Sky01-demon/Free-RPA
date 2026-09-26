/**
 * 桌面自动化用到的 PowerShell 脚本生成器（Windows）。
 * 单独成模块的原因：脚本是字符串拼接出来的，抽出来才能用解析器做语法校验，
 * 避免「拼错一个引号 → 运行时才炸」。
 */

/** SetCursorPos + mouse_event 的 P/Invoke 声明 */
export const CURSOR_PINVOKE = `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f,uint dx,uint dy,uint d,int e);' -Name U -Namespace W; `;

export interface ClickOptions {
  x: number;
  y: number;
  button?: string;
  clickType?: string;
  clickCount?: number;
  duration?: number;
  /** 平滑移动的起点（不传则直接跳转） */
  from?: { x: number; y: number } | null;
}

/** 鼠标点击（含双击、右键、中键、平滑移动、移动耗时） */
export function buildClickScript(opts: ClickOptions): string {
  const x = Math.round(Number(opts.x) || 0);
  const y = Math.round(Number(opts.y) || 0);
  const button = opts.button || 'left';
  const clickType = opts.clickType || 'click';
  const moveOnly = button === 'none' || clickType === 'move';
  const down = button === 'right' ? 8 : button === 'middle' ? 32 : 2;
  const up = button === 'right' ? 16 : button === 'middle' ? 64 : 4;
  const clicks = Math.max(1, Math.round(Number(opts.clickCount) || (clickType === 'dblclick' ? 2 : 1)));
  const duration = Math.max(0, Number(opts.duration) || 0);

  let move = `[W.U]::SetCursorPos(${x},${y}); Start-Sleep -Milliseconds 60; `;
  if (duration > 0 && opts.from) {
    const steps = Math.min(60, Math.max(6, Math.round(duration / 16)));
    const perStep = Math.max(1, Math.round(duration / steps));
    const lines: string[] = [];
    for (let i = 1; i <= steps; i++) {
      const px = Math.round(opts.from.x + ((x - opts.from.x) * i) / steps);
      const py = Math.round(opts.from.y + ((y - opts.from.y) * i) / steps);
      lines.push(`[W.U]::SetCursorPos(${px},${py}); Start-Sleep -Milliseconds ${perStep};`);
    }
    move = lines.join(' ');
  }

  const clicksPs = moveOnly ? '' : Array.from({ length: clicks },
    () => `[W.U]::mouse_event(${down},0,0,0,0); Start-Sleep -Milliseconds 50; [W.U]::mouse_event(${up},0,0,0,0); Start-Sleep -Milliseconds 50;`).join(' ');
  return CURSOR_PINVOKE + move + clicksPs;
}

export interface ScrollOptions {
  x?: number;
  y?: number;
  direction?: string;
  amount?: number;
}

/** 鼠标滚轮：纵向 0x800，横向 0x1000（每格 120） */
export function buildScrollScript(opts: ScrollOptions): string {
  const direction = String(opts.direction || 'down').toLowerCase();
  const amount = Math.max(1, Math.round(Number(opts.amount) || 3));
  const horizontal = direction === 'left' || direction === 'right';
  const notches = horizontal
    ? (direction === 'right' ? amount : -amount)
    : (direction === 'up' ? amount : -amount);
  const flag = horizontal ? '0x1000' : '0x800';
  const hasPos = opts.x !== undefined && opts.y !== undefined && Number(opts.x) !== 0 && Number(opts.y) !== 0;
  const move = hasPos
    ? `[W.U]::SetCursorPos(${Math.round(Number(opts.x))},${Math.round(Number(opts.y))}); Start-Sleep -Milliseconds 80; `
    : '';
  return CURSOR_PINVOKE + move + `[W.U]::mouse_event(${flag},0,0,${notches * 120},0);`;
}

/** 读取当前光标位置 */
export function buildCursorPosScript(): string {
  return `Add-Type -AssemblyName System.Windows.Forms; $p = [System.Windows.Forms.Cursor]::Position; "$($p.X),$($p.Y)"`;
}

const WINDOW_CSHARP = `
using System;
using System.Text;
using System.Runtime.InteropServices;
public class RpaWin {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int c);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  static IntPtr found = IntPtr.Zero;
  static string needle = "";
  public static IntPtr Find(string part) {
    found = IntPtr.Zero; needle = part.ToLower();
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      int len = GetWindowTextLength(h);
      if (len == 0) return true;
      var sb = new StringBuilder(len + 2);
      GetWindowText(h, sb, sb.Capacity);
      if (sb.ToString().ToLower().IndexOf(needle) >= 0) {
        if (IsWindowVisible(h)) { found = h; return false; }
        if (found == IntPtr.Zero) found = h;
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static bool Close(IntPtr h) { return PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); }
}`;

const SHOW_WINDOW_CMD: Record<string, number> = { maximize: 3, minimize: 6, restore: 9 };

/** 按标题模糊匹配窗口并执行操作（maximize/minimize/restore/activate/close） */
export function buildWindowScript(action: string, title: string): string {
  const act = String(action || 'maximize').toLowerCase();
  const safeTitle = String(title || '').replace(/'/g, "''");
  const actionPs = act === 'close'
    ? `$ok = [RpaWin]::Close($h)`
    : `if ([RpaWin]::IsIconic($h)) { [RpaWin]::ShowWindow($h, 9) | Out-Null }\n  $ok = [RpaWin]::ShowWindow($h, ${SHOW_WINDOW_CMD[act] ?? 3})\n  ${act === 'activate' ? '[RpaWin]::SetForegroundWindow($h) | Out-Null' : ''}`;
  return `Add-Type -TypeDefinition @'
${WINDOW_CSHARP}
'@ -Language CSharp;
$h = [RpaWin]::Find('${safeTitle}');
if ($h -eq [IntPtr]::Zero) { 'NOT_FOUND' } else {
  ${actionPs}
  if ($ok) { 'OK' } else { 'FAILED' }
}`;
}

/** 解析窗口脚本输出 */
export function parseWindowResult(out: string): { ok: boolean; error?: string } {
  const text = String(out || '');
  if (text.includes('NOT_FOUND')) return { ok: false, error: 'not-found' };
  if (text.includes('FAILED')) return { ok: false, error: 'failed' };
  return { ok: true };
}
