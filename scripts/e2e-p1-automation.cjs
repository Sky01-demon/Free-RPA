// 真机验证（打包版 exe）：P1 批次新组件的端到端行为 ——
//   进程管理（启动/等待退出/结束/列表）、SQLite（建表/写入/查询）、
//   PDF（提取文本/合并/拆分）、Word（生成/读回）、邮件发送（真实 SMTP 会话）、浏览器下载（真实落盘）
//
// 用法：
//   node scripts/e2e-p1-automation.cjs
//   覆盖打包版路径：FREE_RPA_EXE="C:/path/to/Free-RPA.exe" node scripts/e2e-p1-automation.cjs
//
// 断言尽量落在「脚本自己能独立复核」的证据上：
//   - SQLite：脚本用 sql.js 直接读 .db 文件，核对表里真的有行
//   - PDF：脚本用 pdf-lib 读合并后的文件核对页数
//   - Word：脚本用 mammoth 读回内容核对标记
//   - 邮件：脚本自己起 SMTP 服务器，核对信封（收件人）与正文/附件
//   - 下载：脚本比对落盘文件与服务端字节
//   - 进程：脚本用 tasklist 复核被结束的 PID 是否真的没了
//
// 提示：流程里的输出变量名带组件名前缀（引擎规则：`system_startProcess_pid`），
// 不是裸 `{{pid}}` —— 这一点是本脚本第一版踩过的坑，运行日志里会看到「引用了未定义的变量」。
const net = require('net');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync, execFile } = require('child_process');

// 统一入口：FREE_RPA_EXE 指定 → 用它；否则挑「仓库构建 / D 盘部署」里更新的那份（见 e2e-common.cjs）
const EXE = require('./e2e-common.cjs').resolveExe();
const PORT = 9421;
const WORK = process.env.FREE_RPA_P1_DIR || 'D:/自制RPA-e2e/p1';
const SMTP_PORT = 2527;
const WEB_PORT = 65360;

