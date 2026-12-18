import React, { useEffect, useMemo, useState } from 'react';
import { Modal, Button, Input, Select, Switch, message, Empty, Popconfirm, Spin, Tag, Tooltip } from 'antd';
import { ReloadOutlined, FolderOpenOutlined, DownloadOutlined, DeleteOutlined, SearchOutlined, CopyOutlined } from '@ant-design/icons';
import { resolveMirrorUrl, parsePackageSpecs } from '../../engines/executors/python-executor';

/**
 * Python 环境面板（不用拖组件就能管环境）：
 *   1. 解释器：自动探测 / py -3 / python / 自定义路径，能看到版本与真实路径；
 *   2. 已安装的包：搜索、刷新、卸载；
 *   3. 装包：包名或 requirements.txt + 国内镜像 + 升级/用户目录开关，输出原样贴出来；
 *   4. 自定义模块目录：丢 .py 进去，流程里直接 import。
 *
 * 所有真实动作都在主进程（electron/python-manager.ts），这里只经 electronAPI.python.* 调用。
 */
interface PythonEnvModalProps {
  open: boolean;
  onClose: () => void;
}

const MIRROR_OPTIONS = [
  { label: '清华镜像（国内快）', value: 'tsinghua' },
  { label: '阿里云镜像', value: 'aliyun' },
  { label: '腾讯云镜像', value: 'tencent' },
  { label: '中科大镜像', value: 'ustc' },
  { label: '官方源 pypi.org', value: 'official' },
  { label: '自定义（下面填地址）', value: 'custom' },
];

const INTERPRETER_OPTIONS = [
  { label: '自动探测', value: 'auto' },
  { label: 'py 启动器（py -3）', value: 'py' },
  { label: 'python 命令', value: 'python' },
  { label: '自定义路径', value: 'custom' },
];

const sectionStyle: React.CSSProperties = { background: 'var(--bg-elevated)', border: '1px solid var(--border-strong)', borderRadius: 6, padding: 12 };
const hintStyle: React.CSSProperties = { color: 'var(--text-4)', fontSize: 12, lineHeight: 1.8 };

