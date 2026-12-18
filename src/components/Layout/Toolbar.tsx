import React, { useState, useCallback, useEffect } from 'react';
import { Button, Tooltip, Input, message, Dropdown, Modal } from 'antd';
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
  AimOutlined,
  SunOutlined,
  MoonOutlined,
  MinusOutlined,
  BorderOutlined,
  CloseOutlined,
  EditOutlined,
  RobotOutlined,
} from '@ant-design/icons';
import { useWorkflowStore } from '../../store/workflow-store';
import { useUIStore } from '../../store/ui-store';
import { allActivities } from '../../activities';
import { recorder, RecordedEvent } from '../../engines/recorder';
import { runFlow, stopRunningFlow, stepFlow, togglePauseFlow } from '../Runner/run-flow';
import SchedulerModal from '../Scheduler/SchedulerModal';
import PythonEnvModal from '../Python/PythonEnvModal';

/**
 * 顶部工具栏（同时是无边框窗口的标题栏）。
 * 从左到右：品牌 → 流程名 → 文件 → 运行 → 撤销重做 → …… → 浏览器 / 插件 / 定时 / Python → 主题 → 状态 → 窗口按钮。
 */
const Toolbar: React.FC = () => {
  const workflow = useWorkflowStore(s => s.workflow);
  const nodes = useWorkflowStore(s => s.nodes);

  const updateWorkflowName = useWorkflowStore(s => s.updateWorkflowName);
  const saveWorkflow = useWorkflowStore(s => s.saveWorkflow);
  const loadWorkflow = useWorkflowStore(s => s.loadWorkflow);
  const newWorkflow = useWorkflowStore(s => s.newWorkflow);
  const undo = useWorkflowStore(s => s.undo);
  const redo = useWorkflowStore(s => s.redo);

  const runStatus = useUIStore(s => s.runStatus);
  const stepMode = useUIStore(s => s.stepMode);
  const setStepMode = useUIStore(s => s.setStepMode);
  const theme = useUIStore(s => s.theme);
  const setTheme = useUIStore(s => s.setTheme);
  const addLog = useUIStore(s => s.addLog);
  const setBottomPanelTab = useUIStore(s => s.setBottomPanelTab);
  const setLeftPanelTab = useUIStore(s => s.setLeftPanelTab);
  const setLeftCollapsed = useUIStore(s => s.setLeftPanelCollapsed);
  const isRecording = useUIStore(s => s.isRecording);
  const setIsRecording = useUIStore(s => s.setIsRecording);
  const setNodes = useWorkflowStore(s => s.setNodes);
  const setEdges = useWorkflowStore(s => s.setEdges);
  const pushHistory = useWorkflowStore(s => s.pushHistory);

  const [editing, setEditing] = useState(false);
  // 流程名输入草稿：直接逐键 updateWorkflowName 会替换整个 workflow 对象，
  // 让所有订阅 workflow 的组件（包括这个工具栏本身）每次按键都重渲染；改为本地草稿 + 失焦/回车提交。
  const [nameDraft, setNameDraft] = useState('');
  const [schedulerOpen, setSchedulerOpen] = useState(false);
  const [pythonOpen, setPythonOpen] = useState(false);
  // 窗口按钮只有桌面版有意义；浏览器里预览时藏起来
  const isDesktop = !!(window as any).electronAPI;

  const commitWorkflowName = useCallback(() => {
    const next = nameDraft.trim();
    // 空名字不提交，避免流程标题变成空白
    if (next && next !== workflow.name) updateWorkflowName(next);
    setEditing(false);
  }, [nameDraft, workflow.name, updateWorkflowName]);

  // 录制时把录制备忘条露出来（用户点「停止」用的那一条在底部）
  useEffect(() => () => { if (recorder.isRecordingActive()) recorder.stop(); }, []);

  const handleRun = useCallback(() => { runFlow({}); }, []);

  const handleRecord = useCallback(() => {
    // Electron 版：保持原有界面内录制
    if (isRecording) {
      const events = recorder.stop();
      setIsRecording(false);
      addLog({ level: 'info', message: `🔴 录制停止: 捕获了 ${events.length} 个操作` });

      if (events.length > 0) {
        const { nodes: newNodes, edges: newEdges } = recorder.generateWorkflow(events, { withStartEnd: true });
        pushHistory(); // 录制结果可撤销
        setNodes(newNodes);
        setEdges(newEdges);
        setBottomPanelTab('log');
        addLog({ level: 'success', message: `✅ 已生成 ${newNodes.length} 个节点的流程` });
        message.success(`录制完成：生成 ${newNodes.length} 个节点（可撤销）`);
      } else {
        message.warning('这次没录到任何操作：录制只记录本应用窗口内的鼠标点击 / 键盘 / 滚动');
      }
    } else {
      setIsRecording(true);
      setBottomPanelTab('log');
      addLog({ level: 'warn', message: '🔴 开始录制... 请操作界面，完成后点顶部红色「停止录制」' });
      recorder.start((event: RecordedEvent) => {
        addLog({ level: 'info', message: `📍 ${event.type}: ${JSON.stringify(event.data).substring(0, 60)}` });
      });
    }
  }, [isRecording, setIsRecording, addLog, setNodes, setEdges, setBottomPanelTab, pushHistory]);

  const handleStop = useCallback(() => { stopRunningFlow(); }, []);

  /** 把安装/诊断的分步结果展示成弹窗（比一行 message 好读得多） */
  const showSteps = useCallback((title: string, steps: any[], extra?: React.ReactNode) => {
    Modal.info({
      title,
      width: 600,
      okText: '知道了',
      content: (
        <div style={{ fontSize: 12.5, maxHeight: '55vh', overflowY: 'auto' }}>
          {(steps || []).map((s: any, i: number) => (
            <div key={i} style={{ marginBottom: 6, color: s.ok ? 'var(--ok-text)' : 'var(--err-text)', lineHeight: '20px' }}>
              {s.ok ? '✓' : '✗'} <b>{s.name}</b>{s.detail ? `：${s.detail}` : ''}
            </div>
          ))}
          {extra && <div style={{ marginTop: 10, color: 'var(--text-3)', lineHeight: '20px' }}>{extra}</div>}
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
          '这个浏览器里插件已自动加载并固定在右上角工具栏（蓝色靶心图标）；打开的是使用说明页，输入网址或点示例页即可开始拾取。');
      } catch (e: any) { hide(); message.error(e?.message || '启动失败'); }
    };
    return (
      <div style={{ marginTop: 14, padding: '10px 12px', background: 'color-mix(in srgb, var(--warn) 9%, transparent)', border: '1px solid color-mix(in srgb, var(--warn) 45%, transparent)', borderRadius: 8, fontSize: 12.5, lineHeight: 1.7 }}>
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
            <div style={{ marginTop: 8, color: 'var(--text-3)', fontSize: 12.5 }}>
              在扩展页找到「Free-RPA 元素拾取器」，把开关打开即可（只会展开这一个插件）。
            </div>
            <Button size="small" style={{ marginTop: 8 }} onClick={launchBuiltin}>
              改用免启用拾取浏览器（推荐，零点击）
            </Button>
          </>
        )}
        {needRestart.length > 0 && (
          <div style={{ color: 'var(--warn-text)' }}>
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
          '这个浏览器里插件已自动加载并固定在右上角工具栏（蓝色靶心图标）；打开的是使用说明页，输入网址或点示例页即可开始拾取。');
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
          title: res?.success
            ? '✅ 插件安装状态正常，可以拾取'
            : '⚠️ 插件安装状态检查',
          width: 640,
          content: (
            <div style={{ marginTop: 12 }}>
              {(res?.steps || []).map((s: any, i: number) => (
                <div key={i} style={{ marginBottom: 6, color: s.ok ? 'var(--ok-text)' : 'var(--err-text)', lineHeight: '20px' }}>
                  {s.ok ? '✓' : '✗'} <b>{s.name}</b>{s.detail ? `：${s.detail}` : ''}
                </div>
              ))}
              {hasButtons && pluginNextSteps(needBlocked, needEnable, needRestart)}
              {!hasButtons && (
                <div style={{ marginTop: 10, color: 'var(--text-3)', lineHeight: '20px', fontSize: 12.5 }}>
                  '排查顺序：一键安装插件 → 完全退出浏览器（含托盘/后台驻留）后重新打开。若新版浏览器把非商店插件的开关置灰，请改用「免启用拾取浏览器」。'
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
  }, [showSteps, pluginNextSteps]);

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
        ? '这是随应用分发的 Chromium：插件已自动加载并固定在右上角工具栏（蓝色靶心图标）；打开的页面是使用说明页，可直接输入网址或点示例页试用拾取。'
        : '在这个浏览器窗口里登录/打开目标网站后，回到「元素拾取」弹窗选对应页面即可；「获取已打开网页」节点也能直接选到这些标签页。';
      showSteps(res?.success ? `✅ ${label} 已就绪` : `❌ 启动 ${label} 失败`, res?.steps, tail);
    } catch (err: any) {
      hide();
      message.error(`启动失败: ${err.message}`);
    }
  }, [showSteps]);

  const pluginMenuItems: MenuProps['items'] = [
    { key: 'ready-browser', label: '免启用拾取浏览器（推荐，零点击）' },
    { key: 'open-chromium', label: '启动内置 Chromium' },
    { key: 'open-edge', label: '启动系统 Edge（独立配置 + 调试端口）' },
    { key: 'open-chrome', label: '启动系统 Chrome（独立配置 + 调试端口）' },
    { type: 'divider' },
    { key: 'chrome', label: '一键安装插件到 Chrome' },
    { key: 'edge', label: '一键安装插件到 Edge' },
    { type: 'divider' },
    { key: 'diagnose', label: '检测安装状态' },
    { type: 'divider' },
    { key: 'uninstall-chrome', label: '卸载（Chrome）' },
    { key: 'uninstall-edge', label: '卸载（Edge）' },
  ];

  const handleStep = useCallback(() => { stepFlow(); }, []);
  const handlePause = useCallback(() => { togglePauseFlow(); }, []);

  const handleSave = useCallback(() => {
    const json = saveWorkflow();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${workflow.name || '流程'}.rpa.json`;
    a.click();
    URL.revokeObjectURL(url);
    addLog({ level: 'success', message: '💾 流程已保存' });
    message.success('流程已保存');
  }, [saveWorkflow, workflow.name, addLog]);

  // 快捷键：把手势接到当前运行的控制器上（Ctrl+S / F5 / Ctrl+P / 录制）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      const inField = tag === 'input' || tag === 'textarea' || (e.target as HTMLElement)?.isContentEditable;
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
        return;
      }
      if (inField) return;
      if (e.key === 'F5') {
        e.preventDefault();
        if (e.shiftKey) handleStep();
        else handleRun();
      }
      if (e.key === 'F9') {
        e.preventDefault();
        handlePause();
      }
      if (mod && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        handleRecord();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleSave, handleRun, handleStep, handlePause, handleRecord]);

  /** 运行前用界面提示一次「有禁用节点」，免得用户以为流程漏跑 */
  useEffect(() => {
    if (runStatus !== 'running') return;
    const disabledCount = nodes.filter(n => (n.data as any)?.disabled === true).length;
    if (disabledCount > 0) {
      addLog({ level: 'warn', message: `⏭️ 本次跳过了 ${disabledCount} 个被禁用的节点` });
    }
  }, [runStatus, nodes, addLog]);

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
          <div style={{ fontSize: 12.5, lineHeight: 1.9 }}>
            <div>导出目录：<code>{res.outDir}</code></div>
            <div>运行程序：<code>{res.exePath}</code></div>
            <div style={{ color: 'var(--text-3)' }}>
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
        const ok = loadWorkflow(ev.target?.result as string);
        if (!ok) { message.error('流程文件格式不对，无法打开'); return; }
        addLog({ level: 'success', message: `📂 已加载: ${file.name}` });
        message.success('流程已加载');
      };
      reader.readAsText(file);
    };
    input.click();
  };

  const statusColor = runStatus === 'running' ? 'var(--accent-text)'
    : runStatus === 'paused' ? 'var(--warn-text)'
      : runStatus === 'error' ? 'var(--err-text)'
        : runStatus === 'completed' ? 'var(--ok-text)'
          : 'var(--text-3)';
  const statusText = runStatus === 'idle' ? '就绪'
    : runStatus === 'running' ? '运行中'
      : runStatus === 'paused' ? '已暂停'
        : runStatus === 'error' ? '运行出错'
          : runStatus === 'completed' ? '已完成'
            : '已停止';

  const isRunning = runStatus === 'running' || runStatus === 'paused';

  return (
    <div className="app-toolbar titlebar-drag">
      {/* 品牌 */}
      <div className="brand titlebar-no-drag">
        <div className="brand__mark">
          <ThunderboltOutlined />
        </div>
        <span className="brand__name">Free-RPA</span>
      </div>

      {/* 流程名 */}
      <div className="titlebar-no-drag">
        {editing ? (
          <Input
            size="small"
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={commitWorkflowName}
            onPressEnter={commitWorkflowName}
            autoFocus
            style={{ width: 220 }}
          />
        ) : (
          <Tooltip title="点击重命名流程" mouseEnterDelay={0.6}>
            <div className="flow-name" onClick={() => { setNameDraft(workflow.name); setEditing(true); }}>
              <span className="flow-name__text">{workflow.name || '未命名流程'}</span>
              <EditOutlined />
            </div>
          </Tooltip>
        )}
      </div>

      <div className="toolbar-sep" />

      {/* 文件 */}
      <div className="titlebar-no-drag tb-group">
        <Tooltip title="新建流程">
          <Button className="rpa-ghost-btn" type="text" size="small" icon={<FileAddOutlined />} onClick={newWorkflow} />
        </Tooltip>
        <Tooltip title="打开流程文件">
          <Button className="rpa-ghost-btn" type="text" size="small" icon={<FolderOpenOutlined />} onClick={handleLoad} />
        </Tooltip>
        <Tooltip title="保存到本地 (Ctrl+S)">
          <Button className="rpa-ghost-btn" type="text" size="small" icon={<SaveOutlined />} onClick={handleSave} />
        </Tooltip>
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
            <Button className="rpa-ghost-btn" type="text" size="small" icon={<DownloadOutlined />}>
              导出
            </Button>
          </Tooltip>
        </Dropdown>
      </div>

      {/* 运行控制 */}
      <div className="titlebar-no-drag tb-group">
        {!isRunning ? (
          <Tooltip title="运行整条流程 (F5)">
            <Button className="tb-run" type="primary" size="small" icon={<PlayCircleOutlined />} onClick={handleRun}>
              运行
            </Button>
          </Tooltip>
        ) : (
          <>
            <Tooltip title={runStatus === 'paused' ? '继续 (F9)' : '暂停 (F9)'}>
              <Button
                type="text" size="small"
                icon={runStatus === 'paused' ? <PlayCircleOutlined /> : <PauseCircleOutlined />}
                onClick={handlePause}
                style={{ color: runStatus === 'paused' ? 'var(--ok-text)' : 'var(--warn-text)' }}
              />
            </Tooltip>
            <Tooltip title="单步执行：每点一次前进一个节点">
              <Button type="text" size="small" icon={<StepForwardOutlined />} onClick={handleStep} style={{ color: 'var(--accent-text)' }} />
            </Tooltip>
            <Tooltip title="停止运行">
              <Button type="text" size="small" icon={<StopOutlined />} onClick={handleStop} style={{ color: 'var(--err-text)' }} />
            </Tooltip>
          </>
        )}
        <Tooltip title={stepMode ? '关闭单步调试模式' : '单步调试：运行后每步停下，等你确认 (Shift+F5)'}>
          <Button
            type={stepMode ? 'primary' : 'text'}
            size="small"
            icon={<BugOutlined />}
            onClick={() => setStepMode(!stepMode)}
            style={stepMode ? { paddingInline: 8 } : { color: 'var(--text-3)' }}
          />
        </Tooltip>
        <Tooltip title={isRecording ? '停止录制 (Ctrl+P)' : '录制操作：把鼠标键盘动作自动变成流程 (Ctrl+P)'}>
          <Button
            type={isRecording ? 'primary' : 'text'}
            size="small"
            onClick={handleRecord}
            data-recorder-ignore
            style={isRecording
              ? { background: '#e04747', borderColor: '#e04747', paddingInline: 10, fontWeight: 600 }
              : { color: '#d64545', paddingInline: 8 }}
          >
            {isRecording ? (
              <span className="flex items-center gap-1.5"><span className="rpa-status-dot" style={{ background: '#fff' }} />停止录制</span>
            ) : (
              <span className="flex items-center gap-1.5"><span style={{ width: 7, height: 7, borderRadius: 999, background: '#e04747', display: 'inline-block' }} />录制</span>
            )}
          </Button>
        </Tooltip>
      </div>

      {/* 撤销 / 重做 */}
      <div className="titlebar-no-drag tb-group">
        <Tooltip title="撤销 (Ctrl+Z)">
          <Button className="rpa-ghost-btn" type="text" size="small" icon={<UndoOutlined />} onClick={undo} />
        </Tooltip>
        <Tooltip title="重做 (Ctrl+Y)">
          <Button className="rpa-ghost-btn" type="text" size="small" icon={<RedoOutlined />} onClick={redo} />
        </Tooltip>
      </div>

      <div className="flex-1" />

      {/* 浏览器 / 插件 / 定时 / Python */}
      <div className="titlebar-no-drag tb-group">
        <Tooltip title="启动内置 Chromium 拾取浏览器：插件随浏览器自动加载并固定在右上角工具栏（蓝色靶心），页面会打开使用说明页；标签页同时成为「网页对象」">
          <Button
            size="small"
            icon={<AimOutlined />}
            onClick={() => handleLaunchBrowser('chromium')}
            style={{ background: 'var(--accent-soft)', borderColor: 'color-mix(in srgb, var(--accent) 45%, transparent)', color: 'var(--accent-text)', fontWeight: 500 }}
          >
            拾取浏览器
          </Button>
        </Tooltip>
        <Dropdown
          menu={{
            items: pluginMenuItems,
            onClick: ({ key }) => {
              if (key === 'open-chromium') handleLaunchBrowser('chromium');
              else if (key === 'open-edge') handleLaunchBrowser('edge');
              else if (key === 'open-chrome') handleLaunchBrowser('chrome');
              else handlePluginMenu(key);
            },
          }}
        >
          <Button className="rpa-ghost-btn" type="text" size="small" icon={<ApiOutlined />} />
        </Dropdown>
        <Tooltip title="元素库：管理所有拾取过的元素对象，重拾一次全局生效">
          <Button
            className="rpa-ghost-btn"
            type="text"
            size="small"
            icon={<AimOutlined style={{ color: 'var(--ok-text)' }} />}
            onClick={() => { setLeftCollapsed(false); setLeftPanelTab('elements'); }}
          />
        </Tooltip>
        <Tooltip title="定时任务">
          <Button className="rpa-ghost-btn" type="text" size="small" icon={<ClockCircleOutlined />} onClick={() => setSchedulerOpen(true)} />
        </Tooltip>
        <Tooltip title="Python 环境：查解释器 / 看已装的包 / 一键装包 / 自定义模块目录">
          <Button type="text" size="small" icon={<CodeOutlined />} onClick={() => setPythonOpen(true)} style={{ color: 'var(--purple-text)' }} />
        </Tooltip>
      </div>

      {/* 主题 */}
      <div className="titlebar-no-drag">
        <Tooltip title={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}>
          <button className="icon-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
            {theme === 'dark' ? <SunOutlined /> : <MoonOutlined />}
          </button>
        </Tooltip>
      </div>

      {/* 状态 */}
      <div className="titlebar-no-drag" style={{ marginRight: isDesktop ? 0 : 10 }}>
        <span
          className={`rpa-status-pill ${runStatus === 'running' ? 'rpa-status-pill--running' : ''}`}
          style={{
            background: `color-mix(in srgb, ${statusColor} 12%, transparent)`,
            color: statusColor,
          }}
        >
          <span className="rpa-status-dot" />
          {statusText}
        </span>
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
        <div className="text-xs" style={{ marginBottom: 12, color: 'var(--text-2)', lineHeight: 1.8 }}>
          会把当前程序连同这条流程打包成一个文件夹，里面的 exe <b>双击即可运行</b>，不依赖已安装的编辑器，
          整个文件夹拷到别的电脑也能跑（同盘导出极快，不额外占用磁盘）。
        </div>
        {/* 类名 text-xs mb-1 被 e2e 脚本用来读这个弹窗里的字段名，别去掉 */}
        <div className="text-xs mb-1" style={{ color: 'var(--text-3)' }}>机器人名称（也是文件夹名和 exe 名）</div>
        <Input
          value={exportName}
          onChange={(e) => setExportName(e.target.value)}
          placeholder="我的机器人"
          onPressEnter={handleExportExe}
        />
      </Modal>

      {/* 窗口控制（仅桌面版） */}
      {isDesktop && (
        <div className="flex items-center titlebar-no-drag">
          <button className="win-btn" onClick={() => (window as any).electronAPI?.minimize()} title="最小化"><MinusOutlined /></button>
          <button className="win-btn" onClick={() => (window as any).electronAPI?.maximize()} title="最大化"><BorderOutlined /></button>
          <button className="win-btn win-btn--danger" onClick={() => (window as any).electronAPI?.close()} title="关闭"><CloseOutlined /></button>
        </div>
      )}
    </div>
  );
};

export default Toolbar;
