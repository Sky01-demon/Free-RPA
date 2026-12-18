import type { Node } from '@xyflow/react';
import type { ActivityDefinition } from '../types';
import { generateId } from './id-generator';

/**
 * 按组件定义造一个新节点：配置取每一项的默认值，画布坐标由调用方再定。
 * 画布拖放、清单拖放、组件库双击添加都走这里，三种入口造出来的节点才是同一个样子。
 */
export function createNodeFromActivity(
  activity: ActivityDefinition, position: { x: number; y: number } = { x: 0, y: 0 },
): Node {
  // 「流程结束」用胶囊造型，和录制生成的流程保持一致
  const type = activity.type === 'flow.end' ? 'startEnd' : 'base';
  return {
    id: generateId(),
    type,
    position,
    data: {
      label: activity.label,
      activityType: activity.type,
      config: Object.fromEntries(
        activity.properties
          .filter(p => p.defaultValue !== undefined)
          .map(p => [p.name, p.defaultValue]),
      ),
      outputs: {},
    },
  };
}
