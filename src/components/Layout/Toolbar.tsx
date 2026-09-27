import React, { useState, useRef, useCallback, useEffect } from 'react';
import { Button, Tooltip, Input, Divider, message, Dropdown, Modal } from 'antd';
import type { MenuProps } from 'antd';
import {
  PlayCircleOutlined,
  PauseCircleOutlined,
  StopOutlined,
  SaveOutlined,
  FolderOpenOutlined,
  FileAddOutlined,
  UndoOutlined,
  RedoOutlined,
  ThunderboltOutlined,
  DownloadOutlined,
  StepForwardOutlined,
  BugOutlined,
  ClockCircleOutlined,
  ApiOutlined,
  CodeOutlined,
} from '@ant-design/icons';
import { useWorkflowStore } from '../../store/workflow-store';
import { useUIStore } from '../../store/ui-store';
import { WorkflowEngine } from '../../engines/execution-engine';
import { validateFlow } from '../../utils/flow-validator';
import { recorder, RecordedEvent } from '../../engines/recorder';
import SchedulerModal from '../Scheduler/SchedulerModal';
import PythonEnvModal from '../Python/PythonEnvModal';

const Toolbar: React.FC = () => {
  const workflow = useWorkflowStore(s => s.workflow);
  const nodes = useWorkflowStore(s => s.nodes);
  const edges = useWorkflowStore(s => s.edges);
  const variables = useWorkflowStore(s => s.variables);
  const updateWorkflowName = useWorkflowStore(s => s.updateWorkflowName);
  const saveWorkflow = useWorkflowStore(s => s.saveWorkflow);
  const loadWorkflow = useWorkflowStore(s => s.loadWorkflow);
  const newWorkflow = useWorkflowStore(s => s.newWorkflow);
  const undo = useWorkflowStore(s => s.undo);
  const redo = useWorkflowStore(s => s.redo);
  const pushHistory = useWorkflowStore(s => s.pushHistory);

  const runStatus = useUIStore(s => s.runStatus);
  const setRunStatus = useUIStore(s => s.setRunStatus);
  const addLog = useUIStore(s => s.addLog);
  const setBottomPanelTab = useUIStore(s => s.setBottomPanelTab);
  const setCurrentRunningNodeId = useUIStore(s => s.setCurrentRunningNodeId);
  const breakpoints = useUIStore(s => s.breakpoints);
  const stepMode = useUIStore(s => s.stepMode);
  const setStepMode = useUIStore(s => s.setStepMode);
  const setIsPaused = useUIStore(s => s.setIsPaused);

  const [editing, setEditing] = useState(false);
  const [schedulerOpen, setSchedulerOpen] = useState(false);
  const [pythonOpen, setPythonOpen] = useState(false);
  const engineRef = useRef<WorkflowEngine | null>(null);
  const isRecording = useUIStore(s => s.isRecording);
  const setIsRecording = useUIStore(s => s.setIsRecording);
  const setNodes = useWorkflowStore(s => s.setNodes);
  const setEdges = useWorkflowStore(s => s.setEdges);

  const handleRun = useCallback(async () => {
    if (runStatus === 'running' || runStatus === 'paused') return;

    setBottomPanelTab('log');

    // Pre-run validation: block on errors, warn on issues
    const preState = useWorkflowStore.getState();
    const validation = validateFlow(preState.nodes, preState.edges);
    for (const w of validation.warnings) {
      addLog({ level: 'warn', message: `⚠️ 流程校验: ${w}` });
    }
    if (validation.errors.length > 0) {
      for (const e of validation.errors) {
        addLog({ level: 'error', message: `❌ 流程校验失败: ${e}` });
      }
      message.error(`流程校验失败，共 ${validation.errors.length} 个问题，请查看日志`);
      setRunStatus('idle');
      return;
    }

    setRunStatus('running');
    setCurrentRunningNodeId(null);

    // Read fresh state from store (avoid stale closures)
    const freshState = useWorkflowStore.getState();
    const freshNodes = freshState.nodes;
    const freshEdges = freshState.edges;
    const freshVars = freshState.variables;
    const addVariable = freshState.addVariable;
    const updateVariable = freshState.updateVariable;

    const engine = new WorkflowEngine();
    engineRef.current = engine;
    engine.load(freshNodes, freshEdges, freshVars, freshState.elements);

    try {
      await engine.run({
        onNodeStart: (nodeId) => {
          setCurrentRunningNodeId(nodeId);
          const node = freshNodes.find(n => n.id === nodeId);
          const label = (node?.data as any)?.label || nodeId;
          addLog({ level: 'info', message: `▶️ 执行: ${label}`, nodeId });
        },
        onNodeComplete: (nodeId, result) => {
          const node = freshNodes.find(n => n.id === nodeId);
          const label = (node?.data as any)?.label || nodeId;
          addLog({ level: 'success', message: `✅ 完成: ${label}`, nodeId });
        },
        onNodeError: (nodeId, error) => {
          const node = freshNodes.find(n => n.id === nodeId);
          const label = (node?.data as any)?.label || nodeId;
          addLog({ level: 'error', message: `❌ 错误: ${label} - ${error.message}`, nodeId });
        },
        onLog: (level, message, nodeId) => {
          addLog({ level, message, nodeId });
        },
        onVariableChange: (name, value) => {
          // Sync runtime variables back to the store
          const currentVars = useWorkflowStore.getState().variables;
          const exists = currentVars.find(v => v.name === name);
          // 认出运行时产生的网页/元素对象，别一律记成字符串（否则变量面板与
          // 「页面」字段里看不到它们是对象，也没法确认对象确实被传递了）
          const inferType = (v: any): 'number' | 'page' | 'element' | 'string' =>
            typeof v === 'number' ? 'number'
              : (v && typeof v === 'object' && typeof v.pageId === 'string') ? 'page'
                : (v && typeof v === 'object' && typeof v.selector === 'string') ? 'element'
                  : 'string';
          const inferred = inferType(value);
          if (exists) {
            updateVariable(name, { defaultValue: value, ...(exists.type === 'string' && inferred !== 'string' ? { type: inferred } : {}) });
          } else {
            addVariable({ name, type: inferred, defaultValue: value, description: '运行时创建' });
          }
        },
        onBreakpointHit: () => {
          setIsPaused(true);
        },
        breakpoints: stepMode ? undefined : breakpoints,
        stepMode,
        stepDelay: 500,
      });

      setRunStatus('completed');
      setTimeout(() => { if (engineRef.current) setCurrentRunningNodeId(null); }, 500);
    } catch (err: any) {
      if (err.message !== 'STOP_REQUESTED' && err.message !== 'PAUSE_REQUESTED') {
        addLog({ level: 'error', message: `❌ 运行失败: ${err.message}` });
        setRunStatus('error');
      }
    } finally {
      engineRef.current = null;
      setIsPaused(false);
    }
  }, [nodes, edges, variables, runStatus, breakpoints, stepMode, setRunStatus, addLog, setCurrentRunningNodeId, setBottomPanelTab, setIsPaused]);

  const handleRecord = useCallback(() => {
    if (isRecording) {
      // Stop recording and generate workflow
      const events = recorder.stop();
      setIsRecording(false);
      addLog({ level: 'info', message: `🔴 录制停止: 捕获了 ${events.length} 个操作` });

      if (events.length > 0) {
        const { nodes: newNodes, edges: newEdges } = recorder.generateWorkflow(events);
        pushHistory(); // 录制结果可撤销
        // Clear current canvas and add recorded nodes
        setNodes([
          {
            id: 'start',
            type: 'startEnd',
            position: { x: 400, y: 50 },
            data: { label: '开始', activityType: 'start' },
          },
          ...newNodes.filter(n => n.id !== 'start'),
        ]);
        setEdges(newEdges);
        addLog({ level: 'success', message: `✅ 已生成 ${newNodes.length} 个节点的流程` });
      }
    } else {
      // Start recording
      setIsRecording(true);
      setBottomPanelTab('log');
      addLog({ level: 'warn', message: '🔴 开始录制... 请操作界面，完成后点击停止按钮' });
      recorder.start((event: RecordedEvent) => {
        addLog({ level: 'info', message: `📍 ${event.type}: ${JSON.stringify(event.data).substring(0, 60)}` });
      });
    }
  }, [isRecording, setIsRecording, addLog, setNodes, setEdges, setBottomPanelTab]);

  const handleStop = useCallback(() => {
    engineRef.current?.stop();
    setRunStatus('stopped');
    setCurrentRunningNodeId(null);
    setIsPaused(false);
    setTimeout(() => setRunStatus('idle'), 500);
  }, [setRunStatus, setCurrentRunningNodeId, setIsPaused]);

  /** 把安装/诊断的分步结果展示成弹窗（比一行 message 好读得多） */
  const showSteps = useCallback((title: string, steps: any[], extra?: React.ReactNode) => {
    Modal.info({
      title,
      width: 600,
      okText: '知道了',
      content: (
        <div style={{ fontSize: 12, maxHeight: '55vh', overflowY: 'auto' }}>
          {(steps || []).map((s: any, i: number) => (
            <div key={i} style={{ marginBottom: 6, color: s.ok ? '#389e0d' : '#cf1322', lineHeight: '18px' }}>
              {s.ok ? '✓' : '✗'} <b>{s.name}</b>{s.detail ? `：${s.detail}` : ''}
            </div>
          ))}
          {extra && <div style={{ marginTop: 10, color: '#666', lineHeight: '18px' }}>{extra}</div>}
        </div>
      ),
    });
  }, []);

  // 安装那一步的收尾：浏览器退出后主进程会自动清掉「已移除」阻止记录，通知用户一声
  useEffect(() => {
    const api = (window as any).electronAPI;
    const off = api?.onExtensionAutoCleanup?.((info: any) => {
      if (!info?.cleared) return;
      const label = info.browser === 'edge' ? 'Edge' : 'Chrome';
      message.success(`${label} 已退出：已自动清除插件的「已移除」阻止记录，下次打开就会自动装入`);
    });
    return () => { try { off?.(); } catch { /* ignore */ } };
  }, []);

  /**
   * 安装/诊断结果里的「下一步」提示块。三种互相排斥的状态：
   *  - off-store-blocked：新版 Chrome/Edge 把非商店插件的开关置灰了，用户拨不动 → 只能换内置浏览器；
   *  - enable-in-browser：浏览器允许启用，用户点一次「启用」即可；
   *  - restart-browser：注册表已写好，重启浏览器后才会装入。
   */
  const pluginNextSteps = useCallback((needBlocked: string[], needEnable: string[], needRestart: string[]) => {
    const api = (window as any).electronAPI;
    const nameOf = (b: string) => (b === 'edge' ? 'Edge' : 'Chrome');
    const launchBuiltin = async () => {
      const hide = message.loading('正在启动免启用拾取浏览器…', 0);
      try {
        const r = await api.launchBrowserWithExtension('chromium');
        hide();
        showSteps(r?.success ? '✅ 免启用拾取浏览器已启动' : '❌ 启动拾取浏览器失败', r?.steps,
          '这个浏览器里插件已自动加载并生效：直接在网页上拾取即可，不需要安装、也不需要点「启用」。');
      } catch (e: any) { hide(); message.error(e?.message || '启动失败'); }
    };
    return (
      <div style={{ marginTop: 14, padding: '10px 12px', background: '#fffbe6', border: '1px solid #ffe58f', borderRadius: 6 }}>
        {needBlocked.length > 0 && (
          <>
            <div style={{ marginBottom: 8 }}>
              浏览器已把这个非商店来源的插件标为可疑安装并禁止启用（扩展页那个开关是置灰的，详情页只有「保留 / 移除」），
              所以在这个浏览器里装了也用不上 —— 请改用下面这条路：
            </div>
            <Button type="primary" size="small" style={{ marginRight: 8 }} onClick={launchBuiltin}>
              启动免启用拾取浏览器（推荐，零点击）
            </Button>
            {needBlocked.map((b: string) => (
              <Button key={b} size="small" style={{ marginRight: 8 }}
                onClick={async () => {
                  try {
                    await api.uninstallBrowserExtension(undefined, b);
                    message.success(`已取消 ${nameOf(b)} 的自动安装；那张卡片可在扩展页手动移除`);
                  } catch (e: any) { message.error(e?.message || '操作失败'); }
                }}>
                取消{nameOf(b)}的自动安装
              </Button>
            ))}
          </>
        )}
        {needEnable.length > 0 && (
          <>
            <div style={{ marginBottom: 8 }}>插件已装进浏览器，但需要你点一次「启用」（Chromium 对非商店扩展的安全确认，只此一次）：</div>
            {needEnable.map((b: string) => (
              <Button key={b} type="primary" size="small" style={{ marginRight: 8 }}
                onClick={async () => {
                  try {
                    const r = await api.openExtensionsPage(b as 'chrome' | 'edge');
                    if (!r?.success) message.error(r?.error || '打开扩展页失败');
                  } catch (e: any) { message.error(e?.message || '打开扩展页失败'); }
                }}>
                打开{nameOf(b)}扩展页
              </Button>
            ))}
            <div style={{ marginTop: 8, color: '#888', fontSize: 12 }}>
              在扩展页找到「Free-RPA 元素拾取器」，把开关打开即可（只会展开这一个插件）。
            </div>
            <Button size="small" style={{ marginTop: 8 }} onClick={launchBuiltin}>
              改用免启用拾取浏览器（推荐，零点击）
            </Button>
          </>
        )}
        {needRestart.length > 0 && (
          <div style={{ color: '#ad6800' }}>
            需要重启浏览器生效：完全退出{needRestart.map(nameOf).join('、')}（含托盘后台），重新打开后插件会自动装入。
          </div>
        )}
      </div>
    );
  }, [showSteps]);

  const handlePluginMenu = useCallback(async (key: string) => {
    const api = (window as any).electronAPI;
    if (!api?.installBrowserExtension) { message.warning('需要 Electron 桌面版'); return; }

    // 诊断：不改任何东西，只回报现状；需要动浏览器时给出直达按钮
    // 零点击路径：随应用分发的 Chromium，插件随启动加载
    if (key === 'ready-browser') {
      const hide0 = message.loading('正在启动免启用拾取浏览器（插件随启动自动加载）…', 0);
      try {
        const r = await api.launchBrowserWithExtension('chromium');
        hide0();
        showSteps(r?.success ? '✅ 免启用拾取浏览器已启动' : '❌ 启动拾取浏览器失败', r?.steps,
          '这个浏览器里插件已自动加载并生效：直接在网页上拾取即可，不需要安装、也不需要点「启用」。');
      } catch (err: any) {
        hide0();
        message.error(`启动失败: ${err.message}`);
      }
      return;
    }

    if (key === 'diagnose') {
      const hide = message.loading('正在检查插件安装状态…', 0);
      try {
        const res = await api.diagnoseBrowserExtension();
        hide();
        const needEnable: string[] = res?.actionNeeded?.type === 'enable-in-browser' ? (res?.actionNeeded?.browsers || []) : [];
        const needRestart: string[] = res?.actionNeeded?.type === 'restart-browser' ? (res?.actionNeeded?.browsers || []) : [];
        const needBlocked: string[] = res?.actionNeeded?.type === 'off-store-blocked' ? (res?.actionNeeded?.browsers || []) : [];
        const hasButtons = needEnable.length > 0 || needRestart.length > 0 || needBlocked.length > 0;
        Modal.info({
          title: res?.success ? '✅ 插件安装状态正常，可以拾取' : '⚠️ 插件安装状态检查',
          width: 640,
          content: (
            <div style={{ marginTop: 12 }}>
              {(res?.steps || []).map((s: any, i: number) => (
                <div key={i} style={{ marginBottom: 6, color: s.ok ? '#389e0d' : '#cf1322', lineHeight: '18px' }}>
                  {s.ok ? '✓' : '✗'} <b>{s.name}</b>{s.detail ? `：${s.detail}` : ''}
                </div>
              ))}
              {hasButtons && pluginNextSteps(needBlocked, needEnable, needRestart)}
              {!hasButtons && (
                <div style={{ marginTop: 10, color: '#666', lineHeight: '18px' }}>
                  排查顺序：一键安装插件 → 完全退出浏览器（含托盘/后台驻留）后重新打开。若新版浏览器把非商店插件的开关置灰，请改用「免启用拾取浏览器」。
                </div>
              )}
            </div>
          ),
        });
      } catch (err: any) {
        hide();
        message.error(`诊断失败: ${err.message}`);
      }
      return;
    }

    // 菜单键：chrome / edge = 安装；uninstall-chrome / uninstall-edge = 卸载
    const isInstall = key === 'chrome' || key === 'edge';
    const target: 'chrome' | 'edge' = key === 'edge' || key === 'uninstall-edge' ? 'edge' : 'chrome';
    const label = target === 'edge' ? 'Edge' : 'Chrome';
    const hide = message.loading(isInstall ? `正在安装插件到 ${label}…` : `正在从 ${label} 卸载插件…`, 0);
    try {
      if (isInstall) {
        const res = await api.installBrowserExtension(target);
        hide();
        const needEnable: string[] = res?.actionNeeded?.type === 'enable-in-browser' ? (res.actionNeeded.browsers || []) : [];
        const needRestart: string[] = res?.actionNeeded?.type === 'restart-browser' ? (res.actionNeeded.browsers || []) : [];
        const needBlocked: string[] = res?.actionNeeded?.type === 'off-store-blocked' ? (res.actionNeeded.browsers || []) : [];
        const actions = pluginNextSteps(needBlocked, needEnable, needRestart);
        showSteps(res?.success ? `✅ 插件已安装到 ${label}` : `❌ 安装到 ${label} 未完成`, res?.steps, actions);
      } else {
        await api.uninstallBrowserExtension(undefined, target);
        hide();
        message.success(`已从 ${label} 移除插件策略，重启 ${label} 后生效`);
      }
    } catch (err: any) {
      hide();
      message.error(`操作失败: ${err.message}`);
    }
  }, [showSteps]);

  const handleLaunchBrowser = useCallback(async (browser: 'chrome' | 'edge' | 'chromium') => {
    const api = (window as any).electronAPI;
    if (!api?.launchBrowserWithExtension) { message.warning('需要 Electron 桌面版'); return; }
    const label = browser === 'edge' ? 'Edge' : browser === 'chromium' ? '内置 Chromium' : 'Chrome';
    // 启动含「等调试端口」环节，耗时可能到十几秒；用带说明的 loading 让用户明确知道在处理中
    const hide = message.loading(`正在启动 ${label}（准备插件 → 启动浏览器 → 等调试端口，约需数秒）…`, 0);
    try {
      const res = await api.launchBrowserWithExtension(browser);
      hide();
      const tail = browser === 'chromium'
        ? '这是随应用分发的 Chromium：拾取插件已自动加载并生效，无需安装、无需手动确认。'
        : '在这个浏览器窗口里登录/打开目标网站后，回到「元素拾取」弹窗选对应页面即可；「获取已打开网页」节点也能直接选到这些标签页。';
      showSteps(res?.success ? `✅ ${label} 已就绪` : `❌ 启动 ${label} 失败`, res?.steps, tail);
    } catch (err: any) {
      hide();
      message.error(`启动失败: ${err.message}`);
    }
  }, [showSteps]);

  const handleStep = useCallback(() => {
    if (runStatus !== 'running' && runStatus !== 'paused') {
      // Start in step mode
      setStepMode(true);
      setTimeout(() => handleRun(), 50);
    } else if (engineRef.current) {
      // Resume one step
      engineRef.current.step();
      setRunStatus('running');
      setIsPaused(false);
    }
  }, [runStatus, setStepMode, handleRun, setIsPaused, setRunStatus]);

  const handlePause = useCallback(() => {
    if (runStatus === 'running') {
      // Real engine pause: stops before the next node until resumed
      engineRef.current?.pause();
      setRunStatus('paused');
      setIsPaused(true);
    } else if (runStatus === 'paused') {
      engineRef.current?.resume();
      setRunStatus('running');
      setIsPaused(false);
    }
  }, [runStatus, setRunStatus, setIsPaused]);

  const handleSave = () => {
    const json = saveWorkflow();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${workflow.name}.rpa.json`;
    a.click();
    URL.revokeObjectURL(url);
    addLog({ level: 'success', message: '💾 流程已保存' });
    message.success('流程已保存');
  };

  // ==================== 导出：流程文件 / 可直接运行的 EXE ====================

  const [exportOpen, setExportOpen] = useState(false);
  const [exportName, setExportName] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  const handleExportMenu = useCallback((key: string) => {
    if (key === 'exe') {
      setExportName(workflow.name || '我的机器人');
      setExportOpen(true);
      return;
    }
    handleSave();
  }, [workflow.name, handleSave]);

  const handleExportExe = async () => {
    const api = (window as any).electronAPI?.robot;
    if (!api?.exportTo) { message.warning('需要 Electron 桌面版'); return; }
    const name = exportName.trim() || workflow.name || '我的机器人';
    setExporting(true);
    try {
      const res = await api.exportTo(name, JSON.parse(saveWorkflow()));
      if (res?.canceled) { message.info('已取消导出'); return; }
      if (!res?.ok) { message.error(res?.error || '导出失败'); return; }
      setExportOpen(false);
      const mb = ((res.bytes || 0) / 1024 / 1024).toFixed(0);
      const linked = res.hardlinked
        ? '同一磁盘，几乎不占额外空间'
        : '跨磁盘复制了一份完整运行环境';
      Modal.success({
        title: '✅ 已导出可直接运行的 EXE',
        width: 560,
        okText: '打开文件夹',
        onOk: () => api.reveal(res.outDir),
        content: (
          <div className="text-xs" style={{ lineHeight: 1.9 }}>
            <div>导出目录：<code>{res.outDir}</code></div>
            <div>运行程序：<code>{res.exePath}</code></div>
            <div style={{ color: '#888' }}>
              {res.files} 个文件（{mb} MB，{linked}）。双击那个 exe 就是运行这条流程；
              整个文件夹可以拷到别的电脑（同样双击运行）。命令行/计划任务用：
              <br /><code>&quot;{res.exePath}&quot; --run-robot &quot;{res.outDir}\robot.json&quot;</code>
              <br />运行日志写在文件夹里的 robot.log。
            </div>
          </div>
        ),
      });
      addLog({ level: 'success', message: `📦 已导出可运行 EXE：${res.exePath}` });
    } catch (err: any) {
      message.error(`导出失败: ${err.message}`);
    } finally {
      setExporting(false);
    }
  };

  const handleLoad = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.rpa.json,.json';
    input.onchange = (e: any) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        loadWorkflow(ev.target?.result as string);
        addLog({ level: 'success', message: `📂 已加载: ${file.name}` });
        message.success('流程已加载');
      };
      reader.readAsText(file);
    };
    input.click();
  };

  const statusColor = runStatus === 'running' ? '#1677ff'
    : runStatus === 'paused' ? '#faad14'
    : runStatus === 'error' ? '#ff4d4f'
    : runStatus === 'completed' ? '#52c41a'
    : '#666';
  const statusText = runStatus === 'idle' ? '就绪'
    : runStatus === 'running' ? '运行中...'
    : runStatus === 'paused' ? '已暂停'
    : runStatus === 'error' ? '错误'
    : runStatus === 'completed' ? '已完成'
    : '已停止';

  const isRunning = runStatus === 'running' || runStatus === 'paused';

  return (
    <div className="flex items-center h-10 px-2 border-b select-none titlebar-drag" style={{ background: '#2d2d30', borderColor: '#3e3e42' }}>
      <div className="flex items-center gap-2 px-2 titlebar-no-drag">
        <ThunderboltOutlined style={{ color: '#1677ff', fontSize: '16px' }} />
        <span className="text-xs font-bold" style={{ color: '#1677ff' }}>Free-RPA</span>
      </div>
      <Divider type="vertical" style={{ borderColor: '#3e3e42', height: 20 }} />
      <div className="flex items-center gap-1 titlebar-no-drag">
        <Tooltip title="新建"><Button type="text" size="small" icon={<FileAddOutlined />} onClick={newWorkflow} style={{ color: '#aaa' }} /></Tooltip>
        <Tooltip title="打开"><Button type="text" size="small" icon={<FolderOpenOutlined />} onClick={handleLoad} style={{ color: '#aaa' }} /></Tooltip>
        <Tooltip title="保存"><Button type="text" size="small" icon={<SaveOutlined />} onClick={handleSave} style={{ color: '#aaa' }} /></Tooltip>
        <Dropdown
          onOpenChange={(open) => setExportMenuOpen(open)}
          menu={{
            items: [
              { key: 'flow', label: '导出流程文件（.rpa.json）', icon: <SaveOutlined /> },
              { key: 'exe', label: '导出为可运行 EXE（独立运行，可拷走）', icon: <DownloadOutlined /> },
            ] as MenuProps['items'],
            onClick: ({ key }) => handleExportMenu(key),
          }}
        >
          {/* 菜单展开时要把 Tooltip 关掉：气泡就浮在菜单上方，会把第一项的点击吃掉（真机踩到过） */}
          <Tooltip title="导出：流程文件或可直接运行的 EXE" open={exportMenuOpen ? false : undefined}>
            <Button type="text" size="small" icon={<DownloadOutlined />} style={{ color: '#aaa' }}>导出 ▾</Button>
          </Tooltip>
        </Dropdown>
      </div>
      <Divider type="vertical" style={{ borderColor: '#3e3e42', height: 20 }} />
      <div className="flex items-center gap-1 titlebar-no-drag">
        <Tooltip title="撤销"><Button type="text" size="small" icon={<UndoOutlined />} onClick={undo} style={{ color: '#aaa' }} /></Tooltip>
        <Tooltip title="重做"><Button type="text" size="small" icon={<RedoOutlined />} onClick={redo} style={{ color: '#aaa' }} /></Tooltip>
      </div>
      <Divider type="vertical" style={{ borderColor: '#3e3e42', height: 20 }} />
      <div className="flex items-center gap-2 titlebar-no-drag">
        {!isRunning ? (
          <Tooltip title="运行流程">
            <Button type="primary" size="small" icon={<PlayCircleOutlined />} onClick={handleRun}
              style={{ background: '#52c41a', borderColor: '#52c41a' }}>
              运行
            </Button>
          </Tooltip>
        ) : (
          <>
            {runStatus === 'paused' ? (
              <Tooltip title="继续">
                <Button size="small" icon={<PlayCircleOutlined />} onClick={() => { engineRef.current?.resume(); setIsPaused(false); setRunStatus('running'); }}
                  style={{ color: '#52c41a' }} />
              </Tooltip>
            ) : (
              <Tooltip title="暂停">
                <Button size="small" icon={<PauseCircleOutlined />} onClick={handlePause}
                  style={{ color: '#faad14' }} />
              </Tooltip>
            )}
            <Tooltip title="单步执行">
              <Button size="small" icon={<StepForwardOutlined />} onClick={handleStep}
                style={{ color: '#1677ff' }} />
            </Tooltip>
            <Tooltip title="停止">
              <Button size="small" icon={<StopOutlined />} onClick={handleStop}
                style={{ color: '#ff4d4f' }} />
            </Tooltip>
          </>
        )}        <Tooltip title={stepMode ? '退出单步模式' : '单步调试模式'}>
          <Button type={stepMode ? 'primary' : 'text'} size="small" icon={<BugOutlined />} 
            onClick={() => setStepMode(!stepMode)}
            style={stepMode ? {} : { color: '#aaa' }} />
        </Tooltip>
        <Tooltip title={isRecording ? '停止录制' : '录制操作'}>
          <Button type={isRecording ? 'primary' : 'text'} size="small"
            onClick={handleRecord}
            style={isRecording ? { background: '#ff4d4f', borderColor: '#ff4d4f' } : { color: '#aaa' }}>
            {isRecording ? '⏹️ 停止' : '🔴 录制'}
          </Button>
        </Tooltip>
        <Tooltip title="定时任务">
          <Button type="text" size="small" icon={<ClockCircleOutlined />} onClick={() => setSchedulerOpen(true)} style={{ color: '#aaa' }} />
        </Tooltip>
        <Tooltip title="Python 环境：查解释器 / 看已装的包 / 一键装包 / 自定义模块目录">
          <Button type="text" size="small" icon={<CodeOutlined />} onClick={() => setPythonOpen(true)} style={{ color: '#2f9e44' }} />
        </Tooltip>
        <Tooltip title="推荐：启动内置 Chromium 拾取浏览器 —— 拾取插件随浏览器自动加载并生效，无需安装、无需手动确认，标签页同时成为「网页对象」">
          <Button size="small" type="primary" icon={<ApiOutlined />} onClick={() => handleLaunchBrowser('chromium')}>
            拾取浏览器（推荐）
          </Button>
        </Tooltip>
        <Tooltip title="启动系统安装的 Edge（独立配置 + 调试端口）：标签页会成为「网页对象」。该浏览器里的插件拾取推荐用「免启用拾取浏览器」（零点击）">
          <Button size="small" onClick={() => handleLaunchBrowser('edge')} style={{ color: '#aaa' }}>
            拾取 Edge
          </Button>
          <Button size="small" onClick={() => handleLaunchBrowser('chrome')} style={{ color: '#aaa' }}>
            拾取 Chrome
          </Button>
          <Dropdown
            menu={{
              items: [
                { key: 'ready-browser', label: '免启用拾取浏览器（推荐，零点击）' },
                { type: 'divider' },
                { key: 'chrome', label: '一键安装插件到 Chrome' },
                { key: 'edge', label: '一键安装插件到 Edge' },
                { type: 'divider' },
                { key: 'diagnose', label: '检测安装状态' },
                { type: 'divider' },
                { key: 'uninstall-chrome', label: '卸载（Chrome）' },
                { key: 'uninstall-edge', label: '卸载（Edge）' },
              ] as MenuProps['items'],
              onClick: ({ key }) => handlePluginMenu(key),
            }}
          >
            <Button size="small">插件 ▾</Button>
          </Dropdown>
        </Tooltip>
        <div className="flex items-center gap-1 ml-1">
          <div className="w-2 h-2 rounded-full" style={{ background: statusColor }} />
          <span className="text-xs" style={{ color: statusColor }}>{statusText}</span>
        </div>
      </div>
      <SchedulerModal open={schedulerOpen} onClose={() => setSchedulerOpen(false)} />
      <PythonEnvModal open={pythonOpen} onClose={() => setPythonOpen(false)} />
      <Modal
        open={exportOpen}
        title="导出为可运行 EXE"
        onCancel={() => setExportOpen(false)}
        onOk={handleExportExe}
        okText="选择位置并导出"
        confirmLoading={exporting}
        width={520}
      >
        <div className="text-xs mb-3" style={{ color: '#999', lineHeight: 1.9 }}>
          会把当前程序连同这条流程打包成一个文件夹，里面的 exe <b>双击即可运行</b>，不依赖已安装的编辑器，
          整个文件夹拷到别的电脑也能跑（同盘导出极快，不额外占用磁盘）。
        </div>
        <div className="text-xs mb-1" style={{ color: '#999' }}>机器人名称（也是文件夹名和 exe 名）</div>
        <Input
          value={exportName}
          onChange={(e) => setExportName(e.target.value)}
          placeholder="我的机器人"
          onPressEnter={handleExportExe}
        />
      </Modal>
      <div className="flex-1" />
      <div className="titlebar-no-drag mx-4">
        {editing ? (
          <Input size="small" value={workflow.name} onChange={(e) => updateWorkflowName(e.target.value)} onBlur={() => setEditing(false)} onPressEnter={() => setEditing(false)} autoFocus style={{ width: 200, background: '#3c3c3c', borderColor: '#1677ff', color: '#ccc' }} />
        ) : (
          <span className="text-sm cursor-pointer hover:text-white" style={{ color: '#aaa' }} onClick={() => setEditing(true)}>{workflow.name}</span>
        )}
      </div>
      <div className="flex-1" />
      <div className="flex items-center gap-0 titlebar-no-drag">
        <Button type="text" size="small" className="w-12 h-10" onClick={() => (window as any).electronAPI?.minimize()} style={{ color: '#aaa', borderRadius: 0 }}>─</Button>
        <Button type="text" size="small" className="w-12 h-10" onClick={() => (window as any).electronAPI?.maximize()} style={{ color: '#aaa', borderRadius: 0 }}>□</Button>
        <Button type="text" size="small" className="w-12 h-10" onClick={() => (window as any).electronAPI?.close()} style={{ color: '#ff4d4f', borderRadius: 0 }}>✕</Button>
      </div>
    </div>
  );
};

export default Toolbar;
