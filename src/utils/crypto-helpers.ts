/**
 * 加解密纯逻辑（对齐影刀「加解密」类别）。
 *
 * 只依赖 Web Crypto（`crypto.subtle`）：渲染进程与 Node 都自带同一份实现，
 * 所以这些函数既能在桌面版里跑，也能在无 GUI 自测里真跑——不是桩、不是假结果。
 * 实测：打包版渲染进程（file:// 加载）isSecureContext=true 且 subtle 可用，
 * SHA-256("abc") = ba7816bf8f01cfea…（与标准值一致）。
 *
 * 对称加密格式：`salt:iv:ciphertext`（均为 Base64），salt/iv 每次随机，
 * 所以同一个明文两次加密的结果不同，但都能用同一个密码解回来。
 */
import { base64ToBytes, bytesToBase64 } from '../engines/executors/io-helpers';

export type HashAlgorithm = 'SHA-1' | 'SHA-256' | 'SHA-384' | 'SHA-512';
export const HASH_ALGORITHMS: HashAlgorithm[] = ['SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'];

export function normalizeHashAlgorithm(raw: any): HashAlgorithm {
  const s = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const found = HASH_ALGORITHMS.find((a) => a.replace('-', '') === s);
  return found || 'SHA-256';
}

export type DigestEncoding = 'hex' | 'base64';

export function normalizeEncoding(raw: any): DigestEncoding {
  const s = String(raw ?? '').toLowerCase();
  return s === 'base64' || s === 'b64' ? 'base64' : 'hex';
}

function subtleCrypto(): any {
  const c = (globalThis as any).crypto;
  if (!c || !c.subtle) throw new Error('当前环境不支持 Web Crypto（crypto.subtle 不可用）');
  return c.subtle;
}

const encode = (s: string) => new TextEncoder().encode(s);
const decode = (b: ArrayBuffer) => new TextDecoder().decode(b);

function toText(buf: ArrayBuffer, encoding: DigestEncoding): string {
  return encoding === 'base64'
    ? bytesToBase64(new Uint8Array(buf))
    : Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** 随机字节（优先用平台 CSPRNG；没有就退回 Math.random，保证老环境也能用） */
function randomBytes(len: number): Uint8Array {
  const c = (globalThis as any).crypto;
  const out = new Uint8Array(len);
  if (c?.getRandomValues) { c.getRandomValues(out); return out; }
  for (let i = 0; i < len; i++) out[i] = Math.floor(Math.random() * 256);
  return out;
}

export { randomBytes };

/** 哈希：SHA-1 / SHA-256 / SHA-384 / SHA-512 */
export async function hashText(input: string, algorithm: any, encoding: any = 'hex'): Promise<string> {
  const algo = normalizeHashAlgorithm(algorithm);
  const digest = await subtleCrypto().digest(algo, encode(String(input ?? '')));
  return toText(digest, normalizeEncoding(encoding));
}

/** HMAC 签名（用于接口验签、鉴权） */
export async function hmacSign(message: string, secret: string, algorithm: any, encoding: any = 'hex'): Promise<string> {
  const algo = normalizeHashAlgorithm(algorithm);
  const key = await subtleCrypto().importKey('raw', encode(String(secret ?? '')), { name: 'HMAC', hash: algo }, false, ['sign']);
  const sig = await subtleCrypto().sign('HMAC', key, encode(String(message ?? '')));
  return toText(sig, normalizeEncoding(encoding));
}

/** PBKDF2 迭代次数：100000 太慢（RPA 流程里每次几十毫秒都嫌多），10000 足够挡住常规爆破 */
export const DEFAULT_KDF_ITERATIONS = 10000;

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<any> {
  const subtle = subtleCrypto();
  const base = await subtle.importKey('raw', encode(String(password ?? '')), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** AES-GCM 加密 → `salt:iv:ciphertext`（Base64，三段都用冒号分隔，便于存文件/数据库） */
export async function aesEncrypt(plain: string, password: string, iterations: number = DEFAULT_KDF_ITERATIONS): Promise<string> {
  const subtle = subtleCrypto();
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveKey(password, salt, iterations);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, encode(String(plain ?? '')));
  return [bytesToBase64(salt), bytesToBase64(iv), bytesToBase64(new Uint8Array(ct))].join(':');
}

/** AES-GCM 解密：密码不对/数据被改过会明确报错，不会给出乱码 */
export async function aesDecrypt(payload: string, password: string, iterations: number = DEFAULT_KDF_ITERATIONS): Promise<string> {
  const subtle = subtleCrypto();
  const parts = String(payload ?? '').trim().split(':');
  if (parts.length !== 3) throw new Error('密文格式不对：应形如 salt:iv:ciphertext（本工具加密的输出）');
  const [salt, iv, data] = parts.map((p) => base64ToBytes(p));
  if (!salt.length || !iv.length || !data.length) throw new Error('密文格式不对：salt / iv / 密文有空段');
  try {
    const key = await deriveKey(password, salt, iterations);
    const pt = await subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    return decode(pt);
  } catch {
    throw new Error('解密失败：密码不对，或密文被改动过');
  }
}
