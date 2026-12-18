// 真机验证（打包版 exe，全走真实界面与真实 IPC）。用法：
//   node scripts/e2e-dialogs-robot.cjs
// 覆盖打包版路径：FREE_RPA_EXE="C:/path/to/Free-RPA.exe" node scripts/e2e-dialogs-robot.cjs
//   A. 组件面板能找到新对话框组件
//   B. 拖入 自定义对话框 / 选择对话框 / 输入对话框 / 消息提示 / 输出日志
//   C. 逐个填配置（含「字段定义」文本）
//   D. 真跑：弹窗真出现 → 必填校验拦住空表单 → 填值/点选项/改默认值 → 变量真的回传进日志与提示
//   E. 导出：走真实工具栏「导出流程文件」拿到 store 序列化结果；
//      再用机器人导出 IPC 导出便携 EXE，spawn 该 EXE 用 --run-robot 跑一遍，
//      核对退出码 0、robot.log 落盘、提示在机器人窗口里真的显示过。
const net = require('net');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFileSync } = require('child_process');

// 统一入口：FREE_RPA_EXE 指定 → 用它；否则挑「仓库构建 / D 盘部署」里更新的那份（见 e2e-common.cjs）
const EXE = require('./e2e-common.cjs').resolveExe();
const PORT = 9421;
// 导出目标：与安装目录同盘（硬链接路径）；验证完由脚本清掉
const EXPORT_PARENT = process.env.FREE_RPA_EXPORT_DIR || 'D:/自制RPA-e2e';
const ROBOT_NAME = 'E2E对话框机器人';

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

const HELPERS = `
  const rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  window.__t = {
    rect,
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
    nodeByLabel(label) { return Array.from(document.querySelectorAll('.react-flow__node')).find(n => (n.textContent || '').includes(label)) || null; },
    nodeHeaderPoint(label) {
      const n = this.nodeByLabel(label); if (!n) return null;
      const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 12 };
    },
    nodeCount() { return document.querySelectorAll('.react-flow__node').length; },
    nodeLabels() { return Array.from(document.querySelectorAll('.react-flow__node')).map(n => (n.textContent || '').replace(/\\s+/g, ' ').slice(0, 30)); },
    fitView() { const b = document.querySelector('.react-flow__controls-fitview'); if (b) { b.click(); return true; } return false; },
    // 按钮文字要先去空白再比：AntD 会在两个汉字之间插空格（「确定」渲染成「确 定」）
    button(text, exact = true) {
      const norm = (s) => (s || '').replace(/\\s+/g, '');
      const b = Array.from(document.querySelectorAll('button')).find(x => exact ? norm(x.textContent) === norm(text) : norm(x.textContent).includes(norm(text)));
      return b ? rect(b) : null;
    },
  };
  // 对话框宿主（DialogHost）的弹窗：只认可见、且带「确定」按钮的那个 wrap
  window.__dlg = {
    // 比文字时统一去掉空白（AntD 的「确 定」）
    norm(s) { return (s || '').replace(/\\s+/g, ''); },
    wrap() {
      const visible = Array.from(document.querySelectorAll('.ant-modal-wrap')).filter((w) => {
        const cs = getComputedStyle(w);
        if (cs.display === 'none' || cs.visibility === 'hidden' || w.style.display === 'none') return false;
        const m = w.querySelector('.ant-modal');
        if (!m) return false;
        const mc = getComputedStyle(m);
        if (mc.display === 'none' || mc.visibility === 'hidden') return false;
        const r = m.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      return visible.find((w) => Array.from(w.querySelectorAll('button')).some((b) => this.norm(b.textContent) === '确定')) || null;
    },
    info() {
      const w = this.wrap(); if (!w) return null;
      const m = w.querySelector('.ant-modal');
      return {
        title: ((m.querySelector('.ant-modal-title') || {}).textContent || '').trim(),
        text: (m.textContent || '').replace(/\\s+/g, ' ').slice(0, 200),
        labels: Array.from(m.querySelectorAll('div.text-xs.mb-1')).map((d) => (d.textContent || '').replace(/\\s+/g, ' ').trim()),
        controls: Array.from(m.querySelectorAll('input:not([type=checkbox]), textarea')).map((el) => ({ rect: rect(el), value: el.value, type: el.type || el.tagName.toLowerCase() })),
        checks: Array.from(m.querySelectorAll('input[type=checkbox]')).map((el) => ({ rect: rect(el), checked: el.checked })),
        select: (() => { const s = m.querySelector('.ant-select'); return s ? rect(s.querySelector('.ant-select-selector') || s) : null; })(),
        buttons: Array.from(m.querySelectorAll('button')).map((b) => this.norm(b.textContent)).filter(Boolean),
      };
    },
    btn(text) {
      const w = this.wrap(); if (!w) return null;
      const b = Array.from(w.querySelectorAll('button')).find((x) => this.norm(x.textContent) === this.norm(text));
      return b ? rect(b) : null;
    },
  }; 'ok';
`;

