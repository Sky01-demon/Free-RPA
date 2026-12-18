// 真机验证「清单模式」（打包版 exe）：清单和画布编辑的是同一份流程，拖拽 / 双击添加 / 移动 /
// 删除撤销都得落到连线上，并且真的能按清单显示的顺序跑起来。
// 用法：node scripts/e2e-list-mode.cjs
// 覆盖打包版路径：FREE_RPA_EXE="C:/path/to/Free-RPA.exe" node scripts/e2e-list-mode.cjs
//
//   A. 空流程：清单的空状态 → 把第一个组件拖进去
//   B. 双击加「For循环」→ 往空的「循环体」里拖 → 块里再放「条件判断」→ 两支各放一步
//   C. 双击加到末尾 → 再把这一步拖进循环体末尾
//   D. 流程以「流程结束」收尾后，双击添加落在它前面
//   E. 导出流程 JSON：连线就是清单显示的那个结构（每个块里的步骤、每根分支线都对得上）
//   F. 填参数真运行：执行顺序和清单一致，每一步都留了运行结果
//   G. Delete 删除（带内容的块先确认）→ Ctrl+Z 撤销
//   H. 画布 ↔ 清单来回切换；画布上没接线的步骤在清单里归到「未接入」，拖回去就接上
//   I. 浅色 / 深色主题切换，选择会记住
//
// 搭出来的流程（清单里的样子）：
//   1 输出日志 A
//   2 For循环（2 次）
//     2.1 输出日志 B
//     2.2 条件判断（i === 1）
//       2.2.1 输出日志 D      ← 满足
//       2.2.2 等待/延时       ← 不满足
//     2.3 输出日志 R          ← 每一轮都会走到（条件块结束后继续）
//   3 输出日志 F
//   4 流程结束
const net = require('net');
const http = require('http');
const fs = require('fs');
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
  // 页面里没被接住的异常都记下来：界面一旦白屏，后面只会表现成「某个元素找不到」，看不出真因
  const errors = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params?.exceptionDetails || {};
      errors.push(String(d.exception?.description || d.text || 'unknown').split('\n').slice(0, 3).join(' | ').slice(0, 360));
    }
  };
  const send = (method, params) => new Promise((resolve) => { const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
  return { send, ready, errors, close: () => { try { ws.close(); } catch { /* ignore */ } } };
}
async function js(page, expression) {
  const r = await page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r?.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
  return r?.result?.result?.value;
}
/** 把一个页面端函数连同参数送进渲染进程执行（省得在字符串里转义） */
const inPage = (page, fn, ...args) => js(page, `(${fn.toString()})(...${JSON.stringify(args)})`);

// 与其他套件同款：CDP 的鼠标拖拽在本应用收不到 drop，派发真实 DragEvent + DataTransfer，走的仍是应用自己的处理代码
const dragPaletteToPane = (label, payload) => {
  const item = window.__lm.paletteItem(label);
  const pane = document.querySelector('.react-flow__pane');
  if (!item || !pane) return { err: 'element missing', item: !!item, pane: !!pane };
  const dt = new DataTransfer();
  dt.setData('application/rpa-activity', JSON.stringify(payload));
  const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
  fire(item, 'dragstart'); fire(pane, 'dragenter'); fire(pane, 'dragover'); fire(pane, 'drop'); fire(item, 'dragend');
  return { ok: true };
};

// ── 页面端的辅助函数 ──────────────────────────────────────────────────
// 送进页面的只有函数本身，所以被共用的那几个（按标签找组件、找插入条、给输入框写值）
// 先一次性注入成 window.__lm，其余函数都通过它调用。
const injectHelpers = `
  window.__lm = {
    setValue(inp, value) {
      const proto = inp.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(inp, value);
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    },
    paletteItem(label) {
      return Array.from(document.querySelectorAll('[draggable="true"]')).find((x) => {
        const d = x.querySelectorAll('div.text-xs');
        return d.length > 0 && (d[0].textContent || '').trim() === label;
      }) || null;
    },
    rectCenter(el) { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; },
    // 找到插入条并滚到视野中间，返回中心点：清单按鼠标位置判断插到哪（顶部还可能有提示气泡挡着）
    zonePoint(parent, handle, index) {
      const z = Array.from(document.querySelectorAll('.fl-zone')).find((el) =>
        (el.dataset.parent || '') === (parent || '') && (el.dataset.handle || '') === (handle || '') && String(el.dataset.index) === String(index));
      if (!z) return null;
      z.scrollIntoView({ block: 'center' });
      const r = z.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
  };
  'ok';
`;

/** 清单里的全部步骤行（按显示顺序；「开始」不是行） */
const listRows = () => Array.from(document.querySelectorAll('.fl-step-wrap')).map((w) => {
  const head = w.querySelector(':scope > .fl-step');
  const nest = w.parentElement.closest('.fl-nest');
  return {
    id: w.dataset.step,
    num: ((head.querySelector('.fl-step__num') || {}).textContent || '').trim(),
    title: ((head.querySelector('.fl-step__title') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
    nest: nest ? ((nest.querySelector('.fl-nest__head') || {}).textContent || '').replace(/\s+/g, ' ').trim() : '',
    hasResult: !!head.querySelector('.fl-step__result'),
  };
});
// 占位文字是「搜索 118 个组件…」，中间夹着数量：和其他套件同款，按「搜索 + （数字 + 个）+ 组件」匹配
const setPaletteSearch = (text) => {
  const input = Array.from(document.querySelectorAll('input')).find((i) => /^搜索\s*(\d+\s*个)?组件/.test(i.placeholder || ''));
  if (!input) return false;
  window.__lm.setValue(input, text);
  return true;
};
/** 在清单里模拟一次拖放：source = { kind: 'palette', label } 或 { kind: 'row', id }；落到某个块的插入条上 */
const dragInList = (source, parent, handle, index) => {
  const el = source.kind === 'palette' ? window.__lm.paletteItem(source.label) : document.querySelector('.fl-step-wrap[data-step="' + source.id + '"]');
  const list = document.querySelector('.fl-scroll');
  const at = window.__lm.zonePoint(parent, handle, index);
  if (!el || !list || !at) return { err: 'missing', source: !!el, list: !!list, zone: !!at };
  const dt = new DataTransfer();
  const fire = (target, type) => target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: at.x, clientY: at.y }));
  fire(el, 'dragstart'); fire(list, 'dragenter'); fire(list, 'dragover');
  const indicator = !!document.querySelector('.fl-indicator.is-visible');
  fire(list, 'drop');
  window.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
  return { ok: true, indicator };
};
const dblClickPalette = (label) => {
  const item = window.__lm.paletteItem(label);
  if (!item) return false;
  item.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  return true;
};
const clickHeadButton = (text) => {
  const b = Array.from(document.querySelectorAll('.editor-head button')).find((x) => (x.textContent || '').includes(text));
  if (!b) return false;
  b.click();
  return true;
};
const selectRow = (id) => {
  const el = document.querySelector(`.fl-step-wrap[data-step="${id}"] > .fl-step`);
  if (!el) return false;
  el.scrollIntoView({ block: 'center' });
  el.click();
  return true;
};
/** 在右侧属性面板里按字段名填值（先选中那一步） */
const setPropField = (labelText, value) => {
  const lab = Array.from(document.querySelectorAll('label')).find((l) => (l.textContent || '').trim().startsWith(labelText));
  if (!lab) return 'no label';
  let el = lab;
  for (let i = 0; i < 6 && el; i++) {
    el = el.parentElement;
    if (!el) break;
    const inp = el.querySelector('input, textarea');
    if (inp) { window.__lm.setValue(inp, value); return 'ok'; }
  }
  return 'no input';
};
const rowText = (id) => ((document.querySelector(`.fl-step-wrap[data-step="${id}"] > .fl-step`) || {}).textContent || '').replace(/\s+/g, ' ');
const logLines = () => Array.from(document.querySelectorAll('.log-line')).map((l) => (l.textContent || '').replace(/\s+/g, ' '));
const edgeSetOf = (flow) => new Set((flow.edges || []).map((e) => `${e.source}->${e.target}@${e.sourceHandle || 'default'}`));

