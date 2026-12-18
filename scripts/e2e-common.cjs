/**
 * e2e 公共入口：解析「这次要测哪一个打包版 exe」。
 *
 * 为什么要有它：以前每个 e2e 都写死 D 盘部署目录，而那份副本可能比仓库源码旧很多
 * （本机实测差了一天、81 个源文件）。跑旧构建时断言照样全绿 —— 这是最难发现的「假通过」。
 * 现在的规则：
 *   1) FREE_RPA_EXE 指定 → 就用它（文件不存在直接报错，不再等 spawn 失败后一脸茫然）；
 *   2) 没指定 → 在「仓库 release/win-unpacked」与「D 盘部署目录」里挑**构建更新**的那份；
 *   3) 开跑前打印用的是哪份构建 + 构建时间（构建时间以 resources/app.asar 为准）；
 *   4) 若这份构建比仓库源码还旧，打醒目横幅提示「先 npm run build」——旧构建的绿不作数。
 *
 * 注意：这里只做「选哪份、说清楚」，不起进程；各套件自己的 spawn/清理逻辑不变。
 */
const fs = require('fs');
const path = require('path');

// 有些终端（IDE / 代理工具起的 shell）PATH 里没有 System32：各套件开头和结尾的
// `taskkill /IM Free-RPA.exe` 按名字找不到（ENOENT），又被 try/catch 静默吞掉 ——
// 残留实例清不掉，下一套件就卡在「端口被占」，跑完还会把窗口留在桌面上。
// 所有套件都会先 require 这个文件，所以在这里把 System32 补进本进程的 PATH，各套件自己不用改。
(() => {
  if (process.platform !== 'win32') return;
  const sys32 = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32').replace(/[\\/]+$/, '').toLowerCase();
  const dirs = String(process.env.PATH || '').split(';').map((d) => d.replace(/^"|"$/g, '').replace(/[\\/]+$/, '').toLowerCase());
  if (!dirs.includes(sys32)) process.env.PATH = `${sys32};${process.env.PATH || ''}`;
})();

const ROOT = path.join(__dirname, '..');
/** 历史部署目录（早期 e2e 的默认值，现在只是候选之一） */
const LEGACY_EXE = 'D:/自制RPA/Free-RPA/Free-RPA.exe';

/** 同步写 fd 1：即使套件后面异常退出，这几行也不会被异步缓冲吞掉 */
function defaultLog(line) {
  try { fs.writeSync(1, line + '\n'); } catch { try { console.log(line); } catch { /* ignore */ } }
}

/**
 * 这份打包版「装的是哪个时间点的代码」。
 * 优先 resources/app.asar：exe 文件本身的大小/时间戳会因为搬运、杀毒软件而变，asar 才是构建产物。
 */
function buildTime(exe) {
  for (const probe of [path.join(path.dirname(exe), 'resources', 'app.asar'), exe]) {
    try { return fs.statSync(probe).mtimeMs; } catch { /* 试下一个 */ }
  }
  return 0;
}

/** 在候选里挑「存在且构建最新」的那个；都不存在返回 null（由调用方报错，不静默跑空） */
function chooseFreshest(candidates) {
  const existing = candidates.filter((p) => {
    try { return fs.statSync(p).isFile(); } catch { return false; }
  });
  if (!existing.length) return null;
  return existing.reduce((best, p) => (buildTime(p) > buildTime(best) ? p : best));
}

/** 仓库里最新源码的时间（只算会被打进 exe 的 src/、electron/ 与 package.json） */
function newestSource() {
  let newest = 0;
  let newestFile = '';
  const visit = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { visit(full); continue; }
      if (!/\.(ts|tsx|js|jsx|css|html|json)$/.test(entry.name)) continue;
      try {
        const t = fs.statSync(full).mtimeMs;
        if (t > newest) { newest = t; newestFile = path.relative(ROOT, full); }
      } catch { /* ignore */ }
    }
  };
  for (const d of ['src', 'electron']) visit(path.join(ROOT, d));
  try {
    const t = fs.statSync(path.join(ROOT, 'package.json')).mtimeMs;
    if (t > newest) { newest = t; newestFile = 'package.json'; }
  } catch { /* ignore */ }
  return { time: newest, file: newestFile };
}

/** 这次要测的打包版路径；先打印「用的是哪份」，源码比它新就打横幅 */
function resolveExe(log = defaultLog) {
  const fromEnv = String(process.env.FREE_RPA_EXE || '').trim();
  let exe = '';
  let how = '';
  if (fromEnv) {
    const full = path.resolve(fromEnv);
    if (!fs.existsSync(full)) throw new Error(`FREE_RPA_EXE 指向的文件不存在：${full}`);
    exe = full;
    how = 'FREE_RPA_EXE 指定';
  } else {
    exe = chooseFreshest([path.join(ROOT, 'release', 'win-unpacked', 'Free-RPA.exe'), LEGACY_EXE]);
    if (!exe) {
      throw new Error('找不到打包版：先构建出 release/win-unpacked/Free-RPA.exe，或用 FREE_RPA_EXE 指定路径');
    }
    how = '自动选最新构建';
  }
  log(`打包版（${how}）：${exe}`);
  log(`  构建时间：${new Date(buildTime(exe)).toLocaleString()}`);
  const src = newestSource();
  if (src.time > buildTime(exe)) {
    log('');
    log('  !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!');
    log(`  ⚠ 这份打包版比仓库源码旧（最新源码：${src.file}）`);
    log('  ⚠ 旧构建上全绿只能证明旧构建没问题 —— 先 npm run build 再重跑');
    log('  !!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!');
    log('');
  }
  return exe;
}

module.exports = { resolveExe, chooseFreshest, buildTime, newestSource, ROOT, LEGACY_EXE };
