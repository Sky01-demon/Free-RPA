import { create } from 'zustand';
import { Node, Edge } from '@xyflow/react';
import { WorkflowData, Variable, RpaElement } from '../types';
import { generateId } from '../utils/id-generator';
import {
  anchorBefore, buildFlowTree, cloneClipboard, duplicateStep as duplicateStepIn, freeSpotNear,
  insertStep as insertStepIn, moveStep as moveStepIn, pasteStep as pasteStepIn, removeStep as removeStepIn,
  subtreeIdsOf, type StepTarget,
} from '../utils/flow-tree';

interface WorkflowState {
  // Current workflow
  workflow: WorkflowData;
  nodes: Node[];
  edges: Edge[];
  variables: Variable[];
  elements: RpaElement[];

  // History for undo/redo
  history: { nodes: Node[]; edges: Edge[] }[];
  historyIndex: number;
  redoStack: { nodes: Node[]; edges: Edge[] }[];

  // Selection
  selectedNodeId: string | null;

  // 剪贴板：复制/粘贴节点（放在 store 里，画布与快捷键共用同一份）
  clipboard: { nodes: Node[]; edges: Edge[] } | null;

  // Actions
  setNodes: (nodes: Node[]) => void;
  setEdges: (edges: Edge[]) => void;
  addNode: (node: Node) => void;
  updateNodeData: (nodeId: string, data: any) => void;
  removeNode: (nodeId: string) => void;
  addEdge: (edge: Edge) => void;
  removeEdge: (edgeId: string) => void;
  selectNode: (nodeId: string | null) => void;

  /** 重命名节点（只改 label，component 类型不变） */
  renameNode: (nodeId: string, label: string) => void;
  /** 禁用/启用节点：禁用的节点运行时会跳过 */
  setNodeDisabled: (nodeId: string, disabled: boolean) => void;
  toggleNodeDisabled: (nodeId: string) => void;
  /** 复制选中的节点到剪贴板（默认复制当前选中；可传列表） */
  copyNodes: (nodeIds?: string[]) => number;
  /** 把剪贴板内容粘贴出来，返回新节点 id 列表 */
  pasteNodes: (offset?: { x: number; y: number }) => string[];
  /** 复制节点（含下游连线）并立即插入画布 */
  duplicateNode: (nodeId: string) => string | null;
  /** 清单里点选一步：同时同步画布的选中标记，切回画布选中的还是这一步 */
  selectNodeOnly: (nodeId: string | null) => void;

  // 清单模式的步骤编辑（见 utils/flow-tree.ts）：增删挪都会自动接好上下游连线
  /** 把新节点插到某个块的第 index 步之前 */
  insertStep: (node: Node, target: StepTarget) => boolean;
  /** 把已有步骤（连同内嵌块）挪到另一个位置 */
  moveStep: (nodeId: string, target: StepTarget) => boolean;
  /** 删掉步骤及内嵌块并接上上下游；返回删掉的节点数 */
  removeStep: (nodeId: string) => number;
  /** 粘贴到指定位置 */
  pasteStep: (target: StepTarget) => string[];
  /** 在原步骤后面复制一份（连同内嵌块） */
  duplicateStep: (nodeId: string) => string | null;
  /** 复制一个步骤及内嵌块到剪贴板 */
  copyStep: (nodeId: string) => number;
  /** 粘贴 / 双击添加的默认位置：选中了就插在它后面，否则追加到主流程末尾 */
  targetAfterSelected: () => StepTarget;

  // Variable management
  addVariable: (variable: Variable) => void;
  updateVariable: (name: string, updates: Partial<Variable>) => void;
  removeVariable: (name: string) => void;

  // Element library
  addElement: (element: RpaElement) => void;
  updateElement: (id: string, updates: Partial<RpaElement>) => void;
  removeElement: (id: string) => void;

  // History
  pushHistory: () => void;
  undo: () => void;
  redo: () => void;

  // Workflow management
  setWorkflow: (workflow: WorkflowData) => void;
  saveWorkflow: () => string;
  loadWorkflow: (json: string) => boolean;
  newWorkflow: () => void;
  updateWorkflowName: (name: string) => void;

  // File path
  filePath: string | null;
  setFilePath: (path: string | null) => void;
}