async function mouseClick(page, x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}
async function pressKey(page, key, code, vk, modifiers = 0) {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
}
const rectCenter = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };

let app = null;
const main = async () => {
  console.log('== 准备：清理旧实例 ==');
  try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* 没在运行更好 */ }
  const clean = await waitFor(async () => !(await portBusy(PORT)), 15000, 500);
  if (!check('9421 端口空闲', clean)) throw new Error('残留实例仍在运行，先手动关掉');
  if (!fs.existsSync(EXE)) throw new Error('找不到打包版：' + EXE);

  console.log('\n== 启动打包版 ==');
  app = spawn(EXE, [`--remote-debugging-port=${PORT}`], { detached: true, stdio: 'ignore' });
  app.unref();
  const editor = await waitFor(async () => {
    try {
      const l = await getJson(`http://127.0.0.1:${PORT}/json/list`);
      return l.find((t) => t.type === 'page' && /index\.html/.test(t.url || '') && !/taskId=/.test(t.url || '')) || null;
    } catch { return null; }
  }, 40000);
  if (!check('打包版渲染进程就绪', !!editor, editor?.url)) return 0;
  const page = cdp(editor.webSocketDebuggerUrl);
  await page.ready; await page.send('Runtime.enable');
  await sleep(1800);
  await js(page, injectHelpers);

  const rows = () => inPage(page, listRows);
  const outline = (list) => list.map((r) => `${r.num}${r.title.split(' ')[0]}${r.nest ? '(' + r.nest.replace(/ 空$/, '') + ')' : ''}`).join(' > ');
  // 组件库默认只展开三组，其余要靠搜索才出现在面板里（「输出日志」就在收起的「系统交互」里）
  const search = async (text) => {
    const ok = await inPage(page, setPaletteSearch, text);
    if (!ok) {
      const state = await inPage(page, () => ({
        shell: !!document.querySelector('.app-shell'),
        inputs: Array.from(document.querySelectorAll('input')).map((i) => i.placeholder || i.className.slice(0, 24)),
        bodyLen: document.body.innerText.length,
        head: (document.body.innerText || '').slice(0, 120),
      }));
      throw new Error(`组件库里找不到搜索框：${JSON.stringify(state)}\n    页面异常：${JSON.stringify(page.errors.slice(-4))}`);
    }
    await sleep(350);
  };
  let r = [];

  // ── A. 切到清单：空状态 ─────────────────────────────────────────────
  console.log('\n== A. 清单的空状态 → 拖进第一个组件 ==');
  check('编辑区顶栏有「画布 / 清单」切换', await inPage(page, () =>
    ['画布', '清单'].every((t) => Array.from(document.querySelectorAll('.editor-head .rpa-seg__btn')).some((b) => (b.textContent || '').includes(t)))));
  check('点「清单」切到清单模式', await inPage(page, clickHeadButton, '清单'));
  await sleep(700);
  check('切换后画布卸载、清单挂上', await inPage(page, () => !document.querySelector('.react-flow') && !!document.querySelector('.fl-scroll')));
  check('空流程显示「开始」+ 投放区 +「结束」', await inPage(page, () =>
    !!document.querySelector('.fl-start') && !!document.querySelector('.fl-zone--empty .fl-zone__hint') && !!document.querySelector('.fl-end')));

  await search('输出日志');
  const dA = await inPage(page, dragInList, { kind: 'palette', label: '输出日志' }, '', '', 0);
  await sleep(450);
  r = await rows();
  check('「输出日志」拖进空的流程：成为第 1 步', dA.ok && r.length === 1 && r[0].num === '1' && r[0].title.includes('输出日志'), `${JSON.stringify(dA)} ${outline(r)}`);
  const idA = r[0]?.id;

  // ── B. 循环 + 条件 + 两支 ────────────────────────────────────────────
  console.log('\n== B. 双击加块 → 往块里拖 ==');
  await search('For循环');
  check('双击组件库的「For循环」', await inPage(page, dblClickPalette, 'For循环'));
  await sleep(500);
  r = await rows();
  check('「For循环」加到末尾，成为第 2 步', r.length === 2 && r[1].num === '2' && r[1].title.includes('For循环'), outline(r));
  const idLoop = r[1]?.id;
  check('空块显示成「拖拽组件到这里」的投放区', await inPage(page, (id) => {
    const z = document.querySelector(`.fl-zone--empty[data-parent="${id}"][data-handle="loop"]`);
    return !!z && (z.textContent || '').includes('拖拽组件到这里');
  }, idLoop));

  await search('输出日志');
  const dB = await inPage(page, dragInList, { kind: 'palette', label: '输出日志' }, idLoop, 'loop', 0);
  await sleep(450);
  r = await rows();
  check('拖进空的「循环体」：成为 2.1', dB.ok && r.length === 3 && r[2].num === '2.1' && r[2].nest.includes('循环体'), `${JSON.stringify(dB)} ${outline(r)}`);
  const idB = r[2]?.id;

  await search('条件判断');
  const dC = await inPage(page, dragInList, { kind: 'palette', label: '条件判断' }, idLoop, 'loop', 1);
  await sleep(450);
  r = await rows();
  check('「条件判断」插在循环体里 2.1 的后面：成为 2.2', dC.ok && r.length === 4 && r[3].num === '2.2' && r[3].title.includes('条件判断'), `${JSON.stringify(dC)} ${outline(r)}`);
  const idCond = r[3]?.id;
  const condBlocks = await inPage(page, (id) => ['true', 'false'].map((h) => !!document.querySelector(`.fl-zone--empty[data-parent="${id}"][data-handle="${h}"]`)), idCond);
  check('它带着「满足 / 不满足」两个空块', condBlocks.every(Boolean) && r[3].nest.includes('循环体'), JSON.stringify(condBlocks));

  await search('输出日志');
  const dD = await inPage(page, dragInList, { kind: 'palette', label: '输出日志' }, idCond, 'true', 0);
  await search('等待/延时');
  const dE = await inPage(page, dragInList, { kind: 'palette', label: '等待/延时' }, idCond, 'false', 0);
  await sleep(500);
  r = await rows();
  check('「满足」里放一步 → 2.2.1', dD.ok && r.length === 6 && r[4].num === '2.2.1' && r[4].nest.includes('满足') && r[4].title.includes('输出日志'), `${JSON.stringify(dD)} ${outline(r)}`);
  check('「不满足」里放一步 → 2.2.2', dE.ok && r[5].num === '2.2.2' && r[5].nest.includes('不满足') && r[5].title.includes('等待'), `${JSON.stringify(dE)}`);
  const idD = r[4]?.id, idE = r[5]?.id;
  check('拖动时有插入线指明落点', dA.indicator && dB.indicator && dC.indicator && dD.indicator && dE.indicator);

  // ── C. 双击加到末尾，再拖进块里 ──────────────────────────────────────
  console.log('\n== C. 双击加到末尾 → 拖进循环体末尾 ==');
  await search('输出日志');
  await inPage(page, dblClickPalette, '输出日志');
  await sleep(500);
  r = await rows();
  check('双击加到流程末尾：成为第 3 步', r.length === 7 && r[6].num === '3' && r[6].nest === '', outline(r));
  const idR = r[6]?.id;
  const dMove = await inPage(page, dragInList, { kind: 'row', id: idR }, idLoop, 'loop', 2);
  await sleep(500);
  r = await rows();
  check('把第 3 步拖进循环体末尾：变成 2.3，主流程只剩 2 步', dMove.ok && r.length === 7 && r[6].id === idR && r[6].num === '2.3' && r[6].nest.includes('循环体'), `${JSON.stringify(dMove)} ${outline(r)}`);
  const dSelf = await inPage(page, dragInList, { kind: 'row', id: idLoop }, idLoop, 'loop', 0);
  await sleep(450);
  r = await rows();
  check('不能把块拖进它自己里面（清单不变）', r.length === 7 && r[1].id === idLoop && r[1].nest === '' && r[6].id === idR, outline(r));

  // ── D. 以「流程结束」收尾时，加到末尾落在它前面 ───────────────────────
  console.log('\n== D. 「流程结束」前面的那一步 ==');
  await search('流程结束');
  await inPage(page, dblClickPalette, '流程结束');
  await sleep(500);
  r = await rows();
  check('双击「流程结束」加到末尾：第 3 步', r.length === 8 && r[7].num === '3' && r[7].title.includes('流程结束'), outline(r));
  const idEnd = r[7]?.id;
  await search('输出日志');
  await inPage(page, dblClickPalette, '输出日志');
  await sleep(500);
  r = await rows();
  check('再加一步落在「流程结束」前面：3 = 新步骤，4 = 流程结束', r.length === 9 && r[7].num === '3' && r[7].title.includes('输出日志') && r[8].num === '4' && r[8].id === idEnd, outline(r));
  const idF = r[7]?.id;
  console.log('  清单：' + outline(r));

  // ── E. 导出流程 JSON，核对连线 ────────────────────────────────────────
  console.log('\n== E. 连线就是清单显示的结构 ==');
  // 真实走工具栏「导出 ▾ → 导出流程文件」。只拦「浏览器把 Blob 写盘」这一段
  // （Electron 的下载会弹原生保存框，CDP 也拦不住），拿到的仍然是应用自己 saveWorkflow() 序列化出来的字节。
  await js(page, `(() => {
    window.__flowText = null;
    const origCreate = URL.createObjectURL.bind(URL);
    URL.createObjectURL = function (blob) {
      try { if (blob && typeof blob.text === 'function') blob.text().then((t) => { window.__flowText = t; }); } catch (e) { /* ignore */ }
      return origCreate(blob);
    };
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.hasAttribute('download')) return; // 不真的走下载（测试会话里不弹保存框）
      return origClick.apply(this, arguments);
    };
    return 'hooked';
  })()`);
  if (process.env.E2E_DEBUG) console.log('  [debug] 装完拦截: ' + JSON.stringify(await inPage(page, () => ({
    hooked: String(URL.createObjectURL).includes('__flowText'),
    anchorHooked: !String(HTMLAnchorElement.prototype.click).includes('native code'),
  }))));
  const exportBtn = await inPage(page, () => window.__lm.rectCenter(Array.from(document.querySelectorAll('.app-toolbar button')).find((x) => (x.textContent || '').includes('导出'))));
  await mouseClick(page, exportBtn.x, exportBtn.y);
  await sleep(900);
  const menuItem = await waitFor(async () => inPage(page, () => {
    const i = Array.from(document.querySelectorAll('.ant-dropdown-menu-item')).find((x) => (x.textContent || '').includes('导出流程文件'));
    return i ? window.__lm.rectCenter(i) : null;
  }), 4000, 400);
  if (check('「导出 ▾」里有「导出流程文件」', !!menuItem, JSON.stringify(menuItem))) {
    await mouseClick(page, menuItem.x, menuItem.y);
    await sleep(900);
    if (!(await js(page, `!!window.__flowText`))) {
      await inPage(page, () => { const i = Array.from(document.querySelectorAll('.ant-dropdown-menu-item')).find((x) => (x.textContent || '').includes('导出流程文件')); if (i) i.click(); });
    }
    if (process.env.E2E_DEBUG) {
      console.log('  [debug] 导出后状态: ' + JSON.stringify(await inPage(page, () => ({
        hooked: String(URL.createObjectURL).includes('__flowText'),
        got: typeof window.__flowText,
        saved: document.body.textContent.includes('流程已保存'),
        menus: Array.from(document.querySelectorAll('.ant-dropdown')).map((d) => (d.className || '') + '|' + (d.textContent || '').slice(0, 20)),
        inputs: Array.from(document.querySelectorAll('input')).map((i) => i.placeholder),
        modals: Array.from(document.querySelectorAll('.ant-modal-wrap')).filter((w) => w.style.display !== 'none').map((w) => (w.querySelector('.ant-modal-title') || {}).textContent),
        href: location.href.slice(0, 60),
      }))));
    }
  }
  const rawFlow = await waitFor(async () => js(page, `window.__flowText`), 12000, 400);
  let flow = null;
  try { flow = rawFlow ? JSON.parse(rawFlow) : null; } catch { flow = null; }
  check('导出流程文件：拿到应用自己序列化的流程 JSON', !!flow && Array.isArray(flow.nodes) && flow.nodes.length === 10, `nodes=${flow?.nodes?.length}（9 步 + 开始）`);
  if (flow) {
    const E = edgeSetOf(flow);
    const has = (s, t, h = 'default') => E.has(`${s}->${t}@${h}`);
    const all = [
      has('start', idA), has(idA, idLoop), has(idLoop, idB, 'loop'), has(idB, idCond),
      has(idCond, idD, 'true'), has(idCond, idE, 'false'), has(idCond, idR, 'done'), has(idLoop, idF, 'done'), has(idF, idEnd),
    ];
    check('9 根连线与清单一一对应（主流程 → 循环体 → 条件两支 → 条件块结束后继续 → 循环完成后继续）', all.every(Boolean) && E.size === 9, JSON.stringify([...E].sort()));
    check('每个节点在画布上都有坐标（切回画布能看到）', flow.nodes.every((n) => Number.isFinite(n.position?.x) && Number.isFinite(n.position?.y)));
  }

  // ── F. 填参数，真跑一遍 ──────────────────────────────────────────────
  console.log('\n== F. 按清单的顺序真的跑起来 ==');
  const fill = async (id, label, value) => {
    await inPage(page, selectRow, id);
    await sleep(380);
    return inPage(page, setPropField, label, value);
  };
  const fills = {
    loop: await fill(idLoop, '循环次数', '2'),
    cond: await fill(idCond, '判断条件', '{{i}} === 1'),
    wait: await fill(idE, '等待时间', '60'),
    a: await fill(idA, '日志内容', '清单A-最前面'),
    b: await fill(idB, '日志内容', '清单B-循环体第{{i}}轮'),
    d: await fill(idD, '日志内容', '清单D-满足'),
    rr: await fill(idR, '日志内容', '清单R-循环体最后'),
    f: await fill(idF, '日志内容', '清单F-循环之后'),
  };
  check('在属性面板里把 8 个参数填进去', Object.values(fills).every((v) => v === 'ok'), JSON.stringify(fills));
  await sleep(500);
  check('卡片上的摘要跟着参数变（循环次数 2）', (await inPage(page, rowText, idLoop)).includes('循环次数2'), await inPage(page, rowText, idLoop));

  const runBtn = await inPage(page, () => {
    const b = Array.from(document.querySelectorAll('.app-toolbar button')).find((x) => (x.textContent || '').replace(/\s+/g, '') === '运行');
    return b ? window.__lm.rectCenter(b) : null;
  });
  check('工具栏有「运行」按钮', !!runBtn, JSON.stringify(runBtn));
  await mouseClick(page, runBtn.x, runBtn.y);
  const done = await waitFor(async () => inPage(page, () => (document.body.textContent || '').includes('流程运行完成')), 30000, 400);
  check('流程跑完（日志里出现「流程运行完成」）', !!done);
  await sleep(500);
  const lines = await inPage(page, logLines);
  const text = lines.join('\n');
  const count = (s) => text.split(s).length - 1;
  const first = (s) => text.indexOf(s);
  // 第 0 轮：B → 不满足（等待）→ R；第 1 轮：B → 满足（D）→ R；然后循环之后：F
  const orderOk = first('清单A-最前面') >= 0
    && first('清单A-最前面') < first('清单B-循环体第0轮')
    && first('清单B-循环体第0轮') < first('清单R-循环体最后')
    && first('清单R-循环体最后') < first('清单B-循环体第1轮')
    && first('清单B-循环体第1轮') < first('清单D-满足')
    && first('清单D-满足') < text.lastIndexOf('清单R-循环体最后')
    && text.lastIndexOf('清单R-循环体最后') < first('清单F-循环之后');
  check('执行顺序 = 清单从上到下（A → 第 0 轮 B/等待/R → 第 1 轮 B/D/R → F）', orderOk,
    `A=${first('清单A-最前面')} B0=${first('清单B-循环体第0轮')} R×${count('清单R-循环体最后')} B1=${first('清单B-循环体第1轮')} D=${first('清单D-满足')} F=${first('清单F-循环之后')}`);
  check('循环体只跑了两轮，等待只在「不满足」的第 0 轮走了一次', count('清单B-循环体第') === 2 && count('等待 60ms') === 1, `B×${count('清单B-循环体第')} 等待×${count('等待 60ms')}`);
  console.log('  运行日志: ' + lines.filter((l) => /清单[ABDRF]-/.test(l)).join(' / '));
  r = await rows();
  check('每一步卡片上都留了「上次运行」的结果', r.length === 9 && r.every((x) => x.hasResult), `${r.filter((x) => x.hasResult).length}/${r.length}`);
  check('状态胶囊显示「已完成」', await inPage(page, () => /已完成/.test((document.querySelector('.app-toolbar .rpa-status-pill') || {}).textContent || '')));

  // ── G. 删除与撤销 ────────────────────────────────────────────────────
  console.log('\n== G. Delete 删除 → Ctrl+Z 撤销 ==');
  await inPage(page, selectRow, idR);
  await sleep(350);
  await pressKey(page, 'Delete', 'Delete', 46);
  await sleep(550);
  r = await rows();
  check('按 Delete 删掉「循环体最后」这一步（其余不动）', r.length === 8 && !r.some((x) => x.id === idR) && r[5].id === idE, outline(r));
  await pressKey(page, 'z', 'KeyZ', 90, 2);
  await sleep(550);
  r = await rows();
  check('Ctrl+Z 撤销：这一步回到循环体里（2.3）', r.length === 9 && r[6].id === idR && r[6].num === '2.3', outline(r));

  await inPage(page, selectRow, idLoop);
  await sleep(350);
  await pressKey(page, 'Delete', 'Delete', 46);
  await sleep(700);
  const confirmText = await inPage(page, () => {
    const m = Array.from(document.querySelectorAll('.ant-modal-confirm')).pop();
    return m ? (m.textContent || '').replace(/\s+/g, ' ') : '';
  });
  check('删带内容的块先弹确认，并说清里面有几步', /删除这个块/.test(confirmText) && /5 个步骤/.test(confirmText), confirmText.slice(0, 90));
  await inPage(page, () => {
    const b = Array.from(document.querySelectorAll('.ant-modal-confirm-btns button')).find((x) => (x.textContent || '').replace(/\s+/g, '') === '删除');
    if (b) b.click();
  });
  await sleep(650);
  r = await rows();
  check('确认后整块一起删（含里面 5 步），主流程接得上：A → F → 结束', r.length === 3 && r.map((x) => x.id).join() === `${idA},${idF},${idEnd}`, outline(r));
  await pressKey(page, 'z', 'KeyZ', 90, 2);
  await sleep(550);
  r = await rows();
  check('Ctrl+Z 把整块撤回来', r.length === 9 && r[6].id === idR, outline(r));

  // ── H. 画布 ↔ 清单 ───────────────────────────────────────────────────
  console.log('\n== H. 画布 ↔ 清单 ==');
  await inPage(page, clickHeadButton, '画布');
  await sleep(1000);
  const canvasNodes = await inPage(page, () => document.querySelectorAll('.react-flow__node').length);
  check('切到画布：节点数 = 清单里的步骤数 + 开始', canvasNodes === 10, `canvas=${canvasNodes}`);
  check('画布顶栏有「整理布局 / 适应画布」', await inPage(page, clickHeadButton, '整理布局'));
  await sleep(1000);
  const laid = await inPage(page, () => Array.from(document.querySelectorAll('.react-flow__node')).map((n) => {
    const m = /translate\(\s*([-0-9.]+)px,\s*([-0-9.]+)px\)/.exec(n.style.transform || n.parentElement?.style.transform || '');
    return m ? { x: Math.round(Number(m[1])), y: Math.round(Number(m[2])) } : null;
  }).filter(Boolean));
  check('整理布局后节点分到了不止一列（分支缩进到右边，和清单是同一个形状）', laid.length === 10 && new Set(laid.map((p) => p.x)).size >= 2, JSON.stringify(laid));

  // 画布上拖一个组件：流程有多个末尾 → 不自动连线 → 清单里归到「未接入」
  await search('输出日志');
  const dCanvas = await inPage(page, dragPaletteToPane, '输出日志', { type: 'system.log', label: '输出日志', category: 'system', icon: '📢', color: '#d4380d' });
  await sleep(700);
  check('画布上拖入一个不接线的节点（流程有多个末尾，不猜）', dCanvas.ok && (await inPage(page, () => document.querySelectorAll('.react-flow__node').length)) === 11, JSON.stringify(dCanvas));
  await search('');
  await inPage(page, clickHeadButton, '清单');
  await sleep(1000);
  r = await rows();
  const known = [idA, idLoop, idB, idCond, idD, idE, idR, idF, idEnd];
  const orphan = r.find((x) => !known.includes(x.id));
  const orphanShown = orphan
    ? await inPage(page, (id) => !!document.querySelector(`.fl-orphans .fl-step-wrap[data-step="${id}"]`) && /未接入流程的步骤/.test(document.querySelector('.fl-orphans__head')?.textContent || ''), orphan.id)
    : false;
  check('没接进流程的步骤在清单里单列「未接入流程的步骤」', r.length === 10 && !!orphan && orphanShown, outline(r));
  if (orphan) {
    const dBack = await inPage(page, dragInList, { kind: 'row', id: orphan.id }, '', '', 3);
    await sleep(550);
    r = await rows();
    const noOrphans = await inPage(page, () => !document.querySelector('.fl-orphans'));
    check('把它拖回流程末尾：落在「流程结束」前面，成为第 4 步',
      dBack.ok && r.length === 10 && r[8].id === orphan.id && r[8].num === '4' && r[9].id === idEnd && r[9].num === '5' && noOrphans, outline(r));
  }

  // ── I. 主题 ──────────────────────────────────────────────────────────
  console.log('\n== I. 浅色 / 深色主题 ==');
  const theme = () => inPage(page, () => document.documentElement.dataset.theme || '');
  const toggleTheme = () => inPage(page, () => { const b = document.querySelector('.app-toolbar .icon-btn'); if (!b) return false; b.click(); return true; });
  const t0 = await theme();
  check('默认是浅色主题', t0 === 'light', t0);
  await toggleTheme(); await sleep(350);
  check('点一下切到深色，并记住选择', (await theme()) === 'dark' && (await js(page, `localStorage.getItem('free-rpa.theme')`)) === 'dark');
  await toggleTheme(); await sleep(350);
  check('再点一下切回浅色', (await theme()) === 'light');

  console.log('\n== 清理 ==');
  page.close();
  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  return failed === 0 ? 0 : 1;
};

main()
  .then((code) => {
    try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
    process.exit(code ?? (failed === 0 ? 0 : 1));
  })
  .catch((err) => {
    console.error('\n脚本异常: ' + (err?.stack || err));
    try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
    process.exit(2);
  });
