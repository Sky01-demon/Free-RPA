import { Node, Edge } from '@xyflow/react';
import { PageObject, RpaElement, Variable } from '../types';
import { executeActivity, ExecutionContext } from './executors/activity-router';
import { resolvePath, formatValue } from '../utils/expression-parser';

export interface EngineOptions {
  onNodeStart?: (nodeId: string) => void;
  onNodeComplete?: (nodeId: string, result: any) => void;
  onNodeError?: (nodeId: string, error: Error) => void;
  onLog?: (level: 'info' | 'warn' | 'error' | 'success', message: string, nodeId?: string) => void;
  onVariableChange?: (name: string, value: any) => void;
  onBreakpointHit?: (nodeId: string) => void;
  breakpoints?: Set<string>;
  stepMode?: boolean;
  stepDelay?: number; // ms between steps in step mode
  /** 从指定节点开始跑（「从此处运行」/「单节点运行」）；不填 = 从开始节点 */
  startNodeId?: string;
  /**
   * 只运行这一个节点：不跟随下游连线。
   * 用于「仅运行此节点」调试——快速验证一个组件的配置对不对。
   */
  onlyNodeId?: string;
  /** 禁用（跳过）的节点 id 集合；引擎遇到会直接顺着第一条出边往下走 */
  disabledNodeIds?: Set<string>;
}

interface ExecutableNode {
  id: string;
  activityType: string;
  label: string;
  config: Record<string, any>;
  outDegree: number;
  sourceHandles: string[]; // for condition nodes: ['true', 'false'] or ['default']
}

/**
 * 「跳出/继续循环」用的约定错误信号（组件抛、循环捕获）。
 * 用错误信号而不是全局标志位，是因为要只影响「最内层」循环，且嵌套/并发都不会串味。
 */
const BREAK_LOOP = 'BREAK_LOOP';
const CONTINUE_LOOP = 'CONTINUE_LOOP';

function isLoopSignal(message: unknown): boolean {
  return message === BREAK_LOOP || message === CONTINUE_LOOP;
}

/** 带分支的容器组件：禁用时整块跳过，直接走「结束后继续」出口 */
const CONTAINER_TYPES = new Set(['flow.condition', 'flow.for', 'flow.forEach', 'flow.while', 'flow.try', 'flow.retry']);

interface ExecutionPlan {
  topoOrder: string[];
  adjacency: Map<string, string[]>; // nodeId -> [targetNodeIds]
  edgeMap: Map<string, Edge>;       // edgeId -> Edge
  nodes: Map<string, ExecutableNode>;
  edgesBySource: Map<string, Edge[]>; // sourceNodeId -> edges
}

export class WorkflowEngine {
  private nodes: Node[] = [];
  private edges: Edge[] = [];
  private variables: Variable[] = [];
  private elements: RpaElement[] = [];
  private runtimeVars: Record<string, any> = {};
  /**
   * 本次执行获取到的网页对象（影刀式「网页对象一路传下去」的唯一所有者）。
   * 组件没显式绑定页面时默认用它；每次 load / run 都清空，绝不跨执行泄漏。
   */
  private runPageObject: PageObject | null = null;
  private plan: ExecutionPlan | null = null;
  private abortController: AbortController | null = null;
  private isPaused = false;
  private stepResolve: (() => void) | null = null;
  private pauseResolve: (() => void) | null = null;
  private pauseAnnounced = false;
  private options: EngineOptions = {};
  private stopRequested = false;
  /** 本次运行里「流程结束」执行过几次：条件 / 异常处理用它判断分支里有没有放「流程结束」 */
  private endHits = 0;

  constructor() {}

  load(nodes: Node[], edges: Edge[], variables?: Variable[], elements?: RpaElement[]) {
    this.nodes = nodes;
    this.edges = edges;
    this.variables = variables || [];
    // 元素库：组件里的「元素对象」引用在执行时解析成当前选择器
    this.elements = elements || [];
    // 换流程/重新装载 → 上一个流程的网页对象不能留下来
    this.runPageObject = null;
    // Initialize runtime variables from definitions
    this.runtimeVars = {};
    for (const v of this.variables) {
      this.runtimeVars[v.name] = v.defaultValue ?? '';
    }
    this.plan = this.buildPlan(nodes, edges);
  }

