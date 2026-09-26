/**
 * 流程级端到端测试：按用户画布保存的流程 JSON 结构搭建完整自动化流程，
 * 经 WorkflowEngine 真实执行并断言产物（文件内容 / 变量）。
 */
import http from 'node:http';
import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { WorkflowEngine } from '../src/engines/execution-engine';
import { validateFlow } from '../src/utils/flow-validator';
import type { Node, Edge } from '@xyflow/react';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name} ${detail}`); }
}

function node(id: string, activityType: string, config: Record<string, any> = {}, label?: string): Node {
  return { id, type: 'base', position: { x: 0, y: 0 }, data: { label: label || id, activityType, config } } as Node;
}
function startNode(): Node {
  return { id: 'start', type: 'startEnd', position: { x: 0, y: 0 }, data: { label: '开始', activityType: 'start' } } as Node;
}
function endNode(id = 'end'): Node {
  return { id, type: 'startEnd', position: { x: 0, y: 0 }, data: { label: '结束', activityType: 'flow.end' } } as Edge as Node;
}
function edge(source: string, target: string, sourceHandle?: string): Edge {
  return { id: `${source}->${target}:${sourceHandle || ''}`, source, target, sourceHandle } as Edge;
}
function flow(nodes: Node[], edges: Edge[], vars: Record<string, any> = {}) {
  return {
    nodes, edges,
    variables: Object.entries(vars).map(([name, defaultValue]) => ({
      name, type: (typeof defaultValue === 'number' ? 'number' : 'string') as any, defaultValue,
    })),
  };
}

async function runFlow(flowJson: any) {
  const v = validateFlow(flowJson.nodes, flowJson.edges);
  const engine = new WorkflowEngine();
  engine.load(flowJson.nodes, flowJson.edges, flowJson.variables || []);
  const order: string[] = [];
  let error: any = null;
  try {
    await engine.run({ onNodeStart: (id: string) => order.push(id) });
  } catch (e: any) { error = e; }
  return { vars: engine.getRuntimeVars(), error, order, validation: v };
}

export async function runE2E() {
  // 本地 HTTP API 服务器
  let server: http.Server | null = null;
  let port = 0;
  server = http.createServer((req, res) => {
    if (req.url === '/api/data') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ code: 0, data: { city: '乌鲁木齐', temp: 23, items: [1, 2, 3] } }));
    } else if (req.url === '/api/fail') {
      res.writeHead(500); res.end('server exploded');
    } else { res.writeHead(404); res.end('{}'); }
  });
  await new Promise<void>(r => server!.listen(0, '127.0.0.1', () => r()));
  server.unref();
  port = (server.address() as any).port;
  const base = `http://127.0.0.1:${port}`;
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'free-rpa-e2e-'));

  // 模拟桌面版文件 IPC（真实实现走主进程 fs，这里直连 fs 等价）
  const g: any = globalThis;
  g.window = {
    electronAPI: {
      readFile: async (p: string) => fsp.readFile(p, 'utf-8'),
      writeFile: async (p: string, c: string) => { await fsp.writeFile(p, c, 'utf-8'); return { success: true }; },
    },
  };

  try {
    console.log('\n[E2E-1] 数据采集流程：HTTP GET → JSON解析 → 条件分支 → 报告落盘');
    {
      const report = path.join(tmpDir, 'report1.txt');
      const f = flow(
        [
          startNode(),
          node('get', 'http.get', { url: `${base}/api/data` }),
          node('parse', 'data.jsonParse', { input: '{{http_get_body}}', path: 'data', resultVariable: 'info' }),
          node('cond', 'flow.condition', { condition: 'info.city !== ""' }),
          node('ok', 'data.setVariable', { name: 'summary', value: 'info.city + " " + info.temp + "度"' }),
          node('write', 'file.writeFile', { filePath: report, content: '{{summary}}' }),
          endNode(),
        ],
        [
          edge('start', 'get'), edge('get', 'parse'), edge('parse', 'cond'),
          edge('cond', 'ok', 'true'), edge('cond', 'end', 'false'), edge('ok', 'write'), edge('write', 'end'),
        ],
      );
      const v = runFlow ? await runFlow(f) : null;
      check('校验通过（无 error 级问题）', v!.validation.errors.length === 0, JSON.stringify(v!.validation.errors));
      check('流程无异常跑完', !v!.error, v!.error?.message);
      const content = await fsp.readFile(report, 'utf-8');
      check('报告内容正确（变量插值落盘）', content === '乌鲁木齐 23度', JSON.stringify(content));
      // 注意：data.jsonParse 的 json 配置引用了 http_get_body（引擎输出变量）
      void v;
    }

    console.log('\n[E2E-2] 异常处理流程：请求失败 → catch 分支 → 错误报告');
    {
      const report = path.join(tmpDir, 'report2.txt');
      const f = flow(
        [
          startNode(),
          node('try', 'flow.try'),
          node('get', 'http.get', { url: `${base}/api/fail`, timeout: 5 }),
          node('catch', 'data.setVariable', { name: 'errMsg', value: '"请求失败: " + _error' }),
          node('write', 'file.writeFile', { filePath: report, content: '{{errMsg}}' }),
          node('fin', 'data.setVariable', { name: 'finallyRun', value: '1' }),
          endNode(),
        ],
        [
          edge('start', 'try'),
          edge('try', 'get', 'try'), edge('try', 'catch', 'catch'), edge('try', 'fin', 'finally'),
          edge('catch', 'write'), edge('write', 'end'), edge('fin', 'end'),
        ],
      );
      const v = await runFlow(f);
      check('引擎不因主路径失败而中断', !v.error, v.error?.message);
      check('catch 分支已执行', v.order.includes('catch'));
      check('finally 分支已执行', v.order.includes('fin'));
      const content = await fsp.readFile(report, 'utf-8');
      check('错误信息写入报告', content.includes('请求失败'), JSON.stringify(content));
    }

    console.log('\n[E2E-3] 循环统计流程：For循环累加 + While哨兵 + 条件路由');
    {
      const report = path.join(tmpDir, 'report3.txt');
      const f = flow(
        [
          startNode(),
          node('init', 'data.setVariable', { name: 'total', value: '0' }),
          node('loop', 'flow.for', { count: '5', variable: 'i' }),
          node('add', 'data.setVariable', { name: 'total', value: 'total + i + 1' }),
          node('afterLoop', 'data.setVariable', { name: 'status', value: 'total >= 15 ? "达标" : "未达标"' }),
          node('write', 'file.writeFile', { filePath: report, content: '{{status}}:{{total}}' }),
          endNode(),
        ],
        [
          edge('start', 'init'), edge('init', 'loop'), edge('loop', 'add', 'loop'), edge('loop', 'afterLoop', 'done'),
          edge('afterLoop', 'write'), edge('write', 'end'),
        ],
      );
      const v = await runFlow(f);
      check('循环体执行 5 次', v.order.filter(x => x === 'add').length === 5, JSON.stringify(v.order));
      check('累加结果 total=15', v.vars.total === 15, JSON.stringify(v.vars.total));
      check('条件路由到"达标"', v.vars.status === '达标', JSON.stringify(v.vars.status));
      const content = await fsp.readFile(report, 'utf-8');
      check('统计报告落盘', content === '达标:15', JSON.stringify(content));
    }

    console.log('\n[E2E-4] CSV 报表流程：读取本地CSV → 数据汇总 → 落盘');
    {
      const csvFile = path.join(tmpDir, 'sales.csv');
      const report = path.join(tmpDir, 'report4.txt');
      await fsp.writeFile(csvFile, 'name,score\n张三,90\n李四,85\n王五,100\n', 'utf-8');
      const f = flow(
        [
          startNode(),
          node('read', 'file.readCsv', { path: csvFile, delimiter: ',' }),
          node('calc', 'data.expression', { expression: 'file_readCsv_data.reduce((s,r)=>s+Number(r.score),0)', resultVariable: 'sumScore' }),
          node('avg', 'data.setVariable', { name: 'avgScore', value: 'Math.round(sumScore / file_readCsv_data.length)' }),
          node('write', 'file.writeFile', { filePath: report, content: '总分={{sumScore}},平均={{avgScore}}' }),
          endNode(),
        ],
        [edge('start', 'read'), edge('read', 'calc'), edge('calc', 'avg'), edge('avg', 'write'), edge('write', 'end')],
      );
      const v = await runFlow(f);
      check('CSV 读取并汇总 总分=275', v.vars.sumScore === 275, JSON.stringify(v.vars.sumScore));
      check('平均分=92', v.vars.avgScore === 92, JSON.stringify(v.vars.avgScore));
      const content = await fsp.readFile(report, 'utf-8');
      check('报表插值落盘', content === '总分=275,平均=92', JSON.stringify(content));
    }

    console.log('\n[E2E-5] 子流程集成：主流程采集 → 子流程加工 → 结果映射');
    {
      const report = path.join(tmpDir, 'report5.txt');
      const subFile = path.join(tmpDir, 'sub.rpa.json');
      // 子流程：接收 rawData 变量 → 解析 → 输出 summary
      const sub = flow(
        [
          startNode(),
          node('parse', 'data.jsonParse', { json: '{{rawData}}', path: 'data', resultVariable: 'd' }),
          node('calc', 'data.setVariable', { name: 'summary', value: 'd.city + "-" + d.temp' }),
          endNode(),
        ],
        [edge('start', 'parse'), edge('parse', 'calc'), edge('calc', 'end')],
        { rawData: '' },
      );
      await fsp.writeFile(subFile, JSON.stringify(sub), 'utf-8');

      const f = flow(
        [
          startNode(),
          node('get', 'http.get', { url: `${base}/api/data` }),
          node('stage', 'data.setVariable', { name: 'rawData', value: '{{http_get_body}}' }),
          node('sub', 'flow.subprocess', { file: subFile, inputVars: 'rawData', outputVars: 'finalSummary=summary' }),
          node('write', 'file.writeFile', { filePath: report, content: '{{finalSummary}}' }),
          endNode(),
        ],
        [edge('start', 'get'), edge('get', 'stage'), edge('stage', 'sub'), edge('sub', 'write'), edge('write', 'end')],
      );
      const v = await runFlow(f);
      check('子流程执行成功', !v.error, v.error?.message || JSON.stringify(v.vars));
      const content = await fsp.readFile(report, 'utf-8');
      check('子流程结果映射回主流程并落盘', content === '乌鲁木齐-23', JSON.stringify(content));
    }

    console.log('\n[E2E-6] While 哨兵流程：条件驱动 + 安全上限');
    {
      const f = flow(
        [
          startNode(),
          node('init', 'data.setVariable', { name: 'n', value: '0' }),
          node('loop', 'flow.while', { condition: 'n < 4' }),
          node('body', 'data.setVariable', { name: 'n', value: 'n + 1' }),
          endNode(),
        ],
        [edge('start', 'init'), edge('init', 'loop'), edge('loop', 'body', 'loop'), edge('loop', 'end', 'done')],
      );
      const v = await runFlow(f);
      check('While 收敛 n=4', v.vars.n === 4, JSON.stringify(v.vars.n));
      check('流程正常结束', !v.error);
    }
  } finally {
    delete g.window;
    if (server) { (server as any).closeAllConnections?.(); server.close(); }
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }

  console.log(`\nE2E 结果: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) process.exitCode = 1;
}
