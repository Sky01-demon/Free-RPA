/**
 * 清单模式（影刀式）：流程显示成一串从上到下的步骤，条件 / 循环 / 异常处理是可嵌套的块。
 *
 * 和画布编辑的是同一份数据 —— 这里的每个操作最后都落到节点和连线上（见 utils/flow-tree.ts），
 * 所以两种模式可以随时切换，运行、撤销、保存也都是同一套。
 *
 * 拖拽：组件库里的组件、清单里已有的步骤都能拖。拖动时显示一条插入线，
 * 落在两步之间 = 插进去并自动接好上下游；落进空块 = 成为块里的第一步。
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dropdown, Modal, Tooltip, message } from 'antd';
import type { MenuProps } from 'antd';
import {
  CaretDownOutlined, CaretRightOutlined, PauseCircleOutlined, PlayCircleOutlined, MoreOutlined,
} from '@ant-design/icons';
import { useWorkflowStore } from '../../store/workflow-store';
import { useUIStore, type NodeRunResult } from '../../store/ui-store';
import { getActivityByType } from '../../activities';
import {
  activityTypeOf, buildFlowTree, eachBlock, findBlock, isContainerNode, nextHandleOf,
  subtreeIdsOf, type FlowBlock, type FlowStep, type FlowTree, type StepTarget,
} from '../../utils/flow-tree';
import { summarizeStep } from '../../utils/step-summary';
import { createNodeFromActivity } from '../../utils/node-factory';
import { runFlow } from '../Runner/run-flow';
import { ACTIVITY_MIME } from '../ActivityPalette/DraggableActivity';
import type { FlowCommands } from '../Layout/use-flow-commands';

/** 拖动已有步骤时用它标记「这是清单里的一步」 */
export const STEP_MIME = 'application/rpa-node';

/** 鼠标离步骤卡片上下边缘多近算「想插在它前面 / 后面」 */
const EDGE = 7;

/** 分支块左侧导轨的颜色 */
const RAIL_COLOR: Record<string, string> = {
  true: 'var(--ok)', false: 'var(--err)', loop: 'var(--warn)',
  try: 'var(--accent)', catch: 'var(--err)', finally: 'var(--text-3)',
};

interface ZoneInfo {
  el: HTMLElement;
  parentId: string | null;
  handle: string | null;
  index: number;
}

interface DragInfo {
  kind: 'activity' | 'node';
  id?: string;
}

function readZone(el: HTMLElement): ZoneInfo {
  return {
    el,
    parentId: el.dataset.parent || null,
    handle: el.dataset.handle || null,
    index: Number(el.dataset.index || 0),
  };
}

/** 鼠标下面是哪个插入位置：优先落在插入条上；落在步骤卡片上时，靠上边缘 = 它前面，靠下边缘 = 它（整组）后面 */
function zoneFromPoint(x: number, y: number): ZoneInfo | null {
  const under = document.elementFromPoint(x, y) as HTMLElement | null;
  if (!under) return null;
  const zone = under.closest<HTMLElement>('.fl-zone');
  if (zone) return readZone(zone);
  const wrap = under.closest<HTMLElement>('.fl-step-wrap');
  if (!wrap) return null;
  const rect = wrap.getBoundingClientRect();
  const beside = y - rect.top < EDGE ? wrap.previousElementSibling
    : rect.bottom - y < EDGE ? wrap.nextElementSibling : null;
  return beside instanceof HTMLElement && beside.classList.contains('fl-zone') ? readZone(beside) : null;
}

const resolveIndex = (block: FlowBlock, index: number) =>
  index < 0 || index > block.steps.length ? block.steps.length : index;

/** 这一步前面能不能插（上一步是「流程结束」就不行 —— 插了也不会执行） */
const canInsertBefore = (block: FlowBlock, index: number) =>
  index <= 0 || nextHandleOf(block.steps[index - 1].node) !== null;