  private buildPlan(nodes: Node[], edges: Edge[]): ExecutionPlan {
    const nodeMap = new Map<string, ExecutableNode>();
    const edgesBySource = new Map<string, Edge[]>();
    const adjacency = new Map<string, string[]>();
    const edgeMap = new Map<string, Edge>();

    // Build executable nodes
    for (const node of nodes) {
      const outgoingEdges = edges.filter(e => e.source === node.id);
      edgesBySource.set(node.id, outgoingEdges);

      // Determine source handles (for conditional branching)
      const sourceHandles = [...new Set(outgoingEdges.map(e => e.sourceHandle || 'default'))];
      nodeMap.set(node.id, {
        id: node.id,
        activityType: (node.data as any).activityType || 'unknown',
        label: (node.data as any).label || node.id,
        config: (node.data as any).config || {},
        outDegree: outgoingEdges.length,
        sourceHandles,
      });
    }

    // Build adjacency list (only follow first edge for non-conditional)
    for (const node of nodes) {
      const outgoing = edgesBySource.get(node.id) || [];
      adjacency.set(node.id, outgoing.map(e => e.target));
    }

    for (const edge of edges) {
      edgeMap.set(edge.id, edge);
    }

    // Topological sort
    const topoOrder = this.topologicalSort(nodes, edges);

    return { topoOrder, adjacency, edgeMap, nodes: nodeMap, edgesBySource };
  }

  private topologicalSort(nodes: Node[], edges: Edge[]): string[] {
    const inDegree = new Map<string, number>();
    const adj = new Map<string, string[]>();

    for (const node of nodes) {
      inDegree.set(node.id, 0);
      adj.set(node.id, []);
    }
    for (const edge of edges) {
      inDegree.set(edge.target, (inDegree.get(edge.target) || 0) + 1);
      adj.get(edge.source)?.push(edge.target);
    }

    const queue: string[] = [];
    for (const [id, deg] of inDegree) {
      if (deg === 0) queue.push(id);
    }

    const result: string[] = [];
    while (queue.length > 0) {
      const current = queue.shift()!;
      result.push(current);
      for (const neighbor of (adj.get(current) || [])) {
        const newDeg = (inDegree.get(neighbor) || 1) - 1;
        inDegree.set(neighbor, newDeg);
        if (newDeg === 0) queue.push(neighbor);
      }
    }
    return result;
  }

