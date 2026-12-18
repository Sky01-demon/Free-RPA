// 真机验证（打包版 exe，全走真实界面）：工具栏「插件 ▾」两个入口到底给用户看了什么。用法：
//   node scripts/e2e-plugin-menu.cjs
// 覆盖打包版路径：FREE_RPA_EXE="C:/path/to/Free-RPA.exe" node scripts/e2e-plugin-menu.cjs
//   1. 插件 ▾ → 检测安装状态：必须逐浏览器如实回报（装入/注册/浏览器内真实状态/阻止记录/拾取服务），
//      不允许出现笼统的「检测完成」；被浏览器锁死时要给出可行动的下一步。
//   2. 插件 ▾ → 一键安装插件到 Chrome：必须报告真实结果（新版浏览器把非商店插件标为可疑安装、
//      开关置灰时不能说「已成功」），并给出「免启用拾取浏览器」这类可用出路。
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
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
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
// 真机走一遍「插件 ▾ → 检测安装状态 / 一键安装」，把界面上真实显示的内容抓出来。
let app = null;
const menuClick = async (label) => {
  // 打开「插件 ▾」下拉
  const trigger = await js(page, `(() => {
    const b = Array.from(document.querySelectorAll('button')).find(x => (x.textContent || '').trim().startsWith('插件'));
    return b ? __t.rect(b) : null;
  })()`);
  if (!trigger) return { err: 'no 插件 button' };
  // antd Dropdown 默认 hover 触发：先真的移过去，再点一下（两次机会）
  let item = null;
  for (let attempt = 0; attempt < 2 && !item; attempt++) {
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: trigger.x, y: trigger.y, buttons: 0 });
    await sleep(500);
    if (attempt === 1) { await mouseClick(page, trigger.x, trigger.y); }
    item = await waitFor(async () => await js(page, `(() => {
      const it = Array.from(document.querySelectorAll('.ant-dropdown-menu-item')).find(x => (x.textContent || '').includes(${JSON.stringify(label)}));
      return it ? __t.rect(it) : null;
    })()`), 5000, 400);
  }
  if (!item) {
    const all = await js(page, `Array.from(document.querySelectorAll('.ant-dropdown-menu-item')).map(x => (x.textContent || '').trim())`);
    return { err: 'no menu item', items: all };
  }
  await mouseClick(page, item.x, item.y);
  return { ok: true };
};
const modalText = async (waitMs = 25000) => waitFor(async () => {
  const t = await js(page, `(() => { const b = document.querySelector('.ant-modal-body'); return b ? (b.textContent || '') : null; })()`);
  return t && t.trim() ? t : null;
}, waitMs, 700);
const closeModal = async () => {
  for (let i = 0; i < 4; i++) {
    const gone = !(await js(page, `!!document.querySelector('.ant-modal-body')`));
    if (gone) return true;
    // 先点关闭 X / 最后一个页脚按钮，再不行就按 Esc
    const b = await js(page, `(() => { const x = document.querySelector('.ant-modal-close') || Array.from(document.querySelectorAll('.ant-modal-footer button')).pop(); return x ? __t.rect(x) : null; })()`);
    if (b) { await mouseClick(page, b.x, b.y); await sleep(600); }
    if (await js(page, `!!document.querySelector('.ant-modal-body')`)) {
      for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await sleep(700);
    }
  }
  return !(await js(page, `!!document.querySelector('.ant-modal-body')`));
};

let page = null;
(async () => {
  console.log('== 准备：清干净并启动打包版 ==');
  try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch {}
  if (!await waitFor(async () => !(await portBusy(PORT)), 20000, 500)) throw new Error('残留实例');
  app = spawn(EXE, [`--remote-debugging-port=${PORT}`], { detached: true, stdio: 'ignore' });
  app.unref();
  // 无论后面哪条路径退出（跑完 / 提前 return / 抛错）都要清干净：
  // 残留实例会占住调试端口，还会锁住 release 目录让下一次构建失败（真被卡过）
  process.on('exit', () => { try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ } });
  const appTarget = await waitFor(async () => {
    try { const l = await getJson(`http://127.0.0.1:${PORT}/json/list`); return l.find(t => t.type === 'page' && /index\.html/.test(t.url || '')) || null; } catch { return null; }
  }, 45000);
  if (!check('打包版渲染进程就绪', !!appTarget, appTarget?.url)) return;
  page = cdp(appTarget.webSocketDebuggerUrl);
  await page.ready; await page.send('Runtime.enable');
  await js(page, HELPERS, false);
  await sleep(2500);

  // ---------- 1. 插件 ▾ → 检测安装状态 ----------
  console.log('\n== 1. 插件 ▾ → 检测安装状态 ==');
  const c1 = await menuClick('检测安装状态');
  check('菜单项「检测安装状态」可点', !!c1.ok, JSON.stringify(c1).slice(0, 200));
  const m1 = await modalText();
  check('检测状态：界面显示的是逐浏览器真实状态（不是笼统"检测完成"）', /浏览器内状态/.test(String(m1 || '')));
  check('弹出了状态对话框', !!m1);
  console.log('  --- 界面实际显示 ---\n' + String(m1 || '').replace(/\s+/g, ' ').slice(0, 1200) + '\n  --------------------');
  if (m1) {
    // 「具体且能行动」的结论词表：本机实测过的真实状态都会命中一种 ——
    //   置灰/非商店/可疑（非商店插件被浏览器禁用）、已移除/阻止记录（external_uninstalls 挡住重装）、
    //   重启/退出浏览器（注册表要等下次启动才读）、启用（在扩展页点一次）、免启用拾取浏览器（兜底路径）
    check('如实报告「非商店插件开关被置灰」这一类结论或给出可行动按钮',
      /置灰|非商店|可疑|免启用拾取浏览器|启用|已移除|阻止记录|重启|退出浏览器|扩展页/.test(String(m1)));
  }
  check('关掉状态对话框（后续步骤才能点菜单）', await closeModal());

  // ---------- 2. 插件 ▾ → 一键安装插件到 Chrome ----------
  console.log('\n== 2. 插件 ▾ → 一键安装插件到 Chrome ==');
  const c2 = await menuClick('一键安装插件到 Chrome');
  check('菜单项「一键安装插件到 Chrome」可点', !!c2.ok, JSON.stringify(c2).slice(0, 200));
  const m2 = await modalText(40000);
  check('安装后弹出了结果对话框', !!m2);
  check('弹出的确实是安装结果（不是上一次的检测对话框残留）', !!m2 && String(m2) !== String(m1), '与检测对话框相同=' + (String(m2) === String(m1)));
  console.log('  --- 界面实际显示 ---\n' + String(m2 || '').replace(/\s+/g, ' ').slice(0, 1500) + '\n  --------------------');
  if (m2) {
    const t = String(m2);
    check('结果里说清了浏览器真实状态（不是笼统的"已成功"）', /装入|已装|可疑|置灰|非商店|启用|重启|阻止/.test(t));
    check('给出了可用的下一步（免启用拾取浏览器 / 打开扩展页 / 其它按钮）', /免启用|拾取浏览器|扩展页|下一步|按钮/.test(t));
  }
  await closeModal();

  console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('异常', e); process.exit(2); });
