/**
 * 元素对象 / 网页对象的解析（唯一实现处）。
 *
 * 影刀式的用法是「先有固定的元素对象，再让组件引用它」，而不是每个组件各写一份选择器。
 * 落在这份代码里的三条规则：
 *  1. 组件配置里若带元素对象引用（elementId / sourceSelectorId / targetSelectorId），
 *     以元素库当前的选择器为准 —— 重拾一次，所有引用它的组件同时生效；
 *  2. 没有引用时，选择器字段可以直接写选择器，也可以写 {{元素变量}}（「获取元素对象」产出的
 *     元素对象），后者取对象里的 selector；
 *  3. 网页对象（「获取网页对象」产出的 { pageId, ... }）可以写进任何 pageId 字段，也可写 {{网页变量}}。
 *
 * 解析集中在这里，执行器只读解析后的 config.selector / config.pageId，不需要各自处理引用。
 */
import { ElementObject, PageObject, RpaElement } from '../types';

/** 支持元素对象的配置字段（与各组件定义里的属性名一致） */
export const ELEMENT_PROPS = ['selector', 'sourceSelector', 'targetSelector'] as const;

/** 字段 → 元素对象引用键：selector 用历史键名 elementId，其余用 <字段>Id */
export function elementRefKey(prop: string): string {
  return prop === 'selector' ? 'elementId' : `${prop}Id`;
}

/** 形如 {{xxx}} 的整串表达式（引擎解析失败时会原样留下，需要明确告警而不是当成选择器） */
const UNRESOLVED_EXPR = /^\s*\{\{[^{}]+\}\}\s*$/;

export interface SelectorRef {
  selector: string;
  selectorType: string;
  /** 命中的元素对象（用于日志里显示名字） */
  element?: { id?: string; name: string };
  /** 相似元素组取第几个（1 起；0/未填 = 第 1 个） */
  index?: number;
  /** 这个引用是不是相似元素组（日志里提示用户能用「第几个」） */
  similar?: boolean;
  warning?: string;
}

/**
 * 「第几个」字段名：与元素字段一一对应（selector → selectorIndex，sourceSelector → sourceSelectorIndex）。
 * 组件上写 `{{i}}`（For 循环变量）即可循环操作列表每一项。
 */
export function elementIndexKey(prop: string): string {
  return `${prop}Index`;
}

