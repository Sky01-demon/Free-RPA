// Free-RPA 拾取插件后台
// 职责（对齐影刀的做法，只是把 nativeMessaging 换成本机 HTTP 长轮询）：
//   1. 桌面版主动发起拾取：插件长轮询 /bridge/poll 领指令 → 注入拾取器 → 用户点元素 → POST /pick 回结果
//   2. 用户点插件图标也能直接拾取（保留旧入口）
// 注意：MV3 service worker 随时可能被回收，所以「当前标签页」信息写进 storage.session，
// 并在注入点把 tab 信息塞进 payload，避免拾取结果回来时上下文已经丢了。
const PICK_ENDPOINT = 'http://127.0.0.1:27419/pick';
const BRIDGE_BASE = 'http://127.0.0.1:27419/bridge';
const INTERNAL_PAGE = /^(chrome|edge|about|devtools|chrome-extension|edge-extension|view-source|data):/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function badge(text, color, title) {
  try {
    chrome.action.setBadgeText({ text });
    if (color) chrome.action.setBadgeBackgroundColor({ color });
    if (title) chrome.action.setTitle({ title });
  } catch (e) { /* 扩展上下文失效 */ }
}

function browserName() {
  try { return /Edg\//.test(navigator.userAgent) ? 'edge' : 'chrome'; } catch (e) { return 'chrome'; }
}

/** 稳定客户端标识，让桌面版能把指令投给"这一个"插件实例 */
async function clientId() {
  try {
    const s = await chrome.storage.local.get('rpaClientId');
    if (s && s.rpaClientId) return s.rpaClientId;
    const id = 'c_' + Math.random().toString(36).slice(2, 10);
    await chrome.storage.local.set({ rpaClientId: id });
    return id;
  } catch (e) {
    return 'c_unknown';
  }
}

async function rememberTab(tab) {
  try {
    await chrome.storage.session.set({
      rpaTab: { id: tab.id, windowId: tab.windowId, url: tab.url || '', title: tab.title || '' },
    });
  } catch (e) { /* storage.session 不可用则忽略 */ }
}

async function currentTabInfo() {
  try {
    const s = await chrome.storage.session.get('rpaTab');
    return s && s.rpaTab ? s.rpaTab : null;
  } catch (e) { return null; }
}

/** 本次拾取是否「没找到桌面版指定的目标页面」（只有同一标签页时才认） */
async function hintMissedInfo() {
  try {
    const s = await chrome.storage.session.get('rpaHintMissed');
    const v = s && s.rpaHintMissed;
    if (!v || !v.hint) return null;
    const remembered = await currentTabInfo();
    const tab = await activeTab();
    const tabId = (tab && tab.id) || (remembered && remembered.id);
    return v.tabId === tabId ? v : null;
  } catch (e) { return null; }
}

async function activeTab() {
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return (tabs && tabs[0]) || null;
  } catch (e) { return null; }
}

/**
 * 这个浏览器是不是桌面版 Free-RPA 自己启动的「免启用拾取浏览器」。
 * 桌面版在启动它之后会把 rpaManaged 写进本配置的 storage；用户自己浏览器的插件没有这个标记。
 * 桌面版据此判定拾取发生在哪一边（mode），不再靠「有人连上」猜。
 */
async function rpaManaged() {
  try {
    const s = await chrome.storage.local.get('rpaManaged');
    return !!(s && s.rpaManaged);
  } catch (e) { return false; }
}

/**
 * 在浏览器里找桌面版指定的目标页面所在标签。
 * 返回值区分两种情况：
 *   exact=true  —— 同一个页面（忽略尾斜杠、查询串、锚点），可以当成目标页
 *   exact=false —— 只是同一个站点的别的页面：这是「替换」，必须如实标注，不能冒充目标页
 */
async function findTabByHint(hintUrl) {
  try {
    const want = new URL(hintUrl);
    // 页面身份：站点 + 路径（查询串/锚点/尾斜杠不参与，否则跳转后的地址会误判）
    const key = (u) => { try { const x = new URL(u); return (x.host + x.pathname.replace(/\/+$/, '')).toLowerCase(); } catch (e) { return ''; } };
    const wantKey = key(hintUrl);
    const tabs = await chrome.tabs.query({});
    const exact = wantKey ? tabs.find((t) => t.url && key(t.url) === wantKey) : null;
    if (exact) return { tab: exact, exact: true };
    const sameSite = tabs.find((t) => { try { return new URL(t.url).host === want.host; } catch (e) { return false; } });
    return sameSite ? { tab: sameSite, exact: false } : null;
  } catch (e) { return null; }
}

