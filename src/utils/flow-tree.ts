/**
 * 清单模式（影刀式流程清单）的结构模型：把「节点 + 连线」读成一棵可嵌套的步骤树，
 * 再把清单里的插入 / 拖动 / 删除写回连线。
 *
 * 画布和清单编辑的是同一份数据，所以这里的约定必须和引擎一致：
 *  - 普通步骤顺着第一条出边往下走；
 *  - 容器步骤（条件 / 循环 / 重试 / 异常处理）的每个分支出口各是一条「走到头就停」的链，
 *    在清单里显示成一个内嵌的块；
 *  - 容器执行完后从「结束后继续」出口（done）接到下一步。
 *
 * 画布上手连的流程不一定是这个形状（两支最后汇到同一个节点之类），读之前先做一次
 * canonicalizeEdges 把它捋顺 —— 执行顺序不变，只是换成清单排得开的连法。
 *
 * 纯函数，不依赖 React，便于自测。
 */
import type { Edge, Node } from '@xyflow/react';
import { generateId } from './id-generator';

export interface BlockDef {
  handle: string;
  label: string;
}

/** 「结束后继续」出口的 id */
export const DONE_HANDLE = 'done';

/** 容器类组件：每个出口在清单里是一个可嵌套的块 */
export const CONTAINER_BLOCKS: Record<string, readonly BlockDef[]> = {
  'flow.condition': [{ handle: 'true', label: '满足' }, { handle: 'false', label: '不满足' }],
  'flow.for': [{ handle: 'loop', label: '循环体' }],
  'flow.forEach': [{ handle: 'loop', label: '循环体' }],
  'flow.while': [{ handle: 'loop', label: '循环体' }],
  // 出口文字和真机 e2e（e2e-flow-control）断言的一致，改名要一起改
  'flow.retry': [{ handle: 'try', label: '要执行的流程' }, { handle: 'catch', label: '仍失败时' }],
  'flow.try': [{ handle: 'try', label: '正常流程' }, { handle: 'catch', label: '出错时' }, { handle: 'finally', label: '最后执行' }],
};

/** 「结束后继续」出口在画布节点下方的叫法 */
const DONE_LABEL: Record<string, string> = {
  'flow.condition': '继续',
  'flow.for': '循环完成',
  'flow.forEach': '循环完成',
  'flow.while': '循环完成',
  'flow.retry': '完成后',
  'flow.try': '继续',
};

/** 画布节点底部的全部分支出口（含「结束后继续」）；普通组件没有 */
export function outletsOf(activityType: string): { handle: string; label: string }[] {
  const blocks = CONTAINER_BLOCKS[activityType];
  if (!blocks) return [];
  return [
    ...blocks.map(b => ({ handle: b.handle, label: b.label })),
    { handle: DONE_HANDLE, label: DONE_LABEL[activityType] || '继续' },
  ];
}

export const activityTypeOf = (node: Node | undefined | null): string =>
  String((node?.data as any)?.activityType ?? '');

export const isStartNode = (node: Node | undefined | null): boolean => activityTypeOf(node) === 'start';

export const isContainerNode = (node: Node | undefined | null): boolean =>
  !!CONTAINER_BLOCKS[activityTypeOf(node)];

/** 节点「往下走」用的出口：普通节点 = 默认出口，容器 = 结束后继续；「流程结束」没有 */
export function nextHandleOf(node: Node | undefined | null): string | null {
  const type = activityTypeOf(node);
  if (!node || type === 'flow.end') return null;
  return CONTAINER_BLOCKS[type] ? DONE_HANDLE : 'default';
}

const edgeHandle = (e: Edge) => e.sourceHandle || 'default';

/** 某个出口现在的连线。普通节点取第一条出边 —— 和引擎「只走第一条出边」一致 */
export function portEdge(edges: Edge[], nodeId: string, handle: string): Edge | undefined {
  const outs = edges.filter(e => e.source === nodeId);
  return outs.find(e => edgeHandle(e) === handle) || (handle === 'default' ? outs[0] : undefined);
}

/** 清单模式新建连线的统一样子（颜色由样式表按主题画，这里不带内联样式） */
export function makeEdge(source: string, target: string, handle: string = 'default'): Edge {
  return { id: generateId(), source, target, sourceHandle: handle, type: 'smoothstep', animated: true } as Edge;
}

// ─────────────────────────────────────────────────────────────
// 画布形状 → 清单形状
// ─────────────────────────────────────────────────────────────

