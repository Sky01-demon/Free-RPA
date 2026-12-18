/**
 * 界面偏好（编辑模式、主题这类「记住了下次还这样」的设置）的读写。
 *
 * 统一包一层：Node 自测里没有 localStorage，Electron 的某些加载方式也可能抛异常，
 * 读写失败一律退回默认值，不能让界面起不来。
 */
export function loadPref(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export function savePref(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* 写不进去就每次用默认值，不影响使用 */ }
}
