import { create } from 'zustand';
import { LogEntry, RunStatus } from '../types';
import { THEME_STORAGE_KEY, type ThemeName } from '../theme/palette';
import { loadPref, savePref } from '../utils/prefs';

/** 编辑区用哪种方式编辑流程：画布（节点 + 连线）或清单（影刀式的步骤列表） */
export type EditMode = 'canvas' | 'list';

const EDIT_MODE_KEY = 'free-rpa.editMode';

function readStoredEditMode(): EditMode {
  return loadPref(EDIT_MODE_KEY) === 'list' ? 'list' : 'canvas';
}

// 日志容量上限：长流程 / 循环执行会不停 addLog，不设上限会无限吃内存，
// 并把侧栏日志列表越渲染越慢。超出后丢弃最旧的日志。
export const MAX_LOG_ENTRIES = 1000;

/** 单次节点执行的结果（输出面板「运行结果」页签展示） */
export interface NodeRunResult {
  nodeId: string;
  label: string;
  activityType: string;
  status: 'ok' | 'error' | 'skipped';
  /** 组件返回的对象（执行器返回值） */
  output?: Record<string, any>;
  /** 写进变量的名字 → 值 */
  variables?: Record<string, any>;
  error?: string;
  startedAt: number;
  durationMs: number;
}

/** 底部输出面板的页签（新增「输出结果」与原「运行日志/变量」并列） */
export type BottomTab = 'log' | 'variables' | 'output';

interface UIState {
  // Panels
  leftPanelCollapsed: boolean;
  rightPanelCollapsed: boolean;
  bottomPanelCollapsed: boolean;
  bottomPanelTab: BottomTab;
  /** 左侧面板页签：组件库 / 元素库 */
  leftPanelTab: 'palette' | 'elements';
  /** 右侧面板宽度（可拖拽调整） */
  rightPanelWidth: number;
  /** 编辑模式：画布 / 清单 */
  editMode: EditMode;
  /** 界面主题 */
  theme: ThemeName;
  /** 组件库里双击 / 点 + 的「加到流程末尾」请求；当前的编辑区消费，处理完要 clearQuickAdd */
  quickAdd: { type: string; seq: number } | null;
  /** 编辑区顶栏发给画布的命令（整理布局 / 适应画布）；画布消费 */
  canvasCmd: { name: 'layout' | 'fit'; seq: number } | null;
  /** 清单里收起的容器步骤 */
  collapsedSteps: string[];

  // Runtime
  runStatus: RunStatus;
  logs: LogEntry[];
  currentRunningNodeId: string | null;
  /** 最近一次运行里每个节点的执行结果，按发生顺序 */
  runResults: NodeRunResult[];

  // Debugging
  breakpoints: Set<string>;
  stepMode: boolean;
  isPaused: boolean;

  // Recording
  isRecording: boolean;

  // Panel toggles
  toggleLeftPanel: () => void;
  setLeftPanelCollapsed: (collapsed: boolean) => void;
  toggleRightPanel: () => void;
  toggleBottomPanel: () => void;
  setBottomPanelTab: (tab: BottomTab) => void;
  setLeftPanelTab: (tab: 'palette' | 'elements') => void;
  setRightPanelWidth: (width: number) => void;
  setEditMode: (mode: EditMode) => void;
  setTheme: (theme: ThemeName) => void;
  requestQuickAdd: (type: string) => void;
  /** 编辑区处理完添加请求后清掉：不然下次切换模式、另一个编辑区挂载时会把旧请求再执行一遍 */
  clearQuickAdd: () => void;
  requestCanvas: (name: 'layout' | 'fit') => void;
  toggleStepCollapsed: (nodeId: string) => void;
  setCollapsedSteps: (nodeIds: string[]) => void;

  // Runtime controls
  setRunStatus: (status: RunStatus) => void;
  addLog: (log: Omit<LogEntry, 'id' | 'timestamp'>) => void;
  clearLogs: () => void;
  setCurrentRunningNodeId: (nodeId: string | null) => void;

  // Run results
  resetRunResults: () => void;
  recordNodeResult: (result: NodeRunResult) => void;

  // Breakpoints
  toggleBreakpoint: (nodeId: string) => void;
  clearBreakpoints: () => void;

  // Step mode
  setStepMode: (enabled: boolean) => void;
  setIsPaused: (paused: boolean) => void;