/**
 * 画布里常见的「菱形」：条件判断的两支（或异常处理的正常 / 出错两支）最后各自连到同一个节点。
 * 引擎是照着跑的，但清单没法把「汇合」排成一条线。这里把它改成容器从「继续」出口直连汇合点、
 * 两支到头就停 —— 执行顺序完全一样，清单就能显示成「块结束后接着往下走」。
 *
 * 只在能保证执行顺序不变时才改：每个分支的最后一根线都指向同一个汇合点。
 * 条件判断两支都要有内容（空分支原本是「到此为止」，不能偷偷让它继续往下走）；
 * 异常处理的「最后执行」必须空着（它会在整段流程跑完后才执行，改了会少跑一遍）。
 */
export function canonicalizeEdges(nodes: Node[], edges: Edge[]): { edges: Edge[]; changed: boolean } {
  const nodeMap = new Map<string, Node>();
  for (const n of nodes) nodeMap.set(n.id, n);

  let cur = edges;
  let changed = false;
  // 嵌套的菱形要由内向外捋，每轮至少捋顺最里层的一批；轮数封顶防呆
  for (let pass = 0; pass < 16; pass++) {
    const nextTargetOf = (id: string) => {
      const handle = nextHandleOf(nodeMap.get(id));
      return handle ? portEdge(cur, id, handle)?.target : undefined;
    };
    /** 从某个节点沿「下一步」一路走下去的节点 id；绕回走过的节点就记一笔（这种流程不碰） */
    const chainFrom = (startId: string | undefined) => {
      const ids: string[] = [];
      const seen = new Set<string>();
      let looped = false;
      let id = startId;
      for (let guard = 0; id && guard < 5000; guard++) {
        if (seen.has(id)) { looped = true; break; }
        ids.push(id);
        seen.add(id);
        id = nextTargetOf(id);
      }
      return { ids, looped };
    };

    const removed = new Set<string>();
    const added: Edge[] = [];
    for (const node of nodes) {
      const type = activityTypeOf(node);
      if (type !== 'flow.condition' && type !== 'flow.try') continue;
      if (portEdge(cur, node.id, DONE_HANDLE)) continue; // 已经有「继续」出口了

      const defs = CONTAINER_BLOCKS[type];
      const parts = defs.map(d => chainFrom(portEdge(cur, node.id, d.handle)?.target));
      const first = parts[0];
      const others = parts.slice(1);
      if (first.ids.length === 0 || first.looped || first.ids.includes(node.id)) continue;
      if (others.some(p => p.looped) || others.some(p => p.ids.includes(node.id))) continue;
      // 只有第一支有内容（比如只放了「正常流程」的异常处理）：没有汇合可言，原样保留
      if (others.every(p => p.ids.length === 0)) continue;
      // 「最后执行」要在整段流程跑完后才执行，它有内容时不碰（改了会少跑一遍）
      if (others.some((p, i) => p.ids.length > 0 && defs[i + 1].handle === 'finally')) continue;
      // 空支：条件判断不允许（空支原本是到此为止，不能让它继续往下走）；异常处理的「出错时」「最后执行」可以空
      if (others.some((p, i) => p.ids.length === 0 && type !== 'flow.try')) continue;

      // 汇合点：第 0 支往后走，其余每一支也都走到的第一个节点（从那以后大家走的是同一条路）
      let join: string | undefined;
      for (const id of first.ids) {
        if (others.every(p => p.ids.length === 0 || p.ids.includes(id))) { join = id; break; }
      }
      if (!join) continue;

      let ok = true;
      const terminals: Edge[] = [];
      parts.forEach((part, i) => {
        if (!ok || part.ids.length === 0) return;
        const pos = part.ids.indexOf(join);
        // 要删的是「汇合点前面那根线」：分支一上来就是汇合点时，删的是容器自己的那根出口线
        const from = pos === 0 ? node.id : part.ids[pos - 1];
        const handle = pos === 0 ? defs[i].handle : nextHandleOf(nodeMap.get(from));
        const term = handle ? portEdge(cur, from, handle) : undefined;
        if (pos < 0 || !term || term.target !== join) ok = false;
        else terminals.push(term);
      });
      if (!ok) continue;
      // 汇合点不能是容器自己里面的东西（去掉这几根汇合线之后还连得到，就说明它在块里）
      const inner = reachable(cur.filter(e => !terminals.includes(e)), node.id);
      if (inner.has(join)) continue;

      terminals.forEach(e => removed.add(e.id));
      added.push(makeEdge(node.id, join, DONE_HANDLE));
    }
    if (added.length === 0) break;
    changed = true;
    cur = cur.filter(e => !removed.has(e.id)).concat(added);
  }
  return { edges: cur, changed };
}

