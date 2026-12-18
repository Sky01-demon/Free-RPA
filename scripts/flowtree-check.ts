/**
 * 清单模式结构模型 + 引擎新语义的针对性检查。
 * 运行：node scripts/run-flowtree-check.mjs
 */
import { WorkflowEngine } from '../src/engines/execution-engine';
import { registerExecutor } from '../src/engines/executors/activity-router';
import {
  anchorBefore, buildFlowTree, canonicalizeEdges, findBlock, insertStep, moveStep, removeStep, pasteStep, duplicateStep,
  freeSpotNear, subtreeIdsOf, type StepTarget,
} from '../src/utils/flow-tree';
import { layoutFlow } from '../src/utils/flow-layout';
import type { Node, Edge } from '@xyflow/react';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.error(`  ✗ ${name} ${detail}`); }
}
const node = (id: string, activityType: string, config: Record<string, any> = {}): Node =>
  ({ id, type: 'base', position: { x: 400, y: 0 }, data: { label: id, activityType, config } } as Node);
const edge = (source: string, target: string, sourceHandle?: string): Edge =>
  ({ id: `${source}->${target}:${sourceHandle || ''}`, source, target, sourceHandle } as Edge);
const ROOT: StepTarget = { parentId: null, handle: null, index: -1 };
/** "a->b" / "a->b@loop" 这样的简写，方便断言连线 */
const wires = (edges: Edge[]) =>
  edges.map(e => `${e.source}->${e.target}@${e.sourceHandle || 'default'}`).sort().join(' | ');
const ids = (block: any): string[] => block.steps.map((s: any) => s.id).join(',');
const has = (edges: Edge[], s: string, t: string, h = 'default') =>
  edges.some(e => e.source === s && e.target === t && (e.sourceHandle || 'default') === h);

async function runOrder(nodes: Node[], edges: Edge[], opts: any = {}) {
  const engine = new WorkflowEngine();
  engine.load(nodes, edges, [], []);
  const order: string[] = [];
  let error: any = null;
  try {
    await engine.run({ onNodeStart: (id) => order.push(id), ...opts });
  } catch (e: any) { error = e; }
  return { order, error, logs: [] as string[] };
}

