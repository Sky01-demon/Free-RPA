/**
 * 编辑区顶栏：左边切换「画布 / 清单」，右边是当前模式用得上的工具，
 * 最后是针对选中步骤的「编辑」菜单（复制 / 粘贴 / 重命名 / 禁用 / 删除）。
 */
import React, { useMemo } from 'react';
import { Dropdown, Tooltip } from 'antd';
import type { MenuProps } from 'antd';
import {
  PartitionOutlined, ProfileOutlined, CompressOutlined, NodeIndexOutlined, MoreOutlined,
  ShrinkOutlined, ExpandAltOutlined, CopyOutlined, SnippetsOutlined, EditOutlined,
  PauseCircleOutlined, DeleteOutlined,
} from '@ant-design/icons';
import { useUIStore } from '../../store/ui-store';
import { useWorkflowStore } from '../../store/workflow-store';
import { buildFlowTree, eachBlock, isContainerNode } from '../../utils/flow-tree';
import type { FlowCommands } from './use-flow-commands';

const EditorHead: React.FC<{ commands: FlowCommands }> = ({ commands }) => {
  const editMode = useUIStore(s => s.editMode);
  const setEditMode = useUIStore(s => s.setEditMode);
  const requestCanvas = useUIStore(s => s.requestCanvas);
  const collapsedSteps = useUIStore(s => s.collapsedSteps);
  const setCollapsedSteps = useUIStore(s => s.setCollapsedSteps);

  const nodes = useWorkflowStore(s => s.nodes);
  const edges = useWorkflowStore(s => s.edges);
  const selectedNodeId = useWorkflowStore(s => s.selectedNodeId);
  const selected = nodes.find(n => n.id === selectedNodeId);
  const selectedDisabled = (selected?.data as any)?.disabled === true;

  const tree = useMemo(() => buildFlowTree(nodes, edges), [nodes, edges]);
  const blocks = useMemo(() => eachBlock(tree), [tree]);
  // 清单里可以收起 / 展开的就是这些容器步骤（条件、循环、异常处理…）
  const containerIds = useMemo(
    () => blocks.flatMap(b => b.steps.filter(s => isContainerNode(s.node)).map(s => s.id)),
    [blocks],
  );
  const stepCount = useMemo(
    () => tree.root.steps.reduce((n, s) => n + 1 + countNested(s), 0),
    [tree],
  );
  const allCollapsed = containerIds.length > 0 && containerIds.every(id => collapsedSteps.includes(id));

  const editMenu: MenuProps['items'] = [
    { key: 'copy', icon: <CopyOutlined />, label: '复制', extra: <span className="rpa-kbd">Ctrl+C</span> },
    { key: 'paste', icon: <SnippetsOutlined />, label: '粘贴', extra: <span className="rpa-kbd">Ctrl+V</span> },
    {
      key: 'duplicate', icon: <CopyOutlined />, label: editMode === 'list' ? '创建副本（插在后面）' : '创建副本',
      extra: <span className="rpa-kbd">Ctrl+D</span>,
    },
    { type: 'divider' },
    { key: 'rename', icon: <EditOutlined />, label: '重命名', extra: <span className="rpa-kbd">F2</span>, disabled: !selected },
    {
      key: 'disable', icon: <PauseCircleOutlined />,
      label: selectedDisabled ? '启用' : '禁用（运行时跳过）',
      disabled: !selected || selectedNodeId === 'start',
    },
    { key: 'remove', icon: <DeleteOutlined />, label: '删除', danger: true, extra: <span className="rpa-kbd">Del</span>, disabled: !selected || selectedNodeId === 'start' },
  ];

  return (
    <div className="editor-head">
      <div className="rpa-seg" role="tablist" aria-label="编辑模式">
        <button
          role="tab"
          aria-selected={editMode === 'canvas'}
          className={`rpa-seg__btn ${editMode === 'canvas' ? 'rpa-seg__btn--active' : ''}`}
          onClick={() => setEditMode('canvas')}
        >
          <PartitionOutlined /> 画布
        </button>
        <button
          role="tab"
          aria-selected={editMode === 'list'}
          className={`rpa-seg__btn ${editMode === 'list' ? 'rpa-seg__btn--active' : ''}`}
          onClick={() => setEditMode('list')}
        >
          <ProfileOutlined /> 清单
        </button>
      </div>

      <span className="editor-head__stat">
        {editMode === 'canvas' ? `${nodes.length} 个节点` : `${stepCount} 个步骤`}
      </span>

      <div className="flex-1" />

      {editMode === 'canvas' ? (
        <>
          <Tooltip title="按执行顺序重新排布（分支缩进到右边，和清单看到的是同一个形状）">
            <button className="text-btn" onClick={() => requestCanvas('layout')}>
              <NodeIndexOutlined /> 整理布局
            </button>
          </Tooltip>
          <Tooltip title="把所有节点收进视野">
            <button className="text-btn" onClick={() => requestCanvas('fit')}>
              <CompressOutlined /> 适应画布
            </button>
          </Tooltip>
        </>
      ) : (
        <>
          <Tooltip title="展开所有块">
            <button className="text-btn" disabled={containerIds.length === 0 || !allCollapsed} onClick={() => setCollapsedSteps([])}>
              <ExpandAltOutlined /> 全部展开
            </button>
          </Tooltip>
          <Tooltip title="收起所有块，只看主干">
            <button className="text-btn" disabled={containerIds.length === 0 || allCollapsed} onClick={() => setCollapsedSteps(containerIds)}>
              <ShrinkOutlined /> 全部收起
            </button>
          </Tooltip>
        </>
      )}

      <Dropdown
        menu={{
          items: editMenu,
          onClick: ({ key }) => {
            if (key === 'copy') commands.copy();
            else if (key === 'paste') commands.paste();
            else if (key === 'duplicate') commands.duplicate();
            else if (key === 'rename') commands.rename();
            else if (key === 'disable') commands.toggleDisabled();
            else if (key === 'remove') commands.remove();
          },
        }}
      >
        <button className="text-btn">
          <MoreOutlined /> 编辑
        </button>
      </Dropdown>
    </div>
  );
};

/** 一个步骤连同它内嵌块里一共有多少个步骤 */
function countNested(step: { blocks: { steps: any[] }[] }): number {
  return step.blocks.reduce((n, b) => n + b.steps.reduce((m, s) => m + 1 + countNested(s), 0), 0);
}

export default EditorHead;