/** 从某个节点出发、顺着所有连线能走到的节点（含自己）；带防环 */
function reachable(edges: Edge[], rootId: string): Set<string> {
  const bySource = new Map<string, string[]>();
  for (const e of edges) bySource.set(e.source, [...(bySource.get(e.source) || []), e.target]);
  const seen = new Set<string>([rootId]);
  const queue = [rootId];
  while (queue.length > 0 && seen.size < 100000) {
    const id = queue.shift()!;
    for (const t of bySource.get(id) || []) {
      if (!seen.has(t)) { seen.add(t); queue.push(t); }
    }
  }
  return seen;
}

// ─────────────────────────────────────────────────────────────
// 步骤树
// ─────────────────────────────────────────────────────────────

export interface FlowStep {
  id: string;
  node: Node;
  /** 容器：内嵌的块 */
  blocks: FlowBlock[];
  /** 这一步的「下一步」指向外层块后面的步骤（清单里把它显示成块的结尾，不再往里排） */
  jumpTo?: string;
}

export interface FlowBlock {
  /** 'root' | `${容器 id}:${出口}` | `orphan:${链首 id}` */
  key: string;
  parentId: string | null;
  handle: string | null;
  label: string;
  steps: FlowStep[];
  /** 整个块的开头就指向别处（块里因此没有步骤） */
  jumpTo?: string;
}

export interface FlowTree {
  root: FlowBlock;
  /** 没接进流程的节点（运行时不会执行），按链分组，可以拖回流程里 */
  orphans: FlowBlock[];
  /** 每个步骤在清单里的序号（1 起，按展开顺序） */
  order: Map<string, number>;
  startId: string | null;
  /** 读的时候捋过画布形状（说明这个流程是画布上手连的） */
  canonicalized: boolean;
}

export const ROOT_KEY = 'root';
export const blockKeyOf = (parentId: string | null, handle: string | null) =>
  parentId ? `${parentId}:${handle}` : ROOT_KEY;

export function buildFlowTree(nodes: Node[], rawEdges: Edge[]): FlowTree {
  const { edges, changed } = canonicalizeEdges(nodes, rawEdges);
  const nodeMap = new Map<string, Node>();
  for (const n of nodes) nodeMap.set(n.id, n);
  const placed = new Set<string>();
  const order = new Map<string, number>();
  let seq = 0;

  /**
   * 沿「下一步」把一条链排进 block。
   * stops 是外层容器的「下一步」：链走到它就停（记成 jumpTo），不然重试的「仍失败时」
   * 会把块后面的整段流程都吞进自己的块里。
   */
  const walk = (startId: string | undefined, block: FlowBlock, stops: Set<string>) => {
    let id = startId;
    for (let guard = 0; id && guard < 5000; guard++) {
      const current = id;
      const node = nodeMap.get(current);
      if (!node) break;
      if (placed.has(current)) {
        const owner = block.steps.length > 0 ? block.steps[block.steps.length - 1] : block;
        owner.jumpTo = current;
        break;
      }
      placed.add(current);
      seq += 1;
      order.set(current, seq);
      const step: FlowStep = { id: current, node, blocks: [] };
      block.steps.push(step);

      if (isContainerNode(node)) {
        const cont = portEdge(edges, current, DONE_HANDLE)?.target;
        const inner = cont ? new Set([...stops, cont]) : stops;
        step.blocks = CONTAINER_BLOCKS[activityTypeOf(node)].map(def => {
          const child: FlowBlock = {
            key: blockKeyOf(current, def.handle), parentId: current, handle: def.handle, label: def.label, steps: [],
          };
          walk(portEdge(edges, current, def.handle)?.target, child, inner);
          return child;
        });
      }

      const handle = nextHandleOf(node);
      const next = handle ? portEdge(edges, current, handle)?.target : undefined;
      if (!next) break;
      if (stops.has(next)) { step.jumpTo = next; break; }
      id = next;
    }
  };

  const root: FlowBlock = { key: ROOT_KEY, parentId: null, handle: null, label: '流程', steps: [] };
  const start = nodes.find(n => isStartNode(n)) || null;
  if (start) walk(portEdge(edges, start.id, 'default')?.target, root, new Set());

  // 没排上的节点：从「没有上游（或上游还没排上）指向它」的链首开始整条带出来
  const orphans: FlowBlock[] = [];
  const leftover = () => nodes.filter(n => !placed.has(n.id) && !isStartNode(n));
  const isChainMember = (n: Node) =>
    edges.some(e => e.target === n.id && !placed.has(e.source) && !isStartNode(nodeMap.get(e.source)));
  const takeChain = (n: Node) => {
    const block: FlowBlock = { key: `orphan:${n.id}`, parentId: null, handle: null, label: '未接入流程', steps: [] };
    walk(n.id, block, new Set());
    orphans.push(block);
  };
  for (const n of leftover()) if (!placed.has(n.id) && !isChainMember(n)) takeChain(n);
  for (const n of leftover()) if (!placed.has(n.id)) takeChain(n); // 互相成环、没有链首的：逐个放进来

  return { root, orphans, order, startId: start?.id ?? null, canonicalized: changed };
}

