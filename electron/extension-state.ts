/**
 * 浏览器各配置里插件真实状态的读取（从 main.ts 抽出，便于无 GUI 自测）。
 *
 * Chromium 把扩展状态存在 <User Data>/<Profile>/Secure Preferences（部分渠道在
 * Preferences）的 extensions.settings.<appId> 下：disable_reasons 为空数组 = 已启用。
 * 非商店外部扩展首次装入是「先装、待确认」（disable_reasons=[256]），
 * 必须用户在扩展页点一次「启用」——这正是「装了但拾取不了」的最常见原因。
 *
 * 另一个坑：用户可能使用多个浏览器配置（Profile 1/2/…），插件只会在「启动时
 * 注册表在位」的那些配置里装入；还要识别「装过但已被浏览器移除」——
 * Preferences.updateclientdata.apps.<id> 有记录但 settings 里没有条目。
 */
import * as fs from 'fs';
import * as path from 'path';

export interface ProfileState {
  /** 配置目录名：Default / Profile 1 / … */
  profile: string;
  installed: boolean;
  /** true=已启用；false=停用（有 disable_reasons）；null=装入但状态未知（如仅目录存在） */
  enabled: boolean | null;
  version: string;
  disableReasons: number[];
  /** 装过但已被浏览器移除（updateclientdata 幽灵记录） */
  removedAfterInstall: boolean;
}

export interface AggregatedState {
  /** 任一配置已装入 */
  installed: boolean;
  /** 启用优先级 true > false > null，取最有用的那个 */
  enabled: boolean | null;
  version: string;
  disableReasons: number[];
  /** enabled 对应的配置名（用于提示「哪个配置能用」） */
  bestProfile: string;
  profiles: ProfileState[];
  /** 任一配置出现「装过又被移除」 */
  removedAfterInstall: boolean;
}

export const EMPTY_STATE: AggregatedState = {
  installed: false, enabled: null, version: '', disableReasons: [], bestProfile: '', profiles: [], removedAfterInstall: false,
};

/**
 * 「可疑安装」停用原因（=256）。
 *
 * 实测 Chrome/Edge 153：外部注册表装入的非商店扩展会被判为 suspiciousInstall，
 * 扩展页里那个开关是**置灰的**（详情页只有「保留 / 移除」），用户根本拨不动它。
 * 所以这种情况不能再说「去点一次启用」，必须换成内置浏览器这条路。
 */
export const DISABLE_SUSPICIOUS_INSTALL = 256;

/** 该扩展是否被浏览器“锁死”为不可启用（用户拨不动开关） */
export function isOffStoreBlocked(disableReasons: number[]): boolean {
  return disableReasons.includes(DISABLE_SUSPICIOUS_INSTALL);
}

/** Chromium 扩展停用原因（extensions/browser/disable_reason.h），用于给出可执行的提示 */
export const DISABLE_REASON_LABEL: Record<number, string> = {
  1: '被手动停用（在扩展页点开关即可）',
  2: '权限变更待确认（扩展页点一下）',
  16: '被浏览器安全清理',
  64: '签名未验证',
  128: '远程安装待清理',
  256: '浏览器禁止启用非商店插件（开关是置灰的，只能保留或移除）',
  512: '插件版本过旧，重启浏览器自动更新',
  2048: '被企业策略阻止',
  4096: '文件损坏，需重装',
};

export function describeDisableReasons(reasons: number[]): string {
  if (!reasons.length) return '';
  return reasons.map((r) => DISABLE_REASON_LABEL[r] || `停用原因#${r}`).join('；');
}

/** 浏览器「用户数据」根目录（home 由调用方传入，便于测试注入临时目录） */
export function browserUserDataRoot(browser: 'chrome' | 'edge', home: string): string {
  return browser === 'edge'
    ? path.join(home, 'AppData', 'Local', 'Microsoft', 'Edge', 'User Data')
    : path.join(home, 'AppData', 'Local', 'Google', 'Chrome', 'User Data');
}

/** 列出浏览器的真实配置目录（Default、Profile N；不含 Guest/System） */
export function listProfiles(userDataRoot: string): string[] {
  try {
    return fs.readdirSync(userDataRoot)
      .filter((n) => n === 'Default' || /^Profile \d+$/.test(n))
      .filter((n) => { try { return fs.statSync(path.join(userDataRoot, n)).isDirectory(); } catch { return false; } });
  } catch { return []; }
}

function readJsonSafe(fp: string): any | null {
  try { return JSON.parse(fs.readFileSync(fp, 'utf-8')); } catch { return null; }
}

