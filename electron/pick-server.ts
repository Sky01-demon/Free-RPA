/**
 * 浏览器插件本地服务（从 main.ts 抽出，便于无 GUI 自测）
 *
 * 职责：
 *  1. 托管插件更新清单 updates.xml 与 extension.crx —— 浏览器按策略「一键安装/更新」时从这里拉取
 *  2. 接收浏览器插件 POST 的拾取结果，交给桌面版渲染进度
 *  3. 提供 Chrome 真实行为的安装自检（verifyExtensionServing）
 *
 * 【坑一】浏览器请求更新清单时会带上查询串，形如：
 *   /updates.xml?x=id%3D<扩展ID>%26v%3D<版本>%26uc
 * 旧实现用 req.url === '/updates.xml' 精确比较，永远 404 —— 即使走策略安装也一定失败。
 * 这里统一按 pathname 路由。
 *
 * 【坑二】新版 Chrome/Edge 在未受管设备上直接忽略 HKCU 策略（实测 Chrome 152 / Edge 153），
 * 所以插件安装已改用「外部扩展注册表」（见 main.ts 的 EXT_REGISTRY_BASE），
 * 本服务只承担：拾取结果接收 + 插件包托管/自检（便于旧策略用户平滑过渡）。
 */
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { demoPageHtml, startPageHtml } from './pick-pages';

export const PICK_PORT = 27419;
export const PICK_BASE = `http://127.0.0.1:${PICK_PORT}`;

export interface UpdateManifest {
  appId: string;
  version: string;
  codebase: string;
}

export interface PickServerOptions {
  /** 插件托管目录（含 updates.xml / extension.crx） */
  getHostDir: () => string;
  /** 收到拾取结果 */
  onPick?: (info: any) => void;
  port?: number;
  log?: (msg: string) => void;
  /** 指令通道（桌面版主动发「开始拾取」给插件），默认内部新建一个 */
  bridge?: PickBridge;
}

// ==================== 指令通道：桌面版 → 插件 ====================
//
// 影刀用 nativeMessaging(需额外 exe) 让桌面版驱动插件拾取；我们复用本地 HTTP 服务做
// 长轮询等价物：插件持续 `GET /bridge/poll`（最长挂 25s），桌面版要发起拾取时就把指令
// 投递给正在等待的那次 poll，插件执行完 `POST /bridge/reply` 回结果。
// MV3 service worker 只要还有在途请求就不会被回收（Chrome 116+），轮询间隙远小于 30s。

export interface BridgeClientInfo {
  id: string;
  browser: string;
  url: string;
  title: string;
  lastSeen: number;
  /** 插件上报：这个浏览器是桌面版自己启动的「免启用拾取浏览器」（用户自己的浏览器为 false） */
  managed?: boolean;
}

export interface BridgeReply {
  ok: boolean;
  data?: any;
  error?: string;
  /** 没有任何插件正在长轮询（客户端只是「最近出现过」）——调用方据此改走兜底路径 */
  noClient?: boolean;
  /** 实际执行这条指令的插件实例（桌面版据此判定拾取发生在哪个浏览器） */
  clientId?: string;
  /** 该实例是否来自桌面版启动的拾取浏览器（插件自报，见 rpaManaged） */
  managed?: boolean;
}

interface Waiter {
  id: string;
  info: BridgeClientInfo;
  resolve: (cmd: any | null) => void;
  timer: NodeJS.Timeout;
}

export class PickBridge {
  private waiters = new Map<string, Waiter>();
  private pending = new Map<string, { resolve: (r: BridgeReply) => void; timer: NodeJS.Timeout }>();
  private seen = new Map<string, BridgeClientInfo>();
  private seq = 0;

  /** 是否有插件正在等待指令（即插件已启用、页面已打开） */
  isConnected(): boolean {
    return this.waiters.size > 0 || Date.now() - this.lastSeenAt() < 30000;
  }