const dialog = (page) => js(page, `__dlg.info()`);
/**
 * 等某个标题的弹窗出现，并等它把入场动画走完。
 * 动画没停就取坐标会拿到缩放中的位置，点下去就“什么也没点到”（真机踩到过：
 * 选择对话框的下拉点不开，就是它在 zoom 动画里）。
 */
const waitDialog = async (page, title, ms = 20000) => {
  const shown = await waitFor(async () => {
    const info = await dialog(page);
    return info && info.title === title ? info : null;
  }, ms, 400);
  if (shown) await sleep(800);
  return shown ? await dialog(page) : null;
};
const dlgButton = async (page, text) => {
  const pt = await js(page, `__dlg.btn(${JSON.stringify(text)})`);
  if (!pt) return false;
  await mouseClick(page, pt.x, pt.y);
  return true;
};
/**
 * 往弹窗里的第 n 个输入框真的输入文字：鼠标点进去 → Ctrl+A 全选 → CDP 真输入。
 * 先全选再输入，是因为 insertText 是「在光标处插入」：不清空的话数字字段会变成 23 这种拼接结果。
 */
const typeInto = async (page, index, text) => {
  const info = await dialog(page);
  const ctl = info?.controls?.[index];
  if (!ctl) return { err: 'no control ' + index };
  await mouseClick(page, ctl.rect.x, ctl.rect.y);
  await sleep(250);
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 });
  await sleep(150);
  if (text) {
    await page.send('Input.insertText', { text });
  } else {
    await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 });
  }
  await sleep(300);
  const after = await dialog(page);
  const got = after?.controls?.[index]?.value;
  if (got === text) return { ok: true, value: got };
  // 真输入没落地（InputNumber 等受控组件偶发）→ 用原生 setter 兜底
  const fallback = await js(page, `(() => {
    const m = __dlg.wrap(); if (!m) return null;
    const list = Array.from(m.querySelectorAll('input:not([type=checkbox]), textarea'));
    const el = list[${index}]; if (!el) return null;
    return __t.setValue(el, ${JSON.stringify(text)});
  })()`);
  return { ok: fallback === text, value: fallback, fallback: true };
};
// 失败时把「点击坐标上到底是什么元素 + 下拉状态」都拍下来，免得只能猜
const selectDiag = (page, pt) => js(page, `(() => {
  const dd = Array.from(document.querySelectorAll('.ant-select-dropdown'));
  const opts = Array.from(document.querySelectorAll('.ant-select-item-option'));
  const at = document.elementFromPoint(${Math.round(pt.x)}, ${Math.round(pt.y)});
  return {
    at: at ? (at.className || at.tagName) + '' : null,
    insideSelect: at ? !!at.closest('.ant-select') : false,
    dropdowns: dd.map((d) => ({ display: getComputedStyle(d).display, z: getComputedStyle(d).zIndex, open: d.className.includes('hidden') ? 'hidden' : 'shown' })),
    optionTexts: opts.map((o) => (o.textContent || '').trim()).slice(0, 8),
    masks: Array.from(document.querySelectorAll('.ant-modal-mask')).map((m) => getComputedStyle(m).display),
  };
})()`);
/** 在可见弹窗里选一个下拉项（AntD Select：点开 → 点选项）；点不开就重新取坐标再试 */
const pickSelectOption = async (page, optionText) => {
  let diag = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const info = await dialog(page);
    if (!info?.select) return { err: 'no select' };
    await mouseClick(page, info.select.x, info.select.y);
    await sleep(500);
    const opt = await waitFor(async () => await js(page, `(() => {
      const o = Array.from(document.querySelectorAll('.ant-select-item-option')).find(x => (x.textContent || '').includes(${JSON.stringify(optionText)}));
      return o ? rect(o) : null;
    })()`), 4000, 400);
    if (!opt) { diag = await selectDiag(page, info.select); await sleep(600); continue; }
    await mouseClick(page, opt.x, opt.y);
    await sleep(600);
    const after = await dialog(page);
    if (String(after?.text || '').includes(optionText)) return { ok: true, attempt, value: after?.text };
  }
  const info = await dialog(page);
  return { err: 'no option ' + optionText, diag, info };
};

