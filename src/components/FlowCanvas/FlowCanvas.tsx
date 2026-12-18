import React, { useCallback, useEffect, useRef } from 'react';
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
  useReactFlow,
} from '@xyflow/react';
import { message } from 'antd';
import { AimOutlined } from '@ant-design/icons';
import { useWorkflowStore } from '../../store/workflow-store';
import { useUIStore } from '../../store/ui-store';
import { getActivityByType } from '../../activities';
import { generateId } from '../../utils/id-generator';
import { layoutFlow } from '../../utils/flow-layout';
import { makeEdge } from '../../utils/flow-tree';
import { createNodeFromActivity } from '../../utils/node-factory';
import { TOKENS } from '../../theme/palette';
import { ACTIVITY_MIME } from '../ActivityPalette/DraggableActivity';
import BaseNode from './nodes/BaseNode';
import StartEndNode from './nodes/StartEndNode';

const nodeTypes = { base: BaseNode, startEnd: StartEndNode };

/**
 * 画布模式：节点 + 连线。
 * 快捷键、重命名、节点编辑菜单都在外层（MainLayout / EditorHead）统一处理，这里只管画布本身：
 * 拖入组件、连线、整理布局。「整理布局」排出来的形状和清单模式是同一个。
 */
const FlowCanvasInner: React.FC = () => {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const { screenToFlowPosition, fitView } = useReactFlow();

  // Subscribe to store for rendering, but always READ fresh state in callbacks
  const nodes = useWorkflowStore(s => s.nodes);
  const edges = useWorkflowStore(s => s.edges);
  const setNodes = useWorkflowStore(s => s.setNodes);
  const setEdges = useWorkflowStore(s => s.setEdges);
  const selectNode = useWorkflowStore(s => s.selectNode);
  const pushHistory = useWorkflowStore(s => s.pushHistory);
  const addLog = useUIStore(s => s.addLog);
  const runStatus = useUIStore(s => s.runStatus);
  const theme = useUIStore(s => s.theme);
  const quickAdd = useUIStore(s => s.quickAdd);
  const canvasCmd = useUIStore(s => s.canvasCmd);

  const onNodesChange = useCallback((changes: any[]) => {
    // 只在「真的删掉了东西」时记撤销，纯拖动/选中不该占撤销栈
    if (changes.some(c => c.type === 'remove')) pushHistory();
    setNodes(applyNodeChanges(changes, useWorkflowStore.getState().nodes));
  }, [setNodes, pushHistory]);

  const onEdgesChange = useCallback((changes: any[]) => {
    if (changes.some(c => c.type === 'remove')) pushHistory();
    setEdges(applyEdgeChanges(changes, useWorkflowStore.getState().edges));
  }, [setEdges, pushHistory]);

  const onConnect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target) return;
    if (connection.source === connection.target) {
      message.warning('不能把节点连到自己');
      return;
    }
    pushHistory();
    const freshEdges = useWorkflowStore.getState().edges;
    setEdges(addEdge(makeEdge(connection.source, connection.target, connection.sourceHandle || 'default') as Edge, freshEdges));
  }, [setEdges, pushHistory]);

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  /** 把一个新节点放到了 position：自动接在流程末尾（最后一个没有出边的节点后面） */
  const placeNode = useCallback((newNode: Node, position: { x: number; y: number }) => {
    const state = useWorkflowStore.getState();
    const activity = getActivityByType((newNode.data as any).activityType);

    // 自动连线：只接在当前流程的「末尾」——最后一个没有任何出边、又不是「流程结束」的节点。
    // 老实现固定连 nodes[最后一项]，节点一多就乱接（接到分支配件或无关分支上）。
    const hasOutgoing = new Set(state.edges.map(e => e.source));
    const leafNodes = state.nodes.filter(n => !hasOutgoing.has(n.id) && (n.data as any)?.activityType !== 'flow.end');
    const anchor = leafNodes[leafNodes.length - 1];

    // 要接在 anchor 后面时，落点不能跑到它上方 —— 否则连线会绕一大圈从上面折回来。
    if (anchor && leafNodes.length === 1 && position.y <= anchor.position.y) {
      position.y = anchor.position.y + 120;
    }

    const newEdges = [...state.edges];
    if (anchor && leafNodes.length === 1) {
      newEdges.push(makeEdge(anchor.id, newNode.id));
    } else if (leafNodes.length > 1) {
      // 有多个末尾（分支）：不猜，交给用户自己连，避免接错分支
      addLog({ level: 'warn', message: `⚠️ 流程有 ${leafNodes.length} 个分支末尾，新加的「${activity?.label || '组件'}」未自动连线，请手动连上目标分支` });
    }

    pushHistory();
    setNodes([...state.nodes, { ...newNode, position }]);
    setEdges(newEdges);
    selectNode(newNode.id);
    addLog({ level: 'info', message: `已添加组件: ${activity?.label || '组件'}` });
  }, [setNodes, setEdges, selectNode, addLog, pushHistory]);

  const onDrop = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    const data = event.dataTransfer.getData(ACTIVITY_MIME);
    if (!data) return;

    let activityData: any;
    try { activityData = JSON.parse(data); } catch { return; }
    const activity = getActivityByType(activityData.type);
    if (!activity) {
      message.error('未知组件类型，无法添加到画布');
      return;
    }

    // 落点：优先放在鼠标位置（原来一律堆在画布最下面，多拖几个全叠在一起）
    const dropPos = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    placeNode(createNodeFromActivity(activity), { x: Math.round(dropPos.x - 107), y: Math.round(dropPos.y - 30) });
  }, [screenToFlowPosition, placeNode]);

  // 组件库里双击 / 点 +：加到当前视野的中间偏下，并接在流程末尾。
  // 处理完要清掉请求：不然下次从清单切回画布、这个组件重新挂载时，会把上一次的请求再执行一遍。
  const clearQuickAdd = useUIStore(s => s.clearQuickAdd);
  useEffect(() => {
    if (!quickAdd) return;
    clearQuickAdd();
    if (useUIStore.getState().editMode !== 'canvas') return;
    const activity = getActivityByType(quickAdd.type);
    if (!activity) return;
    const rect = wrapperRef.current?.getBoundingClientRect();
    const center = rect
      ? screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
      : { x: 400, y: 200 };
    placeNode(createNodeFromActivity(activity), { x: Math.round(center.x - 107), y: Math.round(center.y - 30) });
  }, [quickAdd, clearQuickAdd, screenToFlowPosition, placeNode]);

  const onNodeClick = useCallback((_: any, node: any) => {
    selectNode(node.id);
  }, [selectNode]);

  const onPaneClick = useCallback(() => {
    selectNode(null);
  }, [selectNode]);

  // ── 顶栏发来的命令 ────────────────────────────────
  const handleAutoLayout = useCallback(() => {
    const state = useWorkflowStore.getState();
    if (state.nodes.length < 2) return;
    pushHistory();
    setNodes(layoutFlow(state.nodes as any, state.edges as any) as any);
    setTimeout(() => fitView({ padding: 0.2, duration: 300 }), 30);
    message.success('已重新整理流程布局');
  }, [pushHistory, setNodes, fitView]);

  const handleFit = useCallback(() => {
    fitView({ padding: 0.2, duration: 300, maxZoom: 1 });
  }, [fitView]);

  useEffect(() => {
    if (!canvasCmd) return;
    if (canvasCmd.name === 'layout') handleAutoLayout();
    else handleFit();
  }, [canvasCmd, handleAutoLayout, handleFit]);

  const isRunning = runStatus === 'running' || runStatus === 'paused';
  const selectedCount = nodes.filter(n => n.selected).length;

  return (
    <div ref={wrapperRef} className="w-full h-full relative">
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
        fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
        minZoom={0.2}
        maxZoom={1.6}
        deleteKeyCode={null}
        multiSelectionKeyCode={['Control', 'Meta']}
        selectionKeyCode={['Shift']}
        proOptions={{ hideAttribution: true }}
        defaultEdgeOptions={{ type: 'smoothstep', animated: true, markerEnd: { type: 'arrowclosed' } as any }}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.3} color={TOKENS[theme]['--grid-dot']} />
        <Controls showInteractive={false} position="bottom-left" />
        {nodes.length > 14 && (
          <MiniMap
            nodeColor={(n: any) => getActivityByType(n.data?.activityType)?.color || (theme === 'dark' ? '#44546c' : '#b7c0cd')}
            nodeStrokeWidth={0}
            maskColor={theme === 'dark' ? 'rgba(8,11,17,0.75)' : 'rgba(246,248,251,0.74)'}
            style={{ width: 132, height: 86 }}
            position="bottom-right"
          />
        )}
      </ReactFlow>

      {/* 运行中的只读提示 */}
      {isRunning && (
        <div className="canvas-notice">
          <span className="rpa-status-dot" style={{ color: 'var(--accent-text)' }} />
          流程运行中：编辑会在下次运行时生效
        </div>
      )}

      {selectedCount > 1 && (
        <div className="canvas-notice" style={{ top: 'auto', bottom: 12, left: '50%', transform: 'translateX(-50%)' }}>
          已选中 {selectedCount} 个节点 · Ctrl+C 复制 · Delete 删除
        </div>
      )}

      {/* 空画布引导：只在「真的什么都没有」时出现，并且不压在开始节点上 */}
      {nodes.length <= 1 && (
        <div className="canvas-hint">
          <span className="canvas-hint__icon"><AimOutlined /></span>
          <div style={{ fontSize: 13.5, color: 'var(--text-2)', fontWeight: 500 }}>从左侧把一个组件拖到画布上，开始搭建流程</div>
          <div className="rpa-help">
            也可以点顶部「录制」，把你的鼠标键盘操作直接录成流程
            <br />
            想要更简单的编辑方式，把左上角切到「清单」
          </div>
        </div>
      )}
    </div>
  );
};

const FlowCanvas: React.FC = () => (
  <ReactFlowProvider>
    <FlowCanvasInner />
  </ReactFlowProvider>
);

export default FlowCanvas;
