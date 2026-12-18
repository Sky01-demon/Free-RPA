import type { Node } from '@xyflow/react';
import type { ActivityDefinition } from '../types';

/** 写给程序看的字段，不在步骤卡片上展示 */
const SUMMARY_SKIP = new Set([
  'resultVariable', 'resultVar', 'variableName', 'interval', 'delay', 'numeric', 'includeHeader',
]);

/** 步骤卡片 / 画布节点上最多显示几条参数 */
export const MAX_SUMMARY_ROWS = 3;

export interface StepSummaryRow {
  label: string;
  value: string;
}

/**
 * 步骤的参数摘要：跳过「存为变量」这类字段，优先展示用户真正填过的配置。
 * 下拉类字段显示选项文字而不是存下来的值（「单击」比 click 好读）。
 */
export function summarizeStep(node: Node | undefined | null, activity?: ActivityDefinition): StepSummaryRow[] {
  if (!node || !activity) return [];
  const config: Record<string, any> = (node.data as any)?.config || {};
  return activity.properties
    .filter(p => !SUMMARY_SKIP.has(p.name) && p.type !== 'boolean')
    // 没填的（undefined / null / 空串）不展示：老流程的 config 里可能带着显式的 undefined
    .filter(p => {
      const raw = config[p.name];
      return raw !== undefined && raw !== null && String(raw).trim() !== '';
    })
    .map(p => {
      const raw = config[p.name];
      const option = p.type === 'select' ? (p.options || []).find(o => o.value === raw) : undefined;
      return { label: p.label, value: String(option ? option.label : raw) };
    })
    .slice(0, MAX_SUMMARY_ROWS);
}