  async run(options: EngineOptions = {}) {
    if (!this.plan) {
      throw new Error('No workflow loaded. Call load() first.');
    }

    this.options = options;
    this.abortController = new AbortController();
    this.stopRequested = false;
    this.endHits = 0;
    this.isPaused = false;
    // 每次执行都从「没有网页对象」开始：上一次运行留下的页面不得影响这一次
    this.runPageObject = null;

    const startTime = Date.now();
    options.onLog?.('info', '🚀 流程开始运行...');

    try {
      // 起点不能写死 id：编辑器里的开始节点 id 是 'start'，但导入/手工拼的流程 id 可能不同。
      // 之前写死 'start' 时，id 不一样的流程会「一个节点都不跑」却报运行成功（真机上踩过）。
      const startNode = [...this.plan.nodes.values()].find(n => n.activityType === 'start') || this.plan.nodes.get('start');
      if (!startNode) throw new Error('流程没有开始节点：请拖入一个「开始」组件后再运行');

      // 「从当前节点运行」：不填就从开始节点；填了但找不到（节点被删了）就明确报错，
      // 不能悄悄退回从头跑 —— 用户点的是「从此处运行」，从头跑等于偷偷换了目标。
      let entryId = startNode.id;
      if (options.startNodeId) {
        if (!this.plan.nodes.has(options.startNodeId)) {
          throw new Error('指定的起始节点不存在（可能已被删除），请重新选择节点');
        }
        entryId = options.startNodeId;
        options.onLog?.('info', `▶️ 从「${this.plan.nodes.get(entryId)!.label}」开始运行（跳过它之前的节点）`);
      }
      await this.executeFromNode(entryId, new Set(), options);

      if (!this.stopRequested) {
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        options.onLog?.('success', `✅ 流程运行完成 (${elapsed}s)`);
      }
    } catch (err: any) {
      if (err.message === 'STOP_REQUESTED') {
        options.onLog?.('warn', '⏹️ 流程已停止');
      } else if (err.message === 'PAUSE_REQUESTED') {
        options.onLog?.('info', '⏸️ 流程已暂停');
      } else if (isLoopSignal(err.message)) {
        // 「跳出/继续循环」逃到了最外层 —— 说明它不在任何循环体里，这是流程写错了，必须报错而不是静默放过
        options.onLog?.('error', '❌「跳出循环 / 继续循环」只能放在循环体里（当前不在任何循环中）');
        throw new Error('「跳出循环 / 继续循环」不在循环体内，无法执行');
      } else {
        options.onLog?.('error', `❌ 运行错误: ${err.message}`);
        throw err;
      }
    }
  }

