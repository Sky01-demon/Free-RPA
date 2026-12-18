import React, { useState, useEffect, useCallback } from 'react';
import { Tooltip } from 'antd';
import {
  RightOutlined, LeftOutlined, UpOutlined, DownOutlined, AppstoreOutlined, AimOutlined,
  SettingOutlined, CameraOutlined, CheckCircleFilled, BranchesOutlined,
  ProfileOutlined, DatabaseOutlined, ExportOutlined,
} from '@ant-design/icons';
import Toolbar from './Toolbar';
import EditorHead from './EditorHead';
import ActivityPalette from '../ActivityPalette/ActivityPalette';
import ElementLibrary from '../ActivityPalette/ElementLibrary';
import FlowCanvas from '../FlowCanvas/FlowCanvas';
import FlowList from '../FlowList/FlowList';
import PropertiesPanel from '../PropertiesPanel/PropertiesPanel';
import OutputPanel from '../OutputPanel/OutputPanel';
import BrowserPreview from '../BrowserPreview/BrowserPreview';
import { useFlowCommands } from './use-flow-commands';
import { useUIStore } from '../../store/ui-store';
import { useWorkflowStore } from '../../store/workflow-store';
import { APP_LABEL } from '../../version';

/**
 * 编辑器主界面：
 *   顶栏（工具栏）→ 左（组件库 / 元素库）| 中（编辑区：画布或清单 + 底部输出）| 右（属性 / 浏览器）→ 状态栏
 * 画布和清单编辑的是同一份数据，在编辑区顶栏切换。
 */
