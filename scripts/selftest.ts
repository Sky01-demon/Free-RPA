/**
 * Free-RPA 自测脚本（无 GUI，纯逻辑回归）
 * 运行：npm run selftest
 */
import { WorkflowEngine } from '../src/engines/execution-engine';
import { registerExecutor, executeActivity, ExecutionContext } from '../src/engines/executors/activity-router';
import { validateFlow } from '../src/utils/flow-validator';
import { runE2E } from './e2e-flows';
import { FIND_HELPER, PICKER_SCRIPT, buildPickInjectionScript, buildTypeScript, buildExtractScript, buildWaitStateScript, buildElementRectScript, nth1 } from '../electron/browser-manager';
import { createPickServer, verifyExtensionServing, readUpdateManifest, PickBridge } from '../electron/pick-server';
import { extensionCacheMarkerPath, pinExtensionToToolbar, profilePrefsPath, readPinnedExtensions, syncExtensionWorkerCache } from '../electron/extension-profile';
import { loadOrCreateExtensionSigningKey, withExtensionPublicKey } from '../electron/extension-signing';
import net from 'node:net';
import { useWorkflowStore } from '../src/store/workflow-store';
import { useUIStore, MAX_LOG_ENTRIES } from '../src/store/ui-store';
import { recorder, RecordedEvent } from '../src/engines/recorder';
import { resolveExpression, extractVariables, validateExpression } from '../src/utils/expression-parser';
import { buildXlsx, readXlsx, toRows, parseRange, zipFiles } from '../src/utils/xlsx';
import { matchTemplate, findColorInPixels, parseColor } from '../src/utils/image-search';
import { parseDelimited } from '../src/engines/executors/file-executor';
import { parseHeaders, applyQuery, encodeBody } from '../src/engines/executors/http-executor';
import { extractWords, cropPixels, parseRegion } from '../src/engines/executors/image-executor';
import { allActivities, getActivityByType, categories } from '../src/activities';
import { resolveMirrorUrl, parsePackageSpecs, parseJsonInput, parseLastJsonOutput, parsePythonEnvelope, buildModuleRunnerScript } from '../src/engines/executors/python-executor';
import { parsePythonVersion, splitPythonArgs, splitModuleDirs, buildPipInstallArgs, parsePipInstalled, parsePipListOutput, pipSucceeded, pathCandidates, runProcess } from '../electron/python-manager';
import { applyElementRefs, resolveElementIndex, resolveSelectorRef } from '../src/engines/element-ref';
import { insertListLoop } from '../src/utils/list-loop';
import { readDefaultProfileState, clearExternalUninstallBlock, isUninstallBlocked, isOffStoreBlocked, describeDisableReasons } from '../electron/extension-state';
import { PageObject, RpaElement } from '../src/types';
import { runComponentAudit } from './audit-lib';
import { buildClickScript, buildScrollScript, buildCursorPosScript, buildWindowScript, parseWindowResult } from '../electron/desktop-powershell';
import { readDefaultProfileState, describeDisableReasons, clearExternalUninstallBlock } from '../electron/extension-state';
import { buildNameMatcher } from '../electron/fs-list-filter';
import { parseFormFields, initialFieldValues, coerceFieldValues, parseDialogOptions, setDialogHostMounted, getActiveDialog, settleDialog } from '../src/engines/ui-dialogs';
import { normalizeRobotBundle, resolveRobotFile, safeRobotName, buildPortableRobot } from '../electron/robot-runner';
import { planRetry, logFileName, buildLogHeader, buildLogFooter, pruneIndex, sortRunsNewestFirst, isInsideDir, taskLogDir, type RunIndexEntry } from '../electron/scheduler-logs';
import * as fs from 'node:fs';
import cron from 'node-cron';
import http from 'node:http';
import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Node, Edge } from '@xyflow/react';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name} ${detail}`); }
}
function node(id: string, activityType: string, config: Record<string, any> = {}): Node {
  return { id, type: 'base', position: { x: 0, y: 0 }, data: { label: id, activityType, config } } as Node;
}
function edge(source: string, target: string, sourceHandle?: string): Edge {
  return { id: `${source}->${target}:${sourceHandle || ''}`, source, target, sourceHandle } as Edge;
}

// 测试用抛错活动
registerExecutor('test.boom', async (ctx) => {
  ctx.log('error', 'boom');
  throw new Error('测试爆炸');
});

// 前 2 次抛错、第 3 次成功（用来验「重试」真的会重来）
let flakyCalls = 0;
registerExecutor('test.flaky', async (ctx) => {
  flakyCalls++;
  if (flakyCalls < 3) throw new Error(`第 ${flakyCalls} 次炸了`);
  ctx.log('info', '这次成功了');
  return { ok: true };
});

async function runEngine(nodes: Node[], edges: Edge[], vars: Record<string, any> = {}, elements: RpaElement[] = []) {
  const engine = new WorkflowEngine();
  // 元素库必须真的传给引擎：不传的话执行器拿不到组标记，「相似元素组」行为就测不出来
  engine.load(nodes, edges, Object.entries(vars).map(([name, defaultValue]) => ({ name, type: 'number' as const, defaultValue })), elements);
  const order: string[] = [];
  let stopLogged = false;
  const logs: string[] = [];
  const nodeErrors: string[] = [];
  let error: any = null;
  try {
    await engine.run({
      onNodeStart: (id) => order.push(id),
      onNodeError: (id) => nodeErrors.push(id),
      onLog: (level, msg) => {
        logs.push(`[${level}] ${msg}`);
        if (msg.includes('流程已停止')) stopLogged = true;
      },
    });
  } catch (e: any) { error = e; }
  return { order, vars: engine.getRuntimeVars(), error, logs, stopLogged, engine, nodeErrors };
}

async function main() {
  console.log('\n[1] 执行引擎 · 链式执行');
  {
    const r = await runEngine(
      [node('start', 'start'), node('a', 'noop.a'), node('b', 'noop.b'), node('end', 'flow.end')],
      [edge('start', 'a'), edge('a', 'b'), edge('b', 'end')],
    );
    check('按序执行 start→a→b→end', JSON.stringify(r.order) === JSON.stringify(['start', 'a', 'b', 'end']), JSON.stringify(r.order));
    check('无错误结束', !r.error);
  }

  console.log('\n[2] 执行引擎 · 条件分支');
  {
    const r = await runEngine(
      [node('start', 'start'), node('cond', 'flow.condition', { condition: '1 > 2' }),
       node('t', 'noop.trueBranch'), node('f', 'noop.falseBranch')],
      [edge('cond', 't', 'true'), edge('cond', 'f', 'false'), edge('start', 'cond')],
    );
    check('false 分支命中', r.order.includes('f') && !r.order.includes('t'), JSON.stringify(r.order));
  }
  {
    const r = await runEngine(
      [node('start', 'start'), node('cond', 'flow.condition', { condition: '2 > 1' }),
       node('t', 'noop.trueBranch'), node('f', 'noop.falseBranch')],
      [edge('cond', 't', 'true'), edge('cond', 'f', 'false'), edge('start', 'cond')],
    );
    check('true 分支命中', r.order.includes('t') && !r.order.includes('f'), JSON.stringify(r.order));
  }

  console.log('\n[3] 执行引擎 · For 循环');
  {
    const r = await runEngine(
      [node('start', 'start'), node('loop', 'flow.for', { count: '3', variable: 'i' }),
       node('body', 'noop.body'), node('done', 'noop.done')],
      [edge('loop', 'body', 'loop'), edge('loop', 'done', 'done'), edge('start', 'loop')],
    );
    const bodyCount = r.order.filter(x => x === 'body').length;
    check('循环体执行 3 次', bodyCount === 3, `实际 ${bodyCount}`);
    check('循环变量 i = 2', r.vars.i === 2, `实际 ${JSON.stringify(r.vars.i)}`);
    check('done 分支执行', r.order.includes('done'));
  }

  console.log('\n[4] 执行引擎 · While 循环（体内改变量）');
  {
    const r = await runEngine(
      [node('start', 'start'), node('loop', 'flow.while', { condition: 'counter < 3' }),
       node('body', 'data.setVariable', { name: 'counter', value: 'counter + 1' }),
       node('done', 'noop.done')],
      [edge('loop', 'body', 'loop'), edge('loop', 'done', 'done'), edge('start', 'loop')],
      { counter: 0 },
    );
    check('counter 收敛为 3', r.vars.counter === 3, `实际 ${JSON.stringify(r.vars.counter)}`);
    check('done 分支执行', r.order.includes('done'));
  }

  console.log('\n[5] 执行引擎 · 等待节点（可中断睡眠）');
  {
    const t0 = Date.now();
    const r = await runEngine(
      [node('start', 'start'), node('w', 'flow.wait', { duration: '150' }), node('end', 'flow.end')],
      [edge('start', 'w'), edge('w', 'end')],
    );
    const dt = Date.now() - t0;
    check('等待生效 (>=140ms)', dt >= 140, `实际 ${dt}ms`);
    check('正常完成', !r.error && r.order.includes('end'));
  }

  console.log('\n[6] 执行引擎 · Try/Catch/Finally');
  {
    const r = await runEngine(
      [node('start', 'start'), node('try', 'flow.try'),
       node('main', 'test.boom'), node('catch', 'noop.catch'), node('fin', 'noop.finally')],
      [edge('try', 'main', 'try'), edge('try', 'catch', 'catch'), edge('try', 'fin', 'finally'), edge('start', 'try')],
    );
    check('catch 分支执行', r.order.includes('catch'));
    check('finally 分支执行', r.order.includes('fin'));
    check('错误写入 _error 变量', typeof r.vars._error === 'string' && r.vars._error.includes('爆炸'), JSON.stringify(r.vars._error));
  }

  console.log('\n[7] 执行引擎 · 停止');
  {
    const engine = new WorkflowEngine();
    engine.load(
      [node('start', 'start'), node('a', 'noop.a'), node('b', 'flow.wait', { duration: '5000' })],
      [edge('start', 'a'), edge('a', 'b')],
    );
    let stopped = false;
    const p = engine.run({
      onNodeStart: (id) => { if (id === 'b') engine.stop(); },
      onLog: (level, msg) => { if (msg.includes('流程已停止')) stopped = true; },
    }).catch(() => {});
    await p;
    check('停止被优雅处理', stopped);
  }

  console.log('\n[8] 执行引擎 · 暂停/恢复');
  {
    const engine = new WorkflowEngine();
    engine.load(
      [node('start', 'start'), node('a', 'noop.a'), node('b', 'noop.b'), node('end', 'flow.end')],
      [edge('start', 'a'), edge('a', 'b'), edge('b', 'end')],
    );
    const order: string[] = [];
    const p = engine.run({ onNodeStart: (id) => order.push(id) });
    setTimeout(() => engine.resume(), 120);
    engine.pause();
    await p;
    check('暂停后恢复并跑完', order.join(',') === 'start,a,b,end', order.join(','));
  }

  console.log('\n[9] 执行引擎 · 多出边只走第一条（防重复执行）');
  {
    const r = await runEngine(
      [node('start', 'start'), node('a', 'noop.a'), node('b', 'noop.b'), node('c', 'noop.c')],
      [edge('start', 'a'), edge('a', 'b'), edge('a', 'c')],
    );
    check('仅执行第一出边 b', r.order.includes('b') && !r.order.includes('c'), JSON.stringify(r.order));
  }

  console.log('\n[10] 流程校验器');
  {
    const v1 = validateFlow([node('a', 'noop.a')], []);
    check('缺开始节点 → 报错', v1.errors.some(e => e.includes('开始')));
    const v2 = validateFlow(
      [node('start', 'start'), node('a', 'noop.a')],
      [edge('start', 'ghost')],
    );
    check('悬空连线 → 报错', v2.errors.some(e => e.includes('ghost') || e.includes('不存在')));
    const v3 = validateFlow(
      [node('start', 'start'), node('a', 'noop.a'), node('b', 'noop.b')],
      [edge('start', 'a')],
    );
    check('不可达节点 → 告警', v3.warnings.some(w => w.includes('b')));
    const v4 = validateFlow(
      [node('start', 'start'), { ...node('c', 'browser.click', {}), data: { label: 'c', activityType: 'browser.click', config: {} } }],
      [edge('start', 'c')],
    );
    check('必填选择器为空 → 报错', v4.errors.some(e => e.includes('必填')), JSON.stringify(v4.errors));
    const v5 = validateFlow(
      [node('start', 'start'), node('cond', 'flow.condition', { condition: '1>2' })],
      [edge('start', 'cond')],
    );
    check('条件无出边 → 告警', v5.warnings.some(w => w.includes('没有连线')));
  }

  console.log('\n[11] 注入脚本语法检查');
  {
    let ok = true;
    try { new Function(`(${PICKER_SCRIPT})()`); } catch (e: any) { ok = false; console.error('  PICKER_SCRIPT:', e.message); }
    check('PICKER_SCRIPT 语法合法', ok);
    let ok2 = true;
    try { new Function(FIND_HELPER); } catch (e: any) { ok2 = false; console.error('  FIND_HELPER:', e.message); }
    check('FIND_HELPER 语法合法', ok2);
  }

  console.log('\n[12] Cron 表达式（UI 生成格式）');
  {
    check('每天 09:00', cron.validate('0 9 * * *'));
    check('每周一 10:30', cron.validate('30 10 * * 1'));
    check('工作日每天', cron.validate('0 9 * * 1-5'));
    check('每30分钟', cron.validate('*/30 * * * *'));
    check('非法表达式被拒绝', !cron.validate('99 99 * * *'));
  }

  await testComponents();
  await runE2E();

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) process.exit(1);
}

main().catch(e => { console.error('自测执行异常:', e); process.exit(1); });

// ---------- 全组件测试 ----------

function makeCtx(config: Record<string, any>, activityType = 'test.x', elements?: RpaElement[]): { ctx: ExecutionContext; logs: string[]; vars: Record<string, any> } {
  const logs: string[] = [];
  const vars: Record<string, any> = {};
  // 与引擎同构：本次执行当前的网页对象（获取网页对象产出 → 后续组件默认页面）
  let pageObject: PageObject | null = null;
  const ctx: ExecutionContext = {
    nodeId: 'n1', activityType, config, variables: vars, elements,
    setVariable: (n, v) => { vars[n] = v; },
    getVariable: (n) => vars[n],
    log: (l, m) => logs.push(`[${l}] ${m}`),
    abortSignal: new AbortController().signal,
    getPageObject: () => pageObject,
    setPageObject: (page) => { pageObject = page; },
  };
  return { ctx, logs, vars };
}

async function callExecutor(type: string, config: Record<string, any>, initVars: Record<string, any> = {}, elements?: RpaElement[]) {
  const { ctx, logs, vars } = makeCtx(config, type, elements);
  Object.assign(vars, initVars);
  const result = await executeActivity({ ...ctx, activityType: type });
  return { result, vars, logs };
}

async function testComponents() {
  console.log('\n[13] data.* 数据处理组件');
  {
    const r1 = await callExecutor('data.setVariable', { name: 'counter', value: 'counter + 1' }, { counter: 0 });
    check('setVariable 表达式自增', r1.vars.counter === 1, JSON.stringify(r1.vars));
    const r2 = await callExecutor('data.expression', { expression: '1 + 2 * 3', resultVariable: 'r' });
    check('expression 四则运算', r2.vars.r === 7, JSON.stringify(r2.vars));
    const r3 = await callExecutor('data.stringOp', { input: 'aXbXc', operation: 'replace', params: 'X|||-' });
    check('stringOp.replace', r3.result.result === 'a-b-c', JSON.stringify(r3.result));
    const r4 = await callExecutor('data.stringOp', { input: 'hello', operation: 'length' });
    check('stringOp.length', r4.result.result === 5);
    const r5 = await callExecutor('data.dateOp', { operation: 'formatted', format: 'yyyy-MM-dd' });
    check('dateOp.formatted', /^\d{4}-\d{2}-\d{2}$/.test(String(r5.result.result)));
    const r6 = await callExecutor('data.jsonParse', { json: '{"a":{"b":2}}', path: 'a.b', resultVariable: 'v' });
    check('jsonParse 点路径', r6.vars.v === 2, JSON.stringify(r6.vars));
    const r7 = await callExecutor('data.jsonParse', { json: '{bad json' });
    check('jsonParse 非法输入不崩溃', r7.result.result === null);
  }

  console.log('\n[14] http.* 请求组件（本地服务器）');
  let server: http.Server | null = null;
  let port = 0;
  try {
    server = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/json') {
        res.setHeader('Content-Type', 'application/json');
        res.end('{"ok":true,"n":5}');
      } else if (req.method === 'POST' && req.url === '/echo') {
        let body = '';
        req.on('data', (c: Buffer) => { body += c; });
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          try { res.end(JSON.stringify({ received: JSON.parse(body) })); }
          catch { res.end(JSON.stringify({ received: body })); }
        });
      } else { res.statusCode = 404; res.end('not found'); }
    });
    await new Promise<void>(r => server!.listen(0, '127.0.0.1', () => r()));
    server!.unref(); // 不阻塞进程退出
    port = (server.address() as any).port;
    const base = `http://127.0.0.1:${port}`;
    const g = await callExecutor('http.get', { url: `${base}/json` });
    check('http.get 状态与JSON解析', g.result.status === 200 && g.result.body?.ok === true && g.result.body?.n === 5, JSON.stringify(g.result.body));
    check('http.get headers 可读', typeof g.result.headers === 'object');
    const p = await callExecutor('http.post', { url: `${base}/echo`, body: '{"x":1}', contentType: 'application/json' });
    check('http.post JSON 回显', p.result.status === 200 && p.result.body?.received?.x === 1, JSON.stringify(p.result.body));
    try {
      await callExecutor('http.get', { url: `${base}/nope` });
      check('http 404 抛异常（供 try 捕获）', false, '未抛出');
    } catch (err: any) {
      check('http 404 抛异常（供 try 捕获）', String(err.message).includes('HTTP 404'), err.message);
    }
  } finally {
    if (server) { (server as any).closeAllConnections?.(); server.close(); }
  }

  console.log('\n[15] file.* 文件组件（模拟 Electron IPC 通道）');
  {
    const tmpFile = path.join(os.tmpdir(), `free-rpa-selftest-${Date.now()}.txt`);
    const g: any = globalThis;
    g.window = {
      electronAPI: {
        readFile: async (p: string) => fsp.readFile(p, 'utf-8'),
        writeFile: async (p: string, c: string) => { await fsp.writeFile(p, c, 'utf-8'); return { success: true }; },
      },
    };
    try {
      const w = await callExecutor('file.writeFile', { path: tmpFile, content: '你好 Free-RPA' });
      check('file.writeFile 成功', w.result.success === true);
      const content = await fsp.readFile(tmpFile, 'utf-8');
      check('文件真实落盘', content === '你好 Free-RPA');
      const r = await callExecutor('file.readFile', { path: tmpFile });
      check('file.readFile 读回一致', r.result.content === '你好 Free-RPA', JSON.stringify(r.result));
      const bad = await callExecutor('file.readFile', { path: tmpFile + '.not-exist' });
      check('读不存在文件不崩溃', bad.result.content === null && bad.logs.some(l => l.includes('[error]')));
    } finally {
      delete g.window;
      await fsp.unlink(tmpFile).catch(() => {});
    }
  }

  console.log('\n[16] browser.* 浏览器组件（模拟 Electron IPC，验证参数透传）');
  {
    const captured: Record<string, any> = {};
    const g: any = globalThis;
    g.window = {
      electronAPI: {
        browser: {
          open: async (url: string) => ({ pageId: 'p1', title: 'Mock ' + url }),
          click: async (pageId: string, selector: string, clickType?: string, selectorType?: string) => {
            captured.click = { pageId, selector, clickType, selectorType };
            return { success: true, text: '按钮' };
          },
          type: async (pageId: string, selector: string, text: string, delay?: number, selectorType?: string) => {
            captured.type = { pageId, selector, text, selectorType };
            return { success: true };
          },
          extract: async (pageId: string, selector: string, attribute?: string, selectorType?: string) => {
            captured.extract = { pageId, selector, attribute, selectorType };
            return { success: true, data: '提取值' };
          },
          waitForElement: async (pageId: string, selector: string, timeout?: number, selectorType?: string) => {
            captured.waitForElement = { pageId, selector, timeout, selectorType };
            return { found: true };
          },
          // 真主进程总有这个接口：单节点调用时页面就来自它
          getActivePage: async () => ({ pageId: 'p1', title: 'Mock' }),
        },
      },
    };
    try {
      const o = await callExecutor('browser.open', { url: 'https://example.com' });
      check('browser.open 返回 pageId', o.result.pageId === 'p1');
      const c = await callExecutor('browser.click', { selector: '//button', clickType: 'dblclick', selectorType: 'xpath' });
      check('click selectorType 透传', captured.click?.selectorType === 'xpath', JSON.stringify(captured.click));
      check('click clickType 透传', captured.click?.clickType === 'dblclick');
      check('click 返回文本', c.result.clicked === true && c.result.text === '按钮');
      const t = await callExecutor('browser.input', { selector: 'input[name=q]', text: '搜索词', selectorType: 'text' });
      check('input selectorType 透传', captured.type?.selectorType === 'text');
      check('input 文本透传', captured.type?.text === '搜索词' && t.result.success === true);
      const e2 = await callExecutor('browser.extract', { selector: '.title', attribute: 'text', selectorType: 'css' });
      check('extract 数据返回', e2.result.data === '提取值');
      const w2 = await callExecutor('browser.waitElement', { selector: '#x', timeout: 5, selectorType: 'xpath' });
      check('waitElement 命中', w2.result.found === true);
      check('waitElement 超时秒转毫秒', captured.waitForElement?.timeout === 5000, JSON.stringify(captured.waitForElement));
    } finally {
      delete g.window;
    }
  }

  console.log('\n[17] desktop.* 桌面组件（模拟通道，不实际移动鼠标）');
  {
    const g: any = globalThis;
    let clicked: any = null;
    const keysSent: string[] = [];
    let hotkeySent: string | null = null;
    g.window = {
      electronAPI: {
        desktopClick: async (o: any) => { clicked = o; return { success: true }; },
        desktopKeys: async (t: string) => { keysSent.push(t); return { success: true }; },
        desktopHotkey: async (k: string) => { hotkeySent = k; return { success: true }; },
      },
    };
    try {
      const c = await callExecutor('desktop.mouseClick', { x: 100, y: 200, button: 'right' });
      check('mouseClick 调用通道', c.result.success === true && clicked?.x === 100 && clicked?.button === 'right', JSON.stringify(clicked));
      await callExecutor('desktop.keyboard', { text: 'abc', delay: 0 });
      check('keyboard 整串发送', keysSent.length === 1 && keysSent[0] === 'abc', JSON.stringify(keysSent));
      const h = await callExecutor('desktop.hotkey', { keys: 'ctrl+s' });
      check('hotkey 透传', h.result.success === true && hotkeySent === 'ctrl+s');
      g.document = { activeElement: null, dispatchEvent: () => true };
      (g as any).WheelEvent = class { type: string; constructor(type: string, opts: any) { this.type = type; Object.assign(this, opts); } };
      const sc = await callExecutor('desktop.scroll', { direction: 'down', amount: 2 });
      delete g.document; delete (g as any).WheelEvent;
      check('desktop.scroll 可用', sc.result.success === true);
    } finally {
      delete g.window;
    }
    // 无 API 时应诚实失败而不是假成功
    const noApi = await callExecutor('desktop.mouseClick', { x: 1, y: 1 });
    check('无通道时诚实失败', noApi.result.success === false);
  }

  console.log('\n[18] image.* 图像组件（降级行为）');
  {
    const s = await callExecutor('image.screenshot', {});
    check('无环境时优雅降级', s.result.screenshot === null);
    const ft = await callExecutor('image.findTemplate', { templatePath: 'x.png' });
    check('findTemplate 未实现时返回 found:false', ft.result.found === false);
  }

  console.log('\n[19] workflow-store 状态管理');
  {
    const st = useWorkflowStore.getState();
    st.newWorkflow();
    const nodeA: Node = { id: 'a1', type: 'base', position: { x: 0, y: 0 }, data: { label: 'A', activityType: 'noop.a', config: {} } } as Node;
    st.addNode(nodeA);
    check('addNode 生效', useWorkflowStore.getState().nodes.length === 2);
    st.undo();
    check('undo 撤销 addNode', useWorkflowStore.getState().nodes.length === 1);
    st.redo();
    check('redo 恢复 addNode', useWorkflowStore.getState().nodes.length === 2);
    st.updateNodeData('a1', { config: { x: 1 } });
    check('updateNodeData 生效', (useWorkflowStore.getState().nodes.find(n => n.id === 'a1') as any)?.data?.config?.x === 1);
    const nodeB: Node = { id: 'b1', type: 'base', position: { x: 0, y: 0 }, data: { label: 'B', activityType: 'noop.b', config: {} } } as Node;
    st.addNode(nodeB);
    st.addEdge({ id: 'e_ab', source: 'a1', target: 'b1' } as Edge);
    st.removeNode('a1');
    check('removeNode 移除节点', !useWorkflowStore.getState().nodes.some(n => n.id === 'a1'));
    check('removeNode 级联移除连线', !useWorkflowStore.getState().edges.some(e2 => e2.id === 'e_ab'));
    st.undo();
    check('removeNode 可撤销', useWorkflowStore.getState().nodes.some(n => n.id === 'a1'));
    st.addElement({ id: 'el1', name: '登录按钮', selector: '#login', selectorType: 'css', candidates: [{ selector: '#login', type: 'css', matchCount: 1 }], tag: 'button', text: '登录', createdAt: new Date().toISOString() });
    const json = st.saveWorkflow();
    const parsed = JSON.parse(json);
    check('saveWorkflow 包含元素库', Array.isArray(parsed.elements) && parsed.elements[0]?.name === '登录按钮');
    st.newWorkflow();
    check('newWorkflow 清空元素库', useWorkflowStore.getState().elements.length === 0);
    st.loadWorkflow(json);
    check('loadWorkflow 恢复元素库', useWorkflowStore.getState().elements[0]?.selector === '#login');
    st.removeElement('el1');
    check('removeElement 生效', useWorkflowStore.getState().elements.length === 0);

    // 同名变量去重：属性面板逐键登记 + 运行时 onVariableChange 反复上报，不能把变量面板越加越长
    st.newWorkflow();
    st.addVariable({ name: 'v1', type: 'string', defaultValue: 'a' });
    st.addVariable({ name: 'v1', type: 'number', defaultValue: 2 });
    const varsAfterDup = useWorkflowStore.getState().variables;
    check('addVariable 同名去重不新增条目', varsAfterDup.filter(v => v.name === 'v1').length === 1, JSON.stringify(varsAfterDup));
    check('addVariable 同名时更新已有条目', varsAfterDup.find(v => v.name === 'v1')?.defaultValue === 2);
    check('addVariable 同名时保留/更新类型', varsAfterDup.find(v => v.name === 'v1')?.type === 'number');
    st.addVariable({ name: 'v2', type: 'string', defaultValue: '' });
    check('addVariable 新名字正常追加', useWorkflowStore.getState().variables.length === 2);

    // 撤销/重做：重做必须是「历史指针前进」，不能再追加一份快照
    st.newWorkflow();
    const s2 = () => useWorkflowStore.getState();
    const mkNode = (id: string): Node => ({ id, type: 'base', position: { x: 0, y: 0 }, data: { label: id, activityType: 'noop.x', config: {} } } as Node);
    st.addNode(mkNode('u1'));
    st.addNode(mkNode('u2'));
    const histLen = s2().history.length;
    check('初始 3 个节点', s2().nodes.length === 3, String(s2().nodes.length));
    st.undo();
    check('undo 回退一步', s2().nodes.length === 2, String(s2().nodes.length));
    st.redo();
    check('redo 不新增历史项', s2().history.length === histLen, `${histLen} → ${s2().history.length}`);
    check('redo 恢复被撤销的状态', s2().nodes.length === 3, String(s2().nodes.length));
    st.undo();
    check('redo 后仍能撤销（不再空转）', s2().nodes.length === 2, String(s2().nodes.length));
    for (let i = 0; i < 5; i++) { st.redo(); st.undo(); }
    check('反复重做/撤销历史不膨胀', s2().history.length === histLen, String(s2().history.length));
  }

  console.log('\n[19b] ui-store 日志容量上限');
  {
    const ui = useUIStore.getState();
    ui.clearLogs();
    for (let i = 0; i < MAX_LOG_ENTRIES + 20; i++) ui.addLog({ level: 'info', message: `m${i}` });
    const logs = useUIStore.getState().logs;
    check('日志超过上限后自动裁剪', logs.length === MAX_LOG_ENTRIES, String(logs.length));
    check('裁剪后保留最新日志', logs[logs.length - 1].message === `m${MAX_LOG_ENTRIES + 19}` && logs[0].message === 'm20', `${logs[0].message}..${logs[logs.length - 1].message}`);
    check('日志条目带 id/timestamp', !!logs[0].id && !!logs[0].timestamp);
    ui.clearLogs();
    check('clearLogs 清空日志', useUIStore.getState().logs.length === 0);
  }

  console.log('\n[20] recorder 录制转换');
  {
    const events: RecordedEvent[] = [
      { type: 'mouseClick', timestamp: 0, data: { x: 100, y: 200, button: 'left', clickCount: 1 } },
      { type: 'keyboard', timestamp: 500, data: { key: 'a', text: 'ab' } },
      { type: 'hotkey', timestamp: 900, data: { keys: 'ctrl+s' } },
    ];
    const { nodes, edges } = recorder.generateWorkflow(events, { autoWait: false });
    const types = nodes.map(n => (n.data as any).activityType);
    check('起止节点存在', types[0] === 'start' && types[types.length - 1] === 'flow.end', types.join(','));
    check('鼠标点击转换', types.includes('desktop.mouseClick'));
    check('键盘输入转换', types.includes('desktop.keyboard'));
    check('快捷键转换', types.includes('desktop.hotkey'));
    check('节点连线完整', edges.length === nodes.length - 1);
    check('连线首尾相接', edges.every((e2, i) => i === 0 ? e2.source === 'start' : e2.source === (nodes[i] as any).id));

    // 录制配置必须与组件定义对得上（老版本写 clickType，面板上根本没有这个字段）
    const clickNode: any = nodes.find(n => (n.data as any).activityType === 'desktop.mouseClick');
    const clickDef: any = getActivityByType('desktop.mouseClick');
    const declared = new Set((clickDef?.properties || []).map((p: any) => p.name));
    check('鼠标点击节点的配置项都在组件定义里（不写不存在的 clickType）',
      Object.keys(clickNode?.data?.config || {}).every((k) => declared.has(k)) && !('clickType' in (clickNode?.data?.config || {})),
      JSON.stringify(Object.keys(clickNode?.data?.config || {})));
    check('鼠标点击带上了坐标与点击模式', clickNode?.data?.config?.x === 100 && clickNode?.data?.config?.y === 200 && clickNode?.data?.config?.clickMode === 'coordinates',
      JSON.stringify(clickNode?.data?.config));
    const kbNode: any = nodes.find(n => (n.data as any).activityType === 'desktop.keyboard');
    check('整段文字落在同一个键盘节点里（不拆字、不丢字）', kbNode?.data?.config?.text === 'ab', JSON.stringify(kbNode?.data?.config));

    // 停顿够久会自动补一个「等待」节点，还原人工节奏
    const paced = recorder.generateWorkflow(
      [
        { type: 'mouseClick', timestamp: 0, data: { x: 1, y: 2 } },
        { type: 'mouseClick', timestamp: 5000, data: { x: 3, y: 4 } },
      ],
      { autoWait: true },
    );
    check('停顿超过阈值时自动插入等待节点', paced.nodes.some(n => (n.data as any).activityType === 'flow.wait'), paced.nodes.map(n => (n.data as any).activityType).join(','));
    check('不想要等待时可以关掉（autoWait: false）', !recorder.generateWorkflow(
      [
        { type: 'mouseClick', timestamp: 0, data: { x: 1, y: 2 } },
        { type: 'mouseClick', timestamp: 5000, data: { x: 3, y: 4 } },
      ],
      { autoWait: false },
    ).nodes.some(n => (n.data as any).activityType === 'flow.wait'));
  }

  console.log('\n[21] expression-parser 表达式工具');
  {
    check('整串 {{expr}} 求值', resolveExpression('{{1 + 2}}', {}) === 3);
    check('整串 {{expr}} 引用变量', resolveExpression('{{name + "!"}}', { name: 'RPA' }) === 'RPA!');
    check('引用变量求值', resolveExpression('{{name}}', { name: '张三' }) === '张三');
    check('混排文本插值不加引号', resolveExpression('你好，{{name}}', { name: '李四' }) === '你好，李四');
    check('未定义变量插值为空', resolveExpression('x={{nope}}', {}) === 'x=');
    check('普通字符串原样保留', resolveExpression('counter + 1', { counter: 5 }) === 'counter + 1');
    check('extractVariables 去重', JSON.stringify(extractVariables('{{a}}和{{b}}和{{a}}')) === JSON.stringify(['a', 'b']));

    // 对象字段路径：自定义对话框的结果是个对象，混排文本里必须能取字段值
    const formVars = { formResult: { 名字: '王小明', 数量: 3, 同意: false, 标签: ['A', 'B'] } };
    check('混排文本取对象字段 {{obj.field}}', resolveExpression('结果：{{formResult.名字}}', formVars) === '结果：王小明', String(resolveExpression('结果：{{formResult.名字}}', formVars)));
    check('数字/布尔字段按原类型显示（不变成 [object Object]/undefined）', resolveExpression('{{formResult.数量}}|{{formResult.同意}}', formVars) === '3|false', String(resolveExpression('{{formResult.数量}}|{{formResult.同意}}', formVars)));
    check('数组下标两种写法都能取（[0] 与 .0）', resolveExpression('{{formResult.标签[1]}}', formVars) === 'B' && resolveExpression('{{formResult.标签.0}}', formVars) === 'A', String(resolveExpression('{{formResult.标签[1]}}', formVars)));
    check('混排里插值整个对象给 JSON（不是 [object Object]）', String(resolveExpression('值={{formResult}}', formVars)).includes('王小明'), String(resolveExpression('值={{formResult}}', formVars)).slice(0, 60));
    check('整串 {{obj}} 直接拿到对象本身（不转字符串）', typeof resolveExpression('{{formResult}}', formVars) === 'object');
    check('整串 {{obj.field}} 也能求值', resolveExpression('{{formResult.同意}}', formVars) === false, String(resolveExpression('{{formResult.同意}}', formVars)));
    check('字段名写错时插值为空（不把 {{}} 原样丢进日志）', resolveExpression('x={{formResult.不存在}}', formVars) === 'x=', String(resolveExpression('x={{formResult.不存在}}', formVars)));
    check('extractVariables 取根名', JSON.stringify(extractVariables('{{formResult.名字}}和{{formResult.数量}}和{{plain}}')) === JSON.stringify(['formResult', 'plain']), JSON.stringify(extractVariables('{{formResult.名字}}和{{formResult.数量}}和{{plain}}')));
    check('validateExpression 允许字段路径与下标', validateExpression('{{formResult.名字}}').valid && validateExpression('{{list[0].name}}').valid && validateExpression('{{a + b}}').valid);
    check('validateExpression 拦住写坏的引用', !validateExpression('{{a[0}}').valid && !validateExpression('{{}}').valid);
  await testIntegration();
  await testComponentFixes();
  await testPageObject();
  await testPickServer();
  await testPickBridge();
  await testActivePageFromMain();
  await testExtensionProfile();
  }
}