  private lastSeenAt(): number {
    let at = 0;
    for (const c of this.seen.values()) at = Math.max(at, c.lastSeen);
    return at;
  }

  status(): { connected: boolean; waiters: number; clients: BridgeClientInfo[] } {
    const now = Date.now();
    return {
      connected: this.isConnected(),
      // 真正正在长轮询、能立刻接指令的插件数（connected 含 30 秒内的「最近出现过」，关掉浏览器后仍为 true）
      waiters: this.waiters.size,
      clients: Array.from(this.seen.values()).filter((c) => now - c.lastSeen < 60000),
    };
  }

  /**
   * 插件侧调用：挂起等待指令（最长 timeoutMs），超时返回 null 让插件重新轮询。
   * @param whenCancelled 注册取消回调：调用方在自己的 HTTP 连接断开时调它，
   *   否则浏览器被关掉后那次 poll 会变成 25 秒的「僵尸等待」，桌面版会把指令投进黑洞、
   *   一直等到超时（用户点了拾取后几分钟毫无反应）。
   */
  poll(id: string, info: Partial<BridgeClientInfo>, timeoutMs = 25000, whenCancelled?: (cancel: () => void) => void): Promise<any | null> {
    const clientId = String(id || 'unknown');
    const clientInfo: BridgeClientInfo = {
      id: clientId,
      browser: info.browser || '',
      url: info.url || '',
      title: info.title || '',
      lastSeen: Date.now(),
      ...(typeof info.managed === 'boolean' ? { managed: info.managed } : {}),
    };
    this.seen.set(clientId, clientInfo);
    // 同一客户端重复轮询：先替掉旧的那次，避免指令投递到死连接
    const previous = this.waiters.get(clientId);
    if (previous) { clearTimeout(previous.timer); previous.resolve(null); }
    return new Promise((resolve) => {
      const waiter: Waiter = {
        id: clientId,
        info: clientInfo,
        resolve,
        timer: setTimeout(() => { this.waiters.delete(clientId); resolve(null); }, timeoutMs),
      };
      // 连接断开（浏览器被关掉/标签被关）→ 立刻把这个等待者摘掉，别让指令投给已经不在的人
      whenCancelled?.(() => {
        if (this.waiters.get(clientId) !== waiter) return;
        clearTimeout(waiter.timer);
        this.waiters.delete(clientId);
        resolve(null);
      });
      this.waiters.set(clientId, waiter);
    });
  }

  /** 插件侧调用：回传指令执行结果 */
  reply(id: string, reply: BridgeReply): boolean {
    const clientId = String(id || 'unknown');
    const info = this.seen.get(clientId);
    if (info) {
      info.lastSeen = Date.now();
      // 插件回指令时自报来源，比轮询时更及时（启动浏览器后标记可能刚写入）
      if (typeof reply.managed === 'boolean') info.managed = reply.managed;
    }
    const item = this.pending.get(clientId);
    if (!item) return false;
    clearTimeout(item.timer);
    this.pending.delete(clientId);
    item.resolve({ ok: !!reply.ok, data: reply.data, error: reply.error });
    return true;
  }

  private takeWaiter(hintUrl?: string): Waiter | null {
    const all = Array.from(this.waiters.values());
    if (!all.length) return null;
    const norm = (s: string) => String(s || '').split('#')[0].split('?')[0].replace(/\/+$/, '').toLowerCase();
    const want = norm(hintUrl || '');
    let chosen = want ? all.find((w) => norm(w.info.url) === want) : undefined;
    if (!chosen && want) {
      // 退一步：同域也算命中（页面可能已跳转到子路径）
      try {
        const wantHost = want ? new URL(want).host : '';
        chosen = wantHost ? all.find((w) => { try { return new URL(norm(w.info.url)).host === wantHost; } catch { return false; } }) : undefined;
      } catch { /* ignore */ }
    }
    if (!chosen) chosen = all.sort((a, b) => b.info.lastSeen - a.info.lastSeen)[0];
    this.waiters.delete(chosen.id);
    clearTimeout(chosen.timer);
    return chosen;
  }

