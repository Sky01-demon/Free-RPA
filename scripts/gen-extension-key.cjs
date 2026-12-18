/**
 * 手动生成离线测试用的浏览器插件 CRX3 签名密钥。
 *
 * 注意：桌面版从 v1.7.2 起已改为首次运行时在用户数据目录 plugin-host/key.pem
 * 自动生成并使用本机密钥，不再读取 build-assets/extension-key.pem。
 * 仓库里的 browser-extension/manifest.json 也必须保持不含固定 key；运行时副本才会临时注入公钥。
 * 本脚本只保留给离线测试/排障使用，生成的文件不要提交。
 *
 * 用法：
 *   node scripts/gen-extension-key.cjs                    # 写到 build-assets/extension-key.pem（已存在则拒绝覆盖）
 *   node scripts/gen-extension-key.cjs --out D:/tmp/key.pem
 *   node scripts/gen-extension-key.cjs --bits 2048        # 默认 4096（与原项目一致）
 *   node scripts/gen-extension-key.cjs --force            # 明确要换 key（旧 key 会被覆盖，先自己备份）
 *
 * 扩展 ID 由私钥派生（SHA256(公钥 SPKI) 前 16 字节 → a~p）；不要把本脚本的产物当成应用默认身份。
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUT = path.join(ROOT, 'build-assets', 'extension-key.pem');

/** 扩展 ID = SHA256(公钥 SPKI) 前 16 字节映射为 a-p（与 electron/main.ts 的 appIdFromSpki 同一算法） */
function appIdFromSpki(spkiDer) {
  return crypto.createHash('sha256').update(spkiDer).digest().subarray(0, 16)
    .toString('hex').replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[parseInt(c, 16)]);
}

function readKeyInfo(pemPath) {
  const priv = crypto.createPrivateKey(fs.readFileSync(pemPath));
  const spki = crypto.createPublicKey(priv).export({ type: 'spki', format: 'der' });
  return { appId: appIdFromSpki(spki), manifestKey: spki.toString('base64') };
}

function parseArgs(argv) {
  const opts = { out: DEFAULT_OUT, bits: 4096, force: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--force') opts.force = true;
    else if (a === '--out') opts.out = path.resolve(String(argv[++i] || ''));
    else if (a === '--bits') opts.bits = Number(argv[++i]) || 4096;
    else if (a === '-h' || a === '--help') opts.help = true;
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('用法：node scripts/gen-extension-key.cjs [--out <文件>] [--bits 2048|4096] [--force]');
    return 0;
  }
  if (!opts.out) {
    console.error('✗ --out 需要给一个文件路径');
    return 1;
  }
  if (fs.existsSync(opts.out) && !opts.force) {
    let info = null;
    try { info = readKeyInfo(opts.out); } catch { /* 不是可解析的私钥 */ }
    console.error(`✗ 已存在：${opts.out}`);
    if (info) console.error(`  当前这把 key 的扩展 ID：${info.appId}`);
    console.error('  不想换 key 就别动它；确实要换请先备份，再带 --force 重跑。');
    return 1;
  }

  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: opts.bits });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  fs.mkdirSync(path.dirname(opts.out), { recursive: true });
  fs.writeFileSync(opts.out, pem, { encoding: 'utf-8', mode: 0o600 });

  // 写完立刻回读校验：落盘的 key 能被解析，且与刚生成的那把同源（不是写坏/写错文件）
  const expected = (() => {
    const spki = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
    return { appId: appIdFromSpki(spki), manifestKey: spki.toString('base64') };
  })();
  const info = readKeyInfo(opts.out);
  const ok = info.appId === expected.appId && info.manifestKey === expected.manifestKey;

  console.log(`✓ 已生成签名私钥：${opts.out}（RSA ${opts.bits}，PKCS#8 PEM）`);
  console.log(`✓ 回读校验：${ok ? '通过（落盘私钥与派生出的扩展 ID 一致）' : '失败（请重跑）'}`);
  console.log('');
  console.log(`扩展 ID：${info.appId}`);
  console.log('');
  console.log('本次测试公钥（只供临时测试用；不要填进浏览器插件源 manifest.json）：');
  console.log(`  "key": "${info.manifestKey}",`);
  console.log('');
  console.log('桌面版正式运行时会在 <用户数据目录>/plugin-host/key.pem 自动生成并使用自己的密钥，不读取 build-assets。');
  console.log('自检：node scripts/check-extension-pkg.cjs');
  return ok ? 0 : 1;
}

process.exit(main());
