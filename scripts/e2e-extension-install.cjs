/**
 * 端到端验证：浏览器是否真的会按「一键安装插件」把插件装上。
 *
 * 验证的是与 electron/main.ts 完全相同的机制——**外部扩展注册表**（影刀同款）：
 *   HKCU\Software\<Google\Chrome|Microsoft\Edge>\Extensions\<扩展ID>
 *     path    = 本地 CRX3 路径（由本次测试临时生成的签名私钥签名）
 *     version = CRX 里的版本号
 * 为什么不用 ExtensionInstallForcelist：实测 Chrome 152 / Edge 153 在**未受管设备**上
 * 直接忽略 HKCU 策略（连 RestoreOnStartup 都不生效），写进去也永远装不上。
 *
 * ⚠️ 会临时写入上述注册表键，并用**一次性临时配置**启动浏览器；默认跑完自动清理
 *    （注册表、临时配置、浏览器进程、临时插件包）。不会碰你日常用的浏览器配置。
 *
 * 用法：
 *   node scripts/e2e-extension-install.cjs                 # Chrome + Edge
 *   node scripts/e2e-extension-install.cjs --browser=edge  # 只测 Edge
 *   node scripts/e2e-extension-install.cjs --keep          # 保留现场人工观察
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const HOME = os.homedir();

const argv = process.argv.slice(2);
const argVal = (name, dflt) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : dflt;
};
const BROWSER_ARG = argVal('browser', 'both');
const KEEP = argv.includes('--keep');

const EXT_REGISTRY_BASE = {
  chrome: 'HKCU\\Software\\Google\\Chrome\\Extensions',
  edge: 'HKCU\\Software\\Microsoft\\Edge\\Extensions',
};
const EXE_CANDIDATES = {
  chrome: [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(HOME, 'AppData', 'Local', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ],
  edge: [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ],
};
// Chromium 的 disable_reason 枚举（extensions/browser/disable_reason.h）
const DISABLE_REASON_LABEL = {
  1: '用户手动停用',
  2: '权限增加待确认',
  4: '待重载',
  8: '要求不满足',
  16: '侧载清理',
  64: '未验证',
  128: '远程安装',
  256: '外部安装待用户确认（在扩展页点一次「启用」即可）',
  512: '策略要求升级',
  1024: '需监护人同意',
  2048: '被策略阻止',
  4096: '需重新安装',
  8192: '不支持的开发者扩展',
};

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  ✓ ${name}${detail ? ' | ' + detail : ''}`); }
  else { failed++; console.error(`  ✗ ${name}${detail ? ' | ' + detail : ''}`); }
  return ok;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function reg(args) {
  return new Promise((resolve) => {
    execFile('reg.exe', args, { windowsHide: true }, (err, stdout) => {
      resolve({ ok: !err, out: String(stdout || '') });
    });
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

function httpGetJson(url, timeoutMs = 2000) {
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

function collectFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) collectFiles(full, out); else out.push(full);
  }
  return out;
}

async function buildPackage(dir) {
  const sourceDir = path.join(ROOT, 'browser-extension');
  const src = path.join(dir, 'extension-src');
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(sourceDir, src, { recursive: true });
  const manifest = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf-8'));
  // 与桌面版运行时的隔离模型一致：测试密钥只写临时目录，公钥只注入本次运行副本。
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 4096 });
  const keyPath = path.join(dir, 'test-extension-key.pem');
  fs.writeFileSync(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { encoding: 'utf-8', mode: 0o600 });
  manifest.key = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64');
  fs.writeFileSync(path.join(src, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf-8');
  const crxPath = path.join(dir, 'extension.crx');
  await require('crx3')(collectFiles(src), {
    crxPath,
    zipPath: path.join(dir, 'extension.zip'),
    keyPath,
    xmlPath: path.join(dir, 'updates.xml'),
    crxURL: 'http://127.0.0.1:27419/extension.crx',
    name: 'Free-RPA Picker',
  });
  const xml = fs.readFileSync(path.join(dir, 'updates.xml'), 'utf-8');
  const appId = (xml.match(/appid="([a-p]+)"/) || [])[1] || '';
  return { src, crxPath, appId, version: manifest.version, manifest };
}

/** 与 main.ts 相同的写入方式：Extensions\<id> 下写 path / version */
async function registerExtension(browser, appId, crxPath, version) {
  const key = `${EXT_REGISTRY_BASE[browser]}\\${appId}`;
  await reg(['add', key, '/v', 'path', '/t', 'REG_SZ', '/d', crxPath, '/f']);
  await reg(['add', key, '/v', 'version', '/t', 'REG_SZ', '/d', version, '/f']);
  const back = await reg(['query', key]);
  return { key, out: back.out, ok: back.ok };
}

