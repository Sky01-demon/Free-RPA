/**
 * 数据库自动化（主进程）：连接 / 执行 SQL / 断开。
 *
 * 驱动全部纯 JS（mysql2 / pg / mssql / sql.js），不需要重编译原生模块；
 * 只有真正用到某个类型时才 require，缺哪个只影响那一类连接。
 *
 * 统一语义：
 * - 「连接」产出句柄（db_1…），后续「执行 SQL」引用它（执行器里用 {{连接变量}} 传递）；
 * - 参数占位符统一写 ?（sqlite/mysql 原生就是 ?，pg 自动换成 $1…，mssql 自动换成 @p1… 并绑定输入）；
 * - SELECT 返回 { rows, rowCount }，非查询返回 { affected }，两种都把结果变量填好。
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

export type DbType = 'mysql' | 'postgres' | 'mssql' | 'sqlite';

export interface DbConnectOptions {
  type: DbType;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  /** sqlite 专用：数据库文件路径 */
  filePath?: string;
  timeoutSec?: number;
}

interface DbEntry {
  type: DbType;
  client: any;
  /** sqlite：内存库对应的文件（每次写操作后回写） */
  file?: string;
  dirty?: boolean;
}

const connections = new Map<string, DbEntry>();
let nextHandle = 1;

function loadDriver(name: string): any {
  try {
    return require(name);
  } catch (err: any) {
    throw new Error(`数据库驱动 ${name} 未安装：${err.message}`);
  }
}

/** sql.js 的 wasm 走文件加载：优先 require.resolve，打包环境回退到相对目录 */
function resolveSqlJsWasm(): string {
  const fileName = 'sql-wasm.wasm';
  try {
    const main = require.resolve('sql.js');
    return path.join(path.dirname(main), fileName);
  } catch { /* resolve 不可用时走目录猜测 */ }
  const candidates = [
    path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', fileName),
    path.join(process.resourcesPath || '', 'app.asar', 'node_modules', 'sql.js', 'dist', fileName),
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'node_modules', 'sql.js', 'dist', fileName),
  ];
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch { /* resourcesPath 可能不存在 */ }
  }
  throw new Error('找不到 sql-wasm.wasm：SQLite 驱动安装不完整');
}

/** 把统一占位符 ? 翻译成各驱动自己的写法 */
export function translatePlaceholders(type: DbType, sqlText: string): { text: string; style: 'q' | 'dollar' | 'named' } {
  if (type === 'postgres') {
    let i = 0;
    return { text: String(sqlText).replace(/\?/g, () => `$${++i}`), style: 'dollar' };
  }
  if (type === 'mssql') {
    let i = 0;
    return { text: String(sqlText).replace(/\?/g, () => `@p${++i}`), style: 'named' };
  }
  return { text: String(sqlText), style: 'q' };
}

export function isQuerySql(sqlText: string): boolean {
  return /^\s*(select|with|show|pragma)\b/i.test(String(sqlText || ''));
}

export async function dbConnect(cfg: DbConnectOptions): Promise<{ handle: string }> {
  const type = cfg?.type;
  if (!['mysql', 'postgres', 'mssql', 'sqlite'].includes(type)) {
    throw new Error(`不支持的数据库类型：${type}（可选 mysql / postgres / mssql / sqlite）`);
  }
  const timeoutMs = Math.max(1, Number(cfg.timeoutSec) || 15) * 1000;
  let entry: DbEntry;

  if (type === 'sqlite') {
    if (!cfg.filePath) throw new Error('SQLite 需要填写数据库文件路径');
    const initSqlJs = loadDriver('sql.js');
    const SQL = await initSqlJs({ locateFile: () => resolveSqlJsWasm() });
    const file = path.resolve(cfg.filePath);
    const bytes = fs.existsSync(file) ? fs.readFileSync(file) : null;
    entry = { type, client: bytes ? new SQL.Database(bytes) : new SQL.Database(), file, dirty: !bytes };
    if (!bytes) {
      // 新库：马上落盘一次，避免「连接了但文件还不存在」的困惑
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(entry.client.export()));
      entry.dirty = false;
    }
  } else if (type === 'mysql') {
    const mysql = loadDriver('mysql2/promise');
    const conn = await mysql.createConnection({
      host: cfg.host || '127.0.0.1',
      port: Number(cfg.port) || 3306,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      connectTimeout: timeoutMs,
    });
    await conn.ping();
    entry = { type, client: conn };
  } else if (type === 'postgres') {
    const { Client } = loadDriver('pg');
    const client = new Client({
      host: cfg.host || '127.0.0.1',
      port: Number(cfg.port) || 5432,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      connectionTimeoutMillis: timeoutMs,
    });
    await client.connect();
    entry = { type, client };
  } else {
    const mssql = loadDriver('mssql');
    const pool = await mssql.connect({
      server: cfg.host || '127.0.0.1',
      port: Number(cfg.port) || undefined,
      user: cfg.user,
      password: cfg.password,
      database: cfg.database,
      connectionTimeout: timeoutMs,
      requestTimeout: Math.max(timeoutMs, 30_000),
      options: { trustServerCertificate: true, encrypt: false },
    });
    entry = { type, client: pool };
  }

  const handle = `db_${nextHandle++}`;
  connections.set(handle, entry);
  return { handle };
}