const MainLayout: React.FC = () => {
  const leftCollapsed = useUIStore(s => s.leftPanelCollapsed);
  const bottomCollapsed = useUIStore(s => s.bottomPanelCollapsed);
  const toggleBottom = useUIStore(s => s.toggleBottomPanel);
  const setLeftCollapsed = useUIStore(s => s.setLeftPanelCollapsed);
  const leftPanelTab = useUIStore(s => s.leftPanelTab);
  const setLeftPanelTab = useUIStore(s => s.setLeftPanelTab);
  const rightPanelWidth = useUIStore(s => s.rightPanelWidth);
  const setRightPanelWidth = useUIStore(s => s.setRightPanelWidth);
  const runStatus = useUIStore(s => s.runStatus);

  const selectedNodeId = useWorkflowStore(s => s.selectedNodeId);
  const nodes = useWorkflowStore(s => s.nodes);
  const elements = useWorkflowStore(s => s.elements);

  const [manualRightOpen, setManualRightOpen] = useState(false);
  const [bottomHeight, setBottomHeight] = useState(190);
  const [leftWidth, setLeftWidth] = useState(260);
  const [rightTab, setRightTab] = useState<'properties' | 'browser'>('properties');

  // 快捷键 / 重命名弹窗：画布和清单共用一份
  const { commands, renameDialog } = useFlowCommands();

  // 选中了步骤就自动打开右侧属性面板
  const rightOpen = manualRightOpen || !!selectedNodeId;

  // 窗口太窄时收起左面板，把地方留给编辑区
  useEffect(() => {
    if (window.innerWidth < 700 && !leftCollapsed) setLeftCollapsed(true);
  }, []);

  // 主进程发过来的运行日志（目前是定时任务的运行结论）：
  // 定时任务的运行器窗口跑完就关了，结论必须在编辑器日志里留一笔
  useEffect(() => {
    const off = (window as any).electronAPI?.onLog?.((message: string) => {
      useUIStore.getState().addLog({ level: 'info', message: String(message ?? '') });
    });
    return () => { if (typeof off === 'function') off(); };
  }, []);

  // 拖动分隔条：统一写一套 mousemove/up 监听，别忘了在卸载时摘掉
  const startDrag = useCallback((
    e: React.MouseEvent,
    axis: 'x' | 'y',
    onMove: (delta: number, ev: MouseEvent) => void,
  ) => {
    e.preventDefault();
    const start = axis === 'x' ? e.clientX : e.clientY;
    const move = (ev: MouseEvent) => onMove((axis === 'x' ? ev.clientX : ev.clientY) - start, ev);
    const up = () => {
      document.removeEventListener('mousemove', move);
      document.removeEventListener('mouseup', up);
      document.body.style.cursor = '';
    };
    document.body.style.cursor = axis === 'x' ? 'col-resize' : 'row-resize';
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
  }, []);

  const statusColor = runStatus === 'running' ? 'var(--accent)'
    : runStatus === 'paused' ? 'var(--warn-text)'
      : runStatus === 'error' ? 'var(--err-text)'
        : runStatus === 'completed' ? 'var(--ok-text)'
          : 'var(--text-3)';
  const statusText = runStatus === 'idle' ? '空闲'
    : runStatus === 'running' ? '运行中'
      : runStatus === 'paused' ? '已暂停'
        : runStatus === 'error' ? '出错'
          : runStatus === 'completed' ? '已完成'
            : '已停止';

  const bottomTabs = <BottomPanelTabs />;

  return (
    <div className="app-shell">
      <Toolbar />

      <div className="app-body">
        {/* ── 左面板：组件库 / 元素库 ─────────────────────────────── */}
        {leftCollapsed ? (
          <div className="side-panel side-panel--rail">
            <Tooltip title="组件库" placement="right">
              <button className="icon-btn" onClick={() => { setLeftCollapsed(false); setLeftPanelTab('palette'); }}>
                <AppstoreOutlined />
              </button>
            </Tooltip>
            <Tooltip title="元素库" placement="right">
              <button className="icon-btn" onClick={() => { setLeftCollapsed(false); setLeftPanelTab('elements'); }}>
                <span style={{ color: 'var(--ok-text)' }}><AimOutlined /></span>
              </button>
            </Tooltip>
          </div>
        ) : (
          <div
            className="side-panel"
            style={{ width: Math.min(leftWidth, window.innerWidth * 0.3), minWidth: 200, maxWidth: 380, borderRight: '1px solid var(--border)' }}
          >
            <div className="side-tabs">
              <button className={`rpa-tab ${leftPanelTab === 'palette' ? 'rpa-tab--active' : ''}`} onClick={() => setLeftPanelTab('palette')}>
                <AppstoreOutlined /> 组件库
              </button>
              <button className={`rpa-tab ${leftPanelTab === 'elements' ? 'rpa-tab--active' : ''}`} onClick={() => setLeftPanelTab('elements')}>
                <AimOutlined /> 元素库
                <span className="rpa-count">{elements.length}</span>
              </button>
              <div className="flex-1" />
              <Tooltip title="收起面板">
                <button className="icon-btn" style={{ width: 24, height: 24 }} onClick={() => setLeftCollapsed(true)}>
                  <LeftOutlined style={{ fontSize: 10 }} />
                </button>
              </Tooltip>
            </div>

            <div className="flex-1 overflow-hidden">
              {leftPanelTab === 'palette' ? <ActivityPalette /> : <ElementLibrary />}
            </div>

            {/* 拖拽改宽 */}
            <div
              className="absolute top-0 right-0 w-1 h-full cursor-col-resize z-10"
              onMouseDown={(e) => {
                const base = leftWidth;
                startDrag(e, 'x', (delta) => setLeftWidth(Math.max(200, Math.min(380, base + delta))));
              }}
            />
          </div>
        )}

        {/* ── 中间：编辑区（画布 / 清单）+ 底部输出面板 ───────────── */}
        <div className="app-center">
          <EditorHead commands={commands} />
          <div className="app-stage">
            <EditorStage commands={commands} />
          </div>

          <div className="app-bottom__head">
            <Tooltip title={bottomCollapsed ? '展开输出面板' : '收起输出面板'}>
              <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={toggleBottom}>
                {bottomCollapsed ? <UpOutlined style={{ fontSize: 10 }} /> : <DownOutlined style={{ fontSize: 10 }} />}
              </button>
            </Tooltip>
            {bottomTabs}
          </div>

          {!bottomCollapsed && (
            <div className="app-bottom__body" style={{ height: bottomHeight }}>
              <div
                className="absolute top-0 left-0 w-full h-1 cursor-row-resize z-10"
                onMouseDown={(e) => {
                  const base = bottomHeight;
                  startDrag(e, 'y', (delta) => setBottomHeight(Math.max(90, Math.min(520, base - delta))));
                }}
              />
              <OutputPanel />
            </div>
          )}
        </div>

        {/* ── 右面板：属性 + 浏览器预览 ──────────────────────────── */}
        {rightOpen && (
          <div
            className="flex-shrink-0 flex flex-col"
            style={{
              width: rightPanelWidth, minWidth: 280, maxWidth: 560,
              background: 'var(--bg-panel)', borderLeft: '1px solid var(--border)', overflow: 'hidden', position: 'relative',
            }}
          >
            <div className="side-tabs" style={{ borderBottom: '1px solid var(--border)' }}>
              <button className={`rpa-tab ${rightTab === 'properties' ? 'rpa-tab--active' : ''}`} onClick={() => setRightTab('properties')}>
                <SettingOutlined /> 属性
              </button>
              <button className={`rpa-tab ${rightTab === 'browser' ? 'rpa-tab--active' : ''}`} onClick={() => setRightTab('browser')}>
                <CameraOutlined /> 浏览器
              </button>
              <div className="flex-1" />
              <Tooltip title="关闭面板">
                <button
                  className="icon-btn"
                  style={{ width: 24, height: 24, visibility: selectedNodeId ? 'hidden' : 'visible' }}
                  onClick={() => setManualRightOpen(false)}
                >
                  <RightOutlined style={{ fontSize: 10 }} />
                </button>
              </Tooltip>
            </div>

            <div className="flex-1 overflow-hidden">
              {rightTab === 'properties' ? <PropertiesPanel /> : <BrowserPreview />}
            </div>

            {/* 拖拽改宽 */}
            <div
              className="absolute top-0 left-0 w-1 h-full cursor-col-resize z-10"
              onMouseDown={(e) => {
                const base = rightPanelWidth;
                startDrag(e, 'x', (delta) => setRightPanelWidth(base - delta));
              }}
            />
          </div>
        )}
      </div>

      {/* ── 状态栏 ──────────────────────────────────────────────── */}
      <div className="app-statusbar">
        <div className="flex items-center gap-4">
          <span className="app-statusbar__item">
            <BranchesOutlined /> {APP_LABEL}
          </span>
          <span className="app-statusbar__item">
            {nodes.length} 个节点 · {elements.length} 个元素
          </span>
        </div>
        <div className="flex items-center gap-4">
          <span className="app-statusbar__item" style={{ color: statusColor }}>
            <span className="rpa-status-dot" /> {statusText}
          </span>
          <span className="app-statusbar__item" style={{ color: 'var(--text-4)' }}>
            拖拽组件添加 · <span className="rpa-kbd">F5</span> 运行 · <span className="rpa-kbd">Ctrl</span>+<span className="rpa-kbd">S</span> 保存 · <span className="rpa-kbd">Ctrl</span>+<span className="rpa-kbd">Z</span> 撤销
          </span>
        </div>
      </div>

      {renameDialog}
    </div>
  );
};

