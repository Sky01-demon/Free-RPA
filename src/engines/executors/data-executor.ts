import { ExecutionContext } from './activity-router';
import { randomBytes } from '../../utils/crypto-helpers';

const CHARSETS: Record<string, string> = {
  alnum: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
  lower: 'abcdefghijklmnopqrstuvwxyz0123456789',
  digits: '0123456789',
  hex: '0123456789abcdef',
};

/** 随机字符串（用平台 CSPRNG 取无偏索引：4 字节 → 取模足够均匀，且不依赖 Math.random） */
export function randomString(length: number, charset: string): string {
  const pool = CHARSETS[String(charset)] || CHARSETS.alnum;
  let out = '';
  while (out.length < length) {
    const bytes = randomBytes(Math.max(4, length * 2));
    for (let i = 0; i + 3 < bytes.length && out.length < length; i += 4) {
      const n = (bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) >>> 0;
      out += pool[n % pool.length];
    }
  }
  return out;
}

/** 没有 crypto.randomUUID 时的兜底：拼成标准 UUID 形状 */
export function uuidFromRandomBytes(): string {
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40; // version 4
  b[8] = (b[8] & 0x3f) | 0x80; // variant 10xx
  const hex = Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
import { resolveDataRef as resolveRef, bytesToBase64, base64ToBytes } from './io-helpers';

type RegisterFn = (type: string, fn: (ctx: ExecutionContext) => Promise<any>) => void;

/** 取列表：变量名/字面量都行，取不到就是空列表 */
export function asList(value: any): any[] {
  if (Array.isArray(value)) return [...value];
  if (value === undefined || value === null || value === '') return [];
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\[/.test(trimmed)) {
      try {
        const parsed = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed : [parsed];
      } catch { /* 当普通字符串处理 */ }
    }
    return trimmed === '' ? [] : trimmed.split(',').map((s) => s.trim());
  }
  return [value];
}

/** 取字典：变量名/字面量都行，取不到就是空字典 */
export function asDict(value: any): Record<string, any> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return { ...value };
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value.trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch { /* 忽略 */ }
  }
  return {};
}

/** 数字/文本混合排序：能当数字的按数字比，否则按文本比 */
export function sortValues(a: any, b: any): number {
  const na = Number(a);
  const nb = Number(b);
  const bothNum = a !== '' && b !== '' && !Number.isNaN(na) && !Number.isNaN(nb);
  if (bothNum) return na - nb;
  return String(a ?? '').localeCompare(String(b ?? ''), 'zh-CN');
}

/** 正则转义（HTML 转义用） */
const HTML_MAP: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const HTML_UNMAP: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };

export function htmlEncode(s: string): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => HTML_MAP[c]);
}
export function htmlDecode(s: string): string {
  return String(s ?? '').replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => HTML_UNMAP[m] ?? m);
}

/** 按面板上的「变量类型」把表达式结果转成目标类型 */
function coerce(value: any, varType: string): { value: any; error?: string } {
  const type = String(varType || 'auto');
  try {
    switch (type) {
      case 'string':
        return { value: value === null || value === undefined ? '' : String(value) };
      case 'number': {
        const n = typeof value === 'number' ? value : Number(String(value ?? '').trim());
        if (Number.isNaN(n)) return { value: null, error: `无法转换为数字: ${String(value)}` };
        return { value: n };
      }
      case 'boolean': {
        if (typeof value === 'boolean') return { value };
        const s = String(value ?? '').trim().toLowerCase();
        if (['true', '1', 'yes', 'y', '是', '真'].includes(s)) return { value: true };
        if (['false', '0', 'no', 'n', '否', '假', ''].includes(s)) return { value: false };
        return { value: null, error: `无法转换为布尔值: ${String(value)}` };
      }
      case 'json':
        if (typeof value === 'object' && value !== null) return { value };
        return { value: JSON.parse(String(value ?? '')) };
      default:
        return { value };
    }
  } catch (err: any) {
    return { value: null, error: `转换为${type}失败: ${err.message}` };
  }
}

