// 真机验证「流程控制四件套」（打包版 exe + 真实引擎 + 真实运行日志归档）。
// 用法：node scripts/e2e-flow-control.cjs
// 覆盖打包版路径：FREE_RPA_EXE="C:/path/to/Free-RPA.exe" node scripts/e2e-flow-control.cjs
//
//   A. 一条全绿流程：遍历列表（列表/序号写变量）→ 条件命中「跳出循环」→ 再遍历一次用「继续循环」
//      → 主动抛错被「异常处理」接管 → 「重试」第一次 500 失败、第二次成功（真重试，不是一次就过）
//   B. 重试用完次数 → 走「仍失败」分支（流程本身仍是成功：失败已被接管）
//   C. 重试没有「仍失败」分支 → 流程真的失败（不假装成功）
//   D. 主动抛错没人接管 → 流程真的失败，原因就是业务规则那句话
//   E. 「跳出循环」不在循环体里 → 明确报错，不静默假成功
//   F. 画布：新组件能从面板拖出来，四个出口（循环体/循环完成、要执行的流程/完成后/仍失败）文字可见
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
// 与 e2e-element-object 同款：CDP 拖拽在本应用收不到 drop，派发真实 DragEvent + DataTransfer
// 面板项里「标签」和「说明文字」都在同一个 [draggable] 里，用文字包含去匹配会撞到别人的说明
// （例如「主动抛错」的说明里写了「异常处理」）——所以一律按标签元素精确匹配。
const PALETTE_LABELS = `Array.from(document.querySelectorAll('[draggable="true"]')).map(el => { const d = el.querySelectorAll('div.text-xs'); return ((d.length ? d[0].textContent : el.textContent) || '').trim(); })`;
async function dragByLabel(page, label) {
  return await js(page, `(() => {
    const items = Array.from(document.querySelectorAll('[draggable="true"]'));
    const item = items.find(el => { const d = el.querySelectorAll('div.text-xs'); return d.length > 0 && ((d[0].textContent) || '').trim() === ${JSON.stringify(label)}; });
    const pane = document.querySelector('.react-flow__pane');
    if (!item || !pane) return { err: 'element missing', item: !!item, pane: !!pane };
    const dt = new DataTransfer();
    const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
    fire(item, 'dragstart'); fire(pane, 'dragenter'); fire(pane, 'dragover'); fire(pane, 'drop'); fire(item, 'dragend');
    return { ok: true };
  })()`);
}

