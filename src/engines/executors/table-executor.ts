/**
 * 数据表执行器（对齐影刀「数据表格」的概念）。
 *
 * 数据表模型（四个字段大小写都兼容，便于和 Excel/JSON 数据互通）：
 *   { columns: ['姓名','年龄'], rows: [['张三', 18], ['李四', 20]] }
 * 也接受：
 *   - 对象数组 [{'姓名':'张三'}]（自动取键当列）
 *   - 二维数组 [['姓名','年龄'],['张三',18]]（首行当表头）
 *   - 上述任意形式的 JSON 字符串
 */
import { ExecutionContext } from './activity-router';
import { getApi, resolveDataRef, bytesToBase64, toCsv } from './io-helpers';
import { buildXlsx } from '../../utils/xlsx';

type RegisterFn = (type: string, fn: (ctx: ExecutionContext) => Promise<any>) => void;

export interface RpaTable {
  columns: string[];
  rows: any[][];
}

/** 把各种形态的数据统一成 { columns, rows } */
export function normalizeTable(value: any): RpaTable {
  let data = value;
  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (!trimmed) return { columns: [], rows: [] };
    try { data = JSON.parse(trimmed); } catch { return { columns: ['内容'], rows: [[data]] }; }
  }
  if (!data || typeof data !== 'object') return { columns: [], rows: [] };
  // 已经是标准表
  const cols = (data as any).columns || (data as any).Columns || (data as any).headers;
  const rows = (data as any).rows || (data as any).Rows || (data as any).data;
  if (Array.isArray(cols) && Array.isArray(rows)) {
    const columns = cols.map((c: any) => String(c));
    return {
      columns,
      rows: rows.map((r: any) => (Array.isArray(r) ? columns.map((_, i) => r[i] ?? '') : [r])),
    };
  }
  if (Array.isArray(data)) {
    if (!data.length) return { columns: [], rows: [] };
    const first = data[0];
    if (Array.isArray(first)) {
      const columns = (first as any[]).map((c) => String(c));
      return { columns, rows: (data as any[][]).slice(1).map((r) => columns.map((_, i) => r[i] ?? '')) };
    }
    if (typeof first === 'object') {
      const columns = [...new Set((data as any[]).flatMap((r) => Object.keys(r || {})))];
      return { columns, rows: (data as any[]).map((r) => columns.map((c) => r?.[c] ?? '')) };
    }
    return { columns: ['内容'], rows: (data as any[]).map((v) => [v]) };
  }
  return { columns: [], rows: [] };
}

/** 面板给的「数据行」：JSON 数组 / {列名:值} / 逗号分隔文本 都能吃 */
export function parseRowValues(raw: any, columns: string[]): any[] {
  let data = raw;
  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (!trimmed) return columns.map(() => '');
    if (/^[[{]/.test(trimmed)) {
      try { data = JSON.parse(trimmed); } catch { data = trimmed; }
    } else {
      data = trimmed.split(',').map((s) => s.trim());
    }
  }
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    // 对象按列名映射；表里没有的列补进去（调用方负责写回列名）
    return columns.map((c) => (data as any)[c] ?? '');
  }
  return [data];
}

