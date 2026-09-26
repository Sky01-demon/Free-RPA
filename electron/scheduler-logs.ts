/**
 * 定时任务的「运行日志归档」与「失败重试」的纯逻辑。
 *
 * 为什么单独一个文件：这些规则（日志文件名、保留多少份、重试几次、什么时候停用）
 * 是可以用单元测试穷举的业务规则，而 scheduler-manager 顶层 `import { app } from 'electron'`，
 * 在无 GUI 的自测环境里跑不起来。所以规则放这里，scheduler-manager 只负责调它们。
 */
import * as path from 'path';

/** 每个任务最多保留多少次运行记录（一次运行里每次重试尝试都算一条） */
export const RUN_LOG_MAX = 50;
/** userData 下存放运行日志的目录名 */
export const RUN_LOG_DIR = 'schedule-logs';
/** 失败后重试的默认间隔（秒） */
export const DEFAULT_RETRY_INTERVAL_SECONDS = 30;

/** 一次「尝试」（含重试的每一次）在索引里的记录；日志正文在同目录的 file 里 */
export interface RunIndexEntry {
  /** 日志文件名（不含目录）；同一任务内唯一 */
  file: string;
  startedAt: string;
  endedAt?: string;
  success?: boolean;
  message?: string;
  /** 本次触发里的第几次尝试（1 起） */
  attempt: number;
  /** 本次触发计划最多尝试几次（= 1 + 重试次数） */
  totalAttempts: number;
}

export function taskLogDir(root: string, taskId: string): string {
  return path.join(root, RUN_LOG_DIR, taskId);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 日志文件名：20260925-143012-t1.log（同一个任务里按时间 + 第几次尝试唯一） */
export function logFileName(startedAtIso: string, attempt: number): string {
  const d = new Date(startedAtIso);
  const valid = !Number.isNaN(d.getTime());
  const stamp = valid
    ? `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
    : `unknown-${Date.now()}`;
  return `${stamp}-t${Math.max(1, Math.floor(attempt) || 1)}.log`;
}

/** 本机时间（带时区偏移），比 ISO 更符合看日志的人的习惯 */
export function localTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function buildLogHeader(o: {
  taskName: string;
  workflowPath: string;
  trigger: string;
  startedAt: string;
  attempt: number;
  totalAttempts: number;
}): string {
  return [
    '==== Free-RPA 定时任务运行日志 ====',
    `任务: ${o.taskName}`,
    `流程: ${o.workflowPath}`,
    `触发: ${o.trigger}`,
    `开始: ${localTime(o.startedAt)}`,
    `尝试: 第 ${o.attempt}/${o.totalAttempts} 次`,
    '====================================',
    '',
  ].join('\n');
}

export function buildLogFooter(o: {
  endedAt: string;
  durationMs: number;
  success: boolean;
  message: string;
  /** 后续动作（会重试 / 已停用），没有就留空 */
  follow?: string;
}): string {
  const seconds = Math.max(0, Math.round((o.durationMs || 0) / 100) / 10);
  const lines = [
    '------------------------------------',
    `结束: ${localTime(o.endedAt)}`,
    `耗时: ${seconds} 秒`,
    `结果: ${o.success ? '成功' : '失败'}${o.message ? ` | ${o.message}` : ''}`,
  ];
  if (o.follow) lines.push(`后续: ${o.follow}`);
  lines.push('');
  return lines.join('\n');
}

/** 索引按时间倒序（新的在前），界面直接照这个顺序列 */
export function sortRunsNewestFirst(entries: RunIndexEntry[]): RunIndexEntry[] {
  return [...entries].sort((a, b) => (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0));
}

/** 只保留最近 max 条，其余（连文件）由调用方删除，防止日志无限增长 */
export function pruneIndex(entries: RunIndexEntry[], max = RUN_LOG_MAX): { kept: RunIndexEntry[]; removed: RunIndexEntry[] } {
  const sorted = sortRunsNewestFirst(entries);
  const limit = Math.max(1, Math.floor(max) || RUN_LOG_MAX);
  return { kept: sorted.slice(0, limit), removed: sorted.slice(limit) };
}

/** 读日志前的路径校验：只允许读日志根目录里的文件，挡住 ../../ 之类 */
export function isInsideDir(dir: string, file: string): boolean {
  const root = path.resolve(dir);
  const target = path.resolve(file);
  const rel = path.relative(root, target);
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export interface RetryPlan {
  /** 失败后累计连续失败次数（成功清零） */
  consecutiveFailures: number;
  /** 还要再跑第几次尝试；null = 本次触发的尝试已结束，不再重试 */
  nextAttempt: number | null;
  /** 重试前等待多少毫秒 */
  delayMs: number;
  /** 是否达到阈值、要把任务自动停用 */
  autoDisable: boolean;
  /** 给人看的一句话（写日志 / 发系统通知） */
  reason: string;
}

/**
 * 一次尝试结束后的重试决策。纯函数，输入输出都是普通值，自测可以穷举。
 *
 * 语义（影刀/常规调度器的习惯）：
 *  - 成功：连续失败次数清零，不再重试；
 *  - 失败且还有重试次数：等 interval 秒后自动重试（第 N+1 次尝试）；
 *  - 失败且重试已用尽：结束；若配了「连续失败 N 次自动停用」且达到阈值，则自动停用并通知。
 */
export function planRetry(o: {
  ok: boolean;
  attempt: number;
  retryTimes?: number;
  retryIntervalSeconds?: number;
  consecutiveFailures?: number;
  disableAfterFailures?: number;
}): RetryPlan {
  const attempt = Math.max(1, Math.floor(o.attempt) || 1);
  if (o.ok) {
    return { consecutiveFailures: 0, nextAttempt: null, delayMs: 0, autoDisable: false, reason: '运行成功' };
  }
  const retryTimes = Math.max(0, Math.floor(o.retryTimes || 0));
  const totalAttempts = retryTimes + 1;
  const intervalSeconds = Math.max(1, Math.floor(o.retryIntervalSeconds ?? DEFAULT_RETRY_INTERVAL_SECONDS) || DEFAULT_RETRY_INTERVAL_SECONDS);
  const consecutiveFailures = Math.max(0, Math.floor(o.consecutiveFailures || 0)) + 1;

  if (attempt < totalAttempts) {
    return {
      consecutiveFailures,
      nextAttempt: attempt + 1,
      delayMs: intervalSeconds * 1000,
      autoDisable: false,
      reason: `第 ${attempt}/${totalAttempts} 次尝试失败，${intervalSeconds} 秒后自动重试`,
    };
  }

  const disableAfter = Math.max(0, Math.floor(o.disableAfterFailures || 0));
  if (disableAfter > 0 && consecutiveFailures >= disableAfter) {
    return {
      consecutiveFailures,
      nextAttempt: null,
      delayMs: 0,
      autoDisable: true,
      reason: `已连续失败 ${consecutiveFailures} 次（达到阈值 ${disableAfter}），任务已自动停用`,
    };
  }
  return {
    consecutiveFailures,
    nextAttempt: null,
    delayMs: 0,
    autoDisable: false,
    reason: totalAttempts > 1 ? `重试已用尽（共 ${totalAttempts} 次尝试）` : '',
  };
}
