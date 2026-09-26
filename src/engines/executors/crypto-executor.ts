/**
 * 加解密执行器（哈希 / HMAC / 对称加密），底层是 Web Crypto（见 utils/crypto-helpers）。
 */
import { ExecutionContext } from './activity-router';
import { aesDecrypt, aesEncrypt, hashText, hmacSign, normalizeEncoding, normalizeHashAlgorithm } from '../../utils/crypto-helpers';

type RegisterFn = (type: string, fn: (ctx: ExecutionContext) => Promise<any>) => void;

export function registerCryptoExecutors(register: RegisterFn) {
  register('crypto.hash', async (ctx) => {
    const input = ctx.config.input;
    const algorithm = normalizeHashAlgorithm(ctx.config.algorithm);
    const encoding = normalizeEncoding(ctx.config.encoding);
    const resultVar = ctx.config.resultVariable;
    const text = input === undefined || input === null ? '' : String(input);
    try {
      const value = await hashText(text, algorithm, encoding);
      if (resultVar) ctx.setVariable(resultVar, value);
      ctx.log('success', `✅ ${algorithm}(${encoding}) = ${value.slice(0, 32)}${value.length > 32 ? '…' : ''}`);
      return { value, algorithm, encoding };
    } catch (err: any) {
      if (resultVar) ctx.setVariable(resultVar, '');
      ctx.log('warn', `ℹ️ 哈希计算失败：${err.message}`);
      return { value: '', algorithm, encoding, error: err.message };
    }
  });

  register('crypto.hmac', async (ctx) => {
    const message = ctx.config.message;
    const secret = ctx.config.secret;
    const algorithm = normalizeHashAlgorithm(ctx.config.algorithm);
    const encoding = normalizeEncoding(ctx.config.encoding);
    const resultVar = ctx.config.resultVariable;
    try {
      const value = await hmacSign(
        message === undefined || message === null ? '' : String(message),
        secret === undefined || secret === null ? '' : String(secret),
        algorithm,
        encoding,
      );
      if (resultVar) ctx.setVariable(resultVar, value);
      ctx.log('success', `✅ HMAC-${algorithm} 签名完成：${value.slice(0, 32)}${value.length > 32 ? '…' : ''}`);
      return { value, algorithm, encoding };
    } catch (err: any) {
      if (resultVar) ctx.setVariable(resultVar, '');
      ctx.log('warn', `ℹ️ HMAC 签名失败：${err.message}`);
      return { value: '', algorithm, encoding, error: err.message };
    }
  });

  register('crypto.aes', async (ctx) => {
    const operation = ctx.config.operation || 'encrypt';
    const input = ctx.config.input;
    const password = ctx.config.password;
    const iterations = Number(ctx.config.iterations) || undefined;
    const resultVar = ctx.config.resultVariable;
    const text = input === undefined || input === null ? '' : String(input);
    // 密码错/密文被改过/不是本工具产生的密文：只告警不中断流程（用户填错是常态），
    // 但结果变量要显式置空，免得下游拿着上一次的旧值当解密结果用。
    try {
      if (operation === 'decrypt') {
        const value = await aesDecrypt(text, String(password ?? ''), iterations);
        if (resultVar) ctx.setVariable(resultVar, value);
        ctx.log('success', `✅ 解密完成（${value.length} 字符）`);
        return { value };
      }
      const value = await aesEncrypt(text, String(password ?? ''), iterations);
      if (resultVar) ctx.setVariable(resultVar, value);
      ctx.log('success', `✅ 加密完成（${value.length} 字符，每次结果都不同但都能解回来）`);
      return { value };
    } catch (err: any) {
      if (resultVar) ctx.setVariable(resultVar, '');
      ctx.log('warn', `ℹ️ ${operation === 'decrypt' ? '解密' : '加密'}失败：${err.message}`);
      return { value: '', error: err.message };
    }
  });
}