/** 编辑区：按当前模式渲染画布或清单（两个只挂载一个，切过去时画布会重新适应视野） */
const EditorStage: React.FC<{ commands: Parameters<typeof FlowList>[0]['commands'] }> = ({ commands }) => {
  const editMode = useUIStore(s => s.editMode);
  return editMode === 'canvas' ? <FlowCanvas /> : <FlowList commands={commands} />;
};

/** 底部页签条：面板收起时也能直接点页签（setBottomPanelTab 会顺带展开） */
const BottomPanelTabs: React.FC = () => {
  const tab = useUIStore(s => s.bottomPanelTab);
  const setTab = useUIStore(s => s.setBottomPanelTab);
  const logs = useUIStore(s => s.logs);
  const variables = useWorkflowStore(s => s.variables);
  const runResults = useUIStore(s => s.runResults);
  return (
    <>
      <button className={`rpa-tab ${tab === 'log' ? 'rpa-tab--active' : ''}`} onClick={() => setTab('log')}>
        <ProfileOutlined /> 运行日志 <span className="rpa-count">{logs.length}</span>
      </button>
      <button className={`rpa-tab ${tab === 'variables' ? 'rpa-tab--active' : ''}`} onClick={() => setTab('variables')}>
        <DatabaseOutlined /> 变量 <span className="rpa-count">{variables.length}</span>
      </button>
      <button className={`rpa-tab ${tab === 'output' ? 'rpa-tab--active' : ''}`} onClick={() => setTab('output')}>
        <ExportOutlined /> 输出结果 <span className="rpa-count">{runResults.length}</span>
      </button>
      <RunDone />
    </>
  );
};

/** 「运行完成」小提示：跑完那一瞬间在页签右边亮一下，用户不用去翻日志 */
const RunDone: React.FC = () => {
  const runStatus = useUIStore(s => s.runStatus);
  const runResults = useUIStore(s => s.runResults);
  if (runStatus !== 'completed') return null;
  const failed = runResults.filter(r => r.status === 'error').length;
  return (
    <span className="flex items-center gap-1 ml-2" style={{ color: failed > 0 ? 'var(--err-text)' : 'var(--ok-text)', fontSize: 12 }}>
      {failed > 0 ? `${failed} 步出错` : <><CheckCircleFilled /> 运行完成</>}
    </span>
  );
};

export default MainLayout;
