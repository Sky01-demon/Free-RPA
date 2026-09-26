import { ExecutionContext } from './activity-router';
import { readXlsx, buildXlsx, toRows, parseRange, zipFiles, unzip } from '../../utils/xlsx';
import { getApi, resolveDataRef as resolveRef, base64ToBytes, bytesToBase64, toCsv } from './io-helpers';

type RegisterFn = (type: string, fn: (ctx: ExecutionContext) => Promise<any>) => void;

/** 面板上的「数据变量」：空值视作空数组（表格类组件统一行为） */
function resolveDataRef(ctx: ExecutionContext, raw: any): any {
  const v = resolveRef(ctx, raw);
  return v === undefined ? [] : v;
}

/** 支持引号、逗号内转义的 CSV 解析 */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const src = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field); field = '';
    } else if (ch === '\n') {
      row.push(field); field = '';
      rows.push(row); row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

function rowsToObjects(rows: string[][], headers: string[]): Record<string, string>[] {
  return rows.map((r) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => { obj[h || `列${i + 1}`] = r[i] ?? ''; });
    return obj;
  });
}

export function registerFileExecutors(register: RegisterFn) {
  register('file.readFile', async (ctx) => {
    const cfg = ctx.config;
    const filePath = cfg.filePath || cfg.path;
    const encoding = cfg.encoding || 'utf-8';
    const resultVar = cfg.resultVar;
    ctx.log('info', `📄 读取文件: ${filePath || '未指定'} (${encoding})`);
    if (!filePath) { ctx.log('error', '❌ 缺少文件路径'); return { content: null, path: '' }; }

    const api = getApi();
    if (api?.readFile) {
      try {
        const content = await api.readFile(filePath, encoding);
        const text = typeof content === 'string' ? content : String(content ?? '');
        if (resultVar) ctx.setVariable(resultVar, text);
        ctx.log('success', `✅ 读取成功 (${text.length} 字符)`);
        return { content: text, path: filePath };
      } catch (err: any) {
        ctx.log('error', `❌ 读取失败: ${err.message}`);
        return { content: null, path: filePath, error: err.message };
      }
    }

    if (/^https?:\/\//.test(filePath)) {
      try {
        const res = await fetch(filePath);
        const content = await res.text();
        if (resultVar) ctx.setVariable(resultVar, content);
        ctx.log('success', `✅ 读取成功 (${content.length} 字符)`);
        return { content, path: filePath };
      } catch (err: any) {
        ctx.log('error', `❌ 读取失败: ${err.message}`);
        return { content: null, path: filePath, error: err.message };
      }
    }

    ctx.log('warn', 'ℹ️ 文件读取需要 Electron 环境或 HTTP URL');
    return { content: '' };
  });

  register('file.writeFile', async (ctx) => {
    const cfg = ctx.config;
    const filePath = cfg.filePath || cfg.path;
    const content = cfg.content;
    const mode = cfg.mode || 'overwrite';
    const encoding = cfg.encoding || 'utf-8';
    ctx.log('info', `📝 ${mode === 'append' ? '追加' : '写入'}文件: ${filePath || '未指定'} (${encoding})`);
    if (!filePath) { ctx.log('error', '❌ 缺少文件路径'); return { success: false, path: '' }; }

    const api = getApi();
    if (api?.writeFile) {
      try {
        await api.writeFile(filePath, content, { mode, encoding });
        ctx.log('success', `✅ 写入成功`);
        return { success: true, path: filePath };
      } catch (err: any) {
        ctx.log('error', `❌ 写入失败: ${err.message}`);
        return { success: false, path: filePath, error: err.message };
      }
    }

    if (typeof document === 'undefined') { ctx.log('warn', 'ℹ️ 文件写入需要 Electron 环境'); return { success: false }; }
    try {
      const blob = new Blob([content ?? ''], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filePath || 'output.txt';
      a.click();
      URL.revokeObjectURL(url);
      ctx.log('success', `✅ 文件已下载: ${filePath}`);
      return { success: true, path: filePath };
    } catch (err: any) {
      ctx.log('error', `❌ 写入失败: ${err.message}`);
      return { success: false, error: err.message };
    }
  });

  register('file.readExcel', async (ctx) => {
    const cfg = ctx.config;
    const filePath = cfg.filePath || cfg.path;
    const sheetName = cfg.sheetName || cfg.sheet || '';
    const hasHeader = cfg.hasHeader !== false;
    const resultVar = cfg.resultVar || 'excelData';
    ctx.log('info', `📊 读取Excel: ${filePath || '未指定'}${sheetName ? ` (工作表: ${sheetName})` : ''}`);
    if (!filePath) { ctx.log('error', '❌ 缺少文件路径'); return { data: [], headers: [] }; }

    try {
      let bytes: Uint8Array;
      if (/^https?:\/\//.test(filePath)) {
        const res = await fetch(filePath);
        bytes = new Uint8Array(await res.arrayBuffer());
      } else {
        const api = getApi();
        if (!api?.readFile) { ctx.log('warn', 'ℹ️ 读取Excel需要 Electron 环境或 HTTP URL'); return { data: [], headers: [] }; }
        bytes = base64ToBytes(await api.readFile(filePath, 'base64'));
      }

      const sheets = await readXlsx(bytes);
      const sheet = (sheetName ? sheets.find((s) => s.name === sheetName) : sheets[0]) || sheets[0];
      if (!sheet) throw new Error(`未找到工作表: ${sheetName || '(第一个)'}`);

      let rows = sheet.rows;
      const range = parseRange(cfg.range);
      if (range) {
        rows = rows
          .slice(range.r1, Math.min(rows.length, range.r2 + 1))
          .map((r) => r.slice(range.c1, Math.min(r.length, range.c2 + 1)));
      }
      rows = rows.filter((r) => r.some((c) => String(c).trim() !== ''));

      const headers = hasHeader ? (rows[0] || []).map((h, i) => String(h || `列${i + 1}`)) : (rows[0] || []).map((_, i) => `列${i + 1}`);
      const body = hasHeader ? rows.slice(1) : rows;
      const data = hasHeader ? rowsToObjects(body, headers) : body;

      // 二维数组始终一并给出，方便不吃表头的场景
      const table = hasHeader ? [headers, ...body] : rows;
      const payload = { data, headers, table, sheet: sheet.name, sheets: sheets.map((s) => s.name), rowCount: body.length };
      if (resultVar) ctx.setVariable(resultVar, data);
      ctx.log('success', `✅ 读取成功: ${sheet.name} ${body.length}行 × ${headers.length}列`);
      return payload;
    } catch (err: any) {
      ctx.log('error', `❌ 读取Excel失败: ${err.message}`);
      return { data: [], headers: [], error: err.message };
    }
  });

  register('file.writeExcel', async (ctx) => {
    const cfg = ctx.config;
    const filePath = cfg.filePath || cfg.path;
    const sheetName = cfg.sheetName || 'Sheet1';
    const includeHeader = cfg.includeHeader !== false;
    const startCell = cfg.startCell || 'A1';
    ctx.log('info', `📊 写入Excel: ${filePath || '未指定'} (工作表: ${sheetName})`);
    if (!filePath) { ctx.log('error', '❌ 缺少文件路径'); return { success: false }; }

    try {
      const value = resolveDataRef(ctx, cfg.data);
      const { rows } = toRows(value, includeHeader);
      if (!rows.length) { ctx.log('warn', '⚠️ 没有可写入的数据'); return { success: false, error: '数据为空' }; }

      const bytes = await buildXlsx([{ name: sheetName, rows }], startCell);
      const api = getApi();
      if (!api?.writeFile) { ctx.log('warn', 'ℹ️ 写入Excel需要 Electron 环境'); return { success: false }; }
      await api.writeFile(filePath, bytesToBase64(bytes), { encoding: 'base64', mode: 'overwrite' });
      ctx.log('success', `✅ 已写入 ${rows.length} 行到 ${filePath}`);
      return { success: true, path: filePath, rowCount: rows.length };
    } catch (err: any) {
      ctx.log('error', `❌ 写入Excel失败: ${err.message}`);
      return { success: false, error: err.message };
    }
  });

  register('file.readCsv', async (ctx) => {
    const cfg = ctx.config;
    const filePath = cfg.filePath || cfg.path;
    const delimiter = cfg.delimiter || ',';
    const hasHeader = cfg.hasHeader !== false;
    const encoding = cfg.encoding || 'utf-8';
    const resultVar = cfg.resultVar || 'csvData';
    ctx.log('info', `📋 读取CSV: ${filePath || '未指定'} (分隔符: ${delimiter})`);
    if (!filePath) { ctx.log('error', '❌ 缺少文件路径'); return { data: [], headers: [] }; }

    let text: string | null = null;
    const api = getApi();
    if (/^https?:\/\//.test(filePath)) {
      try {
        text = await (await fetch(filePath)).text();
      } catch (err: any) {
        ctx.log('error', `❌ 读取失败: ${err.message}`);
        return { data: [], headers: [], error: err.message };
      }
    } else if (api?.readFile) {
      try {
        text = await api.readFile(filePath, encoding);
      } catch (err: any) {
        ctx.log('error', `❌ 读取失败: ${err.message}`);
        return { data: [], headers: [], error: err.message };
      }
    } else {
      ctx.log('warn', 'ℹ️ CSV读取需要 Electron 环境或 HTTP URL');
      return { data: [], headers: [] };
    }

    const rows = parseDelimited(String(text ?? ''), delimiter);
    const headerRow = rows[0] || [];
    const headers = hasHeader ? headerRow.map((h, i) => String(h || `列${i + 1}`)) : headerRow.map((_, i) => `列${i + 1}`);
    const body = hasHeader ? rows.slice(1) : rows;
    const data = hasHeader ? rowsToObjects(body, headers) : body;
    if (resultVar) ctx.setVariable(resultVar, data);
    ctx.log('success', `✅ 读取成功: ${body.length}行, ${headers.length}列`);
    return { data, headers, rowCount: body.length };
  });

  // ==================== 细粒度文件操作（复制/移动/删除/文件夹/列表/路径/压缩） ====================

  /** 需要文件系统能力的组件统一入口：缺能力时提示并降级（不中断流程） */
  const needFs = (ctx: ExecutionContext): any => {
    const api = getApi();
    if (!api?.fsExists) {
      ctx.log('warn', 'ℹ️ 文件操作需要 Electron 桌面版（当前环境不可用，已跳过）');
      return null;
    }
    return api;
  };

  register('file.copy', async (ctx) => {
    const source = ctx.config.source;
    const target = ctx.config.target;
    const overwrite = ctx.config.overwrite !== false;
    const api = needFs(ctx);
    if (!api) return { path: '', success: false, error: '需要 Electron 桌面版' };
    if (!source || !target) { ctx.log('warn', 'ℹ️ 请填写源路径与目标路径'); return { path: '', success: false }; }
    const res = await api.fsCopy(source, target, overwrite);
    if (res?.success === false) { ctx.log('warn', `ℹ️ 复制失败：${res.error}`); return { path: target, success: false, error: res.error }; }
    ctx.log('success', `✅ 已复制：${source} → ${target}`);
    return { path: res?.path || target, success: true };
  });

  register('file.move', async (ctx) => {
    const source = ctx.config.source;
    const target = ctx.config.target;
    const overwrite = ctx.config.overwrite !== false;
    const api = needFs(ctx);
    if (!api) return { path: '', success: false, error: '需要 Electron 桌面版' };
    if (!source || !target) { ctx.log('warn', 'ℹ️ 请填写源路径与目标路径'); return { path: '', success: false }; }
    const res = await api.fsMove(source, target, overwrite);
    if (res?.success === false) { ctx.log('warn', `ℹ️ 移动失败：${res.error}`); return { path: target, success: false, error: res.error }; }
    ctx.log('success', `✅ 已移动：${source} → ${target}`);
    return { path: res?.path || target, success: true };
  });

  register('file.delete', async (ctx) => {
    const target = ctx.config.target;
    const useTrash = ctx.config.useTrash !== false;
    const api = needFs(ctx);
    if (!api) return { success: false, error: '需要 Electron 桌面版' };
    if (!target) { ctx.log('warn', 'ℹ️ 请填写要删除的路径'); return { success: false }; }
    const res = await api.fsDelete(target, useTrash);
    if (res?.missing) { ctx.log('warn', `ℹ️ 路径不存在，已跳过：${target}`); return { success: false, missing: true }; }
    if (res?.success === false) { ctx.log('warn', `ℹ️ 删除失败：${res.error}`); return { success: false, error: res.error }; }
    ctx.log('success', `✅ 已删除：${target}${useTrash ? '（已放进回收站）' : ''}`);
    return { success: true };
  });

  register('file.mkdir', async (ctx) => {
    const dirPath = ctx.config.dirPath;
    const recursive = ctx.config.recursive !== false;
    const api = needFs(ctx);
    if (!api) return { path: '', success: false, error: '需要 Electron 桌面版' };
    if (!dirPath) { ctx.log('warn', 'ℹ️ 请填写文件夹路径'); return { path: '', success: false }; }
    const res = await api.fsMkdir(dirPath, recursive);
    if (res?.success === false) { ctx.log('warn', `ℹ️ 创建失败：${res.error}`); return { path: dirPath, success: false, error: res.error }; }
    ctx.log('success', res?.existed ? `ℹ️ 文件夹已存在：${dirPath}` : `✅ 已创建文件夹：${dirPath}`);
    return { path: res?.path || dirPath, success: true };
  });

  register('file.exists', async (ctx) => {
    const target = ctx.config.target;
    const resultVar = ctx.config.resultVariable;
    const api = needFs(ctx);
    if (!api) {
      if (resultVar) ctx.setVariable(resultVar, false);
      return { exists: false, isDir: false, size: 0, error: '需要 Electron 桌面版' };
    }
    if (!target) { ctx.log('warn', 'ℹ️ 请填写要判断的路径'); return { exists: false, isDir: false, size: 0 }; }
    const res = await api.fsExists(target);
    const exists = !!res?.exists;
    if (resultVar) ctx.setVariable(resultVar, exists);
    ctx.log('success', exists ? `✅ 存在${res.isDir ? '（文件夹）' : `（文件 ${res.size} 字节）`}：${target}` : `ℹ️ 不存在：${target}`);
    return { exists, isDir: !!res?.isDir, size: Number(res?.size || 0) };
  });

  register('file.listDir', async (ctx) => {
    const dirPath = ctx.config.dirPath;
    const filter = ctx.config.filter;
    const recursive = ctx.config.recursive === true;
    const resultVar = ctx.config.resultVariable;
    const api = needFs(ctx);
    if (!api) return { files: [], dirs: [], count: 0, error: '需要 Electron 桌面版' };
    if (!dirPath) { ctx.log('warn', 'ℹ️ 请填写文件夹路径'); return { files: [], dirs: [], count: 0 }; }
    const res = await api.fsList(dirPath, { filter: filter || '', recursive });
    const files: string[] = res?.files || [];
    if (res?.success === false) ctx.log('warn', `ℹ️ 读取失败：${res.error}`);
    if (resultVar) ctx.setVariable(resultVar, files);
    ctx.log('success', `✅ 列出 ${files.length} 个文件（${filter ? '过滤：' + filter : '不过滤'}）`);
    return { files, dirs: res?.dirs || [], count: files.length };
  });

  register('file.pathOp', async (ctx) => {
    const operation = ctx.config.operation || 'join';
    const path1 = ctx.config.path1;
    const path2 = ctx.config.path2;
    const resultVar = ctx.config.resultVariable;
    const api = needFs(ctx);
    if (!api?.fsPath) {
      ctx.log('warn', 'ℹ️ 路径操作需要 Electron 桌面版（当前环境不可用）');
      return { result: String(path1 ?? ''), error: '需要 Electron 桌面版' };
    }
    const res = await api.fsPath(operation, String(path1 ?? ''), String(path2 ?? ''));
    const result = String(res?.result ?? '');
    if (res?.error) ctx.log('warn', `ℹ️ ${res.error}`);
    if (resultVar) ctx.setVariable(resultVar, result);
    ctx.log('success', `✅ ${operation} → ${result}`);
    return { result };
  });

  register('file.archive', async (ctx) => {
    const operation = ctx.config.operation || 'zip';
    const source = ctx.config.source;
    const target = ctx.config.target;
    const api = needFs(ctx);
    if (!api) return { path: '', count: 0, error: '需要 Electron 桌面版' };
    if (!source || !target) { ctx.log('warn', 'ℹ️ 请填写源路径与目标路径'); return { path: '', count: 0 }; }

    try {
    if (operation === 'zip') {
      const stat = await api.fsExists(source);
      if (!stat?.exists) { ctx.log('warn', `ℹ️ 源不存在：${source}`); return { path: '', count: 0 }; }
      const entries: { name: string; data: Uint8Array }[] = [];
      if (stat.isDir) {
        const list = await api.fsList(source, { recursive: true });
        const base = String(source).replace(/[\\/]+$/, '');
        for (const file of list?.files || []) {
          const rel = String(file).slice(base.length).replace(/^[\\/]+/, '').replace(/\\/g, '/');
          const b64 = await api.readFile(file, 'base64');
          entries.push({ name: rel, data: base64ToBytes(String(b64)) });
        }
      } else {
        const b64 = await api.readFile(source, 'base64');
        entries.push({ name: String(source).split(/[\\/]/).pop() || 'file', data: base64ToBytes(String(b64)) });
      }
      if (!entries.length) { ctx.log('warn', 'ℹ️ 没有可压缩的文件'); return { path: '', count: 0 }; }
      const bytes = await zipFiles(entries);
      const res = await api.writeFile(target, bytesToBase64(bytes), { encoding: 'base64', mode: 'overwrite' });
      if (res && res.success === false) { ctx.log('warn', `ℹ️ 写入 zip 失败：${res.error}`); return { path: target, count: entries.length }; }
      ctx.log('success', `✅ 已压缩 ${entries.length} 个文件 → ${target}`);
      return { path: target, count: entries.length };
    }

    // 解压
    const zipB64 = await api.readFile(source, 'base64');
    const map = await unzip(base64ToBytes(String(zipB64)));
    const base = String(target).replace(/[\\/]+$/, '');
    let count = 0;
    for (const [name, data] of map) {
      if (/\/$/.test(name)) continue;
      const outPath = `${base}/${name.replace(/\\/g, '/')}`;
      await api.fsMkdir(outPath.split('/').slice(0, -1).join('/'), true).catch(() => {});
      const res = await api.writeFile(outPath, bytesToBase64(data), { encoding: 'base64', mode: 'overwrite' });
      if (!res || res.success !== false) count++;
    }
    ctx.log('success', `✅ 已解压 ${count} 个文件 → ${target}`);
    return { path: target, count };
    } catch (err: any) {
      // 不是合法 zip、磁盘不可写等：提示但不中断流程
      ctx.log('warn', `ℹ️ ${operation === 'zip' ? '压缩' : '解压'}失败：${err.message}`);
      return { path: '', count: 0, error: err.message };
    }
  });

  register('file.batchRename', async (ctx) => {
    const dirPath = ctx.config.dirPath;
    const filter = ctx.config.filter;
    const operation = ctx.config.operation || 'prefix';
    const prefix = ctx.config.prefix === undefined ? '' : String(ctx.config.prefix);
    const suffix = ctx.config.suffix === undefined ? '' : String(ctx.config.suffix);
    const find = ctx.config.find === undefined ? '' : String(ctx.config.find);
    const replace = ctx.config.replace === undefined ? '' : String(ctx.config.replace);
    const startNumber = Number(ctx.config.startNumber);
    const numberPadding = Number(ctx.config.numberPadding);
    const dryRun = ctx.config.dryRun !== false;
    const resultVar = ctx.config.resultVariable;
    const api = needFs(ctx);
    if (!api) return { renamed: [], count: 0, dryRun, error: '需要 Electron 桌面版' };
    if (!dirPath) { ctx.log('warn', 'ℹ️ 请填写文件夹路径'); return { renamed: [], count: 0, dryRun }; }

    // 目录里全部文件名（不带过滤）：重名判断要拿它当底，否则「目标名被过滤条件外的一个文件占着」＝试运行允诺、真跑才发现写不进去
    const all = await api.fsList(dirPath, { filter: '', recursive: false });
    const allFiles: string[] = all?.files || [];
    const listed = filter ? await api.fsList(dirPath, { filter, recursive: false }) : all;
    const files: string[] = listed?.files || [];
    if (!files.length) { ctx.log('warn', `ℹ️ 没有匹配的文件（${filter || '全部文件'}）`); return { renamed: [], count: 0, dryRun }; }

    const splitPath = (p: string): { dir: string; name: string } => {
      const m = String(p).match(/^(.*)[\\/]([^\\/]*)$/);
      return m ? { dir: m[1], name: m[2] } : { dir: '', name: String(p) };
    };
    const splitExt = (name: string): { stem: string; ext: string } => {
      const i = name.lastIndexOf('.');
      return i > 0 ? { stem: name.slice(0, i), ext: name.slice(i) } : { stem: name, ext: '' };
    };
    const pad = (n: number) => String(n).padStart(Number.isFinite(numberPadding) && numberPadding > 0 ? Math.min(numberPadding, 8) : 3, '0');

    const renamed: { from: string; to: string }[] = [];
    const skipped: { path: string; reason: string }[] = [];
    const taken = new Set(allFiles.map((f) => splitPath(f).name.toLowerCase()));
    let seq = Number.isFinite(startNumber) ? startNumber : 1;

    for (const full of files) {
      const { dir, name } = splitPath(full);
      const { stem, ext } = splitExt(name);
      let next = name;
      switch (operation) {
        case 'prefix': next = prefix + name; break;
        case 'suffix': next = stem + suffix + ext; break;
        case 'replace': next = name.split(find).join(replace); break;
        case 'regex':
          try { next = name.replace(new RegExp(find, 'g'), replace); }
          catch (err: any) { skipped.push({ path: full, reason: `正则无效：${err.message}` }); continue; }
          break;
        case 'number': next = prefix + pad(seq++) + suffix + ext; break;
        default: skipped.push({ path: full, reason: `未知操作：${operation}` }); continue;
      }
      if (!next || next === name) { skipped.push({ path: full, reason: '新文件名与原名相同' }); continue; }
      // 目标名已被占用（本次不动的文件或前一个结果）→ 跳过，宁可漏改也不能覆盖用户文件
      if (next.toLowerCase() !== name.toLowerCase() && taken.has(next.toLowerCase())) {
        skipped.push({ path: full, reason: `目标文件名已存在：${next}` }); continue;
      }
      taken.delete(name.toLowerCase());
      taken.add(next.toLowerCase());
      renamed.push({ from: full, to: `${dir}/${next}` });
    }

    if (!dryRun) {
      const done: { from: string; to: string }[] = [];
      for (const item of renamed) {
        const res = await api.fsMove(item.from, item.to, false);
        if (res && res.success === false) skipped.push({ path: item.from, reason: res.error || '重命名失败' });
        else done.push(item);
      }
      renamed.length = 0;
      renamed.push(...done);
      ctx.log('success', `✅ 已重命名 ${renamed.length} 个文件${skipped.length ? `，跳过 ${skipped.length} 个` : ''}`);
    } else {
      ctx.log('success', `🔎 试运行：将重命名 ${renamed.length} 个文件（关闭「仅试运行」才会真的改）`);
    }
    if (skipped.length) ctx.log('warn', `ℹ️ 跳过 ${skipped.length} 个：${skipped.slice(0, 3).map((s) => s.reason).join('；')}`);
    if (resultVar) ctx.setVariable(resultVar, renamed);
    return { renamed, skipped, count: renamed.length, dryRun };
  });
}