interface ListContext {
  selectedId: string | null;
  runningId: string | null;
  collapsed: ReadonlySet<string>;
  resultOf: (id: string) => NodeRunResult | undefined;
  hasBreakpoint: (id: string) => boolean;
  draggingId: string | null;
  onSelect: (id: string) => void;
  onToggleCollapse: (id: string) => void;
  onDragStartRow: (e: React.DragEvent, id: string) => void;
  onDragEndRow: (e: React.DragEvent) => void;
  onRunFrom: (id: string) => void;
  onRunOnly: (id: string) => void;
  onToggleDisabled: (id: string) => void;
  onToggleBreakpoint: (id: string) => void;
  onRename: (id: string) => void;
  onCopy: (id: string) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
}

const StartRow: React.FC<{ count: number }> = ({ count }) => (
  <div className="fl-start">
    <span className="fl-start__badge"><CaretRightOutlined /></span>
    <span className="fl-start__title">开始</span>
    <span className="fl-start__meta">{count > 0 ? `${count} 个步骤` : '还没有步骤'}</span>
  </div>
);

const EndRow: React.FC = () => (
  <div className="fl-end">
    <span className="fl-end__dot" />
    结束
  </div>
);

/**
 * 步骤卡片（容器的话连同它内嵌的块）。外面包一层用于拖拽，卡片里的按钮不影响整行拖动。
 * 行永远可以拖（「未接入流程的步骤」里的也要能拖回流程）；acceptDrops 只决定它内嵌的块里画不画插入条。
 */
