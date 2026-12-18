/**
 * 画布和清单共用的「编辑命令」+ 键盘快捷键。
 *
 * 同一个快捷键在两种模式下含义一致（Ctrl+C 复制、Delete 删除、F2 重命名…），
 * 只是落到底层的操作不同：画布上复制粘贴的是带坐标的节点、连线要自己接；
 * 清单里复制粘贴的是「步骤 + 它内嵌的块」，上下游连线自动接好。
 * 快捷键只在这里监听一份，切换模式不会出现「快捷键失效」或「触发两次」。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Input, Modal, message } from 'antd';
import { useWorkflowStore } from '../../store/workflow-store';
import { useUIStore } from '../../store/ui-store';
import { buildFlowTree, orderedStepIds, subtreeIdsOf } from '../../utils/flow-tree';

export interface FlowCommands {
  /** 复制选中的；返回复制了几个节点 */
  copy: () => number;
  /** 粘贴；返回新节点 id */
  paste: () => string[];
  /** 创建副本；返回新节点 id */
  duplicate: () => string | null;
  /** 删除选中的 */
  remove: () => void;
  /** 重命名（不传 = 当前选中的） */
  rename: (nodeId?: string) => void;
  /** 禁用 / 启用选中的 */
  toggleDisabled: () => void;
  selectAll: () => void;
  /** 清单里把选中的步骤往上 / 往下移一格（上下键） */
  selectBy: (offset: 1 | -1) => void;
}

const labelOfNode = (nodeId: string) => {
  const node = useWorkflowStore.getState().nodes.find(n => n.id === nodeId);
  return String((node?.data as any)?.label || nodeId);
};

/** 删掉一个步骤；它是带内容的块时先确认 */
export function removeStepWithConfirm(nodeId: string) {
  const store = useWorkflowStore.getState();
  const count = subtreeIdsOf(buildFlowTree(store.nodes, store.edges), nodeId).size;
  const doRemove = () => {
    const removed = useWorkflowStore.getState().removeStep(nodeId);
    if (removed > 0) message.success(`已删除 ${removed} 个步骤（可撤销）`);
  };
  if (count > 1) {
    Modal.confirm({
      title: '删除这个块？',
      content: `「${labelOfNode(nodeId)}」里面的 ${count - 1} 个步骤会一起删除（可以撤销）。`,
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: doRemove,
    });
  } else {
    doRemove();
  }
}