const PythonEnvModal: React.FC<PythonEnvModalProps> = ({ open, onClose }) => {
  const api = (window as any).electronAPI?.python;

  const [interpreter, setInterpreter] = useState('auto');
  const [interpreterPath, setInterpreterPath] = useState('');
  const [env, setEnv] = useState<any>(null);
  const [envLoading, setEnvLoading] = useState(false);

  const [packages, setPackages] = useState<{ name: string; version: string }[]>([]);
  const [pkgLoading, setPkgLoading] = useState(false);
  const [pkgFilter, setPkgFilter] = useState('');
  const [removing, setRemoving] = useState('');

  const [installInput, setInstallInput] = useState('');
  const [mirror, setMirror] = useState('tsinghua');
  const [mirrorUrl, setMirrorUrl] = useState('');
  const [upgrade, setUpgrade] = useState(false);
  const [userSite, setUserSite] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installLog, setInstallLog] = useState('');

  const [modulesDir, setModulesDir] = useState('');

  const detect = async (mode = interpreter, customPath = interpreterPath, refresh = true) => {
    if (!api?.detect) return;
    setEnvLoading(true);
    try {
      const info = await api.detect({ interpreter: mode, interpreterPath: customPath, refresh });
      setEnv(info || null);
    } catch (err: any) {
      setEnv({ ok: false, error: String(err?.message || err) });
    } finally {
      setEnvLoading(false);
    }
  };

  const loadPackages = async (mode = interpreter, customPath = interpreterPath) => {
    if (!api?.listPackages) return;
    setPkgLoading(true);
    try {
      const res = await api.listPackages({ interpreter: mode, interpreterPath: customPath });
      const list = Array.isArray(res?.packages) ? res.packages : [];
      setPackages(list.map((p: any) => ({ name: String(p?.name || ''), version: String(p?.version || '') })).filter((p: any) => p.name));
      if (!res?.ok && res?.error) message.warning(String(res.error).slice(0, 120));
    } catch (err: any) {
      message.error(`读取已安装的包失败：${String(err?.message || err).slice(0, 120)}`);
    } finally {
      setPkgLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setInstallLog('');
    (async () => {
      await detect(interpreter, interpreterPath, true);
      try { setModulesDir(String((await api?.modulesDir?.())?.dir || '')); } catch { /* ignore */ }
      await loadPackages(interpreter, interpreterPath);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const filtered = useMemo(() => {
    const q = pkgFilter.trim().toLowerCase();
    if (!q) return packages;
    return packages.filter((p) => p.name.toLowerCase().includes(q));
  }, [packages, pkgFilter]);

  const handleSelectInterpreterFile = async () => {
    const picker = (window as any).electronAPI?.selectPath;
    if (!picker) { message.warning('需要在 Electron 桌面版里选文件'); return; }
    const res = await picker({ mode: 'openFile', title: '选择 python.exe' });
    const picked = res?.paths?.[0];
    if (picked) {
      setInterpreter('custom');
      setInterpreterPath(picked);
      await detect('custom', picked, true);
      await loadPackages('custom', picked);
    }
  };

  const handleInstall = async () => {
    // 与组件同一条解析规则：逗号/空格/换行拆成多个包，.txt 当成 requirements.txt
    // （别把整段文本当一个包名丢给 pip，那样 "requests,pandas" 会直接报 Invalid requirement）
    const specs = parsePackageSpecs(installInput);
    if (!specs.packages.length && !specs.requirements) { message.warning('请填要安装的包名，或 requirements.txt 的路径'); return; }
    if (!api?.pipInstall) { message.warning('安装 Python 包需要在 Electron 桌面版中运行'); return; }
    setInstalling(true);
    setInstallLog('正在安装，请稍等…\n');
    try {
      const res = await api.pipInstall({
        interpreter,
        interpreterPath,
        packages: specs.packages,
        requirements: specs.requirements,
        mirrorUrl: resolveMirrorUrl(mirror, mirrorUrl),
        upgrade,
        userSite,
        timeoutSec: 600,
      });
      const installed = Array.isArray(res?.installed) ? res.installed : [];
      setInstallLog(String(res?.output || res?.error || '（没有输出）'));
      if (res?.ok || res?.success) {
        message.success(installed.length ? `安装完成：${installed.join(', ')}` : 'pip 执行完成（可能已经装好了）');
      } else {
        message.error(`安装失败：${String(res?.error || '').slice(0, 120)}`);
      }
      await loadPackages();
    } catch (err: any) {
      const msg = String(err?.message || err);
      setInstallLog(msg);
      message.error(`安装失败：${msg.slice(0, 120)}`);
    } finally {
      setInstalling(false);
    }
  };

  const handleUninstall = async (name: string) => {
    if (!api?.pipUninstall) return;
    setRemoving(name);
    try {
      const res = await api.pipUninstall({ interpreter, interpreterPath, packages: [name] });
      if (res?.ok || res?.success) message.success(`已卸载 ${name}`);
      else message.error(`卸载失败：${String(res?.error || '').slice(0, 120)}`);
      await loadPackages();
    } catch (err: any) {
      message.error(`卸载失败：${String(err?.message || err).slice(0, 120)}`);
    } finally {
      setRemoving('');
    }
  };

  const handleOpenModulesDir = async () => {
    try {
      const res = await api?.openModulesDir?.();
      const dir = String(res?.dir || modulesDir || '');
      if (dir) setModulesDir(dir);
      if (res?.ok === false) message.warning(`无法打开目录：${String(res?.error || dir)}`);
    } catch (err: any) {
      message.error(`打开目录失败：${String(err?.message || err).slice(0, 120)}`);
    }
  };

  const handleCopyModulesDir = async () => {
    try {
      await navigator.clipboard.writeText(modulesDir);
      message.success('模块目录路径已复制');
    } catch {
      message.warning(modulesDir || '没有可复制的路径');
    }
  };

  const noDesktop = !api;

  return (
    <Modal
      title="🐍 Python 环境"
      open={open}
      onCancel={onClose}
      footer={null}
      width={760}
      styles={{ body: { maxHeight: '72vh', overflowY: 'auto' } }}
    >
      {noDesktop ? (
        <div style={hintStyle}>Python 环境管理需要在 Electron 桌面版中使用（npm run electron:dev 或打包后的 exe）。</div>
      ) : (
        <div className="flex flex-col gap-3">
          {/* 解释器 */}
          <div style={sectionStyle}>
            <div className="flex items-center gap-2 mb-2">
              <span className="text-sm" style={{ color: 'var(--text-1)' }}>解释器</span>
              {envLoading ? <Spin size="small" /> : env?.ok
                ? <Tag color="green">可用 · Python {env.version}</Tag>
                : <Tag color="red">不可用</Tag>}
              <div className="flex-1" />
              <Tooltip title="重新探测本机 Python">
                <Button size="small" icon={<ReloadOutlined />} loading={envLoading} onClick={() => { detect(interpreter, interpreterPath, true); loadPackages(interpreter, interpreterPath); }}>重新探测</Button>
              </Tooltip>
            </div>
            <div className="flex items-center gap-2">
              <Select size="small" style={{ width: 180 }} value={interpreter} options={INTERPRETER_OPTIONS}
                onChange={async (v) => { setInterpreter(v); await detect(v, interpreterPath, true); await loadPackages(v, interpreterPath); }} />
              <Input size="small" style={{ flex: 1 }} placeholder="自定义解释器路径（python.exe）" value={interpreterPath}
                disabled={interpreter !== 'custom'} onChange={(e) => setInterpreterPath(e.target.value)}
                onBlur={async () => { if (interpreter === 'custom') { await detect('custom', interpreterPath, true); await loadPackages('custom', interpreterPath); } }} />
              <Button size="small" onClick={handleSelectInterpreterFile}>选择…</Button>
            </div>
            <div className="mt-2" style={hintStyle}>
              {env?.ok
                ? <>真实解释器：{env.realPath || env.exePath || '-'}（启动方式：{env.label || '-'}）</>
                : <>未找到可用的 Python：{String(env?.error || '可点「重新探测」，或指定 python.exe 的完整路径')}。装包/运行都会用这里的解释器。</>}
            </div>
          </div>

          {/* 自定义模块目录 */}
          <div style={sectionStyle}>
            <div className="text-sm mb-1" style={{ color: 'var(--text-1)' }}>自定义模块目录</div>
            <div className="flex items-center gap-2">
              <Input size="small" readOnly value={modulesDir} placeholder="（未获取到）" />
              <Button size="small" icon={<FolderOpenOutlined />} onClick={handleOpenModulesDir}>打开</Button>
              <Button size="small" icon={<CopyOutlined />} onClick={handleCopyModulesDir}>复制路径</Button>
            </div>
            <div className="mt-2" style={hintStyle}>
              把 <code>mylib.py</code> 丢进这个目录，任何 Python 组件里都能直接 <code>import mylib</code> —— 不用配 sys.path，也不用动 PATH。
            </div>
          </div>

          {/* 已安装的包 */}
          <div style={sectionStyle}>
            <div className="flex items-center gap-2 mb-2">
              <span className="text-sm" style={{ color: 'var(--text-1)' }}>已安装的包（{packages.length}）</span>
              <div className="flex-1" />
              <Input size="small" style={{ width: 180 }} prefix={<SearchOutlined style={{ color: 'var(--text-4)' }} />} placeholder="搜索包名"
                value={pkgFilter} onChange={(e) => setPkgFilter(e.target.value)} />
              <Button size="small" icon={<ReloadOutlined />} loading={pkgLoading} onClick={() => loadPackages()}>刷新</Button>
            </div>
            <div style={{ maxHeight: 200, overflowY: 'auto', background: 'var(--bg-panel)', borderRadius: 4, border: '1px solid var(--border-strong)' }}>
              {pkgLoading && !packages.length ? (
                <div className="p-3 text-center"><Spin size="small" /></div>
              ) : !filtered.length ? (
                <div className="p-3"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<span style={{ color: 'var(--text-3)', fontSize: 12 }}>{packages.length ? '没有匹配的包' : '（没读到包列表，点「刷新」再试）'}</span>} /></div>
              ) : (
                filtered.map((p) => (
                  <div key={p.name} className="flex items-center gap-2 px-3 py-1" style={{ borderBottom: '1px solid var(--bg-sunken)' }}>
                    <span className="text-xs" style={{ color: 'var(--text-1)', flex: 1 }}>{p.name}</span>
                    <span className="text-xs" style={{ color: 'var(--text-3)' }}>{p.version}</span>
                    <Popconfirm title={`卸载 ${p.name}？`} okText="卸载" cancelText="取消" onConfirm={() => handleUninstall(p.name)}>
                      <Button size="small" type="text" danger icon={<DeleteOutlined />} loading={removing === p.name} />
                    </Popconfirm>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* 装包 */}
          <div style={sectionStyle}>
            <div className="text-sm mb-2" style={{ color: 'var(--text-1)' }}>安装新包</div>
            <Input.TextArea rows={2} placeholder="requests,pandas 或一行一个；也可直接写 requirements.txt 的完整路径（路径含空格时用引号括起来）"
              value={installInput} onChange={(e) => setInstallInput(e.target.value)} />
            <div className="flex items-center gap-2 mt-2 flex-wrap">
              <Select size="small" style={{ width: 170 }} value={mirror} options={MIRROR_OPTIONS} onChange={setMirror} />
              {mirror === 'custom' && (
                <Input size="small" style={{ width: 260 }} placeholder="https://pypi.example.com/simple"
                  value={mirrorUrl} onChange={(e) => setMirrorUrl(e.target.value)} />
              )}
              <span className="text-xs" style={{ color: 'var(--text-3)' }}>升级到最新版</span>
              <Switch size="small" checked={upgrade} onChange={setUpgrade} />
              <span className="text-xs" style={{ color: 'var(--text-3)' }}>装到用户目录</span>
              <Switch size="small" checked={userSite} onChange={setUserSite} />
              <div className="flex-1" />
              <Button size="small" type="primary" icon={<DownloadOutlined />} loading={installing} onClick={handleInstall}>
                {installing ? '正在安装…' : '安装'}
              </Button>
            </div>
            {installLog && (
              <pre className="mt-2 text-xs" style={{ maxHeight: 160, overflow: 'auto', background: 'var(--bg-panel)', color: 'var(--text-2)', padding: 8, borderRadius: 4, border: '1px solid var(--border-strong)', whiteSpace: 'pre-wrap', marginBottom: 0 }}>{installLog}</pre>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
};

export default PythonEnvModal;