  /**
   * 桌面版调用：把指令投递给正在等待的插件。
   *
   * 【坑】hintUrl 有两个用途，缺一不可：
   *   1. 挑一个「正开着这个页面」的插件实例（下面 takeWaiter）
   *   2. **随指令一起发给插件** —— 插件要靠它判断目标页在不在自己这个浏览器里，
   *      找不到就如实标注「已改用当前标签」。以前只做了 1，插件收到的 cmd 里没有 hintUrl，
   *      于是永远按「没指定目标页」处理：静默拾取当前活动标签，桌面版把不相干的页面
   *      绑成「当前网页对象」。
   */
  async send(cmd: any, opts: { timeoutMs?: number; waitForClientMs?: number; hintUrl?: string } = {}): Promise<BridgeReply> {
    const { timeoutMs = 130000, waitForClientMs = 3000 } = opts;
    let waiter = this.takeWaiter(opts.hintUrl);
    const deadline = Date.now() + waitForClientMs;
    while (!waiter && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
      waiter = this.takeWaiter(opts.hintUrl);
    }
    if (!waiter) {
      return { ok: false, noClient: true, error: '拾取插件未连接：请在浏览器扩展页确认「Free-RPA 元素拾取器」已启用，并保持至少一个网页标签打开' };
    }
    const id = waiter.id;
    const requestId = `cmd_${++this.seq}`;
    const result = new Promise<BridgeReply>((resolve) => {
      const timer = setTimeout(() => { this.pending.delete(id); resolve({ ok: false, error: '拾取超时（可在网页上按 Esc 取消后重试）' }); }, timeoutMs);
      this.pending.set(id, { resolve, timer });
    });
    const hintUrl = String(opts.hintUrl || '').trim();
    waiter.resolve({ requestId, ...cmd, ...(hintUrl ? { hintUrl } : {}) });
    const reply = await result;
    return { ...reply, clientId: id, managed: this.seen.get(id)?.managed };
  }
}

export interface PickServerHandle {
  server: http.Server;
  port: number;
  isListening: () => boolean;
  close: () => void;
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c: Buffer) => { body += c; });
    req.on('end', () => resolve(body));
    req.on('error', () => resolve(''));
  });
}

function sendJson(res: http.ServerResponse, status: number, data: any) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function sendFile(res: http.ServerResponse, filePath: string, contentType: string, download = false) {
  try {
    const stat = fs.statSync(filePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': String(stat.size),
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      ...(download ? { 'Content-Disposition': `attachment; filename="${path.basename(filePath)}"` } : {}),
    });
    fs.createReadStream(filePath).pipe(res);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not ready');
  }
}

const bridgeCache = new WeakMap<PickServerOptions, PickBridge>();

/** 服务与自检共用的指令通道实例 */
export function server_bridge(options: PickServerOptions): PickBridge {
  if (options.bridge) return options.bridge;
  let b = bridgeCache.get(options);
  if (!b) { b = new PickBridge(); bridgeCache.set(options, b); }
  return b;
}

/** 解析 updates.xml（缺失/损坏返回 null） */
export function readUpdateManifest(hostDir: string): UpdateManifest | null {
  try {
    const xmlPath = path.join(hostDir, 'updates.xml');
    if (!fs.existsSync(xmlPath)) return null;
    const xml = fs.readFileSync(xmlPath, 'utf-8');
    const appId = (xml.match(/appid="([a-p]+)"/) || [])[1] || '';
    const update = xml.match(/<updatecheck([^>]*)\/?>/i);
    const attrs = update ? update[1] : '';
    const version = (attrs.match(/version="([^"]+)"/) || [])[1] || '';
    const codebase = (attrs.match(/codebase="([^"]+)"/) || [])[1] || '';
    if (!appId || !version || !codebase) return null;
    return { appId, version, codebase };
  } catch {
    return null;
  }
}

