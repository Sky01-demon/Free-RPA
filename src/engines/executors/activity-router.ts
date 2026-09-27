import { PageObject, RpaElement } from '../../types';

export interface ExecutionContext {
  nodeId: string;
  activityType: string;
  config: Record<string, any>;
  variables: Record<string, any>;
  /** 当前流程的元素库：组件里的元素对象引用（elementId）在这里查选择器 */
  elements?: RpaElement[];
  setVariable: (name: string, value: any) => void;
  getVariable: (name: string) => any;
  log: (level: 'info' | 'warn' | 'error' | 'success', message: string) => void;
  abortSignal: AbortSignal;
  /**
   * 「本次流程获取到的网页对象」（唯一所有者是执行引擎，每次执行从空开始）。
   *
   * 「获取网页对象 / 打开网页 / 获取已打开网页」产出对象时写进来，之后任何没显式绑定
   * 页面的组件默认就用它 —— 这就是影刀里「网页对象一路传下去」的语义；
   * 引擎持有而不是模块级变量，才不会跨流程/跨次执行泄漏（老实现就是这么串页的）。
   */
  getPageObject?: () => PageObject | null;
  setPageObject?: (page: PageObject | null) => void;
}

type ActivityExecutor = (ctx: ExecutionContext) => Promise<any>;

const executors = new Map<string, ActivityExecutor>();

export function registerExecutor(activityType: string, executor: ActivityExecutor) {
  executors.set(activityType, executor);
}

// 旧命名 → 当前命名（兼容历史流程 JSON）
const ACTIVITY_ALIASES: Record<string, string> = {
  'flow.delay': 'flow.wait',
  'flow.forLoop': 'flow.for',
  'flow.whileLoop': 'flow.while',
  'flow.tryCatch': 'flow.try',
  'flow.callSubFlow': 'flow.subprocess',
  'flow.return': 'flow.end',
  'file.readCSV': 'file.readCsv',
};

export async function executeActivity(ctx: ExecutionContext): Promise<any> {
  const type = ACTIVITY_ALIASES[ctx.activityType] || ctx.activityType;
  const executor = executors.get(type);
  if (executor) {
    return await executor(ctx);
  }
  // Fallback: log that no executor exists
  ctx.log('warn', `⚠️ 组件 "${ctx.activityType}" 暂无执行器，跳过`);
  return null;
}

// Register all executors
import { registerBrowserExecutors } from './browser-executor';
import { registerDesktopExecutors } from './desktop-executor';
import { registerDataExecutors } from './data-executor';
import { registerFlowExecutors } from './flow-executor';
import { registerFileExecutors } from './file-executor';
import { registerHttpExecutors } from './http-executor';
import { registerImageExecutors } from './image-executor';
import { registerTableExecutors } from './table-executor';
import { registerSystemExecutors } from './system-executor';
import { registerCryptoExecutors } from './crypto-executor';
import { registerMailExecutors } from './mail-executor';
import { registerDbExecutors } from './db-executor';
import { registerOfficeExecutors } from './office-executor';
import { registerPythonExecutors } from './python-executor';

registerBrowserExecutors(registerExecutor);
registerDesktopExecutors(registerExecutor);
registerDataExecutors(registerExecutor);
registerFlowExecutors(registerExecutor);
registerFileExecutors(registerExecutor);
registerHttpExecutors(registerExecutor);
registerImageExecutors(registerExecutor);
registerTableExecutors(registerExecutor);
registerSystemExecutors(registerExecutor);
registerCryptoExecutors(registerExecutor);
registerMailExecutors(registerExecutor);
registerDbExecutors(registerExecutor);
registerOfficeExecutors(registerExecutor);
registerPythonExecutors(registerExecutor);