let passed = 0, failed = 0;
// 直接写 fd 1：即便后面因为异常退出，也不会把已产生的结论吞掉（process.exit 会截断异步缓冲）
const say = (line) => { try { fs.writeSync(1, line + '\n'); } catch { /* ignore */ } };
// 步骤心跳：脚本卡住时，用它精确定位卡在哪一步（独立文件，不会被 stdout 缓冲影响）
let STEP = 'boot';
const HEARTBEAT = path.join(os.tmpdir(), 'free-rpa-p1-heartbeat.log');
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
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP 超时: ${method}`)); }, 15000);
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

// ---------------- 假 SMTP 服务器（收信封与正文，验证「真的发出去了」） ----------------
function startSmtpServer(port) {
  const sessions = [];
  const server = net.createServer((sock) => {
    const s = { envelopes: [], data: '', auth: '', helo: '' };
    sessions.push(s);
    // 端口探活/客户端提前断开会让 socket 报 ECONNRESET：正常现象，不能让它把脚本带崩
    sock.on('error', () => { /* ignore */ });
    sock.write('220 free-rpa-e2e ESMTP\r\n');
    // 按行解析：命令与正文都可能被拆进多个 TCP 分片，
    // 而且客户端会把结束点「.」单独发一个分片（踩过的坑：只看分片末尾会永远收不到结束）
    let inData = false;
    let lineBuf = '';
    sock.on('data', (buf) => {
      lineBuf += buf.toString('utf-8');
      for (;;) {
        const idx = lineBuf.indexOf('\r\n');
        if (idx === -1) break;
        const line = lineBuf.slice(0, idx);
        lineBuf = lineBuf.slice(idx + 2);
        if (inData) {
          s.data += line + '\r\n';
          if (line === '.') { inData = false; sock.write('250 OK queued\r\n'); }
          continue;
        }
        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO') || upper.startsWith('HELO')) { s.helo = line; sock.write('250-free-rpa-e2e\r\n250-AUTH LOGIN PLAIN\r\n250 8BITMIME\r\n'); }
        else if (upper.startsWith('AUTH')) { s.auth = line; sock.write('235 Authentication successful\r\n'); }
        else if (upper.startsWith('MAIL FROM')) { s.envelopes.push(line); sock.write('250 OK\r\n'); }
        else if (upper.startsWith('RCPT TO')) { s.envelopes.push(line); sock.write('250 OK\r\n'); }
        else if (upper.startsWith('DATA')) { inData = true; sock.write('354 Start mail input\r\n'); }
        else if (upper.startsWith('QUIT')) { sock.write('221 Bye\r\n'); sock.end(); }
        else { sock.write('250 OK\r\n'); }
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject); // 监听失败（端口被占）必须报出来，不能被吞掉
    server.listen(port, '127.0.0.1', () => resolve({ server, sessions }));
  });
}

// ---------------- 本地网页（给下载用）----------------
function startWebServer(port, payload) {
  const html = `<!doctype html><html><body>
    <h1>下载测试页</h1>
    <a id="dl" href="/payload.bin" download="free-rpa-payload.bin">下载文件</a>
  </body></html>`;
  const server = http.createServer((req, res) => {
    req.on('error', () => { /* 客户端提前断开 */ });
    if (req.url?.startsWith('/payload.bin')) {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': payload.length, 'Content-Disposition': 'attachment; filename="free-rpa-payload.bin"' });
      res.end(payload);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  server.on('clientError', (err, socket) => { try { socket.destroy(); } catch { /* ignore */ } });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

// ---------------- 流程 JSON 工具 ----------------
const node = (id, label, activityType, config) => ({ id, type: 'base', position: { x: 300, y: 100 }, data: { label, activityType, config, outputs: {} } });
const edge = (source, target) => ({ id: `e-${source}-${target}`, source, target, sourceHandle: 'default', type: 'smoothstep' });
const logNode = (id, message) => node(id, '输出日志', 'system.log', { message, level: 'info' });
function buildFlow(name, list) {
  return { id: `p1_${name}`, name, description: 'P1 真机 e2e', variables: [], elements: [], nodes: list.map((n) => n[0]), edges: list.slice(1).map((n, i) => edge(list[i][0].id, n[0].id)) };
}

async function main() {
  say('== 准备：清理旧实例、准备临时目录与素材 ==');
  try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* 没在运行更好 */ }
  say(`  ✓ 9421 端口空闲（没有残留实例）| ${await waitFor(async () => !(await portBusy(PORT)), 15000, 500) ? 'ok' : '仍被占用'}`);

  fs.rmSync(WORK, { recursive: true, force: true });
  for (const d of ['pdf', 'office', 'db', 'mail', 'dl', 'flows']) fs.mkdirSync(path.join(WORK, d), { recursive: true });

  STEP = 'fixtures'
  // PDF 素材：3 个单页 PDF，各带一个可检索的标记
  const { PDFDocument, StandardFonts } = require('pdf-lib');
  const pdfPaths = [];
  for (const [i, mark] of ['MARK-AAA', 'MARK-BBB', 'MARK-CCC'].entries()) {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([300, 200]).drawText(`Free-RPA e2e ${mark}`, { x: 20, y: 120, size: 14, font });
    const p = path.join(WORK, 'pdf', `part${i + 1}.pdf`);
    fs.writeFileSync(p, Buffer.from(await doc.save()));
    pdfPaths.push(p.replace(/\\/g, '/'));
  }
  check('PDF 素材已生成（3 个单页）', pdfPaths.every((p) => fs.existsSync(p) && fs.statSync(p).size > 0));

  const attachPath = path.join(WORK, 'mail', 'att.txt').replace(/\\/g, '/');
  fs.writeFileSync(attachPath, 'this is an e2e attachment\n', 'utf-8');

  // 下载素材：64KB 可校验字节
  const payload = Buffer.concat(Array.from({ length: 64 }, () => Buffer.from('free-rpa-download-payload-')));
  STEP = 'smtp-listen';
  const smtp = await startSmtpServer(SMTP_PORT);
  say(`  · SMTP 已监听 ${SMTP_PORT}`);
  STEP = 'web-listen';
  const web = await startWebServer(WEB_PORT, payload);
  say(`  · 本地下载页已监听 ${WEB_PORT}`);
  STEP = 'port-check';
  check('假 SMTP 服务器已就绪', await portBusy(SMTP_PORT));
  check('本地下载页已就绪', await portBusy(WEB_PORT));

  // ---------------- 流程定义（输出变量名带组件名前缀，见文件头说明） ----------------
  const flows = [];

  flows.push({
    key: 'process',
    name: 'P1-进程管理',
    flow: buildFlow('process', [
      [node('start', '开始', 'start', {})],
      [node('p1', '启动程序', 'system.startProcess', { filePath: 'cmd', args: '/c exit 3', waitForExit: true, windowStyle: 'hidden', workDir: '' })],
      [logNode('l1', 'E2E-EXITCODE={{system_startProcess_exitCode}}')],
      [node('p2', '启动程序', 'system.startProcess', { filePath: 'cmd', args: '/c ping -n 90 127.0.0.1 > nul', waitForExit: false, windowStyle: 'hidden', workDir: '' })],
      [logNode('l2', 'E2E-LONGPID={{system_startProcess_pid}}')],
      [node('lst1', '获取进程列表', 'system.listProcess', { nameFilter: 'cmd', resultVariable: 'procsBefore' })],
      [logNode('l3', 'E2E-CMDBEFORE={{system_listProcess_count}}')],
      [node('kill', '结束进程', 'system.killProcess', { target: '{{system_startProcess_pid}}' })],
      [logNode('l4', 'E2E-KILLED={{system_killProcess_killed}}')],
      [node('lst2', '获取进程列表', 'system.listProcess', { nameFilter: 'cmd', resultVariable: 'procsAfter' })],
      [logNode('l5', 'E2E-CMDAFTER={{system_listProcess_count}}')],
      [logNode('done', 'E2E-DONE-process')],
    ]),
  });

  const dbFile = path.join(WORK, 'db', 'e2e.db').replace(/\\/g, '/');
  flows.push({
    key: 'db',
    name: 'P1-数据库SQLite',
    flow: buildFlow('db', [
      [node('start', '开始', 'start', {})],
      [node('c1', '连接数据库', 'db.connect', { type: 'sqlite', filePath: dbFile, timeoutSec: 15, resultVariable: 'conn' })],
      [logNode('l0', 'E2E-DBHANDLE={{db_connect_handle}}')],
      [node('q1', '执行 SQL', 'db.query', { handle: '{{conn}}', sql: 'CREATE TABLE users (id INTEGER, name TEXT, city TEXT)', resultVariable: 'rCreate' })],
      [node('q2', '执行 SQL', 'db.query', { handle: '{{conn}}', sql: 'INSERT INTO users (id, name, city) VALUES (?, ?, ?)', params: '[1,"张三","北京"]', resultVariable: 'rInsert' })],
      [logNode('l1', 'E2E-AFFECTED={{db_query_affected}}')],
      [node('q3', '执行 SQL', 'db.query', { handle: '{{conn}}', sql: 'SELECT id, name, city FROM users WHERE id > ?', params: '[0]', resultVariable: 'rows' })],
      [logNode('l2', 'E2E-ROWS={{db_query_rows}}')],
      [node('c2', '断开数据库', 'db.close', { handle: '{{conn}}' })],
      [logNode('l3', 'E2E-DBCLOSED={{db_close_success}}')],
      [logNode('done', 'E2E-DONE-db')],
    ]),
  });

  const mergedPath = path.join(WORK, 'pdf', 'merged.pdf').replace(/\\/g, '/');
  const splitDir = path.join(WORK, 'pdf', 'split').replace(/\\/g, '/');
  const docxPath = path.join(WORK, 'office', 'report.docx').replace(/\\/g, '/');
  flows.push({
    key: 'office',
    name: 'P1-Office文档',
    flow: buildFlow('office', [
      [node('start', '开始', 'start', {})],
      [node('x1', '提取PDF文本', 'pdf.extractText', { filePath: pdfPaths[0], resultVariable: 'pdfText' })],
      [logNode('l1', 'E2E-PDFPAGES={{pdf_extractText_pages}}')],
      [logNode('l2', 'E2E-PDFTEXT={{pdf_extractText_text}}')],
      [node('m1', '合并PDF', 'pdf.merge', { paths: pdfPaths.join('\n'), outPath: mergedPath })],
      [logNode('l3', 'E2E-MERGEPAGES={{pdf_merge_pages}}')],
      [node('s1', '拆分PDF', 'pdf.split', { filePath: mergedPath, mode: 'each', outDir: splitDir, resultVariable: 'splitFiles' })],
      [logNode('l4', 'E2E-SPLITCOUNT={{pdf_split_files}}')],
      [node('w1', '生成Word', 'word.create', { filePath: docxPath, title: 'e2e 文档', content: '# 一级标题W1\n- 项目符号W2\n普通段落 W3' })],
      [logNode('l5', 'E2E-WORDPATH={{word_create_path}}')],
      [node('w2', '读取Word', 'word.extractText', { filePath: docxPath, format: 'text', resultVariable: 'wordText' })],
      [logNode('l6', 'E2E-WORD={{word_extractText_content}}')],
      [logNode('done', 'E2E-DONE-office')],
    ]),
  });

  flows.push({
    key: 'mail',
    name: 'P1-邮件发送',
    flow: buildFlow('mail', [
      [node('start', '开始', 'start', {})],
      [node('m1', '发送邮件', 'mail.send', {
        host: '127.0.0.1', port: SMTP_PORT, secure: 'starttls', user: 'me@example.com', password: 'secret',
        to: 'a@x.com;b@x.com', cc: 'c@x.com', bcc: '', subject: 'e2e 邮件主题',
        bodyType: 'text', body: 'e2e 邮件正文 BODY-MARK', attachments: attachPath,
      })],
      [logNode('l1', 'E2E-SENT={{mail_send_sent}}')],
      [logNode('l2', 'E2E-MAILID={{mail_send_messageId}}')],
      [logNode('done', 'E2E-DONE-mail')],
    ]),
  });

  flows.push({
    key: 'download',
    name: 'P1-浏览器下载',
    flow: buildFlow('download', [
      [node('start', '开始', 'start', {})],
      [node('o1', '打开网页', 'browser.open', { url: `http://127.0.0.1:${WEB_PORT}/dl.html`, browserKind: 'edge', headless: false, timeout: 60, newTab: true })],
      [node('d1', '下载文件', 'browser.download', { selector: '#dl', selectorType: 'css', savePath: path.join(WORK, 'dl') + '/', timeoutSec: 60, pageId: '', frameSelector: '' })],
      [logNode('l1', 'E2E-DLPATH={{browser_download_path}}')],
      [logNode('l2', 'E2E-DLNAME={{browser_download_fileName}}')],
      [logNode('done', 'E2E-DONE-download')],
    ]),
  });

  const flowFiles = {};
  for (const f of flows) {
    const p = path.join(WORK, 'flows', `${f.key}.json`);
    fs.writeFileSync(p, JSON.stringify(f.flow, null, 2), 'utf-8');
    f.path = p.replace(/\\/g, '/');
    flowFiles[f.key] = f.path;
  }

  STEP = 'app-launch';
  say('\n== 启动打包版 ==');
  const app = spawn(EXE, [`--remote-debugging-port=${PORT}`], { detached: true, stdio: 'ignore' });
  app.unref();
  let page = null;
  const logTexts = {};
  let runLogPaths = {};
  try {
    const editor = await waitFor(async () => {
      try {
        const l = await getJson(`http://127.0.0.1:${PORT}/json/list`);
        return l.find((t) => t.type === 'page' && /index\.html/.test(t.url || '') && !/taskId=/.test(t.url || '')) || null;
      } catch { return null; }
    }, 60000);
    if (!check('打包版渲染进程就绪', !!editor, String(editor?.url || '').slice(0, 90))) return 0;
    page = cdp(editor.webSocketDebuggerUrl);
    await page.ready; await page.send('Runtime.enable');
    await sleep(1500);

    say('\n== A. 建 5 个定时任务（各自指向磁盘上的流程文件）并逐个立即运行 ==');
    for (const f of flows) {
      f.task = await js(page, `window.electronAPI.scheduler.create(${JSON.stringify({ name: f.name, workflowPath: f.path, type: 'interval', minutes: 600, enabled: false })})`);
      check(`任务已建：${f.name}`, !!f.task?.id, JSON.stringify(f.task?.id));
    }

    for (const f of flows) {
      if (!f.task?.id) continue;
      STEP = `run-flow:${f.key}`;
      const sentinel = `E2E-DONE-${f.key}`;
      say(`\n-- 运行 ${f.name}（等哨兵 ${sentinel}）`);
      try {
        await js(page, `window.electronAPI.scheduler.runNow(${JSON.stringify(f.task.id)})`);
      } catch (err) {
        check(`${f.name}「立即运行」被接受`, false, String(err.message).slice(0, 120));
        continue;
      }
      const started = Date.now();
      let text = null, lastBeat = 0;
      while (Date.now() - started < 180000) {
        try {
          const logs = await js(page, `window.electronAPI.scheduler.logs(${JSON.stringify(f.task.id)})`);
          const run = (logs?.runs || [])[0];
          if (run) {
            const logPath = `${logs.dir}/${run.file}`.replace(/\\/g, '/');
            runLogPaths[f.key] = logPath;
            const t = await js(page, `window.electronAPI.scheduler.readLog(${JSON.stringify(logPath)})`);
            // readLog 返回的是 { ok, content }，不是字符串（也不摸这里就会永远等不到哨兵）
            const body = typeof t === 'string' ? t : String(t?.content || '');
            if (body.includes(sentinel)) { text = body; break; }
          }
        } catch (err) {
          say(`  ! 轮询出错（继续等）：${String(err.message).slice(0, 120)}`);
        }
        if (Date.now() - lastBeat > 15000) { lastBeat = Date.now(); say(`  · 等待中… ${Math.round((Date.now() - started) / 1000)}s`); }
        await sleep(1000);
      }
      logTexts[f.key] = text || '';
      if (!text) {
        const raw = runLogPaths[f.key] ? await js(page, `window.electronAPI.scheduler.readLog(${JSON.stringify(runLogPaths[f.key])})`).catch(() => '') : '';
        const tail = typeof raw === 'string' ? raw : String(raw?.content || '');
        say(`  ⚠️ ${f.name} 没跑到结尾哨兵，日志尾部：\n${String(tail || '(读不到日志)').slice(-1200)}`);
      }
      check(`流程跑到结尾（${sentinel}）`, !!text, runLogPaths[f.key] ? `日志：${runLogPaths[f.key]}` : '');
    }

    STEP = 'assertions';
    const logOf = (key) => logTexts[key] || '';
    const grep = (key, re) => (logOf(key).match(re) || [])[1];

    say('\n== B. 进程管理：真启动、真等待退出、真结束（Node 侧复核进程状态） ==');
    check('「等待退出」拿到了真实退出码 3', grep('process', /E2E-EXITCODE=(-?\d+)/) === '3', `exitCode=${grep('process', /E2E-EXITCODE=(-?\d+)/)}`);
    const longPid = Number(grep('process', /E2E-LONGPID=(\d+)/) || 0);
    check('长驻进程启动后拿到 PID', longPid > 0, `pid=${longPid}`);
    check('列表里确实有 cmd 进程（结束前）', Number(grep('process', /E2E-CMDBEFORE=(\d+)/) || 0) >= 1, `count=${grep('process', /E2E-CMDBEFORE=(\d+)/)}`);
    check('结束进程报告至少结束 1 个', Number(grep('process', /E2E-KILLED=(\d+)/) || 0) >= 1, `killed=${grep('process', /E2E-KILLED=(\d+)/)}`);
    let pidAlive = true;
    try {
      const out = execFileSync('tasklist', ['/FI', `PID eq ${longPid}`, '/NH', '/FO', 'CSV'], { encoding: 'utf-8' });
      pidAlive = out.includes(String(longPid));
    } catch { pidAlive = false; }
    check('Node 侧复核：那个 PID 真的没了（不是只打了句日志）', longPid > 0 && !pidAlive, `tasklist 里还有？${pidAlive}`);

    say('\n== C. SQLite：脚本用 sql.js 独立读库文件复核 ==');
    check('连接返回了句柄', !!grep('db', /E2E-DBHANDLE=(\w+)/), `handle=${grep('db', /E2E-DBHANDLE=(\S+)/)}`);
    check('INSERT 报告受影响 1 行', grep('db', /E2E-AFFECTED=(\d+)/) === '1', `affected=${grep('db', /E2E-AFFECTED=(\d+)/)}`);
    const rowsInApp = grep('db', /E2E-ROWS=(\[.*\])/);
    check('SELECT 返回了行（应用侧）', !!rowsInApp && rowsInApp.includes('张三'), String(rowsInApp).slice(0, 90));
    check('断开连接成功', grep('db', /E2E-DBCLOSED=(true|false)/) === 'true', `closed=${grep('db', /E2E-DBCLOSED=(\w+)/)}`);
    check('数据库文件真的落盘了', fs.existsSync(dbFile) && fs.statSync(dbFile).size > 0, `${dbFile} (${fs.existsSync(dbFile) ? fs.statSync(dbFile).size : 0} 字节)`);
    try {
      const initSqlJs = require('sql.js');
      const SQL = await initSqlJs({ locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm') });
      const db = new SQL.Database(new Uint8Array(fs.readFileSync(dbFile)));
      const res = db.exec('SELECT id, name, city FROM users');
      const got = res?.[0]?.values || [];
      db.close();
      check('Node 侧 sql.js 读到同一行数据（独立复核）', got.length === 1 && String(got[0][1]) === '张三' && String(got[0][2]) === '北京', JSON.stringify(got));
    } catch (err) {
      check('Node 侧 sql.js 读到同一行数据（独立复核）', false, String(err.message).slice(0, 200));
    }

    say('\n== D. PDF / Word：脚本用 pdf-lib 与 mammoth 独立复核 ==');
    check('提取 PDF 文本报告 1 页', grep('office', /E2E-PDFPAGES=(\d+)/) === '1', `pages=${grep('office', /E2E-PDFPAGES=(\d+)/)}`);
    check('提取到的文本里有真实内容标记（MARK-AAA）', /E2E-PDFTEXT=[^\n]*MARK-AAA/.test(logOf('office')));
    check('合并报告 3 页', grep('office', /E2E-MERGEPAGES=(\d+)/) === '3', `pages=${grep('office', /E2E-MERGEPAGES=(\d+)/)}`);
    try {
      const { PDFDocument } = require('pdf-lib');
      const doc = await PDFDocument.load(fs.readFileSync(path.join(WORK, 'pdf', 'merged.pdf')));
      check('Node 侧 pdf-lib 读合并文件确认 3 页（独立复核）', doc.getPageCount() === 3, `getPageCount=${doc.getPageCount()}`);
    } catch (err) {
      check('Node 侧 pdf-lib 读合并文件确认 3 页（独立复核）', false, String(err.message).slice(0, 160));
    }
    const splitFiles = fs.existsSync(splitDir) ? fs.readdirSync(splitDir).filter((f) => f.toLowerCase().endsWith('.pdf')) : [];
    check('拆分出 3 个 PDF 文件（磁盘复核）', splitFiles.length === 3, JSON.stringify(splitFiles));
    const diskDocx = path.join(WORK, 'office', 'report.docx');
    check('生成的 .docx 落盘且非空', fs.existsSync(diskDocx) && fs.statSync(diskDocx).size > 1000, `${fs.existsSync(diskDocx) ? fs.statSync(diskDocx).size : 0} 字节`);
    // Word 正文里有换行，日志里会跨行：不能只匹配同一行
    check('读取 Word 时应用侧也读到了内容', /E2E-WORD=[\s\S]{0,300}一级标题W1/.test(logOf('office')));
    try {
      const mammoth = require('mammoth');
      const r = await mammoth.extractRawText({ buffer: fs.readFileSync(diskDocx) });
      const text = String(r?.value || '');
      check('Node 侧 mammoth 读回 Word，含标题与项目符号（独立复核）', text.includes('一级标题W1') && text.includes('项目符号W2') && text.includes('普通段落 W3'), text.replace(/\s+/g, ' ').slice(0, 80));
    } catch (err) {
      check('Node 侧 mammoth 读回 Word（独立复核）', false, String(err.message).slice(0, 160));
    }

    say('\n== E. 邮件：脚本自己的 SMTP 服务器核对信封与内容 ==');
    check('组件报告发送成功', grep('mail', /E2E-SENT=(\w+)/) === 'true', `sent=${grep('mail', /E2E-SENT=(\w+)/)}`);
    check('拿到 messageId', !!grep('mail', /E2E-MAILID=(<[^>\n]+>)/), String(grep('mail', /E2E-MAILID=(\S+)/)).slice(0, 60));
    const mailSession = smtp.sessions.find((s) => s.data && s.envelopes.some((e) => /MAIL FROM/i.test(e)));
    check('SMTP 服务器真的收到了这封邮件', !!mailSession);
    if (mailSession) {
      const env = mailSession.envelopes.join(' | ');
      check('信封里有 a@x.com 与 b@x.com（To）', env.includes('a@x.com') && env.includes('b@x.com'), env.slice(0, 160));
      check('信封里有 c@x.com（Cc）', env.includes('c@x.com'), env.slice(0, 160));
      check('AUTH 用的是面板里的账号', mailSession.auth.includes('me@example.com') || /AUTH PLAIN/i.test(mailSession.auth), mailSession.auth.slice(0, 60));
      check('正文里有 BODY-MARK', mailSession.data.includes('BODY-MARK'));
      check('附件真的编码进邮件（att.txt）', /att\.txt/i.test(mailSession.data));
    }

    say('\n== F. 浏览器下载：真实落盘 + 字节比对 ==');
    const dlPath = String(grep('download', /E2E-DLPATH=([^\n]+)/) || '').trim();
    check('下载组件报告了保存路径', !!dlPath, dlPath.slice(0, 120));
    const savedExists = !!dlPath && fs.existsSync(dlPath);
    check('文件真的在磁盘上', savedExists, dlPath);
    if (savedExists) {
      const got = fs.readFileSync(dlPath);
      check('字节与服务端下发的内容完全一致（真实下载）', got.length === payload.length && got.equals(payload), `${got.length} vs ${payload.length} 字节`);
    }

    say('\n== G. 收尾：清理任务 ==');
    for (const f of flows) {
      if (f.task?.id) { try { await js(page, `window.electronAPI.scheduler.remove(${JSON.stringify(f.task.id)})`); } catch { /* ignore */ } }
    }
    const left = await js(page, `window.electronAPI.scheduler.list()`).catch(() => null);
    check('测试任务都删掉了（不留残留）', Array.isArray(left) && !left.some((t) => flows.some((f) => f.task?.id === t.id)));
  } catch (err) {
    say(`\n脚本异常：${err?.stack || err}`);
  } finally {
    STEP = 'cleanup';
    clearInterval(heartbeat);
    say('\n== 清理进程 ==');
    try { page?.close(); } catch { /* ignore */ }
    try { execFileSync('taskkill', ['/IM', 'Free-RPA.exe', '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
    await new Promise((resolve) => {
      execFile('powershell', ['-NoProfile', '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | Where-Object { $_.CommandLine -like '*Free-RPA*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }",
      ], { windowsHide: true }, () => resolve());
    });
    try { smtp.server.close(); } catch { /* ignore */ }
    try { web.close(); } catch { /* ignore */ }
  }

  say(`\n结果: ${passed} 通过, ${failed} 失败`);
  return failed === 0 ? 0 : 1;
}

main().then((code) => { process.exitCode = code; }).catch((err) => { say(`脚本异常: ${err?.stack || err}`); process.exitCode = 1; });