/** 把拾取器注入指定标签（含 iframe），拾取结果由 startPickerInPage POST 回桌面版 */
async function startPickInTab(tab, hintMissed) {
  if (!tab || !tab.id) return { ok: false, error: '没有可用的标签页' };
  if (INTERNAL_PAGE.test(tab.url || '')) {
    badge('!', '#ff4d4f', 'Free-RPA：浏览器内部页面（chrome://、扩展商店等）无法拾取，请切换到普通网页');
    return { ok: false, error: '当前标签是浏览器内部页面，无法拾取' };
  }
  await rememberTab(tab);
  // 本次拾取是在哪个页面上进行的：桌面版指定了目标页面却没找到时记下来，
  // 让拾取结果带上「已改用当前标签」，避免结果冒充目标页。
  try {
    await chrome.storage.session.set({
      rpaHintMissed: hintMissed ? { hint: hintMissed, tabId: tab.id } : { hint: '', tabId: tab.id },
    });
  } catch (e) { /* 忽略 */ }
  badge('…', '#1677ff', hintMissed
    ? 'Free-RPA 拾取中（没找到目标页面，改用本页）：单击目标元素，Esc 取消'
    : 'Free-RPA 拾取中：在网页上单击目标元素，Esc 取消');
  try {
    // 先注入智能定位器（与桌面版同一份源码构建），再把拾取器注入所有 frame
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['smart-locator.js'] });
    // allFrames 属于 target：iframe 里的元素也能拾取
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: startPickerInPage });
    await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    return { ok: true, data: { tabId: tab.id, url: tab.url || '', title: tab.title || '' } };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    badge('!', '#ff4d4f', 'Free-RPA：注入拾取器失败 — ' + msg);
    return { ok: false, error: msg };
  }
}

/** 用户点了工具栏图标 */
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || !tab.id) return;
  const res = await startPickInTab(tab, '');
  if (!res.ok) console.error('Free-RPA picker inject failed:', res.error);
});

// ==================== 指令通道（桌面版 → 这里） ====================

let bridgeRunning = false;

