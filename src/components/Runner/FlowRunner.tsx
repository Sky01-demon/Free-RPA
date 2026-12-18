/**
 * 流程运行器：机器人（导出的 EXE / --run-robot）与定时任务共用的运行界面。
 *
 * 只负责「跑起来并显示结果」：跑什么由主进程通过 runner.source() 告知
 * （机器人模式给 robot.json 里的流程，定时任务给任务绑定的流程文件），
 * 跑完回报 runner.finished()，机器人模式还会把日志落盘成 robot.log。
 */
import React, { useEffect, useRef, useState } from 'react';
import { Button, Tooltip } from 'antd';
import { CloseOutlined, PauseCircleOutlined, PlayCircleOutlined } from '@ant-design/icons';
import { WorkflowEngine } from '../../engines/execution-engine';

interface RunnerSource {
  kind: 'robot' | 'schedule';
  title: string;
  workflowJson: string;
  autoClose?: boolean;
  appVersion?: string;
}

const FlowRunner: React.FC = () => {
  const [title, setTitle] = useState('流程');
  const [kind, setKind] = useState<'robot' | 'schedule' | null>(null);
  const [appVersion, setAppVersion] = useState('');
  const [status, setStatus] = useState<'running' | 'success' | 'failed' | 'error'>('running');
  const [logs, setLogs] = useState<string[]>([]);
  const engineRef = useRef<WorkflowEngine | null>(null);
  const startedRef = useRef(false);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    (async () => {
      const api = (window as any).electronAPI?.runner;
      if (!api?.source) { setStatus('error'); setLogs(['[error] 运行器需要 Electron 桌面版']); return; }

      const info: RunnerSource | null = await api.source();
      if (!info) { window.close(); return; }
      setTitle(info.title || '流程');
      setKind(info.kind);
      setAppVersion(info.appVersion || '');

      let flow: any;
      try {
        flow = typeof info.workflowJson === 'string' ? JSON.parse(info.workflowJson) : info.workflowJson;
      } catch (err: any) {
        setStatus('failed');
        setLogs((p) => [...p, `[error] 流程文件解析失败: ${err.message}`]);
        await api.finished(false, `流程文件解析失败: ${err.message}`);
        return;
      }

      const engine = new WorkflowEngine();
      engineRef.current = engine;
      engine.load(flow.nodes || [], flow.edges || [], flow.variables || [], flow.elements || []);

      try {
        await engine.run({
          onLog: (level, message) => {
            const line = `[${level}] ${message}`;
            setLogs((prev) => [...prev.slice(-400), line]);
            void api.log?.(line);
          },
        });
        setStatus('success');
        await api.finished(true, '运行成功');
      } catch (err: any) {
        setStatus('failed');
        setLogs((prev) => [...prev, `[error] 运行失败: ${err.message}`]);
        await api.finished(false, `运行失败: ${err.message}`);
      }
    })().catch(async (err: any) => {
      setStatus('error');
      setLogs((prev) => [...prev, `[error] 运行器异常: ${err.message}`]);
      await (window as any).electronAPI?.runner?.finished(false, `运行器异常: ${err.message}`);
    });
  }, []);

  const color = status === 'running' ? '#1677ff' : status === 'success' ? '#52c41a' : '#ff4d4f';
  const text = status === 'running' ? '运行中...' : status === 'success' ? '运行成功' : status === 'failed' ? '运行失败' : '运行器异常';

  return (
    <div className="w-full h-full flex flex-col" style={{ background: 'var(--bg-panel)', color: 'var(--text-1)' }}>
      <div className="flex items-center gap-2 px-4 py-3 border-b" style={{ borderColor: 'var(--border-strong)' }}>
        <span style={{ fontSize: 18 }}>{kind === 'robot' ? '🤖' : '⏰'}</span>
        <span className="text-sm font-bold">{title}</span>
        <span className="text-xs px-2 py-0.5 rounded" style={{ background: color + '22', color }}>{text}</span>
        <div className="flex-1" />
        {status === 'running' ? (
          <Tooltip title="中止这次运行">
            <Button size="small" icon={<PauseCircleOutlined />} onClick={() => engineRef.current?.stop()}>停止</Button>
          </Tooltip>
        ) : (
          <>
            <Button size="small" icon={<PlayCircleOutlined />} onClick={() => window.location.reload()}>再运行一次</Button>
            <Button size="small" icon={<CloseOutlined />} onClick={() => (window as any).electronAPI?.close?.()}>关闭</Button>
          </>
        )}
      </div>
      <div className="flex-1 overflow-y-auto p-3" style={{ fontFamily: 'monospace', fontSize: 12, lineHeight: 1.6 }}>
        {logs.length === 0 && status === 'running' && <span style={{ color: 'var(--text-4)' }}>正在加载流程...</span>}
        {logs.map((l, i) => (
          <div key={i} style={{ color: l.includes('[error]') ? '#ff4d4f' : l.includes('[warn]') ? '#faad14' : 'var(--text-3)', whiteSpace: 'pre-wrap' }}>
            {l}
          </div>
        ))}
      </div>
      <div className="px-4 py-2 border-t text-xs flex items-center gap-2" style={{ borderColor: 'var(--border-strong)', color: 'var(--text-4)' }}>
        {kind === 'robot' && status !== 'running' ? <span>运行详情也写在这个文件夹的 robot.log 里。</span> : <span />}
        <span className="flex-1" />
        {appVersion ? <span>Free-RPA v{appVersion}</span> : null}
      </div>
    </div>
  );
};

export default FlowRunner;