/** 遍历全部块（根、内嵌、未接入的），按显示顺序 */
export function eachBlock(tree: FlowTree): FlowBlock[] {
  const out: FlowBlock[] = [];
  const visit = (block: FlowBlock) => {
    out.push(block);
    block.steps.forEach(s => s.blocks.forEach(visit));
  };
  visit(tree.root);
  tree.orphans.forEach(visit);
  return out;
}

/** 按位置找块；parentId 为空 = 主流程 */
export function findBlock(
  tree: FlowTree,
  target: { parentId: string | null; handle: string | null },
): FlowBlock | undefined {
  if (target.parentId === null) return target.handle == null ? tree.root : undefined;
  return eachBlock(tree).find(b => b.parentId === target.parentId && b.handle === target.handle);
}

/** 某个步骤排在哪个块的第几位 */
export function locateStep(tree: FlowTree, nodeId: string): { block: FlowBlock; index: number } | null {
  for (const block of eachBlock(tree)) {
    const index = block.steps.findIndex(s => s.id === nodeId);
    if (index >= 0) return { block, index };
  }
  return null;
}

/** 一个步骤和它内嵌块里的全部节点（删它、拖它、复制它都是整组一起） */
export function subtreeIdsOf(tree: FlowTree, nodeId: string): Set<string> {
  const ids = new Set<string>();
  const takeStep = (step: FlowStep) => { ids.add(step.id); step.blocks.forEach(takeBlock); };
  const takeBlock = (block: FlowBlock) => block.steps.forEach(takeStep);
  const find = (block: FlowBlock): boolean => {
    for (const step of block.steps) {
      if (step.id === nodeId) { takeStep(step); return true; }
      if (step.blocks.some(find)) return true;
    }
    return false;
  };
  find(tree.root) || tree.orphans.some(find);
  return ids;
}

/** 按显示顺序排列的全部步骤 id（含未接入的），上下键切换选中用 */
export function orderedStepIds(tree: FlowTree): string[] {
  const out: string[] = [];
  const visit = (block: FlowBlock) => block.steps.forEach(s => { out.push(s.id); s.blocks.forEach(visit); });
  visit(tree.root);
  tree.orphans.forEach(visit);
  return out;
}

// ─────────────────────────────────────────────────────────────
// 清单里的编辑 → 连线
// ─────────────────────────────────────────────────────────────

export interface StepTarget {
  /** 块所属的容器；null = 主流程 */
  parentId: string | null;
  /** 容器的出口 id（条件判断是 true / false，循环是 loop…） */
  handle: string | null;
  /** 插在第几步之前；超出范围 = 追加到块末尾 */
  index: number;
}

export interface FlowEdit {
  nodes: Node[];
  edges: Edge[];
  ok: boolean;
  reason?: string;
}

interface PortSlot {
  nodeId: string;
  handle: string;
}

/** 块的「入口」：主流程从开始节点出发，内嵌块从容器的分支出口出发 */
function entrySlot(tree: FlowTree, block: FlowBlock): PortSlot {
  return block.parentId === null
    ? { nodeId: tree.startId ?? '', handle: 'default' }
    : { nodeId: block.parentId, handle: block.handle ?? 'default' };
}

function resolveIndex(block: FlowBlock, index: number): number {
  return index < 0 || index > block.steps.length ? block.steps.length : index;
}