  private async executeFromNode(
    nodeId: string,
    visited: Set<string>,
    options: EngineOptions,
  ) {
    if (this.stopRequested) throw new Error('STOP_REQUESTED');
    if (this.abortController?.signal.aborted) throw new Error('STOP_REQUESTED');

    const plan = this.plan!;
    const exeNode = plan.nodes.get(nodeId);
    if (!exeNode) return;

    // 「禁用节点」：跳过它本身，但保持流程继续 —— 顺着第一条出边走，
    // 用户临时排掉某一步（比如调试时不要发邮件）不用反复删节点再连回来。
    if (options.disabledNodeIds?.has(nodeId) && exeNode.activityType !== 'start') {
      options.onLog?.('warn', `⏭️ 已跳过（节点被禁用）: ${exeNode.label}`, nodeId);
      const childVisited = new Set([...visited, nodeId]);
      // 分支类节点的出口含义不确定，禁用它时只看默认出边，避免跑到「失败分支」里
      const outs = (plan.edgesBySource.get(nodeId) || []);
      // 分支类节点（条件 / 循环 / 异常处理）被禁用 = 整个块都不跑：跳到块后面的步骤，
      // 而不是随便走第一条出边（那样会把循环体当成普通步骤跑一遍）
      const skipHandle = CONTAINER_TYPES.has(exeNode.activityType) ? 'done' : 'default';
      const nextEdge = outs.find(e => (e.sourceHandle || 'default') === skipHandle) || outs[0];
      if (nextEdge) await this.executeFromNode(nextEdge.target, childVisited, options);
      return;
    }

    // Pause gate: block before executing the node until resume() is called
    await this.waitWhilePaused(options);

    // Check if node exists in the execution plan (start node may not be in topoOrder)
    const context: ExecutionContext = {
      nodeId,
      activityType: exeNode.activityType,
      config: this.resolveConfig(exeNode.config),
      variables: this.runtimeVars,
      elements: this.elements,
      setVariable: (name: string, value: any) => {
        this.runtimeVars[name] = value;
        options.onVariableChange?.(name, value);
      },
      getVariable: (name: string) => this.runtimeVars[name],
      getPageObject: () => this.runPageObject,
      setPageObject: (page: PageObject | null) => { this.runPageObject = page; },
      log: (level, msg) => options.onLog?.(level, msg, nodeId),
      abortSignal: this.abortController!.signal,
    };

    // Check breakpoints / step mode: wait until user steps forward
    if (options.breakpoints?.has(nodeId) || options.stepMode) {
      options.onBreakpointHit?.(nodeId);
      options.onLog?.('info', `⏸️ ${options.breakpoints?.has(nodeId) ? '断点命中' : '单步执行'}: ${exeNode.label}`, nodeId);
      await this.waitForStep();
    }

    // Notify node start
    options.onNodeStart?.(nodeId);

    try {
      // Execute the activity
      const result = await executeActivity(context);
      
      // Store outputs in variables
      if (result && typeof result === 'object') {
        for (const [key, value] of Object.entries(result)) {
          const varName = `${exeNode.activityType.replace(/\./g, '_')}_${key}`;
          context.setVariable(varName, value);
        }
      }

      options.onNodeComplete?.(nodeId, result);

      // 「仅运行此节点」：跑完就收工，不往下游扩散（避免误触发发邮件、提交表单这类动作）
      if (options.onlyNodeId && options.onlyNodeId === nodeId) {
        options.onLog?.('info', `🔬 已单独运行「${exeNode.label}」，未继续执行下游节点`, nodeId);
        return;
      }

      // Determine next nodes
      if (exeNode.activityType === 'flow.end') {
        // 流程结束：这一段到此为止（循环体里只结束本轮；最外层就是整个流程结束）。
        // 记一笔：条件 / 异常处理的分支里放了它，块结束后就不再往下接。
        this.endHits += 1;
        return;
      }

      const childVisited = new Set([...visited, nodeId]);

      if (exeNode.activityType === 'flow.condition') {
        // Condition: follow true/false branch (evaluate once, from raw config)
        const conditionResult = this.evaluateExpression(
          String(exeNode.config.condition || 'false'),
          this.runtimeVars,
        );
        const handleId = conditionResult ? 'true' : 'false';
        const nextEdges = (plan.edgesBySource.get(nodeId) || []).filter(
          e => (e.sourceHandle || 'default') === handleId,
        );
        const endsBefore = this.endHits;
        if (nextEdges.length > 0) {
          await this.executeFromNode(nextEdges[0].target, childVisited, options);
        }
        // 分支走完后从「继续」出口接着往下走（老流程没接这条线 = 到此为止，行为不变）；
        // 分支里放了「流程结束」就到此为止
        if (this.endHits === endsBefore) {
          await this.followContinuation(nodeId, childVisited, options);
        }
      } else if (exeNode.activityType === 'flow.for') {
        // For loop
        const loopCount = Math.floor(Number(context.config.count ?? exeNode.config.count ?? 10)) || 10;
        const loopVar = exeNode.config.variable || 'i';
        const nextEdges = plan.edgesBySource.get(nodeId) || [];
        const loopBodyTarget = nextEdges.find(e => (e.sourceHandle || 'default') === 'loop')?.target
          || nextEdges.find(e => (e.sourceHandle || 'default') !== 'done')?.target;
        
        const endsBefore = this.endHits;
        if (loopBodyTarget) {
          for (let i = 0; i < loopCount; i++) {
            if (this.stopRequested) throw new Error('STOP_REQUESTED');
            context.setVariable(loopVar, i);
            try {
              await this.executeFromNode(loopBodyTarget, new Set(), options);
            } catch (loopErr: any) {
              if (loopErr.message === BREAK_LOOP) {
                options.onLog?.('info', `🛑 已跳出 For 循环（第 ${i + 1} 次）`, nodeId);
                break;
              }
              if (loopErr.message === CONTINUE_LOOP) continue;
              throw loopErr;
            }
          }
        }
        // 循环体里的「流程结束」只结束本轮：循环照常跑完，之后照样往下接
        this.endHits = endsBefore;

        // Follow 'done' branch
        const doneEdge = nextEdges.find(e => (e.sourceHandle || 'default') === 'done');
        if (doneEdge) {
          await this.executeFromNode(doneEdge.target, childVisited, options);
        }
      } else if (exeNode.activityType === 'flow.while') {
        // While loop
        const nextEdges = plan.edgesBySource.get(nodeId) || [];
        const loopBodyTarget = nextEdges.find(e => (e.sourceHandle || 'default') === 'loop')?.target;
        const maxIterations = 10000; // Safety limit
        let iterations = 0;
        const endsBefore = this.endHits;

        while (iterations < maxIterations) {
          if (this.stopRequested) throw new Error('STOP_REQUESTED');
          // Re-evaluate raw condition every iteration: loop body may change variables
          const conditionResult = this.evaluateExpression(
            String(exeNode.config.condition || 'false'),
            this.runtimeVars,
          );
          if (!conditionResult) break;
          if (loopBodyTarget) {
            try {
              await this.executeFromNode(loopBodyTarget, new Set(), options);
            } catch (loopErr: any) {
              if (loopErr.message === BREAK_LOOP) {
                options.onLog?.('info', `🛑 已跳出 While 循环（第 ${iterations + 1} 轮）`, nodeId);
                break;
              }
              if (loopErr.message === CONTINUE_LOOP) {
                iterations++;
                continue;
              }
              throw loopErr;
            }
          }
          iterations++;
        }
        if (iterations >= maxIterations) {
          options.onLog?.('warn', `⚠️ While 循环达到安全上限 ${maxIterations} 次，已强制退出`, nodeId);
        }
        this.endHits = endsBefore;

        const doneEdge = nextEdges.find(e => (e.sourceHandle || 'default') === 'done');
        if (doneEdge) {
          await this.executeFromNode(doneEdge.target, childVisited, options);
        }
      } else if (exeNode.activityType === 'flow.forEach') {
        // 遍历集合（列表 / 字典 / 文本多行）：空集合直接走「循环完成」，不报错
        const nextEdges = plan.edgesBySource.get(nodeId) || [];
        const loopBodyTarget = nextEdges.find(e => (e.sourceHandle || 'default') === 'loop')?.target
          || nextEdges.find(e => (e.sourceHandle || 'default') !== 'done')?.target;
        const doneEdge = nextEdges.find(e => (e.sourceHandle || 'default') === 'done');

        const { entries, kind } = this.resolveLoopEntries(context.config.list);
        const itemVar = String(exeNode.config.itemVariable || 'item').trim() || 'item';
        const idxVar = String(exeNode.config.indexVariable ?? 'idx').trim();
        if (entries.length === 0) {
          options.onLog?.('warn', `⚠️ 要遍历的${kind}没有内容（0 项），循环体一次都不会跑`, nodeId);
        }

        const endsBefore = this.endHits;
        if (loopBodyTarget) {
          for (let i = 0; i < entries.length; i++) {
            if (this.stopRequested) throw new Error('STOP_REQUESTED');
            const [key, value] = entries[i];
            context.setVariable(itemVar, value);
            if (idxVar && idxVar !== '-') context.setVariable(idxVar, key);
            try {
              await this.executeFromNode(loopBodyTarget, new Set(), options);
            } catch (loopErr: any) {
              if (loopErr.message === BREAK_LOOP) {
                options.onLog?.('info', `🛑 已跳出遍历（第 ${i + 1}/${entries.length} 项）`, nodeId);
                break;
              }
              if (loopErr.message === CONTINUE_LOOP) continue;
              throw loopErr;
            }
          }
        }
        this.endHits = endsBefore;

        if (doneEdge) {
          await this.executeFromNode(doneEdge.target, childVisited, options);
        }
      } else if (exeNode.activityType === 'flow.retry') {
        // 重试：把「要执行的流程」整段跑，失败按间隔再来；没有「仍失败」分支就真失败
        const nextEdges = plan.edgesBySource.get(nodeId) || [];
        const tryTarget = nextEdges.find(e => (e.sourceHandle || 'default') === 'try')?.target
          || nextEdges.find(e => (e.sourceHandle || 'default') !== 'catch')?.target;
        const doneTarget = nextEdges.find(e => (e.sourceHandle || 'default') === 'done')?.target;
        const catchTarget = nextEdges.find(e => (e.sourceHandle || 'default') === 'catch')?.target;

        const retries = Math.min(50, Math.max(0, Math.floor(Number(exeNode.config.times ?? 3)) || 0));
        const intervalSec = Math.min(3600, Math.max(0, Number(exeNode.config.interval ?? 3) || 0));
        const totalAttempts = retries + 1;

        let succeeded = false;
        let lastError: any = null;
        for (let attempt = 1; attempt <= totalAttempts; attempt++) {
          if (this.stopRequested) throw new Error('STOP_REQUESTED');
          try {
            if (tryTarget) await this.executeFromNode(tryTarget, new Set(), options);
            succeeded = true;
            if (attempt > 1) {
              options.onLog?.('success', `✅ 第 ${attempt}/${totalAttempts} 次尝试成功`, nodeId);
            }
            break;
          } catch (retryErr: any) {
            // 停止/暂停/循环信号都要原样上抛，不能被重试吞掉
            if (retryErr.message === 'STOP_REQUESTED' || retryErr.message === 'PAUSE_REQUESTED' || isLoopSignal(retryErr.message)) {
              throw retryErr;
            }
            lastError = retryErr;
            if (attempt < totalAttempts) {
              options.onLog?.('warn', `⚠️ 第 ${attempt}/${totalAttempts} 次尝试失败：${retryErr.message}${intervalSec > 0 ? `，${intervalSec} 秒后重试` : '，立即重试'}`, nodeId);
              if (intervalSec > 0) await this.sleepWithAbort(intervalSec * 1000);
            }
          }
        }

        if (succeeded) {
          if (doneTarget) await this.executeFromNode(doneTarget, childVisited, options);
        } else {
          const message = String(lastError?.message ?? '未知错误');
          options.onLog?.('error', `❌ 重试 ${totalAttempts} 次仍失败：${message}`, nodeId);
          context.setVariable('_error', message);
          if (catchTarget) {
            await this.executeFromNode(catchTarget, childVisited, options);
          } else {
            throw lastError instanceof Error ? lastError : new Error(message);
          }
        }
      } else if (exeNode.activityType === 'flow.wait') {
        // Wait/delay (abort-aware so stop() takes effect during long waits)
        const ms = Math.max(0, Number(context.config.duration ?? exeNode.config.duration ?? 1000)) || 1000;
        await this.sleepWithAbort(ms);
        // Follow first outgoing edge
        const nextEdges = plan.edgesBySource.get(nodeId) || [];
        if (nextEdges.length > 0) {
          await this.executeFromNode(nextEdges[0].target, childVisited, options);
        }
      } else if (exeNode.activityType === 'flow.try') {
        // Try-catch: follow main path, catch on error
        const nextEdges = plan.edgesBySource.get(nodeId) || [];
        const endsBefore = this.endHits;
        const mainTarget = nextEdges.find(e => (e.sourceHandle || 'default') === 'try')?.target
          || nextEdges[0]?.target;
        const catchTarget = nextEdges.find(e => (e.sourceHandle || 'default') === 'catch')?.target;
        const finallyTarget = nextEdges.find(e => (e.sourceHandle || 'default') === 'finally')?.target;

        try {
          if (mainTarget) await this.executeFromNode(mainTarget, childVisited, options);
        } catch (err: any) {
          if (err.message === 'STOP_REQUESTED' || err.message === 'PAUSE_REQUESTED' || isLoopSignal(err.message)) throw err;
          context.setVariable('_error', err.message);
          options.onLog?.('warn', `⚠️ 异常捕获: ${err.message}`, nodeId);
          if (catchTarget) await this.executeFromNode(catchTarget, childVisited, options);
        }
        if (finallyTarget) await this.executeFromNode(finallyTarget, childVisited, options);
        // 整个块跑完后从「继续」出口接着往下走（老流程没接这条线 = 到此为止，行为不变）；
        // 正常 / 出错两支里放了「流程结束」就到此为止
        if (this.endHits === endsBefore) {
          await this.followContinuation(nodeId, childVisited, options);
        }
      } else {
        // Default: follow only the first outgoing edge (in connection order),
        // so multiple parallel edges no longer cause duplicated branch execution.
        const nextEdges = plan.edgesBySource.get(nodeId) || [];
        if (nextEdges.length > 1) {
          options.onLog?.('warn', `⚠️ 节点 "${exeNode.label}" 有 ${nextEdges.length} 条出边，仅执行第一条`, nodeId);
        }
        if (nextEdges[0]) {
          await this.executeFromNode(nextEdges[0].target, childVisited, options);
        }
      }
    } catch (err: any) {
      // 「跳出/继续循环」不是错误，只是给循环的信号 —— 不要把节点标红
      if (!isLoopSignal(err?.message)) options.onNodeError?.(nodeId, err);
      throw err;
    }
  }

