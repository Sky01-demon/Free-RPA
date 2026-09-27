// 真机验证（打包版 exe）：Python 组件端到端 —— 真实解释器、真实 pip、真实流程。
//
// 用法：
//   node scripts/e2e-python.cjs
// 覆盖打包版路径：FREE_RPA_EXE="C:/path/to/Free-RPA.exe" node scripts/e2e-python.cjs
//
// 覆盖范围：
//   A. 主进程能力：探测解释器（版本/真实路径）、自定义模块目录、跑内联代码（中文与带引号参数）、
//      跑 .py 脚本文件、超时强杀整棵进程树、解释器路径无效时的报错；应用模块目录里的 .py 真的能 import
//   B. pip：pip list 读到包、装一个「已满足」的包（pip 自己 → 无副作用）、空包名卸载被拦
//   C. 界面：「Python 环境」面板真的能打开，显示解释器可用 / 模块目录 / 已装包数量
//   D. 流程真跑：定时任务触发运行器 → python.run → python.callModule（自定义模块 + 模块目录）→ python.pipInstall
//      → 逐条核对运行日志里的哨兵（含中文、引号参数、模块返回值、镜像地址）
const net = require('net');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

// 统一入口：FREE_RPA_EXE 指定 → 用它；否则挑「仓库构建 / D 盘部署」里更新的那份（见 e2e-common.cjs）
const EXE = require('./e2e-common.cjs').resolveExe();
const PORT = Number(process.env.FREE_RPA_PY_PORT || 9427);
const WORK = process.env.FREE_RPA_PY_DIR || 'D:/自制RPA-e2e/python';
const TASK_NAME = 'E2E-Python';

let passed = 0, failed = 0;
const say = (line) => { try { fs.writeSync(1, line + '\n'); } catch { /* ignore */ } };
let STEP = 'boot';
const HEARTBEAT = path.join(os.tmpdir(), 'free-rpa-python-heartbeat.log');
try { fs.rmSync(HEARTBEAT, { force: true }); } catch { /* ignore */ }
const heartbeat = setInterval(() => {
  try { fs.appendFileSync(HEARTBEAT, `${new Date().toISOString()} ${STEP}\n`); } catch { /* ignore */ }
}, 2000);
process.on('uncaughtException', (err) => { say(`未捕获异常：${err?.stack || err}`); });
process.on('unhandledRejection', (err) => { say(`未处理的 Promise 拒绝：${err?.stack || err}`); });

