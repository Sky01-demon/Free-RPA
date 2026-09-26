/**
 * 智能定位器生成器（单一源码，三处共用）：
 * 1. 内置拾取器（PICKER_SCRIPT 注入页面，经 toString 序列化）
 * 2. 浏览器插件（esbuild IIFE 构建为 browser-extension/smart-locator.js）
 * 3. 运行时兜底定位
 *
 * 算法参考 Selector Genie / 影刀：
 * - ID 稳定性分析（动态 ID 自动降级为 starts-with/contains 前缀策略）
 * - XPath 字面量转义（concat 处理混合引号）
 * - 高价值属性置信度（data-testid > name > aria-label ...）
 * - 直接文本多策略（text() / normalize-space / contains / starts-with）
 * - 父上下文与语义地标（nav/main/form ...）
 * - 相似元素组检测（同类兄弟数量，供列表提取参考）
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
export function __rpaSmartLocators(el: any): any {
  const doc: any = el.ownerDocument || (typeof document !== 'undefined' ? document : null);
  if (!el || el.nodeType !== 1 || !doc) return null;

  function xpLit(v: any): string {
    const s = String(v);
    if (s.indexOf("'") === -1) return "'" + s + "'";
    if (s.indexOf('"') === -1) return '"' + s + '"';
    return "concat('" + s.split("'").join("', \"'\", '") + "')";
  }
  function cssEsc(s: string): string {
    return String(s).replace(/([^a-zA-Z0-9_-])/g, '\\$1');
  }
  function countCss(sel: string): number {
    try { return doc.querySelectorAll(sel).length; } catch (e) { return -1; }
  }
  function countXp(sel: string): number {
    try { return doc.evaluate('count(' + sel + ')', doc, null, XPathResult.NUMBER_TYPE, null).numberValue; } catch (e) { return -1; }
  }

  const out: any[] = [];
  function push(list: any[], label: string, selector: string, type: string, confidence: number) {
    if (!selector) return;
    selector = String(selector).trim();
    if (!selector) return;
    for (let i = 0; i < list.length; i++) {
      if (list[i].selector === selector && list[i].type === type) return;
    }
    list.push({
      label, selector, type, confidence,
      matchCount: type === 'xpath' ? countXp(selector) : countCss(selector),
    });
  }

  const tag = el.tagName ? el.tagName.toLowerCase() : '';
  if (!tag) return null;
  const id = el.id || '';

  // 稳定 class（过滤哈希/模块类）
  const stableCls: string[] = [];
  if (el.classList) {
    for (let ci = 0; ci < el.classList.length && stableCls.length < 3; ci++) {
      const c = el.classList[ci];
      if (!/^[a-f0-9]{6,}$/i.test(c) && !/\d{5,}/.test(c) && c.length <= 40) stableCls.push(c);
    }
  }

  // 相似元素组：父容器下同类兄弟数量
  let similarGroup = 0;
  if (el.parentElement) {
    const sibs = el.parentElement.children;
    let sameTag = 0;
    for (let si = 0; si < sibs.length; si++) {
      if (sibs[si].tagName === el.tagName) sameTag++;
    }
    if (sameTag > 1) similarGroup = sameTag;
  }

  /**
   * 相似元素组定位器：一个选择器匹配整组同类元素（影刀式列表项）。
   *
   * 只给「能选中整组、且包含被点的这个」的候选：父容器用 id / 稳定 class 锁定，
   * 匹配数必须 ≥ 2 且从 2 到 6 试到真实数量为止——宁可给不出，也不给一个会点多/点错的组。
   */
  function buildGroup(): any {
    if (!similarGroup || similarGroup < 2 || !el.parentElement) return null;
    const parent = el.parentElement;
    const tagName = el.tagName.toLowerCase();
    const parentId = parent.id && /^[A-Za-z][\w-:.]*$/.test(parent.id) ? parent.id : '';
    const parentCls: string[] = [];
    if (parent.classList) {
      for (let ci = 0; ci < parent.classList.length && parentCls.length < 2; ci++) {
        const c = parent.classList[ci];
        if (!/^[a-f0-9]{6,}$/i.test(c) && !/\d{5,}/.test(c) && c.length <= 40) parentCls.push(c);
      }
    }
    const attempts: { label: string; selector: string; type: string; confidence: number }[] = [];
    if (parentId) {
      attempts.push({ label: '相似元素组（父 ID）', selector: '#' + cssEsc(parentId) + ' > ' + tagName, type: 'css', confidence: 90 });
    }
    if (parentCls.length) {
      attempts.push({ label: '相似元素组（父类）', selector: parent.tagName.toLowerCase() + '.' + parentCls.map(cssEsc).join('.') + ' > ' + tagName, type: 'css', confidence: 80 });
    }
    if (parentId) {
      attempts.push({ label: '相似元素组（父 ID · XPath）', selector: '//*[@id=' + xpLit(parentId) + ']/' + tagName, type: 'xpath', confidence: 85 });
    } else if (parentCls.length) {
      attempts.push({ label: '相似元素组（父类 · XPath）', selector: '//*[contains(@class, ' + xpLit(parentCls[0]) + ')]/' + tagName, type: 'xpath', confidence: 75 });
    }
    for (let ai = 0; ai < attempts.length; ai++) {
      const a = attempts[ai];
      const count = a.type === 'xpath' ? countXp(a.selector) : countCss(a.selector);
      if (count < 2) continue;
      // 必须真的包含被点的那个元素，否则这个「组」是错的
      let contains = false;
      try {
        const list: any[] = [];
        if (a.type === 'xpath') {
          const r = doc.evaluate(a.selector, doc, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
          for (let i = 0; i < r.snapshotLength; i++) list.push(r.snapshotItem(i));
        } else {
          const nodes = doc.querySelectorAll(a.selector);
          for (let i = 0; i < nodes.length; i++) list.push(nodes[i]);
        }
        contains = list.indexOf(el) !== -1;
      } catch (e) { contains = false; }
      if (!contains) continue;
      return { label: a.label, selector: a.selector, type: a.type, confidence: a.confidence, matchCount: count };
    }
    return null;
  }
  const group = buildGroup();

  // ===== CSS 候选 =====
  if (id && /^[A-Za-z][\w-:.]*$/.test(id)) push(out, 'ID', '#' + cssEsc(id), 'css', 95);
  const nm = el.getAttribute('name');
  if (nm) push(out, 'Name', tag + '[name="' + nm.replace(/"/g, '\\"') + '"]', 'css', 90);
  const cssAttrs = ['data-testid', 'data-test', 'data-qa', 'aria-label', 'placeholder', 'title'];
  for (let ai = 0; ai < cssAttrs.length; ai++) {
    const av = el.getAttribute(cssAttrs[ai]);
    if (av) {
      push(out, cssAttrs[ai],
        tag + '[' + cssAttrs[ai] + '="' + av.replace(/"/g, '\\"') + '"]', 'css',
        cssAttrs[ai] === 'data-testid' ? 95 : 85);
    }
  }
  if (stableCls.length) push(out, 'Class', tag + '.' + stableCls.map(cssEsc).join('.'), 'css', 80);
  // 结构路径（CSS Path 兜底）
  (function () {
    const parts: string[] = [];
    let cur: any = el, depth = 0;
    while (cur && cur.nodeType === 1 && depth < 6) {
      let part = cur.tagName.toLowerCase();
      if (cur.id && /^[A-Za-z][\w-:.]*$/.test(cur.id)) { parts.unshift('#' + cssEsc(cur.id)); break; }
      const par = cur.parentElement;
      if (par) {
        let tot = 0, idx = 1;
        for (let q = 0; q < par.children.length; q++) {
          if (par.children[q].tagName === cur.tagName) {
            if (par.children[q] === cur) idx = tot + 1;
            tot++;
          }
        }
        if (tot > 1) part += ':nth-of-type(' + idx + ')';
      }
      parts.unshift(part);
      cur = cur.parentElement;
      depth++;
    }
    if (parts.length) push(out, 'CSS 路径', parts.join(' > '), 'css', 50);
  })();

  // ===== 智能 XPath（Genie 式）=====
  // 1) ID 稳定性分析
  if (id) {
    const raw = String(id).trim();
    let dyn: string | null = null;
    if (/^(?:id-|_)?\d+$/.test(raw)) {
      dyn = null; // 纯数字 ID 无法挽救
    } else {
      const m1 = raw.match(/^(.*?)[-_:](\d{2,})$/);
      if (m1 && m1[1] && m1[1].length >= 3 && /[a-z]/i.test(m1[1])) dyn = m1[1];
      else {
        const m2 = raw.match(/^(.*?)(\d{4,})$/);
        if (m2 && m2[1] && m2[1].length >= 3 && /[a-z]/i.test(m2[1])) dyn = m2[1];
        else if (/\d{4,}/.test(raw)) {
          const pre = raw.split(/\d{4,}/)[0];
          dyn = (pre && pre.length >= 3 && /[a-z]/i.test(pre)) ? pre : null;
        }
      }
    }
    if (dyn) {
      push(out, 'ID 前缀 [starts-with·动态]', '//' + tag + '[starts-with(@id, ' + xpLit(dyn) + ')]', 'xpath', 92);
      push(out, 'ID 包含 [contains·动态]', '//' + tag + '[contains(@id, ' + xpLit(dyn) + ')]', 'xpath', 90);
      push(out, 'ID [可能动态]', '//' + tag + '[@id=' + xpLit(raw) + ']', 'xpath', 75);
    } else {
      push(out, 'ID [唯一]', '//' + tag + '[@id=' + xpLit(raw) + ']', 'xpath', 95);
    }
  }

  // 2) 高价值属性
  const xpAttrs: [string, number][] = [
    ['data-testid', 95], ['name', 90], ['aria-label', 85], ['placeholder', 85],
    ['alt', 90], ['href', 85], ['title', 80], ['src', 80], ['role', 75], ['type', 70], ['value', 70],
  ];
  for (let xi = 0; xi < xpAttrs.length; xi++) {
    const an = xpAttrs[xi][0], ac = xpAttrs[xi][1];
    const av = el.getAttribute(an);
    if (av && av.length <= 120) {
      push(out, an + ' [属性]', '//' + tag + '[@' + an + '=' + xpLit(av) + ']', 'xpath', ac);
    }
  }

  // 3) 直接文本多策略
  let directText = '';
  if (el.childNodes) {
    const dt: string[] = [];
    for (let di = 0; di < el.childNodes.length; di++) {
      if (el.childNodes[di].nodeType === 3) {
        const t = (el.childNodes[di].textContent || '').trim();
        if (t) dt.push(t);
      }
    }
    directText = dt.join(' ').trim();
  }
  const fullText = (el.textContent || '').trim().replace(/\s+/g, ' ');
  if (directText && directText.length <= 50) {
    push(out, '文本 [精确]', '//' + tag + '[text()=' + xpLit(directText) + ']', 'xpath', 85);
    push(out, '文本 [normalize-space]', '//' + tag + '[normalize-space(text())=' + xpLit(directText) + ']', 'xpath', 80);
    if (directText.length > 10) {
      push(out, '文本 [contains]', '//' + tag + '[contains(text(), ' + xpLit(directText.substring(0, 20)) + ')]', 'xpath', 70);
    }
    if (directText.length > 5) {
      push(out, '文本 [starts-with]', '//' + tag + '[starts-with(text(), ' + xpLit(directText.substring(0, 15)) + ')]', 'xpath', 75);
    }
  } else if (!directText && fullText && fullText.length <= 50) {
    push(out, '全文 [normalize-space]', '//' + tag + '[normalize-space()=' + xpLit(fullText) + ']', 'xpath', 65);
  }

  // 4) 父上下文（ID / data-testid）
  let parent: any = el.parentElement;
  while (parent && parent !== doc.body) {
    if (parent.id) {
      push(out, '父 ID 上下文', '//*[@id=' + xpLit(parent.id) + ']//' + tag, 'xpath', 85);
      push(out, '父 ID 直接子级', '//*[@id=' + xpLit(parent.id) + ']/' + tag, 'xpath', 80);
      break;
    }
    const tid = parent.getAttribute ? parent.getAttribute('data-testid') : null;
    if (tid) {
      push(out, '父 testid 上下文', '//*[@data-testid=' + xpLit(tid) + ']//' + tag, 'xpath', 90);
      break;
    }
    parent = parent.parentElement;
  }

  // 5) 语义地标上下文
  const landmarks = ['nav', 'main', 'aside', 'header', 'footer', 'form', 'section', 'article'];
  parent = el.parentElement;
  while (parent && parent !== doc.body) {
    const pt = parent.tagName ? parent.tagName.toLowerCase() : '';
    if (landmarks.indexOf(pt) !== -1) {
      push(out, '语义地标上下文', '//' + pt + '//' + tag, 'xpath', 80);
      if (parent.classList && parent.classList.length) {
        for (let li = 0; li < parent.classList.length; li++) {
          const lc = parent.classList[li];
          if (!/^[a-f0-9]{6,}$/i.test(lc) && !/\d{5,}/.test(lc)) {
            push(out, '地标+类上下文', '//' + pt + '[contains(@class, ' + xpLit(lc) + ')]//' + tag, 'xpath', 85);
            break;
          }
        }
      }
      break;
    }
    parent = parent.parentElement;
  }

  // 6) 父类上下文
  parent = el.parentElement;
  if (parent && parent.classList && parent.classList.length) {
    for (let pi = 0; pi < parent.classList.length; pi++) {
      const pc = parent.classList[pi];
      if (!/^[a-f0-9]{6,}$/i.test(pc) && !/\d{5,}/.test(pc)) {
        push(out, '父类上下文', '//*[contains(@class, ' + xpLit(pc) + ')]//' + tag, 'xpath', 75);
        break;
      }
    }
  }

  // best：页面唯一且置信度最高
  let best: any = null;
  for (let bi = 0; bi < out.length; bi++) {
    if (out[bi].matchCount === 1 && (!best || out[bi].confidence > best.confidence)) best = out[bi];
  }
  if (!best) {
    for (let bj = 0; bj < out.length; bj++) {
      if (out[bj].matchCount > 1 && (!best || out[bj].confidence > best.confidence)) best = out[bj];
    }
  }
  if (!best && out.length) best = out[0];

  // 候选排序：唯一 > 匹配数少 > 置信度高
  out.sort(function (a: any, b: any) {
    const ua = a.matchCount === 1 ? 1 : 0, ub = b.matchCount === 1 ? 1 : 0;
    if (ua !== ub) return ub - ua;
    const ca = a.matchCount > 0 ? a.matchCount : 9999;
    const cb = b.matchCount > 0 ? b.matchCount : 9999;
    if (ca !== cb) return ca - cb;
    return b.confidence - a.confidence;
  });

  const attrsObj: Record<string, string> = {};
  if (el.attributes) {
    for (let k = 0; k < el.attributes.length; k++) {
      attrsObj[el.attributes[k].name] = el.attributes[k].value;
    }
  }

  return {
    candidates: out,
    best: best ? { selector: best.selector, type: best.type, matchCount: best.matchCount, label: best.label } : null,
    /** 相似元素组定位器（拾取列表项时给得出，否则 null） */
    group,
    similarGroup,
    tag, id, name: el.getAttribute('name') || '', classes: stableCls,
    text: fullText.substring(0, 80), attrs: attrsObj,
    pageUrl: (doc.defaultView && doc.defaultView.location) ? doc.defaultView.location.href : '',
  };
}

// 浏览器环境挂载（插件经 esbuild IIFE 构建后由此暴露全局）
if (typeof window !== 'undefined') {
  (window as any).__rpaSmartLocators = __rpaSmartLocators;
}
// Node/CJS 环境导出（主进程注入 PICKER_SCRIPT 时经 toString 序列化）
if (typeof module !== 'undefined' && (module as any).exports !== undefined) {
  (module as any).exports = __rpaSmartLocators;
}