const StepRow: React.FC<{
  step: FlowStep; tree: FlowTree; number: string; ctx: ListContext; acceptDrops: boolean;
}> = memo(({ step, tree, number, ctx, acceptDrops }) => {
  const { node } = step;
  const type = activityTypeOf(node);
  const data: any = node.data || {};
  const activity = getActivityByType(type);
  const color = activity?.color || 'var(--text-3)';
  const icon = activity?.icon || '⚙️';
  // 自己改过名字、和组件名不一样时才显示，免得同一句话写两遍
  const customLabel: string = data.label && data.label !== activity?.label ? String(data.label) : '';
  const disabled = data.disabled === true;
  const container = isContainerNode(node);
  const collapsed = ctx.collapsed.has(step.id) && !(ctx.runningId && subtreeIdsOf(tree, step.id).has(ctx.runningId));
  const running = ctx.runningId === step.id;
  const result = ctx.resultOf(step.id);
  const summary = useMemo(() => summarizeStep(node, activity), [node, activity]);
  const jumpTarget = step.jumpTo ? tree.order.get(step.jumpTo) : undefined;
  const childCount = step.blocks.reduce((n, b) => n + b.steps.length, 0);

  const menu: MenuProps['items'] = [
    { key: 'run-from', icon: <CaretRightOutlined />, label: '从此处运行' },
    { key: 'run-only', icon: <PlayCircleOutlined />, label: '仅运行这一步' },
    { type: 'divider' },
    { key: 'rename', label: '重命名', extra: <span className="rpa-kbd">F2</span> },
    { key: 'copy', label: '复制', extra: <span className="rpa-kbd">Ctrl+C</span> },
    { key: 'dup', label: '创建副本', extra: <span className="rpa-kbd">Ctrl+D</span> },
    { key: 'disable', label: disabled ? '启用这一步' : '禁用（运行时跳过）' },
    { key: 'bp', label: ctx.hasBreakpoint(step.id) ? '移除断点' : '添加断点' },
    { type: 'divider' },
    { key: 'remove', label: '删除', danger: true, extra: <span className="rpa-kbd">Del</span> },
  ];
  const onMenu: MenuProps['onClick'] = ({ key, domEvent }) => {
    domEvent.stopPropagation();
    if (key === 'run-from') ctx.onRunFrom(step.id);
    else if (key === 'run-only') ctx.onRunOnly(step.id);
    else if (key === 'rename') ctx.onRename(step.id);
    else if (key === 'copy') ctx.onCopy(step.id);
    else if (key === 'dup') ctx.onDuplicate(step.id);
    else if (key === 'disable') ctx.onToggleDisabled(step.id);
    else if (key === 'bp') ctx.onToggleBreakpoint(step.id);
    else if (key === 'remove') ctx.onRemove(step.id);
  };

  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <div
      className="fl-step-wrap"
      data-step={step.id}
      draggable
      onDragStart={(e) => ctx.onDragStartRow(e, step.id)}
      onDragEnd={ctx.onDragEndRow}
    >
      <div
        className={[
          'fl-step', container ? 'fl-step--container' : '', type === 'flow.end' ? 'fl-step--end' : '',
          ctx.selectedId === step.id ? 'is-selected' : '', running ? 'is-running' : '',
          result?.status === 'error' && !running ? 'is-error' : '', disabled ? 'is-disabled' : '',
          ctx.draggingId === step.id ? 'is-dragging' : '',
        ].filter(Boolean).join(' ')}
        style={{ '--c': color } as React.CSSProperties}
        onClick={() => ctx.onSelect(step.id)}
      >
        <span className="fl-step__num">{number}</span>
        <span className="fl-step__icon">{icon}</span>
        <span className="fl-step__main">
          <span className="fl-step__title">
            {activity?.label || data.label || step.id}
            {customLabel && customLabel !== activity?.label && <span className="fl-step__alias">{customLabel}</span>}
            {disabled && <span className="fl-tag fl-tag--warn">已禁用</span>}
            {ctx.hasBreakpoint(step.id) && <span className="fl-step__bp" title="有断点：运行到这里会停下" />}
          </span>
          {(summary.length > 0 || jumpTarget) && (
            <span className="fl-step__summary">
              {summary.map(s => (
                <span className="fl-step__kv" key={s.label}>
                  <b>{s.label}</b>
                  <span title={s.value}>{s.value}</span>
                </span>
              ))}
              {jumpTarget && (
                <span className="fl-step__jump">
                  <CaretRightOutlined /> 接着执行第 {jumpTarget} 步「{labelOf(tree, step.jumpTo!)}」
                </span>
              )}
            </span>
          )}
          {result && !running && (
            <span className={`fl-step__result ${result.status === 'error' ? 'is-error' : 'is-ok'}`} title={result.error}>
              {result.status === 'error' ? `出错：${result.error}` : `上次运行 ${result.durationMs}ms`}
            </span>
          )}
        </span>
        <span className="fl-step__actions" onClick={stop} onMouseDown={stop}>
          <Tooltip title="从此处运行（跳过它前面的步骤）">
            <button className="icon-btn" onClick={() => ctx.onRunFrom(step.id)}><CaretRightOutlined /></button>
          </Tooltip>
          <Tooltip title={disabled ? '启用这一步' : '禁用：运行时跳过这一步'}>
            <button className="icon-btn" onClick={() => ctx.onToggleDisabled(step.id)}>
              {disabled ? <PlayCircleOutlined /> : <PauseCircleOutlined />}
            </button>
          </Tooltip>
          <Dropdown menu={{ items: menu, onClick: onMenu }} trigger={['click']}>
            <button className="icon-btn" onClick={stop}><MoreOutlined /></button>
          </Dropdown>
        </span>
        {container && (
          <Tooltip title={collapsed ? `展开（里面有 ${childCount} 个步骤）` : '收起'}>
            <button
              className={`fl-step__toggle ${collapsed ? 'is-collapsed' : ''}`}
              onClick={(e) => { e.stopPropagation(); ctx.onToggleCollapse(step.id); }}
            >
              <CaretDownOutlined />
            </button>
          </Tooltip>
        )}
      </div>

      {container && !collapsed && (
        <div className="fl-step__body">
          {step.blocks.map((block, i) => (
            <BlockView key={block.key} block={block} tree={tree} ctx={ctx} depth={1} prefix={number} offset={i} acceptDrops={acceptDrops} />
          ))}
        </div>
      )}
    </div>
  );
});
StepRow.displayName = 'StepRow';

