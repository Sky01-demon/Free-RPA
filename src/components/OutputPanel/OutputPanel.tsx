import React from 'react';
import { Button, Table, Tag, Input, Empty } from 'antd';
import { ClearOutlined, PlusOutlined, DeleteOutlined } from '@ant-design/icons';
import { useUIStore } from '../../store/ui-store';
import { useWorkflowStore } from '../../store/workflow-store';
import { LogEntry, Variable } from '../../types';

const OutputPanel: React.FC = () => {
  const bottomPanelTab = useUIStore(s => s.bottomPanelTab);
  const setBottomPanelTab = useUIStore(s => s.setBottomPanelTab);
  const logs = useUIStore(s => s.logs);
  const clearLogs = useUIStore(s => s.clearLogs);

  const variables = useWorkflowStore(s => s.variables);
  const addVariable = useWorkflowStore(s => s.addVariable);
  const updateVariable = useWorkflowStore(s => s.updateVariable);
  const removeVariable = useWorkflowStore(s => s.removeVariable);

  const tabs = [
    { key: 'log', label: `📋 运行日志 (${logs.length})` },
    { key: 'variables', label: `📊 变量 (${variables.length})` },
    { key: 'output', label: '📤 输出' },
  ];

  return (
    <div className="h-full flex flex-col" style={{ background: '#252526' }}>
      {/* Tab Headers */}
      <div className="flex items-center border-b" style={{ borderColor: '#3e3e42' }}>
        {tabs.map(tab => (
          <div
            key={tab.key}
            className="px-3 py-1.5 text-xs cursor-pointer transition-colors"
            style={{
              color: bottomPanelTab === tab.key ? '#1677ff' : '#888',
              borderBottom: bottomPanelTab === tab.key ? '2px solid #1677ff' : '2px solid transparent',
              background: bottomPanelTab === tab.key ? 'rgba(22,119,255,0.05)' : 'transparent',
            }}
            onClick={() => setBottomPanelTab(tab.key as any)}
          >
            {tab.label}
          </div>
        ))}
        <div className="flex-1" />
        {bottomPanelTab === 'log' && (
          <Button
            type="text"
            size="small"
            icon={<ClearOutlined />}
            onClick={clearLogs}
            style={{ color: '#666', marginRight: 8 }}
          />
        )}
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-hidden">
        {bottomPanelTab === 'log' && (
          <div className="h-full overflow-y-auto" style={{ fontFamily: 'monospace', fontSize: '12px' }}>
            {logs.length === 0 ? (
              <div className="flex items-center justify-center h-full">
                <span style={{ color: '#555' }}>暂无日志</span>
              </div>
            ) : (
              <div className="p-2">
                {logs.map((log: LogEntry) => (
                  <div key={log.id} className="py-0.5 flex gap-2">
                    <span style={{ color: '#555', minWidth: 80 }}>{log.timestamp}</span>
                    <Tag
                      color={
                        log.level === 'error' ? 'red' :
                        log.level === 'warn' ? 'orange' :
                        log.level === 'success' ? 'green' : 'blue'
                      }
                      style={{ fontSize: '10px', lineHeight: '16px', padding: '0 4px' }}
                    >
                      {log.level.toUpperCase()}
                    </Tag>
                    <span style={{ color: log.level === 'error' ? '#ff4d4f' : log.level === 'success' ? '#52c41a' : '#ccc' }}>
                      {log.message}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {bottomPanelTab === 'variables' && (
          <div className="h-full overflow-y-auto">
            <div className="p-2 flex justify-end">
              <Button
                size="small"
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => {
                  const name = prompt('请输入变量名:');
                  if (name && /^[a-zA-Z_]\w*$/.test(name)) {
                    addVariable({ name, type: 'string', defaultValue: '' });
                  }
                }}
              >
                新建变量
              </Button>
            </div>
            {variables.length === 0 ? (
              <div className="flex items-center justify-center h-32">
                <span style={{ color: '#555' }}>暂无变量</span>
              </div>
            ) : (
              <Table
                dataSource={variables}
                rowKey="name"
                size="small"
                pagination={false}
                columns={[
                  {
                    title: '变量名',
                    dataIndex: 'name',
                    key: 'name',
                    render: (name: string) => (
                      <span style={{ color: '#1677ff', fontFamily: 'monospace', fontSize: '11px' }}>{name}</span>
                    ),
                  },
                  {
                    title: '类型',
                    dataIndex: 'type',
                    key: 'type',
                    width: 80,
                    render: (type: string) => (
                      <Tag color="blue" style={{ fontSize: '10px' }}>{type}</Tag>
                    ),
                  },
                  {
                    title: '值',
                    dataIndex: 'defaultValue',
                    key: 'defaultValue',
                    render: (val: any, record: Variable) => {
                      const displayVal = val != null ? (typeof val === 'object' ? JSON.stringify(val) : String(val)) : '';
                      return (
                        <Input
                          size="small"
                          value={displayVal}
                          onChange={(e) => updateVariable(record.name, { defaultValue: e.target.value })}
                          style={{ background: '#3c3c3c', borderColor: '#555', color: '#ccc', fontSize: '11px' }}
                        />
                      );
                    },
                  },
                  {
                    title: '',
                    key: 'action',
                    width: 40,
                    render: (_: any, record: Variable) => (
                      <Button
                        type="text"
                        size="small"
                        icon={<DeleteOutlined />}
                        onClick={() => removeVariable(record.name)}
                        style={{ color: '#ff4d4f' }}
                      />
                    ),
                  },
                ]}
              />
            )}
          </div>
        )}

        {bottomPanelTab === 'output' && (
          <div className="flex items-center justify-center h-full">
            <Empty
              description={<span style={{ color: '#555' }}>运行后显示输出结果</span>}
              image={Empty.PRESENTED_IMAGE_SIMPLE}
            />
          </div>
        )}
      </div>
    </div>
  );
};

export default OutputPanel;