  /**
   * 容器跑完后从「结束后继续」出口（sourceHandle = 'done'）往下走。
   * 条件判断 / 异常处理专门用它：清单模式下块里的步骤走完，要接着执行块后面的步骤。
   * 没接这条线就什么都不做。
   */
  private async followContinuation(nodeId: string, visited: Set<string>, options: EngineOptions) {
    if (this.stopRequested || this.abortController?.signal.aborted) return;
    const next = (this.plan!.edgesBySource.get(nodeId) || []).find(
      e => (e.sourceHandle || 'default') === 'done',
    );
    if (next) await this.executeFromNode(next.target, visited, options);
  }

  /**
   * 把「要遍历的集合」解析成 [序号, 值] 列表。
   * 列表 → 序号是 0 起下标；字典 → 序号是键；文本 → 按行/逗号拆（JSON 数组优先）。
   */
  private resolveLoopEntries(raw: any): { entries: Array<[any, any]>; kind: string } {
    let value = raw;
    if (typeof value === 'string') {
      const text = value.trim();
      if (!text) return { entries: [], kind: '集合' };
      try {
        value = JSON.parse(text);
      } catch {
        const parts = text.split(/\r?\n|,/).map(s => s.trim()).filter(s => s !== '');
        return { entries: parts.map((s, i) => [i, s] as [any, any]), kind: `文本（拆成 ${parts.length} 项）` };
      }
    }
    if (Array.isArray(value)) {
      return { entries: value.map((v, i) => [i, v] as [any, any]), kind: '列表' };
    }
    if (value && typeof value === 'object') {
      return { entries: Object.entries(value as Record<string, any>), kind: '字典（序号是键）' };
    }
    if (value === null || value === undefined || value === '') {
      return { entries: [], kind: '集合' };
    }
    return { entries: [], kind: `${typeof value}（不是集合）` };
  }

