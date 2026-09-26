import React, { memo, useState, useCallback } from 'react';
import { Handle, Position, NodeProps } from '@xyflow/react';
import { getActivityByType } from '../../../activities';
import { useUIStore } from '../../../store/ui-store';
import { useWorkflowStore } from '../../../store/workflow-store';

const BaseNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const activityType = (data as any).activityType as string;
  const label = (data as any).label as string;
  const currentRunningNodeId = useUIStore(s => s.currentRunningNodeId);
  const breakpoints = useUIStore(s => s.breakpoints);
  const toggleBreakpoint = useUIStore(s => s.toggleBreakpoint);
  const selectNode = useWorkflowStore(s => s.selectNode);
  const removeNode = useWorkflowStore(s => s.removeNode);
  const pushHistory = useWorkflowStore(s => s.pushHistory);
  const elements = useWorkflowStore(s => s.elements);

  const [showMenu, setShowMenu] = useState(false);

  const activity = getActivityByType(activityType);
  const color = activity?.color || '#666';
  const icon = activity?.icon || '⚙️';
  const isRunning = currentRunningNodeId === id;
  const hasBreakpoint = breakpoints.has(id);

  /**
   * 分支出口：把每个出口的用途直接写在下边，用户不用猜颜色、也不用翻文档。
   * 位置按「均分」算，与引擎里的 sourceHandle id 一一对应。
   */
  const branches: { id: string; label: string; color: string }[] =
    activityType === 'flow.condition'
      ? [{ id: 'true', label: '满足', color: '#52c41a' }, { id: 'false', label: '不满足', color: '#ff4d4f' }]
      : activityType === 'flow.for' || activityType === 'flow.while' || activityType === 'flow.forEach'
        ? [{ id: 'loop', label: '循环体', color: '#fa8c16' }, { id: 'done', label: '循环完成', color: '#52c41a' }]
        : activityType === 'flow.retry'
          ? [
              { id: 'try', label: '要执行的流程', color: '#1677ff' },
              { id: 'done', label: '完成后', color: '#52c41a' },
              { id: 'catch', label: '仍失败', color: '#ff4d4f' },
            ]
          : activityType === 'flow.try'
            ? [
                { id: 'try', label: '正常流程', color: '#1677ff' },
                { id: 'catch', label: '出错时', color: '#ff4d4f' },
                { id: 'finally', label: '最后执行', color: '#8c8c8c' },
              ]
            : [];

  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setShowMenu(!showMenu);
  }, [showMenu]);

  const handleToggleBreakpoint = useCallback(() => {
    toggleBreakpoint(id);
    setShowMenu(false);
  }, [id, toggleBreakpoint]);

  const handleClick = useCallback(() => {
    selectNode(id);
    setShowMenu(false);
  }, [id, selectNode]);

  const handleDelete = useCallback(() => {
    pushHistory();
    removeNode(id);
    selectNode(null);
    setShowMenu(false);
  }, [id, removeNode, selectNode, pushHistory]);

  return (
    <div
      className={`relative rounded-lg shadow-lg transition-all ${isRunning ? 'node-running' : ''}`}
      style={{
        minWidth: 200,
        maxWidth: 280,
        border: `2px solid ${selected ? '#1677ff' : isRunning ? '#1677ff' : hasBreakpoint ? '#ff4d4f' : color + '66'}`,
        background: isRunning ? '#1a1a2e' : '#2d2d30',
        cursor: 'pointer',
        opacity: isRunning ? 1 : hasBreakpoint ? 0.95 : 1,
      }}
      onClick={handleClick}
      onContextMenu={handleContextMenu}
    >
      {/* Input Handle (top) */}
      <Handle
        type="target"
        position={Position.Top}
        style={{
          width: 10,
          height: 10,
          background: '#555',
          border: '2px solid #2d2d30',
          borderRadius: '50%',
        }}
      />

      {/* Header */}
      <div
        className="flex items-center gap-2 px-3 py-1.5 rounded-t-md"
        style={{ background: color + '22', borderBottom: `1px solid ${color}44` }}
      >
        <span className="text-base">{icon}</span>
        <span className="text-xs font-semibold" style={{ color }}>
          {activity?.label || label}
        </span>
      </div>

      {/* Body */}
      <div className="px-3 py-2">
        <div className="text-xs truncate" style={{ color: '#aaa' }}>
          {label}
        </div>
        {activity && activity.properties.slice(0, 2).map(prop => {
          const val = (data as any).config?.[prop.name];
          if (!val) return null;
          return (
            <div key={prop.name} className="text-xs mt-1 truncate" style={{ color: '#666' }}>
              <span style={{ color: '#888' }}>{prop.label}: </span>
              <span style={{ color: '#aaa' }}>{String(val).substring(0, 30)}</span>
            </div>
          );
        })}

        {/* 绑定看得见：这个节点用的是哪个网页对象 / 哪个元素对象（影刀式对象传递） */}
        {(() => {
          const cfg: any = (data as any).config || {};
          const pageBind = typeof cfg.pageId === 'string' ? cfg.pageId.trim() : '';
          const refId = ['elementId', 'sourceSelectorId', 'targetSelectorId']
            .map(k => cfg[k]).find(v => typeof v === 'string' && v.trim());
          const refEl = refId ? elements.find(e => e.id === refId) : undefined;
          if (!pageBind && !refEl) return null;
          return (
            <div className="flex flex-wrap gap-1 mt-1.5">
              {pageBind && (
                <span
                  title="该节点绑定的网页对象（获取网页对象产出的对象变量）"
                  className="text-xs px-1 rounded truncate"
                  style={{ background: '#1677ff22', color: '#69b1ff', maxWidth: 200 }}
                >
                  🧭 {pageBind}
                </span>
              )}
              {refEl && (
                <span
                  title={`元素对象：${refEl.name}（${refEl.selector}）`}
                  className="text-xs px-1 rounded truncate"
                  style={{ background: '#52c41a22', color: '#95de64', maxWidth: 200 }}
                >
                  🎯 {refEl.name}
                </span>
              )}
            </div>
          );
        })()}
      </div>

      {/* Output Handle (bottom) */}
      <Handle
        type="source"
        position={Position.Bottom}
        id="default"
        style={{
          width: 10,
          height: 10,
          background: '#555',
          border: '2px solid #2d2d30',
          borderRadius: '50%',
        }}
      />

      {/* Branch handles（条件 / 循环 / 异常 / 重试）：出口 + 用途文字 */}
      {branches.map((b, i) => {
        const left = `${((i + 1) * 100) / (branches.length + 1)}%`;
        return (
          <Handle
            key={b.id}
            type="source"
            position={Position.Bottom}
            id={b.id}
            style={{
              width: 10,
              height: 10,
              background: b.color,
              border: '2px solid #2d2d30',
              borderRadius: '50%',
              left,
            }}
          />
        );
      })}
      {branches.length > 0 && (
        <div className="absolute left-0 right-0" style={{ bottom: -19, pointerEvents: 'none' }}>
          {branches.map((b, i) => (
            <span
              key={b.id}
              className="absolute"
              style={{
                left: `${((i + 1) * 100) / (branches.length + 1)}%`,
                transform: 'translateX(-50%)',
                fontSize: 10,
                lineHeight: '12px',
                color: b.color,
                whiteSpace: 'nowrap',
              }}
            >
              {b.label}
            </span>
          ))}
        </div>
      )}

      {/* Running indicator */}
      {isRunning && (
        <div
          className="absolute -top-2 -right-2 w-4 h-4 rounded-full flex items-center justify-center"
          style={{ background: '#1677ff' }}
        >
          <div className="w-2 h-2 rounded-full bg-white animate-pulse" />
        </div>
      )}

      {/* Breakpoint indicator */}
      {hasBreakpoint && (
        <div
          className="absolute -top-1 -left-1 w-4 h-4 rounded-full flex items-center justify-center cursor-pointer"
          style={{ background: '#ff4d4f', border: '2px solid #2d2d30' }}
          onClick={(e) => { e.stopPropagation(); toggleBreakpoint(id); }}
          title="断点 (右键点击节点切换)"
        >
          <div className="w-1.5 h-1.5 rounded-full bg-white" />
        </div>
      )}

      {/* Context Menu */}
      {showMenu && (
        <>
          <div className="fixed inset-0 z-50" onClick={() => setShowMenu(false)} />
          <div
            className="absolute z-50 rounded shadow-lg border py-1"
            style={{
              top: '100%',
              left: 0,
              background: '#2d2d30',
              borderColor: '#3e3e42',
              minWidth: 140,
            }}
          >
            <div
              className="px-3 py-1.5 text-xs cursor-pointer hover:bg-white/10"
              onClick={handleClick}
              style={{ color: '#ccc' }}
            >
              📋 查看属性
            </div>
            <div
              className="px-3 py-1.5 text-xs cursor-pointer hover:bg-white/10"
              onClick={handleToggleBreakpoint}
              style={{ color: hasBreakpoint ? '#ff4d4f' : '#ccc' }}
            >
              {hasBreakpoint ? '🔴 移除断点' : '🔴 添加断点'}
            </div>
            <div className="my-1" style={{ borderTop: '1px solid #3e3e42' }} />
            <div
              className="px-3 py-1.5 text-xs cursor-pointer hover:bg-red-500/20"
              onClick={handleDelete}
              style={{ color: '#ff4d4f' }}
            >
              🗑️ 删除节点
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default memo(BaseNode);
