import React, { useState, useEffect } from 'react';
import { Button, Tooltip, Tabs } from 'antd';
import {
  RightOutlined,
  LeftOutlined,
  UpOutlined,
  DownOutlined,
  AppstoreOutlined,
  SettingOutlined,
  CameraOutlined,
} from '@ant-design/icons';
import Toolbar from './Toolbar';
import ActivityPalette from '../ActivityPalette/ActivityPalette';
import FlowCanvas from '../FlowCanvas/FlowCanvas';
import PropertiesPanel from '../PropertiesPanel/PropertiesPanel';
import OutputPanel from '../OutputPanel/OutputPanel';
import BrowserPreview from '../BrowserPreview/BrowserPreview';
import { useUIStore } from '../../store/ui-store';
import { useWorkflowStore } from '../../store/workflow-store';
import { APP_LABEL } from '../../version';

const MainLayout: React.FC = () => {
  const leftCollapsed = useUIStore(s => s.leftPanelCollapsed);
  const bottomCollapsed = useUIStore(s => s.bottomPanelCollapsed);
  const toggleLeft = useUIStore(s => s.toggleLeftPanel);
  const toggleBottom = useUIStore(s => s.toggleBottomPanel);
  const setLeftCollapsed = useUIStore(s => s.setLeftPanelCollapsed);

  const selectedNodeId = useWorkflowStore(s => s.selectedNodeId);
  const [manualRightOpen, setManualRightOpen] = useState(false);
  const [bottomHeight, setBottomHeight] = useState(180);
  const [leftWidth, setLeftWidth] = useState(240);
  const [rightTab, setRightTab] = useState<'properties' | 'browser'>('properties');

  // Auto-open right panel when a node is selected
  const rightOpen = manualRightOpen || !!selectedNodeId;

  // Close left panel on narrow viewport
  useEffect(() => {
    if (window.innerWidth < 700 && !leftCollapsed) {
      setLeftCollapsed(true);
    }
  }, []);

  // 主进程发过来的运行日志（目前是定时任务的运行结论）：
  // 定时任务的运行器窗口跑完就关了，结论必须在编辑器日志里留一笔
  useEffect(() => {
    const off = (window as any).electronAPI?.onLog?.((message: string) => {
      useUIStore.getState().addLog({ level: 'info', message: String(message ?? '') });
    });
    return () => { if (typeof off === 'function') off(); };
  }, []);

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden" style={{ background: '#1e1e1e' }}>
      <Toolbar />

      <div className="flex flex-1 overflow-hidden">
        {/* Left Panel — collapsible */}
        {leftCollapsed ? (
          <div
            className="flex-shrink-0 flex flex-col items-center py-2 border-r"
            style={{ width: 42, borderColor: '#3e3e42' }}
          >
            <Tooltip title="展开组件面板" placement="right">
              <Button
                type="text"
                size="small"
                icon={<AppstoreOutlined />}
                onClick={toggleLeft}
                style={{ color: '#888' }}
              />
            </Tooltip>
          </div>
        ) : (
          <div
            className="flex-shrink-0 border-r relative"
            style={{
              width: Math.min(leftWidth, window.innerWidth * 0.3),
              minWidth: 180,
              maxWidth: 340,
              borderColor: '#3e3e42',
              overflow: 'hidden',
            }}
          >
            <ActivityPalette />
            {/* Collapse button */}
            <div
              className="absolute top-1 right-1 z-10 cursor-pointer"
              onClick={() => setLeftCollapsed(true)}
            >
              <LeftOutlined style={{ color: '#666', fontSize: '10px' }} />
            </div>
            {/* Resize handle */}
            <div
              className="absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-blue-500/30 transition-colors z-10"
              onMouseDown={(e) => {
                const startX = e.clientX;
                const startW = leftWidth;
                const onMove = (ev: MouseEvent) => {
                  setLeftWidth(Math.max(180, Math.min(340, startW + (ev.clientX - startX))));
                };
                const onUp = () => {
                  document.removeEventListener('mousemove', onMove);
                  document.removeEventListener('mouseup', onUp);
                };
                document.addEventListener('mousemove', onMove);
                document.addEventListener('mouseup', onUp);
              }}
            />
          </div>
        )}

        {/* Center: Canvas + Bottom Panel */}
        <div className="flex flex-col flex-1 overflow-hidden" style={{ minWidth: 0 }}>
          <div className="flex-1 overflow-hidden" style={{ minHeight: 0 }}>
            <FlowCanvas />
          </div>

          {/* Bottom panel toggle */}
          <div
            className="flex items-center justify-center border-t cursor-pointer flex-shrink-0"
            style={{ background: '#2d2d30', borderColor: '#3e3e42', height: 26 }}
            onClick={toggleBottom}
          >
            {bottomCollapsed ? (
              <UpOutlined style={{ color: '#666', fontSize: '10px' }} />
            ) : (
              <DownOutlined style={{ color: '#666', fontSize: '10px' }} />
            )}
          </div>

          {!bottomCollapsed && (
            <div
              className="border-t overflow-hidden flex-shrink-0"
              style={{ height: bottomHeight, borderColor: '#3e3e42', position: 'relative' }}
            >
              <div
                className="absolute top-0 left-0 w-full h-1 cursor-row-resize hover:bg-blue-500/30 transition-colors z-10"
                onMouseDown={(e) => {
                  const startY = e.clientY;
                  const startH = bottomHeight;
                  const onMove = (ev: MouseEvent) => {
                    setBottomHeight(Math.max(80, Math.min(400, startH + (startY - ev.clientY))));
                  };
                  const onUp = () => {
                    document.removeEventListener('mousemove', onMove);
                    document.removeEventListener('mouseup', onUp);
                  };
                  document.addEventListener('mousemove', onMove);
                  document.addEventListener('mouseup', onUp);
                }}
              />
              <OutputPanel />
            </div>
          )}
        </div>

        {/* Right Panel — tabbed: Properties + Browser Preview */}
        {rightOpen && (
          <div
            className="flex-shrink-0 border-l flex flex-col"
            style={{
              width: 300,
              minWidth: 240,
              maxWidth: 420,
              borderColor: '#3e3e42',
              overflow: 'hidden',
            }}
          >
            {/* Tab headers */}
            <div
              className="flex items-center border-b flex-shrink-0"
              style={{ background: '#2d2d30', borderColor: '#3e3e42' }}
            >
              <button
                className="flex items-center gap-1 px-3 py-1.5 text-xs border-b-2 transition-colors"
                style={{
                  color: rightTab === 'properties' ? '#1677ff' : '#888',
                  borderBottomColor: rightTab === 'properties' ? '#1677ff' : 'transparent',
                  background: 'transparent',
                  border: 'none',
                  borderBottom: `2px solid ${rightTab === 'properties' ? '#1677ff' : 'transparent'}`,
                  cursor: 'pointer',
                }}
                onClick={() => setRightTab('properties')}
              >
                <SettingOutlined /> 属性
              </button>
              <button
                className="flex items-center gap-1 px-3 py-1.5 text-xs border-b-2 transition-colors"
                style={{
                  color: rightTab === 'browser' ? '#1677ff' : '#888',
                  borderBottomColor: rightTab === 'browser' ? '#1677ff' : 'transparent',
                  background: 'transparent',
                  border: 'none',
                  borderBottom: `2px solid ${rightTab === 'browser' ? '#1677ff' : 'transparent'}`,
                  cursor: 'pointer',
                }}
                onClick={() => setRightTab('browser')}
              >
                <CameraOutlined /> 浏览器
              </button>
              {!selectedNodeId && (
                <div className="flex-1" />
              )}
              {!selectedNodeId && (
                <div
                  className="pr-2 cursor-pointer"
                  onClick={() => setManualRightOpen(false)}
                >
                  <RightOutlined style={{ color: '#666', fontSize: '10px' }} />
                </div>
              )}
            </div>

            {/* Tab content */}
            <div className="flex-1 overflow-hidden">
              {rightTab === 'properties' ? (
                <PropertiesPanel />
              ) : (
                <BrowserPreview />
              )}
            </div>
          </div>
        )}
      </div>

      {/* Status Bar */}
      <div
        className="flex items-center justify-between h-6 px-3 border-t select-none flex-shrink-0"
        style={{ background: '#007acc', borderColor: '#3e3e42' }}
      >
        <span className="text-xs text-white/80">{APP_LABEL}</span>
        <span className="text-xs text-white/80">拖拽组件到画布开始设计</span>
      </div>
    </div>
  );
};

export default MainLayout;
