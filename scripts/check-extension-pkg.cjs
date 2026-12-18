/**
 * 插件安装体检（只读，不改任何东西）
 * 用法: node scripts/check-extension-pkg.cjs
 *
 * 检查链：本机签名私钥 ↔ 运行时 manifest 公钥 ↔ CRX 包 ↔ 外部扩展注册表 ↔ 浏览器里真实的装入/启用状态
 * 签名私钥只在用户数据目录 plugin-host/key.pem 自动生成，仓库/安装包不带固定 key。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');

const ROOT = path.join(__dirname, '..');
const HOME = os.homedir();

const REG_BASE = {
  chrome: 'HKCU\\Software\\Google\\Chrome\\Extensions',
  edge: 'HKCU\\Software\\Microsoft\\Edge\\Extensions',
};
const PROFILE_ROOT = {
  chrome: path.join(HOME, 'AppData', 'Local', 'Google', 'Chrome', 'User Data'),
  edge: path.join(HOME, 'AppData', 'Local', 'Microsoft', 'Edge', 'User Data'),
};
const DISABLE_REASON_LABEL = {
  1: '用户手动停用', 2: '权限增加待确认', 4: '待重载', 8: '要求不满足', 16: '侧载清理',
  64: '未验证', 128: '远程安装', 256: '外部安装待用户确认 → 在扩展页点一次「启用」',
  512: '策略要求升级', 1024: '需监护人同意', 2048: '被策略阻止', 4096: '需重新安装',
  8192: '不支持的开发者扩展',
};

let failed = 0;
function ok(name, cond, detail = '') {
  if (!cond) failed++;
  console.log(`  ${cond ? '✓' : '✗'} ${name}${detail ? ' | ' + detail : ''}`);
  return cond;
}
function info(text) { console.log(`  · ${text}`); }

function appIdFromSpki(spkiDer) {
  return crypto.createHash('sha256').update(spkiDer).digest().subarray(0, 16)
    .toString('hex').replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[parseInt(c, 16)]);
}

function regQuery(key) {
  return new Promise((resolve) => {
    execFile('reg.exe', ['query', key], { windowsHide: true }, (err, stdout) => {
      resolve(err ? '' : String(stdout || ''));
    });
  });
}

(async () => {
  const hostDir = path.join(process.env.APPDATA || '', 'free-rpa', 'plugin-host');
  const sourceManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'browser-extension', 'manifest.json'), 'utf-8'));
  const runtimeManifestPath = path.join(hostDir, 'ext-src', 'manifest.json');
  const manifest = fs.existsSync(runtimeManifestPath)
    ? JSON.parse(fs.readFileSync(runtimeManifestPath, 'utf-8'))
    : sourceManifest;
  const keyPath = path.join(hostDir, 'key.pem');

  console.log('[1] 本机签名私钥与运行时扩展身份');
  let idFromManifest = '';
  if (manifest.key) idFromManifest = appIdFromSpki(Buffer.from(manifest.key, 'base64'));
  let idFromPem = '';
  let pemUsable = false;
  if (fs.existsSync(keyPath)) {
    try {
      const priv = crypto.createPrivateKey(fs.readFileSync(keyPath));
      const pub = crypto.createPublicKey(priv);
      idFromPem = appIdFromSpki(pub.export({ type: 'spki', format: 'der' }));
      crypto.sign('sha256', Buffer.from('probe'), priv);
      pemUsable = true;
    } catch (e) { info('私钥加载失败: ' + e.message); }
  }
  ok('仓库源 manifest 不带固定签名公钥', !Object.prototype.hasOwnProperty.call(sourceManifest, 'key'));
  ok('本机签名私钥 key.pem 可用', pemUsable, keyPath);
  ok('运行时 manifest.key 与私钥同源', !!idFromManifest && idFromManifest === idFromPem,
    `manifest=${idFromManifest || '-'} pem=${idFromPem || '-'}`);
  info(`扩展 ID: ${idFromManifest || '-'}，版本: ${manifest.version}`);

  const crxPath = path.join(hostDir, 'extension.crx');

  console.log('\n[2] CRX 包（桌面版运行时会自动生成到 userData/plugin-host）');
  if (fs.existsSync(crxPath)) {
    const buf = fs.readFileSync(crxPath);
    ok('CRX3 文件头 (Cr24)', buf.subarray(0, 4).toString('latin1') === 'Cr24');
    info(`路径 ${crxPath}（${Math.round(buf.length / 1024)}KB，${fs.statSync(crxPath).mtime.toISOString()}）`);
    const xmlPath = path.join(hostDir, 'updates.xml');
    if (fs.existsSync(xmlPath)) {
      const xml = fs.readFileSync(xmlPath, 'utf-8');
      const appid = (xml.match(/appid="([a-p]+)"/) || [])[1] || '';
      const version = (xml.match(/updatecheck[^>]*version="([^"]+)"/) || [])[1] || '';
      ok('清单 appId 与私钥一致', appid === idFromPem, `xml=${appid}`);
      ok('清单版本与 manifest 一致', version === manifest.version, `xml=${version} manifest=${manifest.version}`);
    }
  } else {
    info('尚未生成（先启动一次桌面版，或在桌面版里点一次「一键安装插件」）');
  }

  console.log('\n[3] 外部扩展注册表（浏览器据此自动装入，无需管理员）');
  for (const browser of ['chrome', 'edge']) {
    const key = `${REG_BASE[browser]}\\${idFromPem || idFromManifest}`;
    const out = await regQuery(key);
    if (!out) { info(`${browser}: 未注册 → 桌面版里点「插件 ▾ → 一键安装插件」`); continue; }
    const regPath = ((out.match(/path\s+REG_SZ\s+(.+)/) || [])[1] || '').trim();
    const regVersion = ((out.match(/version\s+REG_SZ\s+(.+)/) || [])[1] || '').trim();
    ok(`${browser} 注册表已写入`, !!regPath, `${regVersion || '无版本'}`);
    ok(`${browser} 指向的 CRX 存在`, !!regPath && fs.existsSync(regPath), regPath);
    if (regVersion && regVersion !== manifest.version) {
      info(`${browser}: 注册版本(${regVersion}) 与当前 manifest(${manifest.version}) 不同 → 重开浏览器会自动更新`);
    }
  }

  console.log('\n[4] 浏览器里真实的装入 / 启用状态（默认配置）');
  for (const browser of ['chrome', 'edge']) {
    const extRoot = path.join(PROFILE_ROOT[browser], 'Default', 'Extensions', idFromPem || idFromManifest);
    if (!fs.existsSync(extRoot)) {
      info(`${browser}: 默认配置里还没有 → 完全退出浏览器后重新打开即可自动装入`);
      continue;
    }
    const versions = fs.readdirSync(extRoot);
    ok(`${browser} 已装入`, versions.length > 0, versions.join(','));
    let state = null;
    for (const file of ['Secure Preferences', 'Preferences']) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(PROFILE_ROOT[browser], 'Default', file), 'utf-8'));
        const s = (j.extensions && j.extensions.settings) || {};
        if (s[idFromPem || idFromManifest]) { state = s[idFromPem || idFromManifest]; break; }
      } catch { /* 文件可能不存在 */ }
    }
    if (state) {
      const reasons = (state.disable_reasons || []).map((r) => `${r}=${DISABLE_REASON_LABEL[r] || '未知'}`);
      ok(`${browser} 扩展处于启用状态`, reasons.length === 0,
        reasons.length ? reasons.join('、') : '已启用');
    } else {
      info(`${browser}: 未读到扩展状态（浏览器可能正开着，状态稍后才落盘）`);
    }
  }

  console.log(`\n体检完成${failed ? `，发现 ${failed} 处问题` : '，未发现问题'}`);
})();