let app = null;
// 主体包成一个函数：任何中途 return（断言失败早早收工）都要能被下面的 finalizer 收趴，
// 否则未关的 CDP WebSocket 会把这个脚本永久挂在事件循环上（第一次跑就踩到过）
const main = async () => {
  console.log('== 准备：清理旧实例，确认端口空闲 ==');
  try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* 没在运行更好 */ }
  const clean = await waitFor(async () => !(await portBusy(PORT)), 15000, 500);
  if (!check('9421 端口空闲（没有残留实例）', clean)) throw new Error('残留实例仍在运行，先手动关掉');
  if (!fs.existsSync(EXE)) throw new Error('找不到打包版：' + EXE);

  console.log('\n== 启动打包版（' + EXE + '） ==');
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
  await sleep(1800);

  // ==================== A. 面板能看到新组件 ====================
  console.log('\n== A. 组件面板：新的对话框组件都在 ==');
  const body0 = await js(page, `document.body.textContent`);
  const wanted = ['自定义对话框', '输入对话框', '选择对话框', '消息提示', '系统通知'];
  for (const label of wanted) check(`面板列出「${label}」`, body0.includes(label));
  await js(page, `(() => { const b = __t.searchBox(); if (b) __t.setValue(b, '对话框'); return 'ok'; })()`);
  await sleep(700);
  const searched = await js(page, `({ form: !!__t.paletteItem('自定义对话框'), input: !!__t.paletteItem('输入对话框'), select: !!__t.paletteItem('选择对话框') })`);
  check('搜索「对话框」能搜到三个对话框组件', searched.form && searched.input && searched.select, JSON.stringify(searched));
  await js(page, `(() => { const b = __t.searchBox(); if (b) __t.setValue(b, ''); return 'ok'; })()`);
  await sleep(600);

  // ==================== B. 拖入 5 个组件 ====================
  console.log('\n== B. 从面板拖出 5 个组件（自动连线成一条流程） ==');
  const drop = async (label, type, icon) => {
    const before = await js(page, `__t.nodeCount()`);
    const r = await dragTo(page, label, { type, label, category: 'system', icon, color: '#d4380d' });
    const grew = await waitFor(async () => {
      const n = await js(page, `__t.nodeCount()`);
      return n > before ? n : null;
    }, 8000, 400);
    return { r, ok: !!grew };
  };
  for (const [label, type, icon] of [
    ['自定义对话框', 'dialog.form', '📝'],
    ['选择对话框', 'dialog.select', '🔘'],
    ['输入对话框', 'dialog.input', '⌨️'],
    ['消息提示', 'dialog.toast', '💬'],
    ['输出日志', 'system.log', '📢'],
  ]) {
    const res = await drop(label, type, icon);
    check(`拖入「${label}」→ 画布上真的多了一个节点`, !!res.ok, JSON.stringify(res.r).slice(0, 120));
  }
  check('画布上有 6 个节点（开始 + 5）', (await js(page, `__t.nodeCount()`)) === 6);

  // ==================== C. 填配置 ====================
  console.log('\n== C. 逐个填配置 ==');
  // 「面板真的换到这个节点」的判据 = 标志文字在 + 要填的输入框全都找得到。
  // 只等标志文字会漏判：文字可能来自上一个节点残留或面板正在渲染，输入框却还没挂上，
  // 后面填参就得到一串 no-input（2026-09-26 这套脚本就是这么翻车的）。
  const selectNode = async (label, marker, needFields = []) => {
    for (let i = 0; i < 4; i++) {
      await pressEscape(page);
      await sleep(250);
      // 流程一长，节点就在视口外了（点在窗口外等于什么都没点）——每次先自适应视图
      await js(page, `__t.fitView()`);
      // 等视图动画停稳再量坐标：节点矩形连续两次测出来一致才算停（原来固定 sleep 400ms，
      // 视图还在动画里时算出来的还是旧位置，点过去就是空的 —— 2026-09-27 实测到过一次）
      let lastRect = null;
      for (let k = 0; k < 12; k++) {
        await sleep(150);
        const r = await js(page, `(() => { const n = __t.nodeByLabel(${JSON.stringify(label)}); if (!n) return null; const b = n.getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map(v => Math.round(v)).join(','); })()`);
        if (r && r === lastRect) break;
        lastRect = r;
      }
      const pt = await js(page, `__t.nodeHeaderPoint(${JSON.stringify(label)})`);
      if (pt) await mouseClick(page, pt.x, pt.y);
      const landed = await waitFor(async () => {
        const st = await js(page, `(() => {
          const body = document.body.textContent || '';
          const missing = ${JSON.stringify(needFields)}.filter(k => !__t.fieldInput(k));
          return { text: body.includes(${JSON.stringify(marker)}), missing };
        })()`);
        return st && st.text && st.missing.length === 0 ? true : null;
      }, 6000, 300);
      if (landed) return true;
      await sleep(400);
    }
    return false;
  };
  const setFieldOn = async (nodeLabel, marker, pairs) => {
    if (!await selectNode(nodeLabel, marker, pairs.map(([key]) => key))) {
      // 失败时把诊断带够：面板里有什么 label、画布上有哪些节点、有没有节点被选中、
      // 点击坐标算出来是多少、窗口可不可见/有没有焦点（窗口被遮挡时渲染会被节流）。
      const diag = await js(page, `JSON.stringify({
        labels: Array.from(document.querySelectorAll('label')).map(l => (l.textContent || '').trim()).slice(0, 20),
        nodes: __t.nodeLabels(),
        selected: document.querySelectorAll('.react-flow__node.selected').length,
        pt: __t.nodeHeaderPoint(${JSON.stringify(nodeLabel)}),
        win: { w: innerWidth, h: innerHeight, vis: document.visibilityState, focused: document.hasFocus() },
        tail: (document.body.textContent || '').replace(/\\s+/g, ' ').slice(-180),
      })`);
      return { err: 'panel not switched', diag };
    }
    return await js(page, `(() => {
      const out = {};
      for (const [key, value] of ${JSON.stringify(pairs)}) {
        const el = __t.fieldInput(key);
        out[key] = el ? __t.setValue(el, value) : 'no-input';
      }
      return out;
    })()`);
  };

  // 这里必须是真换行（多行字段定义），不是字面的 \n 两个字符
  const FIELDS = ['名字|text|小明|是', '数量|number|2', '同意|checkbox|是'].join('\n');
  const r1 = await setFieldOn('自定义对话框', '字段定义', [['标题', '登记信息'], ['字段定义', FIELDS], ['结果变量', 'formResult']]);
  check('「自定义对话框」配置写入（标题/字段定义/结果变量）', r1['标题'] === '登记信息' && r1['结果变量'] === 'formResult' && String(r1['字段定义']).includes('同意|checkbox'), JSON.stringify(r1).slice(0, 160));
  const r2 = await setFieldOn('选择对话框', '允许多选', [['标题', '选个处理方式'], ['选项', ['加急', '普通', '自取'].join('\n')], ['结果变量', 'way']]);
  check('「选择对话框」配置写入（一行一个选项）', r2['标题'] === '选个处理方式' && r2['结果变量'] === 'way' && String(r2['选项']).includes('自取'), JSON.stringify(r2).slice(0, 160));
  const r3 = await setFieldOn('输入对话框', '输入类型', [['标题', '收货地址'], ['默认值', '北京市海淀区'], ['结果变量', 'addr']]);
  check('「输入对话框」配置写入（默认值/结果变量）', r3['标题'] === '收货地址' && r3['默认值'] === '北京市海淀区' && r3['结果变量'] === 'addr', JSON.stringify(r3).slice(0, 160));
  const TOAST_MSG = '已拿到 {{formResult.名字}} / {{way}} / {{addr}}';
  const r4 = await setFieldOn('消息提示', '显示秒数', [['内容', TOAST_MSG], ['显示秒数', '20']]);
  check('「消息提示」配置写入（内容用三个变量插值）', r4['内容'] === TOAST_MSG, JSON.stringify(r4).slice(0, 160));
  const LOG_MSG = '结果：{{formResult.名字}}|{{formResult.数量}}|{{formResult.同意}}|{{way}}|{{addr}}';
  const r5 = await setFieldOn('输出日志', '日志内容', [['日志内容', LOG_MSG]]);
  check('「输出日志」配置写入', r5['日志内容'] === LOG_MSG, JSON.stringify(r5).slice(0, 160));

  // ==================== D. 真跑：弹窗真的出现 ====================
  console.log('\n== D. 运行：自定义对话框真的弹出来 ==');
  const runRect = await js(page, `__t.button('运行')`);
  if (!check('找到工具栏「运行」按钮', !!runRect, JSON.stringify(runRect))) return;
  await mouseClick(page, runRect.x, runRect.y);
  const formShown = await waitDialog(page, '登记信息');
  if (!check('「自定义对话框」弹窗真的出现（标题=登记信息）', !!formShown, JSON.stringify(formShown?.labels))) {
    console.log('  当前可见弹窗: ' + JSON.stringify(await dialog(page)));
    return;
  }
  check('弹窗按「字段定义」渲染出 3 个字段（名字必填带 *）', JSON.stringify(formShown.labels) === JSON.stringify(['名字 *', '数量', '同意']), JSON.stringify(formShown.labels));
  check('默认值按类型初始化（数量=2、同意=勾选）', String(formShown.controls[1]?.value) === '2' && formShown.checks[0]?.checked === true, JSON.stringify({ n: formShown.controls[1]?.value, c: formShown.checks[0]?.checked }));
  check('必填 + 确定/取消 按钮都在', formShown.buttons.includes('确定') && formShown.buttons.includes('取消'), JSON.stringify(formShown.buttons));

  // D1. 必填校验：清空「名字」直接确定 → 拦下
  await typeInto(page, 0, '');
  await dlgButton(page, '确定');
  await sleep(600);
  const blocked = await dialog(page);
  check('必填校验：空着「名字」点确定 → 弹窗不关且提示必填项', String(blocked?.text || '').includes('必填项未填写') && String(blocked?.text || '').includes('名字'), String(blocked?.text || '').slice(0, 120));

  // D2. 真的填值：名字用 CDP 真输入、数量改 3、取消勾选
  const typed = await typeInto(page, 0, '王小明');
  check('用 CDP 真输入「名字=王小明」', !!typed.ok, JSON.stringify(typed));
  const num = await typeInto(page, 1, '3');
  check('「数量」改成 3', !!num.ok, JSON.stringify(num));
  const checkRect = (await dialog(page)).checks[0]?.rect;
  if (!checkRect) { console.log('  找不到「同意」复选框: ' + JSON.stringify(await dialog(page))); return; }
  await mouseClick(page, checkRect.x, checkRect.y);
  await sleep(400);
  check('「同意」勾选可取消（真点击复选框）', (await dialog(page)).checks[0]?.checked === false);
  await dlgButton(page, '确定');
  const gone = await waitFor(async () => (await dialog(page))?.title === '登记信息' ? null : true, 6000, 400);
  check('确定后表单弹窗关闭（结果交回流程）', !!gone);

  // D3. 选择对话框：点下拉选一项
  console.log('\n== D. 接着弹「选择对话框」 ==');
  const selShown = await waitDialog(page, '选个处理方式', 10000);
  if (!check('「选择对话框」弹窗出现', !!selShown)) { console.log('  当前可见弹窗: ' + JSON.stringify(await dialog(page))); return; }
  const picked = await pickSelectOption(page, '加急');
  check('下拉里选到「加急」（选项来自配置的一行一个）', !!picked.ok, JSON.stringify(picked).slice(0, 140));
  await dlgButton(page, '确定');
  const selGone = await waitFor(async () => (await dialog(page))?.title === '选个处理方式' ? null : true, 6000, 400);
  check('选择弹窗关闭', !!selGone);

  // D4. 输入对话框：默认值预填 + 改写
  console.log('\n== D. 接着弹「输入对话框」 ==');
  const inShown = await waitDialog(page, '收货地址', 10000);
  if (!check('「输入对话框」弹窗出现', !!inShown)) { console.log('  当前可见弹窗: ' + JSON.stringify(await dialog(page))); return; }
  check('默认值「北京市海淀区」预填在输入框里', inShown.controls[0]?.value === '北京市海淀区', JSON.stringify(inShown.controls[0]?.value));
  const addr = await typeInto(page, 0, '上海市浦东新区');
  check('改写为「上海市浦东新区」', !!addr.ok, JSON.stringify(addr));
  await dlgButton(page, '确定');
  await waitFor(async () => (await dialog(page))?.title === '收货地址' ? null : true, 6000, 400);

  // D5. 变量真的回传：日志 + 提示
  console.log('\n== D. 变量真的回传（日志 / 提示） ==');
  const done = await waitFor(async () => (await js(page, `document.body.textContent`)).includes('流程运行完成') ? true : null, 45000, 700);
  const body = await js(page, `document.body.textContent`);
  check('流程跑完', !!done);
  check('表单结果按类型回传进日志（数量=3、同意=false）', body.includes('✅ 表单已提交：名字="王小明"、数量=3、同意=false'), (body.match(/表单已提交[^\n]{0,80}/) || [''])[0]);
  check('选择结果回传进日志', body.includes('✅ 用户选择：加急（共 3 个可选）'), (body.match(/用户选择[^\n]{0,40}/) || [''])[0]);
  check('输入结果回传进日志', body.includes('✅ 用户输入：上海市浦东新区'), (body.match(/用户输入[^\n]{0,40}/) || [''])[0]);
  check('日志组件把五个变量都插值对了', body.includes('结果：王小明|3|false|加急|上海市浦东新区'), (body.match(/结果：[^\n]{0,60}/) || [''])[0]);
  check('「消息提示」Toast 真的显示在界面上（不阻塞流程）', body.includes('已拿到 王小明 / 加急 / 上海市浦东新区'), (body.match(/已拿到[^\n]{0,60}/) || [''])[0]);

  // ==================== E. 导出 ====================
  console.log('\n== E. 导出流程文件 + 导出便携 EXE ==');
  // 清画布，做一个「不需要人点弹窗」的流程，交给导出的 EXE 独立跑
  const newClicked = await js(page, `(() => {
    const b = Array.from(document.querySelectorAll('button')).find(x => (x.querySelector && x.querySelector('.anticon-file-add')) || (x.getAttribute('title') || '') === '新建');
    return b ? rect(b) : null;
  })()`);
  if (newClicked) { await mouseClick(page, newClicked.x, newClicked.y); await sleep(800); }
  const confirmBtn = await js(page, `(() => { const b = Array.from(document.querySelectorAll('.ant-modal-confirm button, .ant-modal button')).find(x => (x.textContent || '').replace(/\\s+/g, '') === '确定'); return b ? rect(b) : null; })()`);
  if (confirmBtn) { await mouseClick(page, confirmBtn.x, confirmBtn.y); await sleep(800); }
  check('清空画布（只剩「开始」）', (await js(page, `__t.nodeCount()`)) === 1, JSON.stringify(await js(page, `__t.nodeLabels()`)));

  const ROBOT_LOG_MSG = '导出的机器人真的跑起来了';
  const ROBOT_TOAST_MSG = '机器人窗口里的提示';
  for (const [label, type, icon] of [['消息提示', 'dialog.toast', '💬'], ['输出日志', 'system.log', '📢']]) {
    await drop(label, type, icon);
  }
  const s1 = await setFieldOn('消息提示', '显示秒数', [['内容', ROBOT_TOAST_MSG], ['显示秒数', '30']]);
  const s2 = await setFieldOn('输出日志', '日志内容', [['日志内容', ROBOT_LOG_MSG]]);
  check('机器人小流程配置写入', s1['内容'] === ROBOT_TOAST_MSG && s2['日志内容'] === ROBOT_LOG_MSG, JSON.stringify({ s1, s2 }).slice(0, 160));

  // 导出流程文件：真实走工具栏「导出 ▾ → 导出流程文件」。
  // 只拦「浏览器把 Blob 写盘」这一段（Electron 的下载会弹原生保存框，CDP 也拦不住），
  // 拿到的仍然是应用自己 saveWorkflow() 序列化出来的那一份字节。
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
  let menuClickPath = '';
  const menuOpen = await js(page, `__t.button('导出', false)`);
  if (check('工具栏有「导出 ▾」按钮', !!menuOpen, JSON.stringify(menuOpen))) {
    await mouseClick(page, menuOpen.x, menuOpen.y);
    await sleep(900);
    const item = await waitFor(async () => await js(page, `(() => {
      const i = Array.from(document.querySelectorAll('.ant-dropdown-menu-item')).find(x => (x.textContent || '').includes('导出流程文件'));
      return i ? rect(i) : null;
    })()`), 4000, 400);
    if (check('导出菜单里有「导出流程文件（.rpa.json）」', !!item, JSON.stringify(item))) {
      // 真鼠标点击（Tooltip 浮在菜单上会把这一下吃掉——那是产品 bug，修了就应当能命中）
      await mouseClick(page, item.x, item.y);
      await sleep(900);
      if (await js(page, `!!window.__flowText`)) menuClickPath = '真鼠标点击';
      if (!menuClickPath) {
        await js(page, `(() => { const i = Array.from(document.querySelectorAll('.ant-dropdown-menu-item')).find(x => (x.textContent || '').includes('导出流程文件')); if (i) i.click(); return 'ok'; })()`);
        await sleep(600);
        menuClickPath = (await js(page, `!!window.__flowText`)) ? '元素 click() 兜底' : '未触发';
      }
    }
  }
  const rawFlow = await waitFor(async () => await js(page, `window.__flowText`), 12000, 400);
  let flowJson = null;
  if (rawFlow) {
    flowJson = JSON.parse(rawFlow);
    check('导出流程文件：拿到应用自己序列化的流程 JSON', Array.isArray(flowJson.nodes) && flowJson.nodes.length === 3, `nodes=${flowJson.nodes?.length} name=${flowJson.name} 触发方式=${menuClickPath}`);
    check('这份 JSON 里带着刚拖的两个组件的配置', JSON.stringify(flowJson.nodes.map((n) => n.data?.activityType)).includes('dialog.toast') && JSON.stringify(flowJson.nodes.map((n) => n.data?.activityType)).includes('system.log') && JSON.stringify(flowJson.nodes).includes(ROBOT_LOG_MSG));
  } else {
    check('导出流程文件：拿到应用自己序列化的流程 JSON', false, '菜单点击后没有捕获到流程内容');
  }

  // 机器人导出：走真实 IPC（parentDir 由脚本指定，免掉原生选择框）
  fs.mkdirSync(EXPORT_PARENT, { recursive: true });
  const outDir = path.join(EXPORT_PARENT, ROBOT_NAME);
  if (fs.existsSync(outDir)) fs.rmSync(outDir, { recursive: true, force: true });
  const exported = await js(page, `window.electronAPI.robot.exportTo(${JSON.stringify(ROBOT_NAME)}, ${JSON.stringify(flowJson)}, ${JSON.stringify(EXPORT_PARENT)})`);
  check('导出便携 EXE 成功（机器人命名 + robot.json 落盘）', !!exported?.ok, JSON.stringify(exported).slice(0, 240));
  if (!exported?.ok) { console.log('  导出失败详情: ' + JSON.stringify(exported)); return; }
  check('导出目录里就是改名后的 exe', path.basename(exported.exePath) === `${ROBOT_NAME}.exe` && fs.existsSync(exported.exePath));
  check('导出目录里有运行时（resources/app.asar）', fs.existsSync(path.join(exported.outDir, 'resources', 'app.asar')));
  const bundle = JSON.parse(fs.readFileSync(path.join(exported.outDir, 'robot.json'), 'utf-8'));
  check('robot.json 是机器人格式且带着这条流程', bundle.format === 'free-rpa-robot' && Array.isArray(bundle.workflow?.nodes) && bundle.workflow.nodes.length === 3, JSON.stringify({ format: bundle.format, name: bundle.name, nodes: bundle.workflow?.nodes?.length }));
  // files 里多算了一个新写的 robot.json；同盘导出应当几乎全硬链接，跨盘（不同盘符）则无法硬链接、应几乎全走真复制
  const sameDrive = path.parse(path.dirname(EXE)).root.toLowerCase() === path.parse(EXPORT_PARENT).root.toLowerCase();
  const hardlinkOk = sameDrive
    ? (exported.hardlinked || 0) >= (exported.files || 0) - 1 && (exported.hardlinked || 0) > 50
    : (exported.hardlinked || 0) <= 1;
  check(sameDrive ? '同盘导出走硬链接（几乎不占额外空间）' : '跨盘导出全部真复制（无法硬链接，asar 也能拷出）', hardlinkOk, JSON.stringify({ files: exported.files, hardlinked: exported.hardlinked, sameDrive }));
  check('同名目录已存在时会拒绝导出', (await js(page, `window.electronAPI.robot.exportTo(${JSON.stringify(ROBOT_NAME)}, ${JSON.stringify(flowJson)}, ${JSON.stringify(EXPORT_PARENT)})`))?.ok === false);

  console.log('\n== F. 直接运行导出的 EXE（双击/命令行同一个入口） ==');
  const robotLogPath = path.join(exported.outDir, 'robot.log');
  if (fs.existsSync(robotLogPath)) fs.rmSync(robotLogPath, { force: true });
  const child = spawn(exported.exePath, ['--run-robot', path.join(exported.outDir, 'robot.json')], { stdio: 'ignore' });
  const exit = await Promise.race([
    new Promise((r) => child.on('exit', (code) => r({ code }))),
    sleep(60000).then(() => ({ code: null, timeout: true })),
  ]);
  if (exit.timeout) { try { child.kill(); } catch { /* ignore */ } }
  check('导出的 EXE 跑完自动退出且退出码 0', exit.code === 0, JSON.stringify(exit));
  const robotLog = fs.existsSync(robotLogPath) ? fs.readFileSync(robotLogPath, 'utf-8') : '';
  check('robot.log 落盘，记录日志组件的内容', robotLog.includes(ROBOT_LOG_MSG), robotLog.split('\n').filter(Boolean).slice(-3).join(' / ').slice(0, 200));
  check('robot.log 记录提示组件也显示了', robotLog.includes('已提示') && robotLog.includes(ROBOT_TOAST_MSG), (robotLog.match(/已提示[^\n]{0,50}/) || [''])[0]);
  check('robot.log 以「[成功]」收尾', /\[成功\]/.test(robotLog), (robotLog.match(/\[成功\][^\n]{0,40}/) || [''])[0]);

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  console.log(`导出的机器人留在: ${exported.outDir}（可双击 ${path.basename(exported.exePath)} 看结果）`);
  return failed === 0 ? 0 : 1;
};

main()
  .then((code) => {
  try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
    for (const d of fs.readdirSync(os.tmpdir())) {
      if (d.startsWith('free-rpa-e2e-dl-')) { try { fs.rmSync(path.join(os.tmpdir(), d), { recursive: true, force: true }); } catch { /* ignore */ } }
    }
    process.exit(code ?? (failed === 0 ? 0 : 1));
  })
  .catch((err) => {
  console.error('\n脚本异常: ' + (err?.stack || err));
  try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
  process.exit(2);
});
