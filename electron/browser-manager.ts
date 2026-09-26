import { BrowserWindow, ipcMain } from 'electron';
import { __rpaSmartLocators } from './smart-locator';

/** 受管的真实浏览器类型：chrome / edge / chromium(内置免手动插件版) */
export type BrowserKind = 'chrome' | 'edge' | 'chromium';

/** 受管页面类型：内置窗口 + 三类真实浏览器 */
export type ManagedKind = 'internal' | BrowserKind;

interface ManagedPage {
  id: string;
  kind: ManagedKind;
  window?: BrowserWindow;   // 内置窗口（kind === 'internal'）
  page?: any;               // Playwright Page（外置浏览器）
  browser?: any;            // Playwright Browser 实例
  url: string;
  title: string;
}

/** 代理地址解析：`http://user:pass@host:port` / `host:port` → Playwright launch 的 proxy 配置 */
export function parseProxy(raw: string): { server: string; username?: string; password?: string } | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  let rest = s;
  let username: string | undefined;
  let password: string | undefined;
  const cred = /^([^:@/]+):([^@]*)@(.+)$/.exec(s);
  if (cred) {
    username = cred[1];
    password = cred[2];
    rest = cred[3];
  }
  let server = rest;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(server)) server = 'http://' + server;
  return username ? { server, username, password } : { server };
}

let playwrightCache: any = null;
function getPlaywright(): any {
  if (!playwrightCache) playwrightCache = require('playwright');
  return playwrightCache;
}

// 选择器类型 → Playwright 选择器语法
function toPwSelector(selector: string, selectorType?: string): string {
  const type = selectorType || 'css';
  if (type === 'xpath') {
    const s = String(selector || '').trim();
    return s.startsWith('/') || s.startsWith('(') ? `xpath=${s}` : `xpath=.//${s}`;
  }
  if (type === 'text') return `text=${selector}`;
  return selector;
}

// Injected once per action: unified element lookup supporting css / xpath / text
export const FIND_HELPER = `
  window.__rpaFindAll = window.__rpaFindAll || function(sel, type) {
    try {
      type = type || 'css';
      if (type === 'xpath') {
        var r = document.evaluate(sel, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
        var arr = [];
        for (var i = 0; i < r.snapshotLength; i++) arr.push(r.snapshotItem(i));
        return arr;
      }
      if (type === 'text') {
        var xp = '//*[normalize-space(text())="' + sel + '"]';
        var r2 = document.evaluate(xp, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
        var arr2 = [];
        for (var j = 0; j < r2.snapshotLength; j++) arr2.push(r2.snapshotItem(j));
        return arr2;
      }
      return Array.prototype.slice.call(document.querySelectorAll(sel));
    } catch (e) { return []; }
  };
  // 相似元素组的「第几个」在这里定义一次：调用方一律传用户填的序号（1 起，留空 / 0 / 非法 = 第 1 个），
  // DOM 数组是 0 起，换算只在这一处做。
  window.__rpaFind = window.__rpaFind || function(sel, type, nth) {
    var n = Math.floor(Number(nth));
    if (!(n > 0)) n = 1;
    type = type || 'css';
    try {
      if (n === 1) {
        if (type === 'xpath') {
          var r0 = document.evaluate(sel, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
          return r0.singleNodeValue;
        }
        if (type === 'text') {
          var xp0 = '//*[normalize-space(text())="' + sel + '"]';
          var r02 = document.evaluate(xp0, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
          return r02.singleNodeValue;
        }
        return document.querySelector(sel);
      }
      return window.__rpaFindAll(sel, type)[n - 1] || null;
    } catch (e) { return null; }
  };
  // 找不到时的可行动信息：这个选择器现在到底匹配几个
  // （相似元素组填了不存在的序号时，用户只有知道「实际只有几个」才能改对）
  window.__rpaMiss = window.__rpaMiss || function(sel, type) {
    try { return window.__rpaFindAll(sel, type).length; } catch (e) { return 0; }
  };
`;

/* ------------------------------------------------------------------
 * 注入到页面里的脚本生成器（抽成纯函数，便于自测里做语法校验）
 * ------------------------------------------------------------------ */

/**
 * 「第几个」的唯一语义（1 起）：调用方一律传用户填的序号，留空 / 0 / 非法 = 第 1 个。
 * Playwright 的 nth() 与 DOM 数组都是 0 起，换算只发生在 nth0() / __rpaFind() 里。
 * （真机踩过：上游把 1 起的序号当 0 起用，填「取第几个=3」点到了第 4 个，页面只有 3 项时直接找不到元素）
 */