/** {{对象.字段}} / {{列表[0]}} 这类点/下标路径在运行时变量表上取值（找不到 found=false） */
function resolveRuntimePath(vars: Record<string, any>, rawPath: string): { found: boolean; value: any } {
  const path = String(rawPath ?? '').trim();
  if (!path) return { found: false, value: undefined };
  const keys: string[] = [];
  for (const segment of path.split('.')) {
    if (!segment) continue;
    const head = /^[^[\]]*/.exec(segment)?.[0] || '';
    if (head) keys.push(head);
    for (const bracket of segment.match(/\[[^\]]*\]/g) || []) {
      keys.push(bracket.slice(1, -1).trim().replace(/^['"]|['"]$/g, ''));
    }
  }
  if (!keys.length || !(keys[0] in vars)) return { found: false, value: undefined };
  let cur: any = vars[keys[0]];
  for (let i = 1; i < keys.length; i++) {
    if (cur === null || cur === undefined) return { found: false, value: undefined };
    const next = cur[keys[i]];
    if (next === undefined) return { found: false, value: undefined };
    cur = next;
  }
  return { found: true, value: cur };
}

/** 支持 a.b[0].c / a[0][1] 形式的路径取值 */
export function resolveJsonPath(root: any, path: string): any {
  if (!path) return root;
  const parts = String(path)
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .map((p) => p.trim())
    .filter(Boolean);
  let cur = root;
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur) && /^\d+$/.test(part)) cur = cur[Number(part)];
    else cur = cur[part];
  }
  return cur;
}

/** 轻量日期格式化：支持 YYYY/yyyy MM DD/dd HH/hh mm ss SSS（其余字符原样输出） */
export function formatDate(date: Date, pattern: string): string {
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  const fallback = pattern && /yyyy|YYYY/.test(pattern) ? pattern : (pattern || 'YYYY-MM-DD HH:mm:ss');
  return String(fallback).replace(/YYYY|yyyy|SSS|MM|DD|dd|HH|hh|mm|ss|YY|yy/g, (token) => {
    switch (token) {
      case 'YYYY': case 'yyyy': return String(date.getFullYear());
      case 'YY': case 'yy': return String(date.getFullYear()).slice(-2);
      case 'MM': return pad(date.getMonth() + 1);
      case 'DD': case 'dd': return pad(date.getDate());
      case 'HH': case 'hh': return pad(date.getHours());
      case 'mm': return pad(date.getMinutes());
      case 'ss': return pad(date.getSeconds());
      case 'SSS': return pad(date.getMilliseconds(), 3);
      default: return token;
    }
  });
}

