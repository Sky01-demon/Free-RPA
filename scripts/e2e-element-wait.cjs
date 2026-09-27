// 真机验证「等待元素 / 判断元素是否存在」（打包版 exe + 真实浏览器窗口 + 真实网页）。
// 用法：node scripts/e2e-element-wait.cjs
// 覆盖打包版路径：FREE_RPA_EXE="C:/path/to/Free-RPA.exe" node scripts/e2e-element-wait.cjs
//
//   A. 迟到的元素：等待「可见」真的等到它出现
//   B. 会被移除的元素：等待「不存在（已从 DOM 移除）」等到它离场
//   C. 变不可见的元素：等待「消失（不可见）」等到它隐藏
//   D. 从来不存在的元素：判断是否存在 = false → 条件判断走「不存在」分支（这就是 if 元素不存在）
//   E. 超时视为失败：流程真的失败，原因写进 lastRun 与运行日志
//
// 流程本身借「定时任务 → 立即运行」跑：不用拖画布，但走的是真实引擎 + 真实浏览器 IPC +
// 真实运行器窗口；断言直接读上一轮加的「运行日志归档」（窗口关了也查得到逐行日志）。
const net = require('net');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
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
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params) => new Promise((resolve) => { const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
  return { send, ready, close: () => { try { ws.close(); } catch { /* ignore */ } } };
}
async function js(page, expression, awaitPromise = true) {
  const r = await page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
  if (r?.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300));
  return r?.result?.result?.value;
}

// 测试页：三种会变化的元素 + 一个永远不存在的 id
const PAGE_HTML = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>等待元素测试页</title></head>
<body style="font-family:sans-serif;padding:20px">
  <h3>等待元素 / 判断元素是否存在 测试页</h3>
  <div id="late" style="display:none">迟到的按钮</div>
  <div id="fade">会变不可见的提示</div>
  <button id="gone">会消失的提示</button>
  <div id="slowgone">稍后会被移除</div>
  <script>
    // 时间点都错开，保证「等待」真的在等，而不是一查就命中
    setTimeout(function () { document.getElementById('late').style.display = 'block'; }, 1200);
    setTimeout(function () { document.getElementById('fade').style.visibility = 'hidden'; }, 3500);
    setTimeout(function () { document.getElementById('gone').remove(); }, 1500);
    setTimeout(function () { document.getElementById('slowgone').remove(); }, 5000);
  </script>
