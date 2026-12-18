import React, { useEffect, useState } from 'react';
import { Modal, Button, Select, Input, Tag, List, message, Spin, Empty, Tooltip } from 'antd';
import { AimOutlined, SaveOutlined, DeleteOutlined, LinkOutlined } from '@ant-design/icons';
import { useWorkflowStore } from '../../store/workflow-store';
import { RpaElement } from '../../types';
import { generateId } from '../../utils/id-generator';

interface PickCandidate {
  selector: string;
  type: 'css' | 'xpath';
  matchCount?: number;
  label?: string;
  confidence?: number;
}

interface PickResult {
  tag: string;
  id: string;
  name: string;
  classes: string[];
  text: string;
  attrs: Record<string, string>;
  pageUrl: string;
  best: PickCandidate | null;
  candidates: PickCandidate[];
  /** 相似元素组定位器（一个选择器匹配整组同类元素，拾取列表项时才有） */
  group?: PickCandidate | null;
  similarGroup?: number;
  source?: string;
}

export interface PickedElementRef {
  id: string;
  name: string;
}

interface ElementPickerModalProps {
  open: boolean;
  onClose: () => void;
  /**
   * 填入属性字段（selector, selectorType）。
   * 第三个参数是刚保存/从元素库选中的元素对象 —— 有它就说明应该存成
   * **元素对象引用**（elementId）而不是抄一份选择器文本。
   */
  onFill: (selector: string, selectorType: string, element?: PickedElementRef) => void;
  /** 传了就进入「更新已有元素」模式：保存时不新建，而是重拾更新这个元素对象 */
  targetElement?: RpaElement | null;
}

const selectorTypeLabel: Record<string, string> = {
  css: 'CSS',
  xpath: 'XPath',
  text: '文本',
};

