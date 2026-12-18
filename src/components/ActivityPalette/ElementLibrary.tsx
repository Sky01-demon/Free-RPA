import React, { useMemo, useState } from 'react';
import { Button, Input, message, Modal, Tooltip } from 'antd';
import { AimOutlined, DeleteOutlined, EditOutlined, SearchOutlined, CopyOutlined, WarningFilled } from '@ant-design/icons';
import { useWorkflowStore } from '../../store/workflow-store';
import ElementPickerModal from '../ElementPicker/ElementPickerModal';

/**
 * 元素库面板。
 *
 * 老版本的元素库只能从属性面板的「拾取」按钮间接看到，元素多了之后既没法集中管理，
 * 也不知道哪些元素还被流程引用着（删了哪个会挂）。这里补齐三件事：
 *  1. 列表 + 搜索，能看到每个元素的选择器、类型、相似元素组规模；
 *  2. 引用计数：有多少个节点在用这个元素对象，删除前明确告知；
 *  3. 重拾（更新选择器，所有引用它的节点同时生效）/ 改名 / 复制选择器 / 删除。
 */
const ElementLibrary: React.FC = () => {
  const elements = useWorkflowStore(s => s.elements);
  const nodes = useWorkflowStore(s => s.nodes);
  const removeElement = useWorkflowStore(s => s.removeElement);
  const updateElement = useWorkflowStore(s => s.updateElement);

  const [query, setQuery] = useState('');
  const [picking, setPicking] = useState<{ id: string } | null>(null);

  /** 每个元素对象被多少个节点引用（elementId / sourceSelectorId / targetSelectorId） */
  const usage = useMemo(() => {
    const map = new Map<string, number>();
    for (const node of nodes) {
      const cfg: any = (node.data as any)?.config || {};
      for (const key of ['elementId', 'sourceSelectorId', 'targetSelectorId']) {
        const id = cfg[key];
        if (typeof id === 'string' && id) map.set(id, (map.get(id) || 0) + 1);
      }
    }
    return map;
  }, [nodes]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return elements;
    return elements.filter(e =>
      e.name.toLowerCase().includes(q) ||
      e.selector.toLowerCase().includes(q) ||
      (e.text || '').toLowerCase().includes(q),
    );
  }, [elements, query]);

  const handleDelete = (id: string, name: string) => {
    const used = usage.get(id) || 0;
    Modal.confirm({
      title: `删除元素「${name}」？`,
      content: used > 0
        ? `还有 ${used} 个节点在引用它。删除后这些节点的元素引用会失效（保留当前选择器文本，但不再跟着元素库更新）。`
        : '这个元素还没有被任何节点引用，可以放心删除。',
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: () => {
        removeElement(id);
        // 被引用的节点：把选择器文本固化到节点上，避免运行时直接报「元素已不在元素库」
        if (used > 0) {
          nodes.forEach(n => {
            const cfg: any = (n.data as any)?.config || {};
            if (cfg.elementId !== id && cfg.sourceSelectorId !== id && cfg.targetSelectorId !== id) return;
            const next: Record<string, any> = { ...cfg };
            if (next.elementId === id) delete next.elementId;
            if (next.sourceSelectorId === id) delete next.sourceSelectorId;
            if (next.targetSelectorId === id) delete next.targetSelectorId;
            useWorkflowStore.getState().updateNodeData(n.id, { config: next });
          });
          message.success(`已删除元素「${name}」，${used} 个节点改为使用它当前的选择器`);
        } else {
          message.success(`已删除元素「${name}」`);
        }
      },
    });
  };

  const handleRename = (id: string, oldName: string) => {
    let value = oldName;
    Modal.confirm({
      title: '重命名元素',
      content: (
        <Input defaultValue={oldName} onChange={(e) => { value = e.target.value; }} style={{ marginTop: 8 }} />
      ),
      okText: '保存',
      onOk: () => {
        const next = value.trim();
        if (!next) return;
        updateElement(id, { name: next, updatedAt: new Date().toISOString() });
        message.success('已重命名');
      },
    });
  };

  return (
    <div className="flex flex-col h-full">
      <div className="palette-search">
        <Input
          size="small"
          placeholder="搜索元素（名称 / 选择器 / 文本）…"
          prefix={<SearchOutlined style={{ color: 'var(--text-4)', fontSize: 12 }} />}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          allowClear
        />
      </div>

      <div className="palette-list px-2">
        {filtered.length === 0 && (
          <div className="rpa-empty">
            <span className="rpa-empty__icon"><AimOutlined /></span>
            <div>{elements.length === 0 ? '还没有拾取过元素' : '没有匹配的元素'}</div>
            {elements.length === 0 && (
              <div className="rpa-help">
                在属性面板里点「拾取」，
                <br />
                或先在画布上选中一个浏览器组件
              </div>
            )}
          </div>
        )}

        {filtered.map(el => {
          const used = usage.get(el.id) || 0;
          return (
            <div
              key={el.id}
              className="mb-1.5"
              style={{ background: 'var(--bg-sunken)', border: '1px solid var(--border)', borderRadius: 8 }}
            >
              <div className="flex items-center gap-1.5 px-2 pt-1.5">
                <span
                  className="truncate flex-1"
                  style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-1)' }}
                  title={el.name}
                >
                  {el.name}
                </span>
                {el.similar && (
                  <span className="rpa-tag" style={{ background: 'color-mix(in srgb, var(--purple) 14%, transparent)', color: 'var(--purple-text)' }}>
                    相似组 {el.similarCount || ''}
                  </span>
                )}
                <span
                  className="rpa-tag"
                  style={{
                    background: used > 0 ? 'color-mix(in srgb, var(--ok) 14%, transparent)' : 'var(--bg-active)',
                    color: used > 0 ? 'var(--ok-text)' : 'var(--text-4)',
                  }}
                  title={used > 0 ? `被 ${used} 个节点引用` : '还没有节点引用这个元素'}
                >
                  {used} 引用
                </span>
              </div>

              <div
                className="px-2 pt-1 truncate rpa-mono"
                style={{ fontSize: 11.5, color: 'var(--text-2)' }}
                title={el.selector}
              >
                <span style={{ color: el.selectorType === 'xpath' ? 'var(--warn-text)' : 'var(--accent-text)', fontWeight: 600 }}>
                  {el.selectorType.toUpperCase()}
                </span>
                {'  '}
                {el.selector}
              </div>

              {el.text && (
                <div className="px-2 pt-0.5 truncate rpa-help" style={{ fontSize: 11.5, color: 'var(--text-4)' }}>
                  文本：{el.text}
                </div>
              )}

              <div className="flex items-center gap-0.5 px-1 pb-1 pt-0.5">
                <Tooltip title="重拾并更新这个元素：所有引用它的节点会同时生效">
                  <Button type="text" size="small" icon={<AimOutlined />} style={{ color: 'var(--ok-text)', fontSize: 12 }} onClick={() => setPicking({ id: el.id })}>
                    重拾
                  </Button>
                </Tooltip>
                <Tooltip title="改名">
                  <Button type="text" size="small" icon={<EditOutlined />} style={{ color: 'var(--text-3)' }} onClick={() => handleRename(el.id, el.name)} />
                </Tooltip>
                <Tooltip title="复制选择器">
                  <Button
                    type="text"
                    size="small"
                    icon={<CopyOutlined />}
                    style={{ color: 'var(--text-3)' }}
                    onClick={() => {
                      navigator.clipboard?.writeText(el.selector).then(
                        () => message.success('选择器已复制'),
                        () => message.warning('复制失败：浏览器不允许访问剪贴板'),
                      );
                    }}
                  />
                </Tooltip>
                <div className="flex-1" />
                {used === 0 && elements.length > 1 && (
                  <Tooltip title="还没有节点引用，可以安全删除">
                    <WarningFilled style={{ color: 'var(--warn)', fontSize: 11, marginRight: 4 }} />
                  </Tooltip>
                )}
                <Tooltip title="删除这个元素">
                  <Button type="text" size="small" icon={<DeleteOutlined />} style={{ color: 'var(--err-text)' }} onClick={() => handleDelete(el.id, el.name)} />
                </Tooltip>
              </div>
            </div>
          );
        })}
      </div>

      <div className="side-foot rpa-help">
        元素对象是全局的：在属性面板拾取一次，多个节点可以引用同一个元素
      </div>

      <ElementPickerModal
        open={!!picking}
        targetElement={picking ? elements.find(e => e.id === picking.id) || null : null}
        onClose={() => setPicking(null)}
        onFill={() => { setPicking(null); message.success('元素已更新，所有引用它的节点会立即使用新选择器'); }}
      />
    </div>
  );
};

export default ElementLibrary;
