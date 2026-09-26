import { app, ipcMain, BrowserWindow, Notification, shell } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import cron, { ScheduledTask } from 'node-cron';
import {
  RUN_LOG_DIR,
  RUN_LOG_MAX,
  buildLogFooter,
  buildLogHeader,
  isInsideDir,
  logFileName,
  planRetry,
  pruneIndex,
  sortRunsNewestFirst,
  taskLogDir,
  type RetryPlan,
  type RunIndexEntry,
} from './scheduler-logs';

export interface ScheduleTask {
  id: string;
  name: string;
  workflowPath: string;
  type: 'daily' | 'weekly' | 'interval' | 'once' | 'cron';
  time?: string;        // 'HH:mm' for daily/weekly
  weekday?: number;     // 0=周日, 1-6=周一~周六
  minutes?: number;     // interval minutes
  cron?: string;        // raw cron expression
  fireAt?: string;      // ISO datetime for once
  enabled: boolean;
  /** 失败后额外重试次数（0/未填 = 不重试） */
  retryTimes?: number;
  /** 重试间隔秒（默认 30） */
  retryIntervalSeconds?: number;
  /** 连续失败达到这个次数就自动停用（0/未填 = 不停用） */
  disableAfterFailures?: number;
  /** 连续失败次数（成功清零），由调度器维护并持久化 */
  consecutiveFailures?: number;
  lastRun?: {
    at: string;
    success: boolean;
    message: string;
    /** 第几次尝试出结果 / 本次触发共几次尝试 */
    attempt?: number;
    totalAttempts?: number;
    durationMs?: number;
    /** 这次运行的日志文件名（在同任务日志目录里） */
    logFile?: string;
  };
  createdAt: string;
}

const HARD_TIMEOUT_MS = 2 * 60 * 60 * 1000; // 单次运行最长 2 小时

/** 一次「尝试」的运行会话：窗口跑、日志落盘都围着它转 */
interface RunSession {
  taskId: string;
  attempt: number;
  totalAttempts: number;
  trigger: string;
  startedAt: string;
  /** 这次运行开始时的启用状态；重试前对不上就说明用户中途手动改过 */
  enabledAtStart: boolean;
  dir: string;
  /** 日志文件绝对路径 */
  file: string;
  /** 日志文件名（索引里记的就是它） */
  fileName: string;
}

class SchedulerManager {
  private tasks: ScheduleTask[] = [];
  private cronJobs = new Map<string, ScheduledTask>();
  private timers = new Map<string, NodeJS.Timeout>();
  private running = new Set<string>();
  private sessions = new Map<number, RunSession>(); // 运行器窗口 webContents.id -> 会话
  private retryTimers = new Map<string, NodeJS.Timeout>(); // 任务 id -> 待重试定时器
  private mainWin: BrowserWindow | null = null;
  private file = '';

  setMainWindow(win: BrowserWindow) {
    this.mainWin = win;
  }

  private storeFile(): string {
    if (!this.file) {
      this.file = path.join(app.getPath('userData'), 'schedules.json');
    }
    return this.file;
  }

  load(): ScheduleTask[] {
    try {
      const raw = fs.readFileSync(this.storeFile(), 'utf-8');
      this.tasks = JSON.parse(raw);
    } catch {
      this.tasks = [];
    }
    return this.tasks;
  }

  private persist() {
    try {
      fs.writeFileSync(this.storeFile(), JSON.stringify(this.tasks, null, 2), 'utf-8');
    } catch (err: any) {
      console.error('Failed to save schedules:', err.message);
    }
  }

  start() {
    this.load();
    this.rebuildAllJobs();
  }

  stop() {
    for (const job of this.cronJobs.values()) job.stop();
    this.cronJobs.clear();
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    for (const t of this.retryTimers.values()) clearTimeout(t);
    this.retryTimers.clear();
  }

  private rebuildAllJobs() {
    this.stop();
    for (const task of this.tasks) {
      if (task.enabled) this.scheduleTask(task);
    }
  }

