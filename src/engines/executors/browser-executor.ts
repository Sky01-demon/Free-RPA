import { ExecutionContext } from './activity-router';
import { ELEMENT_PROPS, applyElementRefs, elementIndexKey, resolveElementIndex, resolvePageRef } from '../element-ref';
import { ElementObject, PageObject } from '../../types';
import { getActivityByType } from '../../activities';

type RegisterFn = (type: string, fn: (ctx: ExecutionContext) => Promise<any>) => void;

/** 网页对象来源：节点显式绑定 / 本次流程获取 / 主进程的当前网页对象 */
type PageSource = 'bound' | 'run' | 'active';

interface PageTarget {
  pageId: string;
  source: PageSource;
  /** 日志里的说法（让用户看清这次用的是哪个网页对象） */
  label: string;
  title?: string;
  /** 指定的页面在浏览器里已经不存在（标签页被关/换了流程） */
  missing?: boolean;
}

/**
 * 一个节点的页面解析结果缓存（日志与执行共用，只查一次主进程）。
 * 键是本次执行解析后的 config 对象，执行完即成为垃圾，不会跨节点串味。
 */
const pageTargetCache = new WeakMap<object, PageTarget | null>();

/**
 * 网页对象解析（按优先级）——影刀式「网页对象一路传下去」：
 *  1. 节点显式绑定的页面（「页面」字段选了 {{网页变量}} 或写了页面 ID）
 *  2. **本次流程**获取到的网页对象（获取网页对象 / 打开网页 / 获取已打开网页 产出）
 *  3. 桌面版主进程的「当前网页对象」（工具栏拾取、插件拾取、手工切换标签页）
 *
 * 老实现把 2 和 3 的顺序倒过来，而且 2 是模块级变量、跨次执行不重置：
 * 「获取网页对象」刚拿到的对象经常被别的页顶掉，用户看到的就是「网页对象没能传递」。
 */
async function resolvePageTarget(ctx: any): Promise<PageTarget | null> {
  const browser = getBrowser();
  let pageId = resolvePageRef(ctx.config?.pageId).pageId || '';
  let source: PageSource = 'bound';
  if (!pageId) {
    const runPage = ctx.getPageObject?.();
    pageId = runPage?.pageId ? String(runPage.pageId) : '';
    source = 'run';
  }
  if (!pageId && browser?.getActivePage) {
    try {
      const active = await browser.getActivePage();
      if (active?.pageId) { pageId = String(active.pageId); source = 'active'; }
    } catch { /* 主进程不可用：当作没有当前网页对象 */ }
  }
  if (!pageId) return null;

  const label = source === 'bound' ? '节点绑定的网页对象'
    : source === 'run' ? '本次流程获取的网页对象'
      : '当前网页对象';

  // 指定（绑定/本次获取）的页面核对一次是否还在：不在就明说，绝不默默操作另一个页面
  if (source !== 'active' && typeof browser?.getPages === 'function') {
    try {
      const pages: any[] = (await browser.getPages()) || [];
      const hit = pages.find((p: any) => p.id === pageId);
      if (!hit) return { pageId, source, label, missing: true };
      return { pageId, source, label, title: hit.title };
    } catch { /* 查不到列表（旧主进程）：照原样用，由主进程报错 */ }
  }
  return { pageId, source, label };
}

/** 解析网页对象 → pageId（同一节点复用包装器算好的结果，不重复问主进程） */
async function resolvePageId(ctx: any): Promise<string | null> {
  const config: any = ctx.config;
  if (config && typeof config === 'object' && pageTargetCache.has(config)) {
    return pageTargetCache.get(config)?.pageId ?? null;
  }
  return (await resolvePageTarget(ctx))?.pageId ?? null;
}

// Helper: get browser API（没有 window 的环境要能如实降级，不能抛 TypeError）
function getBrowser() {
  return typeof window === 'undefined' ? undefined : (window as any).electronAPI?.browser;
}