let app = null;
const main = async () => {
  console.log('== 准备：清理旧实例 ==');
  try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* 没在运行更好 */ }
  const clean = await waitFor(async () => !(await portBusy(PORT)), 15000, 500);
  if (!check('9421 端口空闲', clean)) throw new Error('残留实例仍在运行，先手动关掉');
  if (!fs.existsSync(EXE)) throw new Error('找不到打包版：' + EXE);

  // 测试用 HTTP 服务：/flaky 第一次 500、之后 200（用来验「真的重试了」）；/always500 永远失败
  let flakyHits = 0, alwaysHits = 0;
  let apiPort = 0;
  for (let p = 5419; p < 5430; p++) { if (!(await portBusy(p))) { apiPort = p; break; } }
  if (!check('找到空闲端口给测试服务', apiPort > 0, String(apiPort))) return 0;
  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const url = req.url || '/';
    if (url.startsWith('/flaky')) {
      flakyHits++;
      if (flakyHits === 1) { res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('第一次故意失败'); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, hit: flakyHits }));
      return;
    }
    if (url.startsWith('/always500')) {
      alwaysHits++;
      res.writeHead(500, { 'Content-Type': 'text/plain' }); res.end('这个接口永远失败');
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found');
  });
  await new Promise((r) => server.listen(apiPort, '127.0.0.1', r));
  const FLAKY = `http://127.0.0.1:${apiPort}/flaky`;
  const ALWAYS500 = `http://127.0.0.1:${apiPort}/always500`;
  console.log('  测试服务:', `http://127.0.0.1:${apiPort}/`);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'free-rpa-flowctl-'));
  const node = (id, label, activityType, config) => ({ id, type: 'base', position: { x: 300, y: 100 }, data: { label, activityType, config, outputs: {} } });
  const e = (id, source, target, sourceHandle = 'default') => ({ id, source, target, sourceHandle, type: 'smoothstep' });
  const log = (id, message, level = 'info') => node(id, `日志${id}`, 'system.log', { message, level });
  const writeFlow = (name, nodes, edges) => {
    const file = path.join(dir, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify({ id: name, name, description: '流程控制 e2e', variables: [], elements: [], nodes, edges }, null, 2), 'utf-8');
    return file;
  };

  // 流程 A：全绿（遍历 + 跳出 + 继续 + 抛错被接管 + 重试真重来）
  const flowA = writeFlow('fc-a', [
    node('a_start', '开始', 'start', {}),
    node('a_items', '设置变量', 'data.setVariable', { name: 'items', value: '["甲","乙","丙"]', varType: 'json' }),
    node('a_fe', '遍历列表', 'flow.forEach', { list: '{{items}}', itemVariable: 'item', indexVariable: 'idx' }),
    log('a_logEach', '处理 {{item}} (第{{idx}}项)'),
    node('a_cond', '条件判断', 'flow.condition', { condition: "{{item}} === '乙'" }),
    node('a_brk', '跳出循环', 'flow.break', {}),
    log('a_after1', '遍历1跳出之后继续', 'success'),
    node('a_fe2', '遍历列表2', 'flow.forEach', { list: '{{items}}', itemVariable: 'x', indexVariable: 'xi' }),
    log('a_logStart', '开始 {{x}}'),
    node('a_cond2', '条件判断2', 'flow.condition', { condition: "{{x}} === '乙'" }),
    node('a_cont', '继续循环', 'flow.continue', {}),
    log('a_logEnd', '收尾 {{x}}'),
    log('a_after2', '遍历2完成', 'success'),
    node('a_setA', '设置合计', 'data.setVariable', { name: '合计', value: '100', varType: 'number' }),
    node('a_setB', '设置应收', 'data.setVariable', { name: '应收', value: '120', varType: 'number' }),
    node('a_try', '异常处理', 'flow.try', {}),
    node('a_throw', '主动抛错', 'flow.throw', { message: '金额对不上：{{合计}} ≠ {{应收}}' }),
    log('a_catch', '已接管：{{_error}}', 'warn'),
    node('a_rt', '重试', 'flow.retry', { times: 3, interval: 1 }),
    node('a_http', '请求(第一次会失败)', 'http.get', { url: FLAKY, timeout: 10, resultVar: 'resp' }),
    log('a_done', '重试块之后继续', 'success'),
    log('a_catch2', '仍失败（不该出现）', 'warn'),
  ], [
    e('a0', 'a_start', 'a_items'), e('a1', 'a_items', 'a_fe'),
    e('a2', 'a_fe', 'a_logEach', 'loop'), e('a3', 'a_logEach', 'a_cond'),
    e('a4', 'a_cond', 'a_brk', 'true'), e('a5', 'a_fe', 'a_after1', 'done'),
    e('a6', 'a_after1', 'a_fe2'), e('a7', 'a_fe2', 'a_logStart', 'loop'),
    e('a8', 'a_logStart', 'a_cond2'), e('a9', 'a_cond2', 'a_cont', 'true'),
    e('a10', 'a_cond2', 'a_logEnd', 'false'), e('a11', 'a_fe2', 'a_after2', 'done'),
    e('a12', 'a_after2', 'a_setA'), e('a13', 'a_setA', 'a_setB'), e('a14', 'a_setB', 'a_try'),
    e('a15', 'a_try', 'a_throw', 'try'), e('a16', 'a_try', 'a_catch', 'catch'),
    e('a17', 'a_catch', 'a_rt'), e('a18', 'a_rt', 'a_http', 'try'),
    e('a19', 'a_rt', 'a_done', 'done'), e('a20', 'a_rt', 'a_catch2', 'catch'),
  ]);

  // 流程 B：重试用完次数 → 走「仍失败」分支（流程仍是成功，因为已接管）
  const flowB = writeFlow('fc-b', [
    node('b_start', '开始', 'start', {}),
    node('b_rt', '重试', 'flow.retry', { times: 2, interval: 1 }),
    node('b_http', '请求(永远失败)', 'http.get', { url: ALWAYS500, timeout: 10, resultVar: 'resp' }),
    log('b_catch', '已接管重试失败：{{_error}}', 'warn'),
  ], [
    e('b0', 'b_start', 'b_rt'), e('b1', 'b_rt', 'b_http', 'try'), e('b2', 'b_rt', 'b_catch', 'catch'),
  ]);

  // 流程 C：重试没有「仍失败」分支 → 真失败
  const flowC = writeFlow('fc-c', [
    node('c_start', '开始', 'start', {}),
    node('c_rt', '重试', 'flow.retry', { times: 1, interval: 0 }),
    node('c_http', '请求(永远失败)', 'http.get', { url: ALWAYS500, timeout: 10, resultVar: 'resp' }),
  ], [
    e('c0', 'c_start', 'c_rt'), e('c1', 'c_rt', 'c_http', 'try'),
  ]);

  // 流程 D：主动抛错没人接管 → 真失败
  const flowD = writeFlow('fc-d', [
    node('d_start', '开始', 'start', {}),
    node('d_throw', '主动抛错', 'flow.throw', { message: '业务规则不通过' }),
  ], [e('d0', 'd_start', 'd_throw')]);

  // 流程 E：跳出循环不在循环里 → 明确报错
  const flowE = writeFlow('fc-e', [
    node('e_start', '开始', 'start', {}),
    node('e_brk', '跳出循环', 'flow.break', {}),
  ], [e('e0', 'e_start', 'e_brk')]);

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

  const runTask = async (taskName, workflowPath) => {
    const t = await js(page, `window.electronAPI.scheduler.create(${JSON.stringify({ name: taskName, workflowPath, type: 'interval', minutes: 600, enabled: false })})`);
    if (!t?.id) throw new Error('建任务失败: ' + JSON.stringify(t));
    const fired = await js(page, `window.electronAPI.scheduler.runNow(${JSON.stringify(t.id)})`);
    check(`「${taskName}」被触发`, !!fired?.success, JSON.stringify(fired));
    const run = await waitFor(async () => {
      const res = await js(page, `window.electronAPI.scheduler.logs(${JSON.stringify(t.id)})`);
      const r = (res?.runs || [])[0];
      return r && r.endedAt ? { ...r, dir: res.dir } : null;
    }, 90000, 700);
    const content = run ? await js(page, `window.electronAPI.scheduler.readLog(${JSON.stringify(`${run.dir}/${run.file}`.replace(/\\/g, '/'))})`) : null;
    const last = await js(page, `(async () => { const l = await window.electronAPI.scheduler.list(); const x = l.find(i => i.id === ${JSON.stringify(t.id)}); return x ? x.lastRun : null; })()`);
    return { task: t, run, text: String(content?.content || ''), last };
  };

  console.log('\n== A. 遍历 / 跳出 / 继续 / 抛错接管 / 真重试（一条流程全绿）==');
  const A = await runTask('E2E流程控制-正常', flowA);
  console.log('  A 归档日志：' + A.text.replace(/\s+/g, ' ').slice(0, 420));
  check('流程 A 跑成功', A.last?.success === true, JSON.stringify(A.last));
  check('遍历列表：每一项都跑到、序号从 0 开始', A.text.includes('处理 甲 (第0项)') && A.text.includes('处理 乙 (第1项)'), (A.text.match(/处理 [^\n]*/g) || []).join(' / '));
  check('跳出循环：命中后后面的项不再处理（丙没被处理）', !A.text.includes('处理 丙'), (A.text.match(/处理 [^\n]*/g) || []).join(' / '));
  check('跳出循环写清了停在第几项', /已跳出遍历（第 2\/3 项）/.test(A.text));
  check('跳出之后流程继续往下走', A.text.includes('遍历1跳出之后继续'));
  check('继续循环：只跳过本轮剩下的节点（乙没「收尾」、甲丙有）', A.text.includes('收尾 甲') && !A.text.includes('收尾 乙') && A.text.includes('收尾 丙'), (A.text.match(/收尾 [^\n]*/g) || []).join(' / '));
  check('第二段遍历跑完走「循环完成」', A.text.includes('遍历2完成'));
  check('主动抛错的错误信息里变量被解析', A.text.includes('金额对不上：100 ≠ 120'));
  check('主动抛错被「异常处理」接管、流程继续', A.text.includes('已接管：金额对不上：100 ≠ 120'));
  check('重试：第一次失败、第二次成功（日志留痕）', /第 2\/4 次尝试成功/.test(A.text), (A.text.match(/第 \d\/\d 次尝试[^\n]*/g) || []).join(' / '));
  check('重试的间隔真的生效（日志写了等 1 秒）', /1 秒后重试/.test(A.text));
  check('重试成功后走「完成后」分支', A.text.includes('重试块之后继续'));
  check('重试成功不进「仍失败」分支', !A.text.includes('仍失败（不该出现）'));
  check('测试服务确认第一次真的失败了（真重试，不是一次就过）', flakyHits === 2, `命中 ${flakyHits} 次`);

  console.log('\n== B. 重试用完次数 → 走「仍失败」分支 ==');
  const B = await runTask('E2E流程控制-重试失败', flowB);
  check('重试尝试次数 = 重试次数 + 1', (B.text.match(/次尝试失败/g) || []).length === 2, (B.text.match(/第 \d\/\d 次尝试[^\n]*/g) || []).join(' / '));
  check('日志明确写了「重试 3 次仍失败」', /重试 3 次仍失败/.test(B.text));
  check('失败被「仍失败」分支接管（流程本身仍成功）', B.last?.success === true && B.text.includes('已接管重试失败'));
  check('「仍失败」分支拿到真实原因（HTTP 500）', /已接管重试失败：HTTP 500/.test(B.text));
  check('测试服务确实被打了 3 次', alwaysHits >= 3, `命中 ${alwaysHits} 次`);

  console.log('\n== C. 重试没有「仍失败」分支 → 真失败 ==');
  const C = await runTask('E2E流程控制-重试无接管', flowC);
  check('流程 C 失败（lastRun.success=false）', C.last?.success === false, JSON.stringify(C.last));
  check('失败原因就是那次真实错误（HTTP 500）', /HTTP 500/.test(C.last?.message || ''), String(C.last?.message));
  check('运行日志里也留下这次失败', /结果: 失败/.test(C.text));

  console.log('\n== D. 主动抛错没人接管 → 真失败 ==');
  const D = await runTask('E2E流程控制-抛错未接管', flowD);
  check('流程 D 失败', D.last?.success === false, JSON.stringify(D.last));
  check('失败原因就是业务规则那句话', String(D.last?.message || '').includes('业务规则不通过'), String(D.last?.message));
  check('日志里看得到主动抛错', D.text.includes('主动抛错：业务规则不通过'));

  console.log('\n== E. 跳出循环不在循环体里 → 明确报错 ==');
  const E = await runTask('E2E流程控制-循环外跳出', flowE);
  check('流程 E 失败（不静默假成功）', E.last?.success === false, JSON.stringify(E.last));
  check('报错说清原因（不在循环体内）', /不在循环体内/.test(E.last?.message || ''), String(E.last?.message));

  console.log('\n== F. 画布：组件能拖、出口文字可见 ==');
  const paletteLabels = await js(page, PALETTE_LABELS);
  const hasLabel = (l) => Array.isArray(paletteLabels) && paletteLabels.includes(l);
  check('组件面板里有「遍历列表」', hasLabel('遍历列表'), `面板共 ${paletteLabels?.length} 项`);
  check('组件面板里有「跳出循环 / 继续循环」', hasLabel('跳出循环') && hasLabel('继续循环'));
  check('组件面板里有「重试」', hasLabel('重试'));
  check('组件面板里有「主动抛错」', hasLabel('主动抛错'));

  // 新节点会被放在已有节点下方（y 递增），可能落到可视区之外；React Flow 只渲染可视区内的节点，
  // 所以读节点文字前先「适应视图」（与其他 e2e 同款做法）
  const fitView = async () => {
    await js(page, `(() => { const b = document.querySelector('.react-flow__controls-fitview'); if (b) b.click(); return true; })()`);
    await sleep(500);
  };
  const nodeText = async (label) => js(page, `(() => {
    const n = Array.from(document.querySelectorAll('.react-flow__node')).find(x => (x.textContent || '').includes(${JSON.stringify(label)}));
    return n ? (n.textContent || '').replace(/\\s+/g, ' ') : '';
  })()`);
  const dragAndWait = async (label) => {
    const before = await js(page, `document.querySelectorAll('.react-flow__node').length`);
    const r = await dragByLabel(page, label);
    const grew = await waitFor(async () => {
      const n = await js(page, `document.querySelectorAll('.react-flow__node').length`);
      return n > before ? n : null;
    }, 8000, 400);
    return { r, grew, before };
  };  const rRetry = await dragAndWait('重试');
  await fitView();
  check('「重试」能拖到画布上', !!rRetry.grew, JSON.stringify(rRetry.r));
  const retryText = String(await nodeText('重试'));
  check('重试节点把三个出口写在脸上：要执行的流程 / 完成后 / 仍失败', retryText.includes('要执行的流程') && retryText.includes('完成后') && retryText.includes('仍失败'), retryText.slice(0, 80));

  const rFe = await dragAndWait('遍历列表');
  await fitView();
  check('「遍历列表」能拖到画布上', !!rFe.grew, JSON.stringify(rFe.r));
  const feText = String(await nodeText('遍历列表'));
  check('遍历节点标出「循环体 / 循环完成」', feText.includes('循环体') && feText.includes('循环完成'), feText.slice(0, 80));

  const rTry = await dragAndWait('异常处理');
  await fitView();
  check('「异常处理」能拖到画布上', !!rTry.grew, JSON.stringify(rTry.r));
  const tryText = String(await nodeText('异常处理'));
  check('异常处理节点标出「正常流程 / 出错时 / 最后执行」（catch 接得到了）', tryText.includes('正常流程') && tryText.includes('出错时') && tryText.includes('最后执行'), tryText.slice(0, 80));

  const rCond = await dragAndWait('条件判断');
  await fitView();
  check('「条件判断」能拖到画布上', !!rCond.grew, JSON.stringify(rCond.r));
  const condText = String(await nodeText('条件判断'));
  check('条件判断出口文字没被改坏（满足 / 不满足）', condText.includes('满足') && condText.includes('不满足'), condText.slice(0, 80));
  console.log('  画布上的节点:', JSON.stringify(await js(page, `Array.from(document.querySelectorAll('.react-flow__node')).map(n => (n.textContent || '').replace(/\\s+/g, ' ').slice(0, 46))`)));

  console.log('\n== 清理 ==');
  for (const t of [A, B, C, D, E]) {
    await js(page, `window.electronAPI.scheduler.remove(${JSON.stringify(t.task.id)})`);
  }
  const after = await js(page, `window.electronAPI.scheduler.list()`);
  const ids = [A, B, C, D, E].map((t) => t.task.id);
  check('测试任务已删除（不留残留）', Array.isArray(after) && !after.some((t) => ids.includes(t.id)));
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