  private scheduleTask(task: ScheduleTask) {
    try {
      if (task.type === 'daily' || task.type === 'weekly') {
        const [h, m] = (task.time || '09:00').split(':').map(Number);
        const dow = task.type === 'weekly' ? (task.weekday ?? 1) : '*';
        const expr = `${m} ${h} * * ${dow}`;
        if (!cron.validate(expr)) return;
        this.cronJobs.set(task.id, cron.schedule(expr, () => this.trigger(task.id)));
      } else if (task.type === 'interval') {
        const ms = Math.max(1, task.minutes || 30) * 60000;
        const t = setInterval(() => this.trigger(task.id), ms);
        this.timers.set(task.id, t);
      } else if (task.type === 'once') {
        const fireAt = task.fireAt ? new Date(task.fireAt).getTime() : 0;
        const diff = fireAt - Date.now();
        if (diff <= 0) {
          // 已过期：自动停用并记录
          task.enabled = false;
          task.lastRun = { at: new Date().toISOString(), success: false, message: '触发时间已过期，任务自动停用' };
          this.persist();
          return;
        }
        if (diff > 2147483647) {
          // setTimeout 上限约 24.8 天，超过则一小时后重新调度
          const t = setTimeout(() => { this.timers.delete(task.id); this.scheduleTask(task); }, 3600000);
          this.timers.set(task.id, t);
        } else {
          const t = setTimeout(() => {
            this.timers.delete(task.id);
            void this.trigger(task.id);
            task.enabled = false;
            this.persist();
            this.notifyUpdated();
          }, diff);
          this.timers.set(task.id, t);
        }
      } else if (task.type === 'cron') {
        const expr = task.cron || '';
        if (!cron.validate(expr)) return;
        this.cronJobs.set(task.id, cron.schedule(expr, () => this.trigger(task.id)));
      }
    } catch (err: any) {
      console.error(`Failed to schedule task ${task.name}:`, err.message);
    }
  }

  private unschedule(taskId: string) {
    const job = this.cronJobs.get(taskId);
    if (job) { job.stop(); this.cronJobs.delete(taskId); }
    const t = this.timers.get(taskId);
    if (t) { clearTimeout(t); this.timers.delete(taskId); }
    const r = this.retryTimers.get(taskId);
    if (r) { clearTimeout(r); this.retryTimers.delete(taskId); }
  }