/** 创建本地插件服务（不自动 listen，便于测试） */
export function createPickServer(options: PickServerOptions): PickServerHandle {
  const port = options.port || PICK_PORT;
  let listening = false;

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

    // 按 pathname 路由：忽略查询串（浏览器会追加 ?x=id%3D…%26uc）
    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', `http://127.0.0.1:${port}`).pathname;
    } catch {
      pathname = (req.url || '/').split('?')[0];
    }
    const hostDir = options.getHostDir();

    // 拾取浏览器打开后的「使用说明页」与「示例页」：避免停在 about:blank 一片空白
    if (req.method === 'GET' && (pathname === '/' || pathname === '/start')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(startPageHtml(`http://127.0.0.1:${port}`));
      return;
    }

    if (req.method === 'GET' && pathname === '/demo') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(demoPageHtml());
      return;
    }

    if (req.method === 'GET' && pathname === '/updates.xml') {
      sendFile(res, path.join(hostDir, 'updates.xml'), 'text/xml; charset=utf-8');
      return;
    }

    if (req.method === 'GET' && pathname === '/extension.crx') {
      sendFile(res, path.join(hostDir, 'extension.crx'), 'application/x-chrome-extension');
      return;
    }

    if (req.method === 'GET' && pathname === '/status') {
      const manifest = readUpdateManifest(hostDir);
      const crxPath = path.join(hostDir, 'extension.crx');
      let crxOk = false;
      let crxSize = 0;
      try {
        const buf = fs.readFileSync(crxPath);
        crxOk = buf.subarray(0, 4).toString('latin1') === 'Cr24';
        crxSize = buf.length;
      } catch { /* 未生成 */ }
      sendJson(res, 200, {
        ok: !!manifest && crxOk,
        appId: manifest?.appId || '',
        version: manifest?.version || '',
        codebase: manifest?.codebase || '',
        crx: crxOk,
        crxSize,
        port,
      });
      return;
    }

    if (req.method === 'GET' && pathname === '/bridge/poll') {
      const parsed = new URL(req.url || '/', `http://127.0.0.1:${port}`);
      const hold = Math.min(25000, Math.max(1000, parseInt(parsed.searchParams.get('hold') || '25000', 10) || 25000));
      const cmd = await server_bridge(options).poll(parsed.searchParams.get('client') || 'unknown', {
        browser: parsed.searchParams.get('browser') || '',
        url: parsed.searchParams.get('url') || '',
        title: parsed.searchParams.get('title') || '',
        managed: parsed.searchParams.get('managed') === '1',
      }, hold, (cancel) => {
        // 客户端断开（关浏览器/关标签/网络断开）时不等满 hold
        res.on('close', () => { if (!res.writableEnded) cancel(); });
      });
      sendJson(res, 200, { ok: true, cmd });
      return;
    }

    if (req.method === 'POST' && pathname === '/bridge/reply') {
      const body = await readBody(req);
      try {
        const payload = JSON.parse(body);
        const handled = server_bridge(options).reply(payload.client, payload);
        sendJson(res, 200, { ok: handled });
      } catch {
        sendJson(res, 400, { ok: false, error: 'invalid json' });
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/bridge/status') {
      sendJson(res, 200, { ok: true, ...server_bridge(options).status() });
      return;
    }

    if (req.method === 'POST' && pathname === '/pick') {
      const body = await readBody(req);
      try {
        const info = JSON.parse(body);
        options.onPick?.(info);
        sendJson(res, 200, { ok: true });
      } catch {
        sendJson(res, 400, { ok: false, error: 'invalid json' });
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: 'not found', path: pathname });
  });

  server.on('listening', () => { listening = true; options.log?.(`插件服务已启动: ${PICK_BASE}`); });
  server.on('close', () => { listening = false; });
  server.on('error', (err: any) => {
    listening = false;
    options.log?.(`插件服务启动失败: ${err?.message || err}`);
  });

  return {
    server,
    port,
    isListening: () => listening,
    close: () => { try { server.close(); } catch { /* ignore */ } },
  };
}

