import { create } from 'zustand';
import { Node, Edge } from '@xyflow/react';
import { WorkflowData, Variable, RpaElement } from '../types';
import { generateId } from '../utils/id-generator';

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
  
  // Actions
  setNodes: (nodes: Node[]) => void;
  setEdges: (edges: Edge[]) => void;
  addNode: (node: Node) => void;
  updateNodeData: (nodeId: string, data: any) => void;
  removeNode: (nodeId: string) => void;
  addEdge: (edge: Edge) => void;
  removeEdge: (edgeId: string) => void;
  selectNode: (nodeId: string | null) => void;
  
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
  loadWorkflow: (json: string) => void;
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

export const useWorkflowStore = create<WorkflowState>((set, get) => ({
  workflow: defaultWorkflow,
  nodes: [
    // Default start node
    {
      id: 'start',
      type: 'startEnd',
      position: { x: 400, y: 50 },
      data: { label: '开始', activityType: 'start' },
    },
  ],
  edges: [],
  variables: [],
  elements: [],
  history: [],
  historyIndex: -1,
  redoStack: [],
  selectedNodeId: null,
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

  addVariable: (variable) => {
    const { variables } = get();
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
    const { history, redoStack } = get();
    if (redoStack.length === 0) return;

    const next = redoStack[redoStack.length - 1];
    set({
      nodes: next.nodes,
      edges: next.edges,
      history: [...history, { nodes: [...next.nodes], edges: [...next.edges] }],
      historyIndex: history.length,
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
      set({
        workflow: data,
        nodes: data.nodes as Node[],
        edges: data.edges as Edge[],
        variables: data.variables || [],
        elements: data.elements || [],
        history: [],
        historyIndex: -1,
        redoStack: [],
        selectedNodeId: null,
      });
    } catch (e) {
      console.error('Failed to load workflow:', e);
    }
  },

  newWorkflow: () => {
    set({
      workflow: { ...defaultWorkflow, id: generateId(), createdAt: new Date().toISOString() },
      nodes: [
        {
          id: 'start',
          type: 'startEnd',
          position: { x: 400, y: 50 },
          data: { label: '开始', activityType: 'start' },
        },
      ],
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