/**
 * 落点。块的最后一步是「流程结束」时，「追加到末尾」要落在它前面 ——
 * 放在「流程结束」后面的步骤永远不会执行。
 */
function landingIndex(block: FlowBlock, index: number): number {
  const at = resolveIndex(block, index);
  const last = block.steps[block.steps.length - 1];
  return at >= block.steps.length && last && nextHandleOf(last.node) === null ? block.steps.length - 1 : at;
}

/** 插到 block 第 index 步之前时，「上一步」是哪个出口；上一步是「流程结束」则没有 */
function slotBefore(tree: FlowTree, block: FlowBlock, index: number): PortSlot | null {
  if (index <= 0) return entrySlot(tree, block);
  const prev = block.steps[index - 1];
  const handle = nextHandleOf(prev.node);
  return handle ? { nodeId: prev.id, handle } : null;
}

/**
 * 把 firstId 接到 slot 后面、lastId 接到 slot 原来指向的节点（单步插入时两者是同一个节点）。
 * slot 已经指向 firstId 自己时什么都不做（等于插在自己前面）。
 */
function spliceInto(
  edges: Edge[], slot: PortSlot, firstId: string, lastId: string, lastHandle: string | null,
): Edge[] {
  const old = portEdge(edges, slot.nodeId, slot.handle);
  if (old?.target === firstId) return edges;
  const out = old ? edges.filter(e => e.id !== old.id) : edges.slice();
  out.push(makeEdge(slot.nodeId, firstId, slot.handle));
  if (old && lastHandle) out.push(makeEdge(lastId, old.target, lastHandle));
  return out;
}

/** 这根出线引擎真的会走吗：「流程结束」没有出口，普通节点只走第一条出边，容器只走声明过的出口 */
function isLivePort(nodes: Node[], edges: Edge[], e: Edge): boolean {
  const type = activityTypeOf(nodes.find(n => n.id === e.source));
  if (type === 'flow.end') return false;
  if (CONTAINER_BLOCKS[type]) return outletsOf(type).some(o => o.handle === edgeHandle(e));
  return portEdge(edges, e.source, 'default') === e;
}

const isRetry = (node: Node | undefined | null) => activityTypeOf(node) === 'flow.retry';

/** 重试块「仍失败时」里的最后一步（按这棵树看到的形状） */
function catchLastOf(tree: FlowTree, retryId: string): string | null {
  const loc = locateStep(tree, retryId);
  const block = loc?.block.steps[loc.index].blocks.find(b => b.handle === 'catch');
  return block && block.steps.length > 0 ? block.steps[block.steps.length - 1].id : null;
}

/**
 * 让「仍失败时」的最后一步接到重试块后面的下一步上：没有下游就补一根，接着别处就改过来。
 * 最后一步是「流程结束」、或者重试块后面没有步骤时不接。
 */
function syncCatchJoin(nodes: Node[], edges: Edge[], retryId: string, lastId: string | null): Edge[] {
  const cont = portEdge(edges, retryId, DONE_HANDLE)?.target;
  const handle = lastId ? nextHandleOf(nodes.find(n => n.id === lastId)) : null;
  if (!cont || !lastId || cont === lastId || !handle) return edges;
  const term = portEdge(edges, lastId, handle);
  if (!term) return [...edges, makeEdge(lastId, cont, handle)];
  return term.target === cont ? edges : edges.map(e => (e === term ? { ...e, target: cont } : e));
}

/**
 * 往 slot 后面插了东西之后，维护「重试」块的两条约定：
 *  - 插在重试块后面 → 「仍失败时」原来的最后一步改接到新插的这一步上；
 *  - 插在「仍失败时」的末尾 → 新的这一步（一组副本的话是最后一个）接到块后面的下一步。
 * preTree 是插入之前的样子：「仍失败时」原来是谁排最后，要从那里看。
 */
function syncRetryAfterInsert(
  nodes: Node[], edges: Edge[], preTree: FlowTree,
  block: FlowBlock, slot: PortSlot, index: number, firstId: string, lastId: string,
): Edge[] {
  let out = edges;
  if (isRetry(nodes.find(n => n.id === slot.nodeId))) {
    out = syncCatchJoin(nodes, out, slot.nodeId, catchLastOf(preTree, slot.nodeId));
  }
  if (isRetry(nodes.find(n => n.id === block.parentId)) && block.handle === 'catch' && index >= block.steps.length) {
    out = syncCatchJoin(nodes, out, block.parentId!, lastId);
  }
  return out;
}

