import { create } from 'zustand';
import { LogEntry, RunStatus } from '../types';

interface UIState {
  // Panels
  leftPanelCollapsed: boolean;
  rightPanelCollapsed: boolean;
  bottomPanelCollapsed: boolean;
  bottomPanelTab: 'log' | 'variables' | 'output';

  // Runtime
  runStatus: RunStatus;
  logs: LogEntry[];
  currentRunningNodeId: string | null;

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
  setBottomPanelTab: (tab: 'log' | 'variables' | 'output') => void;

  // Runtime controls
  setRunStatus: (status: RunStatus) => void;
  addLog: (log: Omit<LogEntry, 'id' | 'timestamp'>) => void;
  clearLogs: () => void;
  setCurrentRunningNodeId: (nodeId: string | null) => void;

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
  bottomPanelCollapsed: false,
  bottomPanelTab: 'log',
  runStatus: 'idle',
  logs: [],
  currentRunningNodeId: null,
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

  setRunStatus: (status) => set({ runStatus: status }),
  addLog: (log) =>
    set((s) => ({
      logs: [
        ...s.logs,
        {
          ...log,
          id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toLocaleTimeString(),
        },
      ],
    })),
  clearLogs: () => set({ logs: [] }),
  setCurrentRunningNodeId: (nodeId) => set({ currentRunningNodeId: nodeId }),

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
