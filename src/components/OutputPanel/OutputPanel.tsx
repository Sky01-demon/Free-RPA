import React, { useEffect, useRef, useState } from 'react';
import { Button, Table, Input, message, Popconfirm } from 'antd';
import {
  ClearOutlined,
  PlusOutlined,
  DeleteOutlined,
  SearchOutlined,
  CopyOutlined,
  CheckCircleFilled,
  CloseCircleFilled,
  ExportOutlined,
  RollbackOutlined,
  ProfileOutlined,
  DatabaseOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import { useUIStore, NodeRunResult } from '../../store/ui-store';
import { useWorkflowStore } from '../../store/workflow-store';
import type { LogEntry, Variable } from '../../types';

// 变量「值」输入的提交延迟：输入过程中只更新本地态，停顿这么久（或失焦）才写回 store。
const VALUE_COMMIT_DELAY = 300;

// 日志高亮：用户填长流程日志时，关键字眼要一眼能扫到
const LEVEL_LABEL: Record<string, string> = { info: 'INFO', success: 'OK', warn: 'WARN', error: 'ERROR' };

const OutputPanel: React.FC = () => {
  const bottomPanelTab = useUIStore(s => s.bottomPanelTab);

  return (
    <div className="h-full flex flex-col">
      <div className="flex-1 overflow-hidden">
        {bottomPanelTab === 'log' && <LogView />}
        {bottomPanelTab === 'variables' && <VariablesView />}
        {bottomPanelTab === 'output' && <RunResultsView />}
      </div>
    </div>
  );
};

// ─────────────────────────────────────────────────────────────
// 运行日志
// ─────────────────────────────────────────────────────────────
const LogView: React.FC = () => {
  const logs = useUIStore(s => s.logs);
  const clearLogs = useUIStore(s => s.clearLogs);
  const selectNode = useWorkflowStore(s => s.selectNode);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<'all' | 'warn' | 'error'>('all');
  const [keyword, setKeyword] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);

  const filtered = React.useMemo(() => {
    let list = logs;
    if (filter === 'warn') list = list.filter(l => l.level === 'warn' || l.level === 'error');
    if (filter === 'error') list = list.filter(l => l.level === 'error');
    const kw = keyword.trim().toLowerCase();
    if (kw) list = list.filter(l => l.message.toLowerCase().includes(kw));
    return list;
  }, [logs, filter, keyword]);

  // 新日志自动滚到底（用户往上翻时不打扰）
  useEffect(() => {
    if (!autoScroll) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [filtered.length, autoScroll]);

  const errorCount = logs.filter(l => l.level === 'error').length;
  const warnCount = logs.filter(l => l.level === 'warn').length;

  const exportLog = () => {
    const text = logs.map(l => `[${l.timestamp}] [${l.level.toUpperCase()}] ${l.message}`).join('\n');
    navigator.clipboard?.writeText(text).then(
      () => message.success(`已复制 ${logs.length} 行日志到剪贴板`),
      () => message.warning('复制失败：浏览器不允许访问剪贴板'),
    );
  };

  return (
    <div className="h-full flex flex-col">
      {/* 日志工具条 */}
      <div className="panel-toolbar">
        {([
          ['all', `全部 ${logs.length}`],
          ['warn', `警告 ${warnCount}`],
          ['error', `错误 ${errorCount}`],
        ] as const).map(([key, label]) => (
          <button key={key} className={`chip-btn ${filter === key ? 'is-on' : ''}`} onClick={() => setFilter(key)}>
            {label}
          </button>
        ))}
        <div style={{ width: 1, height: 14, background: 'var(--border)', margin: '0 4px' }} />
        <Input
          size="small"
          placeholder="过滤日志…"
          prefix={<SearchOutlined style={{ color: 'var(--text-4)', fontSize: 11 }} />}
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          allowClear
          style={{ width: 170, height: 24 }}
        />
        <div className="flex-1" />
        <button
          className={`chip-btn ${autoScroll ? 'is-on' : ''}`}
          onClick={() => setAutoScroll(v => !v)}
          title={autoScroll ? '自动滚动：开' : '自动滚动：关'}
        >
          自动滚动
        </button>
        <Button type="text" size="small" icon={<CopyOutlined />} title="复制全部日志" style={{ color: 'var(--text-3)' }} onClick={exportLog} disabled={logs.length === 0} />
        <Button type="text" size="small" icon={<ClearOutlined />} title="清空日志" style={{ color: 'var(--text-3)' }} onClick={clearLogs} disabled={logs.length === 0} />
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto py-1">
        {filtered.length === 0 ? (
          <div className="rpa-empty">
            <span className="rpa-empty__icon"><ProfileOutlined /></span>
            <div>{logs.length === 0 ? '点「运行」后，这里会显示每一步的执行情况' : '当前过滤条件下没有日志'}</div>
          </div>
        ) : (
          filtered.map((log: LogEntry) => (
            <div
              key={log.id}
              className={`log-line log-line--${log.level}`}
              onClick={() => log.nodeId && selectNode(log.nodeId)}
              style={{ cursor: log.nodeId ? 'pointer' : 'default' }}
              title={log.nodeId ? '点击定位到对应步骤' : undefined}
            >
              <span className="log-time">{log.timestamp}</span>
              <span style={{ width: 40, flex: 'none', fontWeight: 600, fontSize: 11, opacity: 0.8 }}>
                {LEVEL_LABEL[log.level] || log.level}
              </span>
              <span style={{ flex: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{log.message}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

// ─────────────────────────────────────────────────────────────
// 变量
// ─────────────────────────────────────────────────────────────
const VariablesView: React.FC = () => {
  const variables = useWorkflowStore(s => s.variables);
  const addVariable = useWorkflowStore(s => s.addVariable);
  const updateVariable = useWorkflowStore(s => s.updateVariable);
  const removeVariable = useWorkflowStore(s => s.removeVariable);
  const [query, setQuery] = useState('');
  const [newName, setNewName] = useState('');

  // ── 变量「值」输入防抖 ────────────────────────────────────────────────
  // 直接逐键 updateVariable 会让整张变量表（以及所有订阅 variables 的组件）每次按键都重渲染，
  // 变量一多就明显卡顿。这里改为：输入只更新本地态（受控框不丢字），停顿 300ms 或失焦后才写回 store。
  const [editingValues, setEditingValues] = useState<Record<string, string>>({});
  const editingValuesRef = useRef<Map<string, string>>(new Map());
  const valueTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dropEditingValue = React.useCallback((name: string) => {
    editingValuesRef.current.delete(name);
    setEditingValues(prev => {
      if (prev[name] === undefined) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  }, []);

  const flushValue = React.useCallback((name: string) => {
    const pending = editingValuesRef.current.get(name);
    if (pending === undefined) return;
    const timer = valueTimersRef.current.get(name);
    if (timer) {
      clearTimeout(timer);
      valueTimersRef.current.delete(name);
    }
    dropEditingValue(name);
    updateVariable(name, { defaultValue: pending });
  }, [dropEditingValue, updateVariable]);

  const handleValueChange = React.useCallback((name: string, value: string) => {
    editingValuesRef.current.set(name, value);
    setEditingValues(prev => ({ ...prev, [name]: value }));
    const existing = valueTimersRef.current.get(name);
    if (existing) clearTimeout(existing);
    valueTimersRef.current.set(name, setTimeout(() => {
      valueTimersRef.current.delete(name);
      const pending = editingValuesRef.current.get(name);
      dropEditingValue(name);
      if (pending !== undefined) updateVariable(name, { defaultValue: pending });
    }, VALUE_COMMIT_DELAY));
  }, [dropEditingValue, updateVariable]);

  // 组件卸载 / 切换页签时，把还没提交的输入立刻落盘，避免用户刚打完字就丢失
  useEffect(() => {
    const timers = valueTimersRef.current;
    const values = editingValuesRef.current;
    return () => {
      timers.forEach(t => clearTimeout(t));
      timers.clear();
      values.forEach((value, name) => updateVariable(name, { defaultValue: value }));
      values.clear();
    };
  }, [updateVariable]);

  const handleCreate = () => {
    const name = newName.trim();
    if (!name) return;
    // 以前非法名 / 重名都是默默什么都不发生，用户以为按钮坏了；这里给个明确提示
    if (!/^[a-zA-Z_]\w*$/.test(name)) {
      message.warning('变量名需以字母或下划线开头，只能包含字母、数字和下划线');
      return;
    }
    if (variables.some(v => v.name === name)) {
      message.info(`变量「${name}」已存在`);
      return;
    }
    addVariable({ name, type: 'string', defaultValue: '' });
    setNewName('');
  };

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return variables;
    return variables.filter(v => v.name.toLowerCase().includes(q));
  }, [variables, query]);

  const typeColor: Record<string, string> = {
    string: 'var(--accent-text)', number: 'var(--warn-text)', boolean: 'var(--ok-text)',
    object: 'var(--purple-text)', array: 'var(--purple-text)', page: 'var(--cyan-text)', element: 'var(--ok-text)',
  };

  return (
    <div className="h-full flex flex-col">
      <div className="panel-toolbar">
        <Input
          size="small"
          placeholder="新变量名，回车创建"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onPressEnter={handleCreate}
          style={{ width: 190, height: 24 }}
        />
        <Button size="small" type="primary" icon={<PlusOutlined />} onClick={handleCreate} style={{ height: 24, fontSize: 12 }}>
          新建
        </Button>
        <div className="flex-1" />
        {variables.length > 4 && (
          <Input
            size="small"
            placeholder="搜索变量"
            prefix={<SearchOutlined style={{ color: 'var(--text-4)', fontSize: 11 }} />}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            allowClear
            style={{ width: 140, height: 24 }}
          />
        )}
        <span className="rpa-help" style={{ fontSize: 11.5 }}>{filtered.length} / {variables.length}</span>
      </div>

      <div className="flex-1 overflow-y-auto">
        {variables.length === 0 ? (
          <div className="rpa-empty">
            <span className="rpa-empty__icon"><DatabaseOutlined /></span>
            <div>还没有变量</div>
            <div className="rpa-help">在上面输入名字按回车即可新建，运行时也会自动登记</div>
          </div>
        ) : (
          <Table
            dataSource={filtered}
            rowKey="name"
            size="small"
            pagination={false}
            columns={[
              {
                title: '变量名',
                dataIndex: 'name',
                key: 'name',
                width: 150,
                render: (name: string) => (
                  <span className="rpa-mono" style={{ color: 'var(--accent-text)', fontSize: 12 }}>{name}</span>
                ),
              },
              {
                title: '类型',
                dataIndex: 'type',
                key: 'type',
                width: 80,
                render: (type: string) => (
                  <span
                    className="rpa-tag"
                    style={{ background: `color-mix(in srgb, ${typeColor[type] || 'var(--text-3)'} 14%, transparent)`, color: typeColor[type] || 'var(--text-3)' }}
                  >
                    {type}
                  </span>
                ),
              },
              {
                title: '值',
                dataIndex: 'defaultValue',
                key: 'defaultValue',
                render: (val: any, record: Variable) => {
                  const displayVal = val != null
                    ? (typeof val === 'object' ? JSON.stringify(val) : String(val))
                    : '';
                  const isComplex = val != null && typeof val === 'object';
                  return (
                    <Input
                      size="small"
                      value={editingValues[record.name] ?? displayVal}
                      onChange={(e) => handleValueChange(record.name, e.target.value)}
                      onBlur={() => flushValue(record.name)}
                      style={{
                        fontSize: 12,
                        fontFamily: isComplex ? 'var(--font-mono)' : undefined,
                        color: isComplex ? 'var(--purple-text)' : undefined,
                      }}
                      title={isComplex ? displayVal : undefined}
                    />
                  );
                },
              },
              {
                title: '',
                key: 'action',
                width: 36,
                render: (_: any, record: Variable) => (
                  <Popconfirm
                    title={`删除变量「${record.name}」？`}
                    description="流程里引用它的 {{变量}} 会取不到值"
                    okText="删除"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => removeVariable(record.name)}
                  >
                    <Button type="text" size="small" icon={<DeleteOutlined />} style={{ color: 'var(--err-text)' }} />
                  </Popconfirm>
                ),
              },
            ]}
          />
        )}
      </div>
    </div>
  );
};

// ─────────────────────────────────────────────────────────────
// 输出结果：每个节点运行后的返回值
// ─────────────────────────────────────────────────────────────
const RunResultsView: React.FC = () => {
  const runResults = useUIStore(s => s.runResults);
  const selectNode = useWorkflowStore(s => s.selectNode);
  const [expanded, setExpanded] = useState<string | null>(null);

  const copyJson = (obj: any) => {
    try {
      navigator.clipboard?.writeText(JSON.stringify(obj, null, 2)).then(
        () => message.success('已复制 JSON'),
        () => message.warning('复制失败'),
      );
    } catch {
      message.warning('复制失败');
    }
  };

  const renderValue = (v: any) => {
    if (v === undefined) return <span style={{ color: 'var(--text-4)' }}>undefined</span>;
    if (v === null) return <span style={{ color: 'var(--text-4)' }}>null</span>;
    if (typeof v === 'string') return <span style={{ color: 'var(--text-1)' }}>{v.length > 200 ? `${v.slice(0, 200)}…` : v}</span>;
    if (typeof v === 'number') return <span style={{ color: 'var(--warn-text)' }}>{String(v)}</span>;
    if (typeof v === 'boolean') return <span style={{ color: v ? 'var(--ok-text)' : 'var(--err-text)' }}>{String(v)}</span>;
    const json = JSON.stringify(v, null, 2);
    return <span style={{ color: 'var(--purple-text)' }}>{json.length > 300 ? `${json.slice(0, 300)}…` : json}</span>;
  };

  return (
    <div className="h-full flex flex-col">
      <div className="panel-toolbar">
        <span className="rpa-help" style={{ fontSize: 12 }}>
          每一步运行后的返回值（点步骤名可以定位到它）
        </span>
        <div className="flex-1" />
        {runResults.length > 0 && (
          <>
            <span className="rpa-help" style={{ fontSize: 12 }}>{runResults.filter(r => r.status === 'error').length} 个出错</span>
            <Button
              size="small"
              type="text"
              icon={<RollbackOutlined />}
              style={{ color: 'var(--text-3)', fontSize: 12, height: 24 }}
              onClick={() => useUIStore.getState().resetRunResults()}
            >
              清空结果
            </Button>
          </>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {runResults.length === 0 ? (
          <div className="rpa-empty">
            <span className="rpa-empty__icon"><SaveOutlined /></span>
            <div>还没有输出结果</div>
            <div className="rpa-help">运行流程后，这里会列出每一步拿到的数据</div>
          </div>
        ) : (
          runResults.map((r: NodeRunResult) => {
            const isOpen = expanded === r.nodeId;
            return (
              <div key={r.nodeId} style={{ borderBottom: '1px solid var(--border)' }}>
                <div
                  className="flex items-center gap-2 px-3 py-1.5 cursor-pointer"
                  onClick={() => setExpanded(isOpen ? null : r.nodeId)}
                  style={{ background: isOpen ? 'var(--bg-hover)' : 'transparent' }}
                >
                  {r.status === 'ok'
                    ? <CheckCircleFilled style={{ color: 'var(--ok-text)', fontSize: 12 }} />
                    : <CloseCircleFilled style={{ color: 'var(--err-text)', fontSize: 12 }} />}
                  <span
                    className="rpa-mono"
                    style={{ fontSize: 12, color: 'var(--text-1)', fontWeight: 500 }}
                    onClick={(e) => { e.stopPropagation(); selectNode(r.nodeId); }}
                    title="点击定位到这一步"
                  >
                    {r.label}
                  </span>
                  <span className="rpa-tag" style={{ background: 'var(--bg-active)', color: 'var(--text-3)' }}>
                    {r.activityType}
                  </span>
                  <div className="flex-1" />
                  <span style={{ fontSize: 11.5, color: 'var(--text-4)' }}>{r.durationMs}ms</span>
                  <span style={{ fontSize: 12, color: isOpen ? 'var(--accent-text)' : 'var(--text-4)' }}>
                    {isOpen ? '收起' : '展开'}
                  </span>
                </div>

                {isOpen && (
                  <div className="px-3 pb-2 rpa-fade-in rpa-mono" style={{ fontSize: 12 }}>
                    {r.status === 'error' && (
                      <div style={{ color: 'var(--err-text)', marginBottom: 6 }}>✕ {r.error}</div>
                    )}
                    {r.output && Object.keys(r.output).length > 0 ? (
                      <div>
                        {Object.entries(r.output).map(([k, v]) => (
                          <div key={k} className="flex gap-2 py-0.5" style={{ lineHeight: 1.6 }}>
                            <span style={{ color: 'var(--accent-text)', minWidth: 110, flex: 'none' }}>{k}</span>
                            <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{renderValue(v)}</span>
                          </div>
                        ))}
                        <Button
                          size="small"
                          type="text"
                          icon={<ExportOutlined />}
                          style={{ color: 'var(--text-3)', fontSize: 12, marginTop: 4 }}
                          onClick={() => copyJson(r.output)}
                        >
                          复制 JSON
                        </Button>
                      </div>
                    ) : (
                      <div style={{ color: 'var(--text-4)' }}>（这一步没有返回值）</div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

export default OutputPanel;