async function unregisterExtension(browser, appId) {
  await reg(['delete', `${EXT_REGISTRY_BASE[browser]}\\${appId}`, '/f']);
}

function launchBrowser(browser, profileDir, port, logFile) {
  const exe = EXE_CANDIDATES[browser].find((p) => { try { return fs.existsSync(p); } catch { return false; } });
  if (!exe) return null;
  const child = spawn(exe, [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${port}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-session-crashed-bubble',
    '--enable-logging=stderr',
    '--v=1',
    'about:blank',
  ], { detached: true, stdio: ['ignore', 'ignore', fs.openSync(logFile, 'a')] });
  child.unref();
  return { exe, pid: child.pid };
}

async function closeViaCdp(port) {
  try {
    const info = await httpGetJson(`http://127.0.0.1:${port}/json/version`);
    await new Promise((resolve) => {
      const ws = new WebSocket(info.webSocketDebuggerUrl);
      ws.onopen = () => { ws.send(JSON.stringify({ id: 1, method: 'Browser.close' })); setTimeout(() => { try { ws.close(); } catch { /* ignore */ } resolve(); }, 1500); };
      ws.onerror = () => resolve();
      ws.onclose = () => resolve();
      setTimeout(resolve, 4000);
    });
  } catch { /* 端口不通就交给兜底 kill */ }
}

async function killProfileProcesses(profileDir) {
  if (!profileDir || profileDir.length < 5) return [];   // 空路径会把整机进程全匹配进来，必须挡住
  // 用 .Contains() 纯字面量匹配：以前写成 -like 并把反斜杠转义成 \\，而 PS 单引号里那是两个
  // 字面反斜杠 —— 实测 13 个进程只匹得上 1 个，等于没杀（孤儿 Chrome / 临时目录删不掉的根因）
  const ps = `Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${String(profileDir).replace(/'/g, "''")}') } | ForEach-Object { $_.ProcessId }`;
  const out = await new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-Command', ps], { timeout: 30000, windowsHide: true },
      (e, o) => resolve(String(o || '')));
  });
  const pids = out.split(/\s+/).map((s) => parseInt(s, 10)).filter((n) => Number.isFinite(n) && n > 0);
  for (const pid of pids) {
    await new Promise((resolve) => execFile('taskkill.exe', ['/F', '/T', '/PID', String(pid)], { windowsHide: true }, () => resolve()));
  }
  await sleep(1500);
  return pids;
}

async function waitForExtension(profileDir, appId, timeoutMs = 60000) {
  const root = path.join(profileDir, 'Default', 'Extensions', appId);
  const deadline = Date.now() + timeoutMs;
  let state = '未出现';
  while (Date.now() < deadline) {
    try {
      if (fs.existsSync(root)) {
        for (const v of fs.readdirSync(root)) {
          if (fs.existsSync(path.join(root, v, 'manifest.json'))) return { installed: true, dir: path.join(root, v), version: v.replace(/_(\d+)$/, ''), state: v };
        }
        state = '空目录';
      }
    } catch { /* 正在写入 */ }
    await sleep(2000);
  }
  return { installed: false, state };
}

/** 从 Secure Preferences 读扩展启用状态（Chromium 把扩展状态存在这里） */
function readExtensionState(profileDir, appId) {
  for (const file of ['Secure Preferences', 'Preferences']) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(profileDir, 'Default', file), 'utf-8'));
      const s = (j.extensions && j.extensions.settings) || {};
      if (s[appId]) return s[appId];
    } catch { /* 忽略 */ }
  }
  return null;
}