/**
 * 把一个步骤从清单里摘出来（不删节点）：接上它的上下游，保持流程连通。
 * 指向它的其他连线一并清掉 —— 只清引擎本来就不会走的那些（比如从「流程结束」接出来的线）。
 */
function detachStep(
  nodes: Node[], edges: Edge[], tree: FlowTree, nodeId: string,
): { edges: Edge[]; slot: PortSlot | null } | null {
  const loc = locateStep(tree, nodeId);
  if (!loc) return null;
  const slot = slotBefore(tree, loc.block, loc.index);
  const outHandle = nextHandleOf(loc.block.steps[loc.index].node);
  const outEdge = outHandle ? portEdge(edges, nodeId, outHandle) : undefined;
  const stale = edges.filter(e => e !== outEdge && e.target === nodeId && !isLivePort(nodes, edges, e));
  if (!slot) {
    return { edges: stale.length > 0 ? edges.filter(e => !stale.includes(e)) : edges, slot };
  }
  const inEdge = portEdge(edges, slot.nodeId, slot.handle);
  const attached = inEdge?.target === nodeId;
  const drop = new Set(stale);
  if (outEdge) drop.add(outEdge);
  if (attached && inEdge) drop.add(inEdge);
  const out = edges.filter(e => !drop.has(e));
  if (attached && outEdge) out.push(makeEdge(slot.nodeId, outEdge.target, slot.handle));
  return { edges: out, slot };
}

/** 新节点插到清单的某个位置（它会带着自己的内嵌块一起进去） */
export function insertStep(nodes: Node[], edges: Edge[], newNode: Node, target: StepTarget): FlowEdit {
  const base = canonicalizeEdges(nodes, edges).edges;
  const tree = buildFlowTree(nodes, base);
  const block = findBlock(tree, target);
  if (!block) return { nodes, edges, ok: false, reason: '找不到插入位置' };
  const index = landingIndex(block, target.index);
  const slot = slotBefore(tree, block, index);
  if (!slot) return { nodes, edges, ok: false, reason: '「流程结束」后面的步骤不会执行，不能插在那里' };
  const handle = nextHandleOf(newNode);
  let next = spliceInto(base, slot, newNode.id, newNode.id, handle);
  next = syncRetryAfterInsert(nodes, next, tree, block, slot, index, newNode.id, newNode.id);
  return { nodes: [...nodes, newNode], edges: next, ok: true };
}

/** 插到这个位置时，逻辑上的「上一步」是谁（清单里新节点挨着它放到画布上）；插不进去返回 null */
export function anchorBefore(nodes: Node[], edges: Edge[], target: StepTarget): string | null {
  const tree = buildFlowTree(nodes, edges);
  const block = findBlock(tree, target);
  if (!block) return null;
  return slotBefore(tree, block, landingIndex(block, target.index))?.nodeId ?? null;
}

/**
 * 把已有步骤（连同它内嵌的块）挪到清单的另一个位置。
 * 目标按「原来排在那一步之前」的节点来记，摘掉它之后位置也不会串。
 */
export function moveStep(nodes: Node[], edges: Edge[], nodeId: string, target: StepTarget): FlowEdit {
  const fail = (reason: string): FlowEdit => ({ nodes, edges, ok: false, reason });
  const base = canonicalizeEdges(nodes, edges).edges;
  const tree = buildFlowTree(nodes, base);
  const block = findBlock(tree, target);
  if (!block) return fail('找不到插入位置');
  if (target.parentId && subtreeIdsOf(tree, nodeId).has(target.parentId)) return fail('不能把一个块拖进它自己里面');
  const index = landingIndex(block, target.index);
  // 插在自己前面 / 自己后面：等于没动，不占撤销记录
  if (block.steps[index]?.id === nodeId || block.steps[index - 1]?.id === nodeId) return { nodes, edges, ok: true };
  const anchorId = block.steps[index]?.id ?? null;

  // 摘出来：它原来是「仍失败时」后面的下一步时，「仍失败时」的最后一步要改接 到它后面的步骤
  const detached = detachStep(nodes, base, tree, nodeId);
  if (!detached) return fail('这个步骤现在不能移动');
  let middle = detached.edges;
  if (detached.slot && isRetry(nodes.find(n => n.id === detached.slot!.nodeId)) && detached.slot.handle === DONE_HANDLE) {
    middle = syncCatchJoin(nodes, middle, detached.slot.nodeId, catchLastOf(tree, detached.slot.nodeId));
  }
  const after = buildFlowTree(nodes, middle);
  const block2 = findBlock(after, target);
  if (!block2) return fail('找不到插入位置');
  let index2 = anchorId ? block2.steps.findIndex(s => s.id === anchorId) : block2.steps.length;
  if (index2 < 0) index2 = 0;
  const slot = slotBefore(after, block2, index2);
  if (!slot) return fail('「流程结束」后面的步骤不会执行，不能插在那里');
  let next = spliceInto(middle, slot, nodeId, nodeId, nextHandleOf(nodes.find(n => n.id === nodeId)));
  next = syncRetryAfterInsert(nodes, next, after, block2, slot, index2, nodeId, nodeId);
  return { nodes, edges: next, ok: true };
}

