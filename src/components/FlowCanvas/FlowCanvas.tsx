import React, { useCallback, useRef } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  addEdge,
  Connection,
  ReactFlowProvider,
  BackgroundVariant,
  Node,
  Edge,
  applyNodeChanges,
  applyEdgeChanges,
} from '@xyflow/react';
import { useWorkflowStore } from '../../store/workflow-store';
import { useUIStore } from '../../store/ui-store';
import { getActivityByType } from '../../activities';
import { generateId } from '../../utils/id-generator';
import BaseNode from './nodes/BaseNode';
import StartEndNode from './nodes/StartEndNode';

const nodeTypes = { base: BaseNode, startEnd: StartEndNode };

const FlowCanvasInner: React.FC = () => {
  const wrapperRef = useRef<HTMLDivElement>(null);

  // Subscribe to store for rendering, but always READ fresh state in callbacks
  const nodes = useWorkflowStore(s => s.nodes);
  const edges = useWorkflowStore(s => s.edges);
  const setNodes = useWorkflowStore(s => s.setNodes);
  const setEdges = useWorkflowStore(s => s.setEdges);
  const selectNode = useWorkflowStore(s => s.selectNode);
  const pushHistory = useWorkflowStore(s => s.pushHistory);
  const addLog = useUIStore(s => s.addLog);

  const onNodesChange = useCallback((changes: any[]) => {
    if (changes.some(c => c.type === 'remove')) pushHistory();
    setNodes(applyNodeChanges(changes, useWorkflowStore.getState().nodes));
  }, [setNodes, pushHistory]);

  const onEdgesChange = useCallback((changes: any[]) => {
    if (changes.some(c => c.type === 'remove')) pushHistory();
    setEdges(applyEdgeChanges(changes, useWorkflowStore.getState().edges));
  }, [setEdges, pushHistory]);

  const onConnect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target) return;
    pushHistory();
    const freshEdges = useWorkflowStore.getState().edges;
    const newEdge: Edge = {
      ...connection,
      id: generateId(),
      type: 'smoothstep',
      animated: true,
      style: { stroke: '#555', strokeWidth: 2 },
      markerEnd: { type: 'arrowclosed' as any, color: '#555' },
    };
    setEdges(addEdge(newEdge, freshEdges));
  }, [setEdges, pushHistory]);

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  const onDrop = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    const data = event.dataTransfer.getData('application/rpa-activity');
    if (!data) return;

    const activityData = JSON.parse(data);
    const activity = getActivityByType(activityData.type);

    // Always read fresh state
    const freshNodes = useWorkflowStore.getState().nodes;
    const maxY = freshNodes.reduce((max: number, n: any) => Math.max(max, n.position?.y || 0), 0);

    pushHistory();

    const newNode: Node = {
      id: generateId(),
      type: 'base',
      position: { x: 400, y: maxY + 120 },
      data: {
        label: activityData.label,
        activityType: activityData.type,
        config: activity
          ? Object.fromEntries(
              activity.properties
                .filter(p => p.defaultValue !== undefined)
                .map(p => [p.name, p.defaultValue])
            )
          : {},
        outputs: {},
      },
    };

    // Auto-connect: if there are existing nodes, connect the last one to this new node
    const newEdges = [...useWorkflowStore.getState().edges];
    if (freshNodes.length > 0) {
      const lastNode = freshNodes[freshNodes.length - 1];
      newEdges.push({
        id: generateId(),
        source: lastNode.id,
        target: newNode.id,
        sourceHandle: 'default',
        type: 'smoothstep',
        animated: true,
        style: { stroke: '#555', strokeWidth: 2 },
        markerEnd: { type: 'arrowclosed' as any, color: '#555' },
      });
    }
    setNodes([...freshNodes, newNode]);
    setEdges(newEdges);
    addLog({ level: 'info', message: `已添加组件: ${activityData.label}` });
  }, [setNodes, addLog, pushHistory]);

  const onNodeClick = useCallback((_: any, node: any) => {
    selectNode(node.id);
  }, [selectNode]);

  const onPaneClick = useCallback(() => {
    selectNode(null);
  }, [selectNode]);

  return (
    <div ref={wrapperRef} className="w-full h-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onNodeClick={onNodeClick}
        onPaneClick={onPaneClick}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.3 }}
        deleteKeyCode={['Backspace', 'Delete']}
        defaultEdgeOptions={{
          type: 'smoothstep',
          animated: true,
          style: { stroke: '#555', strokeWidth: 2 },
          markerEnd: { type: 'arrowclosed', color: '#555' } as any,
        }}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#333" />
        <Controls style={{ background: '#2d2d30', borderColor: '#3e3e42' }} />
        <MiniMap
          nodeColor={(n: any) => {
            if (n.type === 'startEnd') return '#1677ff';
            return getActivityByType(n.data?.activityType)?.color || '#666';
          }}
          maskColor="rgba(0,0,0,0.5)"
          style={{ background: '#252526', border: '1px solid #3e3e42' }}
        />
      </ReactFlow>
    </div>
  );
};

const FlowCanvas: React.FC = () => (
  <ReactFlowProvider>
    <FlowCanvasInner />
  </ReactFlowProvider>
);

export default FlowCanvas;