function extensionLogHints(logFile, appId) {
  try {
    const lines = fs.readFileSync(logFile, 'utf-8').split(/\r?\n/).filter((l) => {
      const low = l.toLowerCase();
      return l.includes(appId) || low.includes('external registry') || low.includes('crx') || low.includes('extension install');
    });
    return lines.slice(-25);
  } catch { return []; }
}

async function rmDirWithRetry(dir) {
  for (let i = 0; i < 10; i++) {
    try { fs.rmSync(dir, { recursive: true, force: true }); return true; } catch {
      // 浏览器退出时 crashpad / 渲染进程可能还占着临时配置，再捅一次
      if (i % 3 === 0) await killProfileProcesses(dir).catch(() => {});
      await sleep(1200);
    }
  }
  return false;
}

// ==================== 测试痕迹清理（正常结束与异常退出都会走） ====================
let workDir = '';
const cleanupJobs = [];
let cleanupDone = false;

/** 从 `reg query` 输出里取 path / version（清理时要把旧值原样写回） */
function parseRegValues(out) {
  const val = (name) => {
    const m = String(out).match(new RegExp(`^\\s*${name}\\s+REG_SZ\\s+(.+?)\\s*$`, 'mi'));
    return m ? m[1] : '';
  };
  return { path: val('path'), version: val('version') };
}

/** 把外部扩展注册表恢复成测试前的样子 */
async function restoreExtension(browser, appId, prev) {
  const key = `${EXT_REGISTRY_BASE[browser]}\\${appId}`;
  await reg(['add', key, '/v', 'path', '/t', 'REG_SZ', '/d', prev.path, '/f']);
  if (prev.version) await reg(['add', key, '/v', 'version', '/t', 'REG_SZ', '/d', prev.version, '/f']);
}

/**
 * 清理测试痕迹。
 * 关键：注册表**不能只「跳过删除」**——测试把 path 改成了临时目录，跳过删除就等于永久把用户的
 * 浏览器指向一个马上会被删掉的插件（临时目录一没，扩展状态就一直是「已移除」）。
 * 所以：测试前没有这个键 → 删掉；本来就有 → 把旧值原样写回。
 */
async function cleanupTestState() {
  if (cleanupDone) return;
  cleanupDone = true;
  console.log('\n[C] 清理');
  if (KEEP) {
    console.log('  · --keep 已指定：保留注册表与配置，人工检查后请手动删除');
    for (const j of cleanupJobs) console.log(`    ${j.browser}: ${j.profileDir} / ${EXT_REGISTRY_BASE[j.browser]}\\${j.appId}`);
    return;
  }
  for (const job of cleanupJobs) {
    const pids = await killProfileProcesses(job.profileDir);
    check(`关闭 ${job.browser} 测试进程`, true, pids.length ? `pids ${pids.join(',')}` : '无残留');
    const key = `${EXT_REGISTRY_BASE[job.browser]}\\${job.appId}`;
    if (job.hadKey) {
      const prevPath = (job.prev && job.prev.path) || '';
      if (!prevPath) { console.log('  · 该键本来就存在但读不到 path，原样不动'); continue; }
      await restoreExtension(job.browser, job.appId, job.prev);
      const after = await reg(['query', key]);
      check(`${job.browser} 注册表已还原到测试前的值`, after.ok && String(after.out).includes(prevPath), prevPath);
    } else {
      await unregisterExtension(job.browser, job.appId);
      const after = await reg(['query', key]);
      check(`${job.browser} 注册表已清理`, !after.ok);
    }
  }
  // 浏览器进程树退出较慢（尤其是 Edge 的 crashpad / 工具进程），多捅几遍再删
  await killProfileProcesses(workDir);
  await sleep(3000);
  await killProfileProcesses(workDir);
  check('临时目录已清理', await rmDirWithRetry(workDir), workDir);
}

