import { ExecutionContext } from './activity-router';

type RegisterFn = (type: string, fn: (ctx: ExecutionContext) => Promise<any>) => void;

/**
 * 把「要遍历的集合」翻译成一句人话（形状 + 条数 + 短预览）。
 * 与引擎里的 resolveLoopEntries 保持同一口径：JSON → 列表 → 字典 → 文本按行拆。
 */
function describeCollection(raw: any): string {
  if (raw === null || raw === undefined || raw === '') return '空集合';
  if (Array.isArray(raw)) {
    const preview = raw.length > 0 && raw.length <= 5 && JSON.stringify(raw).length <= 60
      ? ` [${raw.map(v => (typeof v === 'object' ? JSON.stringify(v) : String(v))).join(', ')}]`
      : '';
    return `列表（${raw.length} 项）${preview}`;
  }
  if (typeof raw === 'string') {
    const text = raw.trim();
    try {
      return describeCollection(JSON.parse(text));
    } catch {
      const count = text.split(/\r?\n|,/).map(s => s.trim()).filter(s => s !== '').length;
      return `文本（按行拆成 ${count} 项）`;
    }
  }
  if (typeof raw === 'object') return `字典（${Object.keys(raw).length} 个字段）`;
  return `${typeof raw}（不是集合）`;
}

export function registerFlowExecutors(register: RegisterFn) {
  // Start node
  register('start', async (ctx) => {
    ctx.log('info', '▶️ 流程开始');
    return {};
  });

  // Condition - handled by engine directly
  register('flow.condition', async (ctx) => {
    const { condition } = ctx.config;
    ctx.log('info', `🔀 条件判断: ${condition}`);
    return {};
  });

  // For loop - handled by engine directly
  register('flow.for', async (ctx) => {
    const { count, variable } = ctx.config;
    ctx.log('info', `🔁 循环开始: ${count || 10}次 (变量: ${variable || 'i'})`);
    return {};
  });

  // For-each loop - handled by engine directly（集合解析在引擎里，这里把要遍历的东西说清楚）
  register('flow.forEach', async (ctx) => {
    const itemVar = String(ctx.config.itemVariable || 'item');
    const idxVar = String(ctx.config.indexVariable ?? 'idx');
    const idxPart = idxVar && idxVar !== '-' ? `，序号 → {{${idxVar}}}` : '';
    ctx.log('info', `📚 遍历${describeCollection(ctx.config.list)}：每一项 → {{${itemVar}}}${idxPart}`);
    return {};
  });

  // 跳出 / 继续循环：用约定好的错误信号交给引擎的循环捕获（只影响最内层循环）
  register('flow.break', async (ctx) => {
    ctx.log('info', '🛑 跳出循环');
    throw new Error('BREAK_LOOP');
  });

  register('flow.continue', async (ctx) => {
    ctx.log('info', '⏭️ 继续循环');
    throw new Error('CONTINUE_LOOP');
  });

  // Retry - handled by engine directly
  register('flow.retry', async (ctx) => {
    const times = Math.max(0, Math.floor(Number(ctx.config.times ?? 3)) || 0);
    const interval = Math.max(0, Number(ctx.config.interval ?? 3) || 0);
    ctx.log('info', `🔂 重试：最多 ${times + 1} 次尝试（间隔 ${interval} 秒）`);
    return {};
  });

  // 主动抛错：把业务规则的失败变成一个真异常，交给「异常处理 / 重试」接管
  register('flow.throw', async (ctx) => {
    const message = String(ctx.config.message ?? '').trim();
    ctx.log('error', `💥 主动抛错：${message || '（没填错误信息）'}`);
    throw new Error(message || '流程主动抛错（未填写错误信息）');
  });

  // While loop - handled by engine directly
  register('flow.while', async (ctx) => {
    const { condition } = ctx.config;
    ctx.log('info', `🔄 While循环: ${condition}`);
    return {};
  });

  // End node
  register('flow.end', async (ctx) => {
    ctx.log('info', '⏹️ 流程结束');
    return {};
  });

  // Wait/delay - handled by engine directly
  register('flow.wait', async (ctx) => {
    const { duration } = ctx.config;
    ctx.log('info', `⏰ 等待 ${duration || 1000}ms`);
    return {};
  });

  // Try-catch - handled by engine directly
  register('flow.try', async (ctx) => {
    ctx.log('info', '🛡️ 异常处理开始');
    return {};
  });

  // Subprocess call（真实现：读取子流程文件并递归执行，支持变量传入与结果映射）
  register('flow.subprocess', async (ctx) => {
    const { file, inputVars, outputVars } = ctx.config;
    if (!file) { ctx.log('error', '❌ 缺少子流程文件路径'); return { success: false }; }

    const g: any = globalThis;
    g.__rpaSubDepth = (g.__rpaSubDepth || 0) + 1;
    if (g.__rpaSubDepth > 10) {
      g.__rpaSubDepth--;
      ctx.log('error', '❌ 子流程嵌套超过 10 层，已中止（可能存在递归调用）');
      return { success: false, error: '子流程嵌套过深' };
    }

    ctx.log('info', `📞 调用子流程: ${file}`);
    try {
      const api = typeof window !== 'undefined' ? (window as any).electronAPI : undefined;
      const json: string | null = await (async () => {
        if (api?.readFile) return await api.readFile(file, 'utf-8') as string;
        if (/^https?:\/\//.test(file)) return await (await fetch(file)).text();
        return null;
      })();
      if (json === null) {
        ctx.log('error', '❌ 读取子流程需要 Electron 环境');
        return { success: false, error: '读取子流程需要 Electron 环境' };
      }

      const flow = JSON.parse(json);
      // 注意：这里必须用静态 import 引入引擎，不能用 require ——
      // 渲染进程是 ESM 打包产物，`require` 在浏览器/Electron 渲染端根本不存在，
      // 一调「调用子流程」就会抛 "require is not defined"（自测在 Node 里跑所以一直没暴露）。
      const { WorkflowEngine } = await import('../../engines/execution-engine');

      const subVars: Record<string, any> = {};
      String(inputVars || '').split(',').map((v: string) => v.trim()).filter(Boolean).forEach((name: string) => {
        const v = ctx.getVariable(name);
        if (v !== undefined) subVars[name] = v;
      });

      const engine = new WorkflowEngine();
      engine.load(
        flow.nodes || [],
        flow.edges || [],
        Object.entries(subVars).map(([name, defaultValue]) => ({ name, type: 'string' as const, defaultValue })),
        // 子流程沿用主流程的元素库（元素对象引用在子流程里同样生效），
        // 子流程文件自带 elements 时以子流程为准
        flow.elements && flow.elements.length ? flow.elements : ctx.elements || [],
      );
      await engine.run({ onLog: (level: any, message: any) => ctx.log(level, `[子流程] ${message}`) });

      const mapped: Record<string, any> = {};
      String(outputVars || '').split(',').map((m: string) => m.trim()).filter(Boolean).forEach((mapping: string) => {
        const [local, remote] = mapping.includes('=') ? mapping.split('=') : [mapping, mapping];
        const v = engine.getRuntimeVars()[remote.trim()];
        if (v !== undefined) {
          ctx.setVariable(local.trim(), v);
          mapped[local.trim()] = v;
        }
      });

      ctx.log('success', `✅ 子流程执行完成`);
      return { success: true, result: mapped };
    } catch (err: any) {
      ctx.log('error', `❌ 子流程执行失败: ${err.message}`);
      return { success: false, error: err.message };
    } finally {
      g.__rpaSubDepth--;
    }
  });
}
