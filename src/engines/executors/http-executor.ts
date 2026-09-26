import { ExecutionContext } from './activity-router';

type RegisterFn = (type: string, fn: (ctx: ExecutionContext) => Promise<any>) => void;

/** 请求头：先按 JSON 解析，失败则按 key: value 逐行解析 */
export function parseHeaders(raw: any): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  if (typeof raw === 'object') return { ...raw };
  const text = String(raw).trim();
  if (!text) return out;
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch { /* 按行解析 */ }
  text.split('\n').forEach((line) => {
    const idx = line.indexOf(':');
    if (idx > 0) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  });
  return out;
}

/** 查询参数：JSON 对象或 a=1&b=2 形式，会拼到 URL 上 */
export function applyQuery(url: string, params: any): string {
  if (!params) return url;
  let pairs: [string, string][] = [];
  if (typeof params === 'object') {
    pairs = Object.entries(params).map(([k, v]) => [k, v === undefined || v === null ? '' : String(v)]);
  } else {
    const text = String(params).trim().replace(/^[?&]/, '');
    if (!text) return url;
    if (text.includes('=') && !text.trim().startsWith('{')) {
      return url + (url.includes('?') ? '&' : '?') + text;
    }
    try {
      const obj = JSON.parse(text);
      pairs = Object.entries(obj).map(([k, v]) => [k, v === undefined || v === null ? '' : String(v)]);
    } catch { return url; }
  }
  if (!pairs.length) return url;
  const query = pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  return url + (url.includes('?') ? '&' : '?') + query;
}

const CONTENT_TYPES: Record<string, string> = {
  json: 'application/json',
  form: 'application/x-www-form-urlencoded',
  xml: 'application/xml',
  raw: 'text/plain',
};

/** 按内容类型编码请求体 */
export function encodeBody(body: any, contentType: string): string | undefined {
  if (body === undefined || body === null || body === '') return undefined;
  const type = String(contentType || 'json').toLowerCase();
  if (type === 'form') {
    if (typeof body === 'string') {
      const trimmed = body.trim();
      if (trimmed.includes('=')) return trimmed.replace(/^[?&]/, '');
      try {
        return new URLSearchParams(JSON.parse(trimmed)).toString();
      } catch { return trimmed; }
    }
    return new URLSearchParams(body).toString();
  }
  if (typeof body === 'string') {
    if (type === 'json' && !/^[{[]/.test(body.trim())) return JSON.stringify(body);
    return body;
  }
  return type === 'json' ? JSON.stringify(body) : String(body);
}

export function registerHttpExecutors(register: RegisterFn) {
  async function doRequest(
    ctx: ExecutionContext,
    options: { method: string; throwOnHttpError: boolean; contentType?: string },
  ): Promise<any> {
    const cfg = ctx.config;
    const url = applyQuery(String(cfg.url || ''), cfg.params);
    const timeout = Number(cfg.timeout) || 30;
    const resultVar = cfg.resultVar;
    if (!cfg.url) { ctx.log('error', '❌ 缺少URL'); return { success: false }; }
    ctx.log('info', `${options.method} ${url}`);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout * 1000);
    try {
      const headers = parseHeaders(cfg.headers);
      const contentType = options.contentType;
      let body: string | undefined;
      if (contentType) {
        const mime = CONTENT_TYPES[String(contentType).toLowerCase()] || CONTENT_TYPES.json;
        if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) headers['Content-Type'] = mime;
        body = encodeBody(cfg.body, String(contentType));
      }

      const response = await fetch(url, {
        method: options.method,
        headers,
        body,
        signal: controller.signal,
      });
      clearTimeout(timer);

      const text = await response.text();
      let parsed: any;
      try { parsed = JSON.parse(text); } catch { parsed = text; }

      if (response.status >= 400 && options.throwOnHttpError) {
        ctx.log('error', `❌ HTTP ${response.status}: ${text.substring(0, 120)}`);
        throw new Error(`HTTP ${response.status}: ${text.substring(0, 120)}`);
      }

      const result = {
        status: response.status,
        body: parsed,
        headers: Object.fromEntries(response.headers.entries()),
        success: response.status < 400,
        ...(response.status >= 400 ? { error: `HTTP ${response.status}` } : {}),
      };
      if (resultVar) ctx.setVariable(resultVar, result);
      ctx.log(result.success ? 'success' : 'warn', `响应 ${response.status} (${text.length} 字符)`);
      return result;
    } catch (err: any) {
      clearTimeout(timer);
      if (String(err.message).startsWith('HTTP ')) { ctx.log('error', `❌ ${err.message}`); throw err; }
      ctx.log('error', `❌ 请求失败: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  register('http.get', async (ctx) => doRequest(ctx, { method: 'GET', throwOnHttpError: true }));
  register('http.post', async (ctx) => doRequest(ctx, {
    method: 'POST',
    throwOnHttpError: true,
    contentType: String(ctx.config.contentType || 'json'),
  }));
  register('http.request', async (ctx) => doRequest(ctx, {
    method: String(ctx.config.method || 'GET').toUpperCase(),
    throwOnHttpError: false,
    contentType: String(ctx.config.method || 'GET').toUpperCase() === 'GET' ? undefined : String(ctx.config.contentType || 'json'),
  }));
}