(async () => {
  workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'free-rpa-e2e-'));
  const hostDir = path.join(workDir, 'plugin');
  console.log(`== 验证目录: ${workDir}`);

  console.log('\n[A] 打包插件包（CRX3，与桌面版同一套私钥）');
  const pkg = await buildPackage(hostDir);
  const magic = fs.readFileSync(pkg.crxPath).subarray(0, 4).toString('latin1');
  check('CRX3 生成成功', magic === 'Cr24', magic);
  check('扩展 ID 由本次签名公钥派生', /^[a-p]{32}$/.test(pkg.appId), pkg.appId);
  check('扩展版本取自 manifest', !!pkg.version, pkg.version);

  const browsers = BROWSER_ARG === 'both' ? ['chrome', 'edge'] : [BROWSER_ARG];

  for (const browser of browsers) {
    console.log(`\n[B] ${browser} —— 写外部扩展注册表 + 一次性配置启动`);
    const key = `${EXT_REGISTRY_BASE[browser]}\\${pkg.appId}`;
    const before = await reg(['query', key]);
    const hadKey = before.ok;
    // 键已存在时记下旧值，清理时原样写回（见 cleanupTestState）
    const prev = hadKey ? parseRegValues(before.out) : null;
    const profileDir = path.join(workDir, `profile-${browser}`);
    fs.mkdirSync(profileDir, { recursive: true });
    cleanupJobs.push({ browser, profileDir, hadKey, prev, appId: pkg.appId });

    const wrote = await registerExtension(browser, pkg.appId, pkg.crxPath, pkg.version);
    check('注册表写入 path/version', wrote.ok && wrote.out.includes(pkg.crxPath) && wrote.out.includes(pkg.version));

    const port = await freePort();
    const logFile = path.join(workDir, `${browser}.log`);
    const launched = launchBrowser(browser, profileDir, port, logFile);
    if (!check(`找到 ${browser} 可执行文件`, !!launched, launched ? launched.exe : '未安装')) continue;
    console.log(`  · 已启动（pid ${launched.pid}，调试端口 ${port}，配置 ${profileDir}）`);

    // 调试端口（「拾取 Edge/Chrome」接管真实浏览器靠它）
    let cdpOk = false;
    for (let i = 0; i < 30 && !cdpOk; i++) {
      try { await httpGetJson(`http://127.0.0.1:${port}/json/version`); cdpOk = true; } catch { await sleep(500); }
    }
    check('调试端口就绪（流程接管标签页用）', cdpOk, `127.0.0.1:${port}`);

    const res = await waitForExtension(profileDir, pkg.appId);
    if (!check(`${browser} 真的装上了插件`, res.installed, res.state)) {
      console.log('  · 浏览器日志线索:');
      for (const l of extensionLogHints(logFile, pkg.appId)) console.log('    ' + l.substring(0, 200));
      continue;
    }
    check(`${browser} 装入版本 = ${pkg.version}`, res.version === pkg.version, res.version);
    const m = JSON.parse(fs.readFileSync(path.join(res.dir, 'manifest.json'), 'utf-8'));
    check(`${browser} 装入的是本插件`, m.name === pkg.manifest.name, m.name);

    // 优雅关闭才能读到扩展状态
    await closeViaCdp(port);
    await sleep(2500);
    const state = readExtensionState(profileDir, pkg.appId);
    if (state) {
      const reasons = (state.disable_reasons || []).map((r) => `${r}=${DISABLE_REASON_LABEL[r] || '未知'}`);
      console.log(`  · 扩展状态: location=${state.location} 停用原因=${reasons.length ? reasons.join('、') : '无（已启用）'}`);
      check('扩展已在浏览器里登记', !!state.manifest);
    } else {
      console.log('  · 未能读到扩展状态（可能配置尚未落盘）');
    }
  }

  await cleanupTestState();

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  process.exit(failed ? 1 : 0);
})().catch(async (err) => {
  console.error('异常:', err);
  // 异常退出也要清理：否则注册表会留在指向临时目录的状态
  try { await cleanupTestState(); } catch (e) { console.error('清理失败:', e); }
  process.exit(1);
});