  private resolveConfig(config: Record<string, any>): Record<string, any> {
    const resolved: Record<string, any> = {};
    for (const [key, value] of Object.entries(config)) {
      if (typeof value === 'string') {
        resolved[key] = this.resolveString(value);
      } else {
        resolved[key] = value;
      }
    }
    return resolved;
  }

  /**
   * 普通字符串配置解析（可预测语义，避免把变量名/选择器等误当表达式吞掉）：
   * - 整串就是一个 {{...}} → 作为 JS 表达式求值（可引用变量）
   * - 混排文本 → 仅做 {{路径}} 插值替换（支持 {{对象.字段}}、{{列表[0]}}），不做整串求值
   * - 普通字符串 → 原样保留
   */
  private resolveString(s: string): any {
    if (typeof s !== 'string' || !s) return s;
    const full = /^\s*\{\{([^{}]+)\}\}\s*$/.exec(s);
    if (full) {
      const names = Object.keys(this.runtimeVars);
      try {
        return new Function(...names, `return ${full[1]}`)(...names.map(k => this.runtimeVars[k]));
      } catch (err: any) {
        // 不是合法 JS 表达式，但可能是个路径（{{列表.0}}）
        const { found, value } = resolvePath(this.runtimeVars, full[1]);
        if (found) return value;
        this.options.onLog?.('warn', `⚠️ 表达式求值失败: ${s} (${err.message})`);
        return s;
      }
    }
    if (s.includes('{{')) {
      return s.replace(/\{\{([^{}]+)\}\}/g, (_, inner) => {
        const path = String(inner).trim();
        const { found, value } = resolvePath(this.runtimeVars, path);
        if (!found) {
          this.options.onLog?.('warn', `⚠️ 引用了未定义的变量: ${path}`);
          return '';
        }
        return formatValue(value);
      });
    }
    return s;
  }