function labelOf(tree: FlowTree, id: string): string {
  for (const block of eachBlock(tree)) {
    const hit = block.steps.find(s => s.id === id);
    if (hit) return String((hit.node.data as any)?.label || id);
  }
  return id;
}

/** 一个步骤连同它内嵌块里一共有多少个步骤 */
function countDeep(step: FlowStep): number {
  return step.blocks.reduce((n, b) => n + b.steps.reduce((m, s) => m + 1 + countDeep(s), 0), 0);
}

/**
 * 一个块：步骤之间是插入条。嵌套块有左侧导轨和小标题（满足 / 不满足 / 循环体…）。
 * 编号接着同一个容器里前面的块往下排（条件的两支是 2.1、2.2、2.3）。
 * acceptDrops = 这个块里画不画插入条（「未接入流程的步骤」不接受投放，但里面的行照样能拖走）。
 */
const BlockView: React.FC<{
  block: FlowBlock; tree: FlowTree; ctx: ListContext; depth: number; prefix: string; offset: number; acceptDrops: boolean;
}> = ({ block, tree, ctx, depth, prefix, offset, acceptDrops }) => {
  const nested = block.parentId !== null;
  const empty = block.steps.length === 0;
  // 最后一个步骤是「流程结束」时，它后面不能再插（插了也不会执行）
  const lastIsEnd = block.steps.length > 0 && nextHandleOf(block.steps[block.steps.length - 1].node) === null;

  const zone = (index: number, last: boolean) => {
    if (!acceptDrops) return null;
    if (last ? lastIsEnd : !canInsertBefore(block, index)) return null;
    const isEmpty = empty && last;
    return (
      <div
        key={`z${index}`}
        className={`fl-zone ${isEmpty ? 'fl-zone--empty' : ''}`}
        data-zone=""
        data-parent={block.parentId || ''}
        data-handle={block.handle || ''}
        data-index={index}
      >
        {isEmpty && (
          <span className="fl-zone__hint">
            {block.parentId ? '拖拽组件到这里' : '把左侧的组件拖到这里，或双击组件添加'}
          </span>
        )}
      </div>
    );
  };

  const items = (
    <>
      {block.steps.map((step, i) => (
        <React.Fragment key={step.id}>
          {zone(i, false)}
          <StepRow
            step={step} tree={tree} ctx={ctx} acceptDrops={acceptDrops}
            number={nested ? `${prefix}.${offset + i + 1}` : `${offset + i + 1}`}
          />
        </React.Fragment>
      ))}
      {zone(block.steps.length, true)}
      {block.jumpTo && (
        <div className="fl-jump">
          这一支直接接着执行第 {tree.order.get(block.jumpTo) || '?'} 步「{labelOf(tree, block.jumpTo)}」
        </div>
      )}
    </>
  );

  if (!nested) return <div className="fl-block">{items}</div>;

  return (
    <div className="fl-nest" style={{ '--rail': RAIL_COLOR[block.handle || ''] || 'var(--text-3)' } as React.CSSProperties}>
      <div className="fl-nest__head">
        <span className="fl-nest__dot" />
        {block.label}
        {block.steps.length === 0 && <span className="fl-nest__note">空</span>}
      </div>
      <div className="fl-nest__items">{items}</div>
    </div>
  );
};

