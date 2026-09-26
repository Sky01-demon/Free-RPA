import { Node, Edge } from '@xyflow/react';
import { getActivityByType } from '../activities';
import { elementRefKey } from '../engines/element-ref';

export interface FlowValidationResult {
  errors: string[];
  warnings: string[];
}

/**
 * Run-before validation for a workflow:
 * - start node exists
 * - no dangling edges (source/target node missing)
 * - no unreachable nodes
 * - required properties are filled
 * - loop/branch nodes have proper outgoing handles
 */
export function validateFlow(nodes: Node[], edges: Edge[]): FlowValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const nodeMap = new Map<string, Node>();
  for (const node of nodes) nodeMap.set(node.id, node);

  const labelOf = (node?: Node) =>
    ((node?.data as any)?.label || node?.id || '未知节点') as string;

  // 1. Start node
  const startNode = nodes.find(n => (n.data as any)?.activityType === 'start');
  if (!startNode) {
    errors.push('缺少"开始"节点，流程无法运行');
  }

  // 2. Dangling edges
  for (const edge of edges) {
    if (!nodeMap.has(edge.source)) {
      errors.push(`连线 ${edge.id} 的起点节点不存在`);
    }
    if (!nodeMap.has(edge.target)) {
      errors.push(`连线 ${edge.id} 的终点节点不存在`);
    }
  }

  // 3. Unreachable nodes (from start, following all edges)
  if (startNode) {
    const reachable = new Set<string>([startNode.id]);
    const queue: string[] = [startNode.id];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const edge of edges) {
        if (edge.source === current && !reachable.has(edge.target)) {
          reachable.add(edge.target);
          queue.push(edge.target);
        }
      }
    }
    for (const node of nodes) {
      if (!reachable.has(node.id)) {
        warnings.push(`节点 "${labelOf(node)}" 未连接到流程，运行时将被跳过`);
      }
    }
  }

  // 4. Required properties
  for (const node of nodes) {
    const data = node.data as any;
    const activity = getActivityByType(data?.activityType);
    if (!activity) continue;
    const config = data?.config || {};
    for (const prop of activity.properties) {
      if (!prop.required) continue;
      const value = config[prop.name];
      const filled = value !== undefined && value !== null && String(value).trim() !== '';
      if (filled) continue;
      // 元素对象字段：引用元素库里的元素对象（elementId）也算填了——
      // 选择器文本由执行时的 element-ref 从元素库取，节点里就是空的
      const ref = config[elementRefKey(prop.name)];
      if (typeof ref === 'string' && ref.trim()) continue;
      errors.push(`节点 "${labelOf(node)}" 的必填参数「${prop.label}」为空`);
    }
  }

  // 5. Branch handles sanity for condition / loop nodes
  const handleExpectations: Record<string, string[]> = {
    'flow.condition': ['true', 'false'],
    'flow.for': ['loop', 'done'],
    'flow.forEach': ['loop', 'done'],
    'flow.while': ['loop', 'done'],
    'flow.try': ['try', 'catch'],
    'flow.retry': ['try', 'done', 'catch'],
  };
  for (const node of nodes) {
    const activityType = (node.data as any)?.activityType;
    const expected = handleExpectations[activityType];
    if (!expected) continue;
    const handles = new Set(
      edges.filter(e => e.source === node.id).map(e => e.sourceHandle || 'default'),
    );
    if (handles.size === 0) {
      warnings.push(`节点 "${labelOf(node)}" 没有连线，运行时不会执行任何分支`);
      continue;
    }
    if ((activityType === 'flow.try' || activityType === 'flow.retry') && !handles.has('catch')) {
      warnings.push(`节点 "${labelOf(node)}" 未连接"异常"分支，出错时将直接中断流程`);
    }
  }

  return { errors, warnings };
}