export function useFlowCommands(): { commands: FlowCommands; renameDialog: React.ReactNode } {
  const editMode = useUIStore(s => s.editMode);
  const [renameTarget, setRenameTarget] = useState<{ id: string; value: string } | null>(null);

  const isList = editMode === 'list';

  const copy = useCallback((): number => {
    const st = useWorkflowStore.getState();
    if (!st.selectedNodeId) {
      // 清单里只能点选一步；画布上还能框选多个
      if (isList) { message.info('先选中一个步骤'); return 0; }
      const n = st.copyNodes();
      if (n > 0) message.success(`已复制 ${n} 个节点`);
      return n;
    }
    const n = isList ? st.copyStep(st.selectedNodeId) : st.copyNodes([st.selectedNodeId]);
    if (n > 0) message.success(n > 1 ? `已复制这个块和里面的 ${n - 1} 个步骤` : `已复制「${labelOfNode(st.selectedNodeId)}」`);
    return n;
  }, [isList]);

  const paste = useCallback((): string[] => {
    const st = useWorkflowStore.getState();
    if (isList) {
      const ids = st.pasteStep(st.targetAfterSelected());
      if (ids.length === 0) { message.info('剪贴板是空的：先选中一个步骤按 Ctrl+C'); return ids; }
      message.success(`已粘贴 ${ids.length} 个步骤`);
      return ids;
    }
    const ids = st.pasteNodes();
    if (ids.length === 0) { message.info('剪贴板是空的：先选中节点按 Ctrl+C'); return ids; }
    st.selectNode(ids[0]);
    message.success(`已粘贴 ${ids.length} 个节点`);
    return ids;
  }, [isList]);

  const duplicate = useCallback((): string | null => {
    const st = useWorkflowStore.getState();
    if (!st.selectedNodeId) { message.info(isList ? '先选中一个步骤' : '先选中一个节点'); return null; }
    const id = isList ? st.duplicateStep(st.selectedNodeId) : st.duplicateNode(st.selectedNodeId);
    if (id) message.success('已创建副本');
    return id;
  }, [isList]);

  const remove = useCallback(() => {
    const st = useWorkflowStore.getState();
    if (st.selectedNodeId) {
      if (st.selectedNodeId === 'start') return;
      if (isList) removeStepWithConfirm(st.selectedNodeId);
      else st.removeNode(st.selectedNodeId);
      return;
    }
    // 没选中节点时，删掉画布上框选的节点
    if (isList) return;
    const marked = st.nodes.filter(n => n.selected && (n.data as any)?.activityType !== 'start');
    if (marked.length === 0) return;
    st.pushHistory();
    const ids = new Set(marked.map(n => n.id));
    st.setNodes(st.nodes.filter(n => !ids.has(n.id)));
    st.setEdges(st.edges.filter(e => !ids.has(e.source) && !ids.has(e.target)));
  }, [isList]);

  const rename = useCallback((nodeId?: string) => {
    const id = nodeId || useWorkflowStore.getState().selectedNodeId;
    if (!id) { message.info('先选中一个步骤'); return; }
    setRenameTarget({ id, value: labelOfNode(id) });
  }, []);

  const toggleDisabled = useCallback(() => {
    const st = useWorkflowStore.getState();
    if (st.selectedNodeId && st.selectedNodeId !== 'start') st.toggleNodeDisabled(st.selectedNodeId);
  }, []);

  const selectAll = useCallback(() => {
    if (isList) return;
    const st = useWorkflowStore.getState();
    st.setNodes(st.nodes.map(n => ({ ...n, selected: true })));
  }, [isList]);

  const selectBy = useCallback((offset: 1 | -1) => {
    const st = useWorkflowStore.getState();
    const ids = orderedStepIds(buildFlowTree(st.nodes, st.edges));
    if (ids.length === 0) return;
    const at = st.selectedNodeId ? ids.indexOf(st.selectedNodeId) : offset > 0 ? -1 : 0;
    const next = ids[Math.max(0, Math.min(ids.length - 1, at + offset))];
    if (next) st.selectNodeOnly(next);
  }, []);

  const commands = useMemoCommands({ copy, paste, duplicate, remove, rename, toggleDisabled, selectAll, selectBy });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || target?.isContentEditable || target?.closest?.('.ant-modal')) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && key === 'z' && !e.shiftKey) { e.preventDefault(); useWorkflowStore.getState().undo(); return; }
      if ((mod && key === 'y') || (mod && e.shiftKey && key === 'z')) { e.preventDefault(); useWorkflowStore.getState().redo(); return; }
      if (mod && key === 'c') { e.preventDefault(); copy(); return; }
      if (mod && key === 'v') { e.preventDefault(); paste(); return; }
      if (mod && key === 'd') { e.preventDefault(); duplicate(); return; }
      if (mod && key === 'a') { e.preventDefault(); selectAll(); return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(); return; }
      if (e.key === 'F2') { e.preventDefault(); rename(); return; }
      if (isList && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        selectBy(e.key === 'ArrowDown' ? 1 : -1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [copy, paste, duplicate, remove, rename, selectAll, selectBy, isList]);

  const commitRename = () => {
    if (renameTarget) {
      const next = renameTarget.value.trim();
      if (next && next !== labelOfNode(renameTarget.id)) {
        useWorkflowStore.getState().pushHistory();
        useWorkflowStore.getState().renameNode(renameTarget.id, next);
      }
    }
    setRenameTarget(null);
  };

  const renameDialog = (
    <Modal
      open={!!renameTarget}
      title="重命名"
      okText="保存"
      cancelText="取消"
      onCancel={() => setRenameTarget(null)}
      onOk={commitRename}
      width={440}
    >
      <Input
        autoFocus
        value={renameTarget?.value ?? ''}
        onChange={(e) => setRenameTarget(t => (t ? { ...t, value: e.target.value } : t))}
        onPressEnter={commitRename}
        placeholder="给这一步起个看得懂的名字，例如「登录 OA 系统」"
      />
      <div className="rpa-help mt-2">
        建议用「做什么」命名，而不是组件名 —— 流程一长，看名字比看组件更容易懂。
      </div>
    </Modal>
  );

  return { commands, renameDialog };
}

/** 把一组回调收成对象，引用稳定（依赖变了才换新对象），子组件 memo 才有意义 */
function useMemoCommands(cmds: FlowCommands): FlowCommands {
  const { copy, paste, duplicate, remove, rename, toggleDisabled, selectAll, selectBy } = cmds;
  return React.useMemo(
    () => ({ copy, paste, duplicate, remove, rename, toggleDisabled, selectAll, selectBy }),
    [copy, paste, duplicate, remove, rename, toggleDisabled, selectAll, selectBy],
  );
}