/** 单个配置的状态读取；目录不存在返回 null */
export function readProfileState(userDataRoot: string, profile: string, appId: string): ProfileState | null {
  const profDir = path.join(userDataRoot, profile);
  try { if (!fs.statSync(profDir).isDirectory()) return null; } catch { return null; }
  const base: ProfileState = { profile, installed: false, enabled: null, version: '', disableReasons: [], removedAfterInstall: false };

  for (const file of ['Secure Preferences', 'Preferences']) {
    const j = readJsonSafe(path.join(profDir, file));
    if (!j) continue;
    const entry = j?.extensions?.settings?.[appId];
    if (entry) {
      const reasons: number[] = Array.isArray(entry.disable_reasons) ? entry.disable_reasons : [];
      let version = '';
      try {
        // entry.path 有两种形态：'<appId>\\<version>_0'（绝对式，含 ID）或 '<version>_0'（仅版本目录）。
        // 直接拼 <profile>/Extensions/<appId>/<entry.path> 会在第一种形态下多拼一层 ID 导致读不到版本。
        // 这里改为：用 entry.path 的最后一段（版本目录）拼接，并保留多路径回退。
        const lastSeg = String(entry.path || '').split(/[\\/]/).filter(Boolean).pop() || '';
        const candidates = [
          path.join(profDir, 'Extensions', appId, lastSeg, 'manifest.json'),
          path.join(profDir, 'Extensions', appId, String(entry.path || ''), 'manifest.json'),
        ];
        // 兜底：直接在 Extensions/<appId> 下找唯一的版本目录
        const extRoot = path.join(profDir, 'Extensions', appId);
        try {
          const vdirs = fs.readdirSync(extRoot).filter((x) => fs.existsSync(path.join(extRoot, x, 'manifest.json')));
          if (vdirs.length) candidates.push(path.join(extRoot, vdirs[0], 'manifest.json'));
        } catch { /* ignore */ }
        for (const c of candidates) {
          try {
            const mf = JSON.parse(fs.readFileSync(c, 'utf-8'));
            if (mf && mf.version) { version = String(mf.version); break; }
          } catch { /* 试下一个 */ }
        }
      } catch { /* 版本读不到就算了 */ }
      return { ...base, installed: true, enabled: reasons.length === 0, version, disableReasons: reasons };
    }
    // 幽灵记录：updateclientdata 里还有安装痕迹，但 settings 已无条目 → 被浏览器移除过
    if (j?.updateclientdata?.apps?.[appId]) return { ...base, removedAfterInstall: true };
  }

  // 状态文件都没有条目时看 Extensions 目录（装入但状态未知）
  try {
    const dir = path.join(profDir, 'Extensions', appId);
    const v = fs.existsSync(dir) ? fs.readdirSync(dir).find((x) => fs.existsSync(path.join(dir, x, 'manifest.json'))) : undefined;
    if (v) return { ...base, installed: true, enabled: null, version: v.replace(/_\d+$/, '') };
  } catch { /* ignore */ }
  return base;
}

/** 汇总所有配置：installed/enabled 取最有用的，并保留逐配置明细 */
export function readDefaultProfileState(browser: 'chrome' | 'edge', appId: string, home: string): AggregatedState {
  const userDataRoot = browserUserDataRoot(browser, home);
  const profiles = listProfiles(userDataRoot).map((p) => readProfileState(userDataRoot, p, appId)).filter(Boolean) as ProfileState[];
  if (!profiles.length) return EMPTY_STATE;

  const installedOnes = profiles.filter((p) => p.installed);
  const rank = (p: ProfileState) => (p.enabled === true ? 0 : p.enabled === false ? 1 : 2);
  const best = [...installedOnes].sort((a, b) => rank(a) - rank(b))[0];
  return {
    installed: installedOnes.length > 0,
    enabled: best ? best.enabled : null,
    version: best?.version || '',
    disableReasons: best?.disableReasons || [],
    bestProfile: best?.profile || '',
    profiles,
    removedAfterInstall: profiles.some((p) => p.removedAfterInstall),
  };
}

/**
 * 清除「用户已移除该外部扩展」的阻止记录（extensions.external_uninstalls）。
 *
 * 背景：外部扩展曾被装入又被移除后（运行中动过注册表、或用户在扩展页点过「移除」），
 * Chromium 会把扩展 ID 记进 Preferences 的 external_uninstalls，此后注册表再怎么写
 * 都不会重装——表现为「一键安装显示成功，重启浏览器就是不出来」。
 * 这里只从名单里删掉我们自己的 ID，其它条目一律不动。
 *
 * 注意：必须在浏览器**完全退出**后调用（运行中改 Preferences 会被浏览器覆盖回去）。
 * 返回清理过的配置数量。
 */
/**
 * 是否被「用户已移除」记录挡住。
 *
 * 只要该 ID 在 Preferences.extensions.external_uninstalls 里，无论注册表写得多正确，
 * 浏览器都不会再把它装回来（表现：一键安装“成功”，重启浏览器却什么都不出现）。
 * 安装前先问一次这个，才能给用户一个真实的原因，而不是含糊的“未装入”。
 */
export function isUninstallBlocked(browser: 'chrome' | 'edge', appId: string, home: string): { blocked: boolean; profiles: string[] } {
  const userDataRoot = browserUserDataRoot(browser, home);
  const blockedIn: string[] = [];
  for (const profile of listProfiles(userDataRoot)) {
    const j = readJsonSafe(path.join(userDataRoot, profile, 'Preferences'));
    const list: unknown = j?.extensions?.external_uninstalls;
    if (Array.isArray(list) && list.includes(appId)) blockedIn.push(profile);
  }
  return { blocked: blockedIn.length > 0, profiles: blockedIn };
}

export function clearExternalUninstallBlock(browser: 'chrome' | 'edge', appId: string, home: string): number {
  const userDataRoot = browserUserDataRoot(browser, home);
  let cleaned = 0;
  for (const profile of listProfiles(userDataRoot)) {
    const fp = path.join(userDataRoot, profile, 'Preferences');
    try {
      const raw = fs.readFileSync(fp, 'utf-8');
      const j = JSON.parse(raw);
      const list: unknown = j?.extensions?.external_uninstalls;
      if (!Array.isArray(list) || !list.includes(appId)) continue;
      j.extensions.external_uninstalls = list.filter((x) => x !== appId);
      fs.writeFileSync(fp, JSON.stringify(j), 'utf-8');
      cleaned++;
    } catch { /* 读不到/写不动（占用）就跳过该配置 */ }
  }
  return cleaned;
}
