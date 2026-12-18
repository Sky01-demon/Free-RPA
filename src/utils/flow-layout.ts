/**
 * 流程自动排版：按清单的结构（见 flow-tree.ts）把节点排成「大纲」——
 * 主流程一条竖线；条件 / 循环 / 异常处理的内嵌块缩进到右边、紧跟在容器下面；
 * 块结束后回到原来的竖线上继续。排出来的形状和清单模式看到的是同一个。
 *
 * 纯函数，不依赖 React / React Flow 运行时，便于自测。
 */
import type { Node, Edge } from '@xyflow/react';
import { buildFlowTree, type FlowBlock, type FlowStep } from './flow-tree';

/** 竖排间距 */
export const ROW_GAP = 120;
/** 分支横向间距 */
export const COL_GAP = 300;

export interface LayoutPoint {
  x: number;
  y: number;
}

/**
 * 计算每个节点的新位置。
 * - 从开始节点出发沿「下一步」竖排；
 * - 容器的每个分支块依次排在它的右下一列，块里的内容再往右缩进；
 * - 没接进流程的节点排在最下面。
 */
export function computeLayout(
  nodes: Node[], edges: Edge[], opts: { baseX?: number; baseY?: number } = {},
): Map<string, LayoutPoint> {
  const baseX = opts.baseX ?? 400;
  const baseY = opts.baseY ?? 40;
  const points = new Map<string, LayoutPoint>();
  const tree = buildFlowTree(nodes, edges);

  /** 放一个步骤（连同它内嵌的块），返回这段占到的底边 */
  const placeStep = (step: FlowStep, col: number, y: number): number => {
    points.set(step.id, { x: baseX + col * COL_GAP, y });
    let bottom = y + ROW_GAP;
    for (const block of step.blocks) bottom = placeChain(block, col + 1, bottom);
    return bottom;
  };
  const placeChain = (block: FlowBlock, col: number, top: number): number => {
    let y = top;
    for (const step of block.steps) y = placeStep(step, col, y);
    return y;
  };

  let row = baseY;
  if (tree.startId) {
    points.set(tree.startId, { x: baseX, y: baseY });
    row = placeChain(tree.root, 0, baseY + ROW_GAP);
  } else {
    row = placeChain(tree.root, 0, baseY);
  }
  for (const block of tree.orphans) row = placeChain(block, 0, row);
  return points;
}

/** 把位置直接写回节点数组（位置没变的节点保持原对象，React Flow 做浅比较时少重渲染） */
export function layoutFlow<T extends Node>(nodes: T[], edges: Edge[], opts?: { baseX?: number; baseY?: number }): T[] {
  if (nodes.length === 0) return nodes;
  const points = computeLayout(nodes, edges, opts);
  return nodes.map(n => {
    const p = points.get(n.id);
    return p && (p.x !== n.position?.x || p.y !== n.position?.y) ? { ...n, position: p } : n;
  });
}