async function main() {
  // ───────────────────────── 建树 ─────────────────────────
  console.log('\n[1] 建树');
  {
    const nodes = [node('start', 'start'), node('a', 'noop.a'), node('b', 'noop.b')];
    const tree = buildFlowTree(nodes, [edge('start', 'a'), edge('a', 'b')]);
    check('主流程按连线顺序排出来', ids(tree.root) === 'a,b', ids(tree.root));
    check('序号从 1 起', tree.order.get('a') === 1 && tree.order.get('b') === 2);
    check('开始节点不在步骤里', !tree.order.has('start') && tree.startId === 'start');
  }
  {
    const nodes = [node('start', 'start'), node('loop', 'flow.for'), node('x', 'noop.x'), node('y', 'noop.y'), node('z', 'noop.z')];
    const edges = [edge('start', 'loop'), edge('loop', 'x', 'loop'), edge('x', 'y'), edge('loop', 'z', 'done')];
    const tree = buildFlowTree(nodes, edges);
    const loop = tree.root.steps[0];
    check('循环体进到内嵌块', loop.id === 'loop' && loop.blocks.length === 1 && loop.blocks[0].label === '循环体' && ids(loop.blocks[0]) === 'x,y');
    check('循环完成后回到主流程', tree.root.steps[1]?.id === 'z');
    check('块能用 (容器, 出口) 定位', findBlock(tree, { parentId: 'loop', handle: 'loop' }) === loop.blocks[0]);
    check('子树 = 容器 + 块里的全部步骤', [...subtreeIdsOf(tree, 'loop')].sort().join() === 'loop,x,y');
    check('叶子步骤的子树只有自己', [...subtreeIdsOf(tree, 'z')].join() === 'z');
  }
  {
    const nodes = [node('start', 'start'), node('c', 'flow.condition'), node('t', 'noop.t'), node('f', 'noop.f'), node('n', 'noop.n')];
    const edges = [edge('start', 'c'), edge('c', 't', 'true'), edge('c', 'f', 'false'), edge('c', 'n', 'done')];
    const tree = buildFlowTree(nodes, edges);
    const c = tree.root.steps[0];
    check('条件判断有两个块', c.blocks.map(b => `${b.handle}:${b.label}:${ids(b)}`).join(' ') === 'true:满足:t false:不满足:f');
    check('「继续」出口接到块后面', tree.root.steps[1]?.id === 'n' && !c.jumpTo);
  }
  {
    const nodes = [node('start', 'start'), node('a', 'noop.a'), node('lost1', 'noop.l1'), node('lost2', 'noop.l2')];
    const edges = [edge('start', 'a'), edge('lost1', 'lost2')];
    const tree = buildFlowTree(nodes, edges);
    check('没接进流程的节点按链归到「未接入」', tree.orphans.length === 1 && ids(tree.orphans[0]) === 'lost1,lost2', JSON.stringify(tree.orphans.map(b => [b.key, ids(b)])) + ' root=' + ids(tree.root));
    const noStart = buildFlowTree([node('a', 'noop.a')], []);
    check('没有开始节点时全部算未接入', noStart.orphans.length === 1 && noStart.startId === null);
  }

  // ───────────────── 画布形状 → 清单形状 ─────────────────
  console.log('\n[2] 画布上的菱形条件');
  {
    const nodes = [node('start', 'start'), node('c', 'flow.condition', { condition: '{{x}} > 0' }), node('t', 'noop.t'), node('f', 'noop.f'), node('j', 'noop.j')];
    const diamond = [edge('start', 'c'), edge('c', 't', 'true'), edge('c', 'f', 'false'), edge('t', 'j'), edge('f', 'j')];
    const { edges, changed } = canonicalizeEdges(nodes, diamond);
    check('认出菱形并捋顺', changed && has(edges, 'c', 'j', 'done') && !has(edges, 't', 'j') && !has(edges, 'f', 'j'), wires(edges));
    const tree = buildFlowTree(nodes, diamond);
    const c = tree.root.steps[0];
    check('清单里显示成：两支 + 块后面的汇合点', ids(c.blocks[0]) === 't' && ids(c.blocks[1]) === 'f' && tree.root.steps[1]?.id === 'j');
    // 执行顺序不变（条件走变量：直接给引擎塞变量）
    for (const [label, x] of [['真', 1], ['假', -1]] as const) {
      const e1 = new WorkflowEngine(); e1.load(nodes, diamond, [{ name: 'x', type: 'number', defaultValue: x }], []);
      const o1: string[] = []; try { await e1.run({ onNodeStart: id => o1.push(id) }); } catch { /* ignore */ }
      const e2 = new WorkflowEngine(); e2.load(nodes, edges, [{ name: 'x', type: 'number', defaultValue: x }], []);
      const o2: string[] = []; try { await e2.run({ onNodeStart: id => o2.push(id) }); } catch { /* ignore */ }
      check(`分支为${label}：捋顺前后执行顺序一样`, o1.join() === o2.join() && o2.includes('j'), `${o1.join()} vs ${o2.join()}`);
    }
  }
  {
    const nodes = [node('start', 'start'), node('c', 'flow.condition'), node('t', 'noop.t'), node('j', 'noop.j')];
    const oneSide = [edge('start', 'c'), edge('c', 't', 'true'), edge('t', 'j')];
    const { edges, changed } = canonicalizeEdges(nodes, oneSide);
    check('只有一支有内容时不改（空分支原本是到此为止）', !changed && edges === oneSide);
  }
  {
    // 异常处理：最后执行连着汇合点 → 不改
    const nodes = [node('start', 'start'), node('ty', 'flow.try'), node('a', 'noop.a'), node('b', 'noop.b'), node('fi', 'noop.fi'), node('j', 'noop.j')];
    const es = [edge('start', 'ty'), edge('ty', 'a', 'try'), edge('ty', 'b', 'catch'), edge('ty', 'fi', 'finally'), edge('a', 'j'), edge('b', 'j'), edge('fi', 'j')];
    check('「最后执行」不空时不动它', !canonicalizeEdges(nodes, es).changed);
    const es2 = [edge('start', 'ty'), edge('ty', 'a', 'try'), edge('ty', 'b', 'catch'), edge('a', 'j'), edge('b', 'j')];
    const r2 = canonicalizeEdges(nodes, es2);
    check('异常处理两支汇合也会捋顺', r2.changed && has(r2.edges, 'ty', 'j', 'done') && !has(r2.edges, 'a', 'j'), wires(r2.edges));
  }
  {
    // 只往「正常流程」里放了一步（清单里最常见的样子）：不是汇合，不能动
    const nodes = [node('start', 'start'), node('ty', 'flow.try'), node('js', 'noop.js')];
    const es = [edge('start', 'ty'), edge('ty', 'js', 'try')];
    const r = canonicalizeEdges(nodes, es);
    check('只有「正常流程」有内容的异常处理不被当成汇合', !r.changed, wires(r.edges));
    const tree = buildFlowTree(nodes, es);
    check('这一步显示在「正常流程」块里', ids(tree.root) === 'ty' && tree.root.steps[0].blocks.map(b => `${b.handle}:${ids(b)}`).join(' ') === 'try:js catch: finally:');
    check('拖进空块：连线接到容器的「正常流程」出口', insertStep([node('start', 'start'), node('ty', 'flow.try')], [edge('start', 'ty')], node('js', 'noop.js'), { parentId: 'ty', handle: 'try', index: -1 }).edges.some(e => e.source === 'ty' && e.target === 'js' && e.sourceHandle === 'try'));
  }
  {
    // 嵌套菱形：由内向外
    const nodes = [node('start', 'start'), node('c1', 'flow.condition'), node('c2', 'flow.condition'), node('a', 'noop.a'), node('b', 'noop.b'), node('j2', 'noop.j2'), node('x', 'noop.x'), node('j1', 'noop.j1')];
    const es = [edge('start', 'c1'), edge('c1', 'c2', 'true'), edge('c2', 'a', 'true'), edge('c2', 'b', 'false'), edge('a', 'j2'), edge('b', 'j2'), edge('c1', 'x', 'false'), edge('x', 'j1'), edge('j2', 'j1')];
    const r = canonicalizeEdges(nodes, es);
    check('嵌套的菱形内外都捋顺', has(r.edges, 'c2', 'j2', 'done') && has(r.edges, 'c1', 'j1', 'done') && !has(r.edges, 'j2', 'j1') && !has(r.edges, 'x', 'j1'), wires(r.edges));
    const tree = buildFlowTree(nodes, es);
    const c1 = tree.root.steps[0];
    check('嵌套清单：外层的「不满足」里是 x，汇合点排在块后', ids(c1.blocks[1]) === 'x' && tree.root.steps[1]?.id === 'j1');
    check('嵌套清单：里层条件在外层的「满足」支里', c1.blocks[0].steps[0]?.id === 'c2' && ids(c1.blocks[0].steps[0].blocks[0]) === 'a');
  }

  // ───────────────────────── 插入 ─────────────────────────
  console.log('\n[3] 插入');
  const linear = () => {
    const nodes = [node('start', 'start'), node('a', 'noop.a'), node('b', 'noop.b'), node('c', 'noop.c')];
    const edges = [edge('start', 'a'), edge('a', 'b'), edge('b', 'c')];
    return { nodes, edges };
  };
  {
    const { nodes, edges } = linear();
    const r = insertStep(nodes, edges, node('n', 'noop.n'), { parentId: null, handle: null, index: 1 });
    check('插到两步之间：上下游自动接好', r.ok && wires(r.edges) === 'a->n@default | b->c@default | n->b@default | start->a@default', wires(r.edges));
  }
  {
    const { nodes, edges } = linear();
    const r = insertStep(nodes, edges, node('n', 'noop.n'), { parentId: null, handle: null, index: 0 });
    check('插到最前面：接在开始节点后面', r.ok && has(r.edges, 'start', 'n') && has(r.edges, 'n', 'a') && !has(r.edges, 'start', 'a'), wires(r.edges));
  }
  {
    const { nodes, edges } = linear();
    const r = insertStep(nodes, edges, node('n', 'noop.n'), ROOT);
    check('追加到末尾', r.ok && has(r.edges, 'c', 'n') && r.nodes.length === 5, wires(r.edges));
  }
  {
    const { nodes, edges } = linear();
    check('空流程第一步', insertStep([node('start', 'start')], [], node('n', 'noop.n'), ROOT).ok);
  }
  {
    const nodes = [node('start', 'start'), node('loop', 'flow.for'), node('x', 'noop.x'), node('y', 'noop.y'), node('z', 'noop.z')];
    const edges = [edge('start', 'loop'), edge('loop', 'x', 'loop'), edge('x', 'y'), edge('loop', 'z', 'done')];
    const first = insertStep(nodes, edges, node('n', 'noop.n'), { parentId: 'loop', handle: 'loop', index: 0 });
    check('插到循环体最前面：容器的「循环体」出口指向它', first.ok && has(first.edges, 'loop', 'n', 'loop') && has(first.edges, 'n', 'x') && !has(first.edges, 'loop', 'x', 'loop'), wires(first.edges));
    const last = insertStep(nodes, edges, node('n', 'noop.n'), { parentId: 'loop', handle: 'loop', index: -1 });
    check('插到循环体末尾：接在体里最后一步后面，不影响「循环完成」', last.ok && has(last.edges, 'y', 'n') && has(last.edges, 'loop', 'z', 'done') && !has(last.edges, 'n', 'z'), wires(last.edges));
    const after = insertStep(nodes, edges, node('n', 'noop.n'), { parentId: null, handle: null, index: 1 });
    check('插到循环后面：接到「循环完成」和下一步之间', after.ok && has(after.edges, 'loop', 'n', 'done') && has(after.edges, 'n', 'z') && !has(after.edges, 'loop', 'z', 'done'), wires(after.edges));
    const emptyLoop = [node('start', 'start'), node('loop', 'flow.for')];
    const es = [edge('start', 'loop')];
    const tree0 = buildFlowTree(emptyLoop, es);
    check('空的循环体在清单里是个空块', tree0.root.steps[0]?.blocks[0]?.steps.length === 0);
    const intoEmpty = insertStep(emptyLoop, es, node('n', 'noop.n'), { parentId: 'loop', handle: 'loop', index: -1 });
    check('拖进空循环体', intoEmpty.ok && has(intoEmpty.edges, 'loop', 'n', 'loop'), wires(intoEmpty.edges));
  }
  {
    const nodes = [node('start', 'start'), node('a', 'noop.a'), node('end', 'flow.end'), node('b', 'noop.b')];
    const edges = [edge('start', 'a'), edge('a', 'end'), edge('end', 'b')];
    const tree = buildFlowTree(nodes, edges);
    check('「流程结束」后面的步骤不算在流程里（引擎也走不到它）', ids(tree.root) === 'a,end' && tree.orphans.map(ids).join(';') === 'b', ids(tree.root) + ' / ' + tree.orphans.map(ids).join(';'));
    const after = insertStep(nodes, edges, node('n', 'noop.n'), { parentId: null, handle: null, index: -1 });
    check('「加到末尾」会落在「流程结束」前面', after.ok && has(after.edges, 'a', 'n') && has(after.edges, 'n', 'end'), wires(after.edges));
    const afterEnd = insertStep(nodes, edges, node('n', 'noop.n'), { parentId: null, handle: null, index: 9 });
    check('落点写得很靠后也不会跑到「流程结束」后面', afterEnd.ok && !has(afterEnd.edges, 'end', 'n') && has(afterEnd.edges, 'n', 'end'), wires(afterEnd.edges));
    const before = insertStep(nodes, edges, node('n', 'noop.n'), { parentId: null, handle: null, index: 1 });
    check('「流程结束」前面可以插', before.ok && has(before.edges, 'a', 'n') && has(before.edges, 'n', 'end'), wires(before.edges));
    // 流程以「流程结束」收尾（录制生成的流程、画布上手连的流程都是这样）
    const endFirst = [edge('start', 'a'), edge('a', 'end')];
    const addEnd = insertStep(nodes, endFirst, node('n', 'noop.n'), ROOT);
    check('流程以「流程结束」收尾时，「加到末尾」落在它前面', addEnd.ok && has(addEnd.edges, 'a', 'n') && has(addEnd.edges, 'n', 'end') && !has(addEnd.edges, 'end', 'n'), wires(addEnd.edges));
    check('新节点在画布上挨着「结束」前面的那一步', anchorBefore(nodes, endFirst, ROOT) === 'a', String(anchorBefore(nodes, endFirst, ROOT)));
    const away = moveStep(nodes, edges, 'b', { parentId: null, handle: null, index: 1 });
    check('把排在它后面的步骤挪到它前面，就接进流程了', away.ok && has(away.edges, 'a', 'b') && has(away.edges, 'b', 'end') && !has(away.edges, 'end', 'b'), wires(away.edges));
  }

  // ───────────────────────── 移动 ─────────────────────────
  console.log('\n[4] 移动');
  {
    const nodes = [node('start', 'start'), node('loop', 'flow.for'), node('x', 'noop.x'), node('y', 'noop.y'), node('z', 'noop.z')];
    const edges = [edge('start', 'loop'), edge('loop', 'x', 'loop'), edge('x', 'y'), edge('loop', 'z', 'done')];
    const into = moveStep(nodes, edges, 'z', { parentId: 'loop', handle: 'loop', index: -1 });
    check('把循环后面的步骤拖进循环体', into.ok && has(into.edges, 'y', 'z') && !into.edges.some(e => e.source === 'loop' && e.sourceHandle === 'done'), wires(into.edges));
    check('拖进去之后清单：主流程只剩循环，体里 x,y,z', (() => { const t = buildFlowTree(nodes, into.edges); return t.root.steps.length === 1 && ids(t.root.steps[0].blocks[0]) === 'x,y,z'; })());
    const out = moveStep(nodes, edges, 'x', { parentId: null, handle: null, index: 0 });
    check('把循环体第一步拖到主流程最前面', out.ok && has(out.edges, 'start', 'x') && has(out.edges, 'x', 'loop') && has(out.edges, 'loop', 'y', 'loop') && !has(out.edges, 'loop', 'x', 'loop'), wires(out.edges));
    check('拖出来之后：x 在最前面，体里只剩 y', (() => { const t = buildFlowTree(nodes, out.edges); return ids(t.root) === 'x,loop,z' && ids(t.root.steps[1].blocks[0]) === 'y'; })());
    const selfDrop = moveStep(nodes, edges, 'loop', { parentId: 'loop', handle: 'loop', index: 0 });
    check('不能把循环拖进它自己里面', !selfDrop.ok && !!selfDrop.reason, JSON.stringify(selfDrop.reason));
    const noop1 = moveStep(nodes, edges, 'x', { parentId: 'loop', handle: 'loop', index: 0 });
    const noop2 = moveStep(nodes, edges, 'x', { parentId: 'loop', handle: 'loop', index: 1 });
    check('拖到自己前面 / 后面 = 没动（连线对象都不变）', noop1.ok && noop2.ok && noop1.edges === edges && noop2.edges === edges);
    const swap = moveStep(nodes, edges, 'y', { parentId: 'loop', handle: 'loop', index: 0 });
    check('同块里换位置：y 排到 x 前面', swap.ok && has(swap.edges, 'loop', 'y', 'loop') && has(swap.edges, 'y', 'x'), wires(swap.edges));
  }
  {
    const { nodes, edges } = linear();
    const up = moveStep(nodes, edges, 'c', { parentId: null, handle: null, index: 1 });
    check('主流程里把 c 挪到 b 前面', up.ok && wires(up.edges) === 'a->c@default | c->b@default | start->a@default', wires(up.edges));
  }
  {
    const nodes = [node('start', 'start'), node('a', 'noop.a'), node('lost', 'noop.lost')];
    const edges = [edge('start', 'a'), edge('lost', 'a')];
    const r = moveStep(nodes, edges, 'lost', ROOT);
    check('把「未接入」的步骤拖到流程末尾', r.ok && has(r.edges, 'a', 'lost') && !has(r.edges, 'lost', 'a'), wires(r.edges));
    check('拖回流程后不再算未接入', buildFlowTree(nodes, r.edges).orphans.length === 0);
  }
  {
    // 带着内嵌块一起挪
    const nodes = [node('start', 'start'), node('a', 'noop.a'), node('loop', 'flow.for'), node('x', 'noop.x'), node('b', 'noop.b')];
    const edges = [edge('start', 'a'), edge('a', 'loop'), edge('loop', 'x', 'loop'), edge('loop', 'b', 'done')];
    const r = moveStep(nodes, edges, 'loop', { parentId: null, handle: null, index: 0 });
    check('挪动容器：整块一起走，循环体的连线还在', r.ok && has(r.edges, 'loop', 'x', 'loop') && has(r.edges, 'start', 'loop') && has(r.edges, 'loop', 'a', 'done') && has(r.edges, 'a', 'b'), wires(r.edges));
  }

  // ───────────────────────── 删除 ─────────────────────────
  console.log('\n[5] 删除');
  {
    const { nodes, edges } = linear();
    const r = removeStep(nodes, edges, 'b');
    check('删中间一步：上下游接上', r.ok && r.removed === 1 && wires(r.edges) === 'a->c@default | start->a@default' && r.nodes.length === 3, wires(r.edges));
    const first = removeStep(nodes, edges, 'a');
    check('删第一步：开始节点接到下一步', first.ok && has(first.edges, 'start', 'b'));
    const last = removeStep(nodes, edges, 'c');
    check('删最后一步：不再有连到它的线', last.ok && last.removed === 1 && !last.edges.some(e => e.source === 'c' || e.target === 'c') && has(last.edges, 'a', 'b'), wires(last.edges));
    const start = removeStep(nodes, edges, 'start');
    check('开始节点不能删', !start.ok && start.removed === 0);
  }
  {
    const nodes = [node('start', 'start'), node('a', 'noop.a'), node('loop', 'flow.for'), node('x', 'noop.x'), node('y', 'noop.y'), node('b', 'noop.b')];
    const edges = [edge('start', 'a'), edge('a', 'loop'), edge('loop', 'x', 'loop'), edge('x', 'y'), edge('loop', 'b', 'done')];
    const r = removeStep(nodes, edges, 'loop');
    check('删容器 = 连它里面的步骤一起删，并接上上下游', r.ok && r.removed === 3 && r.nodes.map(n => n.id).join() === 'start,a,b' && wires(r.edges) === 'a->b@default | start->a@default', `${r.removed} ${wires(r.edges)}`);
    const body = removeStep(nodes, edges, 'x');
    check('删循环体里的第一步：容器出口改指下一步', body.ok && body.removed === 1 && has(body.edges, 'loop', 'y', 'loop'), wires(body.edges));
  }

  // ─────────────── 复制 / 粘贴 / 副本 ───────────────
  console.log('\n[6] 复制 / 粘贴 / 副本');
  {
    const { nodes, edges } = linear();
    const clip = { nodes: [{ ...nodes[2] }], edges: [] as Edge[] };
    const r = pasteStep(nodes, edges, clip, { parentId: null, handle: null, index: 2 });
    const n = r.ids[0];
    check('粘贴到 b 后面：新 id，接在 b 和 c 之间', r.ok && r.ids.length === 1 && n !== 'b' && has(r.edges, 'b', n) && has(r.edges, n, 'c'), wires(r.edges));
    const end = pasteStep(nodes, edges, clip, ROOT);
    check('粘贴到末尾', end.ok && has(end.edges, 'c', end.ids[0]));
    const dup = duplicateStep(nodes, edges, 'b');
    check('创建副本：紧跟在原步骤后面', dup.ok && !!dup.id && dup.id !== 'b' && has(dup.edges, 'b', dup.id!) && has(dup.edges, dup.id!, 'c') && dup.nodes.length === 5, wires(dup.edges));
    check('副本内容一致', dup.ok && dup.nodes[4].data?.activityType === 'noop.b');
    const multi = { nodes: [{ ...nodes[1] }, { ...nodes[2] }], edges: [] as Edge[] };
    const m = pasteStep(nodes, edges, multi, { parentId: null, handle: null, index: 1 });
    const [m1, m2] = m.ids;
    check('一次粘两个互不相连的步骤：依次接在同一个块里', m.ok && m.ids.length === 2 && has(m.edges, 'a', m1) && has(m.edges, m1, m2) && has(m.edges, m2, 'b'), wires(m.edges));
    const empty = pasteStep(nodes, edges, null, ROOT);
    check('剪贴板是空的：什么都不做', !empty.ok && empty.edges === edges);
  }
  {
    // 复制一个带循环体的容器
    const nodes = [node('start', 'start'), node('a', 'noop.a'), node('loop', 'flow.for'), node('x', 'noop.x'), node('b', 'noop.b')];
    const edges = [edge('start', 'a'), edge('a', 'loop'), edge('loop', 'x', 'loop'), edge('loop', 'b', 'done')];
    const tree = buildFlowTree(nodes, edges);
    const sub = subtreeIdsOf(tree, 'loop');
    const clip = { nodes: nodes.filter(n => sub.has(n.id)), edges: edges.filter(e => sub.has(e.source) && sub.has(e.target)) };
    const r = pasteStep(nodes, edges, clip, ROOT);
    const newLoop = r.ids.find(id => r.nodes.find(n => n.id === id)?.data?.activityType === 'flow.for')!;
    check('粘贴带循环体的容器：体里的步骤和连线一起复制', r.ok && r.ids.length === 2 && has(r.edges, 'b', newLoop) && r.edges.some(e => e.source === newLoop && e.sourceHandle === 'loop' && r.ids.includes(e.target)), wires(r.edges));
    check('画布坐标：挨着上一步找空位，不压到别人', (() => {
      const p = freeSpotNear(r.nodes, 'b');
      const b = r.nodes.find(n => n.id === 'b')!;
      return p.x !== b.position.x || Math.abs(p.y - b.position.y) >= 120;
    })());
  }

  // ───────────────────────── 重试 ─────────────────────────
  console.log('\n[7] 重试块');
  {
    const nodes = [node('start', 'start'), node('r', 'flow.retry'), node('body', 'noop.body'), node('c1', 'noop.c1'), node('next', 'noop.next')];
    const edges = [edge('start', 'r'), edge('r', 'body', 'try'), edge('r', 'c1', 'catch'), edge('r', 'next', 'done')];
    const tree = buildFlowTree(nodes, edges);
    const r = tree.root.steps[0];
    check('重试有两个块：「要执行的流程」「仍失败时」', r.blocks.map(b => `${b.label}:${ids(b)}`).join(' ') === '要执行的流程:body 仍失败时:c1');
    check('块后面还是下一步（「仍失败时」不会把后面吞进去）', tree.root.steps[1]?.id === 'next');
    const ins = insertStep(nodes, edges, node('n', 'noop.n'), { parentId: null, handle: null, index: 1 });
    check('在重试后面插一步：「仍失败时」的最后一步也接到它（失败了也往下走）', ins.ok && has(ins.edges, 'r', 'n', 'done') && has(ins.edges, 'n', 'next') && has(ins.edges, 'c1', 'n'), wires(ins.edges));
    const joined = [...edges, edge('c1', 'next')];
    const ins2 = insertStep(nodes, joined, node('n', 'noop.n'), { parentId: null, handle: null, index: 1 });
    check('原本就汇到下一步的，改接 到新插的这一步', ins2.ok && has(ins2.edges, 'c1', 'n') && !has(ins2.edges, 'c1', 'next'), wires(ins2.edges));
    const tree2 = buildFlowTree(nodes, joined);
    check('「仍失败时」接着下一步时清单仍把它算在块外', ids(tree2.root.steps[0].blocks[1]) === 'c1' && tree2.root.steps[1]?.id === 'next');
    const rm = removeStep(nodes, edges, 'next');
    check('删掉重试后面的步骤：「仍失败时」那根线一起去掉', rm.ok && !rm.edges.some(e => e.target === 'next' || e.source === 'next'), wires(rm.edges));
  }

  // ───────────────────────── 引擎 ─────────────────────────
  console.log('\n[8] 引擎');
  {
    const nodes = [node('start', 'start'), node('c', 'flow.condition', { condition: '1 > 0' }), node('t', 'noop.t'), node('f', 'noop.f'), node('n', 'noop.n')];
    const withDone = [edge('start', 'c'), edge('c', 't', 'true'), edge('c', 'f', 'false'), edge('c', 'n', 'done')];
    check('条件判断：分支走完后接着执行块后面的步骤', (await runOrder(nodes, withDone)).order.join() === 'start,c,t,n');
    const falseCase = nodes.map(n => n.id === 'c' ? node('c', 'flow.condition', { condition: '1 > 2' }) : n);
    check('走另一支也一样会往下走', (await runOrder(falseCase, withDone)).order.join() === 'start,c,f,n');
    const noDone = withDone.filter(e => e.sourceHandle !== 'done');
    check('老流程没有「继续」出口：行为和以前一样（到此为止）', (await runOrder(nodes, noDone)).order.join() === 'start,c,t');
    const endInBranch = [edge('start', 'c'), edge('c', 't', 'true'), edge('c', 'end', 'false'), edge('c', 'n', 'done')];
    const ended = falseCase.map(n => n.id === 'f' ? node('end', 'flow.end') : n);
    const er = await runOrder(ended, endInBranch);
    check('分支里放了「流程结束」：真的结束，不再往下走', er.order.join() === 'start,c,end', er.order.join());
  }
  {
    const nodes = [node('start', 'start'), node('c', 'flow.condition', { condition: '{{i}} === 1' }), node('end', 'flow.end'), node('loop', 'flow.for', { count: '3' }), node('after', 'noop.after')];
    const edges = [edge('start', 'loop'), edge('loop', 'c', 'loop'), edge('c', 'end', 'true'), edge('loop', 'after', 'done')];
    const r = await runOrder(nodes, edges, {});
    check('「流程结束」在循环体里：只结束本轮（原有行为不变）', r.order.join() === 'start,loop,c,c,end,c,after' && r.order.filter(x => x === 'c').length === 3, r.order.join());
    check('「流程结束」不算出错', !r.error);
    registerExecutor('test.boom', async () => { throw new Error('测试爆炸'); });
    // 和全量自测里的 E2E-2 同一个形状：每个分支最后都连到同一个「流程结束」
    const fin = [node('start', 'start'), node('try', 'flow.try'), node('boom', 'test.boom'), node('cat', 'noop.cat'), node('end', 'flow.end'), node('fin', 'noop.fin'), node('n', 'noop.n')];
    const fe = [edge('start', 'try'), edge('try', 'boom', 'try'), edge('try', 'cat', 'catch'), edge('cat', 'end'), edge('try', 'fin', 'finally'), edge('try', 'n', 'done')];
    const fr = await runOrder(fin, fe, {});
    check('「出错时」里放了「流程结束」：「最后执行」照常执行，之后不再往下接', fr.order.join() === 'start,try,boom,cat,end,fin', fr.order.join());
    const ty = [node('start', 'start'), node('try', 'flow.try'), node('boom', 'test.boom'), node('end', 'flow.end'), node('cat', 'noop.cat'), node('n', 'noop.n')];
    const te = [edge('start', 'try'), edge('try', 'boom', 'try'), edge('try', 'end', 'catch'), edge('try', 'n', 'done')];
    const tr = await runOrder(ty, te, {});
    check('异常处理：出错走到「出错时」；「出错时」里放了「流程结束」就到此为止', tr.order.join() === 'start,try,boom,end', tr.order.join());
    const te3 = [edge('start', 'try'), edge('try', 'boom', 'try'), edge('try', 'cat', 'catch'), edge('try', 'n', 'done')];
    const tr3 = await runOrder(ty, te3, {});
    check('「出错时」走完后接着往下走', tr3.order.join() === 'start,try,boom,cat,n', tr3.order.join());
    const te4 = [edge('start', 'try'), edge('try', 'a', 'try'), edge('try', 'cat', 'catch'), edge('try', 'n', 'done')];
    const tr4 = await runOrder([...ty, node('a', 'noop.a')], te4, {});
    check('没出错时不走「出错时」，直接往下', tr4.order.join() === 'start,try,a,n', tr4.order.join());
    check('被捕获的错误不算流程失败', !tr.error);
    const te2 = [edge('start', 'try'), edge('try', 'a', 'try'), edge('try', 'cat', 'catch'), edge('a', 'end'), edge('try', 'n', 'done')];
    const tr2 = await runOrder([...ty, node('a', 'noop.a')], te2, {});
    check('正常流程里放「流程结束」：不会被「出错时」吞掉，也不往下走', tr2.order.join() === 'start,try,a,end', tr2.order.join());
  }
  {
    const nodes = [node('start', 'start'), node('loop', 'flow.for', { count: '3' }), node('body', 'noop.body'), node('after', 'noop.after')];
    const edges = [edge('start', 'loop'), edge('loop', 'body', 'loop'), edge('loop', 'after', 'done')];
    const r = await runOrder(nodes, edges, { disabledNodeIds: new Set(['loop']) });
    check('禁用循环 = 整个循环不跑，直接到循环后面', r.order.join() === 'start,after', r.order.join());
  }

  // ───────────────────────── 排版 ─────────────────────────
  console.log('\n[9] 自动排版');
  {
    const nodes = [node('start', 'start'), node('a', 'noop.a'), node('loop', 'flow.for'), node('x', 'noop.x'), node('b', 'noop.b')];
    const edges = [edge('start', 'a'), edge('a', 'loop'), edge('loop', 'x', 'loop'), edge('loop', 'b', 'done')];
    const laid = layoutFlow(nodes as any, edges) as any[];
    const pos = Object.fromEntries(laid.map((n: any) => [n.id, n.position]));
    check('主流程一条竖线', pos.start.x === pos.a.x && pos.a.x === pos.loop.x && pos.loop.x === pos.b.x && pos.start.y < pos.a.y && pos.a.y < pos.loop.y);
    check('循环体缩进到右边、紧跟在循环下面', pos.x.x === pos.loop.x + 300 && pos.x.y === pos.loop.y + 120, JSON.stringify(pos));
    check('块后面的步骤排在整块的下面，不重叠', pos.b.y > pos.x.y && pos.b.y >= pos.x.y + 120, JSON.stringify(pos));
  }
}

main().then(() => {
  console.log(`\n${failed === 0 ? 'ALL PASS' : 'FAILED'}：${passed} 过 / ${failed} 挂`);
  process.exit(failed ? 1 : 0);
}).catch(e => { console.error(e); process.exit(1); });
