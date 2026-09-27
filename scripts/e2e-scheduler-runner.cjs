// 真机验证「定时任务 → 运行器窗口」这条链路（打包版 exe，全走真实 IPC 与真实窗口）。用法：
//   node scripts/e2e-scheduler-runner.cjs
// 覆盖打包版路径：FREE_RPA_EXE="C:/path/to/Free-RPA.exe" node scripts/e2e-scheduler-runner.cjs
//   A. 建一个定时任务（指向磁盘上的流程文件）并「立即运行」→ 真的开出一个运行器窗口
//   B. 运行器窗口标题必须是任务名（不是笼统的「流程」），且窗口真的可见（不是 show:false 的隐藏窗）
//   C. 流程里的「输入对话框」在该窗口弹出来 → 真输入 → 确认 → 结果回传进日志，流程跑完窗口自动关闭
//   D. 运行日志归档：窗口关了，逐行日志与结论仍能从界面/接口查到（越界读被拒）
//   E. 失败重试：坏流程文件 → 按配置重试到第 3 次 → 连续失败到阈值自动停用（日志逐次留档）
const net = require('net');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFileSync } = require('child_process');

// 统一入口：FREE_RPA_EXE 指定 → 用它；否则挑「仓库构建 / D 盘部署」里更新的那份（见 e2e-common.cjs）
const EXE = require('./e2e-common.cjs').resolveExe();
const PORT = 9421;
const TASK_NAME = 'E2E定时任务';
const ANSWER = '定时任务里的输入值';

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
/** 带超时的取值：流程跑完后运行器窗口会被调度器关掉，来不及回的 CDP 调用会一直等 → 卡死脚本 */
const jsT = (page, expression, ms = 2500) => Promise.race([js(page, expression).catch(() => null), sleep(ms).then(() => null)]);
async function mouseClick(page, x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
  await sleep(70);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await sleep(60);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}

const DLG_HELP = `
  const rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  window.__dlg = {
    norm(s) { return (s || '').replace(/\\s+/g, ''); },
    wrap() {
      const visible = Array.from(document.querySelectorAll('.ant-modal-wrap')).filter((w) => {
        const cs = getComputedStyle(w);
        if (cs.display === 'none' || cs.visibility === 'hidden' || w.style.display === 'none') return false;
        const m = w.querySelector('.ant-modal');
        if (!m) return false;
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
        controls: Array.from(m.querySelectorAll('input:not([type=checkbox]), textarea')).map((el) => ({ rect: rect(el), value: el.value })),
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

// 编辑器界面上操作定时任务弹窗用的小工具（挂在编辑器页面里）
const UI_HELP = `
  window.__ui = {
    norm(s) { return (s || '').replace(/\\s+/g, ''); },
    normSpace(s) { return (s || '').replace(/\\s+/g, ' '); },
    modalContaining(text) {
      return Array.from(document.querySelectorAll('.ant-modal')).filter((m) => {
        const r = m.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      }).find((m) => this.norm(m.textContent).includes(this.norm(text))) || null;
    },
    clickBtn(root, cls) {
      const b = Array.from(root.querySelectorAll('button')).find((x) => x.querySelector('.' + cls));
      if (!b) return false;
      b.click();
      return true;
    },
    /** 任务列表里那一行：最深的一个同时含任务名与「运行日志」按钮的 div */
    rowFor(name) {
      const hits = Array.from(document.querySelectorAll('div')).filter((d) => {
        const hasLogBtn = Array.from(d.querySelectorAll('button')).some((b) => b.querySelector('.anticon-file-text'));
        return hasLogBtn && this.norm(d.textContent).includes(this.norm(name));
      });
      return hits.length ? hits[hits.length - 1] : null;
    },
  }; 'ok';