/** 删掉一个步骤和它内嵌块里的全部节点，并接上它的上下游；返回删了几个节点 */
export function removeStep(nodes: Node[], edges: Edge[], nodeId: string): FlowEdit & { removed: number } {
  const base = canonicalizeEdges(nodes, edges).edges;
  const tree = buildFlowTree(nodes, base);
  const target = nodes.find(n => n.id === nodeId);
  if (!target || isStartNode(target) || !locateStep(tree, nodeId)) return { nodes, edges, ok: false, removed: 0 };
  const gone = subtreeIdsOf(tree, nodeId);
  const detached = detachStep(nodes, base, tree, nodeId);
  let next = detached ? detached.edges : base;
  if (detached?.slot && isRetry(nodes.find(n => n.id === detached.slot!.nodeId)) && detached.slot.handle === DONE_HANDLE) {
    next = syncCatchJoin(nodes, next, detached.slot.nodeId, catchLastOf(tree, detached.slot.nodeId));
  }
  return {
    nodes: nodes.filter(n => !gone.has(n.id)),
    edges: next.filter(e => !gone.has(e.source) && !gone.has(e.target)),
    ok: true,
    removed: gone.size,
  };
}

export interface ClipboardData {
  nodes: Node[];
  edges: Edge[];
}

/** 把剪贴板里的节点复制一份（全部换新 id），返回新节点、它们之间的连线、以及根节点（没有上游的那几个） */
export function cloneClipboard(
  clip: ClipboardData, offset: { x: number; y: number } = { x: 0, y: 0 },
): ClipboardData & { roots: string[] } {
  const idMap = new Map<string, string>();
  clip.nodes.forEach(n => idMap.set(n.id, generateId()));
  const nodes: Node[] = clip.nodes.map(n => ({
    ...n,
    id: idMap.get(n.id)!,
    position: { x: (n.position?.x || 0) + offset.x, y: (n.position?.y || 0) + offset.y },
    selected: false,
    data: JSON.parse(JSON.stringify(n.data ?? {})),
  }));
  const edges: Edge[] = clip.edges
    .filter(e => idMap.has(e.source) && idMap.has(e.target))
    .map(e => ({ ...e, id: generateId(), source: idMap.get(e.source)!, target: idMap.get(e.target)! }));
  const hasUpstream = new Set(edges.map(e => e.target));
  const roots = nodes.filter(n => !hasUpstream.has(n.id)).map(n => n.id);
  return { nodes, edges, roots };
}

/** 复制出来的一组节点里，从某个根节点沿「下一步」走到头的那个节点 */
function chainTailOf(clip: ClipboardData, rootId: string): string {
  const byId = new Map(clip.nodes.map(n => [n.id, n] as const));
  const seen = new Set<string>();
  let id = rootId;
  for (let guard = 0; id && !seen.has(id) && guard < 5000; guard++) {
    seen.add(id);
    const handle = nextHandleOf(byId.get(id));
    id = (handle ? portEdge(clip.edges, id, handle)?.target : undefined) ?? '';
  }
  return seen.size > 0 ? [...seen][seen.size - 1] : rootId;
}

/**
 * 粘贴到清单：插到目标位置，原来在那一步前面的内容接在这组副本后面。
 * 副本里有多个互不相连的根节点时，依次接在同一个块里。
 */