export function nth1(value: any): number {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/** 0 起下标：只给 Playwright 的 nth() 用 */
function nth0(value: any): number {
  return nth1(value) - 1;
}

/** 输入文本：clearFirst=先清空再输入；index = 相似元素组里第几个（1 起，留空=第 1 个） */
export function buildTypeScript(selector: string, selectorType: string, text: string, clearFirst = true, index = 1): string {
  return `
      (function() {
        ${FIND_HELPER}
        var el = window.__rpaFind(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}, ${nth1(index)});
        if (!el) return { success: false, error: 'Element not found', matchCount: window.__rpaMiss(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}) };
        el.focus();
        var text = ${JSON.stringify(text)};
        if (${JSON.stringify(clearFirst !== false)}) {
          el.value = '';
        } else if (el.value === undefined || el.value === null) {
          el.value = '';
        }
        el.value = (el.value || '') + text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        for (var i = 0; i < text.length; i++) {
          el.dispatchEvent(new KeyboardEvent('keydown', { key: text[i], bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keypress', { key: text[i], bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keyup', { key: text[i], bubbles: true }));
        }
        return { success: true };
      })()
    `;
}

/** 提取数据：extractAll 时返回所有匹配元素的数组；index = 只取相似元素组里第几个（1 起，留空=第 1 个） */
export function buildExtractScript(selector: string, selectorType: string, attribute: string, extractAll = false, index = 1): string {
  return `
      (function() {
        ${FIND_HELPER}
        var attr = ${JSON.stringify(attribute)};
        var sel = ${JSON.stringify(selector)};
        var type = ${JSON.stringify(selectorType)};
        if (attr === 'links') {
          return { success: true, data: [...document.querySelectorAll('a')].map(function(a) {
            return { text: a.textContent ? a.textContent.trim() : '', href: a.getAttribute('href') };
          }) };
        }
        if (${JSON.stringify(extractAll === true)}) {
          // 走 __rpaFindAll：css / xpath / 文本三种选择器类型都要能「提取全部」（原来只认 css）
          return { success: true, data: window.__rpaFindAll(sel, type).map(function(e) {
            if (attr === 'html') return e.innerHTML;
            if (attr === 'text') return e.textContent ? e.textContent.trim() : '';
            if (attr === 'value') return e.value;
            return e.getAttribute(attr);
          }) };
        }
        var el = window.__rpaFind(sel, type, ${nth1(index)});
        if (!el) return { success: false, data: null, error: 'Element not found', matchCount: window.__rpaMiss(sel, type) };
        var data;
        if (attr === 'text') data = el.textContent ? el.textContent.trim() : '';
        else if (attr === 'html') data = el.innerHTML;
        else if (attr === 'value') data = el.value;
        else data = el.getAttribute(attr);
        return { success: true, data: data };
      })()
    `;
}

/** 元素存在/可见状态（等待元素的 watetype 判断用）；index = 相似元素组里第几个（1 起） */
export function buildWaitStateScript(selector: string, selectorType: string, index = 1): string {
  return `
        (function() {
          ${FIND_HELPER}
          var el = window.__rpaFind(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}, ${nth1(index)});
          var exists = !!el;
          var visible = false;
          if (exists) {
            var rect = el.getBoundingClientRect();
            var style = window.getComputedStyle(el);
            visible = rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
          }
          return { exists: exists, visible: visible };
        })()
      `;
}

/** 元素矩形（截图指定元素用）；index = 相似元素组里第几个（1 起） */
export function buildElementRectScript(selector: string, index = 1): string {
  return `
          (function() {
            ${FIND_HELPER}
            var el = window.__rpaFind(${JSON.stringify(selector)}, 'css', ${nth1(index)});
            if (!el) return null;
            var r = el.getBoundingClientRect();
            return { x: Math.max(0, Math.floor(r.left)), y: Math.max(0, Math.floor(r.top + window.scrollY)), width: Math.max(1, Math.ceil(r.width)), height: Math.max(1, Math.ceil(r.height)) };
          })()
        `;
}

// Element picker: highlights hovered element, click returns its info & selector candidates, Esc cancels
export const PICKER_SCRIPT = `
  function() {
    return new Promise(function(resolve) {
      var finished = false;
      var overlay = null;
      var label = null;

      function swallow(e) { e.preventDefault(); e.stopPropagation(); }

      function cleanup() {
        window.removeEventListener('mouseover', onMouseOver, true);
        window.removeEventListener('mousedown', swallow, true);
        window.removeEventListener('click', onClick, true);
        window.removeEventListener('keydown', onKeydown, true);
        if (overlay) overlay.remove();
        if (label) label.remove();
        overlay = null; label = null;
        window.__rpaPickerActive = false;
      }

      function finish(result) {
        if (finished) return;
        finished = true;
        cleanup();
        resolve(result);
      }

      function ensureOverlay() {
        if (overlay) return;
        overlay = document.createElement('div');
        overlay.setAttribute('data-rpa-picker', 'overlay');
        overlay.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #1677ff;background:rgba(22,119,255,0.12);border-radius:2px;display:none;';
        document.body.appendChild(overlay);
        label = document.createElement('div');
        label.setAttribute('data-rpa-picker', 'label');
        label.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;background:#1677ff;color:#fff;font:11px/1.4 monospace;padding:2px 6px;border-radius:3px;white-space:nowrap;display:none;';
        document.body.appendChild(label);
      }

      function onMouseOver(e) {
        var el = e.target;
        if (!el || el.nodeType !== 1 || el.hasAttribute('data-rpa-picker')) return;
        ensureOverlay();
        var r = el.getBoundingClientRect();
        overlay.style.display = 'block';
        overlay.style.left = r.left + 'px';
        overlay.style.top = r.top + 'px';
        overlay.style.width = r.width + 'px';
        overlay.style.height = r.height + 'px';
        var tag = el.tagName ? el.tagName.toLowerCase() : '';
        var txt = (el.textContent || '').trim().replace(/\\s+/g, ' ').substring(0, 30);
        label.textContent = tag + (el.id ? '#' + el.id : '') + (txt ? ' "' + txt + '"' : '');
        label.style.display = 'block';
        label.style.left = r.left + 'px';
        label.style.top = Math.max(0, r.top - 18) + 'px';
        swallow(e);
      }

      function onClick(e) {
        swallow(e);
        finish(buildInfo(e.target));
      }

      function onKeydown(e) {
        if (e.key === 'Escape') { swallow(e); finish(null); }
      }

      function buildInfo(el) {
        if (!el || el.nodeType !== 1) return null;
        return window.__rpaSmartLocators ? window.__rpaSmartLocators(el) : null;
      }

      // 挂在 window 捕获级：先于页面自身的 document 捕获监听触发，防止点击被网页脚本吃掉
      window.addEventListener('mouseover', onMouseOver, true);
      window.addEventListener('mousedown', swallow, true);
      window.addEventListener('click', onClick, true);
      window.addEventListener('keydown', onKeydown, true);
      window.__rpaPickerActive = true;
      // Safety timeout: auto-cancel after 120s
      setTimeout(function() { finish(null); }, 120000);
    });
  }
`;

/**
 * 注入页面的拾取脚本（单一出处）。
 *
 * 坑：智能定位器是「具名函数表达式」，`(fn.toString());` 只是求值、不会在页面里创建
 * `__rpaSmartLocators` 这个标识符，紧接着的 `window.__rpaSmartLocators = __rpaSmartLocators`
 * 会直接抛 ReferenceError —— 表现为「点桌内拾取立刻返回 Script failed to execute」。
 * 所以一定要把函数挂到 window 上（而不是当作语句求值）。
 */
export function buildPickInjectionScript(): string {
  return `window.__rpaSmartLocators = (${__rpaSmartLocators.toString()});\n(${PICKER_SCRIPT})();`;
}

class BrowserManager {
  private pages: Map<string, ManagedPage> = new Map();
  private extBrowsers: Map<string, any> = new Map(); // kind -> Playwright Browser（同类型复用实例）
  /** 每类浏览器当前实例用的独立用户目录（换了目录=换了登录态，必须换浏览器实例） */
  private extProfile: Map<string, string> = new Map();
  private mainWin: BrowserWindow | null = null;
  private screenshotInterval: NodeJS.Timeout | null = null;
  private nextId = 1;
  private activeId: string | null = null; // 当前活动页面（网页对象）

  setMainWindow(win: BrowserWindow) {
    this.mainWin = win;
  }

  // ==================== 真实浏览器接管（CDP） ====================

  /**
   * 用 CDP 接管一个已经带 --remote-debugging-port 启动的真实 Chrome/Edge：
   * 用户浏览器里现有的每个标签页都会登记为一个「网页对象」（含手工新开的标签页），
   * 后续节点即可按 pageId 精确操作它。
   */
  async attachCdp(kind: BrowserKind, port: number): Promise<{ pageIds: string[]; count: number }> {
    const pw = getPlaywright();
    const browser = await pw.chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const prev = this.extBrowsers.get(kind);
    if (prev && prev !== browser) { try { await prev.close(); } catch { /* ignore */ } }
    this.extBrowsers.set(kind, browser);
    browser.on('disconnected', () => this.dropByBrowser(kind, browser));

    const ctx = browser.contexts()[0] || (await browser.newContext());
    ctx.on('page', (page: any) => { this.registerExternalPage(kind, page, browser); });
    const pageIds: string[] = [];
    for (const page of ctx.pages()) pageIds.push(this.registerExternalPage(kind, page, browser));
    return { pageIds, count: pageIds.length };
  }

  /**
   * 给桌面版自己启动的拾取浏览器里的插件打标（chrome.storage.local.rpaManaged）。
   *
   * 为什么需要：插件会向本地服务上报「我是不是桌面版启动的」，桌面版据此判定拾取发生在
   * 哪个浏览器（mode）。没有这个标记时，桌面版只能靠「有客户端连上了」猜，会把应用自己
   * 启动的内置 Chromium 误报成「你自己的浏览器」。
   * 标记写在该浏览器专用配置的扩展存储里 → 以后同一个浏览器再连上也一直有效（不受应用重启影响）。
   * @returns 是否写入成功（插件 service worker 还没起来时为 false，调用方可稍后重试）
   */
  async markManagedPicker(kind: BrowserKind, appId: string): Promise<boolean> {
    const browser = this.extBrowsers.get(kind);
    if (!browser || !appId) return false;
    try {
      const ctx = browser.contexts()[0];
      if (!ctx) return false;
      const prefix = `chrome-extension://${appId}/`;
      const sw = (ctx.serviceWorkers() || []).find((s: any) => String(s.url()).startsWith(prefix));
      if (!sw) return false;
      return !!(await sw.evaluate(async () => {
        // 这段代码跑在插件 service worker 里（那里才有 chrome.*）
        const ext = (globalThis as any).chrome;
        await ext.storage.local.set({ rpaManaged: true });
        const s = await ext.storage.local.get('rpaManaged');
        return s && s.rpaManaged;
      }));
    } catch {
      return false;
    }
  }

  /** 外部浏览器断开：清理该浏览器名下的所有页面 */
  private dropByBrowser(kind: BrowserKind, browser: any) {
    if (this.extBrowsers.get(kind) === browser) this.extBrowsers.delete(kind);
    for (const [pid, pe] of this.pages) {
      if (pe.kind === kind && pe.browser === browser) {
        this.pages.delete(pid);
        if (this.activeId === pid) this.activeId = null;
        this.sendToMain('browser:page-closed', { pageId: pid });
      }
    }
  }

  /** 登记一个外部浏览器标签页为受管页面（已登记则返回原 id） */
  private registerExternalPage(kind: BrowserKind, page: any, browser: any): string {
    for (const [pid, pe] of this.pages) if (pe.page === page) return pid;
    const id = `page_${this.nextId++}`;
    const url = page.url();
    this.pages.set(id, { id, kind, page, browser, url, title: url });
    this.activeId = id;
    page.on('close', () => {
      if (this.activeId === id) this.activeId = null;
      this.pages.delete(id);
      this.sendToMain('browser:page-closed', { pageId: id });
    });
    page.on('framenavigated', (frame: any) => {
      try {
        if (page.mainFrame && frame !== page.mainFrame()) return;
      } catch { /* ignore */ }
      const entry = this.pages.get(id);
      if (entry) entry.url = frame.url();
      this.sendToMain('browser:title-changed', { pageId: id, title: entry?.title || frame.url() });
    });
    // 标题需要异步取；拿到后广播一次页面打开事件，让「获取已打开网页」列表信息完整
    Promise.resolve(page.title().catch(() => '')).then((title: string) => {
      const entry = this.pages.get(id);
      if (entry && title) entry.title = title;
      this.sendToMain('browser:page-opened', { pageId: id, url: entry?.url || url, title: entry?.title || url });
    });
    return id;
  }

  /** 当前网页对象（渲染进程按需查询，取代易失的渲染端变量） */
  getActivePage(): { pageId: string; url: string; title: string; kind: string } | null {
    const entry = this.activeId ? this.pages.get(this.activeId) : null;
    if (!entry) return null;
    return { pageId: entry.id, url: entry.url, title: entry.title, kind: entry.kind };
  }

  /** 切换当前网页对象 */
  setActivePage(pageId: string): boolean {
    const entry = this.pages.get(pageId);
    if (!entry) return false;
    this.activeId = pageId;
    if (entry.kind === 'internal') {
      this.startScreenshotStream(pageId);
    } else {
      try { entry.page?.bringToFront?.(); } catch { /* ignore */ }
    }
    this.sendToMain('browser:active-changed', { pageId, url: entry.url, title: entry.title });
    return true;
  }

  /** 把插件拾取来源的标签页匹配成本地网页对象（URL 优先，其次标题） */
  matchPage(info: { url?: string; title?: string }): { pageId: string; url: string; title: string } | null {
    const norm = (s: string) => String(s || '').split('#')[0].split('?')[0].replace(/\/+$/, '').toLowerCase();
    const target = norm(info.url || '');
    const list = Array.from(this.pages.values());
    if (target) {
      const hit = list.find((p) => norm(p.url) === target);
      if (hit) return { pageId: hit.id, url: hit.url, title: hit.title };
    }
    if (info.title) {
      const hit = list.find((p) => p.title && p.title === info.title);
      if (hit) return { pageId: hit.id, url: hit.url, title: hit.title };
    }
    return null;
  }

  /** 已登记的某类浏览器页面（用于「不新开标签页」时复用） */
  private findPageOfKind(kind: 'internal' | BrowserKind, browser?: any): ManagedPage | undefined {
    return Array.from(this.pages.values()).find(p => p.kind === kind && (!browser || p.browser === browser));
  }

  // Open a new browser window (内置窗口 / 系统 Chrome / 系统 Edge)
  async openPage(
    url: string,
    kind: 'internal' | BrowserKind = 'internal',
    opts: { headless?: boolean; timeout?: number; newTab?: boolean; waitUntil?: string; proxy?: string; userDataDir?: string } = {},
  ): Promise<{ pageId: string; title: string; reused?: boolean }> {
    const id = `page_${this.nextId++}`;
    const timeout = (Number(opts.timeout) || 30) * 1000;
    const waitUntil = (opts.waitUntil as any) || 'load';

    if (kind === 'chrome' || kind === 'edge') {
      // 外置真实浏览器：优先复用已接管（CDP/自启动）的实例，否则 Playwright 启动系统 Chrome/Edge
      try {
        const pw = getPlaywright();
        const profileKey = kind;
        const wantedProfile = String(opts.userDataDir || '').trim();
        let browser = this.extBrowsers.get(kind);
        // 同一类型换独立用户目录 = 要另一份登录态：旧实例必须关掉重开，不能混用
        if (browser && wantedProfile && this.extProfile.get(profileKey) !== wantedProfile) {
          this.extProfile.delete(profileKey);
          try { await browser.close(); } catch { /* 已退出 */ }
          browser = undefined;
        }
        if (!browser || !browser.isConnected()) {
          const launchOpts: any = { channel: kind === 'edge' ? 'msedge' : 'chrome', headless: !!opts.headless };
          const proxy = parseProxy(opts.proxy || '');
          if (proxy) launchOpts.proxy = proxy;
          if (wantedProfile) {
            // 独立用户目录：launchPersistentContext 带登录态（cookie/localStorage 落在目录里，下次打开仍是登录状态）
            const ctx = await pw.chromium.launchPersistentContext(wantedProfile, { ...launchOpts, acceptDownloads: true });
            browser = ctx.browser() || ctx;
          } else {
            browser = await pw.chromium.launch(launchOpts);
          }
          this.extProfile.set(profileKey, wantedProfile);
          this.extBrowsers.set(kind, browser);
          // 浏览器断开（用户手关整个浏览器）时清理该类型下所有页面
          browser.on('disconnected', () => this.dropByBrowser(kind, browser));
        } else if (opts.proxy && parseProxy(opts.proxy)) {
          // 已有实例不带新代理：代理只对新启动的浏览器生效，如实告诉用户
          this.sendToMain('browser:proxy-ignored', { kind, reason: '浏览器实例已在运行，代理仅对新启动的浏览器生效' });
        }
        // 不新开标签页：复用该浏览器里已有的受管页面直接导航
        if (opts.newTab === false) {
          const existing = this.findPageOfKind(kind, browser);
          if (existing) {
            await this.navigateTo(existing.id, url, waitUntil);
            return { pageId: existing.id, title: existing.title, reused: true };
          }
        }
        const ctx = browser.contexts()[0] || (await browser.newContext({ acceptDownloads: true }));
        const page = await ctx.newPage();
        await page.goto(url, { waitUntil, timeout }).catch(() => {});
        let title = url;
        try { title = await page.title(); } catch { /* ignore */ }
        this.pages.set(id, { id, kind, page, browser, url, title });
        this.activeId = id;
        page.on('close', () => {
          if (this.activeId === id) this.activeId = null;
          this.pages.delete(id);
          // 该类型浏览器已无页面时关闭浏览器实例
          const remaining = Array.from(this.pages.values()).filter(pe => pe.kind === kind && pe.browser === browser).length;
          if (remaining === 0) {
            this.extBrowsers.get(kind)?.close().catch(() => {});
            this.extBrowsers.delete(kind);
          }
          this.sendToMain('browser:page-closed', { pageId: id });
        });
        this.sendToMain('browser:page-opened', { pageId: id, url, title });
        return { pageId: id, title };
      } catch (err: any) {
        const hint = kind === 'edge' ? '未找到 Edge 浏览器，请确认系统已安装' : '未找到 Chrome 浏览器，请确认已安装';
        throw new Error(`${hint} (${err.message})`);
      }
    }

    // 不新开窗口：复用已有的内置窗口直接导航
    if (opts.newTab === false) {
      const existing = this.findPageOfKind('internal');
      if (existing) {
        await this.navigateTo(existing.id, url, waitUntil);
        return { pageId: existing.id, title: existing.title, reused: true };
      }
    }

    const win = new BrowserWindow({
      width: 1280,
      height: 800,
      show: !opts.headless,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: false,
        // 带代理的内置窗口用独立 session：默认 session 是全应用共享的，
        // 在上面 setProxy 会把编辑器自己的请求也走代理
        ...(parseProxy(opts.proxy || '') ? { partition: `persist:rpa-page-${id}` } : {}),
      },
    });
    const internalProxy = parseProxy(opts.proxy || '');
    if (internalProxy) {
      // 内置窗口只支持不带认证的代理规则（代理账号密码认证仅 Playwright 启动的 Chrome/Edge 支持）
      await win.webContents.session.setProxy({ proxyRules: internalProxy.server }).catch(() => {});
    }

    await Promise.race([
      win.loadURL(url),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`加载超时(${timeout / 1000}s)`)), timeout)),
    ]).catch((err: any) => {
      // 超时不致命：页面可能仍在加载，继续登记为受管页面
      if (!/加载超时/.test(String(err?.message))) throw err;
    });
    if (waitUntil === 'networkidle') await new Promise((r) => setTimeout(r, 800));
    const title = win.getTitle() || url;

    this.pages.set(id, { id, kind: 'internal', window: win, url, title });
    this.activeId = id;

    // Forward page title changes to main window
    win.on('page-title-updated', (_, newTitle) => {
      const page = this.pages.get(id);
      if (page) page.title = newTitle;
      this.sendToMain('browser:title-changed', { pageId: id, title: newTitle });
    });

    win.on('closed', () => {
      if (this.activeId === id) this.activeId = null;
      this.pages.delete(id);
      this.sendToMain('browser:page-closed', { pageId: id });
    });

    // Start sending periodic screenshots
    this.startScreenshotStream(id);

    this.sendToMain('browser:page-opened', { pageId: id, url, title });
    return { pageId: id, title };
  }

  // Navigate an existing page（waitUntil: load / domcontentloaded / networkidle）
  async navigateTo(pageId: string, url: string, waitUntil: 'load' | 'domcontentloaded' | 'networkidle' = 'load'): Promise<void> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== 'internal') {
      await entry.page.goto(url, { waitUntil, timeout: 60000 }).catch(() => {});
      entry.url = url;
      try { entry.title = await entry.page.title(); } catch { /* ignore */ }
      this.activeId = pageId;
      this.sendToMain('browser:title-changed', { pageId, title: entry.title });
      return;
    }
    await entry.window!.loadURL(url);
    entry.url = url;
    if (waitUntil === 'networkidle') {
      await new Promise((r) => setTimeout(r, 800));
    } else if (waitUntil === 'domcontentloaded') {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        const state = await entry.window!.webContents.executeJavaScript('document.readyState').catch(() => 'complete');
        if (state !== 'loading') break;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    this.activeId = pageId;
  }


  /**
   * 解析「所在 iframe」：填 name / URL 的一部分 / iframe 元素的 CSS 选择器都可以。
   * 返回 Playwright Frame（与 Page 同一套 locator/$$/evaluate API），没填就返回 Page 本身。
   * 内置窗口走的是 webContents.executeJavaScript，同源 iframe 已有兜底扫描，这里只管外置浏览器。
   */
  async resolveScope(entry: ManagedPage, frameSel?: string): Promise<any> {
    const page = entry.page;
    const sel = String(frameSel || '').trim();
    if (!sel) return page;
    try {
      const frame = (page.frames() || []).find((f: any) => f !== page.mainFrame()
        && (f.name() === sel || (f.url() && f.url().includes(sel))));
      if (frame) return frame;
    } catch { /* frames() 失败就交给下面的 css 定位 */ }
    const el = await page.locator(toPwSelector(sel, 'css')).first().elementHandle({ timeout: 5000 }).catch(() => null);
    if (el) {
      const cf = await el.contentFrame().catch(() => null);
      if (cf) return cf;
    }
    throw new Error(`未找到 iframe（${sel}）：可填 iframe 的 name、网址的一部分或 CSS 选择器`);
  }

  async click(pageId: string, selector: string, clickType = 'click', selectorType = 'css', index = 1, frameSel?: string): Promise<{ success: boolean; text?: string; matchCount?: number }> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);

    if (entry.kind !== 'internal') {
      // 外置浏览器：Playwright 原生操作（支持 css/xpath/text）；相似元素组用 nth0 换算成 0 起下标
      const page = await this.resolveScope(entry, frameSel);
      const target = page.locator(toPwSelector(selector, selectorType)).nth(nth0(index));
      const text = await target.evaluate((el: any) => (el.textContent || '').trim().substring(0, 100)).catch(() => '');
      const opts = { timeout: 15000 };
      if (clickType === 'dblclick') await target.dblclick(opts);
      else if (clickType === 'rightclick') await target.click({ button: 'right', timeout: 15000 });
      else await target.click(opts);
      this.sendToMain('browser:action', { pageId, action: 'click', selector, result: { success: true } });
      return { success: true, text };
    }
    const win = entry.window!;

    const result = await win.webContents.executeJavaScript(`
      (function() {
        ${FIND_HELPER}
        var nth = ${nth1(index)};
        var el = window.__rpaFind(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}, nth);
        if (!el) return { success: false, error: 'Element not found: ' + ${JSON.stringify(selector)} + (nth > 1 ? '（要第 ' + nth + ' 个，该选择器只匹配 ' + window.__rpaMiss(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}) + ' 个）' : ''), matchCount: window.__rpaMiss(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}) };
        var rect = el.getBoundingClientRect();
        var text = (el.textContent || '').trim().substring(0, 100) || '';
        var ct = ${JSON.stringify(clickType)};
        if (ct === 'click') el.click();
        else if (ct === 'dblclick') el.dispatchEvent(new MouseEvent('dblclick', {bubbles:true}));
        else if (ct === 'rightclick') el.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true}));
        return { success: true, text: text, x: rect.x + rect.width/2, y: rect.y + rect.height/2 };
      })()
    `);

    this.sendToMain('browser:action', { pageId, action: 'click', selector, result });
    return result;
  }

  /** 鼠标悬停（悬停后才会出现下拉菜单/提示的页面必备） */
  async hover(pageId: string, selector: string, selectorType = 'css', index = 1, frameSel?: string): Promise<{ success: boolean; error?: string }> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== 'internal') {
      try {
        const page = await this.resolveScope(entry, frameSel);
        const target = page.locator(toPwSelector(selector, selectorType)).nth(nth0(index));
        await target.hover({ timeout: 15000 });
        this.sendToMain('browser:action', { pageId, action: 'hover', selector, result: { success: true } });
        return { success: true };
      } catch (err: any) {
        return { success: false, error: err.message };
      }
    }
    const result = await entry.window!.webContents.executeJavaScript(`
      (function() {
        ${FIND_HELPER}
        var el = window.__rpaFind(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}, ${nth1(index)});
        if (!el) return { success: false, error: 'Element not found' };
        var rect = el.getBoundingClientRect();
        var opts = { bubbles: true, clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2 };
        el.dispatchEvent(new MouseEvent('mouseover', opts));
        el.dispatchEvent(new MouseEvent('mouseenter', opts));
        el.dispatchEvent(new MouseEvent('mousemove', opts));
        return { success: true };
      })()
    `);
    this.sendToMain('browser:action', { pageId, action: 'hover', selector, result });
    return result;
  }

  /** 拖拽：把源元素拖到目标元素位置（Playwright 内置拖拽，内部窗口用鼠标事件模拟） */
  async drag(pageId: string, source: string, target: string, selectorType = 'css', sourceIndex = 1, targetIndex = 1, frameSel?: string): Promise<{ success: boolean; error?: string }> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== 'internal') {
      try {
        // 相似元素组：源/目标都能按序号取（列表内排序、拖到第 n 个容器）
        const page = await this.resolveScope(entry, frameSel);
        const from = page.locator(toPwSelector(source, selectorType)).nth(nth0(sourceIndex));
        const to = page.locator(toPwSelector(target, selectorType)).nth(nth0(targetIndex));
        await from.dragTo(to, { timeout: 20000 });
        this.sendToMain('browser:action', { pageId, action: 'drag', selector: source, result: { success: true } });
        return { success: true };
      } catch (err: any) {
        return { success: false, error: err.message };
      }
    }
    const result = await entry.window!.webContents.executeJavaScript(`
      (function() {
        ${FIND_HELPER}
        var from = window.__rpaFind(${JSON.stringify(source)}, ${JSON.stringify(selectorType)}, ${nth1(sourceIndex)});
        var to = window.__rpaFind(${JSON.stringify(target)}, ${JSON.stringify(selectorType)}, ${nth1(targetIndex)});
        if (!from || !to) return { success: false, error: 'Element not found' };
        var r1 = from.getBoundingClientRect(); var r2 = to.getBoundingClientRect();
        var mk = function(type, x, y, el) {
          return new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: new DataTransfer() });
        };
        var x1 = r1.x + r1.width / 2, y1 = r1.y + r1.height / 2;
        var x2 = r2.x + r2.width / 2, y2 = r2.y + r2.height / 2;
        from.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: x1, clientY: y1 }));
        from.dispatchEvent(mk('dragstart', x1, y1, from));
        from.dispatchEvent(mk('drag', x1, y1, from));
        to.dispatchEvent(mk('dragenter', x2, y2, to));
        to.dispatchEvent(mk('dragover', x2, y2, to));
        to.dispatchEvent(mk('drop', x2, y2, to));
        from.dispatchEvent(mk('dragend', x2, y2, from));
        from.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x2, clientY: y2 }));
        return { success: true };
      })()
    `);
    this.sendToMain('browser:action', { pageId, action: 'drag', selector: source, result });
    return result;
  }

  /**
   * 上传文件：给 <input type=file> 设置本地文件。
   * CDP 接管的真实浏览器也能用（Chrome DevTools Protocol 的 DOM.setFileInputFiles）。
   */
  async uploadFile(pageId: string, selector: string, filePaths: string, selectorType = 'css', index = 1, frameSel?: string): Promise<{ success: boolean; count: number; error?: string }> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    const files = String(filePaths || '').split(/[;\n]/).map((f) => f.trim()).filter(Boolean);
    if (!files.length) return { success: false, count: 0, error: '未提供文件路径' };
    if (entry.kind !== 'internal') {
      try {
        // 相似元素组：列表里第 n 个文件框
        const page = await this.resolveScope(entry, frameSel);
        const loc = page.locator(toPwSelector(selector, selectorType));
        await loc.nth(nth0(index)).setInputFiles(files, { timeout: 20000 });
        this.sendToMain('browser:action', { pageId, action: 'upload', selector, result: { success: true } });
        return { success: true, count: files.length };
      } catch (err: any) {
        return { success: false, count: 0, error: err.message };
      }
    }
    return { success: false, count: 0, error: '内置浏览器窗口不支持文件上传，请用 Chrome/Edge 网页对象' };
  }

  /**
   * 处理网页弹窗（alert / confirm / prompt）。
   * 从此刻起拦截「下一个」弹窗：确定或取消（可填 prompt 的输入文本）。
   * 返回 handled=false 表示在超时内没有出现弹窗（不算失败）。
   */
  async handleDialog(pageId: string, action: 'accept' | 'dismiss' = 'accept', promptText = '', timeout = 5000): Promise<{ handled: boolean; message?: string; error?: string }> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind === 'internal') {
      return { handled: false, error: '内置浏览器窗口不支持网页弹窗拦截，请用 Chrome/Edge 网页对象' };
    }
    const page = entry.page;
    return await new Promise((resolve) => {
      let done = false;
      const finish = (res: { handled: boolean; message?: string; error?: string }) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        page.off?.('dialog', onDialog);
        resolve(res);
      };
      const onDialog = async (dialog: any) => {
        const message = dialog.message?.() ?? dialog.message ?? '';
        try {
          if (action === 'dismiss') await dialog.dismiss();
          else await dialog.accept(promptText === undefined ? '' : String(promptText));
          this.sendToMain('browser:action', { pageId, action: 'dialog', selector: '', result: { success: true } });
          finish({ handled: true, message });
        } catch (err: any) {
          finish({ handled: false, message, error: err.message });
        }
      };
      const timer = setTimeout(() => finish({ handled: false }), Math.max(500, timeout));
      try { page.on('dialog', onDialog); } catch (err: any) { finish({ handled: false, error: err.message }); }
    });
  }

  /** 等待页面加载到指定状态（load / domcontentloaded / networkidle） */
  async waitForLoad(pageId: string, state: 'load' | 'domcontentloaded' | 'networkidle' = 'load', timeout = 30000): Promise<{ success: boolean; state: string; error?: string }> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    const useState = ['load', 'domcontentloaded', 'networkidle'].includes(String(state)) ? state : 'load';
    if (entry.kind !== 'internal') {
      try {
        await entry.page.waitForLoadState(useState, { timeout });
        return { success: true, state: useState };
      } catch (err: any) {
        return { success: false, state: useState, error: err.message };
      }
    }
    try {
      await entry.window!.webContents.executeJavaScript('document.readyState');
      return { success: true, state: useState };
    } catch (err: any) {
      return { success: false, state: useState, error: err.message };
    }
  }

  // Type text into an input field
  async type(pageId: string, selector: string, text: string, delay = 50, selectorType = 'css', clearFirst = true, index = 1, frameSel?: string): Promise<{ success: boolean; error?: string }> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);

    if (entry.kind !== 'internal') {
      // 外置浏览器：默认 Playwright fill（自动清空），不清空时逐字输入以保留已有内容
      const page = await this.resolveScope(entry, frameSel);
      const sel = toPwSelector(selector, selectorType);
      const target = page.locator(sel).nth(nth0(index));
      try {
        if (clearFirst === false) {
          await target.focus().catch(() => {});
          await target.type(String(text ?? ''), { delay: Number(delay) || 0, timeout: 15000 });
        } else {
          await target.fill(String(text ?? ''), { timeout: 15000 });
        }
        this.sendToMain('browser:action', { pageId, action: 'type', selector, result: { success: true } });
        return { success: true };
      } catch (err: any) {
        this.sendToMain('browser:action', { pageId, action: 'type', selector, result: { success: false } });
        return { success: false, error: err.message };
      }
    }
    const win = entry.window!;

    const result = await win.webContents.executeJavaScript(buildTypeScript(selector, selectorType, String(text ?? ''), clearFirst !== false, index));

    this.sendToMain('browser:action', { pageId, action: 'type', selector, result });
    return result;
  }

  /**
   * 选择下拉框：按值 / 文本 / 下标选中一个 <select> 的选项。
   * index = 相似元素组里第几个下拉框（1 起）；元素查找与其它浏览器组件共用同一份 __rpaFind / locator，
   * 所以「取第几个」对下拉框的作用和其它组件完全一致。
   */
  async selectOption(
    pageId: string,
    selector: string,
    selectBy: 'value' | 'text' | 'index' = 'value',
    value = '',
    selectorType = 'css',
    index = 1,
    frameSel?: string,
  ): Promise<{ success: boolean; selectedText?: string; error?: string }> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    const mode: 'value' | 'text' | 'index' = selectBy === 'text' || selectBy === 'index' ? selectBy : 'value';
    const nth = nth1(index);

    if (entry.kind !== 'internal') {
      const page = await this.resolveScope(entry, frameSel);
      const loc = page.locator(toPwSelector(selector, selectorType)).nth(nth0(nth));
      try {
        if (mode === 'index') {
          const n = Math.max(0, Math.floor(Number(value)) || 0);
          const opts = loc.locator('option');
          const count = await opts.count();
          if (n >= count) return { success: false, error: `下标超出范围：第 ${n} 个（该下拉框只有 ${count} 个选项）` };
          const selectedText = String((await opts.nth(n).textContent()) || '').trim();
          await loc.selectOption({ index: n }, { timeout: 15000 });
          this.sendToMain('browser:action', { pageId, action: 'select', selector, result: { success: true } });
          return { success: true, selectedText };
        }
        try {
          if (mode === 'text') await loc.selectOption({ label: value }, { timeout: 15000 });
          else await loc.selectOption({ value }, { timeout: 15000 });
        } catch (err: any) {
          const count = await loc.locator('option').count().catch(() => 0);
          return { success: false, error: `没找到选项「${value}」（${mode === 'text' ? '按文本' : '按值'}，该下拉框有 ${count} 个选项）` };
        }
        const selectedText = await loc.evaluate((el: any) => (el.options[el.selectedIndex] ? (el.options[el.selectedIndex].textContent || '').trim() : '')).catch(() => '');
        this.sendToMain('browser:action', { pageId, action: 'select', selector, result: { success: true } });
        return { success: true, selectedText };
      } catch (err: any) {
        return { success: false, error: err.message };
      }
    }

    const result = await entry.window!.webContents.executeJavaScript(`
      (function() {
        ${FIND_HELPER}
        var el = window.__rpaFind(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}, ${nth});
        if (!el) return { success: false, error: '未找到元素' + (${nth} > 1 ? '（要第 ${nth} 个，该选择器只匹配 ' + window.__rpaMiss(${JSON.stringify(selector)}, ${JSON.stringify(selectorType)}) + ' 个）' : ':' + ${JSON.stringify(selector)}) };
        if (el.tagName !== 'SELECT') return { success: false, error: '这个元素不是下拉框（' + el.tagName + '）：' + ${JSON.stringify(selector)} };
        var mode = ${JSON.stringify(mode)};
        var val = ${JSON.stringify(value)};
        if (mode === 'index') {
          var i = parseInt(val, 10) || 0;
          if (!el.options[i]) return { success: false, error: '下标超出范围：第 ' + i + ' 个（该下拉框只有 ' + el.options.length + ' 个选项）' };
          el.selectedIndex = i;
        } else {
          var opt = null;
          for (var k = 0; k < el.options.length; k++) {
            var o = el.options[k];
            if ((mode === 'text' ? (o.textContent || '').trim() : o.value) === val) { opt = o; break; }
          }
          if (!opt) return { success: false, error: '没找到选项「' + val + '」（' + (mode === 'text' ? '按文本' : '按值') + '，该下拉框有 ' + el.options.length + ' 个选项）' };
          el.value = opt.value;
        }
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { success: true, selectedText: el.options[el.selectedIndex] ? (el.options[el.selectedIndex].textContent || '').trim() : '' };
      })()
    `);
    this.sendToMain('browser:action', { pageId, action: 'select', selector, result });
    return result;
  }

  // Extract data from page
  async extract(pageId: string, selector: string, attribute = 'text', selectorType = 'css', extractAll = false, index = 1, frameSel?: string): Promise<{ success: boolean; data: any; error?: string; matchCount?: number }> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);

    if (entry.kind !== 'internal') {
      const page = await this.resolveScope(entry, frameSel);
      const sel = toPwSelector(selector, selectorType);
      try {
        if (attribute === 'links') {
          const links = await page.$$eval('a[href]', (as: any[]) => as.map((a: any) => ({ text: (a.textContent || '').trim(), href: a.getAttribute('href') })));
          return { success: true, data: links };
        }
        if (extractAll) {
          const list = await page.$$eval(sel, (els: any[], attr: string) => els.map((e: any) => (
            attr === 'html' ? e.innerHTML
              : attr === 'text' ? (e.textContent || '').trim()
                : attr === 'value' ? e.value
                  : e.getAttribute(attr)
          )), attribute);
          return { success: true, data: list };
        }
        // 相似元素组：按序号只取其中一个
        const el = await page.locator(sel).nth(nth0(index)).elementHandle();
        if (!el) return { success: false, data: null, matchCount: await page.locator(sel).count() };
        let data: any;
        if (attribute === 'text') data = (await el.textContent() || '').trim();
        else if (attribute === 'html') data = await el.innerHTML();
        else if (attribute === 'value') data = await (el as any).inputValue().catch(() => el.getAttribute('value'));
        else if (attribute === 'all') {
          data = await page.$$eval(sel, (es: any[]) => es.map((e: any) => ({ text: (e.textContent || '').trim().substring(0, 200), tag: e.tagName, class: e.className })));
        }
        else data = await el.getAttribute(attribute);
        return { success: true, data };
      } catch (err: any) {
        return { success: false, data: null, error: err.message };
      }
    }
    const win = entry.window!;

    const result = await win.webContents.executeJavaScript(buildExtractScript(selector, selectorType, attribute, extractAll, index));

    this.sendToMain('browser:action', { pageId, action: 'extract', selector, result });
    return result;
  }


  // Execute JavaScript in the page context
  async executeJs(pageId: string, code: string): Promise<{ success: boolean; result: any; error?: string }> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);

    try {
      if (entry.kind !== 'internal') {
        const result = await entry.page.evaluate(code);
        return { success: true, result };
      }
      const result = await entry.window!.webContents.executeJavaScript(code);
      return { success: true, result };
    } catch (err: any) {
      return { success: false, result: null, error: err.message };
    }
  }

  async screenshot(pageId: string, opts: { fullPage?: boolean; selector?: string; index?: number } = {}): Promise<{ success: boolean; dataUrl?: string; error?: string }> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);

    try {
      if (entry.kind !== 'internal') {
        const page = entry.page;
        const loc = opts.selector ? page.locator(toPwSelector(opts.selector, 'css')) : null;
        const buf = loc
          ? await loc.nth(nth0(opts.index)).screenshot({ timeout: 15000 })
          : await page.screenshot({ fullPage: !!opts.fullPage });
        return { success: true, dataUrl: `data:image/png;base64,${buf.toString('base64')}` };
      }
      const win = entry.window!;
      // 截取指定元素：先取元素矩形，再按矩形截（相似元素组按序号取）
      if (opts.selector) {
        const rect = await win.webContents.executeJavaScript(buildElementRectScript(String(opts.selector), nth1(opts.index)));
        if (!rect) return { success: false, error: '未找到要截取的元素' };
        const image = await win.webContents.capturePage(rect);
        return { success: true, dataUrl: `data:image/png;base64,${image.toPNG().toString('base64')}` };
      }
      // 整页截图：内置窗口默认只截可见区域，fullPage 时走 CDP captureBeyondViewport
      if (opts.fullPage) {
        try {
          const dbg = win.webContents.debugger;
          if (!dbg.isAttached()) dbg.attach('1.3');
          const metrics = await dbg.sendCommand('Page.getLayoutMetrics');
          const size = metrics?.contentSize || metrics?.cssContentSize;
          const res = await dbg.sendCommand('Page.captureScreenshot', {
            format: 'png',
            captureBeyondViewport: true,
            clip: { x: 0, y: 0, width: Math.ceil(size?.width || 1280), height: Math.ceil(size?.height || 800), scale: 1 },
          });
          if (res?.data) return { success: true, dataUrl: `data:image/png;base64,${res.data}` };
        } catch { /* 回退到可见区域截图 */ }
      }
      const image = await win.webContents.capturePage();
      const dataUrl = `data:image/png;base64,${image.toPNG().toString('base64')}`;
      return { success: true, dataUrl };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  // 等待元素状态（waitType: visible 可见 / attached 存在（含隐藏） / hidden 消失（不可见，可能还在 DOM） / detached 不存在（已从 DOM 移除））
  async waitForElement(pageId: string, selector: string, timeout = 10000, selectorType = 'css', waitType: 'visible' | 'attached' | 'hidden' | 'detached' = 'visible', index = 1, frameSel?: string): Promise<{ found: boolean }> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);

    if (entry.kind !== 'internal') {
      try {
        const state = waitType === 'attached' ? 'attached'
          : waitType === 'hidden' ? 'hidden'
            : waitType === 'detached' ? 'detached'
              : 'visible';
        const page = await this.resolveScope(entry, frameSel);
        const loc = page.locator(toPwSelector(selector, selectorType));
        await loc.nth(nth0(index)).waitFor({ timeout, state });
        return { found: true };
      } catch {
        return { found: false };
      }
    }
    const win = entry.window!;
    const startTime = Date.now();
    while (Date.now() - startTime < timeout) {
      const state = await win.webContents.executeJavaScript(buildWaitStateScript(selector, selectorType, nth1(index)));
      const want = waitType;
      const ok = want === 'attached' ? state.exists
        : want === 'detached' ? !state.exists
          : want === 'hidden' ? !state.visible
            : (state.exists && state.visible);
      if (ok) return { found: true };
      await new Promise(r => setTimeout(r, 300));
    }
    return { found: false };
  }

  /**
   * 单次即时查元素状态（不等）：存在 / 可见。
   * 「判断元素是否存在」要用它 —— 等待接口在超时为 0 时不会真正查一次，
   * 靠等待拿“现在不存在”的结论并不可靠（真机上会误判成“条件不成立”）。
   */
  async elementState(pageId: string, selector: string, selectorType = 'css', index = 1, frameSel?: string): Promise<{ exists: boolean; visible: boolean; error?: string }> {
    const entry = this.pages.get(pageId);
    if (!entry) return { exists: false, visible: false, error: `这个网页对象已经不存在了（${pageId}）：可能标签页已关闭，请重新选一个页面` };

    if (entry.kind !== 'internal') {
      try {
        const page = await this.resolveScope(entry, frameSel);
        const loc = page.locator(toPwSelector(selector, selectorType)).nth(nth0(index));
        const count = await loc.count();
        if (!count) return { exists: false, visible: false };
        const visible = await loc.isVisible().catch(() => false);
        return { exists: true, visible };
      } catch (err: any) {
        return { exists: false, visible: false, error: err.message };
      }
    }
    try {
      const win = entry.window!;
      const state = await win.webContents.executeJavaScript(buildWaitStateScript(selector, selectorType, nth1(index)));
      return { exists: !!state?.exists, visible: !!state?.visible };
    } catch (err: any) {
      return { exists: false, visible: false, error: err.message };
    }
  }

  // Start element picking: inject picker into the page, resolve on click / Esc / timeout
  async startPick(pageId: string): Promise<{ success: boolean; cancelled?: boolean; element?: any; error?: string }> {
    const entry = this.pages.get(pageId);
    // 不要抛异常（渲染端会把它当成未知错误）：页面没了就明确说页面没了
    if (!entry) return { success: false, error: `这个网页对象已经不存在了（${pageId}）：可能标签页已关闭，请重新选一个页面` };

    // Bring the target window to front so the user can click it
    try {
      if (entry.kind === 'internal') { entry.window!.show(); entry.window!.focus(); }
      else await entry.page.bringToFront();
    } catch { /* ignore */ }

    try {
      // 注入智能定位器（单一源码经 toString 序列化）+ 拾取器
      const script = buildPickInjectionScript();
      const result = entry.kind === 'internal'
        ? await entry.window!.webContents.executeJavaScript(script)
        : await entry.page.evaluate(script);
      if (!result) return { success: false, cancelled: true };
      return { success: true, element: result };
    } catch (err: any) {
      // 注入失败（页面已跳转/渲染进程没了/脚本被拦）：带上真实原因，让界面能说清楚
      return { success: false, cancelled: false, error: err.message };
    }
  }

  // Scroll the page
  async scroll(pageId: string, direction: 'up' | 'down' | 'left' | 'right', amount = 3): Promise<{ success: boolean }> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);

    if (entry.kind !== 'internal') {
      const dx = direction === 'right' ? 300 * amount : direction === 'left' ? -300 * amount : 0;
      const dy = direction === 'down' ? 300 * amount : direction === 'up' ? -300 * amount : 0;
      await entry.page.mouse.wheel(dx, dy);
      return { success: true };
    }
    const win = entry.window!;
    await win.webContents.executeJavaScript(`
      (function() {
        const dx = '${direction}' === 'right' ? 300 * ${amount} : '${direction}' === 'left' ? -300 * ${amount} : 0;
        const dy = '${direction}' === 'down' ? 300 * ${amount} : '${direction}' === 'up' ? -300 * ${amount} : 0;
        window.scrollBy(dx, dy);
      })()
    `);

    return { success: true };
  }

  /**
   * 下载文件（外置浏览器）：先挂好「下一个 download 事件」的监听，再点触发下载的元素，
   * 等下载完成并把文件保存到 savePath。内置窗口不支持（Electron 下载走的是另一套保存对话框）。
   * action 留空 = 只等下载出现（下载已由上一步触发）；「点击并下载」= 先点再等。
   */
  async downloadFile(
    pageId: string,
    opts: { triggerSelector?: string; triggerSelectorType?: string; triggerIndex?: number; frameSel?: string; savePath: string; timeoutSec?: number },
  ): Promise<{ success: boolean; fileName?: string; path?: string; error?: string }> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind === 'internal') {
      return { success: false, error: '内置浏览器窗口不支持下载保存，请用 Chrome/Edge 网页对象' };
    }
    if (!opts?.savePath) return { success: false, error: '缺少保存路径' };
    const fs = await import('node:fs');
    const path = await import('node:path');
    const page = entry.page;
    const timeoutMs = (Math.max(1, Number(opts.timeoutSec) || 120)) * 1000;

    const waitDownload = (async () => {
      const dl = await page.waitForEvent('download', { timeout: timeoutMs });
      const suggested = dl.suggestedFilename?.() || 'download.bin';
      // savePath 以分隔符结尾 = 当目录用（自动拼接网站建议的文件名）；否则视为完整文件路径
      const isDir = String(opts.savePath).endsWith(path.sep) || String(opts.savePath).endsWith('/') || String(opts.savePath).endsWith('\\');
      const out = isDir ? path.resolve(opts.savePath, suggested) : path.resolve(opts.savePath);
      await fs.promises.mkdir(path.dirname(out), { recursive: true });
      await dl.saveAs(out);
      return { fileName: suggested, path: out };
    })();

    // 先触发点击（如果有）：点击发出后下载事件才出现，两个 Promise 并行等待
    if (opts.triggerSelector) {
      const scope = await this.resolveScope(entry, opts.frameSel);
      const target = scope.locator(toPwSelector(opts.triggerSelector, opts.triggerSelectorType || 'css')).nth(nth0(opts.triggerIndex));
      await target.click({ timeout: 15000 }).catch((err: any) => {
        // 点击失败不直接判死：有的页面下载由跳转触发，点击超时但下载已在路上
        this.sendToMain('browser:action', { pageId, action: 'download-click', selector: opts.triggerSelector, result: { success: false, error: err.message } });
      });
    }

    try {
      const r = await waitDownload;
      this.sendToMain('browser:action', { pageId, action: 'download', selector: opts.triggerSelector || '', result: { success: true } });
      return { success: true, fileName: r.fileName, path: r.path };
    } catch (err: any) {
      const msg = /Timeout/i.test(String(err?.message))
        ? `等待下载超时（${timeoutMs / 1000}s）：确认页面真的触发了文件下载，或加大超时时间`
        : err.message;
      return { success: false, error: msg };
    }
  }

  // Get page HTML
  async getHtml(pageId: string): Promise<string> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== 'internal') return await entry.page.content();
    return await entry.window!.webContents.executeJavaScript('document.documentElement.outerHTML');
  }

  // Get all links on page
  async getLinks(pageId: string): Promise<{ text: string; href: string }[]> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== 'internal') {
      return await entry.page.$$eval('a[href]', (as: any[]) => as.map((a: any) => ({
        text: (a.textContent || '').trim().substring(0, 100) || '',
        href: a.getAttribute('href') || '',
      })));
    }
    return await entry.window!.webContents.executeJavaScript(`
      [...document.querySelectorAll('a[href]')].map(a => ({
        text: a.textContent?.trim()?.substring(0, 100) || '',
        href: a.getAttribute('href') || '',
      }))
    `);
  }

  async getFormFields(pageId: string): Promise<{ selector: string; type: string; name: string; placeholder: string; value: string }[]> {
    const entry = this.pages.get(pageId);
    if (!entry) throw new Error(`Page ${pageId} not found`);
    if (entry.kind !== 'internal') {
      return await entry.page.$$eval('input, textarea, select', (els: any[]) => els.map((el: any) => ({
        selector: el.id ? '#' + el.id : el.name ? '[name="' + el.name + '"]' : el.tagName.toLowerCase(),
        type: el.type || el.tagName.toLowerCase(),
        name: el.name || '',
        placeholder: el.placeholder || '',
        value: el.value || '',
      })));
    }
    return await entry.window!.webContents.executeJavaScript(`
      [...document.querySelectorAll('input, textarea, select')].map(el => ({
        selector: el.id ? '#' + el.id : el.name ? '[name="' + el.name + '"]' : el.tagName.toLowerCase(),
        type: el.type || el.tagName.toLowerCase(),
        name: el.name || '',
        placeholder: el.placeholder || '',
        value: el.value || '',
      }))
    `);
  }

  // Close a page
  closePage(pageId: string): void {
    const entry = this.pages.get(pageId);
    if (entry) {
      if (this.activeId === pageId) this.activeId = null;
      if (entry.kind === 'internal') entry.window!.close();
      else entry.page?.close().catch(() => {}); // page 'close' 事件负责清理；最后一个页面关闭时自动关闭浏览器实例
      this.pages.delete(pageId);
    }
  }

  // Close all pages
  closeAll(): void {
    this.activeId = null;
    for (const [, entry] of this.pages) {
      if (entry.kind === 'internal') entry.window?.close();
    }
    for (const [, b] of this.extBrowsers) {
      b?.close().catch(() => {});
    }
    this.extBrowsers.clear();
    this.pages.clear();
    if (this.screenshotInterval) {
      clearInterval(this.screenshotInterval);
      this.screenshotInterval = null;
    }
  }

  getPages(): { id: string; url: string; title: string; kind: string; active: boolean }[] {
    const list = Array.from(this.pages.values()).map(p => ({
      id: p.id, url: p.url, title: p.title, kind: p.kind, active: p.id === this.activeId,
    }));
    return list.sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0));
  }

  // Send message to main renderer window
  private sendToMain(channel: string, data: any) {
    if (this.mainWin && !this.mainWin.isDestroyed()) {
      this.mainWin.webContents.send(channel, data);
    }
  }

  // Start periodic screenshot streaming to main window
  private startScreenshotStream(pageId: string) {
    // Clear existing interval
    if (this.screenshotInterval) {
      clearInterval(this.screenshotInterval);
    }

    this.screenshotInterval = setInterval(async () => {
      const page = this.pages.get(pageId);
      if (!page || page.kind !== 'internal' || !page.window || page.window.isDestroyed()) {
        if (this.screenshotInterval) clearInterval(this.screenshotInterval);
        return;
      }
      try {
        const image = await page.window!.webContents.capturePage();
        const dataUrl = `data:image/jpeg;base64,${image.toJPEG(60).toString('base64')}`;
        this.sendToMain('browser:screenshot', { pageId, dataUrl, title: page.title, url: page.url });
      } catch {
        // Ignore capture errors
      }
    }, 1000); // Screenshot every second
  }
}

