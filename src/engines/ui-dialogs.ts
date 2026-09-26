/**
 * 窗口内对话框（输入框 / 选择框 / 自定义表单）的单一所有者。
 *
 * 为什么在渲染端而不是主进程原生 dialog：
 * - 「自定义对话框」要按用户配置渲染任意字段（多行文本、下拉、多选、必填校验），
 *   原生 dialog 做不到；渲染端本来就是 React + AntD，一个 Modal 就是全部实现。
 * - 流程引擎跑在渲染端，弹窗结果直接 resolve 给执行器，不跨进程。
 * - 同一个宿主在「编辑器」和「机器人运行器（导出的 exe）」里都挂载，两处行为一致。
 *
 * 没有宿主时（无 GUI 自测 / 组件体检 / 命令行）**立即**返回「已取消」，
 * 绝不让流程挂在一个永远不出现的弹窗上。
 */
import { useSyncExternalStore } from 'react';

export type DialogFieldType = 'text' | 'password' | 'number' | 'textarea' | 'select' | 'checkbox';

export interface DialogField {
  label: string;
  type: DialogFieldType;
  defaultValue: string;
  options: string[];
  required: boolean;
}

export interface FieldSpecResult {
  fields: DialogField[];
  errors: string[];
}

export interface DialogResult {
  ok: boolean;
  /** input：文本值；select：单选取值 / 多选数组 */
  value?: any;
  /** form：{ 字段名: 值 } */
  values?: Record<string, any> | null;
}

export interface DialogRequest {
  id: string;
  kind: 'input' | 'select' | 'form';
  title: string;
  message?: string;
  inputType?: 'text' | 'password' | 'textarea';
  defaultValue?: string;
  required?: boolean;
  options?: string[];
  multiple?: boolean;
  fields?: DialogField[];
  width?: number;
  resolve: (result: DialogResult) => void;
}

const FIELD_TYPES: DialogFieldType[] = ['text', 'password', 'number', 'textarea', 'select', 'checkbox'];
const TRUTHY = /^(是|true|1|y|yes|✓)$/i;
const CANCELED: DialogResult = { ok: false, value: '', values: null };

/**
 * 「字段定义」文本 → 字段列表。每行一个字段：
 *   标签 | 类型 | 默认值 | 选项（仅 select，逗号分隔） | 必填（是/否）
 *
 * 列是可省的：只写标签就是单行文本；非下拉字段没有「选项」那列，
 * 所以「是」写在第 4 列（下拉则是第 5 列）。解析错误逐行报出来，不静默丢弃。
 */
export function parseFormFields(raw: unknown): FieldSpecResult {
  const lines = String(raw ?? '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  const fields: DialogField[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();

  lines.forEach((line, i) => {
    const parts = line.split('|').map((s) => s.trim());
    const label = parts[0];
    if (!label) {
      errors.push(`第 ${i + 1} 行：缺少字段名`);
      return;
    }
    if (seen.has(label)) {
      errors.push(`第 ${i + 1} 行：字段名「${label}」重复（字段名就是结果里的键，必须唯一）`);
      return;
    }
    const typeRaw = (parts[1] || 'text').toLowerCase();
    if (!FIELD_TYPES.includes(typeRaw as DialogFieldType)) {
      errors.push(`第 ${i + 1} 行：类型「${parts[1]}」不认识（可用 ${FIELD_TYPES.join(' / ')}）`);
      return;
    }
    const type = typeRaw as DialogFieldType;
    const rawDefault = parts[2] ?? '';
    const options = type === 'select'
      ? (parts[3] || rawDefault).split(/[,，]/).map((s) => s.trim()).filter(Boolean)
      : [];
    if (type === 'select' && options.length === 0) {
      errors.push(`第 ${i + 1} 行：下拉字段「${label}」没有可选值（第 4 列用逗号分隔）`);
      return;
    }
    seen.add(label);
    fields.push({
      label,
      type,
      defaultValue: type === 'select' ? (options.includes(rawDefault) ? rawDefault : options[0]) : rawDefault,
      options,
      required: TRUTHY.test((type === 'select' ? parts[4] : parts[3]) || ''),
    });
  });

  if (!fields.length && !errors.length) {
    errors.push('字段定义是空的：每行写一个字段，例如「用户名|text||是」');
  }
  return { fields, errors };
}

/** 表单字段的初始值（按类型给出正确的 JS 类型，而不是一律字符串） */
export function initialFieldValues(fields: DialogField[]): Record<string, any> {
  const values: Record<string, any> = {};
  for (const f of fields) {
    if (f.type === 'checkbox') values[f.label] = TRUTHY.test(f.defaultValue);
    else if (f.type === 'number') {
      const n = Number(f.defaultValue);
      values[f.label] = f.defaultValue === '' || Number.isNaN(n) ? null : n;
    } else values[f.label] = f.defaultValue;
  }
  return values;
}

/** 把宿主里收集到的值按类型归一化（数字变 number、勾选变 boolean） */
export function coerceFieldValues(fields: DialogField[], raw: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const f of fields) {
    const v = raw[f.label];
    if (f.type === 'checkbox') out[f.label] = v === true || TRUTHY.test(String(v));
    else if (f.type === 'number') {
      const n = Number(v);
      out[f.label] = v === '' || v === null || v === undefined || Number.isNaN(n) ? null : n;
    } else out[f.label] = v === null || v === undefined ? '' : String(v);
  }
  return out;
}