const defaultWorkflow: WorkflowData = {
  id: generateId(),
  name: '新建流程',
  description: '',
  nodes: [],
  edges: [],
  variables: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const startNode = (): Node => ({
  id: 'start',
  type: 'startEnd',
  position: { x: 400, y: 40 },
  data: { label: '开始', activityType: 'start', config: {}, outputs: {} },
});

/** 节点是否被禁用（禁用 = 运行时跳过，但连线保留） */
function isDisabled(node: Node | undefined): boolean {
  return (node?.data as any)?.disabled === true;
}

export const useWorkflowStore = create<WorkflowState>((set, get) => ({
  workflow: defaultWorkflow,
  nodes: [startNode()],
  edges: [],
  variables: [],
  elements: [],
  history: [],
  historyIndex: -1,
  redoStack: [],
  selectedNodeId: null,
  clipboard: null,
  filePath: null,

  setNodes: (nodes) => {
    set({ nodes });
  },

  setEdges: (edges) => {
    set({ edges });
  },

  addNode: (node) => {
    const { nodes } = get();
    get().pushHistory();
    set({ nodes: [...nodes, node] });
  },

  updateNodeData: (nodeId, data) => {
    const { nodes } = get();
    set({
      nodes: nodes.map(n =>
        n.id === nodeId ? { ...n, data: { ...n.data, ...data } } : n
      ),
    });
  },

  removeNode: (nodeId) => {
    if (nodeId === 'start') return; // Can't remove start node
    const { nodes, edges } = get();
    get().pushHistory();
    set({
      nodes: nodes.filter(n => n.id !== nodeId),
      edges: edges.filter(e => e.source !== nodeId && e.target !== nodeId),
      selectedNodeId: get().selectedNodeId === nodeId ? null : get().selectedNodeId,
    });
  },

  addEdge: (edge) => {
    const { edges } = get();
    get().pushHistory();
    set({ edges: [...edges, edge] });
  },

  removeEdge: (edgeId) => {
    const { edges } = get();
    get().pushHistory();
    set({ edges: edges.filter(e => e.id !== edgeId) });
  },

  selectNode: (nodeId) => {
    set({ selectedNodeId: nodeId });
  },

  renameNode: (nodeId, label) => {
    const next = String(label || '').trim();
    if (!next) return;
    get().updateNodeData(nodeId, { label: next, customLabel: true });
  },

  setNodeDisabled: (nodeId, disabled) => {
    if (nodeId === 'start') return;
    get().updateNodeData(nodeId, { disabled });
  },

  toggleNodeDisabled: (nodeId) => {
    const node = get().nodes.find(n => n.id === nodeId);
    if (!node || nodeId === 'start') return;
    get().setNodeDisabled(nodeId, !isDisabled(node));
  },

  copyNodes: (nodeIds) => {
    const { nodes, edges, selectedNodeId } = get();
    const ids = nodeIds && nodeIds.length
      ? new Set(nodeIds)
      : new Set(selectedNodeId ? [selectedNodeId] : []);
    // 快照当前应选中的节点：没显式传入时以 selectedNodeId 为准
    const picked = nodes.filter(n => ids.has(n.id) && (n.data as any)?.activityType !== 'start');
    if (picked.length === 0) return 0;
    const pickedIds = new Set(picked.map(n => n.id));
    // 只保留「两端都在选中集合内」的连线，避免复制出来的节点仍连着原来的上游
    const innerEdges = edges.filter(e => pickedIds.has(e.source) && pickedIds.has(e.target));
    set({ clipboard: { nodes: picked.map(n => ({ ...n, data: { ...(n.data as any) } })), edges: innerEdges } });
    return picked.length;
  },

  pasteNodes: (offset = { x: 40, y: 40 }) => {
    const clip = get().clipboard;
    if (!clip || clip.nodes.length === 0) return [];
    get().pushHistory();
    // 每次粘贴都重新生成 id（同一份剪贴板可以粘贴多次，id 不能撞）
    const clone = cloneClipboard(clip, offset);
    const { nodes, edges } = get();
    set({
      nodes: [...nodes, ...clone.nodes],
      edges: [...edges, ...clone.edges],
      selectedNodeId: clone.nodes[0]?.id ?? get().selectedNodeId,
    });
    // 剪贴板保留，方便连续粘贴
    return clone.nodes.map(n => n.id);
  },

  duplicateNode: (nodeId) => {
    const node = get().nodes.find(n => n.id === nodeId);
    if (!node || (node.data as any)?.activityType === 'start') return null;
    get().pushHistory();
    const newId = generateId();
    const newNode: Node = {
      ...node,
      id: newId,
      position: { x: (node.position?.x || 0) + 40, y: (node.position?.y || 0) + 40 },
      selected: false,
      data: JSON.parse(JSON.stringify(node.data ?? {})),
    };
    set({ nodes: [...get().nodes, newNode], selectedNodeId: newId });
    return newId;
  },

  /** 在全部块（主流程、内嵌、未接入）里找某个步骤所在的位置 */
  targetAfterSelected: () => {
    const { nodes, edges, selectedNodeId } = get();
    if (!selectedNodeId) return { parentId: null, handle: null, index: -1 };
    const tree = buildFlowTree(nodes, edges);
    const walk = (b: { parentId: string | null; handle: string | null; steps: any[] }): StepTarget | null => {
      const index = b.steps.findIndex(s => s.id === selectedNodeId);
      if (index >= 0) return { parentId: b.parentId, handle: b.handle, index: index + 1 };
      for (const s of b.steps) for (const child of s.blocks) {
        const hit = walk(child);
        if (hit) return hit;
      }
      return null;
    };
    return walk(tree.root) || tree.orphans.map(walk).find(Boolean) || { parentId: null, handle: null, index: -1 };
  },

  selectNodeOnly: (nodeId) => {
    const { nodes } = get();
    set({
      selectedNodeId: nodeId,
      nodes: nodes.map(n => (n.selected === (n.id === nodeId) ? n : { ...n, selected: n.id === nodeId })),
    });
  },

  insertStep: (node, target) => {
    const { nodes, edges } = get();
    // 新节点挨着它逻辑上的「上一步」放到画布上，别压到别人
    const anchor = anchorBefore(nodes, edges, target);
    const placed: Node = { ...node, position: freeSpotNear(nodes, anchor) };
    const res = insertStepIn(nodes, edges, placed, target);
    if (!res.ok) return false;
    get().pushHistory();
    set({ nodes: res.nodes, edges: res.edges, selectedNodeId: node.id });
    return true;
  },

  moveStep: (nodeId, target) => {
    const { nodes, edges } = get();
    const res = moveStepIn(nodes, edges, nodeId, target);
    if (!res.ok || res.edges === edges) return res.ok;
    get().pushHistory();
    set({ nodes: res.nodes, edges: res.edges, selectedNodeId: nodeId });
    return true;
  },

  removeStep: (nodeId) => {
    const { nodes, edges, selectedNodeId } = get();
    const res = removeStepIn(nodes, edges, nodeId);
    if (!res.ok) return 0;
    get().pushHistory();
    set({
      nodes: res.nodes,
      edges: res.edges,
      selectedNodeId: selectedNodeId === nodeId ? null : selectedNodeId,
    });
    return res.removed;
  },

  pasteStep: (target) => {
    const { nodes, edges, clipboard } = get();
    const res = pasteStepIn(nodes, edges, clipboard, target);
    if (!res.ok) return [];
    get().pushHistory();
    set({ nodes: res.nodes, edges: res.edges, selectedNodeId: res.ids[0] ?? get().selectedNodeId });
    return res.ids;
  },

  duplicateStep: (nodeId) => {
    const { nodes, edges } = get();
    const res = duplicateStepIn(nodes, edges, nodeId);
    if (!res.ok || !res.id) return null;
    get().pushHistory();
    set({ nodes: res.nodes, edges: res.edges, selectedNodeId: res.id });
    return res.id;
  },

  copyStep: (nodeId) => {
    const { nodes, edges } = get();
    const ids = subtreeIdsOf(buildFlowTree(nodes, edges), nodeId);
    return get().copyNodes([...ids]);
  },

  addVariable: (variable) => {
    const { variables } = get();
    // 同名去重：属性面板逐键登记 / 运行时 onVariableChange 反复上报，都会走到这里。
    // 不去重的话「设置变量」节点每跑一次就把变量面板加长一条（同名变量一堆，改值只能改到其中一条）。
    if (variables.some(v => v.name === variable.name)) {
      const name = variable.name;
      set({
        variables: variables.map(v =>
          v.name === name ? { ...v, ...variable, type: variable.type || v.type } : v
        ),
      });
      return;
    }
    set({ variables: [...variables, variable] });
  },

  updateVariable: (name, updates) => {
    const { variables } = get();
    set({
      variables: variables.map(v => v.name === name ? { ...v, ...updates } : v),
    });
  },

  removeVariable: (name) => {
    const { variables } = get();
    set({ variables: variables.filter(v => v.name !== name) });
  },

  addElement: (element) => {
    const { elements } = get();
    set({ elements: [...elements, element] });
  },

  updateElement: (id, updates) => {
    const { elements } = get();
    set({ elements: elements.map(e => e.id === id ? { ...e, ...updates } : e) });
  },

  removeElement: (id) => {
    const { elements } = get();
    set({ elements: elements.filter(e => e.id !== id) });
  },

  pushHistory: () => {
    const { nodes, edges, history, historyIndex } = get();
    const newHistory = history.slice(0, historyIndex + 1);
    newHistory.push({ nodes: [...nodes], edges: [...edges] });
    // Keep max 50 history states
    if (newHistory.length > 50) newHistory.shift();
    set({ history: newHistory, historyIndex: newHistory.length - 1, redoStack: [] });
  },

  undo: () => {
    const { history, historyIndex, nodes, edges, redoStack } = get();
    if (historyIndex < 0) return;

    const prev = history[historyIndex];
    set({
      nodes: prev.nodes,
      edges: prev.edges,
      historyIndex: historyIndex - 1,
      redoStack: [...redoStack, { nodes: [...nodes], edges: [...edges] }],
    });
  },

  redo: () => {
    // 重做 = 把历史指针往回推一格，用的是 undo 当初存下的快照。
    // 不能再往 history 里追加一份（老实现在这里 push，导致：① 重做后第一次撤销点不动，
    // 因为 history[historyIndex] 正好是刚恢复的那份状态；② 反复重做/撤销让历史无限膨胀，
    // 每次都是整份节点+连线的拷贝，长会话白吃内存，还绕过了 pushHistory 的 50 条上限）。
    const { history, historyIndex, redoStack } = get();
    if (redoStack.length === 0) return;

    const next = redoStack[redoStack.length - 1];
    set({
      nodes: next.nodes,
      edges: next.edges,
      historyIndex: Math.min(historyIndex + 1, history.length - 1),
      redoStack: redoStack.slice(0, -1),
    });
  },

  setWorkflow: (workflow) => {
    set({
      workflow,
      nodes: workflow.nodes as Node[],
      edges: workflow.edges as Edge[],
      variables: workflow.variables,
      elements: workflow.elements || [],
    });
  },

  saveWorkflow: () => {
    const { nodes, edges, variables, elements, workflow } = get();
    const data: WorkflowData = {
      ...workflow,
      nodes: nodes as any,
      edges: edges as any,
      variables,
      elements,
      updatedAt: new Date().toISOString(),
    };
    return JSON.stringify(data, null, 2);
  },

  loadWorkflow: (json) => {
    try {
      const data: WorkflowData = JSON.parse(json);
      if (!data || typeof data !== 'object') throw new Error('不是流程文件');
      if (!Array.isArray(data.nodes)) throw new Error('流程文件里没有节点列表');
      set({
        workflow: {
          ...defaultWorkflow,
          ...data,
          nodes: data.nodes,
          edges: Array.isArray(data.edges) ? data.edges : [],
        },
        nodes: data.nodes as Node[],
        edges: (Array.isArray(data.edges) ? data.edges : []) as Edge[],
        variables: Array.isArray(data.variables) ? data.variables : [],
        elements: Array.isArray(data.elements) ? data.elements : [],
        history: [],
        historyIndex: -1,
        redoStack: [],
        selectedNodeId: null,
      });
      return true;
    } catch (e: any) {
      console.error('Failed to load workflow:', e);
      return false;
    }
  },

  newWorkflow: () => {
    set({
      workflow: { ...defaultWorkflow, id: generateId(), createdAt: new Date().toISOString() },
      nodes: [startNode()],
      edges: [],
      variables: [],
      elements: [],
      history: [],
      historyIndex: -1,
      redoStack: [],
      selectedNodeId: null,
      filePath: null,
    });
  },

  updateWorkflowName: (name) => {
    const { workflow } = get();
    set({ workflow: { ...workflow, name } });
  },

  setFilePath: (path) => {
    set({ filePath: path });
  },
}));