`;

const dialog = (page) => js(page, `__dlg.info()`);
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
/** 点进输入框 → Ctrl+A → 真输入（和对话框 e2e 同样的做法） */
const typeInto = async (page, index, text) => {
  const info = await dialog(page);
  const ctl = info?.controls?.[index];
  if (!ctl) return { err: 'no control ' + index };
  await mouseClick(page, ctl.rect.x, ctl.rect.y);
  await sleep(250);
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 });
  await sleep(150);
  await page.send('Input.insertText', { text });
  await sleep(300);
  const after = await dialog(page);
  return { ok: after?.controls?.[index]?.value === text, value: after?.controls?.[index]?.value };
};

let app = null;
const main = async () => {
  console.log('== 准备：清理旧实例 ==');
  try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* 没在运行更好 */ }
  const clean = await waitFor(async () => !(await portBusy(PORT)), 15000, 500);
  if (!check('9421 端口空闲', clean)) throw new Error('残留实例仍在运行，先手动关掉');
  if (!fs.existsSync(EXE)) throw new Error('找不到打包版：' + EXE);

  // 给定时任务准备一条真实流程文件（引擎读的就是这个 JSON）
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'free-rpa-sched-'));
  const flowPath = path.join(dir, 'sched-flow.json');
  const node = (id, label, activityType, config) => ({ id, type: 'base', position: { x: 300, y: 100 }, data: { label, activityType, config, outputs: {} } });
  const flow = {
    id: 'sched_e2e', name: TASK_NAME, description: '定时任务 e2e', variables: [], elements: [],
    nodes: [
      node('start', '开始', 'start', {}),
      node('log1', '输出日志', 'system.log', { message: '定时任务开始跑', level: 'info' }),
      node('ask', '输入对话框', 'dialog.input', { title: '定时任务问你', message: '请输入一句话', inputType: 'text', defaultValue: '', required: true, resultVariable: 'answer' }),
      node('log2', '输出日志', 'system.log', { message: '答案：{{answer}}', level: 'success' }),
      // 末尾停 6 秒：让脚本有稳定时间把日志读出来（流程一完窗口就被调度器关了）
      node('hold', '等待/延时', 'flow.wait', { duration: 6000 }),
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'log1', sourceHandle: 'default', type: 'smoothstep' },
      { id: 'e2', source: 'log1', target: 'ask', sourceHandle: 'default', type: 'smoothstep' },
      { id: 'e3', source: 'ask', target: 'log2', sourceHandle: 'default', type: 'smoothstep' },
      { id: 'e4', source: 'log2', target: 'hold', sourceHandle: 'default', type: 'smoothstep' },
    ],
  };
  fs.writeFileSync(flowPath, JSON.stringify(flow, null, 2), 'utf-8');
  console.log('  流程文件:', flowPath);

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

  console.log('\n== A. 建定时任务并「立即运行」 ==');
  const created = await js(page, `window.electronAPI.scheduler.create(${JSON.stringify({
    name: TASK_NAME, workflowPath: flowPath, type: 'interval', minutes: 600, enabled: false,
  })})`);
  check('定时任务创建成功（指向磁盘上的流程文件）', !!created?.id, JSON.stringify(created?.id));
  if (!created?.id) return 0;
  const listed = await js(page, `window.electronAPI.scheduler.list()`);
  check('任务列表里能查到它（未启用，不会自己触发）', Array.isArray(listed) && listed.some((t) => t.id === created.id && t.enabled === false));

  const beforeTargets = (await getJson(`http://127.0.0.1:${PORT}/json/list`)).length;
  const fired = await js(page, `window.electronAPI.scheduler.runNow(${JSON.stringify(created.id)})`);
  check('「立即运行」被接受', !!fired?.success, JSON.stringify(fired));

  const runnerTarget = await waitFor(async () => {
    try {
      const l = await getJson(`http://127.0.0.1:${PORT}/json/list`);
      const hits = l.filter((t) => t.type === 'page' && /taskId=/.test(t.url || ''));
      return hits.length ? hits[hits.length - 1] : null;
    } catch { return null; }
  }, 30000, 500);
  if (!check('真的开出了运行器窗口（带 taskId 的页面）', !!runnerTarget, runnerTarget?.url)) return 0;
  const afterTargets = (await getJson(`http://127.0.0.1:${PORT}/json/list`)).length;
  check('运行器是独立窗口，不是复用编辑器页面', afterTargets > beforeTargets, `${beforeTargets} → ${afterTargets}`);

  const rp = cdp(runnerTarget.webSocketDebuggerUrl);
  await rp.ready; await rp.send('Runtime.enable');
  await js(rp, DLG_HELP, false);
  await sleep(1200);

  console.log('\n== B. 运行器窗口：标题是任务名 + 窗口真的可见 ==');
  const header = await js(rp, `(() => { const t = document.body.textContent || ''; return { text: t.replace(/\\s+/g, ' ').slice(0, 160), vis: document.visibilityState, hidden: document.hidden }; })()`);
  check('运行器显示的是「任务名」而不是笼统的「流程」', (header?.text || '').includes(TASK_NAME), JSON.stringify(header?.text));
  check('运行器窗口真的可见（不是 show:false 的隐藏窗）', header?.vis === 'visible' && header?.hidden === false, JSON.stringify({ vis: header?.vis, hidden: header?.hidden }));

  console.log('\n== C. 定时任务流程里的对话框真的弹出来并能回传变量 ==');
  const dlg = await waitDialog(rp, '定时任务问你', 25000);
  if (!check('运行器窗口里弹出「输入对话框」', !!dlg, JSON.stringify(dlg?.text))) { console.log('  当前可见弹窗: ' + JSON.stringify(await dialog(rp))); return 0; }
  check('必填的输入框 + 确定/取消 都在', dlg.controls.length === 1 && dlg.buttons.includes('确定') && dlg.buttons.includes('取消'), JSON.stringify(dlg.buttons));
  const typed = await typeInto(rp, 0, ANSWER);
  check('在运行器窗口里真输入内容', !!typed.ok, JSON.stringify(typed));
  await dlgButton(rp, '确定');

  const done = await waitFor(async () => {
    const t = await jsT(rp, `document.body.textContent`);
    return /答案：/.test(String(t || '')) ? t : null;
  }, 30000, 400);
  const body = String(done || await jsT(rp, `document.body.textContent`, 3000) || '');
  check('输入结果回传进流程日志（{{answer}} 真的插值了）', body.includes(`答案：${ANSWER}`), (body.match(/答案：[^\n]{0,60}/) || [''])[0]);

  // 收尾：一边记下最后看到的日志，一边等窗口被调度器关掉
  let seen = body;
  let sawFinish = /流程运行完成/.test(body);
  const closed = await waitFor(async () => {
    const t = await jsT(rp, `document.body.textContent`, 1200);
    if (t) { seen = String(t); if (/流程运行完成/.test(seen)) sawFinish = true; }
    try {
      const l = await getJson(`http://127.0.0.1:${PORT}/json/list`);
      return l.some((x) => /taskId=/.test(x.url || '')) ? null : true;
    } catch { return null; }
  }, 40000, 500);
  check('跑完后运行器窗口自动关闭（调度器回收）', !!closed);
  check('日志里能看到流程从头跑的痕迹', seen.includes('定时任务开始跑') && seen.includes(ANSWER), (seen.match(/定时任务开始跑|答案：[^\n]{0,30}/g) || []).join(' / ').slice(0, 80));
  const lastRun = await js(page, `(async () => { const list = await window.electronAPI.scheduler.list(); const t = list.find(x => x.id === ${JSON.stringify(created.id)}); return t ? t.lastRun : null; })()`);
  check('调度器把结果记进 lastRun（成功 = 流程跑完）', lastRun?.success === true, JSON.stringify(lastRun));
  // 运行器窗口一关，里面的日志就没了 —— 所以结论必须同时回到编辑器日志面板里（否则凌晨自动跑完等于没痕迹）
  const editorBody = String(await js(page, `document.body.textContent`));
  check('编辑器日志面板留下了这次定时任务的结论', editorBody.includes(`定时任务「${TASK_NAME}」运行成功`), (editorBody.match(/⏰ 定时任务[^\n]{0,40}/) || [''])[0]);
  // 注：「流程运行完成」那一行是窗口关闭前最后一刻才产生的，DOM 里看不到属正常现象，不作为断言
  if (!sawFinish) console.log('  ℹ️ 未捕获到「流程运行完成」这一行（窗口关闭太快，结论以 lastRun 为准）');

  console.log('\n== D. 运行日志归档：窗口关了，逐行日志还在 ==');
  const logs1 = await js(page, `window.electronAPI.scheduler.logs(${JSON.stringify(created.id)})`);
  const run1 = (logs1?.runs || [])[0] || null;
  check('跑完留下了运行记录（含第几次尝试）', !!run1 && run1.success === true && run1.attempt === 1 && run1.totalAttempts === 1, JSON.stringify(run1));
  check('日志落在该任务的专属目录下', typeof logs1?.dir === 'string' && logs1.dir.includes(created.id), String(logs1?.dir));
  const run1Path = run1 ? `${logs1.dir}/${run1.file}` : '';
  check('日志文件真的写到磁盘上了', !!run1 && fs.existsSync(path.join(logs1.dir, run1.file)), run1Path);
  const content = run1 ? await js(page, `window.electronAPI.scheduler.readLog(${JSON.stringify(run1Path.replace(/\\/g, '/'))})`) : null;
  const run1Text = String(content?.content || '');
  check('日志头写明任务名与流程文件', run1Text.includes('==== Free-RPA 定时任务运行日志 ====') && run1Text.includes(TASK_NAME) && run1Text.includes(flowPath.split(/[\\/]/).pop()), (run1Text.match(/任务: [^\n]*/) || [''])[0]);
  check('逐行日志逐条落盘（时间戳 + 原样一行）', run1Text.includes('定时任务开始跑') && run1Text.includes(`答案：${ANSWER}`), (run1Text.match(/定时任务开始跑[^\n]*/) || [''])[0]);
  check('日志尾是结论：成功', /结果: 成功/.test(run1Text) && /耗时: /.test(run1Text), (run1Text.match(/结果: [^\n]*/) || [''])[0]);
  const outside = await js(page, `window.electronAPI.scheduler.readLog('C:/Windows/win.ini')`);
  check('读日志被限制在任务日志目录内（越界被拒）', outside?.ok === false, JSON.stringify(outside));

  console.log('\n== E. 失败重试：坏流程 → 重试到上限 → 自动停用 ==');
  const RETRY_NAME = 'E2E重试任务';
  const badFlowPath = path.join(dir, 'broken-flow.json');
  fs.writeFileSync(badFlowPath, '{这不是合法 JSON', 'utf-8');
  const retryTask = await js(page, `window.electronAPI.scheduler.create(${JSON.stringify({
    name: RETRY_NAME, workflowPath: badFlowPath, type: 'interval', minutes: 600, enabled: false,
    retryTimes: 2, retryIntervalSeconds: 1, disableAfterFailures: 3,
  })})`);
  check('建了带重试配置的任务（共 3 次尝试 / 间隔 1 秒 / 连续失败 3 次停用）', !!retryTask?.id && retryTask.retryTimes === 2 && retryTask.disableAfterFailures === 3, JSON.stringify(retryTask?.id));
  const firedRetry = await js(page, `window.electronAPI.scheduler.runNow(${JSON.stringify(retryTask.id)})`);
  check('手动触发第一次尝试', !!firedRetry?.success, JSON.stringify(firedRetry));

  const stopped = await waitFor(async () => {
    const list = await js(page, `window.electronAPI.scheduler.list()`);
    const t = Array.isArray(list) ? list.find((x) => x.id === retryTask.id) : null;
    return t && t.consecutiveFailures === 3 && t.lastRun?.totalAttempts === 3 ? t : null;
  }, 90000, 700);
  check('失败自动重试到第 3 次（重试次数用尽才停）', !!stopped && stopped.lastRun?.attempt === 3 && stopped.lastRun?.success === false, JSON.stringify(stopped?.lastRun));
  check('连续失败到阈值 → 任务被自动停用', !!stopped && stopped.enabled === false && stopped.consecutiveFailures === 3, JSON.stringify({ enabled: stopped?.enabled, cf: stopped?.consecutiveFailures }));
  check('lastRun 记下失败原因（坏流程文件）', /流程文件解析失败/.test(stopped?.lastRun?.message || ''), String(stopped?.lastRun?.message));

  const retryLogs = await js(page, `window.electronAPI.scheduler.logs(${JSON.stringify(retryTask.id)})`);
  const retryRuns = retryLogs?.runs || [];
  check('三次尝试各留下一份日志（每次重试都查得到）', retryRuns.length === 3, JSON.stringify(retryRuns.map((r) => `t${r.attempt}`)));
  check('索引里标出第几次 / 共几次 / 结果', retryRuns.every((r) => r.totalAttempts === 3 && r.success === false) && retryRuns[0].attempt === 3, JSON.stringify(retryRuns.map((r) => [r.attempt, r.totalAttempts, r.success])));
  const readRun = async (attempt) => {
    const r = retryRuns.find((x) => x.attempt === attempt);
    if (!r) return '';
    const res = await js(page, `window.electronAPI.scheduler.readLog(${JSON.stringify(`${retryLogs.dir}/${r.file}`.replace(/\\/g, '/'))})`);
    return String(res?.content || '');
  };
  const text1 = await readRun(1);
  const text2 = await readRun(2);
  const text3 = await readRun(3);
  check('第 1 次记的是「手动运行」，尝试 1/3', text1.includes('触发: 手动运行') && text1.includes('尝试: 第 1/3 次'), (text1.match(/触发: [^\n]*/) || [''])[0]);
  check('重试记的是「失败重试」且尝试次数递增', text2.includes('触发: 失败重试') && text2.includes('尝试: 第 2/3 次') && text3.includes('尝试: 第 3/3 次'), (text3.match(/尝试: [^\n]*/) || [''])[0]);
  check('每次失败都写清结果与原因', text1.includes('结果: 失败') && text3.includes('流程文件解析失败'), (text3.match(/结果: [^\n]*/) || [''])[0]);
  check('失败后日志尾预告了重试', /后续: 将在 1 秒后自动重试（第 3\/3 次尝试）/.test(text2), (text2.match(/后续: [^\n]*/) || [''])[0]);
  check('重试用尽后日志尾写明已自动停用', /后续: 任务已自动停用/.test(text3), (text3.match(/后续: [^\n]*/) || [''])[0]);

  const editorBody2 = String(await js(page, `document.body.textContent`));
  check('编辑器日志面板留下失败/重试/停用的结论', editorBody2.includes(`定时任务「${RETRY_NAME}」运行失败`) && editorBody2.includes('自动重试') && editorBody2.includes('已自动停用'), (editorBody2.match(/⏰ 定时任务「E2E重试任务」[^\n]{0,80}/g) || []).join(' / ').slice(0, 120));

  console.log('\n== F. 界面上真的看得见、点得到 ==');
  await js(page, UI_HELP, false);
  const openedTasks = await js(page, `(() => {
    const b = Array.from(document.querySelectorAll('button')).find((x) => x.querySelector('.anticon-clock-circle'));
    if (!b) return 'no-button';
    b.click();
    return true;
  })()`);
  check('工具栏上能打开定时任务弹窗', openedTasks === true, String(openedTasks));
  await sleep(900);
  const listModal = await js(page, `(() => { const m = __ui.modalContaining('新建定时任务'); return m ? __ui.normSpace(m.textContent).slice(0, 400) : null; })()`);
  check('任务行里能看到失败重试 / 连续失败的标记', /失败重试\s*2\s*次/.test(listModal || '') && /连续失败\s*3\s*次/.test(listModal || ''), (String(listModal || '').match(/失败重试[^ ]*|连续失败[^ ]*/g) || []).join(' / '));
  const clickedLogBtn = await js(page, `(() => { const r = __ui.rowFor(${JSON.stringify(RETRY_NAME)}); return r ? __ui.clickBtn(r, 'anticon-file-text') : 'no-row'; })()`);
  check('行内有「运行日志」按钮且能点开', clickedLogBtn === true, String(clickedLogBtn));
  await sleep(1200);
  const logModalText = await js(page, `(() => { const m = __ui.modalContaining('运行日志 · ' + ${JSON.stringify(RETRY_NAME)}); return m ? __ui.normSpace(m.textContent) : null; })()`);
  check('日志弹窗列出三次尝试（第几次 / 共几次）', !!logModalText && /第 3\/3 次/.test(logModalText) && /第 1\/3 次/.test(logModalText), (String(logModalText || '').match(/第 \d\/\d 次/g) || []).join(','));
  check('列表里直接看得到失败原因', /流程文件解析失败/.test(logModalText || ''), (String(logModalText || '').match(/流程文件解析失败[^ ]{0,20}/) || [''])[0]);
  const runRowClicked = await js(page, `(() => {
    const m = __ui.modalContaining('运行日志 · ' + ${JSON.stringify(RETRY_NAME)});
    if (!m) return 'no-modal';
    const rows = Array.from(m.querySelectorAll('div')).filter((d) => d.textContent.includes('第 3/3 次') && d.querySelector('span'));
    const r = rows[rows.length - 1];
    if (!r) return 'no-row';
    r.click();
    return true;
  })()`);
  await sleep(900);
  const preText = await js(page, `(() => { const p = document.querySelector('.ant-modal pre'); return p ? p.textContent : null; })()`);
  check('点一条运行记录能读出日志正文（头部 + 结论）', !!runRowClicked && /==== Free-RPA 定时任务运行日志 ====/.test(preText || '') && /尝试: 第 3\/3 次/.test(preText || '') && /结果: 失败/.test(preText || ''), String(preText || '').replace(/\s+/g, ' ').slice(0, 90));
  await js(page, `(() => {
    const m = __ui.modalContaining('运行日志 · ' + ${JSON.stringify(RETRY_NAME)});
    const close = m && Array.from(m.querySelectorAll('button')).find((b) => b.querySelector('.anticon-close'));
    if (close) close.click();
    return true;
  })()`);
  await sleep(600);
  const clickedEdit = await js(page, `(() => { const r = __ui.rowFor(${JSON.stringify(RETRY_NAME)}); return r ? __ui.clickBtn(r, 'anticon-edit') : 'no-row'; })()`);
  check('行内有「编辑」按钮且能点开', clickedEdit === true, String(clickedEdit));
  await sleep(800);
  const editorUI = await js(page, `(() => {
    const m = Array.from(document.querySelectorAll('.ant-modal')).find((x) => x.getBoundingClientRect().width > 0 && x.textContent.includes('失败后自动重试'));
    if (!m) return null;
    return {
      text: __ui.normSpace(m.textContent).slice(0, 500),
      spins: Array.from(m.querySelectorAll('input[role=spinbutton]')).map((i) => i.value),
      switches: Array.from(m.querySelectorAll('button[role=switch]')).map((b) => b.getAttribute('aria-checked')),
    };
  })()`);
  check('编辑面板里有两个新开关的文字说明', /失败后自动重试/.test(editorUI?.text || '') && /连续失败后自动停用/.test(editorUI?.text || ''));
  check('重试配置回填成保存时的值（次数 2 / 间隔 1 / 阈值 3）', (editorUI?.spins || []).slice(-3).join(',') === '2,1,3', JSON.stringify(editorUI?.spins));
  check('两个新开关处于开启状态（启用开关保持关闭）', (editorUI?.switches || []).join(',') === 'true,true,false', JSON.stringify(editorUI?.switches));
  await js(page, `(() => {
    const m = Array.from(document.querySelectorAll('.ant-modal')).find((x) => x.getBoundingClientRect().width > 0 && x.textContent.includes('失败后自动重试'));
    const cancel = m && Array.from(m.querySelectorAll('button')).find((b) => __ui.norm(b.textContent) === '取消');
    if (cancel) cancel.click();
    return true;
  })()`);
  await sleep(400);

  const cleared = await js(page, `window.electronAPI.scheduler.clearLogs(${JSON.stringify(retryTask.id)})`);
  const afterClear = await js(page, `window.electronAPI.scheduler.logs(${JSON.stringify(retryTask.id)})`);
  check('一键清空日志（含索引）', cleared?.ok === true && cleared?.removed === 3 && (afterClear?.runs || []).length === 0, JSON.stringify(cleared));

  console.log('\n== 清理：删掉测试任务、运行日志与流程文件 ==');
  await js(page, `window.electronAPI.scheduler.remove(${JSON.stringify(created.id)})`);
  await js(page, `window.electronAPI.scheduler.remove(${JSON.stringify(retryTask.id)})`);
  const after = await js(page, `window.electronAPI.scheduler.list()`);
  check('测试任务已删除（不留残留）', Array.isArray(after) && !after.some((t) => t.id === created.id || t.id === retryTask.id));
  check('删任务连它的运行日志目录一起清掉', !fs.existsSync(logs1.dir) && !fs.existsSync(retryLogs.dir), `${logs1.dir} / ${retryLogs.dir}`);
  rp.close();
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
