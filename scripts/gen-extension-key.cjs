/**
 * 生成浏览器插件的 CRX3 签名私钥。
 *
 * 为什么需要它：`build-assets/extension-key.pem` 是**私有签名密钥**，不上传到公开仓库。
 * 克隆下来的人需要自己生成一把 key，并把对应的公钥填回 manifest.json，插件才能被浏览器装入。
 *
 * 用法：
 *   node scripts/gen-extension-key.cjs                    # 写到 build-assets/extension-key.pem（已存在则拒绝覆盖）
 *   node scripts/gen-extension-key.cjs --out D:/tmp/key.pem
 *   node scripts/gen-extension-key.cjs --bits 2048        # 默认 4096（与原项目一致）
 *   node scripts/gen-extension-key.cjs --force            # 明确要换 key（旧 key 会被覆盖，先自己备份）
 *
 * 生成后必须做的一件事：把打印出来的 `"key": "..."` 填到 browser-extension/manifest.json 的 key 字段。
 *   —— 扩展 ID 由私钥派生（SHA256(公钥 SPKI) 前 16 字节 → a~p），manifest.key 必须与私钥同源，
 *      否则浏览器会以 Invalid key 拒绝安装（桌面版里也会直接报「私钥与 manifest.json 的 key 不匹配」）。
 *   换过 key 之后还要删掉旧的 <用户数据>/plugin-host/key.pem，否则应用仍会用旧 ID 打包插件。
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
  console.log('把下面这一行（含引号与逗号）填到 browser-extension/manifest.json 的 "key" 字段：');
  console.log(`  "key": "${info.manifestKey}",`);
  console.log('');
  console.log('别忘了：删掉 <用户数据目录>/plugin-host/key.pem 与 extension.crx（旧 ID 的缓存），再重启应用。');
  console.log('自检：node scripts/check-extension-pkg.cjs');
  return ok ? 0 : 1;
}

process.exit(main());
