/**
 * 数据库执行器（连接 / 执行 SQL / 断开）。
 *
 * 驱动（mysql2 / pg / mssql / sql.js）全部在主进程 electron/db-manager.ts 里懒加载，
 * 渲染进程只经 preload 的 electronAPI.db 调用。这里做两件事：
 *   1. 面板字段 → IPC 参数（例如「参数」允许 JSON 数组 / 真数组 / 逗号分隔三种写法）
 *   2. 结果按面板声明的输出回填变量（SELECT 存行列表，增删改存受影响行数）
 * 没有桌面版时降级提示，不抛错中断流程。
 */
import { ExecutionContext } from './activity-router';
import { getApi } from './io-helpers';

type RegisterFn = (type: string, fn: (ctx: ExecutionContext) => Promise<any>) => void;

/**
 * 面板上的「参数」：三种写法都要能跑 ——
 *   ["张三", 18]（JSON 字面量）、{{列表变量}}（插值后是真数组）、张三,18（逗号分隔文本）。
 */
export function parseSqlParams(raw: any): any[] {
  if (Array.isArray(raw)) return raw;
  const text = String(raw ?? '').trim();
  if (!text) return [];
  if (/^\[/.test(text)) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed;
    } catch { /* 不是合法 JSON 就按逗号分隔处理 */ }
  }
  return text.split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '')
    .map((s) => (/^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s));
}

/** SQL 只打一行日志（多行 SQL 会把运行日志刷屏，排错时反而看不清） */
export function oneLineSql(sql: string, max = 120): string {
  const flat = String(sql || '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? flat.slice(0, max) + '…' : flat;
}

function dbApi(ctx: ExecutionContext, feature: string): any {
  const api = getApi();
  if (!api?.db) {
    ctx.log('warn', `ℹ️ ${feature}需要 Electron 桌面版（当前环境不可用，已跳过）`);
    return null;
  }
  return api.db;
}

export function registerDbExecutors(register: RegisterFn) {
  register('db.connect', async (ctx) => {
    const { type, host, port, user, password, database, filePath, timeoutSec, resultVariable } = ctx.config;
    const api = dbApi(ctx, '连接数据库');
    if (!api) return { handle: '', success: false };
    const dbType = String(type || 'mysql');
    const empty = port === undefined || port === null || port === '';
    const cfg = {
      type: dbType as 'mysql' | 'postgres' | 'mssql' | 'sqlite',
      host: String(host ?? ''),
      port: empty ? undefined : Number(port),
      user: String(user ?? ''),
      password: String(password ?? ''),
      database: String(database ?? ''),
      filePath: String(filePath ?? ''),
      timeoutSec: Number(timeoutSec) || 15,
    };
    const where = dbType === 'sqlite' ? (cfg.filePath || '(未填数据库文件)') : `${cfg.host || '127.0.0.1'}${cfg.database ? '/' + cfg.database : ''}`;
    ctx.log('info', `🗄️ 正在连接 ${dbType}：${where}`);
    const res = await api.connect(cfg);
    const handle = String(res?.handle || '');
    if (handle && resultVariable) ctx.setVariable(resultVariable, handle);
    ctx.log('success', handle
      ? `✅ 已连接 ${dbType}（${where}），句柄已存入变量 {{${resultVariable}}}：后续「执行 SQL」的「连接」字段填 ${handle}`
      : `⚠️ 连接未返回句柄：请检查账号/密码/库名（${where}）`);
    return { handle, success: !!handle };
  });

  register('db.query', async (ctx) => {
    const { handle, sql, params, resultVariable } = ctx.config;
    const api = dbApi(ctx, '执行 SQL');
    if (!api) return { rows: [], rowCount: 0, affected: 0 };
    const sqlText = String(sql ?? '');
    const values = parseSqlParams(params);
    const h = String(handle ?? '').trim();
    if (!sqlText.trim()) {
      ctx.log('error', '❌ 缺少 SQL 语句');
      return { rows: [], rowCount: 0, affected: 0 };
    }
    ctx.log('info', `🧾 执行 SQL[${h}]: ${oneLineSql(sqlText)}${values.length ? `（参数 ${values.length} 个）` : ''}`);
    const res = await api.query(h, sqlText, values);
    const isSelect = Array.isArray(res?.rows);
    const rows: any[] = isSelect ? res.rows : [];
    const rowCount = Number(res?.rowCount ?? rows.length) || 0;
    const affected = Number(res?.affected ?? 0) || 0;
    // 变量语义与面板描述一致：SELECT 存行列表，增删改存受影响行数
    if (resultVariable) ctx.setVariable(resultVariable, isSelect ? rows : affected);
    ctx.log('success', isSelect
      ? `✅ 查询完成：${rowCount} 行，已存入变量 {{${resultVariable}}}`
      : `✅ 执行完成：影响 ${affected} 行，已存入变量 {{${resultVariable}}}`);
    return { rows, rowCount, affected };
  });

  register('db.close', async (ctx) => {
    const { handle } = ctx.config;
    const api = dbApi(ctx, '断开数据库');
    if (!api) return { success: false };
    const h = String(handle ?? '').trim();
    ctx.log('info', `🔌 正在断开数据库连接 ${h}`);
    const res = await api.close(h);
    const success = res?.success !== false;
    ctx.log(success ? 'success' : 'warn', success ? `✅ 已断开 ${h}` : `⚠️ 断开 ${h} 失败或该连接已关闭`);
    return { success };
  });
}