export function registerBrowserExecutors(register: RegisterFn) {
  /**
   * 所有浏览器组件的统一入口：执行前把「元素对象引用 / {{元素变量}} / {{网页变量}}」
   * 解析成真实选择器与 pageId（解析规则只有 element-ref 一处），
   * 各组件照旧读 ctx.config.selector / ctx.config.pageId。
   */
  const reg: RegisterFn = (type, fn) => register(type, async (ctx) => {
    const declared = (getActivityByType(type)?.properties || []).map(p => p.name);
    const { config, notices, warnings } = applyElementRefs(ctx.config || {}, ctx.elements);
    for (const w of warnings) ctx.log('warn', `⚠️ ${w}`);
    for (const n of notices) ctx.log('info', n);
    // 相似元素组：本次操作的是列表里第几个，写在日志里（填了「第几个」却看不到效果是用户最难排的问题）
    const elementProp = ELEMENT_PROPS.find(p => declared.includes(p));
    if (elementProp) {
      const nth = resolveElementIndex(config[elementIndexKey(elementProp)]);
      if (nth > 1) ctx.log('info', `🔢 相似元素组：本次操作第 ${nth} 个（${config[elementProp]}）`);
    }
    // 吃页面的组件：这次用的是哪个网页对象，写在日志里 —— 关联看得见，也便于排错
    const usesPage = declared.includes('pageId');
    if (usesPage) {
      const target = await resolvePageTarget({ ...ctx, config });
      pageTargetCache.set(config, target);
      if (target?.missing) {
        ctx.log('error', `❌ ${target.label}指向的页面已关闭（${target.pageId}）：请重新执行「获取网页对象」，或把「页面」留空以使用当前网页对象`);
      } else if (target) {
        ctx.log('info', `🖥 网页对象：${target.label} → ${target.pageId}${target.title ? `（${target.title}）` : ''}`);
      } else {
        ctx.log('warn', '⚠️ 没有可操作的网页对象：先用「打开网页 / 获取网页对象」拿一个页面');
      }
    }
    return fn({ ...ctx, config });
  });

  // Open a real browser window
  reg('browser.open', async (ctx) => {
    const { url } = ctx.config;
    if (!url) { ctx.log('error', '❌ 缺少网页地址'); return { success: false }; }

    ctx.log('info', `🌐 正在打开网页: ${url}`);

    const browser = getBrowser();
    if (browser) {
      // Electron: open real BrowserWindow
      try {
        const { pageId, title } = await browser.open(url, ctx.config.browserKind || 'internal', {
          headless: ctx.config.headless === true,
          timeout: Number(ctx.config.timeout) || 30,
          newTab: ctx.config.newTab !== false,
        });
        // 打开的页面就是本次流程当前的网页对象：后续没绑定页面的组件自动跟着它
        ctx.setPageObject?.({ pageId, title, url });
        ctx.log('success', `✅ 网页已打开: ${title || url}`);
        return { pageId, pageTitle: title, url, success: true };
      } catch (err: any) {
        ctx.log('error', `❌ 打开失败: ${err.message}`);
        return { success: false, error: err.message };
      }
    }

    // Browser fallback: open in new window
    try {
      const win = window.open(url, '_blank');
      if (win) {
        ctx.log('success', `✅ 网页已打开: ${url}`);
        return { url, pageTitle: url, success: true };
      }
      // Popup blocked — create iframe
      const container = document.createElement('div');
      container.id = `rpa-browser-${Date.now()}`;
      container.style.cssText = 'position:fixed;top:40px;left:200px;right:0;bottom:30px;z-index:99999;background:white;border:2px solid #1677ff;border-radius:8px;box-shadow:0 4px 20px rgba(0,0,0,0.3);';
      container.innerHTML = `
        <div style="display:flex;align-items:center;padding:4px 8px;background:#f0f0f0;border-bottom:1px solid #ddd;border-radius:8px 8px 0 0;">
          <span style="flex:1;font-size:12px;color:#333;">🌐 ${url}</span>
          <button onclick="this.closest('div[id^=rpa-browser]').remove()" style="border:none;background:none;cursor:pointer;font-size:16px;color:#666;">✕</button>
        </div>
      `;
      const iframe = document.createElement('iframe');
      iframe.src = url;
      iframe.style.cssText = 'width:100%;height:calc(100% - 30px);border:none;border-radius:0 0 8px 8px;';
      container.appendChild(iframe);
      document.body.appendChild(container);
      ctx.log('success', `✅ 网页已打开(iframe): ${url}`);
      return { page: url, pageTitle: url, success: true, iframeId: container.id };
    } catch (err: any) {
      ctx.log('error', `❌ 打开失败: ${err.message}`);
      return { success: false, error: err.message };
    }
  });

  // Navigate to a URL
  reg('browser.navigate', async (ctx) => {
    const { url } = ctx.config;
    ctx.log('info', `🔗 导航到: ${url}`);

    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (browser && tp) {
      try {
        const waitUntil = String(ctx.config.waitUntil || 'load');
        await browser.navigate(tp || '', url, waitUntil);
        ctx.log('success', `✅ 已导航到: ${url}${waitUntil !== 'load' ? ` (等待: ${waitUntil})` : ''}`);
        return { pageTitle: url, success: true };
      } catch (err: any) {
        ctx.log('error', `❌ 导航失败: ${err.message}`);
        return { success: false, error: err.message };
      }
    }

    // Fallback
    window.open(url, '_blank');
    ctx.log('success', `✅ 已在新窗口打开: ${url}`);
    return { pageTitle: url };
  });

  // Click an element
  reg('browser.click', async (ctx) => {
    const { selector, clickType = 'click' } = ctx.config;
    if (!selector) { ctx.log('error', '❌ 缺少选择器'); return { clicked: false }; }

    // 「取第几个」一律按用户填的序号（1 起）传给主进程；换算成 0 起下标只发生在主进程里（nth1/nth0）
    const nth = resolveElementIndex(ctx.config.selectorIndex);
    ctx.log('info', `👆 点击元素: ${selector}${nth > 1 ? `（第 ${nth} 个）` : ''} (${clickType})`);

    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (browser && tp) {
      try {
        // 点击前按「等待元素出现」先等一等，避免页面未渲染完就点
        const waitTimeout = Number(ctx.config.waitTimeout);
        if (waitTimeout > 0 && typeof browser.waitForElement === 'function') {
          try {
            const waited = await browser.waitForElement(tp || '', selector, waitTimeout * 1000, ctx.config.selectorType || 'css', 'visible');
            if (!waited?.found) ctx.log('warn', `⚠️ 等待元素超时(${waitTimeout}s)，仍尝试点击: ${selector}`);
          } catch { /* 等待失败不阻塞点击 */ }
        }
        const result = await browser.click(tp || '', selector, clickType, ctx.config.selectorType || 'css', nth, ctx.config.frameSelector);
        if (result.success) {
          ctx.log('success', `✅ 已点击: "${result.text || selector}"`);
          return { clicked: true, text: result.text };
        } else {
          // 相似元素组里没有这一项时，告诉用户页面实际有几个（否则只能反复试）
          const miss = nth > 1 && typeof result.matchCount === 'number' ? `（要第 ${nth} 个，该选择器现在只匹配 ${result.matchCount} 个）` : '';
          ctx.log('error', `❌ 未找到元素: ${selector}${miss}`);
          return { clicked: false };
        }
      } catch (err: any) {
        ctx.log('error', `❌ 点击失败: ${err.message}`);
        return { clicked: false, error: err.message };
      }
    }

    // Fallback: try in iframes
    let el: Element | null = null;
    for (const iframe of document.querySelectorAll('iframe')) {
      try {
        el = iframe.contentDocument?.querySelector(selector);
        if (el) break;
      } catch { /* cross-origin */ }
    }
    if (!el) el = document.querySelector(selector);

    if (el) {
      (el as HTMLElement).click();
      ctx.log('success', `✅ 已点击: ${selector}`);
      return { clicked: true };
    } else {
      ctx.log('warn', `⚠️ 未找到元素: ${selector}`);
      return { clicked: false };
    }
  });

  // Type text into an input field
  reg('browser.input', async (ctx) => {
    const { selector, text } = ctx.config;
    if (!selector) { ctx.log('error', '❌ 缺少选择器'); return { success: false }; }

    ctx.log('info', `⌨️ 输入到 "${selector}": "${(text || '').substring(0, 50)}"`);

    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (browser && tp) {
      try {
        const result = await browser.type(
          tp || '', selector, text || '',
          Number(ctx.config.delay) || 0,
          ctx.config.selectorType || 'css',
          ctx.config.clearBefore !== false,
          resolveElementIndex(ctx.config.selectorIndex),
          ctx.config.frameSelector,
        );
        if (result.success) {
          ctx.log('success', `✅ 已输入: ${(text || '').substring(0, 30)}`);
          return { success: true };
        } else {
          ctx.log('error', `❌ 未找到输入框: ${selector}`);
          return { success: false };
        }
      } catch (err: any) {
        ctx.log('error', `❌ 输入失败: ${err.message}`);
        return { success: false, error: err.message };
      }
    }

    // Fallback
    let el: HTMLInputElement | null = null;
    for (const iframe of document.querySelectorAll('iframe')) {
      try {
        el = iframe.contentDocument?.querySelector(selector) as HTMLInputElement;
        if (el) break;
      } catch { /* cross-origin */ }
    }
    if (!el) el = document.querySelector(selector) as HTMLInputElement;

    if (el) {
      el.value = text || '';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      ctx.log('success', `✅ 已输入: ${(text || '').substring(0, 30)}`);
      return { success: true };
    } else {
      ctx.log('warn', `⚠️ 未找到输入框: ${selector}`);
      return { success: false };
    }
  });

  // Select dropdown（相似元素组：按「第几个」选第 n 个下拉框）
  reg('browser.select', async (ctx) => {
    const { selector, value, selectBy = 'value', selectorType = 'css' } = ctx.config;
    if (!selector) { ctx.log('error', '❌ 缺少选择器'); return { success: false }; }
    const nth = resolveElementIndex(ctx.config.selectorIndex);
    ctx.log('info', `📋 选择下拉框 "${selector}"${nth > 1 ? `（第 ${nth} 个）` : ''} → "${value}" (${selectBy})`);

    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (browser && tp) {
      try {
        // 元素查找 + 选择动作都在主进程里完成：与其它浏览器组件共用同一份 __rpaFind，同样支持相似元素组序号
        const result = await browser.selectOption(tp || '', selector, selectBy, String(value ?? ''), selectorType, nth, ctx.config.frameSelector);
        if (result?.success) {
          ctx.log('success', `✅ 已选择: ${value}`);
          return { success: true, selectedText: result.selectedText };
        }
        ctx.log('error', `❌ 选择失败: ${result?.error || '未知错误'}`);
        return { success: false, error: result?.error };
      } catch (err: any) {
        ctx.log('error', `❌ 选择失败: ${err.message}`);
        return { success: false, error: err.message };
      }
    }
    ctx.log('warn', '⚠️ 下拉框选择需要 Electron 环境');
    return { success: false };
  });

  // Extract data from page
  reg('browser.extract', async (ctx) => {
    const { selector, attribute = 'text', attributeName } = ctx.config;
    if (!selector) { ctx.log('error', '❌ 缺少选择器'); return { data: null }; }

    ctx.log('info', `📤 提取数据: ${selector} (${attribute})`);

    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (browser && tp) {
      try {
        const result = await browser.extract(tp || '', selector, attribute, ctx.config.selectorType || 'css', ctx.config.extractAll === true, resolveElementIndex(ctx.config.selectorIndex), ctx.config.frameSelector);
        if (result.success) {
          const preview = typeof result.data === 'string'
            ? result.data.substring(0, 80)
            : JSON.stringify(result.data)?.substring(0, 80);
          ctx.log('success', `✅ 提取成功: ${preview}`);
          return { data: result.data };
        } else {
          ctx.log('warn', `⚠️ 未找到元素: ${selector}`);
          return { data: null };
        }
      } catch (err: any) {
        ctx.log('error', `❌ 提取失败: ${err.message}`);
        return { data: null, error: err.message };
      }
    }

    // Fallback
    let el: Element | null = null;
    for (const iframe of document.querySelectorAll('iframe')) {
      try {
        el = iframe.contentDocument?.querySelector(selector);
        if (el) break;
      } catch { /* cross-origin */ }
    }
    if (!el) el = document.querySelector(selector);

    if (el) {
      let data: any;
      if (attribute === 'text') data = el.textContent?.trim();
      else if (attribute === 'html') data = el.innerHTML;
      else if (attribute === 'attribute') data = el.getAttribute(attributeName || '');
      else data = el.getAttribute(attribute);
      ctx.log('success', `✅ 提取成功: ${String(data).substring(0, 80)}`);
      return { data };
    } else {
      ctx.log('warn', `⚠️ 未找到元素: ${selector}`);
      return { data: null };
    }
  });

  // Wait for element to appear
  reg('browser.waitElement', async (ctx) => {
    const { selector, timeout = 10 } = ctx.config;
    const waitType = String(ctx.config.waitType || 'visible');
    type WaitType = 'visible' | 'attached' | 'hidden' | 'detached';
    const want: WaitType = (['visible', 'attached', 'hidden', 'detached'].includes(waitType) ? waitType : 'visible') as WaitType;
    const WAIT_LABEL: Record<string, string> = {
      visible: '可见', attached: '存在（含隐藏）', hidden: '消失（不可见）', detached: '不存在（已移除）',
    };
    const resultVar = String(ctx.config.resultVariable || '').trim();
    const timeoutFails = ctx.config.timeoutFails === true || ctx.config.timeoutFails === 'true';
    ctx.log('info', `⏳ 等待元素${WAIT_LABEL[want]}: ${selector} (超时${timeout}s)`);
    // 收尾统一走这里：写变量 → 命中就记 success；超时按配置决定是报错还是只记警告（默认不报错，让流程能走分支）
    const finish = (found: boolean) => {
      if (resultVar) ctx.setVariable(resultVar, found);
      if (found) ctx.log('success', `✅ 已满足等待条件（${WAIT_LABEL[want]}）: ${selector}`);
      if (!found && timeoutFails) throw new Error(`等待元素超时（${timeout}s）：${selector} 没有变成「${WAIT_LABEL[want]}」`);
      return { found };
    };

    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (browser && tp) {
      let found = false;
      let callError = '';
      try {
        const result = await browser.waitForElement(tp || '', selector, (timeout || 10) * 1000, ctx.config.selectorType || 'css', want, resolveElementIndex(ctx.config.selectorIndex), ctx.config.frameSelector);
        found = !!result?.found;
      } catch (err: any) {
        callError = String(err?.message || err);
      }
      // 接口本身报错（页面没了等）：与“等超时”区分开，不把两种错搅成一句话
      if (callError) {
        ctx.log('error', `❌ 等待失败: ${callError}`);
        if (resultVar) ctx.setVariable(resultVar, false);
        if (timeoutFails) throw new Error(`等待元素失败（${WAIT_LABEL[want]}）：${selector} —— ${callError}`);
        return { found: false };
      }
      if (!found) ctx.log('warn', `⚠️ 等待超时: ${selector}（${WAIT_LABEL[want]}）`);
      // finish() 里可能按配置抛“超时”错：放在 try 外面，才不会被上面的 catch 再包一层
      return finish(found);
    }

    // 降级（没桌面版）需要 DOM：Node / 无 document 环境如实返回 false，
    // 不能直接去碰 document —— 那会抛 ReferenceError 把整个流程打断
    if (typeof document === 'undefined') {
      ctx.log('warn', '⚠️ 当前环境既没有桌面版也没有 DOM，无法判断元素状态，按未命中处理');
      if (resultVar) ctx.setVariable(resultVar, false);
      return { found: false };
    }
    const collect = (): Element[] => {
      const out: Element[] = [];
      try { out.push(...Array.from(document.querySelectorAll(selector || ''))); } catch { /* 非法选择器 */ }
      for (const iframe of Array.from(document.querySelectorAll('iframe'))) {
        try { out.push(...Array.from(iframe.contentDocument?.querySelectorAll(selector || '') || [])); } catch { /* cross-origin */ }
      }
      return out;
    };
    const isVisibleIn = (el: Element) => {
      const r = el.getBoundingClientRect();
      const s = window.getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
    };
    const met = () => {
      const el = collect()[resolveElementIndex(ctx.config.selectorIndex) - 1];
      if (want === 'attached') return !!el;
      if (want === 'detached') return !el;
      if (want === 'hidden') return !el || !isVisibleIn(el);
      return !!el && isVisibleIn(el);
    };
    const fallbackStart = Date.now();
    const timeoutMs = (timeout || 10) * 1000;
    for (;;) {
      if (met()) return finish(true);
      if (Date.now() - fallbackStart >= timeoutMs) break;
      await new Promise(r => setTimeout(r, 300));
    }
    ctx.log('warn', `⚠️ 等待超时: ${selector}（${WAIT_LABEL[want]}）`);
    return finish(false);
  });

  // 判断元素是否存在（立刻 / 最多等 N 秒）：给「if 元素不存在」这类分支用，找不到不算错、绝不抛异常
  reg('browser.elementExists', async (ctx) => {
    const selector = ctx.config.selector;
    const wantNot = String(ctx.config.condition || 'exists') === 'notExists';
    const waitSeconds = Math.max(0, Number(ctx.config.waitSeconds ?? 0) || 0);
    const index = resolveElementIndex(ctx.config.selectorIndex);
    const resultVar = String(ctx.config.resultVariable || '元素判断').trim() || '元素判断';
    const label = wantNot ? '不存在' : '存在';
    ctx.log('info', `🔎 判断元素${label}: ${selector}${waitSeconds > 0 ? `（最多等 ${waitSeconds} 秒）` : '（立刻判断）'}`);

    // 收尾统一写变量 + 记日志（return 的 exists 与写进变量的是同一个值）
    const finish = (hit: boolean, note = '') => {
      ctx.setVariable(resultVar, hit);
      if (hit) ctx.log('success', `✅ 元素${label}：成立 → {{${resultVar}}} = true${note}`);
      else ctx.log('warn', `⚠️ 元素${label}：不成立 → {{${resultVar}}} = false${note}`);
      return { exists: hit };
    };

    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (!browser?.elementState || !tp) {
      // 没桌面版 / 没有网页对象：如实降级成 false（分支会走另一条），绝不抛错中断流程
      ctx.log('warn', `⚠️ 没有可用的网页对象（或不在桌面版里运行），按「元素${label}不成立」处理`);
      ctx.setVariable(resultVar, false);
      return { exists: false };
    }

    const deadline = Date.now() + waitSeconds * 1000;
    let pageError = '';
    for (;;) {
      let exists = false;
      try {
        const state = await browser.elementState(tp, selector, ctx.config.selectorType || 'css', index, ctx.config.frameSelector);
        exists = !!state?.exists;
        if (state?.error) pageError = String(state.error);
      } catch (err: any) {
        pageError = String(err?.message || err);
      }
      if (wantNot ? !exists : exists) return finish(true);
      if (Date.now() >= deadline) break;
      await new Promise(r => setTimeout(r, 250));
    }
    return finish(false, pageError ? `（${pageError}）` : '');
  });

  // Take screenshot
  reg('browser.screenshot', async (ctx) => {
    const { savePath, fullPage, selector } = ctx.config;
    ctx.log('info', `📸 网页截图${selector ? ` (元素: ${selector})` : fullPage ? ' (整页)' : ''}`);

    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (browser && tp) {
      try {
        const result = await browser.screenshot(tp || '', { fullPage: fullPage === true, selector: selector || undefined, index: resolveElementIndex(ctx.config.selectorIndex), frameSelector: ctx.config.frameSelector });
        if (result?.success && result.dataUrl) {
          ctx.setVariable('_screenshot', result.dataUrl);
          let savedPath = '';
          if (savePath) {
            const api = (typeof window !== 'undefined' ? (window as any).electronAPI : undefined);
            if (api?.writeFile) {
              try {
                await api.writeFile(String(savePath), String(result.dataUrl).replace(/^data:[^,]+,/, ''), { encoding: 'base64', mode: 'overwrite' });
                savedPath = String(savePath);
              } catch (err: any) {
                ctx.log('warn', `⚠️ 截图成功但保存失败: ${err.message}`);
              }
            } else {
              ctx.log('warn', '⚠️ 保存截图需要 Electron 环境，仅返回截图数据');
            }
          }
          ctx.log('success', `✅ 截图成功${savedPath ? ` 已保存: ${savedPath}` : ''} (${Math.round((result.dataUrl?.length || 0) / 1024)}KB)`);
          return { path: savedPath || String(savePath || ''), dataUrl: result.dataUrl };
        }
        ctx.log('error', `❌ 截图失败: ${result?.error || '未知错误'}`);
        return { path: '', dataUrl: '' };
      } catch (err: any) {
        ctx.log('error', `❌ 截图失败: ${err.message}`);
        return { path: '', dataUrl: '' };
      }
    }

    ctx.log('warn', '⚠️ 网页截图需要 Electron 桌面版，或先打开网页');
    return { path: '', dataUrl: '' };
  });

  // Execute custom JavaScript in the page
  reg('browser.executeJs', async (ctx) => {
    const { code } = ctx.config;
    if (!code) { ctx.log('error', '❌ 缺少JavaScript代码'); return { result: null }; }

    ctx.log('info', `💻 执行JavaScript: ${code.substring(0, 60)}...`);

    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (browser && tp) {
      try {
        const result = await browser.executeJs(tp || '', code);
        if (result.success) {
          ctx.log('success', `✅ 执行结果: ${JSON.stringify(result.result)?.substring(0, 100)}`);
          return { result: result.result };
        } else {
          ctx.log('error', `❌ 执行错误: ${result.error}`);
          return { result: null, error: result.error };
        }
      } catch (err: any) {
        ctx.log('error', `❌ 执行错误: ${err.message}`);
        return { result: null, error: err.message };
      }
    }

    // Fallback
    try {
      // eslint-disable-next-line no-eval
      const result = eval(code);
      ctx.log('success', `✅ 执行结果: ${JSON.stringify(result)?.substring(0, 100)}`);
      return { result };
    } catch (err: any) {
      ctx.log('error', `❌ 执行错误: ${err.message}`);
      return { result: null, error: err.message };
    }
  });

  // Get opened pages: 获取已打开网页对象，选中一个作为当前页（后续节点自动操作它）
  reg('browser.getPages', async (ctx) => {
    const browser = getBrowser();
    if (!browser) {
      ctx.log('warn', '⚠️ 获取网页列表需要 Electron 桌面版');
      return { pages: [], count: 0 };
    }
    const list = await browser.getPages();
    const filter = String(ctx.config.filter || '').trim().toLowerCase();
    let filtered: any[] = list;
    if (filter) {
      filtered = list.filter((p: any) =>
        (p.title || '').toLowerCase().includes(filter) || (p.url || '').toLowerCase().includes(filter));
    }
    const idx = Math.max(1, Number(ctx.config.index) || 1);
    const picked = filtered[idx - 1] || null;

    let result: any = { pages: filtered, count: filtered.length, pageId: '', title: '', url: '' };
    if (picked) {
      // 选中页设为当前活动页：主进程与本次执行都记住它，后续未指定 pageId 的节点自动操作它
      ctx.setPageObject?.({ pageId: picked.id, title: picked.title || '', url: picked.url || '', kind: picked.kind });
      if (typeof browser.setActive === 'function') {
        try { await browser.setActive(picked.id); } catch { /* 忽略：老版本主进程无此接口 */ }
      }
      ctx.setVariable('pageId', picked.id);
      ctx.setVariable('pageTitle', picked.title || '');
      ctx.setVariable('pageUrl', picked.url || '');
      result.pageId = picked.id;
      result.title = picked.title || '';
      result.url = picked.url || '';
      const kindLabel = picked.kind === 'edge' ? 'Edge' : picked.kind === 'chrome' ? 'Chrome' : '内置';
      ctx.log('success', `✅ 已选中页面(${kindLabel}): ${picked.title || picked.url}`);
    } else {
      ctx.log('warn', `⚠️ 没有匹配的页面（候选 ${filtered.length}/${list.length} 个）。若在真实浏览器里操作，请先用工具栏「拾取浏览器」启动可接管的浏览器。`);
    }
    return result;
  });

  // Get page HTML
  reg('browser.getHtml', async (ctx) => {
    ctx.log('info', `📄 获取页面HTML`);

    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (browser && tp) {
      try {
        const html = await browser.getHtml(tp || '');
        const trimmed = html.substring(0, 5000);
        ctx.log('success', `✅ 获取成功 (${html.length} 字符)`);
        ctx.setVariable('_pageHtml', trimmed);
        return { html: trimmed, fullLength: html.length };
      } catch (err: any) {
        ctx.log('error', `❌ 获取失败: ${err.message}`);
        return { html: '', error: err.message };
      }
    }
    return { html: '' };
  });

  // Get all links on page
  reg('browser.getLinks', async (ctx) => {
    ctx.log('info', `🔗 获取页面链接`);

    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (browser && tp) {
      try {
        const links = await browser.getLinks(tp || '');
        ctx.log('success', `✅ 找到 ${links.length} 个链接`);
        ctx.setVariable('_pageLinks', links);
        return { links, count: links.length };
      } catch (err: any) {
        ctx.log('error', `❌ 获取失败: ${err.message}`);
        return { links: [], count: 0 };
      }
    }
    return { links: [], count: 0 };
  });

  // Get form fields
  reg('browser.getFormFields', async (ctx) => {
    ctx.log('info', `📝 获取表单字段`);

    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (browser && tp) {
      try {
        const fields = await browser.getFormFields(tp || '');
        ctx.log('success', `✅ 找到 ${fields.length} 个表单字段`);
        ctx.setVariable('_formFields', fields);
        return { fields, count: fields.length };
      } catch (err: any) {
        ctx.log('error', `❌ 获取失败: ${err.message}`);
        return { fields: [], count: 0 };
      }
    }
    return { fields: [], count: 0 };
  });

  // Scroll the page
  reg('browser.scroll', async (ctx) => {
    const { direction = 'down', amount = 3 } = ctx.config;
    ctx.log('info', `📜 滚动: ${direction} x${amount}`);

    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (browser && tp) {
      try {
        await browser.scroll(tp || '', direction, amount);
        ctx.log('success', `✅ 已滚动`);
        return { success: true };
      } catch (err: any) {
        ctx.log('error', `❌ 滚动失败: ${err.message}`);
        return { success: false };
      }
    }

    // Fallback
    if (typeof document !== 'undefined') {
      document.dispatchEvent(new WheelEvent('wheel', {
        deltaY: direction === 'down' ? amount * 100 : -amount * 100,
        bubbles: true,
      }));
    }
    return { success: true };
  });

  // ==================== 悬停 / 取属性 / 拖拽 / 上传 / 弹窗 / 等待加载 ====================

  reg('browser.hover', async (ctx) => {
    const { selector } = ctx.config;
    if (!selector) { ctx.log('warn', '⚠️ 请先选择要悬停的元素'); return { success: false }; }
    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (!browser || !tp) { ctx.log('warn', '⚠️ 没有可操作的网页对象'); return { success: false }; }
    try {
      const res = await browser.hover(tp, selector, ctx.config.selectorType || 'css', resolveElementIndex(ctx.config.selectorIndex), ctx.config.frameSelector);
      if (res?.success) ctx.log('success', `✅ 已悬停：${selector}`);
      else ctx.log('warn', `⚠️ 悬停失败：${res?.error || '未找到元素'}`);
      return { success: !!res?.success };
    } catch (err: any) {
      ctx.log('warn', `⚠️ 悬停失败：${err.message}`);
      return { success: false, error: err.message };
    }
  });

  reg('browser.getAttribute', async (ctx) => {
    const { selector, resultVariable, extractAll } = ctx.config;
    // 「取哪个值」与「自定义属性名」都读：填了自定义属性名就以它为准
    const attributeMode = ctx.config.attribute;
    const customAttribute = ctx.config.attributeName;
    const attribute = customAttribute ? String(customAttribute) : (attributeMode || 'text');
    // 取不到值时也要把变量落成 null：否则下游读到的是 undefined（或上一轮的旧值），静默出错
    const giveUp = (message: string, extra?: Record<string, any>) => {
      ctx.log('warn', message);
      if (resultVariable) ctx.setVariable(resultVariable, null);
      return { value: null, ...extra };
    };
    if (!selector) return giveUp('⚠️ 请先选择元素');
    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (!browser || !tp) return giveUp('⚠️ 没有可操作的网页对象');
    try {
      const res = await browser.extract(tp, selector, attribute, ctx.config.selectorType || 'css', extractAll === true, resolveElementIndex(ctx.config.selectorIndex));
      if (!res?.success) return giveUp(`⚠️ 未找到元素：${selector}`);
      if (resultVariable) ctx.setVariable(resultVariable, res.data);
      const preview = typeof res.data === 'string' ? res.data.slice(0, 80) : JSON.stringify(res.data)?.slice(0, 80);
      ctx.log('success', `✅ 已获取（${attribute}）：${preview}`);
      return { value: res.data };
    } catch (err: any) {
      return giveUp(`⚠️ 获取失败：${err.message}`, { error: err.message });
    }
  });

  reg('browser.drag', async (ctx) => {
    const { sourceSelector, targetSelector } = ctx.config;
    if (!sourceSelector || !targetSelector) { ctx.log('warn', '⚠️ 请填写源元素与目标元素'); return { success: false }; }
    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (!browser || !tp) { ctx.log('warn', '⚠️ 没有可操作的网页对象'); return { success: false }; }
    try {
      const res = await browser.drag(tp, sourceSelector, targetSelector, ctx.config.selectorType || 'css', resolveElementIndex(ctx.config.sourceSelectorIndex), resolveElementIndex(ctx.config.targetSelectorIndex), ctx.config.frameSelector);
      if (res?.success) ctx.log('success', `✅ 已拖拽：${sourceSelector} → ${targetSelector}`);
      else ctx.log('warn', `⚠️ 拖拽失败：${res?.error || '未找到元素'}`);
      return { success: !!res?.success };
    } catch (err: any) {
      ctx.log('warn', `⚠️ 拖拽失败：${err.message}`);
      return { success: false, error: err.message };
    }
  });

  reg('browser.uploadFile', async (ctx) => {
    const { selector, filePaths } = ctx.config;
    const selectorType = ctx.config.selectorType || 'css';
    if (!selector || !filePaths) { ctx.log('warn', '⚠️ 请填写文件框选择器与文件路径'); return { success: false, count: 0 }; }
    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (!browser?.upload || !tp) { ctx.log('warn', '⚠️ 上传文件需要可接管的 Chrome/Edge 网页对象'); return { success: false, count: 0 }; }
    try {
      const res = await browser.upload(tp, selector, filePaths, selectorType, resolveElementIndex(ctx.config.selectorIndex), ctx.config.frameSelector);
      if (res?.success) ctx.log('success', `✅ 已上传 ${res.count} 个文件`);
      else ctx.log('warn', `⚠️ 上传失败：${res?.error || '未知原因'}`);
      return { success: !!res?.success, count: Number(res?.count || 0) };
    } catch (err: any) {
      ctx.log('warn', `⚠️ 上传失败：${err.message}`);
      return { success: false, count: 0, error: err.message };
    }
  });

  /**
   * 下载文件：先挂好「下一个 download 事件」的监听，再点触发下载的元素
   * （选择器留空 = 只等下载，适合上一步已经点了下载按钮的场景）。
   * 只有可接管的 Chrome/Edge 网页对象能把文件存到指定位置；内置窗口走 Electron 自己的保存对话框，这里直接说清楚。
   */
  reg('browser.download', async (ctx) => {
    const { selector, savePath } = ctx.config;
    const selectorType = ctx.config.selectorType || 'css';
    const timeoutSec = Number(ctx.config.timeoutSec) || 120;
    const save = String(savePath ?? '').trim();
    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (!save) {
      ctx.log('error', '❌ 请填「保存到」：以分隔符结尾 = 按网站建议的文件名存进该目录，否则按完整文件路径保存');
      return { path: '', fileName: '', success: false };
    }
    if (!browser?.download || !tp) {
      ctx.log('warn', '⚠️ 下载文件需要可接管的 Chrome/Edge 网页对象（内置窗口不支持保存下载）');
      return { path: '', fileName: '', success: false };
    }
    ctx.log('info', `📥 等待下载${selector ? `（先点击 ${selector}）` : ''}，最长 ${timeoutSec} 秒 → ${save}`);
    try {
      const res = await browser.download(tp, {
        triggerSelector: selector ? String(selector) : '',
        triggerSelectorType: selectorType,
        triggerIndex: resolveElementIndex(ctx.config.selectorIndex),
        frameSel: ctx.config.frameSelector,
        savePath: save,
        timeoutSec,
      });
      if (!res?.success) {
        ctx.log('warn', `⚠️ 下载失败：${res?.error || '未知原因'}`);
        return { path: '', fileName: '', success: false };
      }
      ctx.log('success', `✅ 已保存下载：${res.path}（${res.fileName}）`);
      return { path: String(res.path || ''), fileName: String(res.fileName || ''), success: true };
    } catch (err: any) {
      ctx.log('warn', `⚠️ 下载失败：${err.message}`);
      return { path: '', fileName: '', success: false, error: err.message };
    }
  });

  reg('browser.handleDialog', async (ctx) => {
    const action = ctx.config.action || 'accept';
    const promptText = ctx.config.promptText;
    const timeout = Number(ctx.config.timeout ?? 5000);
    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (!browser?.handleDialog || !tp) { ctx.log('warn', '⚠️ 处理网页弹窗需要可接管的 Chrome/Edge 网页对象'); return { handled: false, message: '' };
    }
    try {
      const res = await browser.handleDialog(tp, action, promptText === undefined ? '' : String(promptText), timeout > 0 ? timeout : 5000);
      if (res?.handled) ctx.log('success', `✅ 已${action === 'dismiss' ? '取消' : '确认'}弹窗：${String(res.message || '').slice(0, 60)}`);
      else ctx.log('info', `ℹ️ 等待期间没有出现弹窗${res?.error ? `（${res.error}）` : ''}`);
      return { handled: !!res?.handled, message: String(res?.message || '') };
    } catch (err: any) {
      ctx.log('warn', `⚠️ 处理弹窗失败：${err.message}`);
      return { handled: false, message: '', error: err.message };
    }
  });

  /**
   * 获取网页对象：得到一个可存进变量、可传给后续组件的页面
   * （{{变量名}} 写进任何组件的「页面」字段即可，无需重输网址）。
   */
  reg('browser.getPage', async (ctx) => {
    const browser = getBrowser();
    const variableName = String(ctx.config.variableName || 'page').trim() || 'page';
    const url = typeof ctx.config.url === 'string' ? ctx.config.url.trim() : '';
    const setActive = ctx.config.setActive !== false;
    if (!browser) { ctx.log('warn', '⚠️ 获取网页对象需要 Electron 桌面版'); return { success: false }; }

    let page: PageObject | null = null;

    if (url) {
      // 给了网址：直接打开并作为网页对象
      ctx.log('info', `🌐 打开并获取网页对象：${url}`);
      try {
        const opened = await browser.open(url, ctx.config.browserKind || 'internal', {
          headless: ctx.config.headless === true,
          timeout: Number(ctx.config.timeout) || 30,
        });
        if (opened?.pageId) page = { pageId: opened.pageId, title: opened.title, url: opened.url || url };
      } catch (err: any) {
        ctx.log('error', `❌ 打开失败：${err.message}`);
        return { success: false, error: err.message };
      }
    } else {
      // 没给网址：在已打开的页面里按关键字挑一个
      const keyword = String(ctx.config.filter || '').trim().toLowerCase();
      const index = Math.max(1, Math.floor(Number(ctx.config.index) || 1));
      let list: any[] = [];
      try { list = (await browser.getPages()) || []; } catch (err: any) {
        ctx.log('error', `❌ 读取已打开页面失败：${err.message}`);
        return { success: false, error: err.message };
      }
      const matched = list.filter((p: any) => !keyword
        || String(p.url || '').toLowerCase().includes(keyword)
        || String(p.title || '').toLowerCase().includes(keyword));
      if (matched.length === 0) {
        const hint = list.slice(0, 5).map((p: any) => `${p.title || ''} ${p.url}`).join(' | ');
        ctx.log('error', `❌ 没有匹配的网页对象${keyword ? `（关键字：${keyword}）` : ''}。当前打开：${hint || '无'}`);
        return { success: false, count: 0 };
      }
      const picked = matched[Math.min(index, matched.length) - 1];
      page = { pageId: picked.id || picked.pageId, title: picked.title, url: picked.url, kind: picked.kind };
      ctx.log('info', `🗂️ 命中 ${matched.length} 个页面，取第 ${Math.min(index, matched.length)} 个：${page.title || page.url}`);
    }

    if (!page) return { success: false };
    if (setActive) {
      // 存变量 + 成为本次流程当前的网页对象（= 后续组件的默认页面），与主进程活动页保持一致
      ctx.setPageObject?.(page);
      if (browser.setActive) {
        try { await browser.setActive(page.pageId); } catch { /* 设为当前网页对象失败不影响返回 */ }
      }
    }
    ctx.setVariable(variableName, page);
    // 带上 pageId：日志里能直接对照后续组件用的是不是同一个网页对象（关联可核对）
    ctx.log('success', `✅ 网页对象已存入变量 {{${variableName}}} → ${page.pageId}${page.title ? `：${page.title}` : ''}`);
    return { success: true, pageId: page.pageId, title: page.title, url: page.url, page };
  });

  /**
   * 获取元素对象：把元素库里的元素（或直接写的选择器）变成
   * 可存变量的元素对象 —— 后续任何取元素的组件在「选择器」字段写 {{变量名}} 即可传递。
   */
  reg('browser.getElement', async (ctx) => {
    const selector = ctx.config.selector;
    const selectorType = ctx.config.selectorType || 'css';
    const variableName = String(ctx.config.variableName || 'element').trim() || 'element';
    const timeout = Math.max(0, Number(ctx.config.timeout) || 10);
    const refId = ctx.config.elementId;
    const libEl = typeof refId === 'string' ? (ctx.elements || []).find(e => e.id === refId) : undefined;

    if (!selector) { ctx.log('error', '❌ 请先选择元素对象（或输入选择器）'); return { success: false };
    }

    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    let matchCount: number | undefined;

    if (browser?.waitForElement && tp) {
      try {
        const waited = await browser.waitForElement(tp, selector, timeout * 1000, selectorType, 'attached', resolveElementIndex(ctx.config.selectorIndex), ctx.config.frameSelector);
        if (!waited?.found) {
          ctx.log('error', `❌ 页面上找不到元素：${libEl?.name || selector}（等待 ${timeout}s）`);
          return { success: false, found: false };
        }
      } catch (err: any) {
        ctx.log('error', `❌ 查找元素失败：${err.message}`);
        return { success: false, found: false, error: err.message };
      }
      // 匹配数量：让用户知道这个元素对象是否唯一（相似元素列表要改用提取全部）
      if (browser.extract) {
        try {
          const all = await browser.extract(tp, selector, 'text', selectorType, true, 1, ctx.config.frameSelector);
          if (Array.isArray(all?.data)) matchCount = all.data.length;
        } catch { /* 数量只是附加信息，取不到不影响元素对象可用 */ }
      }
    } else if (!browser) {
      ctx.log('warn', '⚠️ 获取元素对象需要在 Electron 桌面版中运行；本次仅组装元素对象，未在页面上校验');
    }

    const obj: ElementObject = {
      elementId: libEl?.id,
      name: libEl?.name,
      selector,
      selectorType,
      pageId: tp || undefined,
      matchCount,
      // 元素库里的组标记要传给下游：后续节点用 {{变量}} 引用时，「第几个」和日志才能按组处理
      similar: libEl?.similar === true,
    };
    ctx.setVariable(variableName, obj);
    ctx.log('success', `✅ 元素对象已存入变量 {{${variableName}}}：${libEl?.name || selector}`
      + (matchCount !== undefined ? `（页面匹配 ${matchCount} 处）` : ''));
    // 相似元素组：把「这个列表有多少项」直接告诉用户 —— 它就是 For 循环的次数
    if (libEl?.similar && matchCount) {
      ctx.log('info', `📊 相似元素组共 ${matchCount} 个：循环次数可写 {{${variableName}.matchCount}}（属性面板的「插入列表循环」会自动配好）`);
    }
    return { success: true, found: true, selector, elementId: libEl?.id, name: libEl?.name, matchCount, element: obj };
  });

  reg('browser.waitLoad', async (ctx) => {
    const state = ctx.config.state || 'load';
    const timeout = Number(ctx.config.timeout ?? 30000);
    const browser = getBrowser();
    const tp = await resolvePageId(ctx);
    if (!browser?.waitForLoad || !tp) { ctx.log('warn', '⚠️ 等待页面加载需要可操作的网页对象'); return { success: false, state };
    }
    try {
      const res = await browser.waitForLoad(tp, state, timeout > 0 ? timeout : 30000);
      if (res?.success) ctx.log('success', `✅ 页面已就绪（${res.state}）`);
      else ctx.log('warn', `⚠️ 等待页面加载失败：${res?.error || '超时'}`);
      return { success: !!res?.success, state: String(res?.state || state) };
    } catch (err: any) {
      ctx.log('warn', `⚠️ 等待页面加载失败：${err.message}`);
      return { success: false, state, error: err.message };
    }
  });
}