// ---------- 插件指令通道（桌面版主动发起拾取，影刀式交互） ----------

async function testPickBridge() {
  console.log('\n[28] 插件指令通道（桌面版 → 浏览器插件拾取）');
  {
    // 1. 没有插件在轮询：快速失败，且给出可操作的提示
    const b1 = new PickBridge();
    const none = await b1.send({ type: 'start-pick' }, { waitForClientMs: 200, timeoutMs: 500 });
    check('无插件连接时快速失败', none.ok === false && /未连接/.test(none.error || ''), none.error);

    // 2. 插件轮询 → 领到指令 → 回结果
    const b2 = new PickBridge();
    const poll = b2.poll('c1', { browser: 'chrome', url: 'https://a.example/p', title: 'A' }, 3000);
    await new Promise((r) => setTimeout(r, 30));
    const sending = b2.send({ type: 'start-pick' }, { waitForClientMs: 1000, timeoutMs: 3000 });
    const cmd = await poll;
    check('指令投递给正在等待的插件', cmd?.type === 'start-pick' && !!cmd.requestId, JSON.stringify(cmd));
    check('插件侧能看到当前标签信息', b2.status().connected === true && b2.status().clients[0]?.url === 'https://a.example/p');
    check('回执被接受', b2.reply('c1', { ok: true, data: { tabId: 7 } }) === true);
    const res = await sending;
    check('桌面版拿到插件回执', res.ok === true && res.data?.tabId === 7, JSON.stringify(res));

    // 3. 多个插件实例时按页面 URL 选对那个
    const b3 = new PickBridge();
    const pollA = b3.poll('ca', { browser: 'chrome', url: 'https://a.example/x' }, 3000);
    const pollB = b3.poll('cb', { browser: 'edge', url: 'https://b.example/y' }, 3000);
    await new Promise((r) => setTimeout(r, 30));
    const sB = b3.send({ type: 'start-pick' }, { hintUrl: 'https://b.example/y', waitForClientMs: 500, timeoutMs: 2000 });
    const gotB = await pollB;
    check('按 hintUrl 选到对应标签所在插件', gotB?.type === 'start-pick');
    b3.reply('cb', { ok: true });
    check('另一个插件未被误派', (await Promise.race([pollA, new Promise((r) => setTimeout(() => r(null), 120))])) === null);
    await sB;

    // 4. 插件拿到指令但一直不回复 → 超时
    const b4 = new PickBridge();
    const p4 = b4.poll('c4', {}, 3000);
    await new Promise((r) => setTimeout(r, 30));
    const s4 = b4.send({ type: 'start-pick' }, { waitForClientMs: 500, timeoutMs: 250 });
    await p4;
    const t4 = await s4;
    check('插件不回执时超时报错', t4.ok === false && /超时/.test(t4.error || ''), t4.error);
  }

  // 5. HTTP 层：/bridge/poll ↔ /bridge/reply ↔ /bridge/status
  {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'free-rpa-bridge-'));
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    const bridge = new PickBridge();
    const handle = createPickServer({ getHostDir: () => dir, port, bridge });
    await new Promise<void>((r) => handle.server.listen(port, '127.0.0.1', () => r()));
    try {
      const pollResp = fetch(`${base}/bridge/poll?client=web1&browser=chrome&url=https%3A%2F%2Fc.example%2F&hold=2000`).then((r) => r.json());
      await new Promise((r) => setTimeout(r, 50));
      const status = await (await fetch(`${base}/bridge/status`)).json();
      check('/bridge/status 能看到等待中的插件', status.connected === true && status.clients[0]?.id === 'web1', JSON.stringify(status));

      const sending = bridge.send({ type: 'start-pick' }, { waitForClientMs: 500, timeoutMs: 2000 });
      const polled = await pollResp;
      check('HTTP 长轮询领到指令', polled?.cmd?.type === 'start-pick', JSON.stringify(polled));
      const replyRes = await fetch(`${base}/bridge/reply`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client: 'web1', ok: true, data: { picked: true } }),
      }).then((r) => r.json());
      check('HTTP 回执被服务接受', replyRes.ok === true);
      const done = await sending;
      check('HTTP 链路拿到回执', done.ok === true && done.data?.picked === true);

      // 空轮询（没有指令时）应在 hold 后返回 cmd=null，供插件马上重新轮询
      const empty = await (await fetch(`${base}/bridge/poll?client=web1&hold=150`)).json();
      check('空闲轮询返回 cmd=null', empty.ok === true && empty.cmd === null, JSON.stringify(empty));
    } finally {
      handle.close();
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}

// ---------- 当前网页对象由主进程持有（插件拾取/手工切页后仍能接力） ----------

// ---------- 拾取浏览器配置维护（固定图标 / 扩展缓存同步） ----------

async function testExtensionProfile() {
  console.log('\n[62] 拾取浏览器配置：固定插件图标 / 按版本同步扩展缓存');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'free-rpa-extprof-'));
  try {
    // 1. 全新 profile：把扩展 ID 写进 extensions.pinned_extensions
    const ok = pinExtensionToToolbar(dir, 'fkbmcflmpmibhkelcmfenidfcfljfceh');
    check('把插件固定到工具栏（写入 pinned_extensions）',
      ok && readPinnedExtensions(dir).includes('fkbmcflmpmibhkelcmfenidfcfljfceh'), JSON.stringify(readPinnedExtensions(dir)));

    // 2. 重复调用不重复追加，也不覆盖用户其它配置
    const prefsFile = profilePrefsPath(dir);
    const prefs = JSON.parse(fs.readFileSync(prefsFile, 'utf-8'));
    prefs.someUserSetting = { keep: true };
    prefs.extensions.pinned_extensions = ['other-ext', 'fkbmcflmpmibhkelcmfenidfcfljfceh'];
    fs.writeFileSync(prefsFile, JSON.stringify(prefs), 'utf-8');
    pinExtensionToToolbar(dir, 'fkbmcflmpmibhkelcmfenidfcfljfceh');
    const after = JSON.parse(fs.readFileSync(prefsFile, 'utf-8'));
    check('重复固定不重复追加、也不覆盖用户其它配置',
      JSON.stringify(after.extensions.pinned_extensions) === JSON.stringify(['other-ext', 'fkbmcflmpmibhkelcmfenidfcfljfceh'])
      && after.someUserSetting?.keep === true, JSON.stringify(after.extensions.pinned_extensions));

    // 3. Preferences 损坏时能重建，不让启动崩
    fs.writeFileSync(prefsFile, '{bad json', 'utf-8');
    check('Preferences 损坏时能重建（不把启动带崩）',
      pinExtensionToToolbar(dir, 'abc') && readPinnedExtensions(dir).includes('abc'));

    // 4. 首次同步：整个 Service Worker 目录一起清（只删 ScriptCache 会让 SW 偶发起不来）
    const swDir = path.join(dir, 'Default', 'Service Worker');
    fs.mkdirSync(path.join(swDir, 'ScriptCache'), { recursive: true });
    fs.writeFileSync(path.join(swDir, 'Database'), 'old-db', 'utf-8');
    const r1 = syncExtensionWorkerCache(dir, 'hash-v1');
    check('首次同步：整个 Service Worker 目录被清掉（避免只删 ScriptCache 起不来）',
      r1.reset === true && r1.reason === 'first-sync' && !fs.existsSync(swDir), JSON.stringify(r1));

    // 5. 同一版本再次启动：什么都不动
    fs.mkdirSync(path.join(swDir, 'ScriptCache'), { recursive: true });
    fs.writeFileSync(path.join(swDir, 'keep.txt'), 'keep', 'utf-8');
    const r2 = syncExtensionWorkerCache(dir, 'hash-v1');
    check('版本没变：不动扩展缓存（这是 SW 稳定启动的前提）',
      r2.reset === false && r2.reason === 'unchanged' && fs.existsSync(path.join(swDir, 'keep.txt')), JSON.stringify(r2));

    // 6. 插件升级：清掉旧缓存并记录新指纹
    const r3 = syncExtensionWorkerCache(dir, 'hash-v2');
    check('插件版本变化：重置整个扩展缓存',
      r3.reset === true && r3.reason === 'extension-updated' && !fs.existsSync(swDir), JSON.stringify(r3));
    check('同步后写入新指纹', fs.readFileSync(extensionCacheMarkerPath(dir), 'utf-8').trim() === 'hash-v2');

    // 7. manifest 必须声明图标 —— 没有图标，工具栏上就看不到插件（用户原话「也没有插件」）
    const manifest = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'browser-extension', 'manifest.json'), 'utf-8'));
    check('插件 manifest 声明了扩展图标与工具栏图标',
      !!manifest.icons?.['128'] && !!manifest.action?.default_icon?.['16'],
      JSON.stringify({ icons: manifest.icons, action: manifest.action }));
    const iconFiles = [...new Set([
      ...Object.values(manifest.icons || {}),
      ...Object.values(manifest.action?.default_icon || {}),
    ])] as string[];
    check('声明的每个图标文件都真实存在',
      iconFiles.length > 0 && iconFiles.every((f) => fs.existsSync(path.join(process.cwd(), 'browser-extension', f))),
      JSON.stringify(iconFiles));

    // 8. 启动流程接线：固定图标 + 按版本同步缓存 + 空页改打开使用说明页
    const mainSrc = fs.readFileSync(path.join(process.cwd(), 'electron', 'main.ts'), 'utf-8');
    check('启动拾取浏览器时固定插件图标 + 按版本同步缓存',
      mainSrc.includes('pinExtensionToToolbar(profile') && mainSrc.includes('syncExtensionWorkerCache(profile'));
    check('不再每次启动都无条件清 ScriptCache（SW 偶发起不来的根因）',
      !mainSrc.includes('clearStaleExtensionScriptCache'));
    check('没有目标网址时不再停在 about:blank（改为打开使用说明页）',
      mainSrc.includes('打开使用说明页') && mainSrc.includes('/start'));
    check('拾取落在使用说明页时不发起拾取（先让用户打开目标网页）',
      mainSrc.includes('launch.startPageOpened') && mainSrc.includes('请先在浏览器里打开要操作的网页'));
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------- 当前网页对象由主进程持有（插件拾取/手工切页后仍能接力） ----------

async function testActivePageFromMain() {
  console.log('\n[27] 当前网页对象 · 主进程侧解析');
  const g: any = globalThis;
  const captured: any = {};
  g.window = {
    electronAPI: {
      browser: {
        getActivePage: async () => ({ pageId: 'p9', url: 'https://picked.example', title: '插件拾取的页' }),
        click: async (pageId: string, selector: string) => { captured.click = { pageId, selector }; return { success: true }; },
      },
    },
  };
  try {
    const c = await callExecutor('browser.click', { selector: '#buy' });
    check('未配 pageId 时用主进程当前网页对象', captured.click?.pageId === 'p9', JSON.stringify(captured.click));
    const c2 = await callExecutor('browser.click', { selector: '#buy', pageId: 'p1' });
    check('显式 pageId 优先于当前网页对象', captured.click?.pageId === 'p1', JSON.stringify(captured.click));
  } finally {
    delete g.window;
  }
}

// ---------- 插件本地服务（一键安装的命门） ----------

async function freePort(): Promise<number> {
  return await new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as any).port;
      srv.close(() => resolve(port));
    });
  });
}

