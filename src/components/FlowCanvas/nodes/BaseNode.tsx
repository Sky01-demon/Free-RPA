import React, { memo, useMemo } from 'react';
import { Handle, Position, NodeProps } from '@xyflow/react';
import { Dropdown } from 'antd';
import type { MenuProps } from 'antd';
import { getActivityByType } from '../../../activities';
import { useUIStore } from '../../../store/ui-store';
import { useWorkflowStore } from '../../../store/workflow-store';
import { outletsOf } from '../../../utils/flow-tree';
import { summarizeStep } from '../../../utils/step-summary';
import { runFlow } from '../../Runner/run-flow';

/** 分支出口的标签颜色（出口 id → 颜色）；「继续」出口统一用成功色 */
const OUTLET_COLORS: Record<string, string> = {
  true: 'var(--ok)', false: 'var(--err)', loop: 'var(--warn)',
  try: 'var(--accent)', catch: 'var(--err)', finally: 'var(--text-3)', done: 'var(--ok)',
};

const BaseNode: React.FC<NodeProps> = ({ id, data, selected }) => {
  const activityType = (data as any).activityType as string;
  const label = (data as any).label as string;
  const disabled = (data as any).disabled === true;
  const config: Record<string, any> = (data as any).config || {};

  const currentRunningNodeId = useUIStore(s => s.currentRunningNodeId);
  const breakpoints = useUIStore(s => s.breakpoints);
  const toggleBreakpoint = useUIStore(s => s.toggleBreakpoint);
  const runResults = useUIStore(s => s.runResults);
  const selectNode = useWorkflowStore(s => s.selectNode);
  const removeNode = useWorkflowStore(s => s.removeNode);
  const pushHistory = useWorkflowStore(s => s.pushHistory);
  const toggleNodeDisabled = useWorkflowStore(s => s.toggleNodeDisabled);
  const duplicateNode = useWorkflowStore(s => s.duplicateNode);
  const copyNodes = useWorkflowStore(s => s.copyNodes);
  const elements = useWorkflowStore(s => s.elements);

  const activity = getActivityByType(activityType);
  const color = activity?.color || '#8c9bb3';
  const icon = activity?.icon || '⚙️';
  const isRunning = currentRunningNodeId === id;
  const hasBreakpoint = breakpoints.has(id);
  const lastResult = runResults.find(r => r.nodeId === id);
  const outlets = outletsOf(activityType);

  /** 参数摘要：跳过「存为变量」这类写给程序看的字段，优先展示用户真正在意的配置 */
  const summary = useMemo(() => summarizeStep({ id, data } as any, activity), [id, data, activity]);

  /** 绑定信息：这个节点用的是哪个网页对象 / 元素对象（影刀式对象传递，看得见才可信） */
  const binding = useMemo(() => {
    const pageBind = typeof config.pageId === 'string' ? config.pageId.trim() : '';
    const refId = ['elementId', 'sourceSelectorId', 'targetSelectorId']
      .map(k => config[k]).find(v => typeof v === 'string' && v.trim()) as string | undefined;
    const refEl = refId ? elements.find(e => e.id === refId) : undefined;
    return { pageBind, refEl };
  }, [config, elements]);

  // 节点外观状态：选中 > 出错 > 运行中 > 完成 > 默认
  const cardClass = [
    'node-card',
    selected ? 'node-card--selected' : '',
    disabled ? 'node-card--disabled' : '',
    isRunning ? 'node-running' : '',
    !isRunning && lastResult?.status === 'error' ? 'node-card--error' : '',
    !isRunning && lastResult?.status === 'ok' && !selected ? 'node-card--ok' : '',
  ].filter(Boolean).join(' ');

  const handleStyle: React.CSSProperties = { width: 9, height: 9 };

  const menu: MenuProps['items'] = [
    { key: 'props', label: '查看属性' },
    { key: 'run-from', label: '从此处运行' },
    { key: 'run-only', label: '仅运行此节点' },
    { type: 'divider' },
    { key: 'copy', label: '复制节点', extra: <span className="rpa-kbd">Ctrl+C</span> },
    { key: 'dup', label: '创建副本', extra: <span className="rpa-kbd">Ctrl+D</span> },
    {
      key: 'disable',
      label: disabled ? '启用节点' : '禁用节点（运行跳过）',
    },
    {
      key: 'bp',
      label: hasBreakpoint ? '移除断点' : '添加断点',
    },
    { type: 'divider' },
    { key: 'remove', label: '删除节点', danger: true, extra: <span className="rpa-kbd">Del</span> },
  ];

  const onMenu: MenuProps['onClick'] = ({ key }) => {
    if (key === 'props') selectNode(id);
    else if (key === 'run-from') runFlow({ startNodeId: id });
    else if (key === 'run-only') runFlow({ onlyNodeId: id });
    else if (key === 'copy') copyNodes([id]);
    else if (key === 'dup') duplicateNode(id);
    else if (key === 'disable') toggleNodeDisabled(id);
    else if (key === 'bp') toggleBreakpoint(id);
    else if (key === 'remove') { pushHistory(); removeNode(id); selectNode(null); }
  };

  return (
    <Dropdown menu={{ items: menu, onClick: onMenu }} trigger={['contextMenu']}>
      <div
        className={cardClass}
        style={{ width: 214, cursor: 'pointer', '--c': color } as React.CSSProperties}
        onClick={() => selectNode(id)}
        title={activity?.description || label}
      >
        <Handle type="target" position={Position.Top} style={handleStyle} />

        {/* 头部 */}
        <div className="node-head">
          <span className="node-icon tint">{icon}</span>
          <span className="node-title" style={{ color: 'var(--on-tint)', flex: 1 }}>{activity?.label || label}</span>
          {disabled && <span style={{ fontSize: 10, color: 'var(--warn-text)', fontWeight: 600 }}>已禁用</span>}
          {hasBreakpoint && <span style={{ width: 6, height: 6, borderRadius: 999, background: 'var(--err)' }} />}
        </div>

        {/* 主体 */}
        <div className="node-body">
          {/* 自定义名称和组件名不同时才重复显示，避免同一句话写两遍 */}
          {label && label !== activity?.label && (
            <div
              className="truncate"
              style={{ fontSize: 12.5, color: 'var(--text-1)', fontWeight: 500, lineHeight: 1.45 }}
              title={label}
            >
              {label}
            </div>
          )}

          {summary.map(({ label: propLabel, value }) => (
            <div className="node-row" key={propLabel}>
              <b>{propLabel}</b>
              <span title={value}>
                {value.length > 26 ? `${value.slice(0, 26)}…` : value}
              </span>
            </div>
          ))}

          {(binding.pageBind || binding.refEl) && (
            <div className="flex flex-wrap gap-1 mt-1.5">
              {binding.pageBind && (
                <span
                  className="rpa-tag"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent-text)', maxWidth: 190 }}
                  title={`该节点绑定的网页对象：${binding.pageBind}`}
                >
                  网页 {binding.pageBind}
                </span>
              )}
              {binding.refEl && (
                <span
                  className="rpa-tag"
                  style={{ background: 'color-mix(in srgb, var(--ok) 14%, transparent)', color: 'var(--ok-text)', maxWidth: 190 }}
                  title={`元素对象：${binding.refEl.name}（${binding.refEl.selector}）`}
                >
                  元素 {binding.refEl.name}
                </span>
              )}
            </div>
          )}

          {/* 上次运行的耗时：调试定位慢步骤很有用 */}
          {lastResult && !isRunning && (
            <div className="mt-1" style={{ fontSize: 11, color: lastResult.status === 'error' ? 'var(--err-text)' : 'var(--text-4)' }}>
              {lastResult.status === 'error'
                ? `✕ ${String(lastResult.error || '').slice(0, 40)}`
                : `✓ ${lastResult.durationMs}ms`}
            </div>
          )}
        </div>

        {/* 出口：容器有多个（分支 + 继续），普通节点只有默认出口 */}
        {outlets.length === 0 && <Handle type="source" position={Position.Bottom} id="default" style={handleStyle} />}
        {outlets.map((outlet, i) => {
          const left = `${((i + 1) * 100) / (outlets.length + 1)}%`;
          const tint = OUTLET_COLORS[outlet.handle] || 'var(--border-strong)';
          return (
            <React.Fragment key={outlet.handle}>
              <Handle
                type="source"
                position={Position.Bottom}
                id={outlet.handle}
                style={{ ...handleStyle, background: tint, left }}
              />
              <span className="node-branch-label" style={{ left, bottom: -17, color: tint }}>
                {outlet.label}
              </span>
            </React.Fragment>
          );
        })}

        {/* 运行指示点 */}
        {isRunning && (
          <div
            className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-full flex items-center justify-center"
            style={{ background: 'var(--accent)', boxShadow: '0 0 0 3px var(--accent-soft)' }}
          >
            <div className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
          </div>
        )}
      </div>
    </Dropdown>
  );
};

export default memo(BaseNode);
