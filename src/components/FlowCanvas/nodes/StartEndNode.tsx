import React, { memo } from 'react';
import { Handle, Position, NodeProps } from '@xyflow/react';
import { useWorkflowStore } from '../../../store/workflow-store';
import { useUIStore } from '../../../store/ui-store';

/** 开始 / 结束节点：胶囊造型，和业务节点明显区分 */
const StartEndNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const label = (data as any).label as string;
  const activityType = (data as any).activityType as string;
  const isStart = activityType === 'start';
  const selectNode = useWorkflowStore(s => s.selectNode);
  const currentRunningNodeId = useUIStore(s => s.currentRunningNodeId);
  const isRunning = currentRunningNodeId === id;

  const color = isStart ? 'var(--ok)' : 'var(--err)';
  const text = label || (isStart ? '开始' : '结束');

  return (
    <div
      className={`flex items-center justify-center cursor-pointer ${isRunning ? 'node-running' : ''}`}
      style={{
        minWidth: 96,
        height: 34,
        padding: '0 16px',
        borderRadius: 999,
        background: `color-mix(in srgb, ${color} 14%, var(--bg-panel))`,
        border: `1.5px solid ${selected ? color : `color-mix(in srgb, ${color} 50%, transparent)`}`,
        boxShadow: selected ? `0 0 0 3px color-mix(in srgb, ${color} 20%, transparent), var(--shadow-1)` : 'var(--shadow-1)',
        position: 'relative',
      }}
      onClick={() => selectNode(id)}
    >
      <span style={{ fontSize: 12, fontWeight: 600, color: `color-mix(in srgb, ${color} 82%, var(--text-1))` }}>
        {isStart ? '▶ ' : '■ '}
        {text}
      </span>

      <Handle
        type="target"
        position={Position.Top}
        style={{ width: 8, height: 8, background: 'var(--border-strong)', border: '2px solid var(--bg-canvas)' }}
      />

      <Handle
        type="source"
        position={Position.Bottom}
        id="default"
        style={{ width: 8, height: 8, background: color, border: '2px solid var(--bg-canvas)' }}
      />

      {isRunning && (
        <div
          className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-full flex items-center justify-center"
          style={{ background: 'var(--accent)', boxShadow: '0 0 0 3px var(--accent-soft)' }}
        >
          <div className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
        </div>
      )}
    </div>
  );
};

export default memo(StartEndNode);
