// 真机验证（打包版 exe，全走真实界面与真实 IPC，先清干净再跑）。用法：
//   node scripts/e2e-element-object.cjs
// 覆盖打包版路径：FREE_RPA_EXE="C:/path/to/Free-RPA.exe" node scripts/e2e-element-object.cjs
//   A. 组件面板能找到「获取网页对象」「获取元素对象」
//   B. 拖 4 个组件上台，等标签渲染出来
//   C. 属性面板「元素对象」控件：真拾取 → 保存进元素库 → 节点变为元素库引用；用「更新」弹窗核对元素库数量
//   D. 「点击元素」用元素库下拉框选**固定元素对象**（影刀式主路径）；
//      「提取网页数据」用 {{el}}（元素对象变量传递路径）；跑整条流程并在真实页面上核对点击
const net = require('net');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

// 统一入口：FREE_RPA_EXE 指定 → 用它；否则挑「仓库构建 / D 盘部署」里更新的那份（见 e2e-common.cjs）
const EXE = require('./e2e-common.cjs').resolveExe();
const PORT = 9421;

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) { passed++; console.log(`  ✓ ${name}${detail ? ' | ' + detail : ''}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' | ' + detail : ''}`); }
  return !!ok;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => {
  const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
});
const portBusy = (p) => new Promise((res) => { const s = net.connect({ port: p, host: '127.0.0.1' }); s.once('connect', () => { s.destroy(); res(true); }); s.once('error', () => res(false)); });
const getJson = (url, t = 2500) => new Promise((resolve, reject) => {
  const req = http.get(url, { timeout: t }, (r) => { let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } }); });
  req.on('timeout', () => req.destroy(new Error('timeout'))); req.on('error', reject);
});
async function waitFor(fn, ms, step = 400) {
  const end = Date.now() + ms; let last = null;
  while (Date.now() < end) { last = await fn(); if (last) return last; await sleep(step); }
  return last;
}
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let seq = 0; const pending = new Map();
  const ready = new Promise((res, rej) => { ws.onopen = () => res(); ws.onerror = () => rej(new Error('ws error')); });
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params) => new Promise((resolve) => { const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
  return { send, ready, close: () => { try { ws.close(); } catch { /* ignore */ } } };
}
async function js(page, expression, awaitPromise = true) {
  const r = await page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
  if (r?.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
  return r?.result?.result?.value;
}
async function mouseClick(page, x, y) {
  // 先真的移过去：下拉/弹层会吃掉「没经过 hover 的瞬时点击」
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}
async function pressEscape(page) {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
}
// CDP 的拖拽在本应用里收不到 drop（实测）；这里派发真实 DragEvent + DataTransfer，走的仍是应用自己的 onDragStart/onDrop
async function dragTo(page, paletteLabel, payload) {
  return await js(page, `(() => {
    const item = Array.from(document.querySelectorAll('[draggable="true"]')).find(el => (el.textContent || '').includes(${JSON.stringify(paletteLabel)}));
    const pane = document.querySelector('.react-flow__pane');
    if (!item || !pane) return { err: 'element missing', item: !!item, pane: !!pane };
    const dt = new DataTransfer();
    dt.setData('application/rpa-activity', JSON.stringify(${JSON.stringify(payload)}));
    const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    fire(item, 'dragstart'); fire(pane, 'dragenter'); fire(pane, 'dragover'); fire(pane, 'drop'); fire(item, 'dragend');
    return { ok: true };
  })()`);
}
// 流程运行时「获取网页对象」会再用该网址打开一个页面（可能多开一个标签），
// 所以要跨所有同 URL 的 target 看真实点击计数，不能只看最初拾取用的那个标签
// 列表项点击计数（跨标签汇总）：验证「相似元素组取第 N 个」真的点到了那一项
async function itemCounts(webPort, reset = false) {
  let list = [];
  try { list = await getJson(`http://127.0.0.1:${PORT}/json/list`); } catch { return []; }
  const targets = list.filter((t) => t.type === 'page' && (t.url || '').includes(`127.0.0.1:${webPort}`));
  const out = [];
  for (const tg of targets) {
    const p = cdp(tg.webSocketDebuggerUrl);
    try {
      await p.ready; await p.send('Runtime.enable');
      const v = await js(p, reset ? `window.__item = [0,0,0]; [0,0,0]` : `window.__item || [0,0,0]`, false);
      if (Array.isArray(v)) out.push(...v.map((n, i) => ({ src: tg.url, i: i + 1, clicks: Number(n) || 0 })));
    } catch { /* 该 target 可能已关闭 */ }
    p.close();
  }
  return out;
}
async function clickCounts(webPort, reset = false) {
  let list = [];
  try { list = await getJson(`http://127.0.0.1:${PORT}/json/list`); } catch { return []; }
  const targets = list.filter((t) => t.type === 'page' && (t.url || '').includes(`127.0.0.1:${webPort}`));
  const out = [];
  for (const tg of targets) {
    const p = cdp(tg.webSocketDebuggerUrl);
    try {
      await p.ready; await p.send('Runtime.enable');
      const v = await js(p, reset ? `window.__clicks = 0; 0` : `window.__clicks || 0`, false);
      out.push({ url: tg.url, clicks: typeof v === 'number' ? v : 0 });
    } catch { /* 该 target 可能已关闭 */ }
    p.close();
  }
  return out;
}

// AntD 关闭弹窗后 DOM 还在（只是 display:none），所以所有弹窗判断只认「可见的那个」
//
// 注意：不能用 offsetParent 判可见 —— .ant-modal-wrap 是 position:fixed，offsetParent 永远是 null
// （真机上踩到过：弹窗明明开着却被判成不在，脚本误报失败）。改用真实几何 + 计算样式。
const MODAL_VIS = `(w => {
  const cs = getComputedStyle(w);
  if (cs.display === 'none' || cs.visibility === 'hidden' || w.style.display === 'none') return false;
  const m = w.querySelector('.ant-modal');
  if (!m) return false;
  const mc = getComputedStyle(m);
  if (mc.display === 'none' || mc.visibility === 'hidden') return false;
  const r = m.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
})`;
const pickerVisible = (page) => js(page, `(() => {
  const wraps = Array.from(document.querySelectorAll('.ant-modal-wrap'));
  return wraps.some(${MODAL_VIS});
})()`);
/** 可见弹窗的文本（弹窗关着时返回空串，不会读到上一次的旧内容） */
const pickerModalText = (page) => js(page, `(() => {
  const wraps = Array.from(document.querySelectorAll('.ant-modal-wrap')).filter(${MODAL_VIS});
  return wraps.map(w => w.textContent || '').join(' ');
})()`);
const waitPickerClosed = (page) => waitFor(async () => (await pickerVisible(page)) ? null : true, 6000, 400);
/**
 * 在「可见的那个」弹窗里跑一段脚本。
 *
 * 关键坑：属性面板里每个元素字段各自渲染一个拾取弹窗，页面上同时存在多个 .ant-modal，
 * 关着的只是 display:none —— 用 document.querySelector('.ant-modal …') 会拿到第一个（往往是隐藏的），
 * 点它等于什么都没点（拾取注入失败、保存没反应都源于此）。
 */
const inModal = (page, body) => js(page, `(() => {
  const wraps = Array.from(document.querySelectorAll('.ant-modal-wrap')).filter(${MODAL_VIS});
  const root = wraps[0];
  if (!root) return null;
  ${body}
})()`);
/** 弹窗里的「保存」动作：先滚到底（候选多了按钮会在可视区外），再点最下面的保存图标 */
const saveInModal = async (page) => {
  if (!await pickerVisible(page)) return false;
  await inModal(page, `const b = root.querySelector('.ant-modal-body'); if (b) b.scrollTop = b.scrollHeight; return 'ok';`);
  await sleep(400);
  const btn = await inModal(page, `
    const cands = Array.from(root.querySelectorAll('button')).filter(x => /anticon-save/.test(x.innerHTML));
    cands.sort((a, b) => __t.rect(b).y - __t.rect(a).y);
    return cands[0] ? __t.rect(cands[0]) : null;`);
  if (!btn) return false;
  await mouseClick(page, btn.x, btn.y);
  return true;
};
/** 可见弹窗里的一个按钮（按文字） */
const modalButtonRect = (page, text) => js(page, `(() => {
  const wraps = Array.from(document.querySelectorAll('.ant-modal-wrap')).filter(${MODAL_VIS});
  for (const root of wraps) {
    const b = Array.from(root.querySelectorAll('button')).find(x => (x.textContent || '').includes(${JSON.stringify(text)}));
    if (b) return __t.rect(b);
  }
  return null;
})()`);

const HELPERS = `
  window.__t = {
    rect(el) { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; },
    paletteItem(text) { return Array.from(document.querySelectorAll('[draggable="true"]')).find(el => (el.textContent || '').includes(text)) || null; },
    // 占位文字是「搜索 118 个组件…」（中间夹着数量）；按「搜索组件」整串匹配会找不到，搜索就被静默跳过
    searchBox() { return Array.from(document.querySelectorAll('input')).find(i => /^搜索\\s*(\\d+\\s*个)?组件/.test(i.placeholder || '')) || null; },
    setValue(el, value) {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return el.value;
    },
    fieldInput(label) {
      const lab = Array.from(document.querySelectorAll('label')).find(l => (l.textContent || '').trim().startsWith(label));
      if (lab) {
        let el = lab;
        for (let i = 0; i < 6 && el; i++) { el = el.parentElement; if (!el) break; const inp = el.querySelector('input, textarea'); if (inp) return inp; }
      }
      return Array.from(document.querySelectorAll('input, textarea')).find(i => {
        let el = i;
        for (let k = 0; k < 4 && el; k++) { el = el.parentElement; if (el && (el.textContent || '').trim().startsWith(label)) return true; }
        return false;
      }) || null;
    },
    // 元素对象下拉框：靠字段标签（元素 / 元素选择器）定位同一容器里的 antd Select
    elementSelect() {
      const labels = Array.from(document.querySelectorAll('label'));
      const lab = labels.find(l => {
        const t0 = (l.textContent || '').trim();
        const t = t0.endsWith('*') ? t0.slice(0, -1).trim() : t0;
        return t === '元素' || t === '元素选择器';
      });
      if (lab) {
        let el = lab;
        for (let i = 0; i < 6 && el; i++) { el = el.parentElement; if (!el) break; const s = el.querySelector('.ant-select'); if (s) return s; }
      }
      return null;
    },
    // 网页对象下拉（影刀式「页面」控件）：靠字段标签「页面」定位
    pageSelect() {
      const lab = Array.from(document.querySelectorAll('label')).find(l => { const t = (l.textContent || '').trim(); return t === '页面' || t === '页面*'; });
      if (!lab) return null;
      let el = lab;
      for (let i = 0; i < 6 && el; i++) { el = el.parentElement; if (!el) break; const sel = el.querySelector('.ant-select'); if (sel) return sel; }
      return null;
    },
    nodeByLabel(label) { return Array.from(document.querySelectorAll('.react-flow__node')).find(n => (n.textContent || '').includes(label)) || null; },
    nodeHeaderPoint(label) {
      const n = this.nodeByLabel(label); if (!n) return null;
      const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 12 };
    },
    fitView() { const b = document.querySelector('.react-flow__controls-fitview'); if (b) { b.click(); return true; } return false; },
    nodeCount() { return document.querySelectorAll('.react-flow__node').length; },
    nodeLabels() { return Array.from(document.querySelectorAll('.react-flow__node')).map(n => (n.textContent || '').replace(/\\s+/g, ' ').slice(0, 30)); },
    panelText() { return document.body.textContent; },
  }; 'ok';
`;

let app = null, web = null;
let bpage = null;
(async () => {
  console.log('== 准备：清理旧实例，确认端口空闲 ==');
  try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* 没在运行更好 */ }
  const clean = await waitFor(async () => !(await portBusy(PORT)), 15000, 500);
  if (!check('9421 端口空闲（没有残留实例）', clean)) throw new Error('残留实例仍在运行，先手动关掉');

  console.log('\n== 准备：本地测试页（按钮会被真实点击计数） ==');
  const webPort = await freePort();
  // 每个列表项自己计数：流程点「相似元素组第 N 个」时，能查出到底是哪一项被点了
  const html = '<!doctype html><meta charset="utf-8"><title>元素对象测试页</title>'
    + '<button id="login-btn" onclick="window.__clicks=(window.__clicks||0)+1;document.title=\'clicked \'+window.__clicks">登录</button>'
    + '<input id="kw" placeholder="搜索">'
    + '<ul id="list">'
    + '<li id="item1" onclick="window.__item=window.__item||[0,0,0];window.__item[0]++">列表项一</li>'
    + '<li id="item2" onclick="window.__item=window.__item||[0,0,0];window.__item[1]++">列表项二</li>'
    + '<li id="item3" onclick="window.__item=window.__item||[0,0,0];window.__item[2]++">列表项三</li>'
    + '</ul>';
  web = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); });
  await new Promise((r) => web.listen(webPort, '127.0.0.1', r));
  const PAGE_URL = `http://127.0.0.1:${webPort}/form.html`;
  console.log('  测试页:', PAGE_URL);

  console.log('\n== 启动打包版 ==');
  app = spawn(EXE, [`--remote-debugging-port=${PORT}`], { detached: true, stdio: 'ignore' });
  app.unref();
  const appTarget = await waitFor(async () => {
    try {
      const l = await getJson(`http://127.0.0.1:${PORT}/json/list`);
      return l.find((t) => t.type === 'page' && /index\.html/.test(t.url || '')) || null;
    } catch { return null; }
  }, 40000);
  if (!check('打包版渲染进程就绪', !!appTarget, appTarget?.url)) return;
  const page = cdp(appTarget.webSocketDebuggerUrl);
  await page.ready; await page.send('Runtime.enable');
  await js(page, HELPERS, false);
  await sleep(1500);

  // ==================== A. 面板可见 + 干净画布 ====================
  console.log('\n== A. 干净画布 + 面板能找到新组件 ==');
  const startLabels = await js(page, `__t.nodeLabels()`);
  check('画布是干净的（只有「开始」）', startLabels.length === 1 && startLabels[0].includes('开始'), JSON.stringify(startLabels));
  const categoriesText = await js(page, `document.body.textContent`);
  check('组件面板列出「获取元素对象」', categoriesText.includes('获取元素对象'));
  check('组件面板列出「获取网页对象」', categoriesText.includes('获取网页对象'));
  const searched = await js(page, `(() => {
    const box = __t.searchBox(); if (!box) return { err: '找不到搜索框' };
    __t.setValue(box, '获取');
    return { ok: true };
  })()`);
  await sleep(700);
  const found = await js(page, `({ hasGetEl: !!__t.paletteItem('获取元素对象'), hasGetPage: !!__t.paletteItem('获取网页对象') })`);
  check('搜索「获取」能搜到这两个新组件', found.hasGetEl && found.hasGetPage, JSON.stringify(searched) + ' ' + JSON.stringify(found));
  await js(page, `(() => { const box = __t.searchBox(); if (box) __t.setValue(box, ''); return 'ok'; })()`);
  await sleep(600);

  // ==================== B. 拖入节点 ====================
  console.log('\n== B. 从面板拖出 5 个组件（自动连线成一条流程） ==');
  // 拖拽真正要验证的是「画布上多了一个节点」；标签文字渲染晩一点，统一到最后再查
  const drop = async (label, type, icon) => {
    const before = await js(page, `__t.nodeCount()`);
    const r = await dragTo(page, label, { type, label, category: 'browser', icon, color: '#1677ff' });
    const grew = await waitFor(async () => {
      const n = await js(page, `__t.nodeCount()`);
      return n > before ? n : null;
    }, 8000, 400);
    return { r, ok: !!grew };
  };
  for (const [label, type, icon] of [['获取网页对象', 'browser.getPage', '🧭'], ['获取元素对象', 'browser.getElement', '🎯'], ['点击元素', 'browser.click', '👆'], ['提取网页数据', 'browser.extract', '📤'], ['获取元素文本/属性', 'browser.getAttribute', '🏷️']]) {
    const res = await drop(label, type, icon);
    check(`拖入「${label}」→ 画布上真的多了一个节点`, !!res.ok, JSON.stringify(res.r).slice(0, 120));
  }
  const counts = await js(page, `({ nodes: __t.nodeCount() })`);
  check('画布上有 6 个节点（开始 + 5）', counts.nodes === 6, JSON.stringify(counts));
  const allLabels = await waitFor(async () => {
    const labels = await js(page, `__t.nodeLabels()`);
    return labels.length >= 6 && ['获取网页对象', '获取元素对象', '点击元素', '提取网页数据', '获取元素文本/属性'].every((s) => labels.some((l) => l.includes(s))) ? labels : null;
  }, 15000, 500);
  check('五个节点的标签都渲染出来了', !!allLabels, JSON.stringify(allLabels).slice(0, 200));

  // ==================== C. 元素对象控件 + 真拾取 ====================
  console.log('\n== C. 元素对象控件（在属性面板里真拾取一个元素） ==');
  await js(page, `__t.fitView()`);
  await sleep(600);
  const opened = await js(page, `window.electronAPI.browser.open(${JSON.stringify(PAGE_URL)}, 'internal', { timeout: 20 })`);
  check('内部浏览器真的打开了测试页', !!opened?.pageId, JSON.stringify(opened));
  await sleep(2500);

  const elNode = await js(page, `__t.nodeHeaderPoint('获取元素对象')`);
  if (!check('画布上能定位到「获取元素对象」节点', !!elNode, JSON.stringify(elNode))) return;
  await mouseClick(page, elNode.x, elNode.y);
  await sleep(900);
  const panelInfo = await js(page, `(() => {
    return {
      hasElementControl: !!__t.elementSelect(),
      hasPick: Array.from(document.querySelectorAll('button')).some(b => ['拾取', '重拾'].includes((b.textContent || '').trim())),
      labels: Array.from(document.querySelectorAll('label')).map(l => (l.textContent || '').trim()).slice(0, 10),
    };
  })()`);
  check('属性面板出现「元素对象」控件（元素库下拉 + 拾取按钮）', panelInfo.hasElementControl && panelInfo.hasPick, JSON.stringify(panelInfo.labels));

  const pickBtn = await js(page, `(() => {
    const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').trim() === '拾取' || (x.textContent || '').trim() === '重拾');
    return b ? __t.rect(b) : null;
  })()`);
  if (!check('找到「拾取」按钮', !!pickBtn, JSON.stringify(pickBtn))) return;
  await mouseClick(page, pickBtn.x, pickBtn.y);
  await sleep(1200);
  const modalOpen = await waitFor(async () => (await pickerVisible(page)) ? true : null, 5000, 400);
  check('拾取弹窗打开', !!modalOpen);
  const innerPick = await modalButtonRect(page, '桌内拾取');
  if (!check('找到「桌内拾取」按钮', !!innerPick)) return;
  await mouseClick(page, innerPick.x, innerPick.y);
  console.log('  已在页面内注入拾取器，下一步在真实页面上点「登录」按钮');
  await sleep(2000);

  const browserTarget = await waitFor(async () => {
    try {
      const l = await getJson(`http://127.0.0.1:${PORT}/json/list`);
      return l.find((t) => t.type === 'page' && (t.url || '').includes(`127.0.0.1:${webPort}`)) || null;
    } catch { return null; }
  }, 15000);
  if (!check('找到内部浏览器页面 target', !!browserTarget, browserTarget?.url)) return;
  bpage = cdp(browserTarget.webSocketDebuggerUrl);
  await bpage.ready; await bpage.send('Runtime.enable');
  const mouseAt = async (box, type) => bpage.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  const picked = await (async () => {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const box = await waitFor(async () => await js(bpage, `(() => { const e = document.querySelector('#login-btn'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`, false), 8000, 400);
      if (!box) break;
      await bpage.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, buttons: 0 });
      await sleep(400);
      await mouseAt(box, 'mousePressed');
      await sleep(80);
      await mouseAt(box, 'mouseReleased');
      const ok = await waitFor(async () => {
        const t = await pickerModalText(page); // 只读可见弹窗，避免关着的旧弹窗把上次的候选读回来
        return /候选定位器/.test(t) ? t : null;
      }, 6000, 600);
      if (ok) return { attempt, ok: true };
      console.log(`  第 ${attempt} 次点击还没等到拾取结果，重试`);
      await sleep(1200);
    }
    return { attempt: 0, ok: false };
  })();
  check('在真实页面上点下「登录」按钮 → 拾取结果回到弹窗（候选定位器列表）', picked.ok, `第 ${picked.attempt} 次成功`);

  const saveBtn = await inModal(page, `
    const cands = Array.from(root.querySelectorAll('button')).filter(x => /anticon-save/.test(x.innerHTML));
    cands.sort((a, b) => __t.rect(b).y - __t.rect(a).y);
    return cands[0] ? __t.rect(cands[0]) : null;`);
  if (!check('找到「保存为元素对象」按钮', !!saveBtn, JSON.stringify(saveBtn))) return;
  await saveInModal(page);
  await sleep(1200);
  check('保存后弹窗关闭', !!(await waitPickerClosed(page)));
  const afterSave = await js(page, `(() => {
    const t = document.body.textContent;
    return { referenced: t.includes('更新') && t.includes('解除'), snippet: t.replace(/\\s+/g, ' ').slice(0, 200) };
  })()`);
  check('保存后节点变为元素库引用（出现 更新/解除 引用操作）', afterSave.referenced, afterSave.snippet);

  // 用「更新」按钮打开弹窗核对元素库数量（真路径：更新已有元素对象）
  const updateBtn = await js(page, `(() => {
    const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').trim() === '更新');
    return b ? __t.rect(b) : null;
  })()`);
  if (check('引用条上有「更新」按钮', !!updateBtn, JSON.stringify(updateBtn))) {
    await mouseClick(page, updateBtn.x, updateBtn.y);
    await sleep(1200);
    // 只读可见弹窗（关着的旧弹窗 DOM 会把上一次的「元素库（0）」读回来，真机踩到过）
    let lib = { count: -1, updating: false };
    for (let attempt = 1; attempt <= 3; attempt++) {
      const t = await pickerModalText(page);
      const m = /元素库（(\d+)）/.exec(t);
      lib = { count: m ? Number(m[1]) : -1, updating: t.includes('当前正在更新') };
      if (lib.count >= 1 && lib.updating) break;
      const again = await js(page, `(() => { const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').trim() === '更新'); return b ? __t.rect(b) : null; })()`);
      if (!again) break;
      await mouseClick(page, again.x, again.y);
      await sleep(900);
    }
    check('元素库里有元素对象（数量 ≥ 1），弹窗进入「更新」模式', lib.count >= 1 && lib.updating, JSON.stringify(lib));
    // 关掉弹窗（右上角 X）
    const closeBtn = await inModal(page, `
      const b = root.querySelector('.ant-modal-close');
      return b ? __t.rect(b) : null;`);
    if (closeBtn) { await mouseClick(page, closeBtn.x, closeBtn.y); await sleep(600); }
  }

  // ==================== D. 配置其余节点，真跑 ====================
  console.log('\n== D. 填配置并真跑整条流程 ==');
  // 每个组件用一条独有文案确认面板真的切过去了；点不中就重试，绝不带着上一个组件的面板继续操作
  const selectNode = async (label, marker) => {
    for (let i = 0; i < 3; i++) {
      // 关掉上一步可能还开着的下拉/弹层：它会把点节点的鼠标事件吃掉（真机踩到过）
      await pressEscape(page);
      await sleep(250);
      const pt = await js(page, `__t.nodeHeaderPoint(${JSON.stringify(label)})`);
      if (pt) await mouseClick(page, pt.x, pt.y);
      const landed = await waitFor(async () => (await js(page, `document.body.textContent`)).includes(marker) ? true : null, 4000, 400);
      if (landed) return true;
      await sleep(400);
    }
    return false;
  };

  /**
   * 点弹窗里的「桌内拾取」，等拾取器真的注入到测试页（window.__rpaPickerActive）。
   * 真机踩到过的两个坑都兜在这里：
   *  1. 上一次点击误落在按钮上 → 弹窗变成「拾取中...」，按钮文字跟着变，直接找「桌内拾取」会误判成“没有这个按钮”；
   *  2. 注入失败时弹窗里有原因（页面没选、页面已关），要原样打印，不能笼统报“失败”。
   */
  const armInPagePicker = async (port, attempts = 3) => {
    const findArmed = async () => {
      let list = [];
      try { list = await getJson(`http://127.0.0.1:${PORT}/json/list`); } catch { return null; }
      for (const tg of list.filter((t) => t.type === 'page' && (t.url || '').includes(`127.0.0.1:${port}`))) {
        const p = cdp(tg.webSocketDebuggerUrl);
        try {
          await p.ready; await p.send('Runtime.enable');
          if (await js(p, `window.__rpaPickerActive === true`, false)) return { p };
        } catch { /* 换下一个标签 */ }
        p.close();
      }
      return null;
    };
    for (let attempt = 1; attempt <= attempts; attempt++) {
      if ((await pickerModalText(page)).includes('拾取中')) {
        console.log('  弹窗处于「拾取中...」：等这次拾取结束后重试');
        await waitFor(async () => (await pickerModalText(page)).includes('拾取中') ? null : true, 25000, 700);
        continue;
      }
      // 弹窗可能在重渲染 / 下拉框刚收起 / 甚至被误点关掉，给它几秒再找一次（直接判「没有按钮」会假红）
      let btn = await modalButtonRect(page, '桌内拾取');
      if (!btn) btn = await waitFor(async () => (await modalButtonRect(page, '桌内拾取')) || null, 8000, 600);
      if (!btn) {
        console.log('  可见弹窗里没有「桌内拾取」按钮，当前弹窗文本: ' + String(await pickerModalText(page)).replace(/\s+/g, ' ').slice(-200));
        return null;
      }
      await mouseClick(page, btn.x, btn.y);
      const armed = await waitFor(findArmed, 8000, 600);
      if (armed) return armed;
      console.log(`  第 ${attempt} 次「桌内拾取」没注入成功，弹窗提示: ${String(await pickerModalText(page)).replace(/\s+/g, ' ').slice(-160)}`);
      await sleep(1200);
    }
    return null;
  };

  const setFieldOn = async (nodeLabel, marker, pairs) => {
    if (!await selectNode(nodeLabel, marker)) return { err: 'panel not switched' };
    return await js(page, `(() => {
      const out = {};
      const pairs = ${JSON.stringify(pairs)};
      for (const [key, value] of pairs) {
        const el = __t.fieldInput(key);
        out[key] = el ? __t.setValue(el, value) : 'no-input';
      }
      return out;
    })()`);
  };

  /**
   * 「页面」字段现在是网页对象下拉（影刀式）：必须从下拉里选「网页对象变量 {{x}}」，
   * 并确认值真的落到控件上才算通过 —— 手输页面的老路径已经不在了。
   */
  const pickPageVar = async (nodeLabel, marker, varName) => {
    const needle = '{{' + varName + '}}';
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (!await selectNode(nodeLabel, marker)) return { err: 'panel not switched' };
      const sel = await js(page, `(() => { const s = __t.pageSelect(); return s ? __t.rect(s.querySelector('.ant-select-selector') || s) : null; })()`);
      if (!sel) return { err: 'no page select' };
      await mouseClick(page, sel.x, sel.y);
      await sleep(900);
      const opt = await waitFor(async () => await js(page, `(() => {
        const o = Array.from(document.querySelectorAll('.ant-select-item-option')).find(x => (x.textContent || '').includes(${JSON.stringify(needle)}));
        return o ? __t.rect(o) : null;
      })()`), 5000, 400);
      if (!opt) return { err: 'no option for ' + needle };
      await mouseClick(page, opt.x, opt.y);
      await sleep(700);
      const landed = await js(page, `(() => { const s = __t.pageSelect(); return !!(s && (s.textContent || '').includes(${JSON.stringify(needle)})); })()`);
      if (landed) return { ok: true, attempt };
    }
    return { err: 'option click did not stick' };
  };

  const r1 = await setFieldOn('获取网页对象', '浏览器类型', [['网址', PAGE_URL], ['存为变量', 'pg']]);
  check('「获取网页对象」配置写入（网址/变量名）', r1['网址'] === PAGE_URL && r1['存为变量'] === 'pg', JSON.stringify(r1));
  const r2 = await setFieldOn('获取元素对象', '超时时间(秒)', [['存为变量', 'el']]);
  check('「获取元素对象」配置写入（变量名 el）', r2['存为变量'] === 'el', JSON.stringify(r2));
  const r2Page = await pickPageVar('获取元素对象', '超时时间(秒)', 'pg');
  check('「获取元素对象」页面字段：从网页对象下拉里选中 {{pg}}', !!r2Page.ok, JSON.stringify(r2Page).slice(0, 140));

  // 元素字段自己的输入框（限定在「元素/元素选择器」那一行，不碰同样带 {{}} 的「页面ID」）
  const setElementField = (value) => js(page, `(() => {
    const labels = Array.from(document.querySelectorAll('label'));
    const lab = labels.find(l => {
      const t0 = (l.textContent || '').trim();
      const t = t0.endsWith('*') ? t0.slice(0, -1).trim() : t0;
      return t === '元素' || t === '元素选择器';
    });
    if (!lab) return 'no-label';
    let box = lab;
    for (let i = 0; i < 6 && box; i++) {
      box = box.parentElement; if (!box) break;
      const inp = box.querySelector('input[placeholder*="{{"]');
      if (inp && !inp.closest('.ant-select')) return __t.setValue(inp, ${JSON.stringify(value)});
    }
    return 'no-input';
  })()`);

  const refChipVisible = () => js(page, `(document.body.textContent.includes('更新') && document.body.textContent.includes('解除'))`);

  // 用元素库下拉框选「固定元素对象」（影刀式主路径，不用写任何选择器）；必须看到引用条才算选中，否则重试
  const pickElementFromDropdown = async (nodeLabel, marker) => {
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (!await selectNode(nodeLabel, marker)) return { err: 'panel not switched' };
      const sel = await js(page, `(() => { const s = __t.elementSelect(); return s ? __t.rect(s.querySelector('.ant-select-selector') || s) : null; })()`);
      if (!sel) return { err: 'no element select' };
      await mouseClick(page, sel.x, sel.y);
      await sleep(800);
      const option = await waitFor(async () => {
        const opt = await js(page, `(() => {
          const opts = Array.from(document.querySelectorAll('.ant-select-item-option'));
          const first = opts.find(o => (o.textContent || '').includes('登录')) || opts[0];
          return first ? { text: (first.textContent || '').trim(), rect: __t.rect(first) } : null;
        })()`);
        return opt || null;
      }, 4000, 400);
      if (!option) return { err: 'no option' };
      await mouseClick(page, option.rect.x, option.rect.y);
      const landed = await waitFor(async () => (await refChipVisible()) ? true : null, 3000, 400);
      if (landed) return { ok: true, option, attempt };
    }
    return { err: 'option click did not land' };
  };

  const clickRef = await pickElementFromDropdown('点击元素', '点击方式');
  if (!check('「点击元素」引用固定元素对象（下拉选中）', !!clickRef.ok, JSON.stringify(clickRef).slice(0, 160))) return;
  const clickRefVisible = await js(page, `(document.body.textContent.includes('更新') && document.body.textContent.includes('解除'))`);
  const clickPage = await pickPageVar('点击元素', '点击方式', 'pg');
  check('「点击元素」引用条生效 + 页面从下拉选中 {{pg}}（没手写任何选择器）', clickRefVisible && !!clickPage.ok, JSON.stringify(clickPage).slice(0, 140) + ' 选了: ' + clickRef.option.text);

  // 获取元素文本/属性：同一个固定元素对象（第三个组件复用同一引用）
  const attrRef = await pickElementFromDropdown('获取元素文本/属性', '取哪个值');
  if (!check('「获取元素文本/属性」也引用同一个固定元素对象', !!attrRef.ok, JSON.stringify(attrRef).slice(0, 160))) return;
  const attrCfg = await js(page, `(() => { const rv = __t.fieldInput('结果变量'); return { resultVariable: rv ? __t.setValue(rv, 'attr') : 'no-input' }; })()`);
  const attrPage = await pickPageVar('获取元素文本/属性', '取哪个值', 'pg');
  check('「获取元素文本/属性」配置写入（结果变量 attr / 页面从下拉选中 {{pg}}）', attrCfg.resultVariable === 'attr' && !!attrPage.ok, JSON.stringify(attrCfg) + JSON.stringify(attrPage).slice(0, 120));

  // 提取网页数据：切自定义选择器写 {{el}}（元素对象变量传递路径）
  if (!await selectNode('提取网页数据', '提取属性')) return;
  const toggle2 = await js(page, `(() => {
    const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').includes('自定义选择器'));
    return b ? __t.rect(b) : null;
  })()`);
  if (toggle2) { await mouseClick(page, toggle2.x, toggle2.y); }
  const exReady = await waitFor(async () => (await setElementField('{{el}}')) === '{{el}}' ? true : null, 4000, 500);
  const exPage = await pickPageVar('提取网页数据', '提取属性', 'pg');
  const exNodeText = await js(page, `((__t.nodeByLabel('提取网页数据') || {}).textContent || '')`);
  check('「提取网页数据」写入 {{el}} / 页面 {{pg}}，节点上也能看到 {{el}}（元素对象变量传递）', !!exReady && !!exPage.ok && String(exNodeText).includes('{{el}}'), JSON.stringify({ exPage, node: String(exNodeText).replace(/\s+/g, ' ').slice(0, 70) }));

  // 点运行
  const runRect = await js(page, `(() => { const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').trim() === '运行'); return b ? __t.rect(b) : null; })()`);
  if (!check('找到工具栏「运行」按钮', !!runRect, JSON.stringify(runRect))) return;
  // 清掉拾取阶段那一次点击，流程这一次在新老标签里都从 0 开始
  await clickCounts(webPort, true);
  await mouseClick(page, runRect.x, runRect.y);
  await sleep(2000);
  const logPanel = await waitFor(async () => {
    const t = await js(page, `document.body.textContent`);
    // 必须等到整条流程跑完再抓：只等前两行会抓到「还在渲染中」的日志，
    // 后面的「已获取（text）：登录」等行还没进 DOM，②③④⑤⑦ 就会假红（2026-09-27 实测到）
    return /网页对象已存入变量/.test(t) && /元素对象已存入变量/.test(t) && /流程运行完成|流程运行失败/.test(t) ? t : null;
  }, 45000, 900);
  let body = logPanel || await js(page, `document.body.textContent`);
  check('① 日志：网页对象存进变量 {{pg}}', body.includes('网页对象已存入变量 {{pg}}'));
  check('② 日志：元素对象存进变量 {{el}}', body.includes('元素对象已存入变量 {{el}}'));
  const refLogs = (body.match(/元素对象「[^」]+」→/g) || []).length;
  check('③ 日志：多个组件都按元素对象解析（获取/点击/提取共享引用，≥2 次）', refLogs >= 2, `出现 ${refLogs} 次`);
  check('④ 日志：真实点击成功（页面上的「登录」）', /已点击/.test(body) && /登录/.test(body));
  check('⑤ 日志：提取组件也跑通', /提取/.test(body));
  check('⑦ 日志：获取元素文本/属性也从同一元素对象取到「登录」', /已获取（text）：登录/.test(body));

  // 运行前已把同 URL 的所有标签计数清零：这里跨标签汇总，应当恰好等于流程自己那一次点击
  const countsByTab = await waitFor(async () => {
    const counts = await clickCounts(webPort);
    return counts.some((c) => c.clicks > 0) ? counts : null;
  }, 10000, 700) || [];
  const totalClicks = countsByTab.reduce((n, c) => n + c.clicks, 0);
  check('⑥ 真实页面里流程这次点击真的发生了（清零点后 __clicks === 1）', totalClicks === 1, JSON.stringify(countsByTab));

  // ==================== E. 重拾更新：一次重拾，所有引用它的组件同步生效 ====================
  console.log('\n== E. 重拾元素对象（改成输入框 #kw）→ 所有引用它的组件同时换选择器 ==');
  const refShownSelector = async (nodeLabel) => {
    const pt = await js(page, `__t.nodeHeaderPoint(${JSON.stringify(nodeLabel)})`);
    if (!pt) return { err: 'node not found' };
    await mouseClick(page, pt.x, pt.y);
    await sleep(900);
    return await js(page, `(() => {
      const tags = Array.from(document.querySelectorAll('.ant-tag'));
      const tag = tags.find(t => (t.textContent || '').includes('登录')) || null;
      const sib = tag ? tag.nextElementSibling : null;
      return { tag: tag ? (tag.textContent || '').trim() : null, selector: sib ? (sib.textContent || '').trim() : null };
    })()`);
  };

  const elNode2 = await js(page, `__t.nodeHeaderPoint('获取元素对象')`);
  await mouseClick(page, elNode2.x, elNode2.y);
  await sleep(900);
  const updateBtn2 = await js(page, `(() => { const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').trim() === '更新'); return b ? __t.rect(b) : null; })()`);
  if (check('E0 引用条上能找到「更新」', !!updateBtn2, JSON.stringify(updateBtn2))) {
    await mouseClick(page, updateBtn2.x, updateBtn2.y);
    await waitFor(async () => (await pickerVisible(page)) ? true : null, 5000, 400);
    const inUpdateMode = await waitFor(async () => (await pickerModalText(page)).includes('当前正在更新') ? true : null, 5000, 400);
    check('E1 弹窗进入「重拾更新」模式', !!inUpdateMode);
    // 弹窗里必须先选中一个页面：没选页面时「桌内拾取」只会弹提示，不注入拾取器（真机踩到过）
    // 抽成函数：弹窗被误点关掉、重开之后还得重新选一次页面
    const selectPageInModal = async () => {
      const pageSelRect = await inModal(page, `
        const s = root.querySelector('.ant-select');
        return s ? __t.rect(s.querySelector('.ant-select-selector') || s) : null;`);
      if (!pageSelRect) return false;
      await mouseClick(page, pageSelRect.x, pageSelRect.y);
      await sleep(700);
      const pgOpt = await waitFor(async () => {
        const opt = await js(page, `(() => {
          // 下拉必须真的展开才点：收起状态下点过去会落在遮罩上，把整个重拾弹窗关掉
          const dd = document.querySelector('.ant-select-dropdown:not(.ant-select-dropdown-hidden)');
          if (!dd) return null;
          const opts = Array.from(dd.querySelectorAll('.ant-select-item-option'));
          const first = opts.find(o => (o.textContent || '').includes('内置')) || opts[0];
          return first ? { text: (first.textContent || '').trim(), rect: __t.rect(first) } : null;
        })()`);
        return opt || null;
      }, 4000, 400);
      if (!pgOpt) return false;
      await mouseClick(page, pgOpt.rect.x, pgOpt.rect.y);
      await sleep(500);
      return true;
    };
    await selectPageInModal();

    // 选页面那一下偶尔点飞（下拉刚好收起），误点落在遮罩上会把弹窗关掉 ——
    // 关掉了就重开一次，否则后面只会看到「没有桌内拾取按钮」的一串连锁假红
    let modalOpen = await waitFor(async () => (await pickerModalText(page)).includes('当前正在更新') ? true : null, 3000, 400);
    if (!modalOpen) {
      console.log('  · 重拾弹窗被误关（选页面那一下点飞了）→ 重新打开一次');
      await mouseClick(page, updateBtn2.x, updateBtn2.y);
      await waitFor(async () => (await pickerVisible(page)) ? true : null, 5000, 400);
      modalOpen = await waitFor(async () => (await pickerModalText(page)).includes('当前正在更新') ? true : null, 5000, 400);
      check('E1b 误关后重开重拾弹窗', !!modalOpen);
      if (modalOpen) await selectPageInModal();   // 重开后要重新选页面，否则「桌内拾取」只弹提示、不注入
    }
    const chosenPage = await js(page, `(() => { const el = document.querySelector('.ant-modal-wrap .ant-select-selection-item'); return el ? (el.textContent || '').trim() : ''; })()`);
    check('E1c 弹窗里已选中目标页面', !!chosenPage, String(chosenPage).slice(0, 60));

    const armed = await armInPagePicker(webPort);
    if (check('E2 拾取器已注入到页面（__rpaPickerActive）', !!armed)) {
      const box2 = await js(armed.p, `(() => { const e = document.querySelector('#kw'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`, false);
      if (box2) {
        await armed.p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box2.x, y: box2.y, buttons: 0 });
        await sleep(400);
        await armed.p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box2.x, y: box2.y, button: 'left', buttons: 1, clickCount: 1 });
        await sleep(80);
        await armed.p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box2.x, y: box2.y, button: 'left', buttons: 0, clickCount: 1 });
      }
      const got2 = await waitFor(async () => (await js(page, `document.body.textContent`)).includes('候选定位器') ? true : null, 6000, 600);
      check('E3 在输入框上重拾出候选定位器', !!got2);
      armed.p.close();
    }
    await saveInModal(page);
    const updated = await waitFor(async () => (await js(page, `document.body.textContent`)).includes('已更新元素对象') ? true : null, 8000, 600);
    check('E4a 保存后弹窗关闭', !!(await waitPickerClosed(page)));
    check('E4 保存后提示「已更新元素对象」', !!updated);

    // 引用它的另外两个组件：面板里展示的选择器应已变成 #kw（它们自己配置里还是旧副本）
    const after1 = await refShownSelector('点击元素');
    const after2 = await refShownSelector('获取元素文本/属性');
    check('E5 点击元素引用条已跟到新选择器 #kw', after1.selector === '#kw', JSON.stringify(after1));
    check('E6 获取元素文本/属性引用条同样是 #kw（一处重拾、多处生效）', after2.selector === '#kw', JSON.stringify(after2));

    // 再跑一次：运行时真的用新选择器（点击不再落在按钮上 → __clicks 保持 0）
    const runRect2 = await js(page, `(() => { const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').trim() === '运行'); return b ? __t.rect(b) : null; })()`);
    await clickCounts(webPort, true);
    const finishedBefore = (body.match(/流程运行完成/g) || []).length;
    await mouseClick(page, runRect2.x, runRect2.y);
    const body2 = await waitFor(async () => {
      const t = await js(page, `document.body.textContent`);
      return (t.match(/流程运行完成/g) || []).length > finishedBefore ? t : null;
    }, 45000, 900) || '';
    // 给渲染一点沉降时间再数：完成标记进 DOM 和它前面的日志行进 DOM 可能差一拍
    await sleep(1500);
    const body2After = (await js(page, `document.body.textContent`)) || '';
    const newResolutions = Math.max((body2.match(/→ #kw/g) || []).length, (body2After.match(/→ #kw/g) || []).length);
    check('E7 运行日志：多个组件改用更新后的 #kw 解析（≥2 次）', newResolutions >= 2, `出现 ${newResolutions} 次；日志尾部: ${String(body2After).slice(-160)}`);
    const counts2 = await clickCounts(webPort);
    const total2 = counts2.reduce((n, c) => n + c.clicks, 0);
    check('E8 行为真的跟着变：点击目标已是输入框，按钮计数保持 0', total2 === 0, JSON.stringify(counts2));
    console.log('  第二轮日志片段:');
    console.log((body2 || '').split('\n').filter((l) => /元素对象|已点击|提取|运行完成/.test(l)).slice(-8).map((l) => '    ' + l.trim()).join('\n'));
  }

  // ==================== F. 页面留空 = 自动用「本次流程获取的网页对象」 ====================
  // 用户抱怨「获取网页对象和点击元素没有关联」：默认不选页面时，点击必须用流程自己拿到的那个
  // 网页对象，而不是主进程里随便一个「当前页」。这里在真机上把它跑出来：日志里的 pageId 要对得上。
  console.log('\n== F. 「页面」留空 → 自动用本次流程获取的网页对象 ==');
  {
    if (!await selectNode('点击元素', '点击方式')) {
      check('F0 选中「点击元素」', false);
    } else {
      const sel = await js(page, `(() => { const s = __t.pageSelect(); return s ? __t.rect(s.querySelector('.ant-select-selector') || s) : null; })()`);
      if (sel) {
        await mouseClick(page, sel.x, sel.y);
        await sleep(800);
        const autoOpt = await waitFor(async () => await js(page, `(() => {
          const o = Array.from(document.querySelectorAll('.ant-select-item-option')).find(x => (x.textContent || '').trim().startsWith('自动'));
          return o ? { text: (o.textContent || '').trim(), rect: __t.rect(o) } : null;
        })()`), 5000, 400);
        check('F1 页面下拉里有「自动」（并说明会自动成哪个网页对象）', !!autoOpt && autoOpt.text.includes('{{pg}}'), JSON.stringify(autoOpt && autoOpt.text).slice(0, 120));
        if (autoOpt) await mouseClick(page, autoOpt.rect.x, autoOpt.rect.y);
        await sleep(700);
      } else {
        check('F1 找到页面下拉', false);
      }
      // 节点卡片上的绑定标签应该跟着消失（关联看得见）
      const chipGone = await waitFor(async () => {
        const t = String(await js(page, `((__t.nodeByLabel('点击元素') || {}).textContent || '')`));
        return t.includes('🧭') ? null : true;
      }, 4000, 400);
      check('F2 清掉绑定后，节点卡片上的 🧭 网页对象标签跟着消失', !!chipGone);

      const runRect3 = await js(page, `(() => { const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').trim() === '运行'); return b ? __t.rect(b) : null; })()`);
      const finishedBefore2 = (body.match(/流程运行完成/g) || []).length;
      await mouseClick(page, runRect3.x, runRect3.y);
      const body3 = await waitFor(async () => {
        const t = await js(page, `document.body.textContent`);
        return (t.match(/流程运行完成/g) || []).length > finishedBefore2 ? t : null;
      }, 45000, 900) || '';

      // 获取网页对象存进变量时日志里带了 pageId：后续组件的「网页对象」日志必须是同一个
      const stored = /网页对象已存入变量 \{\{pg\}\} → (page_\d+)/.exec(body3);
      check('F3 日志里能看到网页对象存进了哪个 pageId', !!stored, (stored || [''])[0]);
      const usesRunObject = /🖥 网页对象：本次流程获取的网页对象 → (page_\d+)/.exec(body3);
      check('F4 页面留空的组件自动用「本次流程获取的网页对象」', !!usesRunObject, (usesRunObject || [''])[0]);
      check('F5 用的就是「获取网页对象」拿到的同一个对象（pageId 对得上）',
        !!stored && !!usesRunObject && stored[1] === usesRunObject[1],
        `${(stored || [])[1]} vs ${(usesRunObject || [])[1]}`);
      check('F6 这次运行仍然真的点到了元素', /已点击/.test(body3), String(body3).split('\n').filter((l) => /已点击|网页对象/.test(l)).slice(0, 3).join(' | ').slice(0, 160));
      console.log('  F 段日志:');
      console.log(String(body3).split('\n').filter((l) => /网页对象|已点击/.test(l)).slice(-6).map((l) => '    ' + l.trim()).join('\n'));
      body = body3;
    }
  }

  // ==================== G. 相似元素组：一次拾取整组，按序号点第 N 个 ====================
  console.log('\n== G. 相似元素组（列表）：拾取整组 → 组件里写「第几个」→ 真的只点到那一项 ==');
  {
    // 1) 重新拾取：这次点列表项 item2，应该能拿到「相似元素组」定位器
    if (!await selectNode('点击元素', '点击方式')) check('G0 选中「点击元素」', false);
    const pickBtn = await js(page, `(() => { const b = Array.from(document.querySelectorAll('button')).find(x => ['拾取','重拾'].includes((x.textContent || '').trim())); return b ? __t.rect(b) : null; })()`);
    if (!check('G1 打开拾取弹窗', !!pickBtn, JSON.stringify(pickBtn))) return;
    await mouseClick(page, pickBtn.x, pickBtn.y);
    await sleep(1200);

    // 弹窗里选一个内部浏览器页面，再桌内拾取
    const selRect = await inModal(page, `
      const s = root.querySelector('.ant-select');
      return s ? __t.rect(s.querySelector('.ant-select-selector') || s) : null;`);
    if (selRect) {
      await mouseClick(page, selRect.x, selRect.y);
      await sleep(700);
      const opt = await waitFor(async () => await js(page, `(() => {
        const o = Array.from(document.querySelectorAll('.ant-select-item-option')).find(x => (x.textContent || '').includes('内置'));
        return o ? __t.rect(o) : null;
      })()`), 4000, 400);
      if (opt) { await mouseClick(page, opt.x, opt.y); await sleep(500); }
    }
    const armed = await armInPagePicker(webPort);
    if (check('G2 拾取器已注入（准备点列表项）', !!armed)) {
      const pt = await js(armed.p, `(() => { const e = document.querySelector('#item2'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`, false);
      if (pt) {
        await armed.p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y, buttons: 0 });
        await sleep(300);
        await armed.p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', buttons: 1, clickCount: 1 });
        await sleep(80);
        await armed.p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', buttons: 0, clickCount: 1 });
      }
      const got = await waitFor(async () => (await js(page, `document.body.textContent`)).includes('相似元素组') ? true : null, 6000, 600);
      check('G3 拾取列表项后给出「相似元素组」定位器', !!got);
      armed.p.close();
    }

    // 2) 选「存为相似元素组」并保存（这条路径是「重拾」→ 更新已有元素对象）
    const groupBtn = await inModal(page, `
      const b = Array.from(root.querySelectorAll('button')).find(x => (x.textContent || '').includes('存为相似元素组'));
      return b ? { text: (b.textContent || '').trim(), rect: __t.rect(b) } : null;`);
    if (check('G4 弹窗里有「存为相似元素组（可循环）」按钮', !!groupBtn, JSON.stringify(groupBtn && groupBtn.text))) {
      await mouseClick(page, groupBtn.rect.x, groupBtn.rect.y);
      await sleep(400);
      const chosen = (await pickerModalText(page)).includes('已选：相似元素组');
      check('G5 已切到「相似元素组」模式', !!chosen);
      // 重拾是「更新元素对象」，名称沿用对象本身（名称框按设计只读）——断言只读，而不是往只读框里写字
      const nameBox = await inModal(page, `
        const i = Array.from(root.querySelectorAll('input')).find(x => (x.placeholder || '').includes('元素名称'));
        return i ? { disabled: !!i.disabled, value: i.value || '' } : null;`);
      check('G5a 更新模式下名称框只读（名称沿用元素对象）', !!nameBox && nameBox.disabled === true, JSON.stringify(nameBox));
      const clicked2 = await saveInModal(page);
      const toast = await waitFor(async () => {
        const t = await js(page, `document.body.textContent`);
        return /已(保存|更新)相似元素组/.test(t) ? t : null;
      }, 9000, 500);
      const toastHit = String(toast).match(/已[^）]{0,50}）/) || [];
      check('G6 保存后提示「已保存/更新相似元素组（匹配 N 个）」', !!clicked2 && /已(保存|更新)相似元素组[^）]*（匹配 \d+ 个）/.test(String(toast)), String(toastHit[0] || '（没看到提示）'));
      check('G6a 保存后弹窗关闭', !!(await waitPickerClosed(page)));
    }

    // 3) 「点击元素」里写「取第几个」=3 → 跑一遍 → 真实页面里只有 item3 被点
    await selectNode('点击元素', '点击方式');
    const idxBox = await js(page, `(() => { const i = __t.fieldInput('取第几个'); return i ? __t.setValue(i, '3') : 'no-input'; })()`);
    check('G7 写入「取第几个」=3', idxBox === '3', JSON.stringify(idxBox));
    await itemCounts(webPort, true);
    const runRect4 = await js(page, `(() => { const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').trim() === '运行'); return b ? __t.rect(b) : null; })()`);
    await mouseClick(page, runRect4.x, runRect4.y);
    // 等这次运行真的走到动作：只认本次才可能出现的「第 3 个」（上一轮运行没有这个配置）
    const body4 = await waitFor(async () => {
      const t = await js(page, `document.body.textContent`);
      return /第 3 个/.test(t) && /已点击|❌/.test(t) ? t : null;
    }, 60000, 900) || '';
    check('G8 运行日志点名「第 3 个」（序号真的进了执行器）', /（第 3 个）/.test(body4), String(body4).split('第 3 个').slice(1, 3).join('｜').slice(0, 120) || '（日志里没有「第 3 个」）');
    const items = await waitFor(async () => {
      const c = await itemCounts(webPort);
      return c.some((x) => x.clicks > 0) ? c : null;
    }, 10000, 700) || [];
    const sum = (n) => items.filter((x) => x.i === n).reduce((a, b) => a + b.clicks, 0);
    check('G9 行为真的对：第 3 项被点（item3 计数=1）', sum(3) === 1, JSON.stringify(items));
    check('G10 前两项没被误点（item1/item2 计数=0）', sum(1) === 0 && sum(2) === 0, JSON.stringify(items));
    // 等这次运行收尾（点击已确认成功后，等运行状态回到空闲再读一次日志）
    await waitFor(async () => ((await js(page, `document.body.textContent`)).includes('运行中...') ? null : true), 30000, 600);
    body = await js(page, `document.body.textContent`);

    // 4) 「提取网页数据」也吃相似元素组序号：取第 3 个应该拿到「列表项三」
    //    （提取走的是另一条注入脚本，曾是「填 3 拿到第 4 项」的另一个受害点）
    // 注意：marker 必须是「提取网页数据」独有的字段，用「选择器类型」会在面板还没切过去时就通过
    // （真机踩到：值写进了上一个节点，提取仍然跑第 1 个）
    if (!await selectNode('提取网页数据', '提取属性')) check('G11a 选中「提取网页数据」节点', false);
    const idxBox2 = await js(page, `(() => { const i = __t.fieldInput('取第几个'); return i ? __t.setValue(i, '3') : 'no-input'; })()`);
    check('G11 提取组件写入「取第几个」=3', idxBox2 === '3', JSON.stringify(idxBox2));
    const extractBefore = (body.match(/提取成功/g) || []).length;
    const runRect5 = await js(page, `(() => { const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').trim() === '运行'); return b ? __t.rect(b) : null; })()`);
    await mouseClick(page, runRect5.x, runRect5.y);
    const body5 = await waitFor(async () => {
      const t = await js(page, `document.body.textContent`);
      return (t.match(/提取成功/g) || []).length > extractBefore ? t : null;
    }, 60000, 900) || '';
    check('G12 提取第 3 项拿到「列表项三」', /提取成功: 列表项三/.test(body5), (String(body5).match(/提取成功: [^\s]{0,20}/) || ['（没有提取成功的日志）'])[0]);
    body = body5;
  }

  console.log('  画布节点:', JSON.stringify(await js(page, `__t.nodeLabels()`)));
  console.log('\n  应用日志片段:');
  console.log(body.split('\n').filter((l) => /元素对象|网页对象|已点击|提取|运行完成|失败/.test(l)).slice(-14).map((l) => '    ' + l.trim()).join('\n'));

  page.close(); if (bpage) bpage.close();
})().catch((e) => { console.log('异常:', e && e.message); failed++; })
  .finally(async () => {
    try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
    if (web) web.close();
    await sleep(800);
    console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
    process.exit(failed ? 1 : 0);
  });