  /** 条件表达式求值（完整 JS 表达式语义，每次调用重新求值；{{对象.字段}} 同样可用） */
  private evaluateExpression(expr: string, vars: Record<string, any>): any {
    if (!expr) return false;
    let resolved = expr.replace(/\{\{([^{}]+)\}\}/g, (_, inner) => {
      const path = String(inner).trim();
      const { found, value } = resolvePath(vars, path);
      if (!found) {
        this.options.onLog?.('warn', `⚠️ 条件引用了未定义的变量: ${path}`);
        return 'undefined';
      }
      if (typeof value === 'string') return JSON.stringify(value);
      // 布尔/数字/对象/数组都是合法的 JS 字面量，直接注进去（对象用 JSON，写成 [object Object] 就求值不了）
      try {
        return JSON.stringify(value);
      } catch {
        return String(value);
      }
    });
    try {
      const varNames = Object.keys(vars);
      const varValues = varNames.map(k => vars[k]);
      const fn = new Function(...varNames, `return ${resolved}`);
      return fn(...varValues);
    } catch {
      return resolved;
    }
  }

  async step() {
    this.stepResolve?.();
    this.stepResolve = null;
  }

  private waitForStep(): Promise<void> {
    return new Promise((resolve) => {
      this.stepResolve = resolve;
    });
  }