</body></html>`;

let app = null;
const main = async () => {
  console.log('== 准备：清理旧实例 ==');
  try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* 没在运行更好 */ }
  const clean = await waitFor(async () => !(await portBusy(PORT)), 15000, 500);
  if (!check('9421 端口空闲', clean)) throw new Error('残留实例仍在运行，先手动关掉');
  if (!fs.existsSync(EXE)) throw new Error('找不到打包版：' + EXE);

  // 测试页服务
  let pagePort = 0;
  for (let p = 5399; p < 5410; p++) { if (!(await portBusy(p))) { pagePort = p; break; } }
  if (!check('找到空闲端口给测试页', pagePort > 0, String(pagePort))) return 0;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(PAGE_HTML);
  });
  await new Promise((r) => server.listen(pagePort, '127.0.0.1', r));
  const PAGE_URL = `http://127.0.0.1:${pagePort}/`;
  console.log('  测试页:', PAGE_URL);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'free-rpa-wait-'));
  const node = (id, label, activityType, config) => ({ id, type: 'base', position: { x: 300, y: 100 }, data: { label, activityType, config, outputs: {} } });
  const writeFlow = (name, nodes, edges) => {
    const file = path.join(dir, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify({ id: name, name, description: '等待元素 e2e', variables: [], elements: [], nodes, edges }, null, 2), 'utf-8');
    return file;
  };
  const wait = (id, selector, waitType, timeout, extra = {}) => node(id, `等待${selector}`, 'browser.waitElement', { selector, selectorType: 'css', waitType, timeout, ...extra });
  const exists = (id, selector, condition, waitSeconds, resultVariable) => node(id, `判断${selector}`, 'browser.elementExists', { selector, selectorType: 'css', condition, waitSeconds, resultVariable });
  const log = (id, message, level = 'info') => node(id, `日志${id}`, 'system.log', { message, level });

  // 流程 A：四类等待 + if 分支都跑通
  const flowA = writeFlow('wait-flow-a', [
    node('a_start', '开始', 'start', {}),
    node('a_open', '打开网页', 'browser.open', { url: PAGE_URL }),
    wait('a_waitLate', '#late', 'visible', 8),
    wait('a_waitGone', '#slowgone', 'detached', 10),
    wait('a_waitFade', '#fade', 'hidden', 10),
    exists('a_existsNever', '#never-exist', 'exists', 0, '没这个'),
    node('a_cond', '条件判断', 'flow.condition', { condition: '{{没这个}} == false' }),
    log('a_logNo', '分支正确：元素不存在', 'success'),
    exists('a_existsLate', '#late', 'exists', 0, '有迟到'),
    log('a_logYes', '分支确认：迟到的元素后来有了', 'success'),
    node('a_hold', '等待/延时', 'flow.wait', { duration: 1500 }),
  ], [
    { id: 's0', source: 'a_start', target: 'a_open', sourceHandle: 'default', type: 'smoothstep' },
    { id: 'e0', source: 'a_open', target: 'a_waitLate', sourceHandle: 'default', type: 'smoothstep' },
    { id: 'e1', source: 'a_waitLate', target: 'a_waitGone', sourceHandle: 'default', type: 'smoothstep' },
    { id: 'e2', source: 'a_waitGone', target: 'a_waitFade', sourceHandle: 'default', type: 'smoothstep' },
    { id: 'e3', source: 'a_waitFade', target: 'a_existsNever', sourceHandle: 'default', type: 'smoothstep' },
    { id: 'e4', source: 'a_existsNever', target: 'a_cond', sourceHandle: 'default', type: 'smoothstep' },
    { id: 'e5', source: 'a_cond', target: 'a_logNo', sourceHandle: 'true', type: 'smoothstep' },
    { id: 'e6', source: 'a_logNo', target: 'a_existsLate', sourceHandle: 'default', type: 'smoothstep' },
    { id: 'e7', source: 'a_existsLate', target: 'a_logYes', sourceHandle: 'default', type: 'smoothstep' },
    { id: 'e8', source: 'a_logYes', target: 'a_hold', sourceHandle: 'default', type: 'smoothstep' },
  ]);

  // 流程 B：超时视为失败 → 流程必须失败
  const flowB = writeFlow('wait-flow-b', [
    node('b_start', '开始', 'start', {}),
    node('b_open', '打开网页', 'browser.open', { url: PAGE_URL }),
    wait('b_never', '#never-exist', 'visible', 2, { timeoutFails: true }),
  ], [
    { id: 's0', source: 'b_start', target: 'b_open', sourceHandle: 'default', type: 'smoothstep' },
    { id: 'e0', source: 'b_open', target: 'b_never', sourceHandle: 'default', type: 'smoothstep' },
  ]);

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
  await sleep(1500);

  console.log('\n== 面板里能找到新组件 ==');
  const palette = String(await js(page, `document.body.textContent`));
  check('组件面板里有「判断元素是否存在」', palette.includes('判断元素是否存在'));
  check('「等待元素」的说明写清了四种状态（含已从 DOM 移除）', palette.includes('等待元素') && palette.includes('已从 DOM 移除'));

  const runTask = async (taskName, workflowPath) => {
    const t = await js(page, `window.electronAPI.scheduler.create(${JSON.stringify({ name: taskName, workflowPath, type: 'interval', minutes: 600, enabled: false })})`);
    if (!t?.id) throw new Error('建任务失败: ' + JSON.stringify(t));
    const fired = await js(page, `window.electronAPI.scheduler.runNow(${JSON.stringify(t.id)})`);
    check(`「${taskName}」被触发`, !!fired?.success, JSON.stringify(fired));
    // 等这一次跑完：索引里最新一条有 endedAt
    const run = await waitFor(async () => {
      const res = await js(page, `window.electronAPI.scheduler.logs(${JSON.stringify(t.id)})`);
      const r = (res?.runs || [])[0];
      return r && r.endedAt ? { ...r, dir: res.dir } : null;
    }, 90000, 700);
    const content = run ? await js(page, `window.electronAPI.scheduler.readLog(${JSON.stringify(`${run.dir}/${run.file}`.replace(/\\/g, '/'))})`) : null;
    const last = await js(page, `(async () => { const l = await window.electronAPI.scheduler.list(); const x = l.find(i => i.id === ${JSON.stringify(t.id)}); return x ? x.lastRun : null; })()`);
    return { task: t, run, text: String(content?.content || ''), last };
  };

  console.log('\n== A. 四类等待 + if 元素不存在 分支 ==');
  const A = await runTask('E2E等待元素-正常', flowA);
  console.log('  A 归档日志：' + A.text.replace(/\s+/g, ' ').slice(0, 320));
  check('流程 A 跑成功', A.last?.success === true, JSON.stringify(A.last));
  check('等待「可见」等到迟到的元素', A.text.includes('已满足等待条件（可见）'), (A.text.match(/✅ 已满足等待条件[^\n]*/g) || []).slice(0, 1).join(''));
  check('等待「不存在（已移除）」等到元素离场', A.text.includes('已满足等待条件（不存在（已移除））'));
  check('等待「消失（不可见）」等到元素隐藏', A.text.includes('已满足等待条件（消失（不可见））'));
  check('判断元素是否存在 = false（从来不存在的元素）', A.text.includes('元素存在：不成立') && A.text.includes('{{没这个}} = false'), (A.text.match(/🔎 判断元素[^\n]*/) || [''])[0]);
  check('条件判断走了「不存在」分支', A.text.includes('分支正确：元素不存在'), (A.text.match(/分支正确[^\n]*/) || [''])[0]);
  check('同一组件再判一次 = true（元素后来有了）', A.text.includes('{{有迟到}} = true'));
  check('运行日志归档留给这次运行（D 段特性仍在）', !!A.run?.file && /结果: 成功/.test(A.text), A.run?.file);

  console.log('\n== B. 超时视为失败：流程真的失败 ==');
  const B = await runTask('E2E等待元素-超时失败', flowB);
  check('流程 B 失败（lastRun.success=false）', B.last?.success === false, JSON.stringify(B.last));
  check('失败原因就是等待超时', /等待元素超时/.test(B.last?.message || ''), String(B.last?.message));
  check('运行日志里也留下这次失败', /结果: 失败/.test(B.text) && /等待元素超时/.test(B.text));

  console.log('\n== 清理 ==');
  await js(page, `window.electronAPI.scheduler.remove(${JSON.stringify(A.task.id)})`);
  await js(page, `window.electronAPI.scheduler.remove(${JSON.stringify(B.task.id)})`);
  const after = await js(page, `window.electronAPI.scheduler.list()`);
  check('测试任务已删除（不留残留）', Array.isArray(after) && !after.some((t) => t.id === A.task.id || t.id === B.task.id));
  page.close();
  server.close();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }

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