export function registerDataExecutors(register: RegisterFn) {
  register('data.setVariable', async (ctx) => {
    const name = ctx.config.name || (ctx.config as any).varName;
    const value = ctx.config.value;
    const varType = ctx.config.varType || 'auto';
    if (!name) { ctx.log('error', '❌ 缺少变量名'); return { value: null }; }

    // 表达式求值（整串就是表达式时按 JS 语义计算，失败则保留原字符串）
    let resolvedValue: any = value;
    try {
      let expr = String(value ?? '');
      // 整串含 {{...}} 的先把引用还原成纯值/表达式（如 "{{total}} + 10" → "25 + 10"、
      // "{{http_get_body}}" → 对象本体），否则 new Function 把它当非法 JS 抛弃，变量里存出一串 "{{...}}" 文本。
      const usesBraces = expr.includes('{{') && expr.includes('}}');
      if (usesBraces) {
        const vars: Record<string, any> = ctx.variables;
        // 路径整体若是合法 JS 表达式（{{i + 1}}），按表达式求值并把结果序列化回文本
        expr = expr.replace(/\{\{([^{}]+)\}\}/g, (_, raw) => {
          const inner = String(raw).trim();
          try {
            const pathNames = Object.keys(vars);
            const pathFn = new Function(...pathNames, `return (${inner})`);
            const v = pathFn(...pathNames.map(k => vars[k]));
            return typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v);
          } catch {
            // 不是 JS 表达式（如 {{列表.0}} / {{对象.字段}}）→ 点/下标路径取值
            const { found, value: pathValue } = resolveRuntimePath(vars, inner);
            if (found) {
              return typeof pathValue === 'object' && pathValue !== null ? JSON.stringify(pathValue) : String(pathValue);
            }
            ctx.log('warn', `⚠️ 引用了未定义的变量: ${inner}（按原样保留）`);
            return `{{${inner}}}`;
          }
        });
      }
      if (expr.trim()) {
        const varNames = Object.keys(ctx.variables);
        const fn = new Function(...varNames, `return (${expr})`);
        resolvedValue = fn(...varNames.map(k => ctx.variables[k]));
      }
    } catch {
      resolvedValue = value;
    }

    if (varType !== 'auto') {
      const typed = coerce(resolvedValue, varType);
      if (typed.error) ctx.log('warn', `⚠️ ${typed.error}（已按 ${JSON.stringify(resolvedValue)} 原值保存）`);
      else resolvedValue = typed.value;
    } else if (typeof resolvedValue === 'string' && /^-?\d+(\.\d+)?$/.test(resolvedValue.trim()) && resolvedValue.trim() !== '') {
      // 自动检测：纯数字文本转成数字（老流程 value="100" 不再存出字符串);
      // 文本 "007"/长编码这类仍可能被误转 —— 显式需要文本时在面板上选「字符串」类型）
      try { resolvedValue = Number(resolvedValue.trim()); } catch { /* 保持原样 */ }
    }

    ctx.setVariable(name, resolvedValue);
    ctx.log('success', `📝 变量 ${name} = ${JSON.stringify(resolvedValue)?.substring(0, 50)}`);
    return { value: resolvedValue, [name]: resolvedValue };
  });

  register('data.expression', async (ctx) => {
    const { expression } = ctx.config;
    const resultVariable = ctx.config.resultVariable || (ctx.config as any).resultVar;
    if (!expression) { ctx.log('error', '❌ 缺少表达式'); return { result: null }; }
    try {
      const varNames = Object.keys(ctx.variables);
      const varValues = varNames.map(k => ctx.variables[k]);
      const fn = new Function(...varNames, `return (${expression})`);
      const result = fn(...varValues);
      if (resultVariable) ctx.setVariable(resultVariable, result);
      ctx.log('success', `🔢 ${expression} = ${JSON.stringify(result)?.substring(0, 80)}`);
      return { result, ...(resultVariable ? { [resultVariable]: result } : {}) };
    } catch (err: any) {
      ctx.log('error', `❌ 表达式错误: ${err.message}`);
      return { result: null, error: err.message };
    }
  });

  register('data.stringOp', async (ctx) => {
    const cfg = ctx.config;
    const operation = String(cfg.operation || 'concat');
    // 面板字段 param1/param2（兼容旧流程里手写的 params="a|||b"，用 hasOwnProperty 判断，避免无意义的配置读取）
    const legacy = Object.prototype.hasOwnProperty.call(cfg, 'params') ? String((cfg as any).params ?? '') : '';
    const param1 = cfg.param1 !== undefined && cfg.param1 !== '' ? cfg.param1 : legacy.split('|||')[0] ?? '';
    const param2 = cfg.param2 !== undefined && cfg.param2 !== '' ? cfg.param2 : legacy.split('|||')[1] ?? '';
    const resultVariable = cfg.resultVariable || (cfg as any).resultVar;
    const inputRaw = cfg.input;
    const inputStr = typeof inputRaw === 'string' ? inputRaw : (inputRaw === undefined || inputRaw === null ? '' : JSON.stringify(inputRaw));
    let result: any = inputStr;

    try {
      switch (operation) {
        case 'concat':
          result = [inputStr, param1, param2].filter((v) => v !== undefined && v !== null && v !== '').join('');
          break;
        case 'replace':
          if (!param1) throw new Error('替换操作需要「参数1」作为查找内容');
          result = inputStr.split(String(param1)).join(String(param2 ?? ''));
          break;
        case 'regex': {
          if (!param1) throw new Error('正则操作需要「参数1」作为正则表达式');
          const re = new RegExp(String(param1), 'g');
          if (param2 === undefined || param2 === null || param2 === '') {
            const matches = inputStr.match(re);
            result = matches ? (matches.length > 1 ? matches : matches[0]) : null;
          } else {
            result = inputStr.replace(re, String(param2));
          }
          break;
        }
        case 'substring': {
          const start = Number(param1) || 0;
          const len = param2 === undefined || param2 === null || param2 === '' ? undefined : Number(param2);
          result = len === undefined ? inputStr.substring(start >= 0 ? start : Math.max(0, inputStr.length + start)) : inputStr.substr(start, len);
          break;
        }
        case 'split':
          result = inputStr.split(param1 === undefined || param1 === null || param1 === '' ? ',' : String(param1));
          break;
        case 'trim': {
          const mode = String(param1 || 'both').toLowerCase();
          if (mode === 'start') result = inputStr.replace(/^\s+/, '');
          else if (mode === 'end') result = inputStr.replace(/\s+$/, '');
          else result = inputStr.trim();
          break;
        }
        case 'case': {
          const mode = String(param1 || 'upper').toLowerCase();
          if (['lower', 'lowercase', '小写'].includes(mode)) result = inputStr.toLowerCase();
          else if (['capital', 'capitalize', '首字母大写'].includes(mode)) result = inputStr.charAt(0).toUpperCase() + inputStr.slice(1).toLowerCase();
          else result = inputStr.toUpperCase();
          break;
        }
        // 兼容旧值
        case 'toUpperCase': result = inputStr.toUpperCase(); break;
        case 'toLowerCase': result = inputStr.toLowerCase(); break;
        case 'length': result = inputStr.length; break;
        case 'join': {
          const arr = Array.isArray(inputRaw) ? inputRaw : JSON.parse(inputStr);
          result = Array.isArray(arr) ? arr.join(param1 === undefined || param1 === '' ? ',' : String(param1)) : inputStr;
          break;
        }
        default:
          ctx.log('warn', `⚠️ 未识别的字符串操作: ${operation}，已原样返回`);
      }
    } catch (err: any) {
      ctx.log('error', `❌ 字符串操作失败: ${err.message}`);
      return { result: null, error: err.message };
    }

    if (resultVariable) ctx.setVariable(resultVariable, result);
    ctx.log('success', `✂️ 字符串${operation}: ${JSON.stringify(result)?.substring(0, 60) ?? String(result).substring(0, 60)}`);
    return { result, ...(resultVariable ? { [resultVariable]: result } : {}) };
  });

  register('data.dateOp', async (ctx) => {
    const cfg = ctx.config;
    const operation = String(cfg.operation || 'now');
    const pattern = String(cfg.format || 'YYYY-MM-DD HH:mm:ss');
    const offsetDays = Number(cfg.offset) || 0;
    const resultVariable = cfg.resultVariable || (cfg as any).resultVar;
    const base = new Date();
    let result: any;

    try {
      switch (operation) {
        case 'now':
          result = formatDate(new Date(base.getTime() + offsetDays * 86400000), pattern);
          break;
        case 'format':
          // 有输入日期字符串则格式化它，否则格式化当前时间（可带偏移）
          if (cfg.input) {
            const d = new Date(String(cfg.input).replace(/-/g, '/'));
            if (Number.isNaN(d.getTime())) throw new Error(`无法解析日期: ${cfg.input}`);
            result = formatDate(d, pattern);
          } else {
            result = formatDate(new Date(base.getTime() + offsetDays * 86400000), pattern);
          }
          break;
        case 'calculate':
          result = formatDate(new Date(base.getTime() + offsetDays * 86400000), pattern);
          break;
        case 'parse': {
          if (!cfg.input) throw new Error('解析日期需要填写「日期字符串」');
          const d = new Date(String(cfg.input).replace(/-/g, '/'));
          if (Number.isNaN(d.getTime())) throw new Error(`无法解析日期: ${cfg.input}`);
          result = pattern === 'YYYY-MM-DD HH:mm:ss' ? d.toISOString() : formatDate(d, pattern);
          break;
        }
        // 兼容旧值
        case 'timestamp': result = base.getTime(); break;
        case 'year': result = base.getFullYear(); break;
        case 'month': result = base.getMonth() + 1; break;
        case 'day': result = base.getDate(); break;
        case 'formatted': result = formatDate(new Date(base.getTime() + offsetDays * 86400000), pattern); break;
        default:
          result = formatDate(base, pattern);
      }
    } catch (err: any) {
      ctx.log('error', `❌ 日期操作失败: ${err.message}`);
      return { date: null, result: null, error: err.message };
    }

    if (resultVariable) ctx.setVariable(resultVariable, result);
    ctx.log('success', `📅 日期${operation}: ${result}`);
    // result 为兼容旧流程保留（{{data_dateOp_result}}）
    return { date: result, result, ...(resultVariable ? { [resultVariable]: result } : {}) };
  });

  register('data.jsonParse', async (ctx) => {
    const cfg = ctx.config;
    const operation = String(cfg.operation || 'parse');
    const path = String(cfg.path || '');
    const resultVariable = cfg.resultVariable || (cfg as any).resultVar;
    const input = cfg.input ?? cfg.json;

    try {
      let result: any;
      if (operation === 'stringify') {
        result = typeof input === 'string' ? JSON.stringify(JSON.parse(input)) : JSON.stringify(input ?? null);
      } else {
        // parse / extract：输入可以是 JSON 字符串，也可以是已经是对象/数组的变量
        let data = input;
        if (typeof input === 'string') {
          const trimmed = input.trim();
          data = trimmed === '' ? null : JSON.parse(trimmed);
        }
        result = operation === 'extract' ? resolveJsonPath(data, path) : (path ? resolveJsonPath(data, path) : data);
        if (operation === 'extract' && result === undefined) {
          throw new Error(`字段路径不存在: ${path}`);
        }
      }
      if (resultVariable) ctx.setVariable(resultVariable, result);
      ctx.log('success', `📦 JSON${operation}: ${JSON.stringify(result)?.substring(0, 80)}`);
      return { result, ...(resultVariable ? { [resultVariable]: result } : {}) };
    } catch (err: any) {
      ctx.log('error', `❌ JSON解析错误: ${err.message}`);
      return { result: null, error: err.message };
    }
  });

  // ==================== 列表 / 字典 / 正则 / 编码 / 数学 ====================

  register('data.listOp', async (ctx) => {
    const listVar = ctx.config.listVar;
    const operation = ctx.config.operation || 'append';
    const value = ctx.config.value;
    const index = Number(ctx.config.index ?? 0);
    const resultVar = ctx.config.resultVariable;

    let list = asList(resolveRef(ctx, listVar));
    let result: any = null;
    const at = (i: number) => (i < 0 ? list.length + i : i);
    switch (operation) {
      case 'create':
        list = asList(value);
        result = list;
        break;
      case 'append':
        list.push(value);
        result = list;
        break;
      case 'insert': {
        const i = Math.max(0, Math.min(list.length, at(index)));
        list.splice(i, 0, value);
        result = list;
        break;
      }
      case 'remove': {
        const i = at(index);
        if (i < 0 || i >= list.length) ctx.log('warn', `ℹ️ 位置 ${index} 超出列表范围（共 ${list.length} 项），未删除`);
        else list.splice(i, 1);
        result = list;
        break;
      }
      case 'get':
        result = list[at(index)];
        break;
      case 'set': {
        const i = at(index);
        if (i < 0 || i >= list.length) ctx.log('warn', `ℹ️ 位置 ${index} 超出列表范围（共 ${list.length} 项），未修改`);
        else list[i] = value;
        result = list;
        break;
      }
      case 'length':
        result = list.length;
        break;
      case 'contains':
        result = list.some((v) => JSON.stringify(v) === JSON.stringify(value) || String(v) === String(value));
        break;
      case 'indexOf':
        result = list.findIndex((v) => JSON.stringify(v) === JSON.stringify(value) || String(v) === String(value));
        break;
      case 'sort':
        list.sort(sortValues);
        result = list;
        break;
      case 'reverse':
        list.reverse();
        result = list;
        break;
      case 'unique':
        list = list.filter((v, i) => list.findIndex((x) => JSON.stringify(x) === JSON.stringify(v)) === i);
        result = list;
        break;
      case 'merge':
        list = list.concat(asList(value));
        result = list;
        break;
      case 'slice': {
        const start = at(index);
        const end = Number(value);
        list = list.slice(start, Number.isFinite(end) && end > 0 ? end : undefined);
        result = list;
        break;
      }
      case 'join':
        result = list.map((v) => (v === null || v === undefined ? '' : String(v))).join(value === undefined ? ',' : String(value));
        break;
      default:
        ctx.log('warn', `ℹ️ 未知列表操作: ${operation}`);
        result = list;
    }
    if (resultVar) ctx.setVariable(resultVar, result);
    if (Array.isArray(result)) ctx.setVariable(resultVar || listVar, result);
    ctx.log('success', `📋 列表${operation}：${Array.isArray(result) ? result.length + ' 项' : JSON.stringify(result)?.slice(0, 80)}`);
    return { list, result };
  });

  register('data.dictOp', async (ctx) => {
    const dictVar = ctx.config.dictVar;
    const operation = ctx.config.operation || 'set';
    const key = ctx.config.key;
    const value = ctx.config.value;
    const resultVar = ctx.config.resultVariable;

    let dict = asDict(resolveRef(ctx, dictVar));
    let result: any = null;
    switch (operation) {
      case 'create':
        dict = asDict(value);
        result = dict;
        break;
      case 'set':
        if (key === undefined || key === '') ctx.log('warn', 'ℹ️ 未填键名，未写入');
        else dict[String(key)] = value;
        result = dict;
        break;
      case 'get':
        result = dict[String(key ?? '')];
        break;
      case 'remove':
        delete dict[String(key ?? '')];
        result = dict;
        break;
      case 'keys':
        result = Object.keys(dict);
        break;
      case 'values':
        result = Object.values(dict);
        break;
      case 'has':
        result = Object.prototype.hasOwnProperty.call(dict, String(key ?? ''));
        break;
      case 'merge':
        dict = { ...dict, ...asDict(value) };
        result = dict;
        break;
      case 'length':
        result = Object.keys(dict).length;
        break;
      default:
        ctx.log('warn', `ℹ️ 未知字典操作: ${operation}`);
        result = dict;
    }
    if (resultVar) ctx.setVariable(resultVar, result);
    if (result && typeof result === 'object' && !Array.isArray(result)) ctx.setVariable(resultVar || dictVar, result);
    ctx.log('success', `📖 字典${operation}：${typeof result === 'object' ? JSON.stringify(result).slice(0, 80) : String(result)}`);
    return { dict, result };
  });

  register('data.regex', async (ctx) => {
    const input = ctx.config.input;
    const pattern = ctx.config.pattern;
    const operation = ctx.config.operation || 'extract';
    const replacement = ctx.config.replacement;
    const group = Number(ctx.config.group ?? 0);
    const resultVar = ctx.config.resultVariable;

    const text = input === undefined || input === null ? '' : String(input);
    let result: any = null;
    let matches: any[] = [];
    if (!pattern) {
      ctx.log('warn', 'ℹ️ 未填写正则表达式，原样返回输入');
      if (resultVar) ctx.setVariable(resultVar, text);
      return { result: text, matches };
    }
    let re: RegExp;
    try {
      re = new RegExp(String(pattern), 'g');
    } catch (err: any) {
      ctx.log('warn', `ℹ️ 正则表达式非法（${err.message}），原样返回输入`);
      if (resultVar) ctx.setVariable(resultVar, text);
      return { result: text, matches };
    }
    const pick = (m: RegExpExecArray) => (group > 0 && m[group] !== undefined ? m[group] : m[0]);
    if (operation === 'extract') {
      const m = re.exec(text);
      result = m ? pick(m) : '';
    } else if (operation === 'findAll') {
      for (let m = re.exec(text); m; m = re.exec(text)) {
        matches.push(pick(m));
        if (m.index === re.lastIndex) re.lastIndex++;
      }
      result = matches;
    } else if (operation === 'replace') {
      result = text.replace(new RegExp(String(pattern), 'g'), replacement === undefined ? '' : String(replacement));
    } else if (operation === 'test') {
      result = new RegExp(String(pattern)).test(text);
    } else if (operation === 'split') {
      result = text.split(new RegExp(String(pattern)));
      matches = result as any[];
    }
    if (resultVar) ctx.setVariable(resultVar, result);
    ctx.log('success', `🔤 正则${operation}：${typeof result === 'object' ? JSON.stringify(result).slice(0, 80) : String(result).slice(0, 80)}`);
    return { result, matches };
  });

  register('data.encode', async (ctx) => {
    const input = ctx.config.input;
    const operation = ctx.config.operation || 'base64Encode';
    const resultVar = ctx.config.resultVariable;

    const bytes = (s: string): Uint8Array => {
      if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
      return new Uint8Array(Buffer.from(s, 'utf-8'));
    };
    const fromBytes = (b: Uint8Array): string => {
      if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8', { fatal: false }).decode(b);
      return Buffer.from(b).toString('utf-8');
    };
    let result: any = null;
    try {
      switch (operation) {
        case 'base64Encode': result = bytesToBase64(bytes(String(input ?? ''))); break;
        case 'base64Decode': result = fromBytes(base64ToBytes(String(input ?? ''))); break;
        case 'urlEncode': result = encodeURIComponent(String(input ?? '')); break;
        case 'urlDecode': result = decodeURIComponent(String(input ?? '')); break;
        case 'htmlEncode': result = htmlEncode(String(input ?? '')); break;
        case 'htmlDecode': result = htmlDecode(String(input ?? '')); break;
        case 'hexEncode': result = Array.from(bytes(String(input ?? ''))).map((b) => b.toString(16).padStart(2, '0')).join(''); break;
        case 'hexDecode': {
          const hex = String(input ?? '').replace(/[^0-9a-fA-F]/g, '');
          const arr = new Uint8Array(Math.floor(hex.length / 2));
          for (let i = 0; i < arr.length; i++) arr[i] = parseInt(hex.substr(i * 2, 2), 16);
          result = fromBytes(arr);
          break;
        }
        case 'toNumber': {
          const n = Number(String(input ?? '').trim());
          result = Number.isNaN(n) ? 0 : n;
          if (Number.isNaN(n)) ctx.log('warn', `ℹ️ 无法转为数字，已置 0：${String(input).slice(0, 40)}`);
          break;
        }
        case 'toString': result = input === undefined || input === null ? '' : (typeof input === 'object' ? JSON.stringify(input) : String(input)); break;
        case 'toBoolean': {
          const s = String(input ?? '').trim().toLowerCase();
          result = ['true', '1', 'yes', 'y', '是', '真'].includes(s);
          break;
        }
        case 'jsonStringify': result = JSON.stringify(input ?? null); break;
        case 'jsonParse': result = JSON.parse(String(input ?? '')); break;
        default: ctx.log('warn', `ℹ️ 未知转换方式: ${operation}`); result = input ?? '';
      }
    } catch (err: any) {
      ctx.log('warn', `ℹ️ 转换失败（原样返回）：${err.message}`);
      result = input ?? '';
    }
    const text = result === null || result === undefined ? '' : (typeof result === 'object' ? JSON.stringify(result) : String(result));
    if (resultVar) ctx.setVariable(resultVar, result);
    ctx.log('success', `🔣 ${operation} → ${text.slice(0, 80)}`);
    return { result, text };
  });

  register('data.mathOp', async (ctx) => {
    const operation = ctx.config.operation || 'round';
    const number1 = ctx.config.number1;
    const number2 = ctx.config.number2;
    const precision = Number(ctx.config.precision ?? 2);
    const resultVar = ctx.config.resultVariable;

    const n1 = Number(number1);
    const n2 = Number(number2);
    const digits = Number.isFinite(precision) ? Math.max(0, Math.min(10, precision)) : 2;
    const round = (v: number) => Math.round(v * Math.pow(10, digits)) / Math.pow(10, digits);
    let result = 0;
    switch (operation) {
      case 'round': result = round(n1); break;
      case 'floor': result = Math.floor(n1); break;
      case 'ceil': result = Math.ceil(n1); break;
      case 'abs': result = Math.abs(n1); break;
      case 'sqrt': result = n1 < 0 ? 0 : round(Math.sqrt(n1)); break;
      case 'pow': result = round(Math.pow(n1, n2)); break;
      case 'min': result = Math.min(n1, n2); break;
      case 'max': result = Math.max(n1, n2); break;
      case 'random': result = round(Math.random()); break;
      case 'randomInt': {
        const lo = Math.ceil(n1);
        const hi = Math.floor(n2);
        result = hi > lo ? lo + Math.floor(Math.random() * (hi - lo + 1)) : lo;
        break;
      }
      default: ctx.log('warn', `ℹ️ 未知运算: ${operation}`); result = n1;
    }
    if (!Number.isFinite(result)) { ctx.log('warn', `ℹ️ ${operation} 的计算结果无效，已置 0`); result = 0; }
    if (resultVar) ctx.setVariable(resultVar, result);
    ctx.log('success', `🧮 ${operation}(${number1}${operation === 'pow' || operation === 'min' || operation === 'max' || operation === 'randomInt' ? ', ' + number2 : ''}) = ${result}`);
    return { result };
  });

  register('data.random', async (ctx) => {
    const mode = ctx.config.mode || 'uuid';
    const chars = String(ctx.config.charset || 'alnum');
    const length = Number(ctx.config.length);
    const resultVar = ctx.config.resultVariable;
    let value = '';
    if (mode === 'uuid') {
      // 优先用平台 CSPRNG；老环境退回拼装（仍是 128 位随机十六进制）
      const c = (globalThis as any).crypto;
      value = c?.randomUUID ? c.randomUUID() : uuidFromRandomBytes();
    } else {
      value = randomString(Number.isFinite(length) && length > 0 ? Math.min(length, 4096) : 8, chars);
    }
    if (resultVar) ctx.setVariable(resultVar, value);
    ctx.log('success', `🎲 已生成${mode === 'uuid' ? '唯一ID' : '随机字符串'}：${value}`);
    return { value };
  });
}