/** 把「第几个」的值解成 1 起的整数；空/0/非法 → 1 */
export function resolveElementIndex(value: any): number {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/** 把变量传进来的元素对象（{{元素变量}}）识别出来 */
export function asElementObject(value: any): ElementObject | null {
  if (value && typeof value === 'object' && typeof value.selector === 'string' && value.selector.trim()) {
    return value as ElementObject;
  }
  return null;
}

/** 把变量传进来的网页对象（{{网页变量}}）识别出来 */
export function asPageObject(value: any): PageObject | null {
  if (value && typeof value === 'object' && typeof value.pageId === 'string' && value.pageId) {
    return value as PageObject;
  }
  return null;
}

/**
 * 解析单个元素字段 → 真实选择器。返回 null = 该字段没配（交由各执行器报「缺少选择器」）。
 */
export function resolveSelectorRef(
  config: Record<string, any> | undefined,
  prop: string,
  elements?: RpaElement[],
): SelectorRef | null {
  if (!config) return null;
  const refKey = elementRefKey(prop);
  // 无论填没填都读一次元素对象引用：面板上选过才算引用，未填时为 undefined
  const refId = config[refKey];
  const raw = config[prop];
  const typeKey = `${prop}Type`;
  const explicitType = config[typeKey] || config.selectorType || 'css';

  // 「第几个」：节点自己填的优先（写 {{i}} 就能循环），否则用元素对象自带的
  const explicitIndex = config[elementIndexKey(prop)];
  const indexFromConfig = explicitIndex === undefined || explicitIndex === null || String(explicitIndex).trim() === ''
    ? undefined
    : resolveElementIndex(explicitIndex);

  // 1) 元素对象引用（元素库）
  if (typeof refId === 'string' && refId.trim()) {
    const el = (elements || []).find(e => e.id === refId);
    if (el) {
      return {
        selector: el.selector,
        selectorType: el.selectorType,
        element: { id: el.id, name: el.name },
        similar: el.similar === true,
        index: indexFromConfig ?? (el.similar ? 1 : undefined),
      };
    }
    const fallback = typeof raw === 'string' && raw.trim() && !UNRESOLVED_EXPR.test(raw) ? raw.trim() : '';
    if (fallback) {
      return {
        selector: fallback,
        selectorType: explicitType,
        warning: `元素对象「${refId}」已不在元素库（可能被删除），本次先用本节点里的选择器 ${fallback}`,
      };
    }
    return {
      selector: '',
      selectorType: explicitType,
      warning: `元素对象已不在元素库（${refId}）：请重新选择或拾取元素`,
    };
  }

  // 2) 变量传进来的元素对象
  const obj = asElementObject(raw);
  if (obj) {
    return {
      selector: obj.selector,
      selectorType: obj.selectorType || 'css',
      element: { id: obj.elementId, name: obj.name || obj.selector },
      similar: obj.similar === true,
      index: indexFromConfig ?? (obj.index !== undefined ? resolveElementIndex(obj.index) : (obj.similar ? 1 : undefined)),
    };
  }

  // 3) 手写选择器
  if (typeof raw === 'string' && raw.trim()) {
    if (UNRESOLVED_EXPR.test(raw)) {
      return {
        selector: '',
        selectorType: explicitType,
        warning: `元素变量没有取到值：${raw.trim()}（请确认前面的「获取元素对象」已运行且变量名一致）`,
      };
    }
    return { selector: raw.trim(), selectorType: explicitType, index: indexFromConfig };
  }

  return null;
}

/** 解析网页对象字段 → pageId 字符串 */
export function resolvePageRef(value: any): { pageId?: string; warning?: string } {
  const obj = asPageObject(value);
  if (obj) return { pageId: obj.pageId };
  if (typeof value === 'string' && value.trim()) {
    if (UNRESOLVED_EXPR.test(value)) {
      return { warning: `网页变量没有取到值：${value.trim()}（请确认前面的「获取网页对象」已运行且变量名一致）` };
    }
    return { pageId: value.trim() };
  }
  return {};
}

export interface ResolvedRefs {
  config: Record<string, any>;
  /** 命中的元素对象/网页对象（info 级日志） */
  notices: string[];
  /** 引用失效等需要用户处理的问题（warn 级日志） */
  warnings: string[];
}

/** 字段中文名（日志里让用户看清是哪个字段） */
const PROP_LABEL: Record<string, string> = {
  selector: '元素',
  sourceSelector: '源元素',
  targetSelector: '目标元素',
};

/** 把「第几个」写回配置（组件执行器只需读 config.selectorIndex） */
export function applyElementIndex(config: Record<string, any>, prop: string, index?: number): void {
  if (index === undefined) return;
  config[elementIndexKey(prop)] = index;
}

/**
 * 组件执行前的统一解析：把元素对象引用/元素对象变量/网页对象变量换成可直接用的
 * selector + selectorType + pageId。各执行器保持原来的读法不变。
 */
export function applyElementRefs(
  config: Record<string, any> | undefined,
  elements?: RpaElement[],
): ResolvedRefs {
  // 引用/变量一律从原始配置上读（解析结果写进副本），保证「组件到底读了哪些配置项」一目了然
  const src: Record<string, any> = config || {};
  const out: Record<string, any> = { ...src };
  const has = (k: string) => Object.prototype.hasOwnProperty.call(src, k);
  const notices: string[] = [];
  const warnings: string[] = [];

  // 只处理本组件真的声明了的元素字段（配置里既没选择器也没元素对象引用就不去碰它）
  for (const prop of ELEMENT_PROPS) {
    if (!has(prop) && !has(elementRefKey(prop))) continue;
    const ref = resolveSelectorRef(src, prop, elements);
    if (!ref) continue;
    if (ref.warning) warnings.push(ref.warning);
    if (!ref.selector) continue;
    out[prop] = ref.selector;
    out[`${prop}Type`] = ref.selectorType;
    if (prop === 'selector') out.selectorType = ref.selectorType;
    // 相似元素组：把序号一并写回，执行器只读 config.selectorIndex（1 起）
    applyElementIndex(out, prop, ref.index);
    if (ref.element) {
      const nth = ref.similar && ref.index && ref.index > 1 ? `（第 ${ref.index} 个）` : (ref.similar ? '（第 1 个）' : '');
      notices.push(`🔗 ${PROP_LABEL[prop] || prop}：元素对象「${ref.element.name}」→ ${ref.selector}${nth}`);
    } else if (ref.similar && ref.index) {
      notices.push(`🔗 ${PROP_LABEL[prop] || prop}：相似元素 → ${ref.selector}（第 ${ref.index} 个）`);
    }
  }

  if (has('pageId')) {
    const page = resolvePageRef(src.pageId);
    if (page.warning) warnings.push(page.warning);
    if (page.pageId !== undefined) out.pageId = page.pageId;
    else delete out.pageId; // 变量没取到值时不要留下 {{xxx}} 当成页面 ID
  }

  return { config: out, notices, warnings };
}