  private notifyUpdated() {
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      this.mainWin.webContents.send('scheduler:updated', this.list());
    }
  }

  list(): ScheduleTask[] {
    // 不返回运行中标记，避免污染持久化结构；运行状态由前端通过 lastRun + 事件感知
    return this.tasks;
  }

  create(task: Omit<ScheduleTask, 'id' | 'createdAt'>): ScheduleTask {
    const full: ScheduleTask = {
      ...task,
      id: `sched_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
      createdAt: new Date().toISOString(),
    };
    this.tasks.push(full);
    this.persist();
    if (full.enabled) this.scheduleTask(full);
    this.notifyUpdated();
    return full;
  }

  update(id: string, patch: Partial<ScheduleTask>): ScheduleTask | null {
    const idx = this.tasks.findIndex(t => t.id === id);
    if (idx < 0) return null;
    this.tasks[idx] = { ...this.tasks[idx], ...patch, id };
    this.unschedule(id);
    if (this.tasks[idx].enabled) this.scheduleTask(this.tasks[idx]);
    this.persist();
    this.notifyUpdated();
    return this.tasks[idx];
  }

  remove(id: string) {
    this.unschedule(id);
    this.tasks = this.tasks.filter(t => t.id !== id);
    // 任务没了，它的运行日志也一起清掉，避免日志目录随历史任务无限堆积
    try { fs.rmSync(this.taskDir(id), { recursive: true, force: true }); } catch { /* 删不掉就算了，不影响任务删除 */ }
    this.persist();
    this.notifyUpdated();
  }

  toggle(id: string, enabled: boolean) {
    return this.update(id, { enabled });
  }

  // ==================== 运行日志归档 ====================

  /** 日志根目录就是 userData（目录名 schedule-logs 由 taskLogDir 拼一次，别再重一层） */
  private logRoot(): string {
    return app.getPath('userData');
  }

  /** schedule-logs 本身；读日志的越界边界就用它，不是整个 userData */
  private logDirRoot(): string {
    return path.join(this.logRoot(), RUN_LOG_DIR);
  }

  private taskDir(taskId: string): string {
    return taskLogDir(this.logRoot(), taskId);
  }

  private indexPath(taskId: string): string {
    return path.join(this.taskDir(taskId), 'runs.json');
  }

  private readIndex(taskId: string): RunIndexEntry[] {
    try {
      const raw = fs.readFileSync(this.indexPath(taskId), 'utf-8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  /** 写索引并按上限裁剪：被裁掉的条目，连日志文件一起删 */
  private writeIndex(taskId: string, entries: RunIndexEntry[]) {
    const { kept, removed } = pruneIndex(entries, RUN_LOG_MAX);
    const dir = this.taskDir(taskId);
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.indexPath(taskId), JSON.stringify(sortRunsNewestFirst(kept), null, 2), 'utf-8');
    } catch { /* 目录不可写就只丢索引，不影响运行 */ }
    for (const r of removed) {
      try { fs.rmSync(path.join(dir, r.file), { force: true }); } catch { /* ignore */ }
    }
  }

  private upsertIndex(taskId: string, entry: RunIndexEntry) {
    const all = this.readIndex(taskId).filter(e => e.file !== entry.file);
    all.push(entry);
    this.writeIndex(taskId, all);
  }

  private writeLogFile(file: string, text: string) {
    try { fs.writeFileSync(file, text, 'utf-8'); } catch { /* 目录不可写就不落盘，不影响运行 */ }
  }

  private appendToLog(session: RunSession, line: string) {
    try {
      fs.appendFileSync(session.file, `${new Date().toISOString()} ${line}\n`, 'utf-8');
    } catch { /* 目录不可写就不落盘，不影响运行 */ }
  }

  /** 运行器窗口的逐行日志（runner:log）落到本次会话的日志文件里 */
  appendLog(senderId: number, line: string): boolean {
    const session = this.sessions.get(senderId);
    if (!session) return false;
    this.appendToLog(session, String(line ?? ''));
    return true;
  }

  private startSession(task: ScheduleTask, attempt: number, totalAttempts: number, trigger: string): RunSession {
    const startedAt = new Date().toISOString();
    const dir = this.taskDir(task.id);
    const fileName = logFileName(startedAt, attempt);
    const session: RunSession = {
      taskId: task.id, attempt, totalAttempts, trigger, startedAt, dir,
      enabledAtStart: task.enabled,
      file: path.join(dir, fileName), fileName,
    };
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
    this.writeLogFile(session.file, buildLogHeader({
      taskName: task.name,
      workflowPath: task.workflowPath,
      trigger,
      startedAt,
      attempt,
      totalAttempts,
    }));
    this.upsertIndex(task.id, { file: fileName, startedAt, attempt, totalAttempts });
    return session;
  }

  /** 一次尝试收尾：写结论、更新任务状态、决定重试还是停下 */
  private finalizeAttempt(
    task: ScheduleTask,
    session: RunSession,
    success: boolean,
    message: string,
    opts: { allowRetry?: boolean } = {},
  ) {
    let plan: RetryPlan = planRetry({
      ok: success,
      attempt: session.attempt,
      retryTimes: task.retryTimes,
      retryIntervalSeconds: task.retryIntervalSeconds,
      consecutiveFailures: task.consecutiveFailures,
      disableAfterFailures: task.disableAfterFailures,
    });
    // 运行器窗口被手动关掉：用户就是在终止它，不要自作主张再拉起来
    if (!success && opts.allowRetry === false) {
      plan = { ...plan, nextAttempt: null, delayMs: 0, reason: '运行器窗口被关闭，本次不自动重试' };
    }

    const endedAt = new Date().toISOString();
    const durationMs = Math.max(0, Date.parse(endedAt) - Date.parse(session.startedAt));
    const follow = plan.nextAttempt
      ? `将在 ${Math.round(plan.delayMs / 1000)} 秒后自动重试（第 ${plan.nextAttempt}/${session.totalAttempts} 次尝试）`
      : plan.autoDisable ? '任务已自动停用' : '';
    try {
      fs.appendFileSync(session.file, buildLogFooter({ endedAt, durationMs, success, message, follow }), 'utf-8');
    } catch { /* ignore */ }

    this.upsertIndex(task.id, {
      file: session.fileName,
      startedAt: session.startedAt,
      endedAt,
      success,
      message,
      attempt: session.attempt,
      totalAttempts: session.totalAttempts,
    });

    task.consecutiveFailures = plan.consecutiveFailures;
    task.lastRun = {
      at: endedAt,
      success,
      message,
      attempt: session.attempt,
      totalAttempts: session.totalAttempts,
      durationMs,
      logFile: session.fileName,
    };
    if (plan.autoDisable) {
      task.enabled = false;
      this.unschedule(task.id);
    }
    this.running.delete(task.id);
    this.persist();
    this.notifyUpdated();
    this.notifyResult(task, success, message, plan);

    // 结论回发编辑器日志面板：运行器窗口一关，那里就是唯一的痕迹
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      const tail = !success && plan.reason ? `（${plan.reason}）` : '';
      this.mainWin.webContents.send('workflow-log', `⏰ 定时任务「${task.name}」运行${success ? '成功' : '失败'}：${message}${tail}`);
    }

    if (plan.nextAttempt) this.scheduleRetry(task, plan.nextAttempt, plan.delayMs, session.enabledAtStart);
  }

  private scheduleRetry(task: ScheduleTask, nextAttempt: number, delayMs: number, expectedEnabled: boolean) {
    const prev = this.retryTimers.get(task.id);
    if (prev) clearTimeout(prev);
    const t = setTimeout(() => {
      this.retryTimers.delete(task.id);
      const cur = this.tasks.find(x => x.id === task.id);
      if (!cur) return; // 任务已被删除
      // 只比“和开始时是否一致”：中途被用户关掉就别再拉起来；本来就没启用（手动跑一次）的重试照跑。
      // 「仅一次」任务触发后本来就会自动停用，那不是用户关的，不能因此把它的重试吞掉。
      const selfDisabled = cur.type === 'once';
      if (cur.enabled !== expectedEnabled && !selfDisabled) {
        if (this.mainWin && !this.mainWin.isDestroyed()) {
          this.mainWin.webContents.send('workflow-log', `⏰ 定时任务「${cur.name}」的自动重试已取消（任务已被停用）`);
        }
        return;
      }
      void this.trigger(cur.id, nextAttempt, '失败重试');
    }, Math.max(1000, delayMs));
    this.retryTimers.set(task.id, t);
  }

  private notifyResult(task: ScheduleTask, success: boolean, message: string, plan: RetryPlan) {
    if (success) return; // 成功不打扰用户，编辑器日志面板里能看到
    try {
      if (!Notification.isSupported()) return;
      const title = plan.autoDisable ? `⛔ 定时任务已停用：${task.name}` : `⚠️ 定时任务失败：${task.name}`;
      const body = [plan.reason, message].filter(Boolean).join('\n');
      new Notification({ title, body: String(body).slice(0, 300) }).show();
    } catch { /* 通知失败不影响运行 */ }
  }

  /** 某个任务的运行记录（含目录，界面要能一键打开） */
  listRunLogs(taskId: string): { dir: string; runs: RunIndexEntry[] } {
    return { dir: this.taskDir(taskId), runs: sortRunsNewestFirst(this.readIndex(taskId)) };
  }

  /** 读日志正文：只允许读日志根目录内的文件 */
  readRunLog(filePath: string): { ok: boolean; content?: string; error?: string } {
    const p = String(filePath || '');
    if (!p || !isInsideDir(this.logDirRoot(), p)) {
      return { ok: false, error: '只能查看定时任务日志目录里的文件' };
    }
    try {
      const stat = fs.statSync(p);
      if (stat.size > 2 * 1024 * 1024) {
        const size = 512 * 1024;
        const fd = fs.openSync(p, 'r');
        const buf = Buffer.alloc(size);
        const read = fs.readSync(fd, buf, 0, size, stat.size - size);
        fs.closeSync(fd);
        return { ok: true, content: `…（日志共 ${(stat.size / 1024).toFixed(0)} KB，只显示最后 ${size / 1024} KB）\n${buf.toString('utf-8', 0, read)}` };
      }
      return { ok: true, content: fs.readFileSync(p, 'utf-8') };
    } catch (err: any) {
      return { ok: false, error: String(err?.message || err) };
    }
  }

  clearRunLogs(taskId: string): { ok: boolean; removed: number; error?: string } {
    if (this.running.has(taskId)) {
      return { ok: false, removed: 0, error: '任务正在运行，等这次跑完再清日志' };
    }
    const dir = this.taskDir(taskId);
    let removed = 0;
    for (const e of this.readIndex(taskId)) {
      try { fs.rmSync(path.join(dir, e.file), { force: true }); removed++; } catch { /* ignore */ }
    }
    try { fs.writeFileSync(this.indexPath(taskId), '[]', 'utf-8'); } catch { /* ignore */ }
    return { ok: true, removed };
  }

  revealRunLogs(taskId: string): boolean {
    const dir = this.taskDir(taskId);
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
    try { shell.openPath(dir); } catch { return false; }
    return true;
  }

  // ==================== 触发与运行 ====================

  // 触发一次运行（定时到点 / 手动立即运行 / 失败重试）
  async trigger(taskId: string, attempt = 1, trigger = '定时触发'): Promise<{ success: boolean; message: string }> {
    const task = this.tasks.find(t => t.id === taskId);
    if (!task) return { success: false, message: '任务不存在' };
    if (this.running.has(taskId)) {
      return { success: false, message: '该任务已在运行中，本次跳过' };
    }
    // 手动运行/定时触发时，作废这条任务待重试的计划，避免同一任务跑两次
    const pendingRetry = this.retryTimers.get(taskId);
    if (pendingRetry) { clearTimeout(pendingRetry); this.retryTimers.delete(taskId); }

    const retryTimes = Math.max(0, Math.floor(task.retryTimes || 0));
    const totalAttempts = retryTimes + 1;

    let workflowJson: string;
    try {
      workflowJson = fs.readFileSync(task.workflowPath, 'utf-8');
    } catch (err: any) {
      // 流程文件读不到也要留痕：这次算一次失败的尝试，该重试就重试
      const message = `读取流程文件失败: ${err.message}`;
      const session = this.startSession(task, attempt, totalAttempts, trigger);
      this.appendToLog(session, `[调度器] ${message}`);
      this.finalizeAttempt(task, session, false, message);
      return { success: false, message };
    }

    this.running.add(taskId);
    const session = this.startSession(task, attempt, totalAttempts, trigger);
    const runner = new BrowserWindow({
      show: false,
      width: 900,
      height: 640,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    // 定时任务的运行窗口必须真的出现在屏幕上：
    //  - 流程里的「输入/选择/自定义对话框、消息提示」要人看得见、点得到（隐藏窗口里弹窗没人回答）；
    //  - 运行器的「停止」按钮也得能点到，否则卡住的流程只能等 2 小时硬超时。
    // 用 showInactive：出现但不抢焦点，凌晨跑任务不会把你正在干的事顶掉。
    runner.once('ready-to-show', () => {
      if (!runner.isDestroyed()) runner.showInactive();
    });
    const wcId = runner.webContents.id;
    this.sessions.set(wcId, session);
    // 窗口关了之后 webContents 已经不可访问，所以崩溃标记要在关闭前记下来
    let crashed = false;
    runner.webContents.on('render-process-gone', () => { crashed = true; });

    const isDev = !!(process.env.VITE_DEV_SERVER_URL) || process.env.NODE_ENV === 'development';
    if (isDev) {
      const base = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
      await runner.loadURL(`${base}?autorun=1&taskId=${taskId}`);
    } else {
      await runner.loadFile(path.join(__dirname, '../dist/index.html'), {
        query: { autorun: '1', taskId },
      });
    }

    // 硬超时保护：超过上限强制结束
    const guard = setTimeout(() => {
      if (this.running.has(taskId)) {
        this.finishRun(wcId, false, `运行超过 ${HARD_TIMEOUT_MS / 3600000} 小时被强制终止`);
      }
    }, HARD_TIMEOUT_MS);

    // 运行器窗口异常退出（崩溃 / 被手动关掉）时的清理，防止任务卡在"运行中"
    runner.on('closed', () => {
      clearTimeout(guard);
      const still = this.sessions.get(wcId);
      if (!still) return; // 正常跑完：finishRun 已经收尾
      this.sessions.delete(wcId);
      const cur = this.tasks.find(t => t.id === still.taskId);
      if (!cur) { this.running.delete(still.taskId); return; }
      this.finalizeAttempt(cur, still, false, crashed ? '运行器渲染进程崩溃' : '运行器窗口被关闭，本次未完成', {
        allowRetry: crashed,
      });
    });

    return { success: true, message: attempt > 1 ? `已触发第 ${attempt}/${totalAttempts} 次尝试` : '已触发' };
  }

  // 运行器窗口查询要执行的内容
  getRunInfo(senderId: number): { title: string; workflowJson: string } | null {
    const session = this.sessions.get(senderId);
    if (!session) return null;
    const task = this.tasks.find(t => t.id === session.taskId);
    if (!task) return null;
    try {
      const title = session.totalAttempts > 1
        ? `${task.name}（第 ${session.attempt}/${session.totalAttempts} 次尝试）`
        : task.name;
      return { title, workflowJson: fs.readFileSync(task.workflowPath, 'utf-8') };
    } catch {
      return null;
    }
  }

  // 运行结束回调（由运行器窗口或超时守卫触发）
  finishRun(senderId: number, success: boolean, message: string) {
    const session = this.sessions.get(senderId);
    this.sessions.delete(senderId);
    const win = BrowserWindow.getAllWindows().find(w => w.webContents.id === senderId);
    if (win && !win.isDestroyed()) win.close();
    if (!session) return;
    const task = this.tasks.find(t => t.id === session.taskId);
    if (!task) { this.running.delete(session.taskId); return; }
    this.finalizeAttempt(task, session, success, message);
  }
}

export const schedulerManager = new SchedulerManager();

export function registerSchedulerIPC(mainWindow: BrowserWindow) {
  schedulerManager.setMainWindow(mainWindow);

  ipcMain.handle('scheduler:list', () => schedulerManager.list());
  ipcMain.handle('scheduler:create', (_, task) => schedulerManager.create(task));
  ipcMain.handle('scheduler:update', (_, id: string, patch) => schedulerManager.update(id, patch));
  ipcMain.handle('scheduler:remove', (_, id: string) => schedulerManager.remove(id));
  ipcMain.handle('scheduler:toggle', (_, id: string, enabled: boolean) => schedulerManager.toggle(id, enabled));
  ipcMain.handle('scheduler:run-now', async (_, id: string) => schedulerManager.trigger(id, 1, '手动运行'));
  // 运行日志：列出 / 读正文 / 清空 / 打开目录
  ipcMain.handle('scheduler:logs', (_, id: string) => schedulerManager.listRunLogs(id));
  ipcMain.handle('scheduler:read-log', (_, file: string) => schedulerManager.readRunLog(file));
  ipcMain.handle('scheduler:clear-logs', (_, id: string) => schedulerManager.clearRunLogs(id));
  ipcMain.handle('scheduler:reveal-logs', (_, id: string) => schedulerManager.revealRunLogs(id));
  // 运行器窗口的「跑什么 / 跑完了」统一走 runner:source / runner:finished（见 main.ts），
  // 它们会按窗口来源分派到这里；避免同一个运行器两套协议。
}