  stop() {
    this.stopRequested = true;
    this.abortController?.abort();
    this.stepResolve?.(); // Unblock if paused on step
    this.stepResolve = null;
    this.isPaused = false;
    this.pauseResolve?.(); // Unblock if paused
    this.pauseResolve = null;
  }

  pause() {
    if (this.stopRequested) return;
    if (!this.isPaused) {
      this.isPaused = true;
      this.pauseAnnounced = false;
    }
  }

  resume() {
    this.isPaused = false;
    this.pauseAnnounced = false;
    this.pauseResolve?.();
    this.pauseResolve = null;
  }

  private waitWhilePaused(options: EngineOptions): Promise<void> {
    if (!this.isPaused || this.stopRequested) return Promise.resolve();
    if (!this.pauseAnnounced) {
      this.pauseAnnounced = true;
      options.onLog?.('info', '⏸️ 流程已暂停，点击继续以恢复运行');
    }
    return new Promise<void>((resolve) => {
      this.pauseResolve = resolve;
    });
  }

  private async sleepWithAbort(ms: number): Promise<void> {
    const slice = 100;
    let remaining = ms;
    while (remaining > 0) {
      if (this.stopRequested || this.abortController?.signal.aborted) {
        throw new Error('STOP_REQUESTED');
      }
      // 暂停期间不再往前推进等待：恢复后才继续倒计时（否则「暂停」在等待节点里形同摆设）
      if (this.isPaused) {
        await this.waitWhilePaused(this.options);
        continue;
      }
      const wait = Math.min(slice, remaining);
      await new Promise(r => setTimeout(r, wait));
      remaining -= wait;
    }
  }

  /** 本次执行中某个节点的输出变量名（组件输出 → <类型>_<输出名>） */
  static outputVarName(activityType: string, outputName: string): string {
    return `${activityType.replace(/\./g, '_')}_${outputName}`;
  }

  getRuntimeVars(): Record<string, any> {
    return { ...this.runtimeVars };
  }

  /** 本次执行当前的网页对象（影刀式对象传递的状态；每次 load/run 从 null 开始） */
  getRunPageObject(): PageObject | null {
    return this.runPageObject;
  }
}
