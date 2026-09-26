/**
 * 端到端验证「元素拾取」全链路（真实 Chrome，无 Electron）：
 *
 *   桌面版发指令（/bridge/poll 长轮询）
 *     → 插件注入 smart-locator.js + 拾取器到目标标签（含 iframe）
 *       → 页面里鼠标划过高亮、点击命中
 *         → 拾取结果 POST /pick 回到桌面版（候选定位器 + 网页对象信息）
 *
 * 用法：node scripts/e2e-extension-pick.cjs
 * 特点：全程用一次性临时配置 + CDP `Extensions.loadUnpacked` 加载未打包插件，
 *       不写注册表、不碰你日常用的浏览器配置；跑完自动关浏览器并清理。
 * 前提：本地 27419 端口没被别的程序（例如正在运行的 Free-RPA）占用。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const { execFile, spawn } = require('child_process');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const HOME = os.homedir();
const EXT_DIR = path.join(ROOT, 'browser-extension');
const PORT = 27419;
const BASE = `http://127.0.0.1:${PORT}`;
const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(HOME, 'AppData', 'Local', 'Google', 'Chrome', 'Application', 'chrome.exe'),
];
const EDGE_CANDIDATES = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

/** Playwright 自带的 Chromium（产品里「拾取浏览器（推荐）」用的就是它） */
function findPlaywrightChromium() {
  const root = path.join(HOME, 'AppData', 'Local', 'ms-playwright');
  try {
    for (const d of fs.readdirSync(root)) {
      if (!/^chromium-/.test(d)) continue;
      for (const sub of ['chrome-win64', 'chrome-win']) {
        const exe = path.join(root, d, sub, 'chrome.exe');
        if (fs.existsSync(exe)) return exe;
      }
    }
  } catch { /* ignore */ }
  return null;
}

// 命令行：--mode=cdp-load（默认，模拟「手动加载未打包插件」）| --mode=load-extension（产品的零点击路径）
const ARGV = process.argv.slice(2);
const MODE = (ARGV.find((a) => a.startsWith('--mode=')) || '--mode=cdp-load').split('=')[1];
const EXE_ARG = ((ARGV.find((a) => a.startsWith('--exe=')) || '').split('=').slice(1).join('=')) || '';
const LOAD_EXTENSION = MODE === 'load-extension';

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  ✓ ${name}${detail ? ' | ' + detail : ''}`); }
  else { failed++; console.error(`  ✗ ${name}${detail ? ' | ' + detail : ''}`); }
  return ok;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}

function getJson(url, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

/** 极简 CDP 客户端（Node 自带 WebSocket） */
function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let seq = 0;
  const waiting = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id); }
  };
  const ready = new Promise((resolve, reject) => { ws.onopen = () => resolve(); ws.onerror = () => reject(new Error('CDP 连接失败')); });
  return {
    ready,
    send(method, params = {}) {
      const id = ++seq;
      return new Promise((resolve) => { waiting.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
    },
    close() { try { ws.close(); } catch { /* ignore */ } },
  };
}

async function killProfileProcesses(profileDir) {
  const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*${profileDir.replace(/\\/g, '\\\\')}*' } | ForEach-Object { $_.ProcessId }`;
  const out = await new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 30000, windowsHide: true }, (e, o) => resolve(String(o || '')));
  });
  const pids = out.split(/\s+/).map((s) => parseInt(s, 10)).filter((n) => Number.isFinite(n) && n > 0);
  for (const pid of pids) {
    await new Promise((resolve) => execFile('taskkill.exe', ['/F', '/T', '/PID', String(pid)], { windowsHide: true }, () => resolve()));
  }
  return pids;
}

/** 测试页：一个按钮 + 一段文本，用来验证候选定位器 */
function startTestPage() {
  const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>Free-RPA 拾取测试页</title></head>
<body style="font-family:sans-serif;padding:40px">
  <h1 id="page-title">拾取测试页</h1>
  <div class="login-box">
    <input id="username" name="username" placeholder="用户名">
    <button id="login-btn" class="btn primary" data-action="login">登录</button>
  </div>
  <p class="hint">把鼠标移到按钮上再点一下</p>
</body></html>`;
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
    });
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => resolve({ srv, url: `http://127.0.0.1:${srv.address().port}/` }));
  });
}