/** 行里没有的列名（对象式数据行会用上） */
export function extraColumns(raw: any, columns: string[]): string[] {
  if (typeof raw !== 'string' || !/^\s*\{/.test(raw)) return [];
  try {
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return [];
    return Object.keys(obj).filter((k) => !columns.includes(k));
  } catch { return []; }
}

/** 列引用：列名 或 0 基列序号（支持负数是倒数） */
export function columnIndex(table: RpaTable, column: any): number {
  if (column === undefined || column === null || column === '') return -1;
  const asNum = Number(column);
  if (String(column).trim() !== '' && Number.isInteger(asNum)) {
    const idx = asNum < 0 ? table.columns.length + asNum : asNum;
    return idx >= 0 && idx < table.columns.length ? idx : -1;
  }
  return table.columns.findIndex((c) => c === String(column));
}

/**
 * 单元格比较：两边都是数字按数字比，否则按字符串比（中文用 localeCompare）。
 * 这是筛选/排序共用的比较规则，避免 '10' < '9' 这种字符串陷阱。
 */
export function compareCells(a: any, b: any): number {
  const na = typeof a === 'number' ? a : Number(String(a ?? '').trim());
  const nb = typeof b === 'number' ? b : Number(String(b ?? '').trim());
  const aIsNum = String(a ?? '').trim() !== '' && !Number.isNaN(na);
  const bIsNum = String(b ?? '').trim() !== '' && !Number.isNaN(nb);
  if (aIsNum && bIsNum) return na === nb ? 0 : na < nb ? -1 : 1;
  return String(a ?? '').localeCompare(String(b ?? ''), 'zh-CN');
}

/** 按运算符判断单元格是否命中筛选条件 */
export function matchCell(cell: any, operator: string, value: any): boolean {
  const text = String(cell ?? '');
  switch (operator) {
    case 'equals': return compareCells(cell, value) === 0;
    case 'notEquals': return compareCells(cell, value) !== 0;
    case 'contains': return text.includes(String(value ?? ''));
    case 'notContains': return !text.includes(String(value ?? ''));
    case 'gt': return compareCells(cell, value) > 0;
    case 'ge': return compareCells(cell, value) >= 0;
    case 'lt': return compareCells(cell, value) < 0;
    case 'le': return compareCells(cell, value) <= 0;
    case 'empty': return text.trim() === '';
    case 'notEmpty': return text.trim() !== '';
    default: return true;
  }
}

function writeTable(ctx: ExecutionContext, resultVar: string | undefined, table: RpaTable) {
  if (resultVar) ctx.setVariable(resultVar, table);
  return table;
}

export function registerTableExecutors(register: RegisterFn) {
  register('table.create', async (ctx) => {
    const rawColumns = ctx.config.columns;
    const resultVar = ctx.config.resultVariable;
    const columns = String(rawColumns ?? '')
      .split(/[,，\n]/)
      .map((c) => c.trim())
      .filter(Boolean);
    if (!columns.length) {
      ctx.log('warn', 'ℹ️ 没有解析到列名，已按「列1」创建空表（列名用英文逗号分隔，如：姓名,年龄）');
      columns.push('列1');
    }
    const table = writeTable(ctx, resultVar, { columns, rows: [] });
    ctx.log('success', `✅ 已创建数据表：${columns.length} 列（${columns.join('、')}）`);
    return { table, columns, rowCount: 0 };
  });

  register('table.addRow', async (ctx) => {
    const tableVar = ctx.config.tableVar;
    const values = ctx.config.values;
    const position = ctx.config.position || 'append';
    const resultVar = ctx.config.resultVariable;

    const table = normalizeTable(resolveDataRef(ctx, tableVar));
    if (!table.columns.length) {
      ctx.log('warn', 'ℹ️ 变量里还不是数据表，已按这一行的内容自动建列（想要固定列名请先用「创建数据表」）');
    }
    for (const name of extraColumns(values, table.columns)) table.columns.push(name);
    const row = parseRowValues(values, table.columns);
    while (table.columns.length < row.length) table.columns.push(`列${table.columns.length + 1}`);
    const normalized = table.columns.map((_, i) => row[i] ?? '');
    if (position === 'prepend') table.rows.unshift(normalized);
    else table.rows.push(normalized);
    const rowIndex = position === 'prepend' ? 0 : table.rows.length - 1;
    writeTable(ctx, resultVar, table);
    ctx.log('success', `✅ 已${position === 'prepend' ? '插入到首行' : '追加一行'}（第 ${rowIndex} 行，共 ${table.rows.length} 行）`);
    return { table, rowIndex };
  });

  register('table.read', async (ctx) => {
    const tableVar = ctx.config.tableVar;
    const mode = ctx.config.mode || 'cell';
    const rowIndex = Number(ctx.config.rowIndex ?? 0);
    const column = ctx.config.column;
    const resultVar = ctx.config.resultVariable;

    const table = normalizeTable(resolveDataRef(ctx, tableVar));
    const col = columnIndex(table, column);
    let value: any = null;
    if (mode === 'count') {
      value = table.rows.length;
    } else if (mode === 'columns') {
      value = table.columns;
    } else if (mode === 'row') {
      const idx = rowIndex < 0 ? table.rows.length + rowIndex : rowIndex;
      value = table.rows[idx] ?? [];
      if (value.length === undefined) value = [];
    } else if (mode === 'column') {
      if (col < 0) {
        ctx.log('warn', `ℹ️ 没找到列「${column ?? ''}」（可用列：${table.columns.join('、') || '无'}）`);
      } else {
        value = table.rows.map((r) => r[col] ?? '');
      }
    } else {
      const idx = rowIndex < 0 ? table.rows.length + rowIndex : rowIndex;
      if (col < 0) {
        ctx.log('warn', `ℹ️ 没找到列「${column ?? ''}」（可用列：${table.columns.join('、') || '无'}）`);
      } else {
        value = (table.rows[idx] ?? [])[col] ?? '';
      }
    }
    if (resultVar) ctx.setVariable(resultVar, value);
    ctx.log('success', `✅ 读取数据表 ${mode === 'count' ? '行数' : mode}：${typeof value === 'object' ? JSON.stringify(value).slice(0, 80) : String(value)}`);
    return { value };
  });

  register('table.filter', async (ctx) => {
    const tableVar = ctx.config.tableVar;
    const column = ctx.config.column;
    const operator = ctx.config.operator || 'equals';
    const value = ctx.config.value;
    const resultVar = ctx.config.resultVariable;

    const table = normalizeTable(resolveDataRef(ctx, tableVar));
    const col = columnIndex(table, column);
    if (col < 0) {
      ctx.log('warn', `ℹ️ 没找到列「${column ?? ''}」，未筛选（可用列：${table.columns.join('、') || '无'}）`);
      writeTable(ctx, resultVar, table);
      return { table, count: table.rows.length };
    }
    const rows = table.rows.filter((r) => matchCell(r[col], String(operator), value));
    const out = { columns: [...table.columns], rows };
    writeTable(ctx, resultVar, out);
    ctx.log('success', `✅ 筛选完成：${table.rows.length} → ${rows.length} 行（条件：${String(column) } ${operator} ${String(value ?? '')}）`);
    return { table: out, count: rows.length };
  });

  register('table.transform', async (ctx) => {
    const tableVar = ctx.config.tableVar;
    const operation = ctx.config.operation || 'sort';
    const column = ctx.config.column;
    const order = ctx.config.order || 'asc';
    const numeric = ctx.config.numeric === true;
    const limit = Number(ctx.config.limit ?? 0);
    const resultVar = ctx.config.resultVariable;

    const table = normalizeTable(resolveDataRef(ctx, tableVar));
    let rows = [...table.rows];
    const col = columnIndex(table, column);
    if (operation === 'sort') {
      if (col < 0 && column !== undefined && String(column) !== '') {
        ctx.log('warn', `ℹ️ 没找到排序列「${column}」，未排序（可用列：${table.columns.join('、') || '无'}）`);
      } else {
        const key = col < 0 ? 0 : col;
        rows.sort((a, b) => {
          const r = numeric ? compareCells(a[key], b[key]) : String(a[key] ?? '').localeCompare(String(b[key] ?? ''), 'zh-CN');
          return order === 'desc' ? -r : r;
        });
      }
    } else if (operation === 'unique') {
      const key = col < 0 ? -1 : col;
      const seen = new Set<string>();
      rows = rows.filter((r) => {
        const k = key < 0 ? JSON.stringify(r) : String(r[key] ?? '');
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    } else if (operation === 'reverse') {
      rows.reverse();
    } else if (operation === 'limit') {
      rows = limit > 0 ? rows.slice(0, limit) : rows;
    }
    const out = { columns: [...table.columns], rows };
    writeTable(ctx, resultVar, out);
    ctx.log('success', `✅ 数据表变换（${operation}）：${table.rows.length} → ${rows.length} 行`);
    return { table: out, count: rows.length };
  });

  register('table.export', async (ctx) => {
    const tableVar = ctx.config.tableVar;
    const filePath = ctx.config.filePath;
    const format = ctx.config.format || 'auto';
    const sheetName = ctx.config.sheetName || 'Sheet1';
    const includeHeader = ctx.config.includeHeader !== false;
    const resultVar = ctx.config.resultVariable;

    const table = normalizeTable(resolveDataRef(ctx, tableVar));
    const rowsData = includeHeader ? [table.columns, ...table.rows] : table.rows;
    if (!filePath) {
      ctx.log('warn', 'ℹ️ 未指定导出路径，跳过导出（数据表仍在变量里）');
      return { filePath: '', rows: rowsData.length };
    }
    const lower = String(filePath).toLowerCase();
    const useXlsx = format === 'xlsx' || (format === 'auto' && !lower.endsWith('.csv'));
    const api = getApi();
    let content: string;
    let encoding = 'utf-8';
    if (useXlsx) {
      const bytes = await buildXlsx([{ name: sheetName, rows: rowsData.length ? rowsData : [table.columns || ['']] }]);
      content = bytesToBase64(bytes);
      encoding = 'base64';
    } else {
      // 表头已经在 rowsData 里了，这里不能再让 toCsv 去掉一行
      content = toCsv(rowsData, ',', true) + '\r\n';
    }
    if (!api?.writeFile) {
      ctx.log('warn', 'ℹ️ 导出数据表需要 Electron 环境（无桌面版时数据仍保留在变量里）');
      return { filePath, rows: rowsData.length };
    }
    const res = await api.writeFile(filePath, content, { encoding, mode: 'overwrite' });
    if (res && res.success === false) {
      ctx.log('warn', `ℹ️ 写入失败：${res.error || '未知原因'}`);
      return { filePath, rows: rowsData.length };
    }
    if (resultVar) ctx.setVariable(resultVar, filePath);
    ctx.log('success', `✅ 已导出 ${table.rows.length} 行到 ${filePath}（${useXlsx ? 'xlsx' : 'csv'}）`);
    return { filePath, rows: rowsData.length };
  });

  register('table.fromJson', async (ctx) => {
    const raw = ctx.config.input;
    const dataPath = String(ctx.config.dataPath ?? '').trim();
    const columnsRaw = String(ctx.config.columns ?? '').trim();
    const resultVar = ctx.config.resultVariable || 'dataTable';

    // 输入既可以是已经解析好的对象，也可以是 JSON 文本
    let data: any = raw;
    if (typeof data === 'string') {
      const text = data.trim();
      if (!text) {
        ctx.log('warn', 'ℹ️ 「JSON / 数据」是空的，已生成空数据表');
        return { table: { columns: [], rows: [] }, columns: [], rowCount: 0 };
      }
      try {
        data = JSON.parse(text);
      } catch (err: any) {
        ctx.log('error', `❌ 这不是合法的 JSON：${err.message}`);
        return { table: { columns: [], rows: [] }, columns: [], rowCount: 0, error: 'JSON 解析失败' };
      }
    }

    // 接口常见形态：{ code: 0, data: { list: [...] } } —— 让用户填路径取到那一层
    if (dataPath) {
      const value = resolveJsonPathLite(data, dataPath);
      if (value === undefined) {
        ctx.log('error', `❌ 取值路径「${dataPath}」在数据里不存在`);
        return { table: { columns: [], rows: [] }, columns: [], rowCount: 0, error: '路径不存在' };
      }
      data = value;
    } else if (data && typeof data === 'object' && !Array.isArray(data)) {
      // 没填路径时，若对象里只有一个数组字段（如 {data:[...]}），自动取它，省得用户猜
      const arrayFields = Object.entries(data).filter(([, v]) => Array.isArray(v));
      if (arrayFields.length === 1) {
        ctx.log('info', `ℹ️ 数据只有「${arrayFields[0][0]}」一个列表字段，已自动取它（也可用「取值路径」显式指定）`);
        data = arrayFields[0][1];
      }
    }

    let table = normalizeTable(data);
    if (columnsRaw) {
      const wanted = columnsRaw.split(',').map((s) => s.trim()).filter(Boolean);
      if (wanted.length) {
        const indexOf = (name: string) => table.columns.indexOf(name);
        table = {
          columns: wanted,
          rows: table.rows.map((r) => wanted.map((name) => {
            const i = indexOf(name);
            return i >= 0 ? r[i] : '';
          })),
        };
      }
    }

    writeTable(ctx, resultVar, table);
    if (table.rows.length === 0) {
      ctx.log('warn', '⚠️ 没有解析出任何数据行：确认「取值路径」指到了真的列表上');
    } else {
      ctx.log('success', `✅ 已生成数据表：${table.rows.length} 行 × ${table.columns.length} 列（列名：${table.columns.join('、')}）`);
    }
    return { table, columns: table.columns, rowCount: table.rows.length };
  });

  register('table.toList', async (ctx) => {
    const tableVar = ctx.config.tableVar;
    const resultVar = ctx.config.resultVariable || 'rowList';
    const table = normalizeTable(resolveDataRef(ctx, tableVar));
    if (!table.columns.length) {
      ctx.log('warn', 'ℹ️ 数据表是空的（没有列名），结果为空列表');
      ctx.setVariable(resultVar, []);
      return { list: [], count: 0 };
    }
    // 表头当键：遍历时写 {{item.列名}} 就能取值，比记「第几列」稳
    const list = table.rows.map((r) => {
      const obj: Record<string, any> = {};
      table.columns.forEach((c, i) => { obj[c] = r[i] ?? ''; });
      return obj;
    });
    ctx.setVariable(resultVar, list);
    ctx.log('success', `✅ 已转成 ${list.length} 个对象，存入 {{${resultVar}}}（遍历时用 {{item.列名}}）`);
    return { list, count: list.length };
  });
}

/** 轻量 JSON 路径求值（a.b[0].c）；不依赖外部工具，路径写错时返回 undefined 让调用方报错 */
function resolveJsonPathLite(data: any, path: string): any {
  if (!path) return data;
  const normalized = path.replace(/\[(\d+)\]/g, '.$1');
  let cur = data;
  for (const seg of normalized.split('.').map((s) => s.trim()).filter(Boolean)) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[seg];
  }
  return cur;
}