const ElementPickerModal: React.FC<ElementPickerModalProps> = ({ open, onClose, onFill, targetElement }) => {
  const elements = useWorkflowStore(s => s.elements);
  const addElement = useWorkflowStore(s => s.addElement);
  const updateElement = useWorkflowStore(s => s.updateElement);
  const removeElement = useWorkflowStore(s => s.removeElement);

  const [pages, setPages] = useState<{ id: string; url: string; title: string; kind?: string; active?: boolean }[]>([]);
  const [pageId, setPageId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [result, setResult] = useState<PickResult | null>(null);
  const [elementName, setElementName] = useState('');
  const [selectedCandidateIdx, setSelectedCandidateIdx] = useState(0);
  const [urlInput, setUrlInput] = useState('');
  const [opening, setOpening] = useState(false);
  const [extensionHint, setExtensionHint] = useState(false);
  const [extBusy, setExtBusy] = useState(false);
  const [extStatus, setExtStatus] = useState<{ connected: boolean; clients: any[]; browsers?: Record<string, string>; profiles?: Record<string, string> } | null>(null);
  /** 选中「相似元素组」而不是单个元素（元素对象会带上 similar 标记，供「第几个」使用） */
  const [groupMode, setGroupMode] = useState(false);

  const electronAPI = (window as any).electronAPI;
  const electronOk = !!electronAPI?.browser?.startPick;

  const applyPickResult = (el: PickResult) => {
    setResult(el);
    setGroupMode(false);
    setSelectedCandidateIdx(
      el.best ? Math.max(0, el.candidates.findIndex(c => c.selector === el.best!.selector)) : 0,
    );
    const shortText = el.text ? el.text.substring(0, 12) : '';
    if (!targetElement) setElementName(`${el.tag}${el.id ? '#' + el.id : ''}${shortText ? ' ' + shortText : ''}`);
  };

  /** 插件是否已连上（决定「在浏览器中拾取」能不能用） */
  const refreshExtStatus = async () => {
    if (!electronAPI?.getExtensionStatus) return;
    try { setExtStatus(await electronAPI.getExtensionStatus()); } catch { /* ignore */ }
  };

  const refreshPages = async (keepSelection = true) => {
    if (!electronAPI?.browser?.getPages) return;
    try {
      const list: any[] = (await electronAPI.browser.getPages()) || [];
      // 活动页排最前（后端已排序），双保险再排一次
      list.sort((a: any, b: any) => (b.active ? 1 : 0) - (a.active ? 1 : 0));
      setPages(list);
      // 兜底：仅当当前选中页为空或已不在列表中时才自动切换；优先活动页
      setPageId(prev => {
        if (keepSelection && prev && list.some((p: any) => p.id === prev)) return prev;
        const active = list.find((p: any) => p.active);
        return (active || list[0])?.id || null;
      });
    } catch { /* ignore */ }
  };

  useEffect(() => {
    if (open) {
      refreshPages(true);
      refreshExtStatus();
      const statusTimer = setInterval(refreshExtStatus, 5000);
      // 页面新开/关闭时实时刷新列表
      const offOpened = electronAPI?.browser?.onPageOpened?.(() => { refreshPages(true); });
      const offClosed = electronAPI?.browser?.onPageClosed?.(() => { refreshPages(true); });
      // 浏览器插件拾取结果自动接收（并切换到插件拾取所在的那个「网页对象」）
      const offExt = electronAPI?.onExtensionPick?.((info: any) => {
        if (info?.pageId) setPageId(info.pageId);
        refreshPages(true);
        if (info?.best) {
          // 目标页面没找到、改用当前标签时，把真实来源说清楚（结果不得冒充目标页）
          if (info.hintMissed) {
            message.warning(`没找到目标页面 ${info.hintMissed}：此元素取自 ${info.pageUrl || '浏览器当前页'}`, 10);
          }
          applyPickResult(info);
          setExtensionHint(false);
        }
      });
      // 主进程切换了当前网页对象（例如在真实浏览器里点了别的标签页）
      const offActive = electronAPI?.browser?.onActiveChanged?.((data: any) => {
        if (data?.pageId) setPageId((prev) => (prev === data.pageId ? prev : data.pageId));
      });
      return () => { clearInterval(statusTimer); offOpened?.(); offClosed?.(); offExt?.(); offActive?.(); };
    }
    setResult(null);
    setPicking(false);
    setSelectedCandidateIdx(0);
    setUrlInput('');
    setElementName(targetElement?.name || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // 从弹窗内直接打开网页（影刀式：拾取前先有可拾取的页面）
  const handleOpenUrl = async () => {
    let url = urlInput.trim();
    if (!url) { message.warning('请输入网址'); return; }
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    setOpening(true);
    try {
      const res = await electronAPI.browser.open(url);
      setUrlInput('');
      if (res?.pageId) setPageId(res.pageId);
      await refreshPages(true);
      message.success(`已打开: ${res?.title || url}`);
    } catch (err: any) {
      message.error(`打开失败: ${err.message}`);
    } finally {
      setOpening(false);
    }
  };

  /**
   * 桌面版发起、插件在浏览器里拾取（影刀式：不用去点浏览器上的插件图标）。
   * 零点击：插件没连上（常见的「已装入系统 Chrome/Edge 但没在扩展页点启用」）时，
   * 自动改走随应用分发的 Chromium —— 插件随启动加载，不需要安装、不需要点任何确认。
   */
  const handleExtensionPick = async () => {
    if (!electronAPI?.pickReady) {
      message.warning(electronAPI?.startExtensionPick ? '当前版本请重新打包桌面版' : '需要在 Electron 桌面版中使用');
      return;
    }
    const current = pages.find(p => p.id === pageId);
    setExtBusy(true);
    setResult(null);
    try {
      const res = await electronAPI.pickReady(current?.url);
      setExtBusy(false);
      if (res?.ok) {
        const inManaged = res.mode === 'managed-browser';
        const actual = res?.data?.url || res?.data?.pageUrl || '';
        if (res?.data?.hintMissed) {
          // 桌面版指定的目标页面没打开：插件已在最接近的标签上开始拾取，如实告知，不得当成目标页
          message.warning(`没找到目标页面 ${res.data.hintMissed}，已改在 ${actual || '浏览器当前页面'} 上拾取（Esc 取消）`, 10);
        } else if (inManaged) {
          message.info('插件没连上，已自动启动「免启用」拾取浏览器：在刚打开的窗口里单击目标元素即可（Esc 取消）', 8);
        } else {
          message.info('已在浏览器中开启拾取：切到浏览器，鼠标移到目标元素上单击（Esc 取消）');
        }
        if (inManaged) refreshPages(true);
      } else if (res?.startPageOpened) {
        // 浏览器打开的是「使用说明页」（没指定目标网页）：先让用户打开目标网页，再回来点一次
        message.info(res?.error || '拾取浏览器已打开（使用说明页）：请先在浏览器里打开要操作的网页，再点一次「浏览器插件拾取」', 10);
        refreshPages(true);
      } else {
        message.warning(res?.error || '插件拾取启动失败', 8);
        refreshExtStatus();
      }
    } catch (err: any) {
      setExtBusy(false);
      message.error(`插件拾取失败: ${err.message}`);
    }
  };

  const handlePick = async () => {
    if (!electronOk) {
      message.warning('元素拾取需要 Electron 桌面版：请运行 npm run electron:dev');
      return;
    }
    if (!pageId) {
      message.warning('请先打开一个网页（输入网址打开，或运行"打开网页"节点）');
      return;
    }
    setPicking(true);
    setResult(null);
    try {
      const res = await electronAPI.browser.startPick(pageId);
      setPicking(false);
      if (res?.success && res.element) {
        const el: PickResult = res.element;
        setResult(el);
        setSelectedCandidateIdx(
          el.best ? Math.max(0, el.candidates.findIndex(c => c.selector === el.best!.selector)) : 0,
        );
        const shortText = el.text ? el.text.substring(0, 12) : '';
        setElementName(`${el.tag}${el.id ? '#' + el.id : ''}${shortText ? ' ' + shortText : ''}`);
      } else if (res?.error) {
        // 注入失败 / 页面已失效：说出真实原因，不能笼统说「已取消」（否则用户只能反复点）
        message.error(`拾取没能开始：${res.error}`, 8);
        refreshPages(true);
      } else {
        message.info('拾取已取消（按 Esc / 超时 / 页面跳转）');
        refreshPages(true);
      }
    } catch (err: any) {
      setPicking(false);
      message.error(`拾取失败: ${err.message}`);
    }
  };

  const chosenCandidate: PickCandidate | null = result
    ? (groupMode && result.group ? result.group : (result.candidates[selectedCandidateIdx] || result.best))
    : null;
  // 真的选了「相似元素组」，而且页面确实给出了组选择器：只有这时才敢给元素对象打组标记
  // （否则对象会带着「组」标记却指向单个元素，组件的「取第几个」就会莫明找不到元素）
  const isGroup = groupMode && !!result?.group;

  // 插件连上的是哪个浏览器：应用自己启动的「免启用拾取浏览器」不能被说成「你自己的浏览器」
  const extClients = (extStatus?.clients || []) as any[];
  const extClientNames = extClients
    .map((c) => (c.managed ? '免启用拾取浏览器' : (c.browser === 'edge' ? 'Edge' : 'Chrome')))
    .join(' / ');
  const extAllManaged = extClients.length > 0 && extClients.every((c) => c.managed);

  /** 重拾更新已有元素（元素对象）：改一次，引用它的所有组件同时生效 */
  const applyToElement = (el: RpaElement) => {
    if (!result || !chosenCandidate) return;
    updateElement(el.id, {
      selector: chosenCandidate.selector,
      selectorType: chosenCandidate.type,
      candidates: result.candidates,
      tag: result.tag,
      text: result.text,
      pageUrl: result.pageUrl,
      // 重拾成相似元素组（或改回单个）时，对象上的组标记要跟着变，否则「第几个」会失效/误用
      similar: isGroup,
      similarCount: isGroup ? (result.group?.matchCount || 0) : undefined,
      updatedAt: new Date().toISOString(),
    });
    message.success(isGroup
      ? `已更新相似元素组「${el.name}」（匹配 ${result.group?.matchCount || 0} 个）：引用它的组件同时生效`
      : `已更新元素对象「${el.name}」：所有引用它的组件都会用新的选择器`);
    onFill(chosenCandidate.selector, chosenCandidate.type, { id: el.id, name: el.name });
    onClose();
  };

  const handleSaveAndFill = () => {
    if (!result || !chosenCandidate) return;
    // 更新模式：只重拾更新那个元素对象，不新建
    if (targetElement) { applyToElement(targetElement); return; }
    const typed = elementName.trim();
    // 影刀式：拾取即入库（自动命名 button#login-btn 登录），保证组件引用的是元素对象而不是一份选择器副本
    const autoName = `${result.tag}${result.id ? '#' + result.id : ''}${result.text ? ' ' + result.text.substring(0, 12) : ''}`.trim() || '元素';
    let name = typed || autoName;
    if (elements.some(e => e.name === name)) {
      let n = 2;
      while (elements.some(e => e.name === `${name}_${n}`)) n++;
      name = `${name}_${n}`;
    }
    const el: RpaElement = {
      id: generateId(),
      name,
      selector: chosenCandidate.selector,
      selectorType: chosenCandidate.type,
      candidates: result.candidates,
      tag: result.tag,
      text: result.text,
      pageUrl: result.pageUrl,
      similar: isGroup,
      similarCount: isGroup ? (result.group?.matchCount || 0) : undefined,
      createdAt: new Date().toISOString(),
    };
    addElement(el);
    message.success(isGroup
      ? `已保存相似元素组「${name}」（匹配 ${el.similarCount} 个）：组件里用「取第几个」逐个操作`
      : `已保存元素对象「${name}」到元素库（组件按引用使用它）`);
    onFill(el.selector, el.selectorType, { id: el.id, name: el.name });
    onClose();
  };

  const handleJustFill = () => {
    if (!result || !chosenCandidate) return;
    onFill(chosenCandidate.selector, chosenCandidate.type);
    onClose();
  };

  const handleFillFromLibrary = (el: RpaElement) => {
    // 传 id：组件存的是元素对象引用，以后重拾一次全局生效
    onFill(el.selector, el.selectorType, { id: el.id, name: el.name });
    onClose();
  };

  return (
    <Modal
      title={<span style={{ color: 'var(--text-1)' }}>🎯 元素拾取与元素库</span>}
      open={open}
      onCancel={onClose}
      footer={null}
      width={620}
      styles={{ body: { maxHeight: '65vh', overflowY: 'auto' } }}
    >
      {/* 非 Electron 环境提示 */}
      {!electronOk && (
        <div className="mb-3 p-2 text-xs" style={{ background: 'color-mix(in srgb, var(--warn) 12%, var(--bg-panel))', border: '1px solid color-mix(in srgb, var(--warn) 55%, transparent)', borderRadius: 6, color: 'var(--warn-text)' }}>
          元素拾取需要在 <b>Electron 桌面版</b>中运行：关闭当前浏览器模式，执行 <code>npm run electron:dev</code> 启动桌面版后再拾取。下方元素库仍可查看。
        </div>
      )}

      {/* 页面选择 */}
      <div className="mb-3">
        <div className="text-xs mb-1" style={{ color: 'var(--text-3)' }}>
          目标页面（可输入网址直接打开，或运行"打开网页"节点后自动列出）
        </div>
        <div className="flex gap-2">
          <Select
            size="small"
            style={{ flex: 1 }}
            value={pageId ?? undefined}
            onChange={(v: any) => setPageId(v ?? null)}
            disabled={picking || !electronOk}
            placeholder={electronOk ? '选择页面' : '需要 Electron 桌面版'}
            options={pages.map(p => ({ label: `${p.title || p.url}（${p.kind === 'edge' ? 'Edge' : p.kind === 'chrome' ? 'Chrome' : '内置'}）`, value: p.id }))}
            notFoundContent={<span style={{ color: 'var(--text-4)' }}>{electronOk ? '暂无打开的页面，可在下方输入网址打开' : '需要 Electron 桌面版'}</span>}
          />
          <Button size="small" type="primary" icon={<AimOutlined />} loading={picking} disabled={!electronOk} onClick={handlePick}>
            {picking ? '拾取中...' : '桌内拾取'}
          </Button>
            <Tooltip title="由桌面版发起：插件已启用时直接在你自己的浏览器里拾取；没连上就自动开一个免启用拾取浏览器（插件随启动加载，无需安装和确认）">
              <Button size="small" icon={<AimOutlined />} loading={extBusy} disabled={!electronOk} onClick={handleExtensionPick}>
                浏览器插件拾取
              </Button>
            </Tooltip>
        </div>
        {electronOk && (
            <div className="text-xs mt-1" style={{ color: extStatus?.connected ? '#52c41a' : '#faad14' }}>
              {extStatus?.connected
                ? `🧩 插件已连接${extClientNames ? `（${extClientNames}）` : ''}：可直接用「浏览器插件拾取」${extAllManaged ? '（拾取发生在应用启动的拾取浏览器里）' : '在你自己的浏览器里拾取'}`
                : '🧩 插件未连接：点「浏览器插件拾取」会自动启动免启用拾取浏览器（插件随启动加载，无需安装、无需点确认）；想在你自己的浏览器里拾取，则用主页「插件 ▾ → 检测安装状态」按提示点一次「启用」'}
            </div>
        )}
        {electronOk && (
          <div className="flex gap-2 mt-2">
            <Input
              size="small"
              placeholder="输入网址直接打开页面，如 www.example.com"
              value={urlInput}
              onChange={e => setUrlInput(e.target.value)}
              onPressEnter={handleOpenUrl}
              disabled={picking || opening}
              style={{ flex: 1, background: 'var(--bg-hover)', borderColor: 'var(--text-4)', color: 'var(--text-1)' }}
            />
            <Button size="small" loading={opening} disabled={picking} onClick={handleOpenUrl}>
              打开页面
            </Button>
          </div>
        )}
          <div className="text-xs mt-2" style={{ color: 'var(--text-4)' }}>
            💡 <b>想立刻能用</b>：直接点「浏览器插件拾取」── 插件没连上时会自动启动一个
            「免启用拾取浏览器」（随应用分发的 Chromium，插件随启动自动加载，不用安装、不用点任何确认，
            右上角有蓝色靶心图标；当前页面也会一并带过去）。<b>没选页面时</b>会先打开使用说明页，
            在里面输入网址或点示例页打开目标页面后，再点一次「浏览器插件拾取」即可。
            <br />
            💡 <b>想用自己的浏览器（带登录态）</b>：主页「插件 ▾ → 一键安装插件」→ 完全退出浏览器后重开 →
            扩展页里点一次「启用」（Chromium 对非商店扩展的安全确认，只能手动点，影刀也一样）。
            也可以用「拾取 Edge / Chrome」启动一个可被流程接管的独立配置浏览器。
          </div>
        {picking && (
          <div className="text-xs mt-1" style={{ color: '#faad14' }}>
            已注入拾取器：鼠标移到目标元素上会高亮，单击即拾取，Esc 取消（120 秒超时）
          </div>
        )}
      </div>

      {/* 拾取结果 */}
      {picking && <div className="text-center py-4"><Spin tip="等待在页面中点击元素..." /></div>}

      {!picking && result && (
        <div className="mb-3 p-2" style={{ background: 'var(--bg-sunken)', borderRadius: 4, border: '1px solid var(--border-strong)' }}>
          <div className="flex items-center gap-2 mb-2 flex-wrap">
            <Tag color="blue">{result.tag}</Tag>
            {result.id && <Tag>{`#${result.id}`}</Tag>}
            {result.text && <Tag style={{ color: 'var(--text-3)' }}>"{result.text.substring(0, 20)}"</Tag>}
            {!!result.similarGroup && result.similarGroup > 1 && (
              <Tooltip title="父容器下存在多个同类型元素，该定位器策略适合做列表提取">
                <Tag color="orange">检测到 {result.similarGroup} 个相似元素</Tag>
              </Tooltip>
            )}
            {result.source === 'extension' && <Tag color="green">来自浏览器插件</Tag>}
          </div>
          {targetElement && (
            <div className="text-xs mb-1" style={{ color: '#52c41a' }}>
              🔄 正在更新元素对象「{targetElement.name}」：保存后所有引用它的组件都会用新选择器
            </div>
          )}
          {/* 相似元素组（影刀式列表）：拾到了同组兄弟才能给出，一个选择器匹配整组 */}
          {result.group && (
            <div className="mb-2 p-2" style={{ background: groupMode ? '#1677ff22' : 'var(--bg-elevated)', border: `1px solid ${groupMode ? '#1677ff' : 'var(--border-strong)'}`, borderRadius: 4 }}>
              <div className="flex items-center gap-2 flex-wrap">
                <Tag color="purple">相似元素组 · 匹配 {result.group.matchCount} 个</Tag>
                <span style={{ fontFamily: 'monospace', fontSize: 11, color: 'var(--text-1)', wordBreak: 'break-all' }}>{result.group.selector}</span>
              </div>
              <div className="flex items-center gap-2 mt-1">
                <Button
                  size="small"
                  type={groupMode ? 'primary' : 'default'}
                  onClick={() => setGroupMode(true)}
                >
                  {groupMode ? '✓ 已选：相似元素组' : '存为相似元素组（可循环）'}
                </Button>
                <span className="text-xs" style={{ color: 'var(--text-3)' }}>
                  {'保存后组件里的「取第几个」可写 {{i}} 逐个操作（留空默认第 1 个）'}
                </span>
              </div>
            </div>
          )}
          <div className="text-xs mb-1" style={{ color: 'var(--text-3)' }}>候选定位器（按稳定性排序，matchCount=1 表示页面唯一）</div>
          <List
            size="small"
            dataSource={result.candidates}
            style={{ maxHeight: 160, overflowY: 'auto', background: 'var(--bg-elevated)', borderRadius: 4 }}
            renderItem={(c, idx) => (
              <List.Item
                onClick={() => { setSelectedCandidateIdx(idx); setGroupMode(false); }}
                style={{
                  cursor: 'pointer', padding: '4px 8px',
                  background: !groupMode && idx === selectedCandidateIdx ? '#1677ff22' : 'transparent',
                  border: !groupMode && idx === selectedCandidateIdx ? '1px solid #1677ff' : '1px solid transparent',
                  borderRadius: 3,
                }}
              >
                <div style={{ width: '100%' }}>
                  <div style={{ fontFamily: 'monospace', fontSize: 11, color: 'var(--text-1)', wordBreak: 'break-all' }}>
                    {c.selector}
                  </div>
                  <div style={{ fontSize: 10, color: 'var(--text-3)' }}>
                    {c.label ? c.label + ' · ' : ''}{selectorTypeLabel[c.type]} · 匹配 {c.matchCount ?? '?'} 处
                    {c.matchCount === 1 && <span style={{ color: '#52c41a' }}> ✓ 唯一</span>}
                  </div>
                </div>
              </List.Item>
            )}
          />
          {/* 保存动作吸底：候选/相似元素组多了以后，按钮不会掉到弹窗可视区之外 */}
          <div
            className="flex items-center gap-2 mt-2 pt-2"
            style={{ position: 'sticky', bottom: 0, background: 'var(--bg-sunken)', borderTop: '1px solid var(--border-strong)' }}
          >
            <Input
              size="small"
              placeholder="元素名称（保存到元素库）"
              value={elementName}
              disabled={!!targetElement}
              onChange={e => setElementName(e.target.value)}
              style={{ flex: 1, background: 'var(--bg-hover)', borderColor: 'var(--text-4)', color: 'var(--text-1)' }}
            />
            <Tooltip title={targetElement ? `重拾并更新元素对象「${targetElement.name}」（引用它的组件同时生效）` : '保存为元素对象并让本组件引用它'}>
              <Button size="small" icon={<SaveOutlined />} onClick={handleSaveAndFill} style={{ color: '#52c41a' }} />
            </Tooltip>
            <Tooltip title="仅填入选择器">
              <Button size="small" type="primary" onClick={handleJustFill}>填入</Button>
            </Tooltip>
          </div>
        </div>
      )}

      {/* 元素库 */}
      <div>
        <div className="text-xs mb-1 flex items-center gap-1" style={{ color: 'var(--text-3)' }}>
          <LinkOutlined /> 元素库（{elements.length}）— 点击条目让本组件引用该元素对象（{targetElement ? `当前正在更新「${targetElement.name}」` : '重拾一次，所有引用它的组件同步生效'}）
        </div>
        {elements.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<span style={{ color: 'var(--text-4)', fontSize: 12 }}>暂无元素，先拾取一个</span>} />
        ) : (
          <List
            size="small"
            dataSource={elements}
            style={{ maxHeight: 180, overflowY: 'auto', background: 'var(--bg-elevated)', borderRadius: 4 }}
            renderItem={(el) => (
              <List.Item
                style={{ cursor: 'pointer', padding: '4px 8px' }}
                onClick={() => handleFillFromLibrary(el)}
                actions={[
                  <Button
                    key="del"
                    type="text"
                    size="small"
                    icon={<DeleteOutlined />}
                    style={{ color: '#ff4d4f' }}
                    onClick={(e) => { e.stopPropagation(); removeElement(el.id); }}
                  />,
                ]}
              >
                <div>
                  <div style={{ fontSize: 12, color: 'var(--text-1)' }}>
                    {el.name}{' '}
                    <Tag style={{ fontSize: 10 }}>{selectorTypeLabel[el.selectorType] || el.selectorType}</Tag>
                    {el.similar && <Tag color="purple" style={{ fontSize: 10 }}>相似元素组 {el.similarCount ? `· ${el.similarCount} 个` : ''}</Tag>}
                  </div>
                  <div style={{ fontFamily: 'monospace', fontSize: 10, color: 'var(--text-3)', wordBreak: 'break-all' }}>{el.selector}</div>
                </div>
              </List.Item>
            )}
          />
        )}
      </div>
    </Modal>
  );
};

export default ElementPickerModal;
