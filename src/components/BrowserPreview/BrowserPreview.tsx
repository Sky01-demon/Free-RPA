import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Button, Tooltip, Spin } from 'antd';
import {
  ReloadOutlined,
  CloseOutlined,
  CameraOutlined,
  LinkOutlined,
} from '@ant-design/icons';

interface BrowserState {
  pageId: string;
  url: string;
  title: string;
  screenshot: string | null;
  loading: boolean;
  error: string | null;
}

const BrowserPreview: React.FC = () => {
  const [browserState, setBrowserState] = useState<BrowserState>({
    pageId: '',
    url: '',
    title: '',
    screenshot: null,
    loading: false,
    error: null,
  });
  const [connected, setConnected] = useState(false);
  const cleanupRef = useRef<(() => void)[]>([]);

  // Listen for browser events from Electron
  useEffect(() => {
    const api = (window as any).electronAPI?.browser;
    if (!api) return;

    setConnected(true);

    const unsubScreenshot = api.onScreenshot((data: { pageId: string; dataUrl: string; title: string; url: string }) => {
      setBrowserState(prev => ({
        ...prev,
        pageId: data.pageId,
        url: data.url,
        title: data.title,
        screenshot: data.dataUrl,
        loading: false,
        error: null,
      }));
    });

    const unsubOpened = api.onPageOpened((data: { pageId: string; url: string; title: string }) => {
      setBrowserState({
        pageId: data.pageId,
        url: data.url,
        title: data.title,
        screenshot: null,
        loading: true,
        error: null,
      });
    });

    const unsubClosed = api.onPageClosed((data: { pageId: string }) => {
      setBrowserState({
        pageId: '',
        url: '',
        title: '',
        screenshot: null,
        loading: false,
        error: null,
      });
    });

    // 标题是页面加载完才拿到的：不订阅这条通道，标题栏会一直停在国内址/旧标题
    // （排查时发现主进程一直在发、渲染端没人听）
    const unsubTitle = api.onTitleChanged?.((data: { pageId: string; title: string }) => {
      if (!data?.title) return;
      setBrowserState(prev => (prev.pageId === data.pageId ? { ...prev, title: data.title } : prev));
    });

    cleanupRef.current = [unsubScreenshot, unsubOpened, unsubClosed, unsubTitle].filter(Boolean) as (() => void)[];

    return () => {
      cleanupRef.current.forEach(fn => fn());
    };
  }, []);

  const handleRefresh = useCallback(async () => {
    const api = (window as any).electronAPI?.browser;
    if (!api || !browserState.pageId) return;
    setBrowserState(prev => ({ ...prev, loading: true }));
    try {
      const result = await api.screenshot(browserState.pageId);
      if (result.success) {
        setBrowserState(prev => ({
          ...prev,
          screenshot: result.dataUrl,
          loading: false,
        }));
      }
    } catch {
      setBrowserState(prev => ({ ...prev, loading: false }));
    }
  }, [browserState.pageId]);

  const handleClose = useCallback(async () => {
    const api = (window as any).electronAPI?.browser;
    if (!api || !browserState.pageId) return;
    await api.close(browserState.pageId);
  }, [browserState.pageId]);

  if (!connected) {
    return (
      <div className="flex flex-col h-full items-center justify-center" style={{ background: 'var(--bg-panel)' }}>
        <CameraOutlined style={{ color: 'var(--text-4)', fontSize: 24, marginBottom: 8 }} />
        <span className="text-xs" style={{ color: 'var(--text-4)' }}>
          浏览器预览需要 Electron 桌面环境
        </span>
        <span className="text-xs mt-1" style={{ color: 'var(--text-4)' }}>
          运行 npm run electron:dev 启动
        </span>
      </div>
    );
  }

  if (!browserState.pageId && !browserState.screenshot) {
    return (
      <div className="flex flex-col h-full items-center justify-center" style={{ background: 'var(--bg-panel)' }}>
        <CameraOutlined style={{ color: 'var(--text-4)', fontSize: 24, marginBottom: 8 }} />
        <span className="text-xs" style={{ color: 'var(--text-4)' }}>
          运行流程后将在此显示浏览器画面
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full" style={{ background: 'var(--bg-panel)' }}>
      {/* Header bar */}
      <div
        className="flex items-center gap-2 px-2 py-1 border-b flex-shrink-0"
        style={{ background: 'var(--bg-elevated)', borderColor: 'var(--border-strong)' }}
      >
        <CameraOutlined style={{ color: '#1677ff', fontSize: 12 }} />
        <span className="text-xs flex-1 truncate" style={{ color: 'var(--text-1)' }}>
          {browserState.title || '浏览器预览'}
        </span>
        <Tooltip title="刷新截图">
          <Button
            type="text"
            size="small"
            icon={<ReloadOutlined />}
            onClick={handleRefresh}
            loading={browserState.loading}
            style={{ color: 'var(--text-3)', fontSize: 10 }}
          />
        </Tooltip>
        <Tooltip title="关闭浏览器">
          <Button
            type="text"
            size="small"
            icon={<CloseOutlined />}
            onClick={handleClose}
            style={{ color: '#ff4d4f', fontSize: 10 }}
          />
        </Tooltip>
      </div>

      {/* URL bar */}
      {browserState.url && (
        <div
          className="flex items-center gap-1 px-2 py-0.5 border-b flex-shrink-0"
          style={{ background: 'var(--bg-hover)', borderColor: 'var(--border-strong)' }}
        >
          <LinkOutlined style={{ color: 'var(--text-4)', fontSize: 10 }} />
          <span className="text-xs truncate" style={{ color: 'var(--text-3)' }}>
            {browserState.url}
          </span>
        </div>
      )}

      {/* Screenshot display */}
      <div className="flex-1 overflow-auto flex items-center justify-center" style={{ background: 'var(--bg-app)' }}>
        {browserState.loading && !browserState.screenshot ? (
          <Spin size="small" />
        ) : browserState.screenshot ? (
          <img
            src={browserState.screenshot}
            alt="Browser screenshot"
            style={{
              maxWidth: '100%',
              maxHeight: '100%',
              objectFit: 'contain',
            }}
          />
        ) : browserState.error ? (
          <span className="text-xs" style={{ color: '#ff4d4f' }}>{browserState.error}</span>
        ) : null}
      </div>
    </div>
  );
};

export default BrowserPreview;