/** 「选项」文本：支持 {{列表变量}}（数组）或一行一个 / 逗号分隔的字面量 */
export function parseDialogOptions(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((o) => String(o)).filter((o) => o !== '');
  const text = String(raw ?? '').trim();
  if (!text) return [];
  if (/^[[{]/.test(text)) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed.map((o) => String(o));
    } catch { /* 落到下面的文本切分 */ }
  }
  return text.split(/\r?\n|[,，]/).map((s) => s.trim()).filter(Boolean);
}

// ==================== 请求队列（宿主挂载状态 + 一次一个） ====================

let queue: DialogRequest[] = [];
let hostMounted = false;
let snapshot: DialogRequest | null = null;
const listeners = new Set<() => void>();

function emit() {
  snapshot = queue[0] ?? null;
  for (const l of listeners) l();
}

export function subscribeDialog(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getActiveDialog(): DialogRequest | null {
  return snapshot;
}

/** 宿主（DialogHost）挂载/卸载时告知，决定弹窗能不能真的出现 */
export function setDialogHostMounted(mounted: boolean) {
  hostMounted = mounted;
}

export function isDialogHostMounted(): boolean {
  return hostMounted;
}

function enqueue(request: Omit<DialogRequest, 'id' | 'resolve'>): Promise<DialogResult> {
  if (!hostMounted) {
    return Promise.resolve({ ...CANCELED });
  }
  return new Promise<DialogResult>((resolve) => {
    queue = [...queue, { ...request, id: `dlg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, resolve }];
    emit();
  });
}

export function settleDialog(id: string, result: DialogResult): void {
  const req = queue[0];
  if (!req) return;
  // 只认队首：迟到的 settle（比如关闭后重放）不会误结掉下一个弹窗
  if (id !== req.id) return;
  queue = queue.slice(1);
  emit();
  req.resolve(result);
}

// ==================== 组件用的三个入口 ====================

export function requestInput(opts: {
  title: string; message?: string; inputType?: 'text' | 'password' | 'textarea';
  defaultValue?: string; required?: boolean; width?: number;
}): Promise<DialogResult & { value: string }> {
  return enqueue({ kind: 'input', ...opts }).then((r) => ({ ...r, value: r.value ?? '' }));
}

export function requestSelect(opts: {
  title: string; message?: string; options: string[]; multiple?: boolean; width?: number;
}): Promise<DialogResult> {
  return enqueue({ kind: 'select', ...opts });
}

export function requestForm(opts: {
  title: string; fields: DialogField[]; width?: number;
}): Promise<DialogResult> {
  return enqueue({ kind: 'form', ...opts });
}

/** DialogHost 用的 hook：当前该显示哪个弹窗（没有就是 null） */
export function useActiveDialog(): DialogRequest | null {
  return useSyncExternalStore(subscribeDialog, getActiveDialog, getActiveDialog);
}

// ==================== 消息提示（Toast：不阻塞流程） ====================

export interface ToastNotice {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

let toasts: ToastNotice[] = [];
const toastListeners = new Set<() => void>();

function emitToasts() {
  for (const l of toastListeners) l();
}

export function subscribeToasts(listener: () => void): () => void {
  toastListeners.add(listener);
  return () => { toastListeners.delete(listener); };
}

export function getToasts(): ToastNotice[] {
  return toasts;
}

/** 弹一条会自动消失的提示；秒数到点自动移除（流程不等待它） */
export function pushToast(type: ToastNotice['type'], message: string, seconds = 3): boolean {
  if (!hostMounted) return false;
  const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  toasts = [...toasts, { id, type, message }];
  emitToasts();
  const ms = Math.min(60, Math.max(1, Number(seconds) || 3)) * 1000;
  setTimeout(() => dismissToast(id), ms);
  return true;
}

export function dismissToast(id: string): void {
  const next = toasts.filter((t) => t.id !== id);
  if (next.length === toasts.length) return;
  toasts = next;
  emitToasts();
}

export function useToasts(): ToastNotice[] {
  return useSyncExternalStore(subscribeToasts, getToasts, getToasts);
}