  // Recording
  setIsRecording: (recording: boolean) => void;

  // Search
  searchQuery: string;
  setSearchQuery: (query: string) => void;
}

export const useUIStore = create<UIState>((set) => ({
  leftPanelCollapsed: false,
  rightPanelCollapsed: false,
  // 底部输出面板默认收起：编辑区更宽敞；点页签或开始运行时会自动展开
  bottomPanelCollapsed: true,
  bottomPanelTab: 'log',
  leftPanelTab: 'palette',
  rightPanelWidth: 320,
  editMode: readStoredEditMode(),
  theme: loadPref(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light',
  quickAdd: null,
  canvasCmd: null,
  collapsedSteps: [],
  runStatus: 'idle',
  logs: [],
  currentRunningNodeId: null,
  runResults: [],
  breakpoints: new Set<string>(),
  stepMode: false,
  isPaused: false,
  isRecording: false,
  searchQuery: '',

  toggleLeftPanel: () => set((s) => ({ leftPanelCollapsed: !s.leftPanelCollapsed })),
  setLeftPanelCollapsed: (collapsed) => set({ leftPanelCollapsed: collapsed }),
  toggleRightPanel: () => set((s) => ({ rightPanelCollapsed: !s.rightPanelCollapsed })),
  toggleBottomPanel: () => set((s) => ({ bottomPanelCollapsed: !s.bottomPanelCollapsed })),
  setBottomPanelTab: (tab) => set({ bottomPanelTab: tab, bottomPanelCollapsed: false }),
  setLeftPanelTab: (tab) => set({ leftPanelTab: tab }),
  // 320~560 之间，太窄看不出属性值，太宽会把画布挤没
  setRightPanelWidth: (width) => set({ rightPanelWidth: Math.max(280, Math.min(560, Math.round(width))) }),

  setEditMode: (mode) => {
    savePref(EDIT_MODE_KEY, mode);
    set({ editMode: mode });
  },
  setTheme: (theme) => {
    savePref(THEME_STORAGE_KEY, theme);
    set({ theme });
  },
  requestQuickAdd: (type) => set(s => ({ quickAdd: { type, seq: (s.quickAdd?.seq || 0) + 1 } })),
  clearQuickAdd: () => set({ quickAdd: null }),
  requestCanvas: (name) => set(s => ({ canvasCmd: { name, seq: (s.canvasCmd?.seq || 0) + 1 } })),

  toggleStepCollapsed: (nodeId) => set(s => ({
    collapsedSteps: s.collapsedSteps.includes(nodeId)
      ? s.collapsedSteps.filter(id => id !== nodeId)
      : [...s.collapsedSteps, nodeId],
  })),
  setCollapsedSteps: (nodeIds) => set({ collapsedSteps: nodeIds }),

  setRunStatus: (status) => set({ runStatus: status }),
  addLog: (log) =>
    set((s) => {
      const next = [
        ...s.logs,
        {
          ...log,
          id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toLocaleTimeString(),
        },
      ];
      if (next.length > MAX_LOG_ENTRIES) next.splice(0, next.length - MAX_LOG_ENTRIES);
      return { logs: next };
    }),
  clearLogs: () => set({ logs: [] }),
  setCurrentRunningNodeId: (nodeId) => set({ currentRunningNodeId: nodeId }),

  resetRunResults: () => set({ runResults: [] }),
  recordNodeResult: (result) =>
    set((s) => {
      // 同一个节点重跑（循环/重试）时保留最新一条，避免面板被同一个节点刷满
      const others = s.runResults.filter((r) => r.nodeId !== result.nodeId);
      const next = [...others, result];
      if (next.length > 500) next.splice(0, next.length - 500);
      return { runResults: next };
    }),

  toggleBreakpoint: (nodeId) =>
    set((s) => {
      const newBps = new Set(s.breakpoints);
      if (newBps.has(nodeId)) newBps.delete(nodeId);
      else newBps.add(nodeId);
      return { breakpoints: newBps };
    }),
  clearBreakpoints: () => set({ breakpoints: new Set() }),

  setStepMode: (enabled) => set({ stepMode: enabled }),
  setIsPaused: (paused) => set({ isPaused: paused }),

  setIsRecording: (recording) => set({ isRecording: recording }),

  setSearchQuery: (query) => set({ searchQuery: query }),
}));
