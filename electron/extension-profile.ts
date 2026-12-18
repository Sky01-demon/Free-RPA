/**
 * 拾取浏览器专用配置（profile）的维护：把插件固定到工具栏 + 让扩展脚本缓存跟着版本走。
 *
 * 为什么单独抽出来：这两件事都直接决定「启动拾取浏览器后能不能立刻用插件」，
 * 而且都出过真机问题 —— 放在纯函数模块里，自测可以拿临时目录反复验证。
 *
 * 【真机问题一】工具栏上看不到插件
 *   manifest.json 原来没有声明 icons / action.default_icon，Chromium 就只把扩展当成
 *   「装在后台的东西」，工具栏上什么也不显示，用户当然以为「没有插件」。
 *   现在 manifest 带了图标，并且启动前把扩展 ID 写进 profile 的 extensions.pinned_extensions，
 *   让靶心图标直接固定在右上角工具栏（已用 chrome.action.getUserSettings().isOnToolbar 验证）。
 *
 * 【真机问题二】插件偶发「连不上 / 一直不起」
 *   旧实现每次启动浏览器前都无条件删掉 `Default/Service Worker/ScriptCache`。
 *   但 Service Worker 的注册记录（Database）还在、脚本缓存却没了，Chromium 首次启动 worker
 *   会失败（日志 `DidStartWorkerFail ... : 5`），而且这一整次浏览器会话里都不会自己恢复 ——
 *   表现就是「浏览器打开了，但插件一直连不上」。
 *   实测：只删 ScriptCache 3 次有 1 次起不来；整目录 `Default/Service Worker` 一起清 5/5 都能瞬间启动；
 *   同一个版本不清缓存 4/4 正常。所以这里改为：
 *     - 版本没变：什么都不动；
 *     - 插件源码指纹变了（升级/重装）：整个 `Service Worker` 目录一起清（注册记录与脚本缓存保持一致）。
 *   指纹用 plugin-host/source.hash（ensureExtensionPackage 每次重建插件时写入）判断。
 */
import * as fs from 'fs';
import * as path from 'path';

/** profile 下 Default/Preferences 的路径 */
export function profilePrefsPath(profileDir: string): string {
  return path.join(profileDir, 'Default', 'Preferences');
}

/** 读取已固定在工具栏的扩展 ID 列表（读不到返回空数组） */
export function readPinnedExtensions(profileDir: string): string[] {
  try {
    const file = profilePrefsPath(profileDir);
    if (!fs.existsSync(file)) return [];
    const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
    const list = data?.extensions?.pinned_extensions;
    return Array.isArray(list) ? list.filter((x: any) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * 把扩展固定到浏览器工具栏（写 profile 的 extensions.pinned_extensions）。
 * 只在浏览器未运行时调用（启动前），不会和运行中的进程抢写配置。
 * 返回 true 表示配置里已经包含该扩展；失败时返回 false（不抛错，启动流程继续）。
 */
export function pinExtensionToToolbar(profileDir: string, appId: string): boolean {
  const id = String(appId || '').trim();
  if (!id) return false;
  try {
    const file = profilePrefsPath(profileDir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    let data: any = {};
    if (fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed;
      } catch {
        data = {};
      }
    }
    const ext = (data.extensions && typeof data.extensions === 'object' && !Array.isArray(data.extensions))
      ? data.extensions
      : (data.extensions = {});
    const list: string[] = Array.isArray(ext.pinned_extensions)
      ? ext.pinned_extensions.filter((x: any) => typeof x === 'string')
      : [];
    if (!list.includes(id)) list.push(id);
    ext.pinned_extensions = list;
    // 只改这一个键，其余配置原样写回
    fs.writeFileSync(file, JSON.stringify(data), 'utf-8');
    return true;
  } catch {
    return false;
  }
}

/** 记录上次启动时同步过的插件源码指纹（放在 profile 根目录） */
export function extensionCacheMarkerPath(profileDir: string): string {
  return path.join(profileDir, 'rpa-ext-cache.hash');
}

export interface CacheSyncResult {
  /** 是否真的清掉了旧的扩展缓存 */
  reset: boolean;
  reason: 'unchanged' | 'first-sync' | 'extension-updated' | 'no-fingerprint';
}

/**
 * 让拾取浏览器的扩展脚本缓存与当前插件版本保持一致。
 *
 * - 指纹没变：不动任何东西（避免上面「真机问题二」的偶发起不来）；
 * - 指纹变了 / 首次启动：清掉整个 `Default/Service Worker` 目录（注册记录 + 脚本缓存），
 *   再把新指纹写进标记文件。这样 Chromium 会按当前插件重新注册，SW 能稳定启动。
 */
export function syncExtensionWorkerCache(profileDir: string, fingerprint: string): CacheSyncResult {
  const fp = String(fingerprint || '').trim();
  if (!fp) return { reset: false, reason: 'no-fingerprint' };
  const marker = extensionCacheMarkerPath(profileDir);
  let prev = '';
  try {
    if (fs.existsSync(marker)) prev = fs.readFileSync(marker, 'utf-8').trim();
  } catch {
    prev = '';
  }
  if (prev === fp) return { reset: false, reason: 'unchanged' };

  const swDir = path.join(profileDir, 'Default', 'Service Worker');
  let reset = false;
  try {
    if (fs.existsSync(swDir)) {
      fs.rmSync(swDir, { recursive: true, force: true });
      reset = true;
    }
  } catch {
    reset = false;
  }
  try {
    fs.mkdirSync(profileDir, { recursive: true });
    fs.writeFileSync(marker, fp, 'utf-8');
  } catch {
    /* 写不了标记也不是致命错误：下次最多再清一次 */
  }
  return { reset, reason: prev ? 'extension-updated' : 'first-sync' };
}