// ==================== 安装自检（按浏览器真实请求方式验证） ====================

export interface VerifyStep { name: string; ok: boolean; detail?: string }

export function httpGetBuffer(url: string, timeoutMs = 3000): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks) }));
    });
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
  });
}

/**
 * 完全模拟 Chrome/Edge 拉取策略插件的过程做自检：
 *  1. 用浏览器真实的查询串请求 updates.xml（旧实现正是在这一步 404）
 *  2. 校验清单里的扩展 ID / 版本与本地包一致
 *  3. 下载清单指定的 codebase，确认返回 CRX3 文件头（Cr24）
 */
export async function verifyExtensionServing(base = PICK_BASE, timeoutMs = 3000): Promise<{ ok: boolean; steps: VerifyStep[]; manifest: UpdateManifest | null }> {
  const steps: VerifyStep[] = [];
  let manifest: UpdateManifest | null = null;

  // 1. 普通请求（探测服务是否在线）
  try {
    const res = await httpGetBuffer(`${base}/updates.xml?x=id%3Dunknown%26v%3D0%26uc`, timeoutMs);
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    const xml = res.body.toString('utf-8');
    const appId = (xml.match(/appid="([a-p]+)"/) || [])[1] || '';
    steps.push({ name: '本地服务在线（浏览器同款查询串）', ok: !!appId, detail: appId ? `扩展ID ${appId}` : '返回内容不是合法清单' });
    if (!appId) return { ok: false, steps, manifest: null };
    const update = xml.match(/<updatecheck([^>]*)\/?>/i);
    const attrs = update ? update[1] : '';
    const codebase = (attrs.match(/codebase="([^"]+)"/) || [])[1] || '';
    manifest = { appId, version: (attrs.match(/version="([^"]+)"/) || [])[1] || '', codebase };
  } catch (err: any) {
    steps.push({ name: '本地服务在线（浏览器同款查询串）', ok: false, detail: err.message });
    return { ok: false, steps, manifest: null };
  }

  // 2. 清单自洽
  steps.push({ name: '更新清单可解析（ID/版本/codebase）', ok: !!manifest.version && !!manifest.codebase, detail: `${manifest.appId} v${manifest.version}` });

  // 3. CRX 可下载且为 CRX3
  try {
    const res = await httpGetBuffer(manifest.codebase, timeoutMs);
    const magic = res.body.subarray(0, 4).toString('latin1');
    steps.push({
      name: '插件包可下载（CRX3）',
      ok: res.status === 200 && magic === 'Cr24',
      detail: res.status !== 200 ? `HTTP ${res.status}` : `Cr24 ✓ ${Math.round(res.body.length / 1024)}KB`,
    });
  } catch (err: any) {
    steps.push({ name: '插件包可下载（CRX3）', ok: false, detail: err.message });
  }

  // 4. 再次用带真实 ID 的查询串确认（浏览器会带上 id 与版本）
  try {
    const res = await httpGetBuffer(`${base}/updates.xml?x=id%3D${manifest.appId}%26v%3D${manifest.version}%26uc`, timeoutMs);
    steps.push({
      name: '按浏览器请求串复查清单',
      ok: res.status === 200 && res.body.toString('utf-8').includes(manifest.appId),
      detail: `HTTP ${res.status}`,
    });
  } catch (err: any) {
    steps.push({ name: '按浏览器请求串复查清单', ok: false, detail: err.message });
  }

  return { ok: steps.every((s) => s.ok), steps, manifest };
}