export function pasteStep(
  nodes: Node[], edges: Edge[], clip: ClipboardData | null, target: StepTarget,
): FlowEdit & { ids: string[] } {
  const none = { nodes, edges, ok: false, ids: [] as string[] };
  if (!clip || clip.nodes.length === 0) return none;
  const base = canonicalizeEdges(nodes, edges).edges;
  const clone = cloneClipboard(clip, { x: 40, y: 40 });
  const roots = clone.roots.length > 0 ? clone.roots : [clone.nodes[0].id];
  const allNodes = [...nodes, ...clone.nodes];

  let next = base;
  let previous: { tail: string; handle: string | null } | null = null;
  let landing: { tree: FlowTree; block: FlowBlock; slot: PortSlot; index: number } | null = null;
  for (let i = 0; i < roots.length; i++) {
    const tree = buildFlowTree(allNodes, next);
    let slot: PortSlot | null = null;
    if (i === 0) {
      const block = findBlock(tree, target);
      if (!block) break;
      const index = landingIndex(block, target.index);
      slot = slotBefore(tree, block, index);
      if (slot) landing = { tree, block, slot, index };
    } else if (previous?.handle) {
      slot = { nodeId: previous.tail, handle: previous.handle };
    }
    if (!slot) break;
    const tail = chainTailOf(clone, roots[i]);
    const tailHandle = nextHandleOf(clone.nodes.find(n => n.id === tail));
    next = spliceInto(next, slot, roots[i], tail, tailHandle);
    previous = { tail, handle: tailHandle };
  }
  if (!previous || !landing) return { ...none, reason: '「流程结束」后面的步骤不会执行，不能插在那里' };
  const allEdges = [...next, ...clone.edges];
  const merged = syncRetryAfterInsert(
    allNodes, allEdges, landing.tree, landing.block, landing.slot, landing.index, roots[0], previous.tail,
  );
  return { nodes: allNodes, edges: merged, ok: true, ids: clone.nodes.map(n => n.id) };
}

/** 在清单里复制一份步骤（连同内嵌块），插在原步骤后面 */
export function duplicateStep(nodes: Node[], edges: Edge[], nodeId: string): FlowEdit & { id: string | null } {
  const base = canonicalizeEdges(nodes, edges).edges;
  const tree = buildFlowTree(nodes, base);
  const loc = locateStep(tree, nodeId);
  if (!loc || isStartNode(loc.block.steps[loc.index].node)) return { nodes, edges, ok: false, id: null };
  const ids = subtreeIdsOf(tree, nodeId);
  const clip: ClipboardData = {
    nodes: nodes.filter(n => ids.has(n.id)).map(n => ({ ...n })),
    edges: base.filter(e => ids.has(e.source) && ids.has(e.target)),
  };
  const res = pasteStep(nodes, base, clip, { parentId: loc.block.parentId, handle: loc.block.handle, index: loc.index + 1 });
  return { ...res, id: res.ids[0] ?? null };
}

// ─────────────────────────────────────────────────────────────
// 画布坐标
// ─────────────────────────────────────────────────────────────

/** 节点卡片的大致尺寸，用来判断画布上哪里还空着 */
const NODE_W = 214;
const NODE_H = 96;
const NODE_GAP = 30;
const SPOT_OFFSETS: [number, number][] = [
  [0, 130], [270, 0], [270, 130], [0, 260], [540, 0], [270, 260], [540, 130], [810, 0], [810, 130],
];

/**
 * 清单里新加的节点放到画布哪里：挨着它逻辑上的「上一步」，找第一个不压到别人的位置。
 * 只放这一个节点，不动用户在画布上手排的其他节点（想整体重排用「整理布局」）。
 */
export function freeSpotNear(
  nodes: Node[], anchorId: string | null, skip: Set<string> = new Set(),
): { x: number; y: number } {
  const others = nodes.filter(n => !skip.has(n.id));
  const base = others.find(n => n.id === anchorId)?.position ?? { x: 400, y: 40 };
  const taken = (p: { x: number; y: number }) =>
    others.some(n =>
      Math.abs((n.position?.x ?? 0) - p.x) < NODE_W + NODE_GAP && Math.abs((n.position?.y ?? 0) - p.y) < NODE_H + NODE_GAP);
  for (const [dx, dy] of SPOT_OFFSETS) {
    const p = { x: Math.round(base.x + dx), y: Math.round(base.y + dy) };
    if (!taken(p)) return p;
  }
  return { x: Math.round(base.x), y: Math.round(base.y + 130 + others.length * 12) };
}