const FlowList: React.FC<{ commands: FlowCommands }> = ({ commands }) => {
  const nodes = useWorkflowStore(s => s.nodes);
  const edges = useWorkflowStore(s => s.edges);
  const selectedNodeId = useWorkflowStore(s => s.selectedNodeId);
  const currentRunningNodeId = useUIStore(s => s.currentRunningNodeId);
  const runResults = useUIStore(s => s.runResults);
  const breakpoints = useUIStore(s => s.breakpoints);
  const collapsedSteps = useUIStore(s => s.collapsedSteps);
  const toggleStepCollapsed = useUIStore(s => s.toggleStepCollapsed);

  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLDivElement>(null);
  const activeZoneRef = useRef<HTMLElement | null>(null);
  const dragInfoRef = useRef<DragInfo | null>(null);
  const pointerRef = useRef<{ x: number; y: number } | null>(null);
  const scrollTickRef = useRef(0);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const tree = useMemo(() => buildFlowTree(nodes, edges), [nodes, edges]);
  // 主流程里的步骤总数（不含未接入的；嵌套块里的也算）
  const total = tree.root.steps.reduce((n, s) => n + 1 + countDeep(s), 0);

  const resultOf = useCallback(
    (id: string) => runResults.find(r => r.nodeId === id),
    [runResults],
  );
  const hasBreakpoint = useCallback((id: string) => breakpoints.has(id), [breakpoints]);

  // ── 插入线 / 自动滚动：拖动过程中直接改 DOM，不触发整张清单重渲染 ──
  const clearIndicator = useCallback(() => {
    activeZoneRef.current?.classList.remove('fl-zone--active');
    activeZoneRef.current = null;
    indicatorRef.current?.classList.remove('is-visible');
    cancelAnimationFrame(scrollTickRef.current);
  }, []);

  const updateIndicator = useCallback((zone: ZoneInfo | null) => {
    if (activeZoneRef.current && activeZoneRef.current !== zone?.el) activeZoneRef.current.classList.remove('fl-zone--active');
    activeZoneRef.current = zone?.el ?? null;
    const bar = indicatorRef.current;
    if (!zone || !bar || !bar.parentElement) {
      bar?.classList.remove('is-visible');
      return;
    }
    const page = bar.parentElement.getBoundingClientRect();
    const r = zone.el.getBoundingClientRect();
    bar.style.top = `${r.top - page.top + r.height / 2}px`;
    bar.style.left = `${r.left - page.left}px`;
    bar.style.width = `${r.width}px`;
    bar.classList.add('is-visible');
    zone.el.classList.add('fl-zone--active');
  }, []);

  /** 这个插入位置对当前拖动的东西是否有效（不能把块拖进自己里面；原地不动不画线） */
  const acceptZone = useCallback((zone: ZoneInfo | null): ZoneInfo | null => {
    if (!zone) return null;
    const info = dragInfoRef.current;
    if (info?.kind !== 'node') return zone;
    const block = findBlock(tree, { parentId: zone.parentId, handle: zone.handle });
    if (!block) return null;
    if (zone.parentId && subtreeIdsOf(tree, info.id!).has(zone.parentId)) return null;
    const index = resolveIndex(block, zone.index);
    // 插在自己前面 / 自己后面 = 原地不动
    if (block.steps[index]?.id === info.id || block.steps[index - 1]?.id === info.id) return null;
    return zone;
  }, [tree]);

  const trackPointer = useCallback((x: number, y: number) => {
    pointerRef.current = { x, y };
    updateIndicator(acceptZone(zoneFromPoint(x, y)));
  }, [acceptZone, updateIndicator]);

  // 拖到滚动容器上下边缘时自动滚动；内容滚了要重新算插入位置
  const autoScroll = useCallback(() => {
    const el = scrollRef.current;
    const pt = pointerRef.current;
    if (el && pt) {
      const r = el.getBoundingClientRect();
      const margin = 48;
      let delta = 0;
      if (pt.y < r.top + margin) delta = -Math.min(18, Math.ceil((r.top + margin - pt.y) / 3));
      else if (pt.y > r.bottom - margin) delta = Math.min(18, Math.ceil((pt.y - (r.bottom - margin)) / 3));
      if (delta !== 0 && el.scrollTop !== el.scrollTop + delta) {
        el.scrollTop += delta;
        trackPointer(pt.x, pt.y);
      }
    }
    scrollTickRef.current = requestAnimationFrame(autoScroll);
  }, [trackPointer]);

  const startAutoScroll = useCallback(() => {
    cancelAnimationFrame(scrollTickRef.current);
    scrollTickRef.current = requestAnimationFrame(autoScroll);
  }, [autoScroll]);

  // 拖动在清单外面结束（松手在别处、按 Esc）：也要把插入线收掉
  useEffect(() => {
    const end = () => {
      dragInfoRef.current = null;
      pointerRef.current = null;
      setDraggingId(null);
      clearIndicator();
    };
    window.addEventListener('dragend', end);
    return () => window.removeEventListener('dragend', end);
  }, [clearIndicator]);

  const onDragOver = useCallback((e: React.DragEvent) => {
    const isActivity = e.dataTransfer.types.includes(ACTIVITY_MIME);
    if (!isActivity && dragInfoRef.current?.kind !== 'node') return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (isActivity && dragInfoRef.current?.kind !== 'node') dragInfoRef.current = { kind: 'activity' };
    if (!scrollTickRef.current) startAutoScroll();
    trackPointer(e.clientX, e.clientY);
  }, [startAutoScroll, trackPointer]);

  const onDragLeave = useCallback((e: React.DragEvent) => {
    // 在清单内部的子元素之间移动也会触发 dragleave，只有真的离开清单才收起插入线
    const next = e.relatedTarget as HTMLElement | null;
    if (next && (e.currentTarget as HTMLElement).contains(next)) return;
    clearIndicator();
    pointerRef.current = null;
  }, [clearIndicator]);

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const zone = acceptZone(zoneFromPoint(e.clientX, e.clientY));
    const info = dragInfoRef.current;
    dragInfoRef.current = null;
    pointerRef.current = null;
    setDraggingId(null);
    clearIndicator();
    if (!zone) return;
    const target: StepTarget = { parentId: zone.parentId, handle: zone.handle, index: zone.index };

    if (info?.kind === 'node' && info.id) {
      const label = labelOf(tree, info.id);
      if (useWorkflowStore.getState().moveStep(info.id, target)) message.success(`已移动「${label}」`);
      return;
    }
    let activityData: any;
    try { activityData = JSON.parse(e.dataTransfer.getData(ACTIVITY_MIME)); } catch { return; }
    const activity = getActivityByType(activityData?.type);
    if (!activity) { message.error('未知组件类型，无法添加'); return; }
    const node = createNodeFromActivity(activity);
    if (useWorkflowStore.getState().insertStep(node, target)) {
      useUIStore.getState().addLog({ level: 'info', message: `已添加组件: ${activity.label}` });
    }
  }, [acceptZone, clearIndicator, tree]);

  const onRowDragStart = useCallback((e: React.DragEvent, id: string) => {
    e.dataTransfer.setData(STEP_MIME, id);
    e.dataTransfer.effectAllowed = 'move';
    dragInfoRef.current = { kind: 'node', id };
    setDraggingId(id);
  }, []);
  const onRowDragEnd = useCallback(() => {
    dragInfoRef.current = null;
    pointerRef.current = null;
    setDraggingId(null);
    clearIndicator();
  }, [clearIndicator]);

  // ── 行操作 ──
  const store = () => useWorkflowStore.getState();
  const onSelect = useCallback((id: string) => store().selectNodeOnly(id), []);
  const onToggleCollapse = useCallback((id: string) => useUIStore.getState().toggleStepCollapsed(id), []);
  const onRunFrom = useCallback((id: string) => { runFlow({ startNodeId: id }); }, []);
  const onRunOnly = useCallback((id: string) => { runFlow({ onlyNodeId: id }); }, []);
  const onToggleDisabled = useCallback((id: string) => store().toggleNodeDisabled(id), []);
  const onToggleBreakpoint = useCallback((id: string) => useUIStore.getState().toggleBreakpoint(id), []);
  const onCopy = useCallback((id: string) => {
    const n = store().copyStep(id);
    if (n > 0) message.success(n > 1 ? `已复制这个块和里面的 ${n - 1} 个步骤` : '已复制');
  }, []);
  const onDuplicate = useCallback((id: string) => {
    if (store().duplicateStep(id)) message.success('已创建副本');
  }, []);
  const onRemove = useCallback((id: string) => {
    const count = subtreeIdsOf(tree, id).size;
    const doRemove = () => {
      const removed = store().removeStep(id);
      if (removed > 0) message.success(`已删除 ${removed} 个步骤（可撤销）`);
    };
    if (count > 1) {
      Modal.confirm({
        title: '删除这个块？',
        content: `「${labelOf(tree, id)}」里面的 ${count - 1} 个步骤会一起删除（可以撤销）。`,
        okText: '删除',
        okButtonProps: { danger: true },
        cancelText: '取消',
        onOk: doRemove,
      });
    } else {
      doRemove();
    }
  }, [tree]);

  const ctx = useMemo<ListContext>(() => ({
    selectedId: selectedNodeId,
    runningId: currentRunningNodeId,
    collapsed: new Set(collapsedSteps),
    resultOf,
    hasBreakpoint,
    draggingId,
    onSelect, onToggleCollapse, onDragStartRow: onRowDragStart, onDragEndRow: onRowDragEnd,
    onRunFrom, onRunOnly, onToggleDisabled, onToggleBreakpoint, onRename: commands.rename,
    onCopy, onDuplicate, onRemove,
  }), [
    selectedNodeId, currentRunningNodeId, collapsedSteps, resultOf, hasBreakpoint, draggingId, onSelect,
    onToggleCollapse, onRowDragStart, onRowDragEnd, onRunFrom, onRunOnly, onToggleDisabled,
    onToggleBreakpoint, commands.rename, onCopy, onDuplicate, onRemove,
  ]);

  // 组件库里双击 / 点 +：加到主流程末尾，并选中新加的这一步（右侧属性面板直接可以填参数）。
  // 处理完要清掉请求：不然从画布切回清单、这个组件重新挂载时，会把上一次的请求再执行一遍。
  const quickAdd = useUIStore(s => s.quickAdd);
  const clearQuickAdd = useUIStore(s => s.clearQuickAdd);
  useEffect(() => {
    if (!quickAdd) return;
    clearQuickAdd();
    if (useUIStore.getState().editMode !== 'list') return;
    const activity = getActivityByType(quickAdd.type);
    if (activity) useWorkflowStore.getState().insertStep(createNodeFromActivity(activity), { parentId: null, handle: null, index: -1 });
  }, [quickAdd, clearQuickAdd]);

  // 用上下键切换选中时，把选中的步骤滚到可见位置
  useEffect(() => {
    if (!selectedNodeId) return;
    const el = scrollRef.current?.querySelector(`[data-step="${selectedNodeId}"] .fl-step`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedNodeId]);

  const lastStep = tree.root.steps[tree.root.steps.length - 1];
  const endsWithEnd = activityTypeOf(lastStep?.node) === 'flow.end';

  return (
    <div
      className="fl-scroll"
      ref={scrollRef}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="fl-page" ref={pageRef}>
        <StartRow count={total} />
        <BlockView block={tree.root} tree={tree} ctx={ctx} depth={0} prefix="" offset={0} acceptDrops />
        {!endsWithEnd && <EndRow />}

        {tree.orphans.length > 0 && (
          <div className="fl-orphans">
            <div className="fl-orphans__head">
              未接入流程的步骤
              <span>运行时不会执行 —— 拖到上面的流程里就会接上</span>
            </div>
            {/* 这里不画插入条，但每一行都能拖走 */}
            {tree.orphans.map(block => (
              <BlockView key={block.key} block={block} tree={tree} ctx={ctx} depth={0} prefix="" offset={0} acceptDrops={false} />
            ))}
          </div>
        )}

        <div className="fl-indicator" ref={indicatorRef}><i /></div>
      </div>
    </div>
  );
};

export default FlowList;