export const browserManager = new BrowserManager();

// Register all IPC handlers
export function registerBrowserIPC(mainWindow: BrowserWindow) {
  browserManager.setMainWindow(mainWindow);

  ipcMain.handle('browser:open', async (_, url: string, kind?: 'internal' | BrowserKind, opts?: any) => {
    return browserManager.openPage(url, kind || 'internal', opts || {});
  });

  ipcMain.handle('browser:navigate', async (_, pageId: string, url: string, waitUntil?: string) => {
    return browserManager.navigateTo(pageId, url, (waitUntil as any) || 'load');
  });

  // index：相似元素组取第几个（1 起，0/省略 = 第 1 个）；frameSel：所在 iframe（name/网址片段/CSS）
  ipcMain.handle('browser:click', async (_, pageId: string, selector: string, clickType?: string, selectorType?: string, index?: number, frameSel?: string) => {
    return browserManager.click(pageId, selector, clickType, selectorType, nth1(index), frameSel);
  });

  ipcMain.handle('browser:type', async (_, pageId: string, selector: string, text: string, delay?: number, selectorType?: string, clearFirst?: boolean, index?: number, frameSel?: string) => {
    return browserManager.type(pageId, selector, text, delay, selectorType, clearFirst, nth1(index), frameSel);
  });

  ipcMain.handle('browser:extract', async (_, pageId: string, selector: string, attribute?: string, selectorType?: string, extractAll?: boolean, index?: number, frameSel?: string) => {
    return browserManager.extract(pageId, selector, attribute, selectorType, extractAll, nth1(index), frameSel);
  });

  ipcMain.handle('browser:selectOption', async (_, pageId: string, selector: string, selectBy?: string, value?: string, selectorType?: string, index?: number, frameSel?: string) => {
    return browserManager.selectOption(pageId, selector, (selectBy as any) || 'value', String(value ?? ''), selectorType, nth1(index), frameSel);
  });

  ipcMain.handle('browser:executeJs', async (_, pageId: string, code: string) => {
    return browserManager.executeJs(pageId, code);
  });

  ipcMain.handle('browser:screenshot', async (_, pageId: string, opts?: any) => {
    return browserManager.screenshot(pageId, opts || {});
  });

  ipcMain.handle('browser:waitForElement', async (_, pageId: string, selector: string, timeout?: number, selectorType?: string, waitType?: string, index?: number, frameSel?: string) => {
    return browserManager.waitForElement(pageId, selector, timeout, selectorType, (waitType as any) || 'visible', nth1(index), frameSel);
  });

  ipcMain.handle('browser:elementState', async (_, pageId: string, selector: string, selectorType?: string, index?: number, frameSel?: string) => {
    return browserManager.elementState(pageId, selector, selectorType || 'css', nth1(index), frameSel);
  });

  ipcMain.handle('browser:hover', async (_, pageId: string, selector: string, selectorType?: string, index?: number, frameSel?: string) => {
    return browserManager.hover(pageId, selector, selectorType, nth1(index), frameSel);
  });

  ipcMain.handle('browser:drag', async (_, pageId: string, source: string, target: string, selectorType?: string, sourceIndex?: number, targetIndex?: number, frameSel?: string) => {
    return browserManager.drag(pageId, source, target, selectorType, nth1(sourceIndex), nth1(targetIndex), frameSel);
  });

  ipcMain.handle('browser:upload', async (_, pageId: string, selector: string, filePaths: string, selectorType?: string, index?: number, frameSel?: string) => {
    return browserManager.uploadFile(pageId, selector, filePaths, selectorType, nth1(index), frameSel);
  });

  ipcMain.handle('browser:download', async (_, pageId: string, opts: any) => {
    return browserManager.downloadFile(pageId, opts || {});
  });

  ipcMain.handle('browser:handleDialog', async (_, pageId: string, action?: string, promptText?: string, timeout?: number) => {
    return browserManager.handleDialog(pageId, (action as any) === 'dismiss' ? 'dismiss' : 'accept', promptText, timeout);
  });

  ipcMain.handle('browser:waitForLoad', async (_, pageId: string, state?: string, timeout?: number) => {
    return browserManager.waitForLoad(pageId, (state as any) || 'load', timeout);
  });

  ipcMain.handle('browser:startPick', async (_, pageId: string) => {
    return browserManager.startPick(pageId);
  });

  ipcMain.handle('browser:scroll', async (_, pageId: string, direction: string, amount?: number) => {
    return browserManager.scroll(pageId, direction as any, amount);
  });

  ipcMain.handle('browser:getHtml', async (_, pageId: string) => {
    return browserManager.getHtml(pageId);
  });

  ipcMain.handle('browser:getLinks', async (_, pageId: string) => {
    return browserManager.getLinks(pageId);
  });

  ipcMain.handle('browser:getFormFields', async (_, pageId: string) => {
    return browserManager.getFormFields(pageId);
  });

  ipcMain.handle('browser:close', async (_, pageId: string) => {
    browserManager.closePage(pageId);
  });

  ipcMain.handle('browser:closeAll', async () => {
    browserManager.closeAll();
  });

  ipcMain.handle('browser:getPages', async () => {
    return browserManager.getPages();
  });

  ipcMain.handle('browser:setActive', async (_, pageId: string) => {
    browserManager.setActivePage(pageId);
  });

  ipcMain.handle('browser:getActivePage', async () => {
    return browserManager.getActivePage();
  });

  ipcMain.handle('browser:attachCdp', async (_, kind: BrowserKind, port: number) => {
    return browserManager.attachCdp(kind, port);
  });
}