function startPickServer(bridge, onPick) {
  const outfile = path.join(os.tmpdir(), `free-rpa-pick-server-${process.pid}.cjs`);
  esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'electron', 'pick-server.ts')],
    bundle: true, platform: 'node', format: 'cjs', outfile, logLevel: 'silent',
  });
  const mod = require(outfile);
  const handle = mod.createPickServer({ getHostDir: () => os.tmpdir(), port: PORT, bridge, onPick });
  return new Promise((resolve, reject) => {
    handle.server.once('error', (err) => reject(new Error(
      err.code === 'EADDRINUSE'
        ? `端口 ${PORT} 已被占用（Free-RPA 桌面版正在运行？）：请先退出桌面版再跑这个测试`
        : err.message)));
    handle.server.listen(PORT, '127.0.0.1', () => resolve({ mod, handle, outfile }));
  });
}

async function rmDirWithRetry(dir) {
  for (let i = 0; i < 8; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); return true; } catch { await killProfileProcesses(dir); await sleep(1200); }
  }
  return false;
}

(async () => {
  const pickFirst = (list) => list.find((p) => { try { return !!p && fs.existsSync(p); } catch { return false; } });
  const exe = EXE_ARG
    || (LOAD_EXTENSION
      // 产品的「拾取浏览器（推荐）」= Playwright Chromium + --load-extension（Chrome 137+ 已移除该开关）
      ? findPlaywrightChromium()
      : pickFirst(CHROME_CANDIDATES) || pickFirst(EDGE_CANDIDATES));
  if (!exe) {
    console.error(LOAD_EXTENSION
      ? '未找到 Playwright Chromium（npx playwright install chromium），无法测试零点击路径'
      : '未找到 Chrome/Edge，无法测试');
    process.exit(1);
  }
  console.log(`模式: ${MODE} | 浏览器: ${exe}`);

  const { PickBridge } = (() => {
    const outfile = path.join(os.tmpdir(), `free-rpa-pick-server-${process.pid}.cjs`);
    esbuild.buildSync({
      entryPoints: [path.join(ROOT, 'electron', 'pick-server.ts')],
      bundle: true, platform: 'node', format: 'cjs', outfile, logLevel: 'silent',
    });
    return require(outfile);
  })();

  const bridge = new PickBridge();
  let pickedInfo = null;
  let pickResolve = null;
  const pickedPromise = new Promise((r) => { pickResolve = r; });

  let server, workDir, c, profile, pageUrl, pageSrv;
  try {
    console.log('[A] 启动本地拾取服务（真实 pick-server 实现）');
    const s = await startPickServer(bridge, (info) => { pickedInfo = info; pickResolve && pickResolve(info); });
    server = s.handle;
    check(`监听 127.0.0.1:${PORT}`, true);
    s.outfile && fs.rmSync(s.outfile, { force: true });

    console.log('[B] 起一个测试页面');
    const tp = await startTestPage();
    pageSrv = tp.srv; pageUrl = tp.url;
    check('测试页可访问', true, pageUrl);

    console.log('[C] 一次性配置启动浏览器 + 加载未打包插件');
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'free-rpa-pick-'));
    profile = path.join(workDir, 'profile');
    fs.mkdirSync(profile, { recursive: true });
    const debugPort = await freePort();
    const child = spawn(exe, [
      `--user-data-dir=${profile}`,
      `--remote-debugging-port=${debugPort}`,
      '--no-first-run', '--no-default-browser-check',
      '--enable-unsafe-extension-debugging',
      // 零点击路径：插件随启动直接加载（Chromium 未移除该开关，Chrome/Edge 已移除）
      ...(LOAD_EXTENSION ? [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`] : []),
      pageUrl,
    ], { detached: true, stdio: 'ignore' });
    child.unref();

    let info = null;
    for (let i = 0; i < 40 && !info; i++) { try { info = await getJson(`http://127.0.0.1:${debugPort}/json/version`); } catch { await sleep(500); } }
    if (!check('调试端口就绪', !!info, info?.Browser || '')) throw new Error('浏览器未就绪');

    c = cdp(info.webSocketDebuggerUrl);
    await c.ready;
    if (LOAD_EXTENSION) {
      // 无需任何 CDP 调用，只确认插件真的起来了（我们自己的 service worker 目标存在）
      let targets = [];
      for (let i = 0; i < 20; i++) {
        try { targets = await getJson(`http://127.0.0.1:${debugPort}/json/list`); } catch { targets = []; }
        if (targets.some((t) => (t.url || '').includes('fkbmcflmpmibhkelcmfenidfcfljfceh'))) break;
        await sleep(500);
      }
      const sw = targets.find((t) => (t.url || '').includes('fkbmcflmpmibhkelcmfenidfcfljfceh'))
        || targets.find((t) => t.type === 'service_worker');
      check('插件已随启动加载（无需点「启用」）', !!sw && (sw.url || '').includes('fkbmcflmpmibhkelcmfenidfcfljfceh'), sw?.url || '未找到插件的 service worker');
    } else {
      const loaded = await c.send('Extensions.loadUnpacked', { path: EXT_DIR });
      const extId = loaded?.result?.id || '';
      check('未打包插件加载成功', extId === 'fkbmcflmpmibhkelcmfenidfcfljfceh', extId);
    }

    // 内置 Chromium 会忽略命令行的网址参数（实测），所以统一由桌面版接管后再导航：
    // 这也正是产品的做法——启动拾取浏览器后把目标网址带过去
    const listNow = await getJson(`http://127.0.0.1:${debugPort}/json/list`);
    const firstPage = listNow.find((t) => t.type === 'page' && (t.url || '').startsWith('http://127.0.0.1:'))
      || listNow.find((t) => t.type === 'page');
    if (firstPage) {
      const nc = cdp(firstPage.webSocketDebuggerUrl);
      await nc.ready;
      await nc.send('Runtime.enable');
      await nc.send('Page.enable');
      await nc.send('Page.navigate', { url: pageUrl });
      for (let i = 0; i < 25; i++) {
        const r = await nc.send('Runtime.evaluate', { expression: '!!document.querySelector("#login-btn")', returnByValue: true });
        if (r?.result?.result?.value) break;
        await sleep(400);
      }
      check('测试页已在拾取浏览器里打开', true, firstPage.url);
      nc.close();
    } else {
      check('测试页已在拾取浏览器里打开', false, '没有可用的页面 target');
    }

    console.log('[D] 等插件连上指令通道（长轮询）');
    let status = null;
    for (let i = 0; i < 30; i++) {
      status = bridge.status();
      if (status.connected) break;
      await sleep(500);
    }
    check('插件已连上（/bridge/poll 在轮询）', !!status?.connected, JSON.stringify(status?.clients?.[0] || {}));

    console.log('[E] 桌面版发起拾取 → 插件注入拾取器');
    const started = await bridge.send({ type: 'start-pick' }, { hintUrl: pageUrl, waitForClientMs: 5000, timeoutMs: 20000 });
    check('插件回执「已开始拾取」', started.ok === true, JSON.stringify(started));
    check('回执带上了目标标签页', typeof started.data?.tabId === 'number', JSON.stringify(started.data || {}));
    // 目标页随指令一起到达插件（只用于选客户端不算送达）：否则插件无从判断目标页在不在自己这里
    check('回执带上了目标页 hintUrl', started.data?.hintUrl === pageUrl, JSON.stringify(started.data?.hintUrl));
    check('目标页就在眼前时不会误报「改用当前标签」', !started.data?.hintMissed, JSON.stringify(started.data?.hintMissed));

    console.log('[F] 在页面里模拟用户鼠标划过 + 点击「登录」按钮');
    // 找到按钮坐标
    const targets = await getJson(`http://127.0.0.1:${debugPort}/json/list`);
    const pageTarget = targets.find((t) => t.type === 'page' && (t.url || '').startsWith('http://127.0.0.1:'));
    if (!check('找到测试页 target', !!pageTarget, pageTarget?.url || '')) throw new Error('没找到页面');
    const pc = cdp(pageTarget.webSocketDebuggerUrl);
    await pc.ready;
    await pc.send('Runtime.enable');
    // CDP 返回形如 { result: { result: { value } } }，页面可能还在加载，等按钮出现再量坐标
    const evalValue = async (expression) => {
      const r = await pc.send('Runtime.evaluate', { expression, returnByValue: true });
      return r?.result?.result?.value;
    };
    let box = null;
    for (let i = 0; i < 20; i++) {
      box = await evalValue(`(() => { const b = document.querySelector('#login-btn'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width/2, y: r.top + r.height/2 }; })()`);
      if (box) break;
      await sleep(400);
    }
    if (!box) console.error('  页面状态:', JSON.stringify(await evalValue('({ url: location.href, ready: document.readyState, html: document.body ? document.body.innerHTML.substring(0, 80) : null })')));
    if (!check('测试页里找到按钮', !!box, JSON.stringify(box))) throw new Error('测试页未就绪');
    const { x, y } = box;
    const mouse = (type, extra = {}) => pc.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: 0, clickCount: 1, ...extra });
    // 先划过（触发高亮），再按下/抬起（触发拾取）
    await mouse('mouseMoved');
    await sleep(400);
    await mouse('mousePressed', { buttons: 1 });
    await sleep(50);
    await mouse('mouseReleased', { buttons: 0 });

    const got = await Promise.race([pickedPromise, sleep(8000).then(() => null)]);
    check('拾取结果回到桌面版', !!got, got ? '' : '超时未收到 /pick');

    if (got) {
      check('结果来自浏览器插件', got.source === 'extension');
      check('带上了页面 URL（网页对象）', !!got.pageUrl && got.pageUrl.startsWith(pageUrl.substring(0, 22)), got.pageUrl);
      check('带上了标签页 ID', typeof got.tabId === 'number', String(got.tabId));
      const all = [got.best, ...(got.candidates || [])].filter(Boolean).map((c) => c.selector);
      check('命中的是「登录」按钮', got.text === '登录' || all.some((s) => s.includes('login-btn')), JSON.stringify({ text: got.text, best: got.best?.selector }));
      console.log('  · 候选定位器:', all.slice(0, 5).join('  |  '));
    }

    // 先让第一次拾取退出，免得两次拾取器叠在一起
    await pc.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }).catch(() => {});
    await pc.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }).catch(() => {});
    await sleep(500);

    console.log('[G] 目标页在这个浏览器里不存在时：必须如实标注，不得冒充目标页');
    const bogusUrl = pageUrl.replace(/\/[^/]*$/, '/never-open.html');
    const missed = await bridge.send({ type: 'start-pick' }, { hintUrl: bogusUrl, waitForClientMs: 5000, timeoutMs: 20000 });
    check('目标页没开时仍在最接近的标签上拾取', missed.ok === true, JSON.stringify(missed).slice(0, 160));
    check('明确标注「没找到目标页」', missed.data?.hintMissed === bogusUrl, JSON.stringify(missed.data?.hintMissed));
    check('回报的是真实拾取的页面，不是目标页', !!missed.data?.url && missed.data.url !== bogusUrl, String(missed.data?.url));
    await pc.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }).catch(() => {});
    await sleep(300);

    pc.close();
  } catch (err) {
    console.error('异常:', err.message);
    failed++;
  } finally {
    // 无论成败都要优雅关掉浏览器（否则临时配置被占用删不掉）
    if (c) await c.send('Browser.close').catch(() => {});
    await sleep(1500);
    await killProfileProcesses(profile || '');
    if (c) c.close();
    await killProfileProcesses(workDir || '');
    if (server) server.close();
    if (pageSrv) pageSrv.close();
    if (workDir) check('临时目录已清理', await rmDirWithRetry(workDir), workDir);
  }

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  process.exit(failed ? 1 : 0);
})();