async function testPickServer() {
  console.log('\n[26] 插件本地服务（浏览器同款请求 + 安装自检）');
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'free-rpa-plug-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const appId = 'fkbmcflmpmibhkelcmfenidfcfljfceh';
  await fsp.writeFile(path.join(dir, 'updates.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">\n  <app appid="${appId}">\n    <updatecheck codebase="${base}/extension.crx" version="1.2.0" prodversionmin="80.0" />\n  </app>\n</gupdate>`, 'utf-8');
  // 伪造 CRX：自检只校验文件头（真实包由 crx3 生成）
  await fsp.writeFile(path.join(dir, 'extension.crx'), Buffer.concat([Buffer.from('Cr24'), Buffer.alloc(64)]));

  let picked: any = null;
  const handle = createPickServer({ getHostDir: () => dir, onPick: (info) => { picked = info; }, port });
  await new Promise<void>((r) => handle.server.listen(port, '127.0.0.1', () => r()));

  try {
    interface Resp { status: number; text: string }
    const get = (p: string) => new Promise<Resp>((resolve, reject) => {
      http.get(base + p, (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => resolve({ status: res.statusCode || 0, text: body }));
      }).on('error', reject);
    });

    // 【回归】Chrome/Edge 一定带 ?x=id%3D…%26uc 请求清单，旧实现精确匹配 req.url → 404
    const q = await get(`/updates.xml?x=id%3D${appId}%26v%3D1.2.0%26uc`);
    check('带浏览器查询串的 updates.xml 返回 200', q.status === 200, `HTTP ${q.status}`);
    check('清单内容含扩展 ID', q.text.includes(appId));

    const crx = await get('/extension.crx');
    check('CRX 可下载且为 Cr24', crx.status === 200 && crx.text.startsWith('Cr24'));

      const status = await get('/status');
      const statusJson = JSON.parse(status.text);
      check('/status 自述正确', statusJson.ok === true && statusJson.appId === appId && statusJson.version === '1.2.0');

      // 拾取浏览器打开后的落地页：不能再是 about:blank 一片空白
      const startPage = await get('/start');
      check('/start 是使用说明页（输入网址 / 拾取步骤 / 插件状态）',
        startPage.status === 200 && startPage.text.includes('Free-RPA 拾取浏览器')
        && startPage.text.includes('怎么拾取元素') && startPage.text.includes('bridge/status'),
        `HTTP ${startPage.status}`);
      const rootPage = await get('/');
      check('/ 也能打开使用说明页', rootPage.status === 200 && rootPage.text.includes('怎么拾取元素'));
      const demoPage = await get('/demo');
      check('/demo 示例页含可拾取元素（按钮/输入框/下拉/列表）',
        demoPage.status === 200 && demoPage.text.includes('提交订单')
        && demoPage.text.includes('demo-input') && demoPage.text.includes('demo-select'),
        `HTTP ${demoPage.status}`);

      const notFound = await get('/whatever');
      check('未知路径 404', notFound.status === 404);

    const pickRes = await new Promise<any>((resolve, reject) => {
      const body = JSON.stringify({ best: { selector: '#a' }, pageUrl: base, tabId: 7 });
      const req = http.request(`${base}/pick`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      req.end(body);
    });
    check('POST /pick 接收并回调', pickRes === 200 && picked?.best?.selector === '#a' && picked?.tabId === 7);

    const verify = await verifyExtensionServing(base, 2000);
    check('安装自检全绿（含 CRX3 校验）', verify.ok, JSON.stringify(verify.steps.filter((s) => !s.ok)));
    check('自检解析出正确扩展 ID', verify.manifest?.appId === appId);

    // 清单缺失时必须判失败（避免“看起来装成功”）
    await fsp.rename(path.join(dir, 'updates.xml'), path.join(dir, 'updates.xml.bak'));
    const verify2 = await verifyExtensionServing(base, 2000);
    check('清单缺失时自检判失败', verify2.ok === false);
    check('readUpdateManifest 缺失返回 null', readUpdateManifest(dir) === null);
  } finally {
    handle.close();
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------- 网页对象传递 ----------

async function testPageObject() {
  console.log('\n[25] browser.getPages 网页对象传递');
  {
    const g: any = globalThis;
    const captured: any = {};
    g.window = {
      electronAPI: {
        browser: {
          getPages: async () => [
            { id: 'p1', title: 'Example', url: 'https://example.com' },
            { id: 'p2', title: '百度一下，你就知道', url: 'https://www.baidu.com' },
          ],
          click: async (pageId: string, selector: string) => { captured.click = { pageId, selector }; return { success: true, text: 'ok' }; },
          // 单节点调用（无引擎）时，「当前网页对象」就是默认页面 —— getPages 选中后主进程会把它设为活动页
          getActivePage: async () => ({ pageId: 'p2', title: '百度一下，你就知道' }),
        },
      },
    };
    try {
      // 获取已打开网页：按关键字过滤并选中
      const r = await callExecutor('browser.getPages', { filter: '百度', index: 1 });
      check('过滤并选中目标页', r.result.pageId === 'p2', JSON.stringify(r.result));
      check('pageId 写入变量（供 {{pageId}} 引用）', r.vars.pageId === 'p2');
      check('页面 URL 同步输出', r.vars.pageUrl === 'https://www.baidu.com');
      // 后续节点通过 {{pageId}} 引用该页（模拟引擎解析后的值）
      const c = await callExecutor('browser.click', { selector: '#kw', pageId: 'p2' });
      check('点击节点按 pageId 精确操作目标页', c.result.clicked === true && captured.click?.pageId === 'p2', JSON.stringify(captured.click));
      // 未配置 pageId 时回退最近打开页（getPages 已把 p2 设为当前页）
      const c2 = await callExecutor('browser.click', { selector: '#btn' });
      check('未配置 pageId 时沿用当前页', c2.result.clicked === true && captured.click?.pageId === 'p2', JSON.stringify(captured.click));
      // 过滤无匹配
      const nf = await callExecutor('browser.getPages', { filter: '不存在的页面' });
      check('无匹配时 pageId 为空且告警', nf.result.pageId === '' && nf.logs.some((l: string) => l.includes('[warn]')));
    } finally {
      delete g.window;
    }
  }
}

// ---------- 集成：别名兼容 / 子流程 / CSV ----------

async function testIntegration() {
  console.log('\n[22] 活动别名归一化（旧流程兼容）');
  {
    const r = await callExecutor('flow.delay', { duration: '80' });
    check('flow.delay → flow.wait 正常执行', r.result === undefined || r.result !== null);
    const rr = await callExecutor('file.readCSV', { path: 'https://127.0.0.1:1/x.csv' });
    check('file.readCSV → file.readCsv 通道打通（URL 404 优雅返回）', Array.isArray(rr.result.data));
  }

  console.log('\n[23] flow.subprocess 子流程递归执行');
  {
    const g: any = globalThis;
    const subFile = path.join(os.tmpdir(), `free-rpa-sub-${Date.now()}.rpa.json`);
    const sub = {
      nodes: [
        { id: 'start', type: 'startEnd', position: { x: 0, y: 0 }, data: { label: '开始', activityType: 'start', config: {} } },
        { id: 'set', type: 'base', position: { x: 0, y: 0 }, data: { label: '计算', activityType: 'data.setVariable', config: { name: 'r', value: 'x * 2' } } },
        { id: 'end', type: 'startEnd', position: { x: 0, y: 0 }, data: { label: '结束', activityType: 'flow.end', config: {} } },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'set' },
        { id: 'e2', source: 'set', target: 'end' },
      ],
      variables: [{ name: 'x', type: 'number', defaultValue: 0 }],
    };
    await fsp.writeFile(subFile, JSON.stringify(sub), 'utf-8');
    g.window = {
      electronAPI: {
        readFile: async (p: string) => fsp.readFile(p, 'utf-8'),
      },
    };
    try {
      const r = await callExecutor('flow.subprocess', { file: subFile, inputVars: 'x', outputVars: 'y=r' }, { x: 21 });
      check('子流程执行并映射输出 y=42', r.vars.y === 42, JSON.stringify(r.vars));
      check('子流程成功标志', r.result.success === true);
      const bad = await callExecutor('flow.subprocess', { file: subFile + '.nope', inputVars: '', outputVars: '' });
      check('子流程文件缺失不崩溃', bad.result.success === false);
    } finally {
      delete g.window;
      await fsp.unlink(subFile).catch(() => {});
    }
  }

  console.log('\n[24] file.readCsv 本地文件（模拟 Electron IPC）');
  {
    const g: any = globalThis;
    const csvFile = path.join(os.tmpdir(), `free-rpa-${Date.now()}.csv`);
    await fsp.writeFile(csvFile, 'name,score\n张三,90\n李四,85\n', 'utf-8');
    g.window = { electronAPI: { readFile: async (p: string) => fsp.readFile(p, 'utf-8') } };
    try {
      const r = await callExecutor('file.readCsv', { path: csvFile, delimiter: ',' });
      check('CSV 解析行数', r.result.data.length === 2, JSON.stringify(r.result.data));
      check('CSV 表头映射', r.result.data[0]?.name === '张三' && r.result.data[1]?.score === '85', JSON.stringify(r.result.data));
    } finally {
      delete g.window;
      await fsp.unlink(csvFile).catch(() => {});
    }
  }
}

/**
 * 组件修复/完善后的回归：xlsx 真实读写、CSV 引号、data 参数化、
 * http 查询参数与内容类型、file 追加/编码、desktop 参数透传、
 * browser 等待后再点/清空/取全部/落盘、image 像素查找。
 */
async function testComponentFixes() {
  const g: any = globalThis;
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'free-rpa-fix-'));

  try {
    console.log('\n[28] xlsx 真实读写（无第三方依赖）');
    {
      const bytes = await buildXlsx([{ name: '数据', rows: [['姓名', '分数'], ['张三', 90], ['李四', 85]] }]);
      const sheets = await readXlsx(bytes);
      check('工作表名读回', sheets.length === 1 && sheets[0].name === '数据', JSON.stringify(sheets.map((s) => s.name)));
      check('表头读回', JSON.stringify(sheets[0].rows[0]) === JSON.stringify(['姓名', '分数']), JSON.stringify(sheets[0].rows[0]));
      check('数字单元格读回', sheets[0].rows[1][1] === '90', JSON.stringify(sheets[0].rows[1]));
      check('中文与行数正确', sheets[0].rows.length === 3 && sheets[0].rows[2][0] === '李四');
      const range = parseRange('B2:D5');
      check('范围 B2:D5 解析', range?.r1 === 1 && range?.r2 === 4 && range?.c1 === 1 && range?.c2 === 3, JSON.stringify(range));
      const { rows } = toRows([{ a: 1, b: 2 }, { a: 3, b: 4 }], true);
      check('对象数组转表格（含表头）', JSON.stringify(rows) === JSON.stringify([['a', 'b'], [1, 2], [3, 4]]), JSON.stringify(rows));

      // 模拟 Excel 自己写出的文件习惯：共享字符串表 + 属性顺序不同 + 空单元格自闭合 + 行列跳号 + 公式单元格
      const enc = new TextEncoder();
      const zip = (name: string, xml: string) => ({ name, data: enc.encode(xml) });
      const excelLike = await zipFiles([
        zip('[Content_Types].xml', '<Types/>'),
        zip('xl/workbook.xml', '<workbook><sheets><sheet name="报表" sheetId="1" r:id="rId1"/><sheet name="空表" sheetId="2" r:id="rId2"/></sheets></workbook>'),
        zip('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>'),
        zip('xl/sharedStrings.xml', '<sst><si><t>姓名</t></si><si><r><t>张</t></r><r><t>三</t></r></si><si><t xml:space="preserve">  空格 </t></si></sst>'),
        zip('xl/worksheets/sheet1.xml', '<worksheet><sheetData><row r="1" spans="1:3"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c t="s" r="A2"><v>2</v></c><c r="B2"><v>90</v></c><c r="D2"/></row><row r="4"><c r="A4"><f>SUM(B2:B2)</f><v>90</v></c></row></sheetData></worksheet>'),
        zip('xl/worksheets/sheet2.xml', '<worksheet><sheetData/></worksheet>'),
      ]);
      const excelSheets = await readXlsx(excelLike);
      check('读取 Excel 风格的工作表名', excelSheets[0].name === '报表' && excelSheets[1].name === '空表', JSON.stringify(excelSheets.map((s) => s.name)));
      check('共享字符串与多段 run 拼接', excelSheets[0].rows[0][0] === '姓名' && excelSheets[0].rows[0][1] === '张三', JSON.stringify(excelSheets[0].rows));
      check('保留前后空格', excelSheets[0].rows[1][0] === '  空格 ', JSON.stringify(excelSheets[0].rows[1]));
      check('列跳号补空单元格', excelSheets[0].rows[1][1] === '90' && excelSheets[0].rows[1][3] === '', JSON.stringify(excelSheets[0].rows[1]));
      check('行跳号保留空行', excelSheets[0].rows[2].every((c) => c === ''), JSON.stringify(excelSheets[0].rows[2]));
      check('公式单元格取缓存值', excelSheets[0].rows[3][0] === '90', JSON.stringify(excelSheets[0].rows[3]));
    }

    console.log('\n[29] CSV 引号与转义解析');
    {
      const rows = parseDelimited('name,remark\n"张,三","说""你好"""\n', ',');
      check('引号内的逗号不拆分', rows[1][0] === '张,三', JSON.stringify(rows));
      check('双引号转义还原', rows[1][1] === '说"你好"', JSON.stringify(rows));
    }

    console.log('\n[30] data.* 参数化与类型转换');
    {
      const r1 = await callExecutor('data.stringOp', { input: 'hello world', operation: 'replace', param1: 'world', param2: 'RPA' });
      check('stringOp 用 param1/param2 替换', r1.result.result === 'hello RPA', JSON.stringify(r1.result));
      const r2 = await callExecutor('data.stringOp', { input: 'abcdef', operation: 'substring', param1: '2', param2: '3' });
      check('stringOp 截取（起始+长度）', r2.result.result === 'cde', JSON.stringify(r2.result));
      const r3 = await callExecutor('data.stringOp', { input: 'a1b22c', operation: 'regex', param1: '\\d+' });
      check('stringOp 正则提取多个匹配', JSON.stringify(r3.result.result) === JSON.stringify(['1', '22']), JSON.stringify(r3.result));
      const r4 = await callExecutor('data.stringOp', { input: 'a,b,c', operation: 'split', param1: ',' });
      check('stringOp 分割', JSON.stringify(r4.result.result) === JSON.stringify(['a', 'b', 'c']));
      const r5 = await callExecutor('data.stringOp', { input: 'abc', operation: 'case', param1: 'upper' });
      check('stringOp 大小写', r5.result.result === 'ABC');
      const r6 = await callExecutor('data.setVariable', { name: 'n', value: '1+1', varType: 'number' });
      check('setVariable 数字类型', r6.vars.n === 2 && typeof r6.vars.n === 'number', JSON.stringify(r6.vars));
      const r7 = await callExecutor('data.setVariable', { name: 'b', value: '"是"', varType: 'boolean' });
      check('setVariable 布尔类型', r7.vars.b === true, JSON.stringify(r7.vars));
      const r8 = await callExecutor('data.setVariable', { name: 'j', value: '{"a":1}', varType: 'json' });
      check('setVariable JSON 类型', r8.vars.j?.a === 1, JSON.stringify(r8.vars));
      const r9 = await callExecutor('data.jsonParse', { input: '{"a":{"list":[1,2,3]}}', operation: 'extract', path: 'a.list[1]', resultVariable: 'v' });
      check('jsonParse 数组下标路径', r9.vars.v === 2, JSON.stringify(r9.vars));
      const r10 = await callExecutor('data.jsonParse', { input: { z: 1 }, operation: 'stringify' });
      check('jsonParse 序列化对象输入', r10.result.result === '{"z":1}', JSON.stringify(r10.result));
      const r11 = await callExecutor('data.jsonParse', { input: '{"a":1}', operation: 'extract', path: 'nope' });
      check('jsonParse 路径不存在给错误', r11.result.result === null && !!r11.result.error);
      const now = new Date();
      const r12 = await callExecutor('data.dateOp', { operation: 'now', format: 'YYYY-MM-DD' });
      check('dateOp 格式化 YYYY-MM-DD', r12.result.date === `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`, String(r12.result.date));
      const r13 = await callExecutor('data.dateOp', { operation: 'calculate', format: 'YYYY-MM-DD', offset: '-1' });
      const yesterday = new Date(Date.now() - 86400000);
      check('dateOp 偏移 -1 天', r13.result.date === `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`, String(r13.result.date));
      const r14 = await callExecutor('data.dateOp', { operation: 'parse', input: '2024-05-06', format: 'YYYY/MM/DD' });
      check('dateOp 解析指定日期', r14.result.date === '2024/05/06', String(r14.result.date));
    }

    console.log('\n[31] http 查询参数与内容类型');
    {
      const seen: { url: string; init: any }[] = [];
      const prevFetch = g.fetch;
      g.fetch = async (url: any, init: any) => {
        seen.push({ url: String(url), init });
        return { ok: true, status: 200, headers: new Map([['content-type', 'application/json']]), text: async () => '{"ok":1}' };
      };
      try {
        const r1 = await callExecutor('http.get', { url: 'https://x.test/a', params: '{"page":1,"q":"中文"}', resultVar: 'resp' });
        check('GET 拼接查询参数', seen[0].url === 'https://x.test/a?page=1&q=%E4%B8%AD%E6%96%87', seen[0].url);
        check('GET 结果写入结果变量', r1.vars.resp?.status === 200, JSON.stringify(r1.vars));
        const r2 = await callExecutor('http.post', { url: 'https://x.test/b', contentType: 'form', body: '{"a":1,"b":"x y"}' });
        check('POST markdown 表单内容类型', seen[1].init.headers['Content-Type'] === 'application/x-www-form-urlencoded', JSON.stringify(seen[1].init.headers));
        check('POST 表单体编码', seen[1].init.body === 'a=1&b=x+y', String(seen[1].init.body));
        const r3 = await callExecutor('http.post', { url: 'https://x.test/c', contentType: 'json', body: '{"a":1}' });
        check('POST JSON 内容类型', seen[2].init.headers['Content-Type'] === 'application/json', JSON.stringify(seen[2].init.headers));
        check('POST JSON 体', seen[2].init.body === '{"a":1}', String(seen[2].init.body));
        check('POST 返回状态', r2.result.status === 200 && r3.result.status === 200);
        check('请求头按 JSON 解析', JSON.stringify(parseHeaders('{"X-A":"1"}')) === '{"X-A":"1"}', JSON.stringify(parseHeaders('{"X-A":"1"}')));
        check('URL 已有 ? 时用 & 追加', applyQuery('https://x.test/a?x=1', '{"y":2}') === 'https://x.test/a?x=1&y=2', applyQuery('https://x.test/a?x=1', '{"y":2}'));
        check('raw 内容类型原样发送', encodeBody('plain text', 'raw') === 'plain text');
      } finally {
        g.fetch = prevFetch;
      }
    }

    console.log('\n[32] file 追加写入 / 编码 / Excel 往返（模拟 Electron IPC）');
    {
      const writes: { path: string; content: string; opts: any }[] = [];
      g.window = {
        electronAPI: {
          readFile: async (p: string, enc?: string) => (enc === 'base64' ? (await fsp.readFile(p)).toString('base64') : await fsp.readFile(p, 'utf-8')),
          writeFile: async (p: string, content: string, opts?: any) => {
            writes.push({ path: p, content, opts });
            const flag = opts?.mode === 'append' ? 'a' : 'w';
            await fsp.writeFile(p, content, { encoding: opts?.encoding === 'base64' ? 'base64' : 'utf-8', flag } as any);
            return { success: true };
          },
        },
      };
      try {
        const appendPath = path.join(dir, 'append.txt');
        await callExecutor('file.writeFile', { filePath: appendPath, content: 'A', mode: 'overwrite' });
        await callExecutor('file.writeFile', { filePath: appendPath, content: 'B', mode: 'append' });
        check('追加模式累加内容', (await fsp.readFile(appendPath, 'utf-8')) === 'AB');
        check('写入透传 mode/encoding', writes[1].opts?.mode === 'append' && writes[1].opts?.encoding === 'utf-8', JSON.stringify(writes[1].opts));

        const excelPath = path.join(dir, 'out.xlsx');
        const w = await callExecutor('file.writeExcel', {
          filePath: excelPath,
          data: [['姓名', '分数'], ['张三', 90]],
          sheetName: '报表',
          startCell: 'A1',
          includeHeader: true,
        });
        check('写入Excel 成功', w.result.success === true, JSON.stringify(w.result));
        check('Excel 以 base64 二进制落盘', writes[writes.length - 1].opts?.encoding === 'base64', JSON.stringify(writes[writes.length - 1].opts));

        const r = await callExecutor('file.readExcel', { filePath: excelPath, sheetName: '报表', hasHeader: true, resultVar: 'excel' });
        check('Excel 往返行数', r.result.data?.length === 1, JSON.stringify(r.result.data));
        check('Excel 往返单元格', (r.result.data[0] as any)?.姓名 === '张三' && (r.result.data[0] as any)?.分数 === '90', JSON.stringify(r.result.data[0]));
        check('Excel 工作表名', r.result.sheet === '报表', String(r.result.sheet));
        check('Excel 结果写入变量', Array.isArray(r.vars.excel) && r.vars.excel.length === 1);

        const csv = await callExecutor('file.readCsv', { filePath: path.join(dir, 'nope.csv'), hasHeader: false });
        check('CSV 文件缺失返回空数组不崩溃', Array.isArray(csv.result.data) && !!(csv.result as any).error);
      } finally {
        delete g.window;
      }
    }

    console.log('\n[33] desktop.* 参数透传');
    {
      const desktopCalls: { name: string; args: any }[] = [];
      g.window = {
        electronAPI: {
          desktopClick: async (o: any) => { desktopCalls.push({ name: 'click', args: o }); return { success: true }; },
          desktopKeys: async (t: string) => { desktopCalls.push({ name: 'keys', args: t }); return { success: true }; },
          desktopScroll: async (o: any) => { desktopCalls.push({ name: 'scroll', args: o }); return { success: true }; },
          desktopWindow: async (o: any) => { desktopCalls.push({ name: 'window', args: o }); return { success: true }; },
        },
      };
      try {
        const r1 = await callExecutor('desktop.mouseClick', { clickMode: 'coordinates', x: 300, y: 400, button: 'right', clickCount: 2, delay: 0 });
        check('mouseClick 双击按两次点击下发', desktopCalls[0].args.clickType === 'dblclick' && desktopCalls[0].args.clickCount === 2, JSON.stringify(desktopCalls[0].args));
        check('mouseClick 按键透传', desktopCalls[0].args.button === 'right' && r1.result.success === true);
        await callExecutor('desktop.mouseMove', { x: 10, y: 20, duration: 120 });
        check('mouseMove 平滑移动（duration）', desktopCalls[1].args.clickType === 'move' && desktopCalls[1].args.duration === 120, JSON.stringify(desktopCalls[1].args));
        await callExecutor('desktop.keyboard', { text: 'ab', interval: 0 });
        check('keyboard 无间隔时一次下发', desktopCalls[2].name === 'keys' && desktopCalls[2].args === 'ab');
        await callExecutor('desktop.scroll', { direction: 'up', amount: 5, x: 700, y: 500 });
        check('scroll 透传坐标与方向', desktopCalls[3].args.x === 700 && desktopCalls[3].args.direction === 'up' && desktopCalls[3].args.amount === 5, JSON.stringify(desktopCalls[3].args));
        await callExecutor('desktop.window', { action: 'restore', windowTitle: '记事本' });
        check('window 透传标题与动作', desktopCalls[4].args.title === '记事本' && desktopCalls[4].args.action === 'restore', JSON.stringify(desktopCalls[4].args));
      } finally {
        delete g.window;
      }
    }

    console.log('\n[34] browser.* 等待/清空/取全部/落盘');
    {
      const order: string[] = [];
      const captured: Record<string, any> = {};
      g.window = {
        electronAPI: {
          writeFile: async (p: string, content: string, opts?: any) => { order.push('writeFile'); captured.saved = { p, opts }; return { success: true }; },
          browser: {
            getActivePage: async () => ({ pageId: 'p1', url: 'https://a', title: 'A', kind: 'internal' }),
            waitForElement: async (...args: any[]) => { order.push('wait'); captured.waitArgs = args; return { found: true }; },
            click: async (...args: any[]) => { order.push('click'); captured.clickArgs = args; return { success: true, text: '登录' }; },
            type: async (...args: any[]) => { order.push('type'); captured.typeArgs = args; return { success: true }; },
            extract: async (...args: any[]) => { order.push('extract'); captured.extractArgs = args; return { success: true, data: ['a', 'b'] }; },
            screenshot: async (...args: any[]) => { order.push('screenshot'); captured.shotArgs = args; return { success: true, dataUrl: 'data:image/png;base64,AAAA' }; },
          },
        },
      };
      try {
        await callExecutor('browser.click', { selector: '#login-btn', pageId: '', selectorType: 'css', waitTimeout: 5, clickType: 'click' });
        check('点击前先等待元素出现', order[0] === 'wait' && order[1] === 'click', JSON.stringify(order));
        check('等待使用配置的超时与页面', captured.waitArgs?.[2] === 5000 && captured.waitArgs?.[0] === 'p1', JSON.stringify(captured.waitArgs));
        await callExecutor('browser.input', { selector: '#u', text: 'hi', pageId: '', delay: 30, clearBefore: false });
        check('输入透传 delay/clearBefore', captured.typeArgs?.[3] === 30 && captured.typeArgs?.[5] === false, JSON.stringify(captured.typeArgs));
        await callExecutor('browser.extract', { selector: '.t', pageId: '', attribute: 'text', extractAll: true });
        check('提取透传 extractAll', captured.extractArgs?.[4] === true, JSON.stringify(captured.extractArgs));
        const shot = await callExecutor('browser.screenshot', { pageId: '', fullPage: true, selector: '', savePath: path.join(dir, 'page.png') });
        check('截图透传 fullPage', captured.shotArgs?.[1]?.fullPage === true, JSON.stringify(captured.shotArgs));
        check('截图落盘为 base64 文件', order.includes('writeFile') && captured.saved?.opts?.encoding === 'base64', JSON.stringify(captured.saved));
        check('截图返回路径', String(shot.result.path).endsWith('page.png'), String(shot.result.path));
      } finally {
        delete g.window;
      }
    }

    console.log('\n[35] image 像素查找（模板/颜色）');
    {
      const width = 24, height = 20;
      const data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < data.length; i += 4) { data[i] = 240; data[i + 1] = 240; data[i + 2] = 240; data[i + 3] = 255; }
      const paint = (x0: number, y0: number, w: number, h: number, r: number, gg: number, b: number) => {
        for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
          const i = (y * width + x) * 4;
          data[i] = r; data[i + 1] = gg; data[i + 2] = b;
        }
      };
      paint(7, 5, 5, 4, 200, 30, 30);
      const screen = { width, height, data };
      const template = cropPixels(screen, { x: 7, y: 5, width: 5, height: 4 });

      const hit = matchTemplate(screen, template, { threshold: 0.9 });
      check('模板匹配命中坐标', hit?.x === 7 && hit?.y === 5, JSON.stringify(hit));
      check('模板匹配相似度为 1', hit?.confidence === 1, JSON.stringify(hit));
      const blank = { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
      check('模板不存在返回 null', matchTemplate(blank, template, { threshold: 0.9 }) === null);
      const colorHit = findColorInPixels(screen, { r: 200, g: 30, b: 30 }, 5);
      check('颜色查找命中坐标', colorHit?.x === 7 && colorHit?.y === 5, JSON.stringify(colorHit));
      check('颜色查找未命中返回 null', findColorInPixels(screen, { r: 1, g: 2, b: 3 }, 0) === null);
      check('颜色解析 #RRGGBB', JSON.stringify(parseColor('#FF0000')) === JSON.stringify({ r: 255, g: 0, b: 0 }));
      check('颜色解析 rgb()', JSON.stringify(parseColor('rgb(1, 2, 3)')) === JSON.stringify({ r: 1, g: 2, b: 3 }));
      check('非法颜色返回 null', parseColor('not-a-color') === null);
      check('区域字符串解析', JSON.stringify(parseRegion('10,20,100,50')) === JSON.stringify({ x: 10, y: 20, width: 100, height: 50 }));
      const words = extractWords({ words: [{ text: '登录', bbox: { x0: 0, y0: 0, x1: 20, y1: 10 } }] });
      check('OCR 词框解析中心点', words[0]?.text === '登录' && words[0]?.x === 10 && words[0]?.y === 5, JSON.stringify(words));
      const nested = extractWords({ blocks: [{ paragraphs: [{ lines: [{ words: [{ text: 'OK', bbox: { x0: 4, y0: 6, x1: 8, y1: 10 } }] }] }] }] });
      check('OCR 嵌套结构兼容', nested[0]?.text === 'OK' && nested[0]?.x === 6 && nested[0]?.y === 8, JSON.stringify(nested));
    }

    console.log('\n[36] desktop 桌面自动化脚本生成');
    {
      const winTitleWithQuote = "记事本 (test)'";
      const win = buildWindowScript('restore', winTitleWithQuote);
      check('标题单引号被双写转义', win.includes("test)''"));
      check('窗口脚本转义单引号', win.includes("Find('记事本 (test)''');"), win.split('\n').slice(-4).join(' '));
      check('restore 使用 ShowWindow 9', win.includes('ShowWindow($h, 9)'));
      check('maximize 使用 ShowWindow 3', buildWindowScript('maximize', 'x').includes('ShowWindow($h, 3)'));
      check('activate 会 SetForegroundWindow', buildWindowScript('activate', 'x').includes('SetForegroundWindow($h)'));
      check('close 用 WM_CLOSE', buildWindowScript('close', 'x').includes('[RpaWin]::Close($h)'));
      const scrollUp = buildScrollScript({ direction: 'up', amount: 5 });
      check('向上滚动为正增量', scrollUp.includes('mouse_event(0x800,0,0,600,0)'), scrollUp);
      const scrollDown = buildScrollScript({ x: 5, y: 6, direction: 'down', amount: 3 });
      check('向下滚动为负增量且先移动光标', scrollDown.includes('mouse_event(0x800,0,0,-360,0)') && scrollDown.includes('SetCursorPos(5,6)'), scrollDown);
      check('横向滚动用 0x1000', buildScrollScript({ direction: 'right', amount: 2 }).includes('mouse_event(0x1000,0,0,240,0)'));
      const dbl = buildClickScript({ x: 1, y: 2, clickCount: 2 });
      check('双击按下两次抬起两次', (dbl.match(/mouse_event\(2,0,0,0,0\)/g) || []).length === 2, dbl);
      check('右键用 8/16 标志', buildClickScript({ x: 1, y: 2, button: 'right' }).includes('mouse_event(8,0,0,0,0)'));
      const smooth = buildClickScript({ x: 300, y: 400, duration: 200, from: { x: 0, y: 0 } });
      check('平滑移动分多步且到达终点', (smooth.match(/SetCursorPos/g) || []).length > 5 && smooth.includes('SetCursorPos(300,400)'), String((smooth.match(/SetCursorPos/g) || []).length));
      check('纯移动不点击', !buildClickScript({ x: 1, y: 2, button: 'none', clickType: 'move' }).includes('mouse_event(2,'));
      check('窗口结果解析', parseWindowResult('NOT_FOUND').error === 'not-found' && parseWindowResult('OK').ok === true);
      check('光标位置脚本读取光标', buildCursorPosScript().includes('System.Windows.Forms.Cursor'));
    }

    console.log('\n[37] 注入页面的脚本语法');
    {
      const snippets: Record<string, string> = {
        type: buildTypeScript('#u', 'css', 'hello', true),
        typeAppend: buildTypeScript('#u', 'css', 'abc', false),
        extractOne: buildExtractScript('.t', 'css', 'text', false),
        extractAll: buildExtractScript('.t', 'xpath', 'html', true),
        waitState: buildWaitStateScript('#u', 'css'),
        rect: buildElementRectScript('.t'),
      };
      const broken: string[] = [];
      for (const name of Object.keys(snippets)) {
        try { new Function(snippets[name]); } catch (err: any) { broken.push(`${name}: ${err.message}`); }
      }
      check('注入脚本全部可编译', broken.length === 0, broken.join(' | '));
      check('清空开关已写入脚本', snippets.type.includes('if (true)') && snippets.typeAppend.includes('if (false)'));
      check('提取全部走 querySelectorAll', snippets.extractAll.includes('querySelectorAll'));
      check('等待脚本返回 exists/visible', snippets.waitState.includes('visible: visible'));
      check('元素矩形脚本带 scrollY 修正', snippets.rect.includes('window.scrollY'));
    }

    console.log('\n[38] 组件面板与执行器配置项对齐（体检脚本断言）');
    {
      const audit = await runComponentAudit();
      check('所有组件都有执行器、无抛错、无死配置', audit.hard === 0, JSON.stringify(audit.findings.slice(0, 5)));
      check('体检覆盖全部组件', audit.total === allActivities.length, `${audit.total}/${allActivities.length}`);
    }

    console.log('\n[39] 插件浏览器内状态读取（装入了≠启用了）');
    {
      const APP_ID = 'fkbmcflmpmibhkelcmfenidfcfljfceh';
      // 伪造一个 Chrome 用户数据目录：<home>/AppData/Local/Google/Chrome/User Data/Default
      const fakeHome = path.join(dir, 'fake-home');
      const defDir = path.join(fakeHome, 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Default');
      const extDir = path.join(defDir, 'Extensions', APP_ID, '1.2.1_0');
      await fsp.mkdir(extDir, { recursive: true });
      await fsp.writeFile(path.join(extDir, 'manifest.json'), JSON.stringify({ version: '1.2.1' }), 'utf-8');
      const pref = (reasons: number[]) => JSON.stringify({ extensions: { settings: { [APP_ID]: { path: '1.2.1_0', disable_reasons: reasons } } } });

      await fsp.writeFile(path.join(defDir, 'Secure Preferences'), pref([]), 'utf-8');
      let st = readDefaultProfileState('chrome', APP_ID, fakeHome);
      check('已启用：disable_reasons 为空', st.installed && st.enabled === true && st.version === '1.2.1', JSON.stringify(st));
      check('给出所在配置名', st.bestProfile === 'Default');

      await fsp.writeFile(path.join(defDir, 'Secure Preferences'), pref([256]), 'utf-8');
      st = readDefaultProfileState('chrome', APP_ID, fakeHome);
      check('待确认（首次装入）识别为未启用', st.installed && st.enabled === false && st.disableReasons.includes(256), JSON.stringify(st));
      check('待确认给出可执行提示', describeDisableReasons(st.disableReasons).includes('启用'));

      await fsp.writeFile(path.join(defDir, 'Secure Preferences'), pref([1]), 'utf-8');
      st = readDefaultProfileState('chrome', APP_ID, fakeHome);
      check('手动停用也能识别', st.enabled === false && describeDisableReasons([1]).includes('手动'));

      // 幽灵记录：settings 无条目但 updateclientdata 有安装痕迹 → 被浏览器移除过
      await fsp.writeFile(path.join(defDir, 'Secure Preferences'),
        JSON.stringify({ updateclientdata: { apps: { [APP_ID]: { installdate: 7198 } } } }), 'utf-8');
      st = readDefaultProfileState('chrome', APP_ID, fakeHome);
      check('「装过又被移除」被识别', !st.installed && st.removedAfterInstall === true, JSON.stringify(st));

      await fsp.rm(path.join(defDir, 'Secure Preferences'), { force: true });
      st = readDefaultProfileState('chrome', APP_ID, fakeHome);
      check('只有目录时：装入但状态未知', st.installed && st.enabled === null, JSON.stringify(st));

      st = readDefaultProfileState('chrome', 'nonexistent0000000000000000000000', fakeHome);
      check('未装入返回空状态', !st.installed && st.enabled === null);

      // 多配置：Default 停用、Profile 1 启用 → 汇总为已启用并指向 Profile 1
      const p1Dir = path.join(fakeHome, 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Profile 1');
      const p1Ext = path.join(p1Dir, 'Extensions', APP_ID, '1.2.1_0');
      await fsp.mkdir(p1Ext, { recursive: true });
      await fsp.writeFile(path.join(p1Ext, 'manifest.json'), JSON.stringify({ version: '1.2.1' }), 'utf-8');
      await fsp.writeFile(path.join(defDir, 'Secure Preferences'), pref([1]), 'utf-8');
      await fsp.writeFile(path.join(p1Dir, 'Secure Preferences'), pref([]), 'utf-8');
      st = readDefaultProfileState('chrome', APP_ID, fakeHome);
      check('多配置汇总取已启用的那个', st.installed && st.enabled === true && st.bestProfile === 'Profile 1', JSON.stringify({ enabled: st.enabled, best: st.bestProfile }));
      check('逐配置明细齐全', st.profiles.length === 2);

      // Edge 路径映射
      const edgeDef = path.join(fakeHome, 'AppData', 'Local', 'Microsoft', 'Edge', 'User Data', 'Default');
      await fsp.mkdir(edgeDef, { recursive: true });
      await fsp.writeFile(path.join(edgeDef, 'Preferences'), pref([]), 'utf-8');
      st = readDefaultProfileState('edge', APP_ID, fakeHome);
      check('Edge 走自己的 User Data 目录', st.installed && st.enabled === true, JSON.stringify(st));

      // 重装阻止名单：只清自己的 ID，别人的不动
      const otherId = 'pgbnimfaaifjpebleldfhgcjdnaeafdi';
      await fsp.writeFile(path.join(defDir, 'Preferences'),
        JSON.stringify({ extensions: { external_uninstalls: [otherId, APP_ID] } }), 'utf-8');
      const cleaned = clearExternalUninstallBlock('chrome', APP_ID, fakeHome);
      const afterJ = JSON.parse(await fsp.readFile(path.join(defDir, 'Preferences'), 'utf-8'));
      const afterList = afterJ.extensions.external_uninstalls;
      check('重装阻止记录已清除', cleaned === 1 && !afterList.includes(APP_ID), JSON.stringify(afterList));
      check('别人的阻止记录不动', afterList.includes(otherId));
      check('无记录时清理返回 0', clearExternalUninstallBlock('chrome', APP_ID, fakeHome) === 0);
    }

    console.log('\n[40] 指令通道：拾取到底发生在哪个浏览器（mode 的真实来源）');
    {
      // 真起一个本地指令服务 + 两个真实插件客户端（一个用户自己的浏览器、一个桌面版启动的）
      const bridge = new PickBridge();
      const port = await new Promise<number>((resolve) => {
        const probe = net.createServer();
        probe.listen(0, '127.0.0.1', () => { const p = (probe.address() as any).port; probe.close(() => resolve(p)); });
      });
      const srv = createPickServer({ getHostDir: () => dir, bridge, port, log: () => {} });
      await new Promise<void>((resolve) => srv.server.listen(port, '127.0.0.1', () => resolve()));
      const base = `http://127.0.0.1:${port}`;
      const json = (method: string, url: string, body?: any) => new Promise<any>((resolve) => {
        const data = body ? JSON.stringify(body) : '';
        const req = http.request(url, { method, headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {} }, (res) => {
          let b = ''; res.on('data', (c) => (b += c)); res.on('end', () => { try { resolve(JSON.parse(b)); } catch { resolve(null); } });
        });
        req.on('error', () => resolve(null));
        if (data) req.write(data);
        req.end();
      });
      const poll = (client: string, url: string, managed?: boolean, hold = 6000) => json('GET',
        `${base}/bridge/poll?client=${client}&browser=chrome&url=${encodeURIComponent(url)}&title=t&hold=${hold}`
        + (managed === undefined ? '' : `&managed=${managed ? '1' : '0'}`));
      const answer = (client: string, reply: any) => json('POST', `${base}/bridge/reply`, { client, ...reply });
      try {
        const OWN_URL = 'https://own.example.com/form';
        const MGD_URL = 'https://managed.example.com/page';

        // 场景 1：只有用户自己的浏览器在轮询 → 指令应投给它，并如实回报「不是桌面版启动的」
        const ownPoll = poll('own-1', OWN_URL, false);
        const othersPoll = poll('man-1', MGD_URL, true, 1200);
        await new Promise((r) => setTimeout(r, 200)); // 让两个 poll 先挂上
        const send1 = bridge.send({ type: 'start-pick' }, { hintUrl: OWN_URL, timeoutMs: 4000, waitForClientMs: 800 });
        const cmd1 = await ownPoll;
        check('按 hintUrl 投给拥有该页面的客户端', !!cmd1?.cmd && cmd1.cmd.type === 'start-pick', JSON.stringify(cmd1));
        // 关键：hintUrl 必须随指令一起到达插件，否则插件永远按「没指定目标页」拾取当前活动标签，
        // 桌面版会把不相干的页面绑成「当前网页对象」（只用于选客户端不算送达）
        check('目标页面 hintUrl 随指令送达插件', cmd1?.cmd?.hintUrl === OWN_URL, JSON.stringify(cmd1?.cmd));
        check('其它客户端不会被误投', (await othersPoll)?.cmd === null);
        await answer('own-1', { ok: true, data: { tabId: 1, url: OWN_URL }, managed: false });
        const r1 = await send1;
        check('回传执行者归属（用户自己的浏览器）', r1.clientId === 'own-1' && r1.managed === false, JSON.stringify({ id: r1.clientId, managed: r1.managed }));

        // 不指定目标页时不能凭空塞一个 hintUrl（插件按「没指定」处理＝本来就在当前标签拾取）
        const plainPoll = poll('plain-1', OWN_URL, false);
        await new Promise((r) => setTimeout(r, 200));
        const sendPlain = bridge.send({ type: 'start-pick' }, { timeoutMs: 4000, waitForClientMs: 800 });
        const cmdPlain = await plainPoll;
        check('未指定目标页时不带 hintUrl 字段', !!cmdPlain?.cmd && !('hintUrl' in cmdPlain.cmd), JSON.stringify(cmdPlain?.cmd));
        await answer('plain-1', { ok: true, data: { tabId: 9, url: OWN_URL }, managed: false });
        await sendPlain;

        // 场景 2：桌面版自己启动的拾取浏览器 → managed 必须为 true（不能与用户浏览器混淆）
        const manPoll = poll('man-2', MGD_URL, true);
        await new Promise((r) => setTimeout(r, 200));
        const send2 = bridge.send({ type: 'start-pick' }, { hintUrl: MGD_URL, timeoutMs: 4000, waitForClientMs: 800 });
        const cmd2 = await manPoll;
        check('桌面版启动的浏览器收到指令', !!cmd2?.cmd, JSON.stringify(cmd2));
        await answer('man-2', { ok: true, data: { tabId: 2, url: MGD_URL }, managed: true });
        const r2 = await send2;
        check('回传归属为「免启用拾取浏览器」', r2.clientId === 'man-2' && r2.managed === true, JSON.stringify({ id: r2.clientId, managed: r2.managed }));

        // 场景 3：轮询时还没打上标（桌面版刚启动它、标记后写入），回指令时必须自报，否则 mode 会说谎
        const lazyPoll = poll('man-3', MGD_URL, undefined);
        await new Promise((r) => setTimeout(r, 200));
        const send3 = bridge.send({ type: 'start-pick' }, { hintUrl: MGD_URL, timeoutMs: 4000, waitForClientMs: 800 });
        await lazyPoll;
        await answer('man-3', { ok: true, data: { tabId: 3, url: MGD_URL }, managed: true });
        const r3 = await send3;
        check('轮询没带标记时以回指令自报为准', r3.managed === true, JSON.stringify({ id: r3.clientId, managed: r3.managed }));

        // 场景 4：状态接口逐客户端给出 managed（界面据此说清「在哪个浏览器里拾取」）
        const st = bridge.status();
        check('状态接口包含拾取浏览器归属', st.clients.some((c) => c.managed === true) && st.clients.some((c) => c.managed === false),
          JSON.stringify(st.clients.map((c) => `${c.id}:${c.managed}`)));

        // 场景 5：没有任何插件在轮询时明确报错，不假装成功；并带 noClient 让调用方走兜底
        const emptyBridge = new PickBridge();
        const r5 = await emptyBridge.send({ type: 'start-pick' }, { timeoutMs: 500, waitForClientMs: 300 });
        check('无插件连接时给出明确错误', r5.ok === false && /未连接/.test(String(r5.error)), JSON.stringify(r5));
        check('无插件时标记 noClient（供 pickReady 走免启用拾取浏览器）', r5.noClient === true);

        // 场景 7：插件浏览器被关掉（连接断开）→ 僵尸等待必须立刻消失，指令不能投进黑洞
        const zombie = http.request(`${base}/bridge/poll?client=zombie&browser=chrome&url=x&managed=1&hold=25000`);
        zombie.on('error', () => {});
        zombie.end();
        await new Promise((r) => setTimeout(r, 300));
        check('进行中的轮询算等待者', bridge.status().waiters >= 1, bridge.status().waiters);
        zombie.destroy();
        await new Promise((r) => setTimeout(r, 600));
        check('连接断开后等待者立即消失（否则会等满 25 秒）', bridge.status().waiters === 0, bridge.status().waiters);
        const t0 = Date.now();
        const rz = await bridge.send({ type: 'start-pick' }, { timeoutMs: 30000, waitForClientMs: 300 });
        check('指令不会投进已断开的连接', rz.ok === false && rz.noClient === true, rz);
        check('而且立刻返回（不等满超时）', Date.now() - t0 < 3000, Date.now() - t0);

        // 场景 6：waiters 只算「真正挂着等指令」的插件——浏览器关掉后 30 秒内，connected 仍为 true
        const gone = poll('gone-2', OWN_URL, false, 800);
        await new Promise((r) => setTimeout(r, 200));
        check('有插件长轮询时 waiters≥1', bridge.status().waiters >= 1, String(bridge.status().waiters));
        await gone;
        await new Promise((r) => setTimeout(r, 200));
        const after = bridge.status();
        check('插件走了之后 waiters 归零', after.waiters === 0, String(after.waiters));
        check('但「最近出现过」仍记着它（所以不能只看 connected）', after.connected === true && after.clients.length > 0);
      } finally {
        srv.close();
      }
    }

    console.log('\n[41] 新增组件端到端（数据表/文本编码/文件压缩/系统）');
    {
      // 真实执行器 + 真实文件系统（通过一个 electronAPI 桩）：不只看返回字段，还核对落盘内容
      const nodeFs = require('node:fs');
      const nodePath = require('node:path');
      const work = nodePath.join(dir, 'new-components');
      nodeFs.mkdirSync(work, { recursive: true });
      const written = new Map<string, Buffer>();
      const api: any = {
        readFile: async (p: string, encoding?: string) => {
          const buf = written.get(p) ?? nodeFs.readFileSync(p);
          return encoding === 'base64' ? buf.toString('base64') : buf.toString('utf-8');
        },
        writeFile: async (p: string, content: string, opts?: any) => {
          const buf = opts?.encoding === 'base64' ? Buffer.from(content, 'base64') : Buffer.from(content, 'utf-8');
          written.set(p, opts?.mode === 'append' && written.has(p) ? Buffer.concat([written.get(p)!, buf]) : buf);
          return { success: true };
        },
        fsExists: async (t: string) => {
          try { const st = nodeFs.statSync(t); return { exists: true, isFile: st.isFile(), isDir: st.isDirectory(), size: st.size }; }
          catch { return { exists: false, isFile: false, isDir: false, size: 0 }; }
        },
        fsCopy: async (s: string, t: string) => { nodeFs.copyFileSync(s, t); return { success: true, path: t }; },
        fsMove: async (s: string, t: string) => { nodeFs.renameSync(s, t); return { success: true, path: t }; },
        fsDelete: async (t: string) => { nodeFs.rmSync(t, { recursive: true, force: true }); return { success: true }; },
        fsMkdir: async (d: string) => { nodeFs.mkdirSync(d, { recursive: true }); return { success: true, path: d }; },
        fsList: async (d: string, opts?: any) => {
          const files: string[] = []; const dirs: string[] = [];
          const walk = (cur: string, depth: number) => {
            for (const e of nodeFs.readdirSync(cur, { withFileTypes: true })) {
              const full = nodePath.join(cur, e.name);
              if (e.isDirectory()) { dirs.push(full); if (opts?.recursive && depth < 8) walk(full, depth + 1); }
              else files.push(full);
            }
          };
          walk(d, 0);
          return { success: true, files, dirs };
        },
        fsPath: async (op: string, a: string, b?: string) => ({ result: op === 'join' ? nodePath.join(a, b || '') : op === 'basename' ? nodePath.basename(a) : nodePath.dirname(a) }),
      };
      // 变量要在多个节点之间共享（与真实引擎一致），所以用同一个 store
      const store: Record<string, any> = {};
      const run = async (type: string, config: Record<string, any>) => {
        const logs: { level: string; message: string }[] = [];
        const vars = store;
        const prev = (globalThis as any).window;
        (globalThis as any).window = { electronAPI: api };
        try {
          const out = await executeActivity({
            nodeId: 't', activityType: type, config, variables: vars,
            setVariable: (n, v) => { vars[n] = v; }, getVariable: (n) => vars[n],
            log: (level, message) => logs.push({ level, message }), abortSignal: new AbortController().signal,
          });
          return { out, vars, logs };
        } finally { (globalThis as any).window = prev; }
      };

      // 数据表：创建 → 加两行 → 筛选 → 排序 → 读单元格 → 导出 CSV
      const table = await run('table.create', { columns: '姓名,年龄', resultVariable: 't' });
      check('创建数据表列出两列', table.vars.t?.columns?.length === 2, JSON.stringify(table.vars.t));
      await run('table.addRow', { tableVar: JSON.stringify(table.vars.t), values: '["张三",18]', position: 'append', resultVariable: 't2' });
      const t3 = await run('table.addRow', { tableVar: JSON.stringify(table.vars.t2), values: '["李四",20]', position: 'append', resultVariable: 't3' });
      check('添加数据行累积到 2 行', t3.vars.t3?.rows?.length === 2, JSON.stringify(t3.vars.t3?.rows));
      const filtered = await run('table.filter', { tableVar: JSON.stringify(t3.vars.t3), column: '年龄', operator: 'gt', value: 19, resultVariable: 'f' });
      check('筛选 年龄>19 命中 1 行', filtered.vars.f?.rows?.length === 1 && filtered.vars.f.rows[0][0] === '李四', JSON.stringify(filtered.vars.f?.rows));
      const sorted = await run('table.transform', { tableVar: JSON.stringify(t3.vars.t3), operation: 'sort', column: '年龄', order: 'desc', numeric: true, limit: 2, resultVariable: 's' });
      check('按年龄降序排序', sorted.vars.s?.rows?.[0]?.[0] === '李四', JSON.stringify(sorted.vars.s?.rows));
      const cell = await run('table.read', { tableVar: JSON.stringify(t3.vars.t3), mode: 'cell', rowIndex: 1, column: '姓名', resultVariable: 'c' });
      check('按列名读取单元格', cell.vars.c === '李四', String(cell.vars.c));
      const csvPath = nodePath.join(work, 'out.csv');
      const exported = await run('table.export', { tableVar: JSON.stringify(t3.vars.t3), filePath: csvPath, format: 'csv', sheetName: 'S', includeHeader: true, resultVariable: 'p' });
      const csvText = written.get(csvPath)?.toString('utf-8') || '';
      check('导出 CSV 含表头与两行数据', /姓名,年龄/.test(csvText) && /李四,20/.test(csvText), csvText.replace(/\r?\n/g, ' | '));
      check('导出行数正确', exported.out?.rows === 3, String(exported.out?.rows));

      // 文本/编码/数学
      const re = await run('data.regex', { input: '订单号 A12345 完成', pattern: '([A-Z]\\d+)', operation: 'extract', replacement: '', group: 1, resultVariable: 'r' });
      check('正则提取分组', re.vars.r === 'A12345', String(re.vars.r));
      const enc = await run('data.encode', { input: '中文abc', operation: 'base64Encode', resultVariable: 'e' });
      const dec = await run('data.encode', { input: enc.vars.e, operation: 'base64Decode', resultVariable: 'd' });
      check('Base64 编码可无损还原中文', dec.vars.d === '中文abc', String(dec.vars.d));
      const math = await run('data.mathOp', { operation: 'pow', number1: 2, number2: 10, precision: 0, resultVariable: 'm' });
      check('数学计算 2^10 = 1024', math.vars.m === 1024, String(math.vars.m));
      const list = await run('data.listOp', { listVar: '1,2,2,3', operation: 'unique', value: '', index: 0, resultVariable: 'l' });
      check('列表去重', JSON.stringify(list.vars.l) === JSON.stringify(['1', '2', '3']), JSON.stringify(list.vars.l));
      const dict = await run('data.dictOp', { dictVar: '{"a":1}', operation: 'set', key: 'b', value: 2, resultVariable: 'dd' });
      check('字典设置键值', dict.vars.dd?.a === 1 && dict.vars.dd?.b === 2, JSON.stringify(dict.vars.dd));

      // 真实文件：压缩→解压往返
      const srcDir = nodePath.join(work, 'src');
      nodeFs.mkdirSync(srcDir, { recursive: true });
      nodeFs.writeFileSync(nodePath.join(srcDir, 'hello.txt'), 'free-rpa zip roundtrip', 'utf-8');
      const zipPath = nodePath.join(work, 'pack.zip');
      const zipped = await run('file.archive', { operation: 'zip', source: srcDir, target: zipPath });
      check('压缩文件夹成功', (zipped.out?.count || 0) >= 1, JSON.stringify(zipped.out));
      const outDir = nodePath.join(work, 'unpacked');
      const unzipped = await run('file.archive', { operation: 'unzip', source: zipPath, target: outDir });
      check('解压出文件', (unzipped.out?.count || 0) >= 1, JSON.stringify(unzipped.out));
      const roundtrip = [...written.entries()].find(([p]) => p.includes('hello.txt') && p.includes('unpacked'))?.[1]?.toString('utf-8') || '';
      check('解压后内容与原文一致', roundtrip === 'free-rpa zip roundtrip', roundtrip.slice(0, 40));

      // 文件与系统
      const realTxt = nodePath.join(work, 'real.txt');
      nodeFs.writeFileSync(realTxt, 'x', 'utf-8');
      const exists = await run('file.exists', { target: realTxt, resultVariable: 'ex' });
      check('判断文件存在', exists.vars.ex === true, String(exists.vars.ex));
      const listed = await run('file.listDir', { dirPath: work, filter: '*.txt', recursive: true, resultVariable: 'ls' });
      check('列出文件夹里的 txt', (listed.vars.ls || []).some((p: string) => p.endsWith('real.txt')), JSON.stringify(listed.vars.ls));
      const sys = await run('system.info', { field: 'time', resultVariable: 'now' });
      check('获取当前时间格式正确', /^\d{2}:\d{2}:\d{2}$/.test(String(sys.vars.now)), String(sys.vars.now));
      const logged = await run('system.log', { message: '新组件自测', level: 'error' });
      check('输出日志（error 级别也不抛错）', logged.out?.message === '新组件自测' && logged.logs.some((l: any) => l.level === 'error'), JSON.stringify(logged.logs));

      console.log('\n[42] 网络与方法：任意 HTTP 方法真实发得出去；缺桌面能力时优雅降级');
      {
        // 本地真 HTTP 服务：记录收到的 method / 查询串 / 请求体，用来核对组件真的把它们发出去了
        const httpMod = require('node:http');
        const seen: any[] = [];
        const srv = httpMod.createServer((req: any, res: any) => {
          const chunks: Buffer[] = [];
          req.on('data', (c: Buffer) => chunks.push(c));
          req.on('end', () => {
            const body = Buffer.concat(chunks).toString('utf-8');
            seen.push({ method: req.method, url: req.url, body, contentType: req.headers['content-type'] || '', testHeader: req.headers['x-test'] || '' });
            if (req.url.startsWith('/missing')) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('nope'); return; }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            let parsed: any = null;
            try { parsed = JSON.parse(body); } catch { parsed = null; }
            res.end(JSON.stringify({ method: req.method, url: req.url, body, parsed }));
          });
        });
        await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
        const port = srv.address().port;
        const base = `http://127.0.0.1:${port}`;
        try {
          // 新增的「HTTP 请求」组件：PUT + JSON 体 + 查询参数
          const put = await run('http.request', {
            url: `${base}/api/item`, method: 'PUT', contentType: 'json',
            body: '{"name":"张三"}', params: 'id=7&tag=a b', headers: 'X-Test: yes',
            timeout: 10, resultVar: 'resp',
          });
          const got = seen[0] || {};
          check('HTTP PUT 真的用了 PUT 方法', got.method === 'PUT', String(got.method));
          check('查询参数被拼进 URL 并做了编码', /\?id=7&tag=a(\+|%20)b$/.test(String(got.url)), String(got.url));
          check('JSON 体按 JSON 发出并带对 Content-Type', got.body === '{"name":"张三"}' && /application\/json/.test(got.contentType), `${got.body} | ${got.contentType}`);
          check('自定义请求头透传', got.testHeader === 'yes', String(got.testHeader));
          check('响应被解析成对象并落到变量（中文无损）', put.vars.resp?.status === 200 && put.vars.resp?.body?.parsed?.name === '张三', JSON.stringify(put.vars.resp?.body));

          // 表单体 + DELETE（无请求体）
          const del = await run('http.request', { url: `${base}/api/item`, method: 'DELETE', resultVar: 'del' });
          check('HTTP DELETE 无需请求体也能发', seen[1]?.method === 'DELETE' && del.vars.del?.status === 200, JSON.stringify(seen[1]));
          const form = await run('http.request', {
            url: `${base}/api/form`, method: 'POST', contentType: 'form', body: 'a=1&b=2', resultVar: 'form',
          });
          check('表单体原样发出', seen[2]?.body === 'a=1&b=2' && form.vars.form?.status === 200, JSON.stringify(seen[2]));

          // 4xx 不 throw（http.request 与 http.get 的区别），并带回可判断的字段
          const missing = await run('http.request', { url: `${base}/missing`, method: 'GET', resultVar: 'm' });
          check('4xx 不中断流程，返回 success=false 与状态码', missing.out?.success === false && missing.out?.status === 404, JSON.stringify(missing.out));

          // 新增分组组件在没有网页对象时：给出警示并安全返回，不抛错
          const hov = await run('browser.hover', { selector: '#a' });
          const attr = await run('browser.getAttribute', { selector: '#a', resultVariable: 'av' });
          const up = await run('browser.uploadFile', { selector: '#f', filePaths: 'x.txt' });
          const dlg = await run('browser.handleDialog', { action: 'accept' });
          const waitL = await run('browser.waitLoad', { state: 'load', timeout: 1 });
          const drag = await run('browser.drag', { sourceSelector: '#a', targetSelector: '#b' });
          check('悬停：无网页对象时返回 success=false 而非抛错', hov.out?.success === false && hov.logs.some((l: any) => /网页对象/.test(l.message)), JSON.stringify(hov.logs.map((l: any) => l.message)));
          check('取文本/属性：无网页对象时值为 null（变量也置空，不留 undefined）', attr.out?.value === null && attr.vars.av === null, String(attr.vars.av));
          check('上传文件：无网页对象时 count=0', up.out?.success === false && up.out?.count === 0, JSON.stringify(up.out));
          check('处理弹窗：无网页对象时 handled=false', dlg.out?.handled === false, JSON.stringify(dlg.out));
          check('等待页面加载：无网页对象时安全返回', waitL.out?.success === false, JSON.stringify(waitL.out));
          check('拖拽：无网页对象时返回 success=false', drag.out?.success === false, JSON.stringify(drag.out));

          // 系统类组件在没有桌面版能力时：降级提示 + 安全默认值
          const clip = await run('system.clipboard', { operation: 'write', text: 'hi' });
          const cmd = await run('system.runCommand', { command: 'echo hi' });
          const cmdEmpty = await run('system.runCommand', { command: '' });
          const pick = await run('dialog.selectFile', { mode: 'openFile', resultVariable: 'picked' });
          const conf = await run('dialog.confirm', { message: '继续？', resultVariable: 'yes' });
          check('剪贴板：无桌面版时降级不抛错', clip.out?.error === '需要 Electron 桌面版', JSON.stringify(clip.out));
          check('执行命令行：无桌面版时降级不抛错', cmd.out?.exitCode === -1 && cmd.out?.error === '需要 Electron 桌面版', JSON.stringify(cmd.out));
          check('执行命令行：命令为空时直接跳过', cmdEmpty.out?.exitCode === -1 && cmdEmpty.logs.some((l: any) => /未填写命令/.test(l.message)), JSON.stringify(cmdEmpty.logs.map((l: any) => l.message)));
          check('选择文件：无桌面版时路径为空且变量被置空', pick.out?.path === '' && pick.vars.picked === '', JSON.stringify(pick.vars.picked));
          check('确认对话框：无桌面版时按取消处理', conf.out?.confirmed === false && conf.vars.yes === false, String(conf.vars.yes));
        } finally {
          await new Promise<void>((resolve) => srv.close(() => resolve()));
        }
      }
    }
    console.log('\n[44] 文件过滤规则（通配符 / 扩展名简写 / 多条件）');
    {
      const m = (filter: string) => buildNameMatcher(filter);
      check('空过滤 = 全部通过', ['a.txt', 'b.jpg'].every(m('')));
      check('*.txt 匹配扩展名', m('*.txt')('report.TXT') && !m('*.txt')('report.csv'));
      check('a*.txt 真的按前缀+扩展名匹配（旧实现这里是永远匹配不到）', m('a*.txt')('a1.txt') && m('a*.txt')('a-照片.txt') && !m('a*.txt')('b1.txt'));
      check('只写扩展名（txt / .txt）也当按扩展名过滤', m('txt')('a.txt') && m('.txt')('b.TXT') && !m('txt')('a.md'));
      check('? 匹配单个字符', m('照片?.png')('照片1.png') && !m('照片?.png')('照片12.png'));
      check('多条件（逗号/中文逗号/竖线）命中任意一个', m('*.jpg,*.png')('x.png') && m('*.jpg，*.png')('x.jpg') && m('*.jpg|*.png')('y.png') && !m('*.jpg|*.png')('y.gif'));
      check('不带点的纯词当扩展名（report → *.report）', m('report')('a.report') && !m('report')('report.pdf'));
      check('带点的完整文件名按名称后缀匹配', m('第07张.txt')('第07张.txt') && m('第07张.txt')('副本_第07张.txt') && !m('第07张.txt')('第08张.txt'));
      check('通配符里的正则特殊字符不会被当成正则', m('a(1)*.txt')('a(1)2.txt') === true, String(m('a(1)*.txt')('a(1)2.txt')));
    }

    console.log('\n[43] 加解密 / 随机数据 / 批量重命名（真实哈希与真实文件）');
    {
      const nodeFs = require('node:fs');
      const nodePath = require('node:path');
      const work = nodePath.join(dir, 'crypto-files');
      nodeFs.mkdirSync(work, { recursive: true });
      const api: any = {
        // needFs 以 fsExists 作为「桌面版文件能力可用」的探针，缺了它组件会直接走降级分支
        fsExists: async (t: string) => {
          try { const st = nodeFs.statSync(t); return { exists: true, isFile: st.isFile(), isDir: st.isDirectory(), size: st.size }; }
          catch { return { exists: false, isFile: false, isDir: false, size: 0 }; }
        },
        fsList: async (d: string, opts?: any) => {
          // 与主进程同一份过滤规则（buildNameMatcher），否则自测会自说自话
          const matched = buildNameMatcher(opts?.filter);
          const files: string[] = []; const dirs: string[] = [];
          for (const e of nodeFs.readdirSync(d, { withFileTypes: true })) {
            const full = nodePath.join(d, e.name);
            if (e.isDirectory()) dirs.push(full); else if (matched(e.name)) files.push(full);
          }
          return { success: true, files, dirs };
        },
        fsMove: async (s: string, t: string, overwrite?: boolean) => {
          if (!overwrite && nodeFs.existsSync(t)) return { success: false, error: '目标已存在' };
          nodeFs.renameSync(s, t);
          return { success: true };
        },
      };
      const store: Record<string, any> = {};
      const run = async (type: string, config: Record<string, any>) => {
        const logs: { level: string; message: string }[] = [];
        const vars = store;
        const prev = (globalThis as any).window;
        (globalThis as any).window = { electronAPI: api };
        try {
          const out = await executeActivity({
            nodeId: 't', activityType: type, config, variables: vars,
            setVariable: (n, v) => { vars[n] = v; }, getVariable: (n) => vars[n],
            log: (level, message) => logs.push({ level, message }), abortSignal: new AbortController().signal,
          });
          return { out, vars, logs };
        } finally { (globalThis as any).window = prev; }
      };

      // 哈希：与标准值逐字节对比（不是「看着像十六进制就行」）
      const sha256 = await run('crypto.hash', { input: 'abc', algorithm: 'SHA-256', encoding: 'hex', resultVariable: 'h256' });
      check('SHA-256("abc") 等于标准值', sha256.vars.h256 === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', String(sha256.vars.h256));
      const sha1 = await run('crypto.hash', { input: 'abc', algorithm: 'SHA-1', encoding: 'hex', resultVariable: 'h1' });
      check('SHA-1("abc") 等于标准值', sha1.vars.h1 === 'a9993e364706816aba3e25717850c26c9cd0d89d', String(sha1.vars.h1));
      const sha512 = await run('crypto.hash', { input: 'abc', algorithm: 'SHA-512', encoding: 'base64', resultVariable: 'h512' });
      check('SHA-512 输出 Base64 且长度正确', String(sha512.vars.h512).length === 88, String(sha512.vars.h512).slice(0, 16));
      const sha384 = await run('crypto.hash', { input: 'abc', algorithm: 'SHA-384', encoding: 'hex', resultVariable: 'h384' });
      check('SHA-384 十六进制长度 96', String(sha384.vars.h384).length === 96, String(sha384.vars.h384).length);
      const badAlgo = await run('crypto.hash', { input: 'abc', algorithm: 'MD5-不是我', encoding: 'hex', resultVariable: 'hbad' });
      check('未知算法不抛错，退回 SHA-256', badAlgo.out?.algorithm === 'SHA-256' && badAlgo.vars.hbad === sha256.vars.h256, String(badAlgo.out?.algorithm));

      // HMAC：RFC 4231 标准向量
      const hmac = await run('crypto.hmac', { message: 'The quick brown fox jumps over the lazy dog', secret: 'key', algorithm: 'SHA-256', encoding: 'hex', resultVariable: 'sig' });
      check('HMAC-SHA256 等于标准向量', hmac.vars.sig === 'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8', String(hmac.vars.sig));
      const hmac2 = await run('crypto.hmac', { message: 'The quick brown fox jumps over the lazy dog', secret: 'key!', algorithm: 'SHA-256', encoding: 'hex', resultVariable: 'sig2' });
      check('换密钥签名就不同', hmac2.vars.sig2 !== hmac.vars.sig);

      // 对称加密：中文往返、随机盐（两次密文不同）、错密码/改密文都只告警
      const cipher1 = await run('crypto.aes', { operation: 'encrypt', input: '订单号 A12345 的关键信息', password: 'pass123', iterations: 10000, resultVariable: 'c1' });
      const cipher2 = await run('crypto.aes', { operation: 'encrypt', input: '订单号 A12345 的关键信息', password: 'pass123', iterations: 10000, resultVariable: 'c2' });
      check('加密输出 salt:iv:密文 三段', String(cipher1.vars.c1).split(':').length === 3, String(cipher1.vars.c1).slice(0, 24));
      check('同一明文两次加密结果不同（随机盐）', cipher1.vars.c1 !== cipher2.vars.c2);
      const plain = await run('crypto.aes', { operation: 'decrypt', input: cipher1.vars.c1, password: 'pass123', iterations: 10000, resultVariable: 'p1' });
      check('解密还原中文原文', plain.vars.p1 === '订单号 A12345 的关键信息', String(plain.vars.p1));
      const wrong = await run('crypto.aes', { operation: 'decrypt', input: cipher1.vars.c1, password: 'wrong-pass', iterations: 10000, resultVariable: 'p2' });
      check('密码不对：告警且结果变量置空（不留旧值）', wrong.out?.value === '' && wrong.vars.p2 === '' && wrong.logs.some((l: any) => l.level === 'warn'), JSON.stringify(wrong.logs.map((l: any) => l.message)));
      const tampered = String(cipher1.vars.c1).split(':');
      tampered[2] = tampered[2].slice(0, -4) + 'AAAA';
      const tamper = await run('crypto.aes', { operation: 'decrypt', input: tampered.join(':'), password: 'pass123', iterations: 10000, resultVariable: 'p3' });
      check('密文被改过：告警且不返回乱码', tamper.out?.value === '' && !!tamper.out?.error, String(tamper.out?.error));
      const garbage = await run('crypto.aes', { operation: 'decrypt', input: 'not-a-cipher', password: 'pass123', iterations: 10000, resultVariable: 'p4' });
      check('密文格式不对：告警不抛错', garbage.out?.value === '' && /格式/.test(String(garbage.out?.error)), String(garbage.out?.error));

      // 随机数据：UUID 形状 + 唯一性；字符串长度与字符集
      const ids: string[] = [];
      for (let i = 0; i < 20; i++) {
        const r = await run('data.random', { mode: 'uuid', length: 8, charset: 'alnum', resultVariable: 'u' });
        ids.push(String(r.vars.u));
      }
      check('UUID 形状正确', ids.every((u) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(u)), ids[0]);
      check('UUID 不重复', new Set(ids).size === ids.length);
      const digits = await run('data.random', { mode: 'string', length: 12, charset: 'digits', resultVariable: 's' });
      check('随机字符串按长度与字符集生成', /^\d{12}$/.test(String(digits.vars.s)), String(digits.vars.s));
      const hex = await run('data.random', { mode: 'string', length: 16, charset: 'hex', resultVariable: 's2' });
      check('十六进制字符集只含 0-9a-f', /^[0-9a-f]{16}$/.test(String(hex.vars.s2)), String(hex.vars.s2));

      // 批量重命名：真实文件、真实改名、试运行不改、冲突跳过
      for (const n of ['a1.txt', 'a2.txt', 'b1.txt', '位于.txt']) nodeFs.writeFileSync(nodePath.join(work, n), 'x', 'utf-8');
      const dry = await run('file.batchRename', { dirPath: work, filter: 'a*.txt', operation: 'prefix', prefix: '新_', suffix: '', find: '', replace: '', startNumber: 1, numberPadding: 3, dryRun: true, resultVariable: 'r1' });
      check('试运行只列出计划不改文件', dry.out?.count === 2 && nodeFs.existsSync(nodePath.join(work, 'a1.txt')), JSON.stringify(dry.out?.renamed?.map((x: any) => x.to.split(/[\\/]/).pop())));
      const real = await run('file.batchRename', { dirPath: work, filter: 'a*.txt', operation: 'prefix', prefix: '新_', suffix: '', find: '', replace: '', startNumber: 1, numberPadding: 3, dryRun: false, resultVariable: 'r2' });
      check('真的改了文件名', real.out?.count === 2 && nodeFs.existsSync(nodePath.join(work, '新_a1.txt')) && !nodeFs.existsSync(nodePath.join(work, 'a1.txt')), JSON.stringify(nodeFs.readdirSync(work)));
      const num = await run('file.batchRename', { dirPath: work, filter: '新_a*.txt', operation: 'number', prefix: 'IMG_', suffix: '', find: '', replace: '', startNumber: 7, numberPadding: 2, dryRun: false, resultVariable: 'r3' });
      check('序号重命名带前缀与位数', num.out?.count === 2 && nodeFs.existsSync(nodePath.join(work, 'IMG_07.txt')) && nodeFs.existsSync(nodePath.join(work, 'IMG_08.txt')), JSON.stringify(nodeFs.readdirSync(work)));
      const regex = await run('file.batchRename', { dirPath: work, filter: 'IMG_*.txt', operation: 'regex', prefix: '', suffix: '', find: 'IMG_(\\d+)', replace: '第$1张', startNumber: 1, numberPadding: 3, dryRun: false, resultVariable: 'r4' });
      check('正则替换能用捕获组', regex.out?.count === 2 && nodeFs.existsSync(nodePath.join(work, '第07张.txt')), JSON.stringify(nodeFs.readdirSync(work)));
      // 目标名已被「过滤条件之外」的文件占着：也要认出来（否则试运行允诺、真跑才发现写不进去）
      nodeFs.writeFileSync(nodePath.join(work, '目标.txt'), '原始内容不要被覆盖', 'utf-8');
      const clash = await run('file.batchRename', { dirPath: work, filter: '第07张.txt', operation: 'replace', prefix: '', suffix: '', find: '第07张', replace: '目标', startNumber: 1, numberPadding: 3, dryRun: false, resultVariable: 'r5' });
      check('目标名冲突时跳过而不是覆盖', (clash.out?.skipped?.length || 0) === 1 && nodeFs.readFileSync(nodePath.join(work, '目标.txt'), 'utf-8') === '原始内容不要被覆盖'
        && nodeFs.existsSync(nodePath.join(work, '第07张.txt')), JSON.stringify(clash.out?.skipped));
      const clashDry = await run('file.batchRename', { dirPath: work, filter: '第08张.txt', operation: 'replace', prefix: '', suffix: '', find: '第08张', replace: '目标', startNumber: 1, numberPadding: 3, dryRun: true, resultVariable: 'r6' });
      check('试运行同样能预见冲突', (clashDry.out?.skipped?.length || 0) === 1 && clashDry.out?.count === 0, JSON.stringify(clashDry.out?.skipped));
    }


    console.log('\n[45] 元素对象引用 + 网页/元素对象传递（真实执行器 + 元素库 + 引擎）');
    {
      const lib: RpaElement[] = [
        { id: 'el-login', name: '登录按钮', selector: '#login-btn', selectorType: 'css', candidates: [], createdAt: 'x' },
        { id: 'el-user', name: '用户名框', selector: 'input[name=user]', selectorType: 'css', candidates: [], createdAt: 'x' },
      ];
      // 取元素的字段（不含 selectorType 这类「选择器类型」、也不含 selectorIndex 这类「第几个」）
      // 「取元素」的属性：名字带 selector 的字段都要能选元素对象；
      // 例外：frameSelector 是「元素在哪个 iframe 里」的字符串提示，不是元素本身
      const elementProps = (t: string) => (getActivityByType(t) || { properties: [] }).properties
        .filter(p => /selector/i.test(p.name) && !/Type$/i.test(p.name) && !/Index$/i.test(p.name) && !/^frameSelector$/i.test(p.name));

      // 1) 解析规则（唯一实现处 element-ref）
      const ref = resolveSelectorRef({ elementId: 'el-login', selector: '#old', selectorType: 'css' }, 'selector', lib);
      check('元素对象引用优先于本节点里的选择器副本', ref?.selector === '#login-btn' && ref?.element?.name === '登录按钮', JSON.stringify(ref));
      const moved = resolveSelectorRef({ elementId: 'el-login' }, 'selector', [{ ...lib[0], selector: '#login-btn-v2' }]);
      check('元素库重拾更新后引用跟着变', moved?.selector === '#login-btn-v2', JSON.stringify(moved));
      const gone = resolveSelectorRef({ elementId: 'ghost', selector: '#fallback' }, 'selector', lib);
      check('元素被删除时回退到本节点选择器并告警', gone?.selector === '#fallback' && !!gone?.warning, JSON.stringify(gone));
      const objRef = resolveSelectorRef({ selector: { selector: '.row .btn', selectorType: 'xpath', name: '第2个按钮' } }, 'selector', lib);
      check('元素对象变量可直接当选择器用', objRef?.selector === '.row .btn' && objRef?.selectorType === 'xpath', JSON.stringify(objRef));
      const dangling = resolveSelectorRef({ selector: '{{el}}' }, 'selector', lib);
      check('元素变量没取到值时明确告警而不是当选择器', !dangling?.selector && !!dangling?.warning, JSON.stringify(dangling));
      const pageOk = applyElementRefs({ pageId: { pageId: 'p9', title: 'T' } }, lib);
      check('网页对象变量解析成 pageId', pageOk.config.pageId === 'p9', JSON.stringify(pageOk.config));
      const pageBad = applyElementRefs({ pageId: '{{pg}}', selector: '#a' }, lib);
      check('网页变量没取到值时移除 pageId 并告警', !('pageId' in pageBad.config) && pageBad.warnings.length === 1, JSON.stringify(pageBad));

      // 2) 真实执行器 + 假 IPC：元素对象真的变成并发出去的选择器
      const got: Record<string, any> = {};
      const g: any = globalThis;
      const prevWindow = g.window;
      g.window = {
        electronAPI: {
          browser: {
            click: async (pageId: string, selector: string, clickType: string, selectorType: string) => { got.click = { pageId, selector, selectorType, clickType }; return { success: true, text: '登录' }; },
            type: async (pageId: string, selector: string, text: string, delay: number, selectorType: string) => { got.type = { pageId, selector, selectorType }; return { success: true }; },
            open: async (url: string) => { got.open = url; return { pageId: 'p-open', title: '打开 ' + url, url }; },
            setActive: async (id: string) => { got.active = id; },
            getPages: async () => [{ id: 'p9', url: 'https://a.example', title: 'A页', active: true }],
            getActivePage: async () => ({ pageId: 'p9', url: 'https://a.example' }),
            waitForElement: async (pageId: string, selector: string) => { got.wait = { pageId, selector }; return { found: selector !== '#none' }; },
            extract: async () => ({ success: true, data: ['a', 'b'] }),
          },
        },
      };
      try {
        const c1 = await callExecutor('browser.click', { elementId: 'el-login', clickType: 'click', pageId: '' }, {}, lib);
        check('点击组件真用元素对象的选择器调 IPC', got.click?.selector === '#login-btn', JSON.stringify(got.click));
        check('日志里点名用了哪个元素对象', c1.logs.some(l => l.includes('登录按钮')), JSON.stringify(c1.logs));
        await callExecutor('browser.click', { elementId: 'el-login', clickType: 'click' }, {}, [{ ...lib[0], selector: '#login-v2' }]);
        check('元素库重拾后点击立刻换选择器', got.click?.selector === '#login-v2', JSON.stringify(got.click));
        const del = await callExecutor('browser.click', { elementId: 'ghost', selector: '#fallback', clickType: 'click' }, {}, lib);
        check('元素删除后回退到本节点选择器并告警', got.click?.selector === '#fallback' && del.logs.some(l => l.includes('[warn]')), JSON.stringify({ click: got.click, logs: del.logs }));
        await callExecutor('browser.input', { selector: { elementId: 'el-user', name: '用户名框', selector: 'input[name=user]', selectorType: 'css' }, text: '张三', pageId: { pageId: 'p9', title: 'A页' } }, {}, lib);
        check('元素对象变量当选择器可用', got.type?.selector === 'input[name=user]', JSON.stringify(got.type));
        check('网页对象变量当页面可用', got.type?.pageId === 'p9', JSON.stringify(got.type));

        // 3) 获取网页对象 / 获取元素对象：存变量 → 后续组件接力
        const gp = await callExecutor('browser.getPage', { url: 'https://a.example', variableName: 'pg' }, {}, lib);
        check('获取网页对象存进变量', gp.vars.pg?.pageId === 'p-open' && gp.vars.pg?.url === 'https://a.example', JSON.stringify(gp.vars.pg));
        check('获取网页对象会设为当前网页对象', got.active === 'p-open');
        const gpList = await callExecutor('browser.getPage', { filter: 'A页', index: 1, variableName: 'pg2' }, {}, lib);
        check('不给网址时按关键字挑页面', gpList.vars.pg2?.pageId === 'p9', JSON.stringify(gpList.vars.pg2));
        const gpMiss = await callExecutor('browser.getPage', { filter: '不存在的页面', variableName: 'pg3' }, {}, lib);
        check('找不到页面时明确报错且不存变量', gpMiss.result.success === false && gpMiss.vars.pg3 === undefined && gpMiss.logs.some(l => l.includes('[error]')), JSON.stringify(gpMiss.logs));
        const ge = await callExecutor('browser.getElement', { elementId: 'el-login', variableName: 'el' }, {}, lib);
        check('获取元素对象存进变量（带元素库身份）', ge.vars.el?.selector === '#login-btn' && ge.vars.el?.name === '登录按钮' && ge.vars.el?.elementId === 'el-login', JSON.stringify(ge.vars.el));
        check('获取元素对象报出页面匹配数', ge.vars.el?.matchCount === 2, JSON.stringify(ge.vars.el));
        const geMiss = await callExecutor('browser.getElement', { selector: '#none', variableName: 'el2', timeout: 1 }, {}, lib);
        check('元素找不到时组件报错、不存坏变量', geMiss.result.success === false && geMiss.vars.el2 === undefined, JSON.stringify(geMiss.logs));

        // 4) 引擎级：{{元素对象}} / {{网页对象}} 真的能跨节点传递（走真实的变量解析）
        const engine = new WorkflowEngine();
        engine.load(
          [
            node('start', 'start'),
            node('getp', 'browser.getPage', { url: 'https://a.example', variableName: 'pg' }),
            node('gete', 'browser.getElement', { elementId: 'el-login', variableName: 'el' }),
            node('click', 'browser.click', { selector: '{{el}}', pageId: '{{pg}}', clickType: 'click' }),
            node('end', 'flow.end'),
          ],
          [edge('start', 'getp'), edge('getp', 'gete'), edge('gete', 'click'), edge('click', 'end')],
          [],
          lib,
        );
        const engineLogs: string[] = [];
        got.click = null;
        await engine.run({ onLog: (l, m) => engineLogs.push(`[${l}] ${m}`) });
        check('流程级：{{元素对象}} 与 {{网页对象}} 真能传递', got.click?.selector === '#login-btn' && got.click?.pageId === 'p-open', JSON.stringify(got.click));
        check('运行时变量里能看到元素/网页对象', engine.getRuntimeVars().el?.selector === '#login-btn' && engine.getRuntimeVars().pg?.pageId === 'p-open');
        check('子流程调用也带上了元素库', engineLogs.every(l => !l.includes('暂无执行器')), JSON.stringify(engineLogs.slice(0, 3)));
      } finally {
        g.window = prevWindow;
      }

      // 5) 运行前校验：只引用元素对象（节点里没有选择器文本）也必须放行
      const vRef = validateFlow(
        [
          node('start', 'start'),
          { ...node('el', 'browser.getElement'), data: { label: '获取元素对象', activityType: 'browser.getElement', config: { elementId: 'el-login', variableName: 'el', selector: '' } } },
        ],
        [edge('start', 'el')],
      );
      check('只引用元素对象的节点不被误报「必填参数为空」', !vRef.errors.some(e => e.includes('必填参数')), JSON.stringify(vRef.errors));
      const vEmpty = validateFlow(
        [node('start', 'start'), node('el', 'browser.getElement', { selector: '', variableName: 'el' })],
        [edge('start', 'el')],
      );
      check('真的没选元素时仍然报缺参', vEmpty.errors.some(e => e.includes('必填参数')), JSON.stringify(vEmpty.errors));

      // 6) 面板/定义守卫：所有取元素的组件都能选元素对象
      const elementActivities = allActivities.filter(a => elementProps(a.type).length > 0);
      const legacy = elementActivities.filter(a => elementProps(a.type).some(p => p.type !== 'element'));
      check('所有取元素的组件都是 element 属性（面板可选元素对象）', legacy.length === 0, legacy.map(a => a.type).join(','));
      check('新增「获取网页对象」「获取元素对象」在组件库里', !!getActivityByType('browser.getPage') && !!getActivityByType('browser.getElement'));
      check('两个新组件都声明了存变量的输出', (getActivityByType('browser.getElement')?.properties.some(p => p.name === 'variableName')) === true);
    }

    console.log('\n[46] 桌面版内拾取器：注入脚本真能跑起来并回报定位器');
    {
      // 曾经注入的是「(fn.toString()); window.__x = __x」——具名函数表达式不会创建标识符，
      // 直接抛 ReferenceError（表现为点「桌内拾取」立刻 Script failed to execute）。
      // 这里在最小 DOM 桩里真的把注入脚本跑一遍，并用合成事件走完一次拾取。
      const script = buildPickInjectionScript();
      let syntaxErr = '';
      try { new Function(script); } catch (e: any) { syntaxErr = e.message; }
      check('注入脚本语法可编译', !syntaxErr, syntaxErr);

      const listeners: Record<string, Function[]> = {};
      const fakeWin: any = {
        addEventListener: (t: string, fn: Function) => { (listeners[t] = listeners[t] || []).push(fn); },
        removeEventListener: () => { /* ignore */ },
      };
      const overlay = { style: {}, setAttribute: () => {}, remove: () => {} };
      const el: any = {
        nodeType: 1, tagName: 'BUTTON', id: 'login-btn', className: '',
        classList: { length: 0 }, textContent: '登录',
        getAttribute: () => null, hasAttribute: () => false, getAttributeNames: () => [],
        parentElement: null, children: [],
        getBoundingClientRect: () => ({ left: 1, top: 2, width: 30, height: 20 }),
      };
      const doc: any = {
        body: { appendChild: () => {}, innerHTML: '' },
        documentElement: el,
        createElement: () => overlay,
        querySelector: () => null,
        querySelectorAll: () => [],
        evaluate: () => ({ numberValue: 0 }),
      };
      el.ownerDocument = doc;
      const runner = new Function('window', 'document', 'XPathResult', 'setTimeout', `return eval(${JSON.stringify(script)});`);
      let injected: any = null;
      let injectErr = '';
      try {
        injected = runner(fakeWin, doc, { NUMBER_TYPE: 7 }, () => 0);
      } catch (e: any) { injectErr = e.message; }
      check('注入脚本不抛异常（旧写法会抛 ReferenceError）', !injectErr, injectErr);
      check('注入后 window 上有智能定位器', typeof fakeWin.__rpaSmartLocators === 'function');
      check('注入后拾取器已激活', fakeWin.__rpaPickerActive === true);

      const fire = (type: string) => (listeners[type] || []).forEach((fn) => fn({ target: el, preventDefault: () => {}, stopPropagation: () => {} }));
      fire('mouseover');
      fire('click');
      const info: any = await Promise.resolve(injected);
      check('真点一下能拿到拾取结果（含定位器）', !!info?.best?.selector, JSON.stringify(info && info.best));
      check('定位器指向被点的那个元素', String(info?.best?.selector || '').includes('login-btn'), JSON.stringify(info?.best));
      check('候选定位器不止一个策略', (info?.candidates?.length || 0) >= 2, String(info?.candidates?.length));
      check('拾取结束后拾取器自动清理（不残留激活状态）', fakeWin.__rpaPickerActive === false);
    }

  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }

  console.log('\n[47] 一键安装的真实前提：「已移除」阻止记录 + 非商店插件被禁止启用');
  {
    const EXT_ID = 'fkbmcflmpmibhkelcmfenidfcfljfceh';
    const home = await fsp.mkdtemp(path.join(os.tmpdir(), 'free-rpa-ext-'));
    try {
      const profDir = path.join(home, 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Default');
      await fsp.mkdir(profDir, { recursive: true });
      // 用户机器上的真实状态：装过又被移除，ID 进了 external_uninstalls，并留下幽灵记录
      await fsp.writeFile(path.join(profDir, 'Preferences'), JSON.stringify({
        extensions: { external_uninstalls: [EXT_ID, 'someone-elses-extension'], settings: {} },
        updateclientdata: { apps: { [EXT_ID]: { dlrc: 7201, installdate: 7198 } } },
      }), 'utf-8');

      const blocked = isUninstallBlocked('chrome', EXT_ID, home);
      check('认得出「已移除」阻止记录（就是它让重装永远不出现）', blocked.blocked && blocked.profiles.includes('Default'), JSON.stringify(blocked));
      const st0 = readDefaultProfileState('chrome', EXT_ID, home);
      check('认得出「装过又被移除」', st0.installed === false && st0.removedAfterInstall === true,
        JSON.stringify({ installed: st0.installed, ghost: st0.removedAfterInstall }));

      const cleared = clearExternalUninstallBlock('chrome', EXT_ID, home);
      check('清除阻止记录只清自己那条', cleared === 1, String(cleared));
      check('清除后不再被挡住', isUninstallBlocked('chrome', EXT_ID, home).blocked === false);
      const left = JSON.parse(await fsp.readFile(path.join(profDir, 'Preferences'), 'utf-8'));
      check('别人的记录原样保留（不误伤）', JSON.stringify(left.extensions.external_uninstalls) === JSON.stringify(['someone-elses-extension']),
        JSON.stringify(left.extensions.external_uninstalls));

      // 装上之后浏览器给出的真实状态：suspiciousInstall(256) —— 开关是置灰的，不能说「去点一次启用」
      await fsp.writeFile(path.join(profDir, 'Secure Preferences'), JSON.stringify({
        extensions: { settings: { [EXT_ID]: { path: `${EXT_ID}\\1.2.3_0`, location: 3, disable_reasons: [256], state: 0 } } },
      }), 'utf-8');
      const st1 = readDefaultProfileState('chrome', EXT_ID, home);
      check('读到浏览器里的真实停用状态', st1.installed === true && st1.enabled === false, JSON.stringify(st1));
      check('识别出「被浏览器锁死、开关点不动」', isOffStoreBlocked(st1.disableReasons) === true, JSON.stringify(st1.disableReasons));
      const reasonText = describeDisableReasons(st1.disableReasons);
      check('提示不再让用户去点一个置灰的开关', reasonText.length > 0 && !/点一次|点开关/.test(reasonText), reasonText);
    } finally {
      await fsp.rm(home, { recursive: true, force: true }).catch(() => {});
    }
  }

  console.log('\n[48] 吃「页面」的组件都用网页对象字段（影刀式：对象下拉而不是手输）');
  {
    const pageProps = allActivities.flatMap(a => a.properties.filter(p => p.name === 'pageId'));
    const types = [...new Set(pageProps.map(p => p.type))].join(',');
    check('网页字段都是 page 类型', pageProps.length >= 15 && pageProps.every(p => p.type === 'page'), `${pageProps.length} 个，类型=${types}`);
  }

  console.log('\n[49] 网页对象真的传给后面的组件（获取网页对象 → 点击元素）');
  {
    // 关键：让主进程的「当前网页对象」是**另一个页**（模拟用户自己切了标签/别的流程页），
    // 这样才能区分「网页对象真的传下去了」和「靠全局当前页蒙对的」。
    const g: any = globalThis;
    const prevWindow = g.window;
    const opened = { url: '' };
    const clicks: { pageId: string; selector: string }[] = [];
    const pageList = [
      { id: 'p_own', title: '本次流程打开的页', url: 'https://own/' },
      { id: 'p_other', title: '用户自己切到的页', url: 'https://other/' },
    ];
    g.window = {
      electronAPI: {
        browser: {
          open: async (url: string) => { opened.url = url; return { pageId: 'p_own', title: '本次流程打开的页', url }; },
          getPages: async () => pageList,
          getActivePage: async () => ({ pageId: 'p_other', title: '用户自己切到的页', url: 'https://other/' }),
          setActive: async () => {},
          click: async (pageId: string, selector: string) => { clicks.push({ pageId, selector }); return { success: true, text: 'ok' }; },
          waitForElement: async () => ({ found: true }),
        },
      },
    };
    const startNode = { id: 'start', type: 'startEnd', position: { x: 0, y: 0 }, data: { label: '开始', activityType: 'start' } } as Node;
    const runFlow = async (nodes: Node[], edges: Edge[]) => {
      const engine = new WorkflowEngine();
      engine.load(nodes, edges, [], []);
      const logs: string[] = [];
      await engine.run({ onLog: (l, m) => logs.push(`[${l}] ${m}`) });
      return { logs, engine, last: () => clicks[clicks.length - 1] };
    };
    try {
      // 1) 获取网页对象 → 点击元素（页面留空）：必须用本次流程拿到的对象
      const r1 = await runFlow(
        [startNode, node('getp', 'browser.getPage', { url: 'https://own/', variableName: 'pg' }), node('click', 'browser.click', { selector: '#login' })],
        [edge('start', 'getp'), edge('getp', 'click')],
      );
      check('页面留空时用「本次流程获取的网页对象」，而不是主进程当前页', r1.last()?.pageId === 'p_own', JSON.stringify(r1.last()));
      check('引擎持有本次流程的网页对象', r1.engine.getRunPageObject()?.pageId === 'p_own', JSON.stringify(r1.engine.getRunPageObject()));
      check('日志点名这次用的是哪个网页对象', r1.logs.some(l => l.includes('本次流程获取的网页对象') && l.includes('p_own')), JSON.stringify(r1.logs.filter(l => l.includes('网页对象'))));

      // 2) 新一次执行不得沿用上一次的网页对象（回归：模块级 activePageId 跨轮泄漏）
      const r2 = await runFlow([startNode, node('click2', 'browser.click', { selector: '#login' })], [edge('start', 'click2')]);
      check('新一次执行不沿用上次的网页对象（回落到当前网页对象）', r2.last()?.pageId === 'p_other', JSON.stringify(r2.last()));

      // 3) 显式绑定优先于「本次流程对象」
      const r3 = await runFlow(
        [startNode, node('getp', 'browser.getPage', { url: 'https://own/', variableName: 'pg' }), node('click3', 'browser.click', { selector: '#login', pageId: 'p_other' })],
        [edge('start', 'getp'), edge('getp', 'click3')],
      );
      check('「页面」显式绑定优先于自动', r3.last()?.pageId === 'p_other', JSON.stringify(r3.last()));

      // 4) 绑定的页面已经关闭：明说，不许默默操作别的页
      const r4 = await runFlow([startNode, node('click4', 'browser.click', { selector: '#login', pageId: 'page_dead' })], [edge('start', 'click4')]);
      check('绑定的页面已关闭时明确报错', r4.logs.some(l => l.includes('[error]') && l.includes('已关闭')), JSON.stringify(r4.logs.filter(l => l.includes('网页对象'))));
      check('不静默改用别的页面', r4.last()?.pageId === 'page_dead', JSON.stringify(r4.last()));

      // 5) 「设为当前网页对象」关掉时只存变量，不改后续默认页面
      const r5 = await runFlow(
        [startNode, node('getp5', 'browser.getPage', { url: 'https://own/', variableName: 'pg5', setActive: false }), node('click5', 'browser.click', { selector: '#login' })],
        [edge('start', 'getp5'), edge('getp5', 'click5')],
      );
      check('setActive=false 时后续节点仍用当前网页对象', r5.last()?.pageId === 'p_other' && r5.engine.getRunPageObject() === null, JSON.stringify(r5.last()));
    } finally {
      g.window = prevWindow;
    }
  }

  console.log('\n[50] 相似元素组（列表）：元素对象 + 「第几个」');
  {
    const listEl: RpaElement = {
      id: 'el-list', name: '列表项', selector: '#list > li', selectorType: 'css',
      candidates: [], similar: true, similarCount: 5, createdAt: 'x',
    };
    const plainEl: RpaElement = {
      id: 'el-one', name: '登录按钮', selector: '#login', selectorType: 'css', candidates: [], createdAt: 'x',
    };

    // 1) 解析：相似组默认第 1 个；组件里写「第几个」就按它来
    const g1 = resolveSelectorRef({ elementId: 'el-list' }, 'selector', [listEl, plainEl]);
    check('相似元素组引用默认取第 1 个', g1?.similar === true && g1?.index === 1, JSON.stringify(g1));
    const g2 = resolveSelectorRef({ elementId: 'el-list', selectorIndex: '3' }, 'selector', [listEl, plainEl]);
    check('组件里写「第几个」=3 时解析成第 3 个', g2?.index === 3, JSON.stringify(g2));
    const g3 = resolveSelectorRef({ elementId: 'el-list', selectorIndex: '  ' }, 'selector', [listEl, plainEl]);
    check('「第几个」留空时回退到第 1 个', g3?.index === 1, JSON.stringify(g3));
    const g4 = resolveSelectorRef({ elementId: 'el-list', selectorIndex: '0' }, 'selector', [listEl, plainEl]);
    check('「第几个」写 0/负数不越界（回第 1 个）', g4?.index === 1, JSON.stringify(g4));
    const g5 = resolveSelectorRef({ selector: { selector: '#list > li', selectorType: 'css', similar: true, index: 4 } }, 'selector', []);
    check('元素对象变量（{{元素变量}}）也能带组序号', g5?.similar === true && g5?.index === 4, JSON.stringify(g5));
    const g6 = resolveSelectorRef({ elementId: 'el-one' }, 'selector', [listEl, plainEl]);
    check('普通元素不带序号（保持原行为）', !g6?.similar && g6?.index === undefined, JSON.stringify(g6));

    // 2) 统一解析：序号真的写进给执行器读的配置
    const ap = applyElementRefs({ elementId: 'el-list', selectorIndex: '{{i}}', pageId: '' }, [listEl, plainEl]);
    check('applyElementRefs 写出 selectorIndex 给执行器', Number(ap.config.selectorIndex) >= 1, JSON.stringify(ap.config));
    const apOne = applyElementRefs({ elementId: 'el-one' }, [listEl, plainEl]);
    check('普通元素不写死 selectorIndex（不污染配置）', apOne.config.selectorIndex === undefined, JSON.stringify(apOne.config));
    check('日志里点名第几个', applyElementRefs({ elementId: 'el-list', selectorIndex: '2' }, [listEl, plainEl]).notices.some(n => n.includes('第 2 个')), JSON.stringify(applyElementRefs({ elementId: 'el-list', selectorIndex: '2' }, [listEl, plainEl]).notices));

    // 3) 真执行器 + 假 IPC：序号真的传到主进程（点击/提取/等待/拖拽/上传）
    const g: any = globalThis;
    const prevWindow = g.window;
    const got: Record<string, any> = {};
    g.window = {
      electronAPI: {
        browser: {
          click: async (pageId: string, selector: string, clickType: string, selectorType: string, index: number) => { got.click = { selector, index }; return { success: true, text: 'ok' }; },
          selectOption: async (pageId: string, selector: string, selectBy: string, value: string, selectorType: string, index: number) => { got.select = { selector, selectBy, value, index }; return { success: true, selectedText: value }; },
          extract: async (pageId: string, selector: string, attribute: string, selectorType: string, extractAll: boolean, index: number) => { got.extract = { selector, extractAll, index }; return { success: true, data: 'x' }; },
          waitForElement: async (pageId: string, selector: string, timeout: number, selectorType: string, waitType: string, index: number) => { got.wait = { selector, index }; return { found: true }; },
          hover: async (pageId: string, selector: string, selectorType: string, index: number) => { got.hover = { selector, index }; return { success: true }; },
          upload: async (pageId: string, selector: string, filePaths: string, selectorType: string, index: number) => { got.upload = { selector, index }; return { success: true, count: 1 }; },
          drag: async (pageId: string, source: string, target: string, selectorType: string, sourceIndex: number, targetIndex: number) => { got.drag = { source, target, sourceIndex, targetIndex }; return { success: true }; },
          getActivePage: async () => ({ pageId: 'p1', title: 'T' }),
        },
      },
    };
    try {
      await callExecutor('browser.click', { elementId: 'el-list', selectorIndex: '2', clickType: 'click' }, {}, [listEl, plainEl]);
      check('点击：相似元素组第 2 个传到 IPC', got.click?.index === 2 && got.click?.selector === '#list > li', JSON.stringify(got.click));
      await callExecutor('browser.extract', { elementId: 'el-list', selectorIndex: '5', attribute: 'text' }, {}, [listEl, plainEl]);
      check('提取：第 5 个传到 IPC', got.extract?.index === 5 && got.extract?.extractAll === false, JSON.stringify(got.extract));
      await callExecutor('browser.waitElement', { elementId: 'el-list', selectorIndex: '4', timeout: 1 }, {}, [listEl, plainEl]);
      check('等待元素：第 4 个传到 IPC', got.wait?.index === 4, JSON.stringify(got.wait));
      await callExecutor('browser.hover', { elementId: 'el-list', selectorIndex: '3' }, {}, [listEl, plainEl]);
      check('悬停：第 3 个传到 IPC', got.hover?.index === 3, JSON.stringify(got.hover));
      await callExecutor('browser.uploadFile', { elementId: 'el-list', selectorIndex: '2', filePaths: 'C:/tmp/a.txt' }, {}, [listEl, plainEl]);
      check('上传：第 2 个传到 IPC', got.upload?.index === 2, JSON.stringify(got.upload));
      await callExecutor('browser.drag', { sourceSelectorId: 'el-list', targetSelectorId: 'el-one', sourceSelectorIndex: '2' }, {}, [listEl, plainEl]);
      check('拖拽：源第 2 个 / 目标留空=第 1 个传到 IPC', got.drag?.sourceIndex === 2 && got.drag?.targetIndex === 1, JSON.stringify(got.drag));
      await callExecutor('browser.select', { elementId: 'el-list', selectorIndex: '3', value: 'B', selectBy: 'text' }, {}, [listEl, plainEl]);
      check('下拉框：元素查找与选中都交给主进程（序号一并传）', got.select?.index === 3 && got.select?.selectBy === 'text' && got.select?.value === 'B', JSON.stringify(got.select));
    } finally {
      g.window = prevWindow;
    }

    // 4) 所有吃元素的组件都支持「第几个」（影刀式：列表能力是统一的，不是某一个组件的特权）
    const withIndex = allActivities.filter(a => a.properties.some(p => /selector/i.test(p.name) && !/Type$/i.test(p.name) && !/Index$/i.test(p.name)));
    const missingIndex = withIndex.filter(a => !a.properties.some(p => /Index$/i.test(p.name)));
    check('每个吃元素的组件都声明了「第几个」字段', missingIndex.length === 0, missingIndex.map(a => a.type).join(','));
    check('拖拽组件源/目标各有自己的「第几个」', (getActivityByType('browser.drag')?.properties || []).filter(p => /Index$/i.test(p.name)).length === 2);

    // 5) 「第几个」只能有一个语义（1 起）：渲染端与主进程的解析必须逐值一致，
    //    否则「填 3 点到第 4 个」会在两个进程之间再次分叉
    const samples: any[] = [undefined, null, '', 0, -1, '0', 1, '1', 3, '3', '{{i}}', 2.7, NaN, Infinity];
    const diff = samples.filter(s => resolveElementIndex(s) !== nth1(s));
    check('渲染端与主进程的「第几个」解析逐值一致', diff.length === 0, JSON.stringify(diff.map(s => [s, resolveElementIndex(s), nth1(s)])));
    check('「第几个」默认第 1 个（0/空/非法都回第 1 个）', samples.every(s => nth1(s) >= 1));

    // 6) 注入脚本按 1 起接收，且不再自己在脚本里做下标算术（off-by-one 的源头）
    const t3 = buildTypeScript('#list > li', 'css', 'x', true, 3);
    check('输入脚本：序号原样传进页面', t3.includes('__rpaFind("#list > li", "css", 3)'), (t3.match(/__rpaFind\([^)]*\)/) || [''])[0]);
    const e3 = buildExtractScript('#list > li', 'css', 'text', false, 3);
    check('提取脚本：序号原样传进页面（不再 list[idx] 直接取）', e3.includes('__rpaFind(sel, type, 3)') && !/__rpaFindAll\(sel, type\)\[3\]/.test(e3), (e3.match(/__rpaFind\(sel[^;]*/) || [''])[0]);
    check('提取脚本：取不到时说清楚「实际匹配几个」', e3.includes('__rpaMiss(sel, type)'));
    const eAll = buildExtractScript('.t', 'xpath', 'html', true, 1);
    check('提取全部改走 __rpaFindAll（xpath/文本选择器也能提取全部）', eAll.includes('window.__rpaFindAll(sel, type).map') && !eAll.includes('[...document.querySelectorAll(sel)]'));
    check('等待/截元素脚本同样是 1 起', buildWaitStateScript('#list > li', 'css', 2).includes(', 2)') && buildElementRectScript('#list > li', 4).includes('\'css\', 4)'));
  }

  console.log('\n[51] 列表循环：相似元素组 → For 循环（次数=实际数量，「第几个」={{i + 1}}）');
  {
    const loopsEl: RpaElement = {
      id: 'el-loop', name: '列表项组', selector: '#list > li', selectorType: 'css',
      candidates: [], similar: true, similarCount: 4, createdAt: 'x',
    };
    const baseNode = (id: string, type: string, config: Record<string, any>, label: string) => ({
      id, type: 'base', position: { x: 400, y: 100 }, data: { label, activityType: type, config, outputs: {} },
    });

    // 1) 插入工具：真的在流程 store 上插节点、改连线、改「第几个」
    useWorkflowStore.setState({
      nodes: [
        baseNode('start', 'start', {}, '开始'),
        baseNode('get', 'browser.getElement', { elementId: 'el-loop', selector: '#list > li', variableName: 'el' }, '获取元素对象'),
        baseNode('click', 'browser.click', { elementId: 'el-loop', selector: '#list > li', clickType: 'click' }, '点击元素'),
      ] as any,
      edges: [edge('start', 'get'), edge('get', 'click')] as any,
      elements: [loopsEl] as any,
    });
    const ins = insertListLoop('click');
    check('插入列表循环成功', ins.ok, ins.reason || '');
    const after = useWorkflowStore.getState();
    const forNode = after.nodes.find(n => (n.data as any)?.activityType === 'flow.for');
    check('画布上多了一个 For 循环节点', !!forNode, JSON.stringify(after.nodes.map(n => n.id)));
    check('循环次数用元素对象在页面上的实际数量', (forNode?.data as any)?.config?.count === '{{el.matchCount}}', JSON.stringify((forNode?.data as any)?.config));
    check('循环变量与「第几个」对得上（{{i + 1}}）', (after.nodes.find(n => n.id === 'click')?.data as any)?.config?.selectorIndex === '{{i + 1}}', JSON.stringify((after.nodes.find(n => n.id === 'click')?.data as any)?.config));
    check('连线：前驱改指 For', after.edges.some(e => e.source === 'get' && e.target === forNode!.id) && !after.edges.some(e => e.source === 'get' && e.target === 'click'), JSON.stringify(after.edges));
    check('连线：For 的「循环体」出口接本节点', after.edges.some(e => e.source === forNode!.id && e.target === 'click' && e.sourceHandle === 'loop'));
    const oneEl: RpaElement = { ...loopsEl, id: 'el-one', name: '单元素', similar: false };
    useWorkflowStore.setState({ elements: [oneEl] as any });
    const refused = insertListLoop('click');
    check('普通元素对象拒绝插入列表循环（不静默套循环）', refused.ok === false && !!refused.reason, JSON.stringify(refused));

    // 2) 真跑一遍：真引擎 + 真执行器 + 假浏览器，断言真的按 1..N 逐个操作
    useWorkflowStore.setState({ elements: [loopsEl] as any });
    const g: any = globalThis;
    const prevWindow = g.window;
    const clickedIdx: number[] = [];
    g.window = {
      electronAPI: {
        browser: {
          getPages: async () => [{ id: 'p1', url: 'https://a.example', title: 'A', kind: 'internal', active: true }],
          getActivePage: async () => ({ pageId: 'p1', url: 'https://a.example', title: 'A', kind: 'internal' }),
          waitForElement: async () => ({ found: true }),
          extract: async () => ({ success: true, data: ['甲', '乙', '丙'] }),
          click: async (_p: string, _s: string, _t: string, _y: string, index: number) => { clickedIdx.push(index); return { success: true, text: `第${index}` }; },
        },
      },
    };
    try {
      const r = await runEngine(
        [node('start', 'start'),
         node('get', 'browser.getElement', { elementId: 'el-loop', selector: '#list > li', variableName: 'el' }),
         node('loop', 'flow.for', { count: '{{el.matchCount}}', variable: 'i' }),
         node('click', 'browser.click', { elementId: 'el-loop', selector: '#list > li', selectorIndex: '{{i + 1}}' })],
        [edge('start', 'get'), edge('get', 'loop'), edge('loop', 'click', 'loop')],
        {},
        [loopsEl],
      );
      check('循环次数真的取自页面实际数量（日志里 3 次）', r.logs.some(l => l.includes('循环开始: 3次')), r.logs.filter(l => l.includes('循环')).join(' | ').slice(0, 120));
      check('列表循环跑了 3 次（3 项都点）', clickedIdx.length === 3, JSON.stringify(clickedIdx));
      check('每次点的就是第 1 / 2 / 3 项（不是 2/3/4）', JSON.stringify(clickedIdx) === JSON.stringify([1, 2, 3]), JSON.stringify(clickedIdx));
      check('获取元素对象把组大小写进日志（逐项循环的依据）', r.logs.some(l => l.includes('相似元素组共 3 个')), r.logs.filter(l => l.includes('相似元素组')).join(' | ').slice(0, 120));
    } finally {
      g.window = prevWindow;
    }

    // 3) 循环变量仍是 0 起（不改变既有 For 语义）：{{i}} 就是 0,1,2…
    check('For 循环变量保持 0 起（既有流程不受影响）', resolveExpression('{{i + 1}}', { i: 0 }) === 1 && resolveExpression('{{i}}', { i: 0 }) === 0, String(resolveExpression('{{i + 1}}', { i: 0 })));
  }

  console.log('\n[52] 对话框组件：输入 / 选择 / 自定义表单（宿主队列 + 类型归一化）');
  {
    // 1) 「字段定义」解析：错误逐行报出来，不静默丢字段
    const spec = parseFormFields([
      '# 注释行',
      '用户名|text||是',
      '密码|password',
      '数量|number|3',
      '性别|select||男,女',
      '同意条款|checkbox|true',
      '备注|textarea',
    ].join('\n'));
    check('字段定义：6 种类型都能解析', spec.errors.length === 0 && spec.fields.length === 6, JSON.stringify(spec.errors));
    check('字段定义：下拉的选项与默认值（取第一个）', spec.fields[3].options.join('/') === '男/女' && spec.fields[3].defaultValue === '男', JSON.stringify(spec.fields[3]));
    check('字段定义：必填标记', spec.fields[0].required === true && spec.fields[1].required === false);
    check('字段定义：只写标签时按单行文本', parseFormFields('昵称').fields[0].type === 'text');
    const bad = parseFormFields('用户名|text\n用户名|text\n年龄|xxx\n城市|select');
    check('字段定义：重复名/未知类型/下拉无选项都逐行报错（好的那行仍然保留）', bad.errors.length === 3 && bad.fields.length === 1, JSON.stringify(bad.errors));
    check('字段定义：非下拉字段的必填写在第 4 列', parseFormFields('手机号|text||是').fields[0].required === true);
    check('字段定义：空定义给出可照抄的例子', parseFormFields('').errors[0].includes('用户名|text'), JSON.stringify(parseFormFields('').errors));

    // 2) 值的类型归一化：数字真的是 number、勾选真的是 boolean
    const init = initialFieldValues(spec.fields);
    check('初始值：复选框=true、数字=3、文本是字符串', init['同意条款'] === true && init['数量'] === 3 && init['密码'] === '', JSON.stringify(init));
    const coerced = coerceFieldValues(spec.fields, { 用户名: '张三', 密码: '', 数量: '7', 性别: '女', 同意条款: '是', 备注: 'ok' });
    check('归一化：数字变 number、勾选接受「是」', coerced['数量'] === 7 && coerced['同意条款'] === true && coerced['备注'] === 'ok', JSON.stringify(coerced));
    check('归一化：数字留空变 null（不是 NaN）', coerceFieldValues(spec.fields, { 数量: '' })['数量'] === null);

    // 3) 选项文本：一行一个 / 逗号 / JSON 数组 / {{列表变量}} 求值后的数组
    check('选项：一行一个', parseDialogOptions('甲\n乙').join('/') === '甲/乙');
    check('选项：中英文逗号都行', parseDialogOptions('甲，乙,丙').join('/') === '甲/乙/丙');
    check('选项：JSON 数组文本', parseDialogOptions('["甲","乙"]').join('/') === '甲/乙');
    check('选项：列表变量传进来直接当数组用', parseDialogOptions(['甲', '乙']).join('/') === '甲/乙');
    check('选项：空白不产生空选项', parseDialogOptions('甲, ,\n乙').join('/') === '甲/乙', JSON.stringify(parseDialogOptions('甲, ,\n乙')));

    // 4) 没有界面时：立刻按「取消」收场，绝不挂住流程
    const noHost = await callExecutor('dialog.input', { title: '请输入', inputType: 'text', required: true, resultVariable: 'answer' });
    check('无界面：输入对话框立即取消并置空变量', noHost.result.confirmed === false && noHost.vars.answer === '', JSON.stringify(noHost.vars));
    check('无界面：日志说清原因（不是静默跳过）', noHost.logs.some(l => l.includes('需要界面')), JSON.stringify(noHost.logs));
    const noHostForm = await callExecutor('dialog.form', { fields: '用户名|text', resultVariable: 'f' });
    check('无界面：自定义对话框返回 values=null', noHostForm.result.confirmed === false && noHostForm.result.values === null, JSON.stringify(noHostForm.result));
    const badSpec = await callExecutor('dialog.form', { fields: '年龄|xxx', resultVariable: 'f2' });
    check('字段定义写错：明确报错而不是弹一个空表单', badSpec.result.confirmed === false && badSpec.logs.some(l => l.includes('字段定义有问题')), JSON.stringify(badSpec.logs));

    // 5) 有宿主时：请求真的进队列、用户输入真的回到流程变量
    setDialogHostMounted(true);
    const pendingInput = callExecutor('dialog.input', { title: '请输入姓名', resultVariable: 'name', required: false });
    const req1 = getActiveDialog();
    check('有界面：请求进入宿主队列', !!req1 && req1.kind === 'input' && req1.title === '请输入姓名', String(req1?.kind));
    settleDialog(req1!.id, { ok: true, value: '李四', values: null });
    const r1 = await pendingInput;
    check('有界面：用户输入回到流程变量', r1.vars.name === '李四' && r1.result.confirmed === true, JSON.stringify(r1.vars));

    const pendingSelect = callExecutor('dialog.select', { title: '选一个', options: '甲\n乙', multiple: true, resultVariable: 'pick' });
    const req2 = getActiveDialog();
    check('有界面：多选请求带着选项与多选标记', req2?.kind === 'select' && req2?.multiple === true && (req2?.options || []).join('/') === '甲/乙', JSON.stringify(req2?.options));
    settleDialog(req2!.id, { ok: true, value: ['甲', '乙'], values: null });
    const r2 = await pendingSelect;
    check('有界面：多选结果是数组', Array.isArray(r2.vars.pick) && r2.vars.pick.length === 2, JSON.stringify(r2.vars.pick));

    const pendingForm = callExecutor('dialog.form', { title: '填表', fields: '用户名|text||是\n数量|number|2', resultVariable: 'form' });
    const req3 = getActiveDialog();
    check('有界面：表单请求带着解析好的字段', req3?.kind === 'form' && (req3?.fields || []).length === 2, JSON.stringify(req3?.fields));
    settleDialog(req3!.id, { ok: true, value: undefined, values: { 用户名: '王五', 数量: 9 } });
    const r3 = await pendingForm;
    check('有界面：表单结果存成对象（可用 {{form.用户名}} 取值）', r3.vars.form?.用户名 === '王五' && r3.vars.form?.数量 === 9, JSON.stringify(r3.vars.form));
    check('有界面：队列已清空', getActiveDialog() === null);

    // 迟到的 settle 不许结掉别的弹窗（关闭后重放/双击确定都不会串台）
    const pendingLate = callExecutor('dialog.input', { title: '第二个', resultVariable: 'x' });
    const req4 = getActiveDialog();
    settleDialog('dlg_wrong_id', { ok: true, value: 'NO', values: null });
    check('有界面：非队首的 settle 被忽略', getActiveDialog()?.id === req4?.id, String(getActiveDialog()?.id));
    settleDialog(req4!.id, { ok: false, value: '', values: null });
    const r4 = await pendingLate;
    check('有界面：取消时 confirmed=false 且变量置空', r4.result.confirmed === false && r4.vars.x === '', JSON.stringify(r4.vars));
    setDialogHostMounted(false);

    for (const t of ['dialog.input', 'dialog.select', 'dialog.form']) {
      check(`组件目录里有 ${t}（面板可拖）`, !!getActivityByType(t), t);
    }
  }

  console.log('\n[53] 机器人：robot.json 解析 / 便携导出 / 运行器通道');
  {
    const flow = { name: '登录机器人', nodes: [node('start', 'start')], edges: [], variables: [], elements: [] };
    const wrapped = JSON.stringify({ format: 'free-rpa-robot', version: 1, name: '登录机器人', exportedAt: 'x', workflow: flow });
    const a = normalizeRobotBundle(wrapped);
    check('导出的 robot.json 解析出名字与流程', a.name === '登录机器人' && a.workflow.nodes.length === 1, a.name);
    check('直接喂编辑器保存的流程文件也能跑（兼容）', normalizeRobotBundle(JSON.stringify(flow)).workflow.nodes.length === 1);
    let err = '';
    try { normalizeRobotBundle('{bad'); } catch (e: any) { err = e.message; }
    check('非法 JSON 给出可读错误', err.includes('不是合法的 JSON'), err);
    let err2 = '';
    try { normalizeRobotBundle('{"a":1}'); } catch (e: any) { err2 = e.message; }
    check('缺节点时明确报错', err2.includes('没有流程节点'), err2);

    const exeDir = path.join(os.tmpdir(), 'free-rpa-exe-dir');
    const robotJsonExists = (p: string) => p === path.join(exeDir, 'robot.json');
    check('--run-robot <文件> = 机器人模式（跑完自动退出）', resolveRobotFile(['electron.exe', '--run-robot', 'C:/x/r.json'], exeDir, robotJsonExists)?.autoClose === true);
    check('exe 同级有 robot.json = 机器人模式（留着窗口看结果）', resolveRobotFile(['electron.exe'], exeDir, robotJsonExists)?.file === path.join(exeDir, 'robot.json'));
    check('两者都没有 = 普通编辑器模式', resolveRobotFile(['electron.exe'], exeDir, () => false) === null);
    check('机器人名过滤非法字符 / 空名兜底', safeRobotName('a/b:c*?') === 'a_b_c__' && safeRobotName('   ') === '我的机器人', safeRobotName('a/b:c*?'));

    // 便携导出：真目录、真文件、真硬链接，再读回来验证
    const src = path.join(os.tmpdir(), 'free-rpa-export-src');
    const parent = path.join(os.tmpdir(), 'free-rpa-export-out');
    await fsp.rm(src, { recursive: true, force: true });
    await fsp.rm(parent, { recursive: true, force: true });
    fs.mkdirSync(path.join(src, 'resources'), { recursive: true });
    fs.mkdirSync(path.join(src, 'locales'), { recursive: true });
    fs.writeFileSync(path.join(src, 'Free-RPA.exe'), 'FAKE-EXE');
    fs.writeFileSync(path.join(src, 'resources', 'app.asar'), 'FAKE-ASAR');
    fs.writeFileSync(path.join(src, 'locales', 'zh-CN.pak'), 'FAKE-PAK');
    fs.writeFileSync(path.join(src, 'Uninstall Free-RPA.exe'), 'FAKE-UNINSTALL');
    fs.writeFileSync(path.join(src, 'app.asar.bak-20260922'), 'FAKE-BAK');
    fs.writeFileSync(path.join(src, 'robot.log'), 'old log');
    fs.mkdirSync(parent, { recursive: true });
    const exists = (p: string) => fs.existsSync(p);

    const res = buildPortableRobot({ srcDir: src, parentDir: parent, name: '登录机器人', workflow: flow, exeName: 'Free-RPA.exe' });
    check('导出成功并给出 exe 路径', res.ok && exists(res.exePath!), JSON.stringify(res));
    check('exe 按机器人名改名（双击它就跑这条流程）', path.basename(res.exePath!) === '登录机器人.exe', String(res.exePath));
    check('运行环境一起带走（resources / locales）', exists(path.join(res.outDir!, 'resources', 'app.asar')) && exists(path.join(res.outDir!, 'locales', 'zh-CN.pak')));
    check('卸载程序 / 备份 / 旧日志不带走', !exists(path.join(res.outDir!, 'Uninstall Free-RPA.exe')) && !exists(path.join(res.outDir!, 'app.asar.bak-20260922')) && !exists(path.join(res.outDir!, 'robot.log')));
    check('同盘导出用硬链接（不重复占盘）', (res.hardlinked || 0) >= 3, String(res.hardlinked));
    const round = normalizeRobotBundle(fs.readFileSync(path.join(res.outDir!, 'robot.json'), 'utf-8'));
    check('robot.json 里就是这条流程', round.name === '登录机器人' && round.workflow.nodes.length === 1);
    const again = buildPortableRobot({ srcDir: src, parentDir: parent, name: '登录机器人', workflow: flow, exeName: 'Free-RPA.exe' });
    check('同名目录已存在时拒绝（不覆盖用户文件）', again.ok === false && (again.error || '').includes('目标已存在'), JSON.stringify(again));
    const notPacked = buildPortableRobot({ srcDir: path.join(src, 'locales'), parentDir: parent, name: 'x', workflow: flow, exeName: 'Free-RPA.exe' });
    check('开发模式目录不会被当成打包版导出', notPacked.ok === false && (notPacked.error || '').includes('不是打包版程序'), JSON.stringify(notPacked));
    await fsp.rm(src, { recursive: true, force: true });
    await fsp.rm(parent, { recursive: true, force: true });

    // 通道名一致性：主进程注册的和 preload 调用的必须是同一批（否则导出后运行器是哑的）
    const mainSrc = fs.readFileSync(path.join(process.cwd(), 'electron', 'main.ts'), 'utf-8');
    const preloadSrc = fs.readFileSync(path.join(process.cwd(), 'electron', 'preload.ts'), 'utf-8');
    const inMain = new Set([...mainSrc.matchAll(/'runner:([a-z-]+)'/g)].map((m) => m[1]));
    const inPreload = new Set([...preloadSrc.matchAll(/invoke\('runner:([a-z-]+)'/g)].map((m) => m[1]));
    check('runner 通道名主进程与 preload 完全一致', inMain.size >= 3 && [...inMain].sort().join(',') === [...inPreload].sort().join(','), `${[...inMain].join(',')} vs ${[...inPreload].join(',')}`);
    const robotMain = new Set([...mainSrc.matchAll(/'robot:([a-z-]+)'/g)].map((m) => m[1]));
    const robotPreload = new Set([...preloadSrc.matchAll(/invoke\('robot:([a-z-]+)'/g)].map((m) => m[1]));
    check('robot 通道名（导出/定位）也一致', [...robotMain].sort().join(',') === [...robotPreload].sort().join(','), `${[...robotMain].join(',')} vs ${[...robotPreload].join(',')}`);
    check('运行器只有一套协议（旧的 scheduler:get-run 已删除）', !preloadSrc.includes('scheduler:get-run') && !mainSrc.includes('scheduler:get-run'), 'preload 或 main 里还留着旧通道');

    // 运行器「跑什么」的两个来源必须是同一种形状（kind/title/workflowJson），
    // 否则定时任务会在运行器里显示成笼统的「流程」（真机上真踩到过）
    const sourceBlock = /ipcMain\.handle\('runner:source'[\s\S]*?\n\}\);/.exec(mainSrc)?.[0] || '';
    check('定时任务来源被归一化成 {kind,title,workflowJson}', /kind: 'schedule'/.test(sourceBlock) && /title: info\.title/.test(sourceBlock), sourceBlock.replace(/\s+/g, ' ').slice(0, 160));
    const robotSrc = fs.readFileSync(path.join(process.cwd(), 'electron', 'robot-runner.ts'), 'utf-8');
    check('两个来源都带 appVersion（日志与窗口都能看到版本）', (sourceBlock.match(/appVersion/g) || []).length >= 1 && robotSrc.includes('appVersion: app.getVersion()'));
    check('机器人运行会在 robot.log 登记版本与机器人名', robotSrc.includes('startLog') && robotSrc.includes('开始运行'));

    // 定时任务的运行器窗口必须真的显示出来：隐藏窗口里没人能回答弹窗、也点不到「停止」
    const schedSrc = fs.readFileSync(path.join(process.cwd(), 'electron', 'scheduler-manager.ts'), 'utf-8');
    check('定时任务运行窗口会被显示（showInactive）', /ready-to-show/.test(schedSrc) && /showInactive\(\)/.test(schedSrc));
    check('定时任务跑完把结论回发编辑器日志（窗口关了也有痕迹）', /webContents\.send\('workflow-log'/.test(schedSrc));

    // 版本号单一来源：界面不再写死，构建时从 package.json 注入
    const mainLayoutSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'Layout', 'MainLayout.tsx'), 'utf-8');
    const viteSrc = fs.readFileSync(path.join(process.cwd(), 'vite.config.ts'), 'utf-8');
    const pkgVersion = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf-8')).version;
    check('界面里的版本号不再写死（读 APP_LABEL）', mainLayoutSrc.includes('APP_LABEL') && !/Free-RPA v\d/.test(mainLayoutSrc));
    check('主进程发的 workflow-log 在渲染端有人听（否则定时任务结论会丢）', /electronAPI\?\.onLog/.test(mainLayoutSrc) && /webContents\.send\('workflow-log'/.test(schedSrc));
    // 同类问题巡检：主进程发的事件，渲染端至少得有人听（否则就是条死通道）
    const previewSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'BrowserPreview', 'BrowserPreview.tsx'), 'utf-8');
    check('browser:title-changed 在渲染端有人听（否则标题栏停在旧标题）', /onTitleChanged/.test(previewSrc));
    const browserMgrSrc = fs.readFileSync(path.join(process.cwd(), 'electron', 'browser-manager.ts'), 'utf-8');
    check('主进程确实在发 browser:title-changed（管道两端都在）', /'browser:title-changed'/.test(browserMgrSrc));
    check('构建时把 package.json 的版本注入前端', /__APP_VERSION__/.test(viteSrc) && /pkg\.version/.test(viteSrc));
    check('package.json 版本号是合法 semver', /^\d+\.\d+\.\d+$/.test(pkgVersion), pkgVersion);
    const runnerSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'Runner', 'FlowRunner.tsx'), 'utf-8');
    check('运行器窗口显示主程序版本号', runnerSrc.includes('appVersion') && /Free-RPA v/.test(runnerSrc));
  }

  console.log('\n[54] 定时任务：运行日志归档 + 失败重试决策');
  {
    // —— 重试决策（纯函数，穷举关键情形）——
    const okPlan = planRetry({ ok: true, attempt: 1, retryTimes: 2, consecutiveFailures: 4, disableAfterFailures: 3 });
    check('成功则清零连续失败次数、不再重试', okPlan.consecutiveFailures === 0 && okPlan.nextAttempt === null && !okPlan.autoDisable, JSON.stringify(okPlan));

    const r1 = planRetry({ ok: false, attempt: 1, retryTimes: 2, retryIntervalSeconds: 5, consecutiveFailures: 0 });
    check('失败且还有重试次数 → 计划下一次尝试（按配置间隔）', r1.nextAttempt === 2 && r1.delayMs === 5000 && !r1.autoDisable, JSON.stringify(r1));
    check('重试原因写清楚任务跑到了第几次', r1.reason.includes('第 1/3 次尝试失败') && r1.reason.includes('5 秒后自动重试'), r1.reason);

    const r2 = planRetry({ ok: false, attempt: 2, retryTimes: 2, consecutiveFailures: 1, disableAfterFailures: 3 });
    check('第 2 次尝试失败仍继续（第 3 次）', r2.nextAttempt === 3 && r2.consecutiveFailures === 2, JSON.stringify(r2));

    const r3 = planRetry({ ok: false, attempt: 3, retryTimes: 2, consecutiveFailures: 2, disableAfterFailures: 3 });
    check('重试用尽 → 不再重试；连续失败到阈值 → 自动停用', r3.nextAttempt === null && r3.autoDisable === true && r3.consecutiveFailures === 3, JSON.stringify(r3));

    const r4 = planRetry({ ok: false, attempt: 1, retryTimes: 0 });
    check('没配重试时一次就结束（默认行为不变）', r4.nextAttempt === null && !r4.autoDisable && r4.consecutiveFailures === 1);
    const r5 = planRetry({ ok: false, attempt: 1, retryTimes: 1, retryIntervalSeconds: 0 });
    check('重试间隔非法时兜底为默认 30 秒', r5.delayMs === 30000, String(r5.delayMs));
    const r6 = planRetry({ ok: false, attempt: 3, retryTimes: 2, consecutiveFailures: 1, disableAfterFailures: 5 });
    check('没到停用阈值只累计次数、不停用', r6.consecutiveFailures === 2 && !r6.autoDisable, JSON.stringify(r6));

    // —— 日志文件名 / 头部 / 尾部 ——
    const iso = '2026-09-25T14:30:12.000Z';
    check('日志文件名含时间与第几次尝试', /^\d{8}-\d{6}-t2\.log$/.test(logFileName(iso, 2)), logFileName(iso, 2));
    const header = buildLogHeader({ taskName: '日报机器人', workflowPath: 'D:/flows/daily.rpa.json', trigger: '失败重试', startedAt: iso, attempt: 2, totalAttempts: 3 });
    check('日志头写清任务 / 流程 / 触发 / 尝试次数', header.includes('任务: 日报机器人') && header.includes('流程: D:/flows/daily.rpa.json') && header.includes('触发: 失败重试') && header.includes('尝试: 第 2/3 次'), header.split('\n')[1]);
    const footer = buildLogFooter({ endedAt: iso, durationMs: 12345, success: false, message: 'HTTP 500', follow: '将在 30 秒后自动重试' });
    check('日志尾给出耗时 / 结果 / 后续动作', footer.includes('耗时: 12.3 秒') && footer.includes('结果: 失败 | HTTP 500') && footer.includes('后续: 将在 30 秒后自动重试'), footer.split('\n')[3]);

    // —— 索引裁剪：只留最近 N 份，旧的连文件一起删（磁盘不会无限涨）——
    const many: RunIndexEntry[] = Array.from({ length: 55 }, (_, i) => ({
      file: `run-${i}.log`,
      startedAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
      attempt: 1,
      totalAttempts: 1,
    }));
    const pruned = pruneIndex(many, 50);
    check('运行记录只保留最近 50 条', pruned.kept.length === 50 && pruned.removed.length === 5, `${pruned.kept.length} 保留 / ${pruned.removed.length} 待删`);
    check('裁剪掉的是最旧的那几条', pruned.kept[0].file === 'run-54.log' && pruned.removed.every(r => ['run-0.log', 'run-1.log', 'run-2.log', 'run-3.log', 'run-4.log'].includes(r.file)), `${pruned.kept[0].file} / ${pruned.removed.map(r => r.file).join(',')}`);
    check('索引按时间倒序（界面直接照列，不用再排）', sortRunsNewestFirst([
      { file: 'a', startedAt: '2026-01-01T00:00:00Z', attempt: 1, totalAttempts: 1 },
      { file: 'b', startedAt: '2026-01-02T00:00:00Z', attempt: 1, totalAttempts: 1 },
    ])[0].file === 'b');

    // —— 真目录往返：写日志 / 读回来 / 越界拒绝 ——
    const logRoot = path.join(os.tmpdir(), 'free-rpa-sched-logs');
    const logDir = taskLogDir(logRoot, 'sched_test');
    await fsp.rm(logRoot, { recursive: true, force: true });
    fs.mkdirSync(logDir, { recursive: true });
    const logFile = path.join(logDir, logFileName(iso, 1));
    fs.writeFileSync(logFile, header + '[2026-09-25T14:30:20.000Z] 开始跑流程\n' + footer, 'utf-8');
    check('日志真的落在 schedule-logs/<任务 id>/ 下', fs.existsSync(logFile) && logFile.startsWith(logDir), logFile);
    check('日志能原样读回来（逐行日志 + 结论）', fs.readFileSync(logFile, 'utf-8').includes('开始跑流程') && fs.readFileSync(logFile, 'utf-8').includes('结果: 失败'));
    check('读日志只允许目录内文件（挡住 ../ 越界）', isInsideDir(logRoot, logFile) && !isInsideDir(logRoot, path.join(logRoot, '..', 'schedules.json')) && !isInsideDir(logRoot, logRoot));
    await fsp.rm(logRoot, { recursive: true, force: true });

    // —— 管道两端都在：新通道主进程注册 + preload 暴露 + 界面真的有入口 ——
    const schedSrc2 = fs.readFileSync(path.join(process.cwd(), 'electron', 'scheduler-manager.ts'), 'utf-8');
    const preloadSrc2 = fs.readFileSync(path.join(process.cwd(), 'electron', 'preload.ts'), 'utf-8');
    const mainSrc2 = fs.readFileSync(path.join(process.cwd(), 'electron', 'main.ts'), 'utf-8');
    const schedModalSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'Scheduler', 'SchedulerModal.tsx'), 'utf-8');
    for (const ch of ['scheduler:logs', 'scheduler:read-log', 'scheduler:clear-logs', 'scheduler:reveal-logs']) {
      check(`通道 ${ch} 主进程注册 + preload 暴露`, schedSrc2.includes(`'${ch}'`) && preloadSrc2.includes(`invoke('${ch}'`), ch);
    }
    check('runner:log 同时落到机器人日志与定时任务日志', /robotSession\.appendLog/.test(mainSrc2) && /schedulerManager\.appendLog/.test(mainSrc2));
    check('重试时运行器标题标出「第几次尝试」', schedSrc2.includes('（第 ${session.attempt}/${session.totalAttempts} 次尝试）'));
    check('手动关掉运行器窗口不会又被自动拉起（只在崩溃时重试）', /allowRetry: crashed/.test(schedSrc2) && /运行器窗口被关闭，本次不自动重试/.test(schedSrc2));
    check('手动运行/定时触发会作废待重试计划（不会跑两次）', schedSrc2.includes('clearTimeout(pendingRetry)'));
    // 真机上真踩到过：日志根目录里又拼了一次 schedule-logs，变成 schedule-logs/schedule-logs/<任务 id>
    const logRootBody = /private logRoot\(\): string \{\s*return ([^;]+);/.exec(schedSrc2)?.[1] || '';
    check('日志根目录就是 userData（目录名只由 taskLogDir 拼一次，不嵌套两层）', !!logRootBody && !logRootBody.includes('RUN_LOG_DIR') && schedSrc2.includes('taskLogDir(this.logRoot(), taskId)'), logRootBody);
    check('读日志的越界边界是 schedule-logs，而不是整个 userData', /isInsideDir\(this\.logDirRoot\(\)/.test(schedSrc2));
    check('重试前比对启用状态（中途被关就不拉起；没启用过的手动运行仍会重试）', /cur\.enabled !== expectedEnabled/.test(schedSrc2));
    check('「仅一次」任务自身停用不算用户关闭（重试仍生效）', /cur\.type === 'once'\s*;\s*\/\/|const selfDisabled = cur\.type === 'once'/.test(schedSrc2));
    check('界面上有运行日志入口与重试开关', schedModalSrc.includes('运行日志') && schedModalSrc.includes('失败后自动重试') && schedModalSrc.includes('连续失败后自动停用'));
    check('删任务会连它的运行日志一起清掉', /fs\.rmSync\(this\.taskDir\(id\)/.test(schedSrc2));
  }

  console.log('\n[55] 等待元素 / 判断元素是否存在：四类状态 + if 分支语义');
  {
    const g: any = globalThis;
    /** 可控浏览器桩：waitForElement 给固定结果，elementState 按脚本依次给状态（最后一个无限重复） */
    const stub = (opts: { found?: boolean; states?: { exists: boolean; visible?: boolean; error?: string }[] }) => {
      const calls: any[] = [];
      let i = 0;
      const states = opts.states || [{ exists: true, visible: true }];
      const next = () => states[Math.min(i++, states.length - 1)];
      return {
        calls,
        api: {
          getActivePage: async () => ({ pageId: 'p1', title: 'Mock' }),
          waitForElement: async (pageId: string, selector: string, timeout: number, selectorType: string, waitType: string, index: number) => {
            calls.push({ api: 'waitForElement', pageId, selector, timeout, selectorType, waitType, index });
            return { found: opts.found === true };
          },
          elementState: async (pageId: string, selector: string, selectorType: string, index: number) => {
            calls.push({ api: 'elementState', pageId, selector, selectorType, index });
            return next();
          },
        },
      };
    };

    // —— 等待元素：新增的「不存在」 + 结果存变量 + 超时算不算失败 ——
    {
      const s = stub({ found: true });
      g.window = { electronAPI: { browser: s.api } };
      const r = await callExecutor('browser.waitElement', { selector: '#loading', waitType: 'detached', timeout: 3, resultVariable: '等到了' });
      check('「不存在（已移除）」把 waitType=detached 透传给主进程', s.calls[0]?.waitType === 'detached', JSON.stringify(s.calls[0]));
      check('等待超时仍是秒 → 毫秒', s.calls[0]?.timeout === 3000, String(s.calls[0]?.timeout));
      check('等待命中时返回 found=true 并写进变量', r.result.found === true && r.vars['等到了'] === true, JSON.stringify(r.result));
    }
    {
      const s = stub({ found: false });
      g.window = { electronAPI: { browser: s.api } };
      const r = await callExecutor('browser.waitElement', { selector: '#never', timeout: 1, resultVariable: '等到了' });
      check('默认「超时不算错」：返回 false，流程不中断', r.result.found === false && r.vars['等到了'] === false, JSON.stringify(r.result));
      check('超时只记警告', r.logs.some(l => l.startsWith('[warn]') && l.includes('等待超时')), r.logs.join(' | ').slice(0, 120));
      let thrown = '';
      try { await callExecutor('browser.waitElement', { selector: '#never', timeout: 1, timeoutFails: true }); } catch (e: any) { thrown = e.message; }
      check('「超时视为失败」真的报错（可交给异常处理组件）', thrown.includes('等待元素超时'), thrown);
      check('超时报错只有一层（不会被内部 catch 再包一遍）', thrown.includes('没有变成「可见」') && !thrown.includes('等待元素失败'), thrown);
      const r2 = await callExecutor('browser.waitElement', { selector: '#never', timeout: 1 });
      check('结果变量留空时不写变量（不污染变量表）', !('等到了' in r2.vars) && !Object.keys(r2.vars).some(k => k.includes('undefined')), JSON.stringify(r2.vars));
    }
    {
      // 没有桌面版也没有 DOM：不能抛 ReferenceError 把流程打断
      g.window = undefined;
      const r = await callExecutor('browser.waitElement', { selector: '#x', timeout: 1 });
      check('既没桌面版也没 DOM 时降级为 false（不抛异常）', r.result.found === false && r.logs.some(l => l.includes('无法判断元素状态')), r.logs.join(' | ').slice(0, 120));
    }

    // —— 判断元素是否存在：立刻判断 / 轮询等待 / notExists 分支 ——
    {
      const s = stub({ states: [{ exists: true, visible: true }] });
      g.window = { electronAPI: { browser: s.api } };
      const r = await callExecutor('browser.elementExists', { selector: '#login-btn', condition: 'exists', waitSeconds: 0, resultVariable: '有按钮' });
      check('存在 → exists=true 且写进变量', r.result.exists === true && r.vars['有按钮'] === true, JSON.stringify(r.result));
      check('立刻判断只查一次（0 秒不轮询）', s.calls.length === 1, JSON.stringify(s.calls.length));
      check('用的是新的即时查询接口（不是等待接口）', s.calls[0]?.api === 'elementState');
    }
    {
      const s = stub({ states: [{ exists: false, visible: false }] });
      g.window = { electronAPI: { browser: s.api } };
      const r = await callExecutor('browser.elementExists', { selector: '#nope', condition: 'exists', waitSeconds: 0, resultVariable: '有' });
      check('元素不存在 → exists=false（不抛异常，流程能走另一条分支）', r.result.exists === false && r.vars['有'] === false, JSON.stringify(r.result));
    }
    {
      // 先存在、后消失：配「不存在」+ 最多等 1 秒，应该真的轮询到它消失
      const s = stub({ states: [{ exists: true }, { exists: true }, { exists: false }] });
      g.window = { electronAPI: { browser: s.api } };
      const r = await callExecutor('browser.elementExists', { selector: '#toast', condition: 'notExists', waitSeconds: 1, resultVariable: '消失了' });
      check('「不存在」会轮询到元素真的消失再收工', r.result.exists === true && r.vars['消失了'] === true, JSON.stringify({ r: r.result, calls: s.calls.length }));
      check('轮询真的查了多次（不是查一次就下结论）', s.calls.length >= 3, JSON.stringify(s.calls.length));
    }
    {
      const s = stub({ states: [{ exists: true }] });
      g.window = { electronAPI: { browser: s.api } };
      const r = await callExecutor('browser.elementExists', { selector: '#still', condition: 'notExists', waitSeconds: 1, resultVariable: '消失了' });
      check('等不到就如实给 false（不假装命中）', r.result.exists === false && r.vars['消失了'] === false, JSON.stringify(r.result));
    }
    {
      // 页面被关掉之类：接口带回 error，组件要把它写进日志、但绝不抛错
      const s = stub({ states: [{ exists: false, error: '这个网页对象已经不存在了（p1）' }] });
      g.window = { electronAPI: { browser: s.api } };
      const r = await callExecutor('browser.elementExists', { selector: '#x', condition: 'exists', waitSeconds: 0, resultVariable: '有' });
      check('页面出错时把原因写进日志、返回 false', r.result.exists === false && r.logs.some(l => l.includes('已经不存在了')), r.logs.join(' | ').slice(0, 160));
    }
    {
      // 元素库引用 + 相似元素组「取第几个」
      const s = stub({ states: [{ exists: true }] });
      g.window = { electronAPI: { browser: s.api } };
      const r = await callExecutor('browser.elementExists', { elementId: 'el-x', selectorIndex: '3', condition: 'exists', waitSeconds: 0, resultVariable: '有' }, {}, [{ id: 'el-x', name: '库里的元素', selector: '#from-lib' } as any]);
      check('元素对象引用解析成选择器、「取第几个」透传', s.calls[0]?.selector === '#from-lib' && s.calls[0]?.index === 3, JSON.stringify(s.calls[0]));
      check('库引用时也照常写变量', r.vars['有'] === true);
    }
    {
      // 没桌面版：如实降级、绝不抛错
      g.window = undefined;
      const r = await callExecutor('browser.elementExists', { selector: '#x', condition: 'exists', waitSeconds: 0, resultVariable: '有' });
      check('没桌面版时降级为 false 且日志说明原因', r.result.exists === false && r.vars['有'] === false && r.logs.some(l => l.includes('没有可用的网页对象')), r.logs.join(' | ').slice(0, 140));
    }

    // —— 面板定义：选项齐全、默认值不吓人 ——
    {
      const waitDef: any = getActivityByType('browser.waitElement');
      const waitTypeProp: any = (waitDef?.properties || []).find((p: any) => p.name === 'waitType');
      check('面板「等待类型」有四种（含 不存在）', (waitTypeProp?.options || []).length === 4 && (waitTypeProp?.options || []).some((o: any) => o.value === 'detached'), JSON.stringify((waitTypeProp?.options || []).map((o: any) => o.value)));
      check('面板有「超时视为失败」且默认关（不改变老流程行为）', (waitDef?.properties || []).some((p: any) => p.name === 'timeoutFails' && p.defaultValue === false));
      const existsDef: any = getActivityByType('browser.elementExists');
      check('新组件「判断元素是否存在」已在面板注册', !!existsDef && existsDef.label === '判断元素是否存在');
      check('默认结果是「立刻判断 + 结果写进「元素判断」变量」', (existsDef?.properties || []).some((p: any) => p.name === 'waitSeconds' && p.defaultValue === 0) && (existsDef?.properties || []).some((p: any) => p.name === 'resultVariable' && p.defaultValue === '元素判断'));
      const lines = String(existsDef?.description || '') + String((waitDef?.properties || []).map((p: any) => p.description || '').join(''));
      check('面板文案说清怎么接分支（提到「条件判断」）', lines.includes('条件判断'), lines.slice(0, 80));
    }

    delete g.window;

    // —— 引擎起点：不能写死 id 'start'（写死时导入的流程会「一个节点都不跑」却报运行成功）——
    {
      const r = await runEngine(
        [node('begin-1', 'start', {}), node('log-1', 'system.log', { message: '真的跑了', level: 'info' })],
        [edge('begin-1', 'log-1')],
      );
      check('开始节点 id 不是 start 也能跑（按 activityType 找起点）', !r.error && r.logs.some(l => l.includes('真的跑了')), JSON.stringify({ err: r.error?.message, logs: r.logs.slice(0, 3) }));
      const r2 = await runEngine([node('only-log', 'system.log', { message: 'x', level: 'info' })], []);
      check('没有开始节点时明确报错（不静默空跑还报成功）', !!r2.error && /没有开始节点/.test(r2.error.message), String(r2.error?.message));
    }
  }

  console.log('\n[56] 流程控制四件套 · 遍历 / 跳出继续 / 重试 / 主动抛错');
  {
    // —— 遍历列表（For Each）——
    {
      const r = await runEngine(
        [
          node('s', 'start'),
          node('fe', 'flow.forEach', { list: '{{items}}', itemVariable: 'item', indexVariable: 'idx' }),
          node('body', 'system.log', { message: '项={{item}}/序号={{idx}}', level: 'info' }),
          node('after', 'system.log', { message: '循环完成', level: 'info' }),
        ],
        [edge('s', 'fe'), edge('fe', 'body', 'loop'), edge('fe', 'after', 'done')],
        { items: ['甲', '乙', '丙'] },
      );
      const seen = r.logs.filter(l => l.includes('项=')).map(l => l.replace(/^\[info\]\s*/, '').trim()).join(' , ');
      check('遍历列表：每一项都跑到、序号从 0 开始、顺序正确', seen === '项=甲/序号=0 , 项=乙/序号=1 , 项=丙/序号=2', seen);
      check('遍历结束后走「循环完成」分支', !r.error && r.logs.some(l => l.includes('循环完成')), JSON.stringify(r.logs.slice(0, 3)));
    }
    {
      // 字典：序号是键
      const r = await runEngine(
        [
          node('s', 'start'),
          node('fe', 'flow.forEach', { list: '{{d}}', itemVariable: 'item', indexVariable: 'k' }),
          node('body', 'system.log', { message: '{{k}}={{item}}', level: 'info' }),
        ],
        [edge('s', 'fe'), edge('fe', 'body', 'loop')],
        { d: { a: 1, b: 2 } },
      );
      const seen = r.logs.map(l => l.replace(/^\[info\]\s*/, '').trim()).filter(l => /^(a|b)=/.test(l)).join(' , ');
      check('遍历字典：序号是键、值是值', seen === 'a=1 , b=2', seen);
    }
    {
      // 文本按换行/逗号拆；序号填「-」可以关掉
      const r = await runEngine(
        [
          node('s', 'start'),
          node('fe', 'flow.forEach', { list: '甲\n乙,丙', itemVariable: 'item', indexVariable: '-' }),
          node('body', 'system.log', { message: '项={{item}}', level: 'info' }),
        ],
        [edge('s', 'fe'), edge('fe', 'body', 'loop')],
      );
      const seen = r.logs.filter(l => l.includes('项=')).map(l => l.replace(/^\[info\]\s*/, '').trim()).join(' , ');
      check('遍历文本：按换行/逗号拆成 3 项，序号填「-」时不再写变量', seen === '项=甲 , 项=乙 , 项=丙' && r.vars['-'] === undefined, seen);
    }
    {
      // 空集合：不跑循环体、不报错、照常走完成分支
      const r = await runEngine(
        [
          node('s', 'start'),
          node('fe', 'flow.forEach', { list: '{{empty}}', itemVariable: 'item', indexVariable: 'idx' }),
          node('body', 'system.log', { message: '不该出现', level: 'info' }),
          node('after', 'system.log', { message: '完成了', level: 'info' }),
        ],
        [edge('s', 'fe'), edge('fe', 'body', 'loop'), edge('fe', 'after', 'done')],
        { empty: [] },
      );
      check('空集合：循环体一次都不跑、不报错、照常走完成分支', !r.error && !r.logs.some(l => l.includes('不该出现')) && r.logs.some(l => l.includes('完成了')) && r.logs.some(l => l.includes('循环体一次都不会跑')), JSON.stringify(r.logs.slice(0, 4)));
    }
    {
      // 跳出循环：条件命中即停，之后的项不再处理
      const r = await runEngine(
        [
          node('s', 'start'),
          node('fe', 'flow.forEach', { list: '{{items}}', itemVariable: 'item', indexVariable: 'idx' }),
          node('log1', 'system.log', { message: '处理 {{item}}', level: 'info' }),
          node('cond', 'flow.condition', { condition: "{{item}} === '乙'" }),
          node('brk', 'flow.break', {}),
          node('after', 'system.log', { message: '循环之后的步骤', level: 'info' }),
        ],
        [
          edge('s', 'fe'), edge('fe', 'log1', 'loop'), edge('log1', 'cond'),
          edge('cond', 'brk', 'true'), edge('fe', 'after', 'done'),
        ],
        { items: ['甲', '乙', '丙'] },
      );
      const processed = r.logs.filter(l => l.includes('处理 ')).map(l => l.replace(/^\[info\]\s*/, '').trim());
      check('跳出循环：命中就停，后面的项不再处理', !r.error && processed.length === 2 && processed[1].includes('乙') && !processed.some(l => l.includes('丙')), JSON.stringify(processed));
      check('跳出循环不是错误：节点不标红、流程继续往下走', r.nodeErrors.length === 0 && r.logs.some(l => l.includes('循环之后的步骤')), JSON.stringify({ errs: r.nodeErrors, logs: r.logs.slice(0, 6) }));
    }
    {
      // 继续循环：只跳过本轮剩下的节点
      const r = await runEngine(
        [
          node('s', 'start'),
          node('fe', 'flow.forEach', { list: '{{items}}', itemVariable: 'item', indexVariable: 'idx' }),
          node('log1', 'system.log', { message: '开始 {{item}}', level: 'info' }),
          node('cond', 'flow.condition', { condition: "{{item}} === '乙'" }),
          node('cont', 'flow.continue', {}),
          node('log2', 'system.log', { message: '处理完 {{item}}', level: 'info' }),
        ],
        [
          edge('s', 'fe'), edge('fe', 'log1', 'loop'), edge('log1', 'cond'),
          edge('cond', 'cont', 'true'), edge('cond', 'log2', 'false'),
        ],
        { items: ['甲', '乙', '丙'] },
      );
      const finished = r.logs.filter(l => l.includes('处理完 ')).map(l => l.replace(/^\[info\]\s*/, '').trim());
      check('继续循环：只跳过本轮剩下的节点，后面的项照跑', !r.error && finished.length === 2 && !finished.some(l => l.includes('乙')), JSON.stringify(finished));
      check('继续循环也不是错误（节点不标红）', r.nodeErrors.length === 0, JSON.stringify(r.nodeErrors));
    }
    {
      // 放在循环外：必须明确报错，不能静默假成功
      const r = await runEngine([node('s', 'start'), node('brk', 'flow.break', {})], [edge('s', 'brk')]);
      check('「跳出循环」不在循环体里时明确报错', !!r.error && /不在循环体内/.test(r.error.message), String(r.error?.message));
    }
    {
      // 嵌套循环：跳出只结束最内层
      const r = await runEngine(
        [
          node('s', 'start'),
          node('outer', 'flow.forEach', { list: '{{outerItems}}', itemVariable: 'o', indexVariable: 'oi' }),
          node('inner', 'flow.forEach', { list: '{{innerItems}}', itemVariable: 'i', indexVariable: 'ii' }),
          node('logA', 'system.log', { message: '外{{o}}内{{i}}', level: 'info' }),
          node('cond', 'flow.condition', { condition: '{{i}} === 20' }),
          node('brk', 'flow.break', {}),
          node('afterInner', 'system.log', { message: '内层结束 {{o}}', level: 'info' }),
        ],
        [
          edge('s', 'outer'), edge('outer', 'inner', 'loop'), edge('inner', 'logA', 'loop'),
          edge('logA', 'cond'), edge('cond', 'brk', 'true'), edge('inner', 'afterInner', 'done'),
        ],
        { outerItems: [1, 2], innerItems: [10, 20, 30] },
      );
      const innerDone = r.logs.filter(l => l.includes('内层结束 ')).map(l => l.replace(/^\[info\]\s*/, '').trim());
      const pairs = r.logs.filter(l => l.includes('外') && l.includes('内')).map(l => l.replace(/^\[info\]\s*/, '').trim()).join(' , ');
      check('嵌套循环：跳出只结束最内层（外层继续下一轮）', !r.error && innerDone.length === 2 && pairs === '外1内10 , 外1内20 , 外2内10 , 外2内20', JSON.stringify({ innerDone, pairs }));
    }

    // —— 重试 ——
    {
      flakyCalls = 0;
      const r = await runEngine(
        [
          node('s', 'start'),
          node('rt', 'flow.retry', { times: 4, interval: 0 }),
          node('work', 'test.flaky'),
          node('doneLog', 'system.log', { message: '重试块之后', level: 'info' }),
          node('catchLog', 'system.log', { message: '仍失败分支', level: 'warn' }),
        ],
        [edge('s', 'rt'), edge('rt', 'work', 'try'), edge('rt', 'doneLog', 'done'), edge('rt', 'catchLog', 'catch')],
      );
      check('重试：失败会自动重来，成功即停', !r.error && flakyCalls === 3 && r.logs.some(l => l.includes('第 3/5 次尝试成功')), JSON.stringify({ calls: flakyCalls, logs: r.logs.slice(0, 6) }));
      check('重试成功后走「完成后」分支、不进「仍失败」', r.logs.filter(l => l.includes('重试块之后')).length === 1 && !r.logs.some(l => l.includes('仍失败分支')));
    }
    {
      const r = await runEngine(
        [
          node('s', 'start'),
          node('rt', 'flow.retry', { times: 2, interval: 0 }),
          node('work', 'test.boom'),
          node('catchLog', 'system.log', { message: '进入仍失败 {{_error}}', level: 'warn' }),
        ],
        [edge('s', 'rt'), edge('rt', 'work', 'try'), edge('rt', 'catchLog', 'catch')],
      );
      const warns = r.logs.filter(l => l.includes('次尝试失败')).length;
      check('重试：总共尝试「重试次数+1」次才收手', warns === 2 && r.logs.some(l => l.includes('重试 3 次仍失败')), JSON.stringify({ warns, logs: r.logs.slice(0, 5) }));
      check('重试全失败：走「仍失败」分支、{{_error}} 拿到原因', !r.error && r.logs.some(l => l.includes('进入仍失败 测试爆炸')), JSON.stringify(r.logs.slice(-3)));
    }
    {
      const r = await runEngine(
        [node('s', 'start'), node('rt', 'flow.retry', { times: 0, interval: 0 }), node('work', 'test.boom')],
        [edge('s', 'rt'), edge('rt', 'work', 'try')],
      );
      check('重试没有「仍失败」分支时：真失败（不假装成功）', !!r.error && r.error.message === '测试爆炸', String(r.error?.message));
    }

    // —— 主动抛错 ——
    {
      const r = await runEngine(
        [
          node('s', 'start'),
          node('t', 'flow.try', {}),
          node('boom', 'flow.throw', { message: '金额对不上：{{合计}} ≠ {{应收}}' }),
          node('catchLog', 'system.log', { message: '已接管 {{_error}}', level: 'warn' }),
        ],
        [edge('s', 't'), edge('t', 'boom', 'try'), edge('t', 'catchLog', 'catch')],
        { 合计: 100, 应收: 120 },
      );
      check('主动抛错：错误信息里的 {{变量}} 会解析', r.logs.some(l => l.includes('金额对不上：100 ≠ 120')), JSON.stringify(r.logs.slice(0, 4)));
      check('主动抛错：被「异常处理」接管，流程继续（{{_error}} 有值）', !r.error && r.logs.some(l => l.includes('已接管 金额对不上')), JSON.stringify(r.logs.slice(-3)));
    }
    {
      const r = await runEngine([node('s', 'start'), node('boom', 'flow.throw', { message: '业务规则不通过' })], [edge('s', 'boom')]);
      check('主动抛错没人接管时：流程真的失败', !!r.error && r.error.message === '业务规则不通过', String(r.error?.message));
      const r2 = await runEngine([node('s', 'start'), node('boom2', 'flow.throw', {})], [edge('s', 'boom2')]);
      check('主动抛错没填信息时给一句明确的话（不是 undefined）', !!r2.error && /未填写错误信息/.test(r2.error.message), String(r2.error?.message));
    }

    // —— 面板定义 ——
    {
      const defs: any[] = ['flow.forEach', 'flow.break', 'flow.continue', 'flow.retry', 'flow.throw'].map(t => getActivityByType(t));
      check('五个流程控制组件都已注册到面板', defs.every(d => !!d), JSON.stringify(defs.map(d => d?.label)));
      check('组件总数 118', allActivities.length === 118, String(allActivities.length));
      const rt: any = getActivityByType('flow.retry');
      check('重试面板：默认 3 次 / 间隔 3 秒 / 三个出口(try·done·catch)', (rt?.properties || []).some((p: any) => p.name === 'times' && p.defaultValue === 3) && (rt?.properties || []).some((p: any) => p.name === 'interval' && p.defaultValue === 3) && (rt?.outputs || []).map((o: any) => o.name).join(',') === 'try,done,catch', JSON.stringify((rt?.outputs || []).map((o: any) => o.name)));
      const fe: any = getActivityByType('flow.forEach');
      check('遍历面板：默认 item/idx、两个出口(loop·done)', (fe?.properties || []).some((p: any) => p.name === 'itemVariable' && p.defaultValue === 'item') && (fe?.properties || []).some((p: any) => p.name === 'indexVariable' && p.defaultValue === 'idx') && (fe?.outputs || []).map((o: any) => o.name).join(',') === 'loop,done', JSON.stringify((fe?.outputs || []).map((o: any) => o.name)));
    }

    console.log('\n[60] 调试与交互能力：单节点运行 / 禁用节点 / 自动排版 / 节点复制');
    {
      // —— 引擎：只跑一个节点，不再往下游扩散 ——
      {
        const r = await runEngine(
          [
            node('s', 'start'),
            node('a', 'data.setVariable', { name: 'x', value: '1' }),
            node('b', 'data.setVariable', { name: 'y', value: '2' }),
          ],
          [edge('s', 'a'), edge('a', 'b')],
        );
        check('（基线）整条流程会跑到 b', r.order.join(',') === 's,a,b', r.order.join(','));

        const engine = new WorkflowEngine();
        engine.load(
          [node('s', 'start'), node('a', 'data.setVariable', { name: 'x', value: '1' }), node('b', 'data.setVariable', { name: 'y', value: '2' })],
          [edge('s', 'a'), edge('a', 'b')],
        );
        const order: string[] = [];
        await engine.run({ startNodeId: 'a', onlyNodeId: 'a', onNodeStart: (id) => order.push(id) });
        check('「仅运行此节点」只执行 a，不触发下游 b', order.join(',') === 'a', order.join(','));
        check('「仅运行此节点」确实改了变量', engine.getRuntimeVars().x === 1, JSON.stringify(engine.getRuntimeVars()));
        check('「仅运行此节点」没有跑到 b（y 未赋值）', engine.getRuntimeVars().y === undefined);
      }

      // —— 引擎：从中间节点开始跑 ——
      {
        const engine = new WorkflowEngine();
        engine.load(
          [node('s', 'start'), node('a', 'data.setVariable', { name: 'x', value: '1' }), node('b', 'data.setVariable', { name: 'y', value: '2' })],
          [edge('s', 'a'), edge('a', 'b')],
        );
        const order: string[] = [];
        await engine.run({ startNodeId: 'b', onNodeStart: (id) => order.push(id) });
        check('「从此处运行」跳过前面的 a，只跑 b', order.join(',') === 'b', order.join(','));
      }

      // —— 引擎：起点不存在时明确报错（不能悄悄退回从头跑）——
      {
        const engine = new WorkflowEngine();
        engine.load([node('s', 'start'), node('a', 'noop.a')], [edge('s', 'a')]);
        let msg = '';
        try { await engine.run({ startNodeId: 'ghost-node' }); } catch (e: any) { msg = e.message; }
        check('指定的起始节点不存在时报错，而不是偷偷从头跑', /指定的起始节点不存在/.test(msg), msg);
      }

      // —— 引擎：禁用节点被跳过，流程继续往下 ——
      {
        const engine = new WorkflowEngine();
        engine.load(
          [
            node('s', 'start'),
            node('a', 'data.setVariable', { name: 'x', value: '1' }),
            node('b', 'data.setVariable', { name: 'y', value: '2' }),
          ],
          [edge('s', 'a'), edge('a', 'b')],
        );
        const order: string[] = [];
        const logs: string[] = [];
        await engine.run({
          disabledNodeIds: new Set(['a']),
          onNodeStart: (id) => order.push(id),
          onLog: (_l, m) => logs.push(m),
        });
        check('被禁用的节点不执行，但流程继续跑到 b', order.join(',') === 's,b', order.join(','));
        check('被禁用时日志说清楚跳过了谁', logs.some(l => l.includes('已跳过') && l.includes('a')), logs.slice(0, 3).join(' | '));
        check('被禁用的节点没有产生副作用（x 未赋值）', engine.getRuntimeVars().x === undefined);
      }

      // —— 自动排版：按连线顺序排成竖排，且不再重叠 ——
      {
        const { layoutFlow } = require('../src/utils/flow-layout');
        const laid = layoutFlow(
          [node('s', 'start'), node('a', 'noop.a'), node('b', 'noop.b')],
          [edge('s', 'a'), edge('a', 'b')],
        ) as any[];
        const pos = Object.fromEntries(laid.map((n: any) => [n.id, n.position])) as Record<string, { x: number; y: number }>;
        check('自动排版：开始节点在最上面', pos.s.y < pos.a.y && pos.a.y < pos.b.y, JSON.stringify(pos));
        check('自动排版：同一条链上的节点横向对齐', pos.s.x === pos.a.x && pos.a.x === pos.b.x, JSON.stringify(pos));
      }

      // —— store：节点复制 / 粘贴 / 禁用 / 重命名 ——
      {
        const store = useWorkflowStore.getState();
        store.newWorkflow();
        const id = 'n-test';
        useWorkflowStore.getState().addNode({
          id, type: 'base', position: { x: 10, y: 20 },
          data: { label: '原节点', activityType: 'system.log', config: { message: 'hi' }, outputs: {} },
        } as any);

        const dupId = useWorkflowStore.getState().duplicateNode(id);
        check('复制节点会生成新 id', !!dupId && dupId !== id, String(dupId));
        const nodesNow = useWorkflowStore.getState().nodes;
        const dup = nodesNow.find(n => n.id === dupId) as any;
        check('副本内容一致但位置错开', dup?.data?.activityType === 'system.log' && dup.position.x !== 10, JSON.stringify(dup?.position));

        check('Ctrl+C 能把节点放进剪贴板', useWorkflowStore.getState().copyNodes([id]) === 1);
        const pasted = useWorkflowStore.getState().pasteNodes();
        check('粘贴会生成新节点（不覆盖原节点）', pasted.length === 1 && pasted[0] !== id, JSON.stringify(pasted));

        useWorkflowStore.getState().toggleNodeDisabled(id);
        check('禁用节点会写到 data.disabled', (useWorkflowStore.getState().nodes.find(n => n.id === id)?.data as any)?.disabled === true);
        useWorkflowStore.getState().toggleNodeDisabled(id);
        check('再点一次就启用回来', (useWorkflowStore.getState().nodes.find(n => n.id === id)?.data as any)?.disabled !== true);

        useWorkflowStore.getState().renameNode(id, '登录 OA');
        check('重命名只改 label、不改组件类型', (() => {
          const n: any = useWorkflowStore.getState().nodes.find(x => x.id === id);
          return n?.data?.label === '登录 OA' && n?.data?.activityType === 'system.log';
        })());
        check('开始节点不允许被禁用/删除（保护流程起点）', (() => {
          useWorkflowStore.getState().toggleNodeDisabled('start');
          useWorkflowStore.getState().removeNode('start');
          return useWorkflowStore.getState().nodes.some(n => n.id === 'start');
        })());
        store.newWorkflow();
      }

      // —— 界面接线检查：新能力真的挂到了界面上（不是在代码里躺着）——
      {
        const flowCanvasSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'FlowCanvas', 'FlowCanvas.tsx'), 'utf-8');
        const toolbarSrc2 = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'Layout', 'Toolbar.tsx'), 'utf-8');
        const baseNodeSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'FlowCanvas', 'nodes', 'BaseNode.tsx'), 'utf-8');
        const outputSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'OutputPanel', 'OutputPanel.tsx'), 'utf-8');
        const mainLayoutSrc2 = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'Layout', 'MainLayout.tsx'), 'utf-8');
        // 快捷键、编辑菜单、运行入口现在抽成了共享模块：画布和清单用的是同一份，检查也要跟着挪到新位置
        const commandsSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'Layout', 'use-flow-commands.tsx'), 'utf-8');
        const editorHeadSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'Layout', 'EditorHead.tsx'), 'utf-8');
        const runFlowSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'Runner', 'run-flow.ts'), 'utf-8');
        const flowListSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'FlowList', 'FlowList.tsx'), 'utf-8');
        check('快捷键挂上了（复制/粘贴/副本/全选/删除/F2 重命名），画布和清单共用同一份监听',
          /key === 'c'/.test(commandsSrc) && /key === 'v'/.test(commandsSrc) && /key === 'd'/.test(commandsSrc)
          && /'Delete'/.test(commandsSrc) && /'F2'/.test(commandsSrc) && /key === 'a'/.test(commandsSrc)
          && mainLayoutSrc2.includes('useFlowCommands'));
        check('编辑区顶栏有「整理布局 / 适应画布 / 全部展开 / 全部收起」和编辑菜单（复制 / 粘贴 / 副本 / 重命名 / 禁用 / 删除）',
          editorHeadSrc.includes('整理布局') && editorHeadSrc.includes('适应画布') && editorHeadSrc.includes('全部展开')
          && editorHeadSrc.includes('全部收起') && /key: 'rename'/.test(editorHeadSrc) && /key: 'disable'/.test(editorHeadSrc)
          && /key: 'remove'/.test(editorHeadSrc) && /key: 'paste'/.test(editorHeadSrc)
          && flowCanvasSrc.includes('handleAutoLayout'));
        check('节点右键菜单支持禁用与复制', baseNodeSrc.includes('禁用节点') && baseNodeSrc.includes('创建副本'));
        check('「从此处运行 / 仅运行此节点」真的接到了运行入口（节点右键菜单和清单行都有）',
          runFlowSrc.includes('startNodeId') && runFlowSrc.includes('onlyNodeId') && runFlowSrc.includes('disabledNodeIds')
          && baseNodeSrc.includes('runFlow({ startNodeId: id })') && baseNodeSrc.includes('runFlow({ onlyNodeId: id })')
          && flowListSrc.includes('runFlow({ startNodeId: id })') && flowListSrc.includes('runFlow({ onlyNodeId: id })')
          && /import \{[^}]*runFlow[^}]*\} from '\.\.\/Runner\/run-flow'/.test(toolbarSrc2));
        check('清单模式：行上有「从此处运行 / 仅运行这一步 / 删除」，拖放走 flow-tree 的插入与移动',
          flowListSrc.includes('从此处运行') && flowListSrc.includes('仅运行这一步') && flowListSrc.includes('insertStep')
          && flowListSrc.includes('moveStep') && flowListSrc.includes('removeStep'));
        check('组件库双击 / 点 + 加到流程末尾（画布和清单各自消费 quickAdd）',
          flowCanvasSrc.includes('quickAdd') && flowListSrc.includes('quickAdd'));
        check('添加请求处理完会被清掉（不然切换模式时另一个编辑区挂载，会把上一次的请求再执行一遍）',
          /clearQuickAdd\(\);\s*if \(useUIStore\.getState\(\)\.editMode/.test(flowCanvasSrc) && /clearQuickAdd\(\);\s*if \(useUIStore\.getState\(\)\.editMode/.test(flowListSrc));
        check('「输出结果」面板不再是空占位（真的渲染每个节点的返回值）',
          outputSrc.includes('RunResultsView') && /runResults\.map/.test(outputSrc) && outputSrc.includes('复制 JSON'));
        check('变量面板支持搜索与回车新建（不再用 prompt）', outputSrc.includes('onPressEnter={handleCreate}') && !/prompt\('请输入变量名/.test(outputSrc));
        check('主布局挂了元素库与输出面板页签', mainLayoutSrc2.includes('ElementLibrary') && mainLayoutSrc2.includes('输出结果'));
        check('渲染端没有 require（ESM 打包产物里 require 不存在，调用即崩）',
          !/require\(/.test(flowCanvasSrc) && !/require\(/.test(toolbarSrc2) && !/require\(/.test(outputSrc));
      }
    }

    console.log('\n[61] 新增组件：JSON转数据表 / 数据表转列表');
    {
      const fromJson = await callExecutor('table.fromJson', {
        input: '{"code":0,"data":{"list":[{"姓名":"张三","年龄":18},{"姓名":"李四","年龄":20}]}}',
        dataPath: 'data.list',
        columns: '',
        resultVariable: 'tbl',
      });
      check('「取值路径」能从接口包裹结构里取到列表', fromJson.result.rowCount === 2, JSON.stringify(fromJson.result.rowCount));
      check('自动从对象数组推断出列名', JSON.stringify(fromJson.vars.tbl.columns) === JSON.stringify(['姓名', '年龄']), JSON.stringify(fromJson.vars.tbl?.columns));

      const autoPick = await callExecutor('table.fromJson', {
        input: { data: [{ a: 1 }, { a: 2 }] }, dataPath: '', columns: 'a', resultVariable: 'tbl2',
      });
      check('只有一个列表字段时自动取它', autoPick.result.rowCount === 2, JSON.stringify(autoPick.result));
      check('「指定列名」能裁剪并固定列顺序', JSON.stringify(autoPick.vars.tbl2.columns) === JSON.stringify(['a']));

      const badJson = await callExecutor('table.fromJson', { input: 'not-json', dataPath: '', columns: '', resultVariable: 'tbl3' });
      check('非法 JSON 给出可读报错而不是崩溃', !!badJson.result.error && badJson.logs.some(l => l.includes('不是合法的 JSON')), JSON.stringify(badJson.result));

      const badPath = await callExecutor('table.fromJson', { input: '{"a":1}', dataPath: 'x.y', columns: '', resultVariable: 'tbl4' });
      check('路径不存在时明确报错（不静默给空表）', !!badPath.result.error && badPath.logs.some(l => l.includes('不存在')), JSON.stringify(badPath.result));

      const toList = await callExecutor('table.toList', {
        tableVar: '{"columns":["姓名","年龄"],"rows":[["张三",18],["李四",20]]}', resultVariable: 'rows',
      });
      check('数据表转成对象列表（列名当键）', JSON.stringify(toList.vars.rows[0]) === JSON.stringify({ 姓名: '张三', 年龄: 18 }), JSON.stringify(toList.vars.rows?.[0]));
      check('转列表能直接配「遍历列表」用 {{item.列名}}', (toList.vars.rows || []).length === 2 && toList.result.count === 2);
      check('两个新组件都已注册到面板', !!getActivityByType('table.fromJson') && !!getActivityByType('table.toList'));
    }

    console.log('\n[57] Python 组件：参数翻译与结果解析（纯逻辑）');
    {
      // —— 下载源 ——
      check('内置镜像：清华源', resolveMirrorUrl('tsinghua', '') === 'https://pypi.tuna.tsinghua.edu.cn/simple');
      check('官方源 = 不加 -i（返回空串）', resolveMirrorUrl('official', '') === '');
      check('自定义镜像用填写的地址（自动去空格）', resolveMirrorUrl('custom', ' https://pypi.example.com/simple ') === 'https://pypi.example.com/simple');
      check('选项缺失时退回清华源（不是无声无息）', resolveMirrorUrl('', '') === 'https://pypi.tuna.tsinghua.edu.cn/simple');
      check('直接写网址也能用', resolveMirrorUrl('https://mirror.internal/simple', '') === 'https://mirror.internal/simple');

      // —— 要安装的包 ——
      const spec1 = parsePackageSpecs('requests, pandas\nnumpy');
      check('包名：逗号/空格/换行都能拆', JSON.stringify(spec1.packages) === JSON.stringify(['requests', 'pandas', 'numpy']) && spec1.requirements === '', JSON.stringify(spec1));
      const spec2 = parsePackageSpecs('D:\\py\\requirements.txt');
      check('带 .txt 的当成 requirements.txt（不当包名）', spec2.requirements === 'D:\\py\\requirements.txt' && spec2.packages.length === 0, JSON.stringify(spec2));
      check('版本约束原样保留', JSON.stringify(parsePackageSpecs('requests==2.31.0 pandas>=2').packages) === JSON.stringify(['requests==2.31.0', 'pandas>=2']));
      check('重复包名去重', parsePackageSpecs('requests requests').packages.length === 1);
      check('空输入不崩', parsePackageSpecs('').packages.length === 0 && parsePackageSpecs(undefined).packages.length === 0);
      // requirements.txt 路径可能带空格/中文（Windows 上很常见）：不能被按空格拆成「包名 + 残路径」
      const specQuoted = parsePackageSpecs('"D:\\我的 项目\\requirements.txt"');
      check('requirements 路径：加引号时（含空格）原样保留',
        specQuoted.requirements === 'D:\\我的 项目\\requirements.txt' && specQuoted.packages.length === 0, JSON.stringify(specQuoted));
      const specBare = parsePackageSpecs('D:\\我的 项目\\requirements.txt');
      check('requirements 路径：没加引号（以盘符开头、含空格）也整条认出',
        specBare.requirements === 'D:\\我的 项目\\requirements.txt' && specBare.packages.length === 0, JSON.stringify(specBare));
      const specMixPath = parsePackageSpecs('requests "D:\\我的 项目\\requirements.txt"');
      check('requirements 路径：包名 + 带引号路径混写各就其位',
        specMixPath.packages.join(',') === 'requests' && specMixPath.requirements === 'D:\\我的 项目\\requirements.txt', JSON.stringify(specMixPath));
      const specMixKeep = parsePackageSpecs('requests requirements.txt');
      check('requirements 路径：包名 + 裸文件名仍是老行为',
        specMixKeep.packages.join(',') === 'requests' && specMixKeep.requirements === 'requirements.txt', JSON.stringify(specMixKeep));

      // —— JSON 参数 ——
      check('位置参数：JSON 数组原样用', JSON.stringify(parseJsonInput('[1,"a"]', 'array').value) === '[1,"a"]');
      check('位置参数：单个值自动包成数组', JSON.stringify(parseJsonInput('42', 'array').value) === '[42]');
      check('位置参数：留空 = []', JSON.stringify(parseJsonInput('', 'array').value) === '[]');
      check('关键字参数：JSON 对象', JSON.stringify(parseJsonInput('{"debug":true}', 'object').value) === '{"debug":true}');
      check('关键字参数写成数组时给提示（而不是静默吞掉）', !!parseJsonInput('[1]', 'object').error);
      check('非法 JSON 给提示（流程不崩）', !!parseJsonInput('{bad json}', 'array').error, JSON.stringify(parseJsonInput('{bad json}', 'array')));

      // —— stdout 解析 ——
      check('stdout 取最后一段 JSON（前面有日志也行）', JSON.stringify(parseLastJsonOutput('日志行\n{"a":1}')?.value) === '{"a":1}');
      check('stdout 里没有 JSON 时不算找到', parseLastJsonOutput('纯文本输出').found === false);
      check('多行 JSON 整段也能解析', JSON.stringify(parseLastJsonOutput('{\n  "a": 1\n}')?.value) === '{"a":1}');

      // —— 自定义模块结果信封 ——
      const env1 = parsePythonEnvelope('用户自己 print 的一行\n{"ok": true, "result": {"n": 2}}\n');
      check('结果信封：从后往前找到 ok 信封', env1?.ok === true && env1?.result?.n === 2, JSON.stringify(env1));
      const env2 = parsePythonEnvelope('{"ok": false, "error": "ValueError: 炸了"}');
      check('结果信封：失败带错误信息', env2?.ok === false && /ValueError/.test(String(env2?.error)));
      check('没有信封时返回 null（不会假装成功）', parsePythonEnvelope('随便的输出') === null);

      // —— 模块运行器脚本 ——
      const runner = buildModuleRunnerScript();
      check('运行器：参数从 stdin 读、结果打成 JSON 信封', runner.includes('sys.stdin.read()') && runner.includes('"ok": True'));
      check('运行器：用户 print 被重定向到 stderr（不污染结果）', runner.includes('redirect_stdout(sys.stderr)'));
      check('运行器：支持「类.方法」和 .py 文件路径', runner.includes('_resolve_function') && runner.includes('spec_from_file_location'));
      check('运行器：工作目录也进 sys.path（模块放工作目录能用）', runner.includes('os.getcwd()'));
      check('运行器：面板内容不进脚本（无插值、无 undefined）', !runner.includes('{{') && !runner.includes('undefined'));

      // —— 面板定义 ——
      const pyDefs: any[] = ['python.run', 'python.callModule', 'python.pipInstall', 'python.checkEnv', 'python.openModulesDir'].map(t => getActivityByType(t));
      check('五个 Python 组件都已注册到面板', pyDefs.every(d => !!d), JSON.stringify(pyDefs.map(d => d?.label)));
      check('Python 组件都挂在 python 类别下', pyDefs.every(d => d?.category === 'python'));
      check('组件面板里有 Python 分组', categories.some(c => c.key === 'python'));
      check('每个 Python 组件都有中文说明与输出', pyDefs.every(d => !!d?.description && (d?.outputs || []).length > 0));
    }

    console.log('\n[58] Python 主进程：解释器探测与 pip 参数（纯逻辑）');
    {
      check('版本号：py -3 --version', parsePythonVersion('Python 3.12.1') === '3.12.1');
      check('版本号：只带次版本也行', parsePythonVersion('Python 3.11') === '3.11');
      check('版本号：解析不了返回空串（不编造）', parsePythonVersion('not a python') === '');

      check('命令行参数：空格拆分', JSON.stringify(splitPythonArgs('a b c')) === '["a","b","c"]');
      check('命令行参数：引号里的空格不拆开', JSON.stringify(splitPythonArgs('"C:\\我的 目录\\a.txt" x')) === JSON.stringify(['C:\\我的 目录\\a.txt', 'x']), JSON.stringify(splitPythonArgs('"C:\\我的 目录\\a.txt" x')));
      check('命令行参数：JSON 数组原样用', JSON.stringify(splitPythonArgs('["a","b"]')) === '["a","b"]');
      check('命令行参数：JSON 数组里的非字符串也接', JSON.stringify(splitPythonArgs('[1,2]')) === '["1","2"]');
      check('命令行参数：留空 = 空数组', splitPythonArgs('   ').length === 0);

      check('模块目录：换行/分号都能拆、去掉引号', JSON.stringify(splitModuleDirs('D:\\py;E:\\lib\n"C:\\m"')) === JSON.stringify(['D:\\py', 'E:\\lib', 'C:\\m']), JSON.stringify(splitModuleDirs('D:\\py;E:\\lib\n"C:\\m"')));
      check('模块目录：空输入不崩', splitModuleDirs(undefined).length === 0);

      const pipArgs = buildPipInstallArgs({ packages: ['requests', 'pandas'], upgrade: true, userSite: true, mirrorUrl: 'https://x/simple' });
      check('pip 参数：装包 + 升级 + 用户目录 + 镜像', pipArgs.join(' ') === '-m pip install --disable-pip-version-check --no-input --upgrade --user -i https://x/simple requests pandas', pipArgs.join(' '));
      check('pip 参数：没给镜像就不加 -i', !buildPipInstallArgs({ packages: ['requests'] }).includes('-i'));
      check('pip 参数：requirements.txt 走 -r', buildPipInstallArgs({ requirements: 'D:\\py\\requirements.txt' }).join(' ').includes('-r D:\\py\\requirements.txt'));
      check('pip 参数：空包名被丢掉（不出空参数）', buildPipInstallArgs({ packages: ['', '  '] }).length === 5, JSON.stringify(buildPipInstallArgs({ packages: ['', '  '] })));

      check('装包结果：解析 Successfully installed 的包列表', JSON.stringify(parsePipInstalled('Successfully installed requests-2.32.3 urllib3-2.2.1').installed) === '["requests-2.32.3","urllib3-2.2.1"]');
      check('装包结果：已满足的条数单独计数', parsePipInstalled('Requirement already satisfied: requests\nRequirement already satisfied: pandas').alreadySatisfied === 2);
      check('装包成功判据：退出码 0 且没有 ERROR', pipSucceeded(0, 'Successfully installed x-1.0') === true);
      check('装包失败判据：找不到包算失败（哪怕退出码 0）', pipSucceeded(0, 'ERROR: Could not find a version that satisfies the requirement xxx') === false);
      check('装包失败判据：非 0 退出码算失败', pipSucceeded(1, 'ok') === false);
      check('pip list：JSON 格式解析', JSON.stringify(parsePipListOutput('[{"name":"requests","version":"2.32.3"}]')) === '[{"name":"requests","version":"2.32.3"}]');
      check('pip list：老版本 freeze 文本兜底', JSON.stringify(parsePipListOutput('requests==2.32.3\npandas==2.2.0\n')) === '[{"name":"requests","version":"2.32.3"},{"name":"pandas","version":"2.2.0"}]');
      check('pip list：空输出不崩', parsePipListOutput('').length === 0);

      // —— 子进程收输出：分块解码与截断都要如实（真起 node 打印，不是模拟）——
      const bigOut = await runProcess(process.execPath, ['-e', "process.stdout.write('汉'.repeat(200000))"], { timeoutMs: 60000 });
      check('大段中文输出不被管道分块劈成乱码（StringDecoder）',
        bigOut.stdout === '汉'.repeat(200000) && !bigOut.stdout.includes('\uFFFD'),
        `len=${bigOut.stdout.length} 替换字符=${bigOut.stdout.includes('\uFFFD')}`);
      const truncOut = await runProcess(process.execPath, ['-e', "process.stdout.write('x'.repeat(17 * 1024 * 1024))"], { timeoutMs: 60000 });
      check('超过 16MB 的输出会截断、并如实写明（不假装拿到全部）',
        truncOut.stdout.length <= 16 * 1024 * 1024 + 200 && /\[Free-RPA\] 输出超过 16MB，已截断/.test(truncOut.stdout) && truncOut.exitCode === 0,
        `len=${truncOut.stdout.length}`);
      const echoOut = await runProcess(process.execPath, ['-e', "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(s.toUpperCase()))"], { timeoutMs: 60000, stdin: '中文abc' });
      check('stdin 传参走 UTF-8（「调用自定义模块」的 JSON 参数靠它）', echoOut.stdout === '中文ABC', JSON.stringify(echoOut.stdout));

      // 应用商店别名（WindowsApps 里的 python.exe）跑起来会弹商店，探测时必须跳过
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'free-rpa-pypath-'));
      try {
        await fsp.mkdir(path.join(dir, 'Microsoft', 'WindowsApps'), { recursive: true });
        await fsp.mkdir(path.join(dir, 'real'), { recursive: true });
        await fsp.writeFile(path.join(dir, 'Microsoft', 'WindowsApps', 'python.exe'), '', 'utf-8');
        await fsp.writeFile(path.join(dir, 'real', 'python.exe'), '', 'utf-8');
        const found = pathCandidates('python', [path.join(dir, 'Microsoft', 'WindowsApps'), path.join(dir, 'real')].join(path.delimiter));
        check('解释器候选：跳过 WindowsApps 商店别名，只认真实 python.exe', found.length === 1 && found[0] === path.join(dir, 'real', 'python.exe'), JSON.stringify(found));
      } finally {
        await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
      }

      // —— 管道两端都在：主进程注册 + preload 暴露 + 执行器 + 界面入口 ——
      const pythonMgrSrc = fs.readFileSync(path.join(process.cwd(), 'electron', 'python-manager.ts'), 'utf-8');
      const preloadSrc = fs.readFileSync(path.join(process.cwd(), 'electron', 'preload.ts'), 'utf-8');
      const mainSrc = fs.readFileSync(path.join(process.cwd(), 'electron', 'main.ts'), 'utf-8');
      const pythonExecSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'engines', 'executors', 'python-executor.ts'), 'utf-8');
      const toolbarSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'Layout', 'Toolbar.tsx'), 'utf-8');
      const pythonModalSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'Python', 'PythonEnvModal.tsx'), 'utf-8');
      for (const ch of ['python:detect', 'python:run', 'python:pip-install', 'python:pip-list', 'python:pip-uninstall', 'python:modules-dir', 'python:open-modules-dir']) {
        check(`通道 ${ch} 主进程注册 + preload 暴露`, pythonMgrSrc.includes(`'${ch}'`) && preloadSrc.includes(`invoke('${ch}'`), ch);
      }
      // 1 处定义 + 2 处调用（编辑器 createWindow / 机器人模式）
      check('能力类 IPC 只注册一次，且编辑器与机器人模式都注册（导出的 EXE 里也能用）',
        (mainSrc.match(/registerCapabilityIPC\(\)/g) || []).length >= 3 && mainSrc.includes('if (capabilityIpcRegistered) return;'));
      check('执行器在缺桌面能力时降级提示而不是把流程带崩', pythonExecSrc.includes('需要 Electron 桌面版') && pythonExecSrc.includes("ctx.log('warn'"));
      check('工具栏挂了「Python 环境」面板入口', toolbarSrc.includes('PythonEnvModal') && toolbarSrc.includes('setPythonOpen(true)'));
      // 插件签名私钥只在本机 userData 生成，不能进入源码/安装包；旧版固定私钥对应 ID 必须自动淘汰。
      const mkSrc = fs.readFileSync(path.join(process.cwd(), 'electron', 'main.ts'), 'utf-8');
      const signingSrc = fs.readFileSync(path.join(process.cwd(), 'electron', 'extension-signing.ts'), 'utf-8');
      const extManifest = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'browser-extension', 'manifest.json'), 'utf-8'));
      const builderCfg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'electron-builder.json'), 'utf-8'));
      check('打包配置不包含 build-assets（签名私钥不进入安装包）',
        Array.isArray(builderCfg.files) && !builderCfg.files.some((f: any) => String(f).includes('build-assets')));
      check('浏览器插件源清单不再携带固定签名公钥', !Object.prototype.hasOwnProperty.call(extManifest, 'key'));
      check('主进程不再读取 build-assets 固定私钥，改用本机签名身份',
        mkSrc.includes('loadOrCreateExtensionSigningKey') && !mkSrc.includes('extension-key.pem'));
      check('签名身份模块含扩展 ID 算法与自动轮换保护',
        signingSrc.includes("'abcdefghijklmnop'[parseInt(c, 16)]") && signingSrc.includes('rotatedFromRetired')
        && signingSrc.includes("'fkbmcflmpmibhkelcmfenidfcfljfceh'"));
      const readmeSrc = fs.readFileSync(path.join(process.cwd(), 'README.md'), 'utf-8');
      check('README 写清了私钥只在本机自动生成、不放仓库也不放安装包',
        readmeSrc.includes('浏览器插件签名密钥') && readmeSrc.includes('自动生成')
        && readmeSrc.includes('不在仓库里，也不在安装包里'));
      const signDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'free-rpa-sign-'));
      try {
        const keyPath = path.join(signDir, 'key.pem');
        const first = loadOrCreateExtensionSigningKey(keyPath);
        const again = loadOrCreateExtensionSigningKey(keyPath);
        check('首次运行自动生成合法扩展 ID 与 RSA 公钥',
          /^[a-p]{32}$/.test(first.appId) && first.publicKeyBase64.length > 500);
        check('再次读取复用同一本机私钥与扩展 ID',
          first.appId === again.appId && first.publicKeyBase64 === again.publicKeyBase64 && !again.rotatedFromRetired);
        const source = { name: 'probe', version: '1.0.0' };
        const runtimeManifest = withExtensionPublicKey(source, first.publicKeyBase64);
        check('运行时 manifest 注入本机公钥且不修改源对象',
          runtimeManifest.key === first.publicKeyBase64 && !Object.prototype.hasOwnProperty.call(source, 'key'));
        const fakeOld = loadOrCreateExtensionSigningKey(path.join(signDir, 'old.pem'), []);
        const rotated = loadOrCreateExtensionSigningKey(path.join(signDir, 'old.pem'), [fakeOld.appId]);
        check('读到已退役旧 key 会自动轮换，不再复用泄露的扩展 ID',
          rotated.rotatedFromRetired === fakeOld.appId && rotated.appId !== fakeOld.appId);
      } finally {
        await fsp.rm(signDir, { recursive: true, force: true }).catch(() => {});
      }
      check('Python 环境面板真的调 electronAPI.python.*（探测/装包/卸载/列表/模块目录）',
        /electronAPI\?\.python/.test(pythonModalSrc) && pythonModalSrc.includes('pipInstall') && pythonModalSrc.includes('pipUninstall') && pythonModalSrc.includes('listPackages') && pythonModalSrc.includes('openModulesDir'));
    }

    console.log('\n[59] e2e 基建：打包版一律走统一入口 + 失败必须非零退出（复查抓到的「假绿 / 假通过」）');
    {
      const e2eCommon = require('./e2e-common.cjs');
      const e2eDir = path.join(process.cwd(), 'scripts');
      const suites = fs.readdirSync(e2eDir).filter((n) => /^e2e-.*\.cjs$/.test(n) && n !== 'e2e-common.cjs');
      const suiteSrc = suites.map((n) => ({ n, src: fs.readFileSync(path.join(e2eDir, n), 'utf-8') }));
      const exeSuites = suiteSrc.filter((s) => s.src.includes('FREE_RPA_EXE') || s.src.includes('resolveExe()'));
      check('凡是要起打包版的 e2e 都从统一入口解析（不再各自写死可能陈旧的副本）',
        exeSuites.length === 9 && exeSuites.every((s) => s.src.includes("require('./e2e-common.cjs').resolveExe()")),
        `走统一入口 ${exeSuites.filter((s) => s.src.includes("require('./e2e-common.cjs').resolveExe()")).length}/${exeSuites.length} 个`);
      if (process.platform === 'win32') {
        // 统一入口会把 System32 补进 PATH：不然各套件开头/结尾的 taskkill 是 ENOENT 被静默吞掉，残留实例清不掉
        let killErr: any = null;
        try { require('child_process').execFileSync('taskkill', ['/IM', 'free-rpa-no-such-process.exe'], { stdio: 'ignore' }); } catch (e: any) { killErr = e; }
        check('taskkill 按名字能解析（e2e-common 补了 System32，清理残留实例不会静默失效）', killErr?.code !== 'ENOENT', String(killErr?.code || killErr?.status || 'ok'));
      }
      check('没有任何套件还写死 D 盘旧路径（那是「测到旧构建还全绿」的源头）',
        suiteSrc.every((s) => !/D:\/自制RPA\/Free-RPA/.test(s.src)),
        suiteSrc.filter((s) => /D:\/自制RPA\/Free-RPA/.test(s.src)).map((s) => s.n).join(','));
      const exitOk = (src: string) => !/process\.exit\(0\)/.test(src) && !/process\.exitCode\s*=\s*0\b/.test(src)
        && (/failed \? 1 : 0/.test(src) || /failed === 0 \? 0 : 1/.test(src) || /exitCode = code/.test(src));
      const badExit = suiteSrc.filter((s) => !exitOk(s.src));
      check('每个 e2e 套件失败时都以非零码退出（否则串行脚本 / CI 会把失败当成功）',
        badExit.length === 0, badExit.map((s) => s.n).join(','));
      const exeSpawning = suiteSrc.filter((s) => s.src.includes("require('./e2e-common.cjs').resolveExe()"));
      const noCleanup = exeSpawning.filter((s) => ((s.src.match(/'\/IM', 'Free-RPA\.exe'/g) || []).length < 2) && !/process\.on\('exit'/.test(s.src));
      check('起打包版的 e2e 跑完会清残留实例（≥2 处 taskkill 或 exit 钩子），不把进程留给下一套件',
        noCleanup.length === 0, noCleanup.map((s) => s.n).join(','));

      // 「选哪份构建」的逻辑：构建时间看 resources/app.asar（exe 自身时间戳会被搬运/杀软改掉）
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'free-rpa-e2e-exe-'));
      try {
        const base = Math.floor(Date.now() / 1000) - 7200;
        const mkBuild = async (name: string, exeSec: number, asarSec: number) => {
          const root = path.join(dir, name);
          await fsp.mkdir(path.join(root, 'resources'), { recursive: true });
          await fsp.writeFile(path.join(root, 'Free-RPA.exe'), '');
          await fsp.writeFile(path.join(root, 'resources', 'app.asar'), '');
          await fsp.utimes(path.join(root, 'Free-RPA.exe'), exeSec, exeSec);
          await fsp.utimes(path.join(root, 'resources', 'app.asar'), asarSec, asarSec);
          return path.join(root, 'Free-RPA.exe');
        };
        const oldExe = await mkBuild('old', base + 1800, base); // 旧构建：exe 文件时间反而更新（拷贝/杀软改过时间戳）
        const newExe = await mkBuild('new', base + 60, base + 3600); // 新构建：asar 更晚
        check('构建时间以 resources/app.asar 为准（exe 自身时间戳会被搬运改掉）',
          Math.round(e2eCommon.buildTime(oldExe)) === base * 1000, String(e2eCommon.buildTime(oldExe)));
        check('自动挑「构建更新」的那份，而不是文件时间戳更新的 / 顺序靠前的',
          e2eCommon.chooseFreshest([oldExe, newExe]) === newExe && e2eCommon.chooseFreshest([newExe, oldExe]) === newExe);
        check('两份都不存在 → 返回 null（由调用方报错，不静默跑空）',
          e2eCommon.chooseFreshest([path.join(dir, 'nope', 'Free-RPA.exe')]) === null);
        const picked = e2eCommon.resolveExe(() => {});
        check('默认解析出的打包版真实存在（解析不到会明确报错）', !!picked && fs.existsSync(picked), picked);
      } finally {
        await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }
}
