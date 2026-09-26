import React, { memo } from 'react';
import { Handle, Position, NodeProps } from '@xyflow/react';
import { useWorkflowStore } from '../../../store/workflow-store';
import { useUIStore } from '../../../store/ui-store';

const StartEndNode: React.FC<NodeProps> = ({ id, data }) => {
  const label = (data as any).label as string;
  const activityType = (data as any).activityType as string;
  const isStart = activityType === 'start';
  const selectNode = useWorkflowStore(s => s.selectNode);
  const currentRunningNodeId = useUIStore(s => s.currentRunningNodeId);
  const isRunning = currentRunningNodeId === id;

  return (
    <div
      className={`rounded-full shadow-lg flex items-center justify-center cursor-pointer transition-all ${isRunning ? 'node-running' : ''}`}
      style={{
        width: 80,
        height: 40,
        background: isStart ? '#1677ff' : '#ff4d4f',
        border: `2px solid ${isStart ? '#4096ff' : '#ff7875'}`,
        opacity: isRunning ? 1 : 1,
      }}
      onClick={() => selectNode(id)}
    >
      <span className="text-white text-xs font-semibold">{label}</span>

      {/* Input handle (top) — Start node also needs it so it can be targeted by undo, etc */}
      <Handle
        type="target"
        position={Position.Top}
        style={{
          width: 10,
          height: 10,
          background: '#555',
          border: '2px solid #2d2d30',
          borderRadius: '50%',
        }}
      />

      {/* Output handle (bottom) */}
      <Handle
        type="source"
        position={Position.Bottom}
        id="default"
        style={{
          width: 10,
          height: 10,
          background: '#555',
          border: '2px solid #2d2d30',
          borderRadius: '50%',
        }}
      />

      {/* Running indicator */}
      {isRunning && (
        <div
          className="absolute -top-2 -right-2 w-4 h-4 rounded-full flex items-center justify-center"
          style={{ background: '#1677ff' }}
        >
          <div className="w-2 h-2 rounded-full bg-white animate-pulse" />
        </div>
      )}
    </div>
  );
};

export default memo(StartEndNode);
