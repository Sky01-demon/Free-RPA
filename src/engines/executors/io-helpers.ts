/**
 * 执行器共用的 IO/取值帮助函数（文件、数据表等组件都要用同一套语义）。
 *
 * 为什么单独抽出来：以前这些函数散落在 file-executor 里，
 * 数据表/文本类组件要么复制一份、要么import不到，容易出现两套不一致的取值规则。
 */
import { ExecutionContext } from './activity-router';

/** 桌面版暴露给渲染进程的 API（无 Electron 时返回 undefined，调用方自行降级） */
export function getApi(): any {
  return typeof window !== 'undefined' ? (window as any).electronAPI : undefined;
}

/**
 * 面板上的「数据变量」：既可以是变量名，也可以直接写值（字面量/JSON）。
 * 统一在这里解释，保证所有组件的行为一致。
 */
export function resolveDataRef(ctx: ExecutionContext, raw: any): any {
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw !== 'string') return raw;
  const asVar = ctx.getVariable(raw);
  if (asVar !== undefined) return asVar;
  const trimmed = raw.trim();
  if (/^[[{]/.test(trimmed)) {
    try { return JSON.parse(trimmed); } catch { /* 当作普通字符串 */ }
  }
  return raw;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = String(b64 || '').replace(/^data:[^,]+,/, '');
  if (typeof atob === 'function') {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(clean, 'base64'));
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...Array.from(bytes.subarray(i, i + chunk)));
    }
    return btoa(bin);
  }
  return Buffer.from(bytes).toString('base64');
}

/** 二维数组 → CSV 文本（带引号转义） */
export function toCsv(rows: any[][], delimiter = ',', includeHeader = true): string {
  const src = includeHeader ? rows : rows.slice(1);
  return src
    .map((row) => (Array.isArray(row) ? row : [row])
      .map((cell) => {
        const s = cell === null || cell === undefined ? '' : String(cell);
        return /["\n\r]|,/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      })
      .join(delimiter))
    .join('\r\n');
}
