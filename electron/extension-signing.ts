/**
 * 浏览器插件 CRX3 的本机签名身份。
 *
 * 签名私钥只能存在于每台电脑的用户数据目录，绝不能写进源码、构建产物或安装包。
 * 旧版安装包曾把固定私钥打进 app.asar；这里显式退役旧扩展 ID，读到旧 key 会自动换新。
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

/** 旧版公开安装包内置过的扩展 ID；对应私钥已视作泄露，升级后必须停用。 */
export const RETIRED_EXTENSION_IDS: readonly string[] = ['fkbmcflmpmibhkelcmfenidfcfljfceh'];

export interface ExtensionSigningIdentity {
  /** SHA256(公钥 SPKI) 前 16 字节映射为 a-p，与 Chrome 扩展 ID 算法一致 */
  appId: string;
  /** SPKI DER 的 Base64；只写入运行时生成的 ext-src/manifest.json */
  publicKeyBase64: string;
  /** 本次读取到已退役的旧 key 时记录其旧 ID，调用方可据此清理旧注册信息 */
  rotatedFromRetired?: string;
}

/** 扩展 ID = SHA256(公钥 SPKI) 前 16 字节映射为 a-p */
export function appIdFromSpki(spkiDer: Buffer): string {
  return crypto.createHash('sha256').update(spkiDer).digest().subarray(0, 16)
    .toString('hex').replace(/[0-9a-f]/g, (c) => 'abcdefghijklmnop'[parseInt(c, 16)]);
}

/**
 * 读取本机签名私钥；不存在/损坏/已退役时生成一把新的 RSA-4096 私钥。
 * 私钥必须保存在调用方提供的本机 userData 路径中，不能来自安装包资源。
 */
export function loadOrCreateExtensionSigningKey(
  keyPath: string,
  retiredIds: readonly string[] = RETIRED_EXTENSION_IDS,
): ExtensionSigningIdentity {
  const retired = new Set(retiredIds);
  let privateKey: crypto.KeyObject | null = null;
  let rotatedFromRetired: string | undefined;

  if (fs.existsSync(keyPath)) {
    try {
      const existing = crypto.createPrivateKey(fs.readFileSync(keyPath));
      const existingSpki = crypto.createPublicKey(existing).export({ type: 'spki', format: 'der' }) as Buffer;
      const existingId = appIdFromSpki(existingSpki);
      if (retired.has(existingId)) rotatedFromRetired = existingId;
      else privateKey = existing;
    } catch {
      // 本机缓存损坏：重建即可，不能退回安装包内置 key（安装包不再携带私钥）。
      privateKey = null;
    }
  }

  if (!privateKey) {
    privateKey = crypto.generateKeyPairSync('rsa', { modulusLength: 4096 }).privateKey;
    fs.mkdirSync(path.dirname(keyPath), { recursive: true });
    fs.writeFileSync(
      keyPath,
      privateKey.export({ type: 'pkcs8', format: 'pem' }),
      { encoding: 'utf-8', mode: 0o600 },
    );
  }

  const spki = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' }) as Buffer;
  const identity: ExtensionSigningIdentity = {
    appId: appIdFromSpki(spki),
    publicKeyBase64: spki.toString('base64'),
  };
  if (rotatedFromRetired) identity.rotatedFromRetired = rotatedFromRetired;
  return identity;
}

/** 生成供本次运行/签名的 manifest：只改内存对象，源 manifest 不带 key。 */
export function withExtensionPublicKey<T extends Record<string, any>>(manifest: T, publicKeyBase64: string): T {
  return { ...manifest, key: publicKeyBase64 };
}