export interface DbQueryResult {
  rows?: Record<string, any>[];
  rowCount: number;
  affected?: number;
}

export async function dbQuery(handle: string, sqlText: string, params: any[] = []): Promise<DbQueryResult> {
  const entry = connections.get(handle);
  if (!entry) throw new Error(`数据库连接不存在或已关闭（${handle}）：请先执行「连接数据库」`);
  const list = Array.isArray(params) ? params : [];
  const { text, style } = translatePlaceholders(entry.type, sqlText);
  const query = isQuerySql(sqlText);

  if (entry.type === 'sqlite') {
    const db = entry.client;
    if (query) {
      const stmt = db.prepare(text);
      try {
        if (list.length) stmt.bind(list);
        const rows: Record<string, any>[] = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        return { rows, rowCount: rows.length };
      } finally {
        stmt.free();
      }
    }
    db.run(text, list);
    const affected = db.getRowsModified();
    entry.dirty = true;
    if (entry.file) {
      fs.writeFileSync(entry.file, Buffer.from(db.export()));
      entry.dirty = false;
    }
    return { rowCount: affected, affected };
  }

  if (entry.type === 'mysql') {
    const [result] = await entry.client.execute(text, list);
    if (Array.isArray(result)) return { rows: result as Record<string, any>[], rowCount: result.length };
    return { rowCount: Number((result as any)?.affectedRows) || 0, affected: Number((result as any)?.affectedRows) || 0 };
  }

  if (entry.type === 'postgres') {
    const res = await entry.client.query(text, list);
    return { rows: res.rows, rowCount: res.rowCount ?? res.rows?.length ?? 0, affected: res.command !== 'SELECT' ? res.rowCount : undefined };
  }

  // mssql
  const request = entry.client.request();
  list.forEach((v, i) => request.input(`p${i + 1}`, v));
  const result = await request.query(text);
  const affected = Array.isArray(result.rowsAffected) ? result.rowsAffected[0] : undefined;
  return { rows: result.recordset, rowCount: result.recordset?.length ?? 0, affected };
}

export async function dbClose(handle: string): Promise<{ success: boolean }> {
  const entry = connections.get(handle);
  if (!entry) return { success: false };
  connections.delete(handle);
  try {
    if (entry.type === 'sqlite') {
      if (entry.dirty && entry.file) {
        fs.writeFileSync(entry.file, Buffer.from(entry.client.export()));
      }
      entry.client.close();
    } else if (entry.type === 'mysql') {
      await entry.client.end();
    } else if (entry.type === 'postgres') {
      await entry.client.end();
    } else {
      await entry.client.close();
    }
  } catch { /* 关闭失败不阻塞流程 */ }
  return { success: true };
}

export function registerDbIPC(ipcMain: any) {
  ipcMain.handle('db:connect', async (_e: any, cfg: DbConnectOptions) => dbConnect(cfg));
  ipcMain.handle('db:query', async (_e: any, handle: string, sqlText: string, params?: any[]) => dbQuery(handle, sqlText, params));
  ipcMain.handle('db:close', async (_e: any, handle: string) => dbClose(handle));
}