const check = (name, ok, detail = '') => {
  if (ok) { passed++; say(`  ✓ ${name}${detail ? ' | ' + detail : ''}`); }
  else { failed++; say(`  ✗ ${name}${detail ? ' | ' + detail : ''}`); }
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
  ws.onmessage = (ev) => {
    let m = null;
    try { m = JSON.parse(ev.data); } catch { return; }
    if (m && m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  ws.onclose = () => { for (const [, res] of pending) res({ __closed: true }); pending.clear(); };
  const send = (method, params) => new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP 超时: ${method}`)); }, 120000);
    pending.set(id, (m) => { clearTimeout(timer); resolve(m); });
    try { ws.send(JSON.stringify({ id, method, params })); } catch (err) { clearTimeout(timer); pending.delete(id); reject(err); }
  });
  return { send, ready, close: () => { try { ws.close(); } catch { /* ignore */ } } };
}
async function js(page, expression, awaitPromise = true) {
  const r = await page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
  if (r?.__closed) throw new Error('CDP 连接已关闭（窗口可能被关掉了）');
  if (r?.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
  return r?.result?.result?.value;
}
const py = (page, expr) => js(page, `window.electronAPI.python.${expr}`);
// React 受控输入：必须走原生 setter + input 事件，直接改 value 不会触发 onChange
const setFieldValue = (page, elementExpr, text) => js(page, `(() => {
  const el = ${elementExpr};
  if (!el) return null;
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(text)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return el.value;
})()`);
const PANEL_EXPR = `Array.from(document.querySelectorAll('.ant-modal-wrap')).find(x => getComputedStyle(x).display !== 'none' && (x.textContent || '').includes('Python 环境'))`;
async function mouseClick(page, x, y) {
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
  // 移动与按下之间留一拍：Tooltip 会在 hover 后浮出来，紧跟着按下去容易被它吃掉（真机踩到过）
  await sleep(150);
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await sleep(60);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}

// ---------------- 流程 JSON 工具 ----------------
const node = (id, label, activityType, config) => ({ id, type: 'base', position: { x: 300, y: 100 }, data: { label, activityType, config, outputs: {} } });
const edge = (source, target) => ({ id: `e-${source}-${target}`, source, target, sourceHandle: 'default', type: 'smoothstep' });
const logNode = (id, message) => node(id, '输出日志', 'system.log', { message, level: 'info' });

// 自定义模块：被流程里的「调用 Python 模块」按模块名 import（模块目录在 WORK/lib）
const PYLIB_SOURCE = [
  'def shout(text):',
  '    return {"shout": text + "!!", "len": len(text)}',
  '',
  'class Tools:',
  '    @staticmethod',
  '    def greet(name):',
  '        return "你好，" + name',
].join('\n');

const RUN_CODE = [
  'import json, os, sys',
  'print(json.dumps({"msg": "run-ok", "argv": "|".join(sys.argv[1:]), "cwd": os.path.basename(os.getcwd())}, ensure_ascii=False))',
].join('\n');

async function main() {
  say('== 准备：清残留实例、准备临时目录 ==');
  try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* 没在运行更好 */ }
  check(`${PORT} 端口空闲（没有残留实例）`, await waitFor(async () => !(await portBusy(PORT)), 20000, 500));

  fs.rmSync(WORK, { recursive: true, force: true });
  for (const d of ['flows', 'lib', 'scripts']) fs.mkdirSync(path.join(WORK, d), { recursive: true });
  const libSource = path.join(WORK, 'lib', 'e2e_pylib.py');
  fs.writeFileSync(libSource, PYLIB_SOURCE, 'utf-8');
  const scriptFile = path.join(WORK, 'scripts', 'hello.py');
  fs.writeFileSync(scriptFile, 'import sys\nprint("script-ok " + "|".join(sys.argv[1:]))\n', 'utf-8');
  // requirements.txt / 模块文件都带空格+中文（Windows 真机最常见，也最容易被按空格拆坏）
  const reqDir = path.join(WORK, 'req 目录 带空格');
  fs.mkdirSync(reqDir, { recursive: true });
  const reqFileOk = path.join(reqDir, '需求.txt');
  fs.writeFileSync(reqFileOk, 'pip\n', 'utf-8');
  const reqFileBad = path.join(reqDir, '坏需求.txt');
  fs.writeFileSync(reqFileBad, 'this is not a valid requirement ===\n', 'utf-8');
  const fileModDir = path.join(WORK, '模块 目录');
  fs.mkdirSync(fileModDir, { recursive: true });
  const fileModPath = path.join(fileModDir, '我的工具.py');
  fs.writeFileSync(fileModPath, 'def hello(name):\n    return {"hi": name, "tag": "file-path"}\n', 'utf-8');
  const LIB_DIR = path.join(WORK, 'lib').replace(/\\/g, '/');

  const flow = {
    id: 'e2e_python', name: TASK_NAME, description: 'Python 组件真机 e2e', variables: [], elements: [],
    nodes: [
      node('start', '开始', 'start', {}),
      node('run1', '运行 Python', 'python.run', {
        source: 'code', scriptPath: '', code: RUN_CODE, args: '中文参数 "带 空格"', outputMode: 'json',
        resultVariable: 'e2ePyRun', workDir: '', moduleDirs: '', interpreter: 'auto', interpreterPath: '', timeout: 60,
      }),
      logNode('l1', 'SENTINEL-RUN|msg={{e2ePyRun.result.msg}}|argv={{e2ePyRun.result.argv}}|exit={{python_run_exitCode}}|success={{e2ePyRun.success}}'),
      logNode('l1b', 'SENTINEL-RAW|{{e2ePyRun.stdout}}'),
      node('call1', '调用 Python 模块', 'python.callModule', {
        module: 'e2e_pylib', function: 'shout', args: '["中文"]', kwargs: '{}',
        resultVariable: 'e2ePyCall', moduleDirs: LIB_DIR, workDir: '', interpreter: 'auto', interpreterPath: '', timeout: 60,
      }),
      logNode('l2', 'SENTINEL-CALL|json={{python_callModule_resultJson}}|ok={{python_callModule_success}}'),
      node('call2', '调用 Python 模块', 'python.callModule', {
        module: 'e2e_pylib', function: 'Tools.greet', args: '["小明"]', kwargs: '{}',
        resultVariable: 'e2ePyCall2', moduleDirs: LIB_DIR, workDir: '', interpreter: 'auto', interpreterPath: '', timeout: 60,
      }),
      logNode('l2b', 'SENTINEL-CLASS|json={{python_callModule_resultJson}}'),
      node('call3', '调用 Python 模块', 'python.callModule', {
        module: fileModPath, function: 'hello', args: '["中文 名字"]', kwargs: '{}',
        resultVariable: 'e2eFileMod', moduleDirs: '', workDir: '', interpreter: 'auto', interpreterPath: '', timeout: 60,
      }),
      logNode('l2c', 'SENTINEL-FILEMOD|ok={{python_callModule_success}}|{{python_callModule_resultJson}}|END'),
      node('pip1', '安装 Python 包', 'python.pipInstall', {
        packages: 'pip', mirror: 'tsinghua', mirrorUrl: '', upgrade: false, userSite: false,
        resultVariable: 'e2ePip', interpreter: 'auto', interpreterPath: '', timeout: 300,
      }),
      logNode('l3', 'SENTINEL-PIP|success={{e2ePip.success}}|exit={{e2ePip.exitCode}}'),
      node('req1', '安装 Python 包', 'python.pipInstall', {
        packages: '"' + reqFileOk + '"', mirror: 'tsinghua', mirrorUrl: '', upgrade: false, userSite: false,
        resultVariable: 'e2eReq', interpreter: 'auto', interpreterPath: '', timeout: 180,
      }),
      logNode('l4', 'SENTINEL-REQ|success={{e2eReq.success}}|exit={{e2eReq.exitCode}}|{{e2eReq.output}}|END'),
      node('req2', '安装 Python 包', 'python.pipInstall', {
        packages: '"' + reqFileBad + '"', mirror: 'tsinghua', mirrorUrl: '', upgrade: false, userSite: false,
        resultVariable: 'e2eReqBad', interpreter: 'auto', interpreterPath: '', timeout: 180,
      }),
      logNode('l4b', 'SENTINEL-REQBAD|success={{e2eReqBad.success}}|exit={{e2eReqBad.exitCode}}|{{e2eReqBad.output}}|END'),
      node('end', '结束', 'flow.end', {}),
    ],
    edges: [
      edge('start', 'run1'), edge('run1', 'l1'), edge('l1', 'l1b'), edge('l1b', 'call1'),
      edge('call1', 'l2'), edge('l2', 'call2'), edge('call2', 'l2b'), edge('l2b', 'call3'),
      edge('call3', 'l2c'), edge('l2c', 'pip1'),
      edge('pip1', 'l3'), edge('l3', 'req1'), edge('req1', 'l4'), edge('l4', 'req2'), edge('req2', 'l4b'), edge('l4b', 'end'),
    ],
  };
  const flowPath = path.join(WORK, 'flows', 'python.json').replace(/\\/g, '/');
  fs.writeFileSync(flowPath, JSON.stringify(flow, null, 2), 'utf-8');

  STEP = 'app-launch';
  say('\n== 启动打包版 ==');
  const app = spawn(EXE, [`--remote-debugging-port=${PORT}`], { detached: true, stdio: 'ignore' });
  app.unref();
  let page = null;
  let appModulesDir = '';
  const createdInAppDir = [];
  let taskId = '';
  let exportParent = '';
  try {
    const editor = await waitFor(async () => {
      try {
        const l = await getJson(`http://127.0.0.1:${PORT}/json/list`);
        return l.find((t) => t.type === 'page' && /index\.html/.test(t.url || '') && !/taskId=/.test(t.url || '')) || null;
      } catch { return null; }
    }, 90000);
    if (!check('打包版渲染进程就绪', !!editor, String(editor?.url || '').slice(0, 90))) return 0;
    page = cdp(editor.webSocketDebuggerUrl);
    await page.ready; await page.send('Runtime.enable');
    await sleep(1500);

    STEP = 'A-env';
    say('\n== A. 主进程能力：探测 / 模块目录 / 跑代码 / 超时 ==');
    check('preload 暴露了 electronAPI.python', await js(page, `!!(window.electronAPI && window.electronAPI.python)`));

    const info = await py(page, `detect({ interpreter: 'auto', refresh: true })`);
    check('解释器探测到本机 Python', !!info?.ok, JSON.stringify({ version: info?.version, label: info?.label, realPath: info?.realPath }).slice(0, 160));
    check('版本号形如 3.x', /^\d+\.\d+/.test(String(info?.version || '')), String(info?.version));
    check('给出真实 python.exe 路径', !!String(info?.realPath || '') && fs.existsSync(info.realPath), String(info?.realPath || '').slice(0, 120));

    const dirRes = await py(page, `modulesDir()`);
    appModulesDir = String(dirRes?.dir || '');
    check('自定义模块目录路径可用', !!appModulesDir && fs.existsSync(appModulesDir), appModulesDir);

    // 往应用模块目录里丢一个 .py：证明「丢进去就能 import」（这是给用户的核心承诺）
    const appLibName = 'e2e_applib';
    const appLibPath = path.join(appModulesDir, `${appLibName}.py`);
    fs.writeFileSync(appLibPath, 'def hello():\n    return "app-module-ok"\n', 'utf-8');
    createdInAppDir.push(appLibPath);
    const imported = await py(page, `run(${JSON.stringify({ source: 'code', code: `import ${appLibName}\nprint(${appLibName}.hello())`, timeoutSec: 60 })})`);
    check('模块目录里的 .py 直接 import 到（不用配 sys.path）', imported?.ok === true && String(imported.stdout).includes('app-module-ok'), JSON.stringify(imported?.stdout || imported?.error).slice(0, 140));

    const inline = await py(page, `run(${JSON.stringify({ source: 'code', code: RUN_CODE, args: '中文参数 "带 空格"', outputMode: 'json', timeoutSec: 60 })})`);
    let inlineJson = null;
    try { inlineJson = JSON.parse(String(inline?.stdout || '').trim()); } catch { /* 解析失败下面断言会报 */ }
    check('内联代码执行成功（退出码 0）', inline?.ok === true && Number(inline?.exitCode) === 0, `exit=${inline?.exitCode}`);
    check('中文参数与带引号参数原样传到 sys.argv', inlineJson?.argv === '中文参数|带 空格', String(inlineJson?.argv));
    check('中文输出不乱码', String(inline?.stdout || '').includes('中文参数'), String(inline?.stdout || '').slice(0, 100));

    const scriptRun = await py(page, `run(${JSON.stringify({ source: 'script', scriptPath: scriptFile.replace(/\\/g, '/'), args: 'a b', timeoutSec: 60 })})`);
    check('跑磁盘上的 .py 脚本文件', scriptRun?.ok === true && String(scriptRun.stdout).includes('script-ok a|b'), JSON.stringify(scriptRun?.stdout || scriptRun?.error).slice(0, 140));

    const missing = await py(page, `run(${JSON.stringify({ source: 'script', scriptPath: path.join(WORK, 'no-such.py').replace(/\\/g, '/'), timeoutSec: 20 })})`);
    check('脚本不存在时给明确报错（不是静默成功）', missing?.ok === false && /不存在/.test(String(missing?.error || '')));

    const badInterp = await py(page, `run(${JSON.stringify({ source: 'code', code: 'print(1)', interpreter: 'custom', interpreterPath: 'C:/definitely-not/python.exe', timeoutSec: 20 })})`);
    check('自定义解释器路径无效时如实报错', badInterp?.ok === false && /自定义解释器不可用/.test(String(badInterp?.error || '')), String(badInterp?.error || '').slice(0, 100));

    // 工作目录：填了就必须真的用它（不存在时以前会静默跑到脚本目录，用户不知情）
    const wdRun = await py(page, `run(${JSON.stringify({ source: 'code', code: 'import os;print(os.path.basename(os.getcwd()))', workDir: WORK, timeoutSec: 60 })})`);
    check('工作目录真的生效（进程 cwd = 填的目录）', wdRun?.ok === true && String(wdRun?.stdout || '').trim() === path.basename(WORK), JSON.stringify({ stdout: wdRun?.stdout, workDir: WORK }).slice(0, 140));
    const wdBad = await py(page, `run(${JSON.stringify({ source: 'code', code: 'print(1)', workDir: 'C:/definitely/not/exist/xyz', timeoutSec: 20 })})`);
    check('工作目录不存在时如实报错（不是静默换目录跑）', wdBad?.ok === false && /工作目录不存在/.test(String(wdBad?.error || '')), String(wdBad?.error || '').slice(0, 110));

    // 大段单行中文输出：管道按 64KB 分块，分块解码写不对就会把汉字劈成乱码
    const bigOneLine = await py(page, `run(${JSON.stringify({ source: 'code', code: "print('汉' * 40000)", timeoutSec: 60 })})`);
    const bigText = String(bigOneLine?.stdout || '').replace(/\r?\n$/, '');
    check('大段单行中文输出不乱码（跨 64KB 分块边界）', bigText === '汉'.repeat(40000) && !bigText.includes(String.fromCharCode(0xFFFD)), `len=${bigText.length}`);

    const t0 = Date.now();
    const slow = await py(page, `run(${JSON.stringify({ source: 'code', code: 'import time\nprint("start")\ntime.sleep(60)\nprint("never")', timeoutSec: 3 })})`);
    const elapsed = Date.now() - t0;
    check('超时会强杀进程（不会一直挂着）', slow?.ok === false && slow?.timedOut === true && elapsed < 20000, `耗时 ${elapsed} ms`);
    check('超时前已产生的输出仍然带回来', String(slow?.stdout || '').includes('start'));

    STEP = 'B-pip';
    say('\n== B. pip：列表 / 装包 / 卸载守护 ==');
    const list = await py(page, `listPackages({ interpreter: 'auto' })`);
    const pkgNames = (list?.packages || []).map((p) => p.name);
    check('pip list 读到了包列表', list?.ok === true && pkgNames.length > 0, `共 ${pkgNames.length} 个`);
    check('列表里一定有 pip 自己（本轮就是它装的）', pkgNames.includes('pip'), pkgNames.slice(0, 8).join(','));

    const install = await py(page, `pipInstall(${JSON.stringify({ interpreter: 'auto', packages: ['pip'], mirrorUrl: '', timeoutSec: 180 })})`);
    // 已装过 = 无副作用；pip 会说 Requirement already satisfied，或者真去核对版本
    check('装一个已满足的包：pip 真跑通（退出码 0）', install?.ok === true && Number(install?.exitCode) === 0, JSON.stringify(install?.error || '').slice(0, 120));
    check('pip 输出被原样带回来（日志可见）', String(install?.output || '').length > 20, String(install?.output || '').split('\n').slice(-1)[0].slice(0, 90));

    const emptyUninstall = await py(page, `pipUninstall({ interpreter: 'auto', packages: [] })`);
    check('没填包名时卸载被拦（不会误删）', emptyUninstall?.ok === false && /没有要卸载/.test(String(emptyUninstall?.error || '')));
    // 真跑一次卸载链路，但挑一个肯定不存在的包名：pip 会「Skipping … not installed」，退出码 0，对本机无副作用
    const noopUninstall = await py(page, `pipUninstall({ interpreter: 'auto', packages: ['free-rpa-e2e-nonexistent-pkg'], timeoutSec: 120 })`);
    check('卸载链路真跑通（不存在的包：成功但什么都没删）', noopUninstall?.ok === true && (noopUninstall?.removed || []).length === 0, JSON.stringify(noopUninstall?.output || '').slice(-90));

    STEP = 'C-panel';
    say('\n== C. 界面：「Python 环境」面板 ==');
    const btn = await js(page, `(() => {
      const b = Array.from(document.querySelectorAll('button')).find(x => x.querySelector('.anticon-code') && x.getBoundingClientRect().top < 60);
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (check('工具栏有「Python 环境」按钮', !!btn, JSON.stringify(btn))) {
      // 点一次没开就重试：单次点击偶发丢失（Tooltip 遮挡）不该算产品缺陷
      let opened = false;
      for (let attempt = 1; attempt <= 3 && !opened; attempt++) {
        await mouseClick(page, btn.x, btn.y);
        opened = !!(await waitFor(async () => await js(page, `!!(() => { const w = ${PANEL_EXPR}; return !!w; })()`), 6000, 400));
        if (!opened) say(`  · 第 ${attempt} 次点击没打开面板，重试一次`);
      }
      check('面板能被工具栏按钮打开', opened, opened ? '' : '连点 3 次都没打开');
      const readPanel = () => js(page, `(() => {
        const w = Array.from(document.querySelectorAll('.ant-modal-wrap')).find(x => getComputedStyle(x).display !== 'none' && (x.textContent || '').includes('Python 环境'));
        if (!w) return null;
        const m = w.querySelector('.ant-modal');
        const text = (m.textContent || '').replace(/\\s+/g, ' ');
        return {
          text: text.slice(0, 400),
          tags: Array.from(m.querySelectorAll('.ant-tag')).map(t => (t.textContent || '').trim()),
          inputs: Array.from(m.querySelectorAll('input')).map(i => i.value).filter(Boolean),
          count: Number((/已安装的包（(\\d+)）/.exec(text) || [0, '0'])[1]),
        };
      })()`);
      // 面板是异步拉数据的：先等「解释器 + 包列表」都落地，再断言（直接断言会拿到加载中的空值）
      const panel = await waitFor(async () => {
        const p = await readPanel();
        return p && p.tags.length > 0 && p.count > 0 ? p : null;
      }, 60000, 500) || await readPanel();
      if (check('面板拉到数据（解释器 + 包列表）', !!panel, String(panel?.text || '').slice(0, 90))) {
        check('面板显示解释器可用与版本', (panel.tags || []).some((t) => /可用/.test(t) && /Python \d/.test(t)), JSON.stringify(panel.tags));
        check('面板显示自定义模块目录（与应用路径一致）', (panel.inputs || []).some((v) => appModulesDir && v.replace(/\\/g, '/') === appModulesDir.replace(/\\/g, '/')), JSON.stringify(panel.inputs).slice(0, 160));
        check('面板读到了已安装的包（数量 > 0）', panel.count > 0, `已安装的包（${panel.count}）`);
        check('面板里有装包/卸载/模块目录三个动作', /安装新包/.test(panel.text) && /自定义模块目录/.test(panel.text) && panel.text.includes('已安装的包'));

        STEP = 'C-panel-install';
        // 在面板里真的点一次「安装」：填「pip, pip」（逗号分隔 + 重复），装的是已满足的 pip（无副作用）
        // —— 既验界面装包链路，也验「逗号分隔不会被当成一个包名丢给 pip」这条解析
        const filled = await setFieldValue(page, `(() => { const w = ${PANEL_EXPR}; return w ? w.querySelector('textarea') : null; })()`, 'pip, pip');
        check('面板安装框能填多包文本', filled === 'pip, pip', String(filled));
        const findInstallBtn = `(() => {
          const w = ${PANEL_EXPR}; if (!w) return null;
          const b = Array.from(w.querySelectorAll('button')).find(x => (x.textContent || '').replace(/\\s+/g, '') === '安装');
          if (!b) return null;
          b.scrollIntoView({ block: 'center' });
          const r = b.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`;
        // 先滚到可见处再量坐标：弹窗内容区是滚动的，量到屏幕外的坐标点下去会点到遮罩（把弹窗关掉）
        await js(page, findInstallBtn);
        await sleep(500);
        const installBtn = await js(page, findInstallBtn);
        if (check('面板有待填的「安装」按钮', !!installBtn, JSON.stringify(installBtn))) {
          await mouseClick(page, installBtn.x, installBtn.y);
          const stillOpen = await js(page, `!!(() => { const w = ${PANEL_EXPR}; return !!w; })()`);
          check('点安装后面板还在（没点到遮罩）', stillOpen);
          const installText = await waitFor(async () => await js(page, `(() => {
            const w = ${PANEL_EXPR}; if (!w) return null;
            const pre = w.querySelector('pre');
            const t = pre ? (pre.textContent || '') : '';
            return /Requirement already satisfied|Successfully installed|ERROR/i.test(t) ? t : null;
          })()`), 120000, 1000);
          const gotOutput = !!installText;
          check('面板装包真的跑完并显示 pip 输出', gotOutput, gotOutput ? String(installText).split('\n').slice(-2).join(' ').slice(0, 120) : '没等到输出（可能按钮没点中）');
          check('多包文本被正确拆分（没报 Invalid requirement）', gotOutput && !/Invalid requirement/i.test(String(installText)), gotOutput ? String(installText).slice(0, 120) : '没有输出，无法判定');
        }
      }
      // 关掉面板（走右上角 X，真点击）
      const closePt = opened ? await js(page, `(() => {
        const w = Array.from(document.querySelectorAll('.ant-modal-wrap')).find(x => getComputedStyle(x).display !== 'none' && (x.textContent || '').includes('Python 环境'));
        const b = w && w.querySelector('.ant-modal-close');
        if (!b) return null;
        const r = b.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`) : null;
      if (closePt) await mouseClick(page, closePt.x, closePt.y);
      const panelGone = opened
        ? await waitFor(async () => !(await js(page, `Array.from(document.querySelectorAll('.ant-modal-wrap')).some(x => getComputedStyle(x).display !== 'none' && (x.textContent || '').includes('Python 环境'))`)), 8000, 400)
        : null;
      check('面板能关掉', !!panelGone, closePt ? '点右上角 X' : '面板没打开，跳过');
    }

    STEP = 'D-flow';
    say('\n== D. 流程真跑：定时任务触发运行器（python.run → callModule → pipInstall） ==');
    const task = await js(page, `window.electronAPI.scheduler.create(${JSON.stringify({ name: TASK_NAME, workflowPath: flowPath, type: 'interval', minutes: 600, enabled: false })})`);
    taskId = String(task?.id || '');
    check('定时任务已建（指向 Python 流程）', !!taskId, taskId);
    if (taskId) {
      // 等最后一个哨兵：requirements / 模块文件路径这两个新节点排在 pip 步骤之后
      const sentinel = 'SENTINEL-REQBAD';
      let runLog = '';
      let sentinelAt = 0;
      try {
        await js(page, `window.electronAPI.scheduler.runNow(${JSON.stringify(taskId)})`);
        const started = Date.now();
        let lastBeat = 0;
        while (Date.now() - started < 240000) {
          try {
            const logs = await js(page, `window.electronAPI.scheduler.logs(${JSON.stringify(taskId)})`);
            const run = (logs?.runs || [])[0];
            if (run) {
              const logPath = `${logs.dir}/${run.file}`.replace(/\\/g, '/');
              const t = await js(page, `window.electronAPI.scheduler.readLog(${JSON.stringify(logPath)})`);
              const body = typeof t === 'string' ? t : String(t?.content || '');
              if (body.includes(sentinel)) {
                runLog = body;
                if (!sentinelAt) sentinelAt = Date.now();
                // 哨兵到手时收尾行可能还没落盘：等「结果: 成功/失败」出现再定论（最多再等 30s，不会把真失败拖成超时）
                if (/结果[:：]\s*(成功|失败)/.test(body) || Date.now() - sentinelAt > 30000) break;
              }
            }
          } catch (err) { say(`  ! 轮询出错（继续等）：${String(err.message).slice(0, 120)}`); }
          if (Date.now() - lastBeat > 15000) { lastBeat = Date.now(); say(`  · 等待中… ${Math.round((Date.now() - started) / 1000)}s`); }
          await sleep(1000);
        }
      } catch (err) {
        check('「立即运行」被接受', false, String(err.message).slice(0, 160));
      }
      const grep = (re) => (runLog.match(re) || [])[1];
      check('流程跑到结尾哨兵（整条链路真的跑完了）', !!runLog, runLog ? `${runLog.length} 字符` : '没等到哨兵');
      if (runLog) {
        check('① 运行 Python：退出码 0 、参数与 JSON 结果都对', grep(/SENTINEL-RUN\|msg=([^|]*)\|/) === 'run-ok' && grep(/argv=(.*?)\|exit=/) === '中文参数|带 空格' && grep(/exit=(-?\d+)/) === '0', (runLog.match(/SENTINEL-RUN[^\n]*/) || [''])[0].slice(0, 160));
        check('① 内联代码的 stdout 被原样带进日志', /SENTINEL-RAW\|[^\n]*run-ok/.test(runLog), (runLog.match(/SENTINEL-RAW[^\n]*/) || [''])[0].slice(0, 120));
        check('② 调用自定义模块：返回值 JSON 正确（中文没乱码）', /SENTINEL-CALL\|json=[^\n]*中文!!/.test(runLog) && /SENTINEL-CALL\|json=[^\n]*ok=true/.test(runLog), (runLog.match(/SENTINEL-CALL[^\n]*/) || [''])[0].slice(0, 160));
        check('③ 调用模块里的「类.方法」也通', /SENTINEL-CLASS\|json=[^\n]*你好/.test(runLog), (runLog.match(/SENTINEL-CLASS[^\n]*/) || [''])[0].slice(0, 160));
        check('④ 装包步骤跑到了镜像源（镜像选择真的生效）', /源：https:\/\/pypi\.tuna\.tsinghua\.edu\.cn\/simple/.test(runLog), (runLog.match(/pip 安装[^\n]*/) || [''])[0].slice(0, 160));
        check('④ 装包结论落到日志（成功或如实报错）', /SENTINEL-PIP\|success=(true|false)\|exit=(-?\d+)/.test(runLog), (runLog.match(/SENTINEL-PIP[^\n]*/) || [''])[0].slice(0, 120));
        const seg = (name) => (runLog.match(new RegExp('SENTINEL-' + name + '\\|([\\s\\S]*?)\\|END')) || [])[1] || '';
        const fileModSeg = seg('FILEMOD');
        const reqSeg = seg('REQ');
        const reqBadSeg = seg('REQBAD');
        check('⑤ 模块写成 .py 文件路径（含空格+中文）也能调用', /ok=true/.test(fileModSeg) && /file-path/.test(fileModSeg) && /中文 名字/.test(fileModSeg), fileModSeg.slice(0, 150));
        check('⑥ requirements.txt 路径（含空格+中文）原样传给 pip 并真读到', /success=true\|exit=0/.test(reqSeg) && /already satisfied/i.test(reqSeg) && reqSeg.includes('需求.txt') && !reqSeg.includes(String.fromCharCode(0xFFFD)), reqSeg.slice(0, 150));
        check('⑥ 日志写明按 requirements.txt 装（路径没被拆坏）', /pip 安装 requirements\.txt[:：][^\n]*需求\.txt/.test(runLog), (runLog.match(/pip 安装 requirements[^\n]*/) || [''])[0].slice(0, 160));
        check('⑥ 坏 requirements 如实失败（退出码非 0 + 指到具体文件）', /success=false\|exit=1/.test(reqBadSeg) && /Invalid requirement/i.test(reqBadSeg) && reqBadSeg.includes('坏需求.txt'), reqBadSeg.slice(0, 150));
        check('运行日志尾部写明「结果: 成功」', /结果:\s*成功/.test(runLog), (runLog.match(/结果:[^\n]*/) || [''])[0].slice(0, 80));

        const lastRun = await js(page, `(async () => { const l = await window.electronAPI.scheduler.list(); const t = l.find(x => x.id === ${JSON.stringify(taskId)}); return t ? t.lastRun || null : null; })()`);
        check('任务记录 lastRun 成功', lastRun?.success === true, JSON.stringify(lastRun).slice(0, 140));
      }
    }

    STEP = 'E-robot';
    say('\n== E. 导出的机器人也能跑 Python（机器人模式下的能力 IPC） ==');
    exportParent = path.join(os.tmpdir(), 'free-rpa-e2e-python-export');
    fs.rmSync(exportParent, { recursive: true, force: true });
    fs.mkdirSync(exportParent, { recursive: true });
    const robotFlow = JSON.parse(JSON.stringify(flow));
    robotFlow.id = 'e2e_python_robot';
    robotFlow.name = TASK_NAME;
    const exported = await js(page, `window.electronAPI.robot.exportTo(${JSON.stringify(TASK_NAME)}, ${JSON.stringify(robotFlow)}, ${JSON.stringify(exportParent)})`);
    if (check('导出便携 EXE 成功', !!exported?.ok, JSON.stringify(exported).slice(0, 200))) {
      check('导出目录里有 exe 与 robot.json', fs.existsSync(exported.exePath) && fs.existsSync(path.join(exported.outDir, 'robot.json')));
      const robotLogPath = path.join(exported.outDir, 'robot.log');
      const child = spawn(exported.exePath, ['--run-robot', path.join(exported.outDir, 'robot.json')], { stdio: 'ignore' });
      const exit = await Promise.race([
        new Promise((r) => child.on('exit', (code) => r({ code }))),
        sleep(180000).then(() => ({ code: null, timeout: true })),
      ]);
      if (exit.timeout) { try { child.kill(); } catch { /* ignore */ } }
      const robotLog = fs.existsSync(robotLogPath) ? fs.readFileSync(robotLogPath, 'utf-8') : '';
      check('机器人跑完自动退出且退出码 0', exit.code === 0, JSON.stringify(exit));
      check('robot.log 里 Python 组件真的执行了（不是「需要 Electron 桌面版」）', /SENTINEL-RUN\|msg=run-ok/.test(robotLog) && !/需要 Electron 桌面版/.test(robotLog), (robotLog.match(/SENTINEL-RUN[^\n]*/) || [''])[0].slice(0, 120));
      check('机器人里调自定义模块也通（中文没乱码）', /SENTINEL-CALL\|[^\n]*中文!!/.test(robotLog), (robotLog.match(/SENTINEL-CALL[^\n]*/) || [''])[0].slice(0, 120));
      check('robot.log 以「[成功]」收尾', /\[成功\]/.test(robotLog), (robotLog.match(/\[成功\][^\n]*/) || [''])[0].slice(0, 60));
    }
  } finally {
    STEP = 'cleanup';
    try { if (taskId) await js(page, `window.electronAPI.scheduler.remove(${JSON.stringify(taskId)})`); } catch { /* ignore */ }
    for (const f of createdInAppDir) { try { fs.rmSync(f, { force: true }); } catch { /* ignore */ } }
    // 测试模块被 import 过，Python 会留一份字节码缓存；只清测试自己的那份，不动用户模块的缓存
    try {
      const cacheDir = path.join(appModulesDir, '__pycache__');
      for (const f of fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir) : []) {
        if (f.startsWith('e2e_applib')) fs.rmSync(path.join(cacheDir, f), { force: true });
      }
    } catch { /* ignore */ }
    // 导出产物是同一份运行时（同盘硬链接，删了也不占空间）：测完即清，不留测试垃圾
    if (exportParent) { try { fs.rmSync(exportParent, { recursive: true, force: true }); } catch { /* ignore */ } }
    try { page?.close(); } catch { /* ignore */ }
    clearInterval(heartbeat);
    try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
    try { fs.rmSync(WORK, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  await sleep(500);
  say(`\n结果: ${passed} 通过, ${failed} 失败`);
  return failed === 0 ? 0 : 1;
}

main()
  .then((code) => { process.exit(code ?? (failed === 0 ? 0 : 1)); })
  .catch((err) => {
    console.error('\n脚本异常: ' + (err?.stack || err));
    try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
    process.exit(2);
  });