async function reply(client, payload) {
  try {
    await fetch(`${BRIDGE_BASE}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client, ok: !!payload.ok, data: payload.data, error: payload.error, managed: await rpaManaged() }),
    });
  } catch (e) { /* 桌面版没在听就算了 */ }
}

async function runCommand(client, cmd) {
  if (!cmd) return;
  if (cmd.type === 'start-pick') {
    // 桌面版指定了目标页面（hintUrl）时：只有「同一个页面」才算命中。
    // 命中不了（没开 / 只开着同一个站点的别的页面）就挑一个最接近的标签，但必须如实标注，
    // 绝不把别的页面当成目标页回传（否则桌面版会把不相干的页面绑成网页对象）。
    let picked = null;
    let hintMissed = '';
    if (cmd.hintUrl) {
      picked = await findTabByHint(cmd.hintUrl);
      if (!picked || !picked.exact) hintMissed = cmd.hintUrl;
    }
    const target = (picked && picked.tab) || (await activeTab());
    const res = await startPickInTab(target, hintMissed);
    if (res.ok) {
      res.data = {
        ...(res.data || {}),
        hintUrl: cmd.hintUrl || '',
        hintMissed,
        // 桌面版没指定页面时，本来就是在当前标签上拾取（不算降级）
        onActiveTab: !cmd.hintUrl,
      };
    }
    if (hintMissed) {
      badge('!', '#faad14', `Free-RPA：没找到目标页面 ${hintMissed}，已在 ${(target && target.url) || '当前页面'} 上拾取`);
    }
    await reply(client, res);
    return;
  }
  if (cmd.type === 'ping') { await reply(client, { ok: true, data: { pong: Date.now() } }); return; }
  await reply(client, { ok: false, error: 'unknown command: ' + cmd.type });
}

/** 长轮询：桌面版把指令投递给正在等待的这一次请求 */
async function pollLoop() {
  if (bridgeRunning) return;
  bridgeRunning = true;
  const id = await clientId();
  const browser = browserName();
  while (bridgeRunning) {
    try {
      const tab = await activeTab();
      const q = new URLSearchParams({
        client: id,
        browser,
        url: (tab && tab.url) || '',
        title: (tab && tab.title) || '',
        managed: (await rpaManaged()) ? '1' : '0',
        hold: '25000',
      });
      const res = await fetch(`${BRIDGE_BASE}/poll?${q}`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (json && json.cmd) await runCommand(id, json.cmd);
    } catch (e) {
      // 桌面版没启动 / 服务未就绪：退让一下再来
      await sleep(3000);
    }
  }
}

chrome.runtime.onInstalled.addListener(() => { pollLoop(); });
chrome.runtime.onStartup.addListener(() => { pollLoop(); });
try {
  chrome.alarms.create('rpa-bridge-keepalive', { periodInMinutes: 0.5 });
  chrome.alarms.onAlarm.addListener(() => { pollLoop(); });
} catch (e) { /* 无 alarms 权限也不影响 */ }
pollLoop();

// ==================== 拾取结果回传 ====================

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'RPA_PICK') {
    (async () => {
      const remembered = await currentTabInfo();
      const missed = await hintMissedInfo();
      const tab = (sender && sender.tab) || {};          const payload = msg.payload
        ? {
            ...msg.payload,
            // 网页对象信息：桌面版据此把拾取结果绑定到对应标签页
            tabId: typeof tab.id === 'number' ? tab.id : remembered?.id,
            windowId: typeof tab.windowId === 'number' ? tab.windowId : remembered?.windowId,
            pageUrl: msg.payload.pageUrl || tab.url || remembered?.url || '',
            pageTitle: tab.title || remembered?.title || '',
            source: 'extension',
            // 本次拾取是「桌面版指定的目标页面没找到、改用当前标签」时如实上报
            hintMissed: missed?.hint || '',
            hintUrl: missed?.hint || '',
          }
        : null;
      if (!payload) {
        badge('', null, 'Free-RPA 元素拾取：点击后在网页上选择元素');
        sendResponse({ ok: true, cancelled: true });
        return;
      }
      try {
        const r = await fetch(PICK_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const j = await r.json().catch(() => ({}));
        badge('', null, 'Free-RPA 元素拾取：点击后在网页上选择元素');
        sendResponse({ ok: true, ...j });
      } catch (e) {
        badge('!', '#ff4d4f', 'Free-RPA：无法连接桌面版，请确认 Free-RPA 已启动（127.0.0.1:27419）');
        sendResponse({ ok: false, error: '无法连接 Free-RPA 桌面版，请确认应用已启动' });
      }
    })();
    return true; // 异步响应
  }
});

// ==================== 页面内拾取器 ====================

function startPickerInPage() {
  if (window.__freeRpaPickerActive) return;
  window.__freeRpaPickerActive = true;

  let overlay = null;
  let label = null;
  let finished = false;

  function swallow(e) { e.preventDefault(); e.stopPropagation(); }

  function cleanup() {
    window.removeEventListener('mouseover', onMouseOver, true);
    window.removeEventListener('mousedown', swallow, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('keydown', onKeydown, true);
    if (overlay) overlay.remove();
    if (label) label.remove();
    overlay = null; label = null;
    window.__freeRpaPickerActive = false;
  }

  function finish(payload) {
    if (finished) return;
    finished = true;
    cleanup();
    try {
      chrome.runtime.sendMessage({ type: 'RPA_PICK', payload });
      var tip = document.createElement('div');
      tip.setAttribute('data-free-rpa-tip', '');
      tip.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483647;background:#1677ff;color:#fff;font:13px/1.5 sans-serif;padding:8px 14px;border-radius:6px;box-shadow:0 4px 16px rgba(0,0,0,.3);';
      tip.textContent = payload ? '✅ 已发送到 Free-RPA' : '拾取已取消';
      document.body.appendChild(tip);
      setTimeout(function () { tip.remove(); }, 2500);
    } catch (e) { /* 扩展上下文失效 */ }
  }

  function ensureOverlay() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.setAttribute('data-free-rpa-picker', 'overlay');
    overlay.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #1677ff;background:rgba(22,119,255,0.12);border-radius:2px;display:none;';
    document.body.appendChild(overlay);
    label = document.createElement('div');
    label.setAttribute('data-free-rpa-picker', 'label');
    label.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;background:#1677ff;color:#fff;font:11px/1.4 monospace;padding:2px 6px;border-radius:3px;white-space:nowrap;display:none;';
    document.body.appendChild(label);
  }

  function onMouseOver(e) {
    var el = e.target;
    if (!el || el.nodeType !== 1 || el.hasAttribute('data-free-rpa-picker')) return;
    ensureOverlay();
    var r = el.getBoundingClientRect();
    overlay.style.display = 'block';
    overlay.style.left = r.left + 'px';
    overlay.style.top = r.top + 'px';
    overlay.style.width = r.width + 'px';
    overlay.style.height = r.height + 'px';
    var tag = el.tagName ? el.tagName.toLowerCase() : '';
    var txt = (el.textContent || '').trim().replace(/\s+/g, ' ').substring(0, 30);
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

  window.addEventListener('mouseover', onMouseOver, true);
  window.addEventListener('mousedown', swallow, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('keydown', onKeydown, true);
  setTimeout(function () { finish(null); }, 120000);
}
