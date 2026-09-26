// 用 esbuild 打包 selftest.ts 后在 Node 中执行（免 GUI）
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outfile = path.join(here, '.selftest-bundle.cjs');

await build({
  entryPoints: [path.join(here, 'selftest.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile,
  external: ['node-cron', 'playwright', 'playwright-core'],
  // electron 换成空实现：自测搬到普通 Node 里跑，不需要 Electron 二进制
  alias: { electron: path.join(here, 'electron-stub.cjs') },
  logLevel: 'silent',
});

// 跑完把自己生成的打包临时文件删掉，工作目录里不留垃圾
process.on('exit', () => { try { fs.unlinkSync(outfile); } catch { /* 删不掉就算了 */ } });

await import(pathToFileURL(outfile).href);
