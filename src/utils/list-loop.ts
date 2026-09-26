/**
 * 影刀式「列表循环」：把「相似元素组 + 取第几个」的组件包进一个 For 循环。
 *
 * 只做三件事，全部落在流程 store 上（不改别的状态）：
 *  1. 本节点的「取第几个」写成 `{{i + 1}}` —— For 的循环变量 i 是 **0 起**（引擎既有语义），
 *     而「第几个」是 **1 起**，不 +1 会从第 2 项开始、末项永远点不到；
 *  2. 在本节点前面插入一个 For 循环节点，循环次数用元素对象在页面上的**实际数量**
 *     （`{{元素变量.matchCount}}`，由「获取元素对象」写入；没有这个节点时退回拾取时记下的数量）；
 *  3. 连线改成：前驱 → For；For 的「循环体」出口 → 本节点。
 *     本节点后面的步骤保持原样，所以它们都在循环体内；循环结束后要继续的步骤，
 *     从 For 的「循环完成」出口接出去即可。
 */
import { Edge, Node } from '@xyflow/react';
import { useWorkflowStore } from '../store/workflow-store';
import { generateId } from './id-generator';

export interface InsertListLoopResult {
  ok: boolean;
  /** 失败原因（给用户看） */
  reason?: string;
  forNodeId?: string;
  /** 循环次数用的表达式（原样展示给用户） */
  countExpr?: string;
  /** 循环变量的名字 */
  variable?: string;
}

/** For 节点的循环变量名（与 flow.for 的默认值一致） */
const LOOP_VAR = 'i';

const loopEdgeStyle = {
  type: 'smoothstep',
  animated: true,
  style: { stroke: '#fa8c16', strokeWidth: 2 },
  markerEnd: { type: 'arrowclosed', color: '#fa8c16' } as any,
};

export function insertListLoop(nodeId: string, prop = 'selector'): InsertListLoopResult {
  const st = useWorkflowStore.getState();
  const node = st.nodes.find(n => n.id === nodeId);
  if (!node) return { ok: false, reason: '找不到这个节点' };

  const srcConfig = (node.data?.config || {}) as Record<string, any>;
  const config: Record<string, any> = { ...srcConfig };
  const refKey = prop === 'selector' ? 'elementId' : `${prop}Id`;
  const refId = config[refKey];
  const el = typeof refId === 'string' ? st.elements.find(e => e.id === refId) : undefined;
  if (!el?.similar) {
    return { ok: false, reason: '这个元素对象不是相似元素组：先在拾取弹窗里点「存为相似元素组（可循环）」' };
  }

  // 1) 「第几个」跟着循环变量走（+1：循环变量 0 起，「第几个」1 起）
  config[`${prop}Index`] = `{{${LOOP_VAR} + 1}}`;

  // 2) 循环次数：优先用流程里同一个元素对象的「获取元素对象」变量（那是页面上的实际数量）
  const getter = st.nodes.find((n) => {
    const d = (n.data || {}) as any;
    const c = (d.config || {}) as Record<string, any>;
    return d.activityType === 'browser.getElement' && c.elementId === refId && String(c.variableName || '').trim();
  });
  const getterVar = getter ? String((((getter.data || {}) as any).config || {}).variableName || '').trim() : '';
  const countExpr = getterVar ? `{{${getterVar}.matchCount}}` : String(el.similarCount || 1);

  // 3) 插入 For 节点，并把原本指向本节点的连线改指到 For
  const forNode: Node = {
    id: generateId(),
    type: 'base',
    position: { x: (node.position?.x ?? 400) - 40, y: (node.position?.y ?? 0) + 130 },
    data: {
      label: 'For循环',
      activityType: 'flow.for',
      config: { count: countExpr, variable: LOOP_VAR },
      outputs: {},
    },
  };
  const rewired: Edge[] = st.edges.map(e => (e.target === nodeId ? { ...e, target: forNode.id } : e));
  rewired.push({
    id: generateId(),
    source: forNode.id,
    target: nodeId,
    sourceHandle: 'loop',
    ...loopEdgeStyle,
  });

  st.pushHistory();
  st.setNodes([...st.nodes, forNode]);
  st.setEdges(rewired);
  st.updateNodeData(nodeId, { config });
  st.selectNode(nodeId);

  return { ok: true, forNodeId: forNode.id, countExpr, variable: LOOP_VAR };
}
