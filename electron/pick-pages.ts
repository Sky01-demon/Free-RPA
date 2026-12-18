/**
 * 拾取浏览器的本地页面（由 pick-server 提供）：
 *   /start —— 使用说明页：输入网址、看插件连接状态、三步学会拾取、离线可点示例页
 *   /demo  —— 示例页面：几个常见元素（按钮/输入框/下拉/列表/链接），用来验证拾取是否正常
 *
 * 为什么要做：内置 Chromium 原来启动后停在 about:blank —— 用户看到的就是一片空白，
 * 既不知道插件在不在、也不知道下一步该干什么。这两页把「空白页」变成「上手引导」。
 */
const BASE_STYLE = `
  :root { --bg:#0d1017; --panel:#151b25; --elev:#1b2230; --border:#2a3648; --text:#e9eef7; --muted:#9db0c9; --dim:#6c7f99; --accent:#4d9cff; --ok:#3ddc97; --warn:#ffb454; --err:#ff6b6b; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; min-height: 100%; }
  body { background: radial-gradient(1000px 520px at 15% -10%, #1a2740 0%, var(--bg) 60%); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; font-size: 14px; line-height: 1.65; }
  a { color: #8fc0ff; text-decoration: none; }
  a:hover { text-decoration: underline; }
  .wrap { max-width: 920px; margin: 0 auto; padding: 34px 24px 40px; }
  .brandrow { display: flex; align-items: center; gap: 14px; }
  .logo { width: 44px; height: 44px; flex: none; border-radius: 12px; box-shadow: 0 6px 20px rgba(77,156,255,.35); }
  h1 { margin: 0; font-size: 22px; font-weight: 700; letter-spacing: .01em; }
  .sub { margin: 2px 0 0; color: var(--muted); font-size: 13px; }
  .pill { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; margin-left: auto; }
  .pill.ok { background: rgba(61,220,151,.14); color: var(--ok); border: 1px solid rgba(61,220,151,.35); }
  .pill.wait { background: rgba(255,180,84,.13); color: var(--warn); border: 1px solid rgba(255,180,84,.35); }
  .pill.bad { background: rgba(255,107,107,.12); color: var(--err); border: 1px solid rgba(255,107,107,.35); }
  .card { background: var(--panel); border: 1px solid var(--border); border-radius: 14px; padding: 20px 22px; margin-top: 22px; box-shadow: 0 10px 30px rgba(0,0,0,.28); }
  .card h2 { margin: 0 0 6px; font-size: 15px; font-weight: 600; }
  .card .hint { margin: 0 0 14px; color: var(--muted); font-size: 12.5px; }
  form.go { display: flex; gap: 8px; }
  input[type=text], input[type=search] { flex: 1; height: 42px; padding: 0 14px; border-radius: 10px; border: 1px solid #32415b; background: #0f141c; color: var(--text); font-size: 14px; outline: none; }
  input[type=text]:focus, input[type=search]:focus { border-color: var(--accent); box-shadow: 0 0 0 3px rgba(77,156,255,.16); }
  button, .btn { height: 42px; padding: 0 20px; border-radius: 10px; border: none; cursor: pointer; font-size: 14px; font-weight: 600; color: #fff; background: linear-gradient(180deg, #2f7dff 0%, #2468e0 100%); box-shadow: 0 4px 14px rgba(47,125,255,.3); }
  button:hover { filter: brightness(1.08); }
  .links { margin-top: 12px; color: var(--dim); font-size: 12.5px; display: flex; flex-wrap: wrap; gap: 6px 14px; align-items: center; }
  .links a { color: #8fc0ff; }
  .steps { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
  .steps li { display: flex; gap: 12px; align-items: flex-start; background: var(--elev); border: 1px solid rgba(255,255,255,.05); border-radius: 10px; padding: 11px 13px; }
  .num { width: 22px; height: 22px; flex: none; border-radius: 999px; background: rgba(77,156,255,.16); color: #8fc0ff; font-size: 12px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; margin-top: 1px; }
  .steps b { color: var(--text); }
  .steps span { color: var(--muted); font-size: 12.5px; }
  .foot { margin-top: 20px; color: var(--dim); font-size: 12px; }
  kbd { display: inline-block; padding: 1px 6px; border-radius: 5px; border: 1px solid #3a4a63; background: #1b2230; font-family: ui-monospace, Consolas, monospace; font-size: 11px; color: var(--muted); }
`;

const LOGO_SVG = (size: number) => `
<svg class="logo" width="${size}" height="${size}" viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#4d9cff"/><stop offset="1" stop-color="#7c5cff"/>
    </linearGradient>
  </defs>
  <rect x="20" y="20" width="472" height="472" rx="108" fill="url(#g)"/>
  <circle cx="256" cy="256" r="106" fill="none" stroke="#fff" stroke-width="28"/>
  <g stroke="#fff" stroke-width="26" stroke-linecap="round">
    <line x1="256" y1="80" x2="256" y2="144"/><line x1="256" y1="368" x2="256" y2="432"/>
    <line x1="80" y1="256" x2="144" y2="256"/><line x1="368" y1="256" x2="432" y2="256"/>
  </g>
  <circle cx="256" cy="256" r="28" fill="#fff"/>
</svg>`;

/** 使用说明页（base = 本地拾取服务地址，如 http://127.0.0.1:27419） */
export function startPageHtml(base: string = 'http://127.0.0.1:27419'): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Free-RPA 拾取浏览器</title>
<style>${BASE_STYLE}</style>
</head>
<body>
<div class="wrap">
  <div class="brandrow">
    ${LOGO_SVG(44)}
    <div>
      <h1>Free-RPA 拾取浏览器</h1>
      <div class="sub">Free-RPA 专用的元素拾取浏览器 · 插件已随浏览器加载，不需要安装或手动启用</div>
    </div>
    <span id="bridgeStatus" class="pill wait">○ 正在检测插件…</span>
  </div>

  <div class="card">
    <h2>打开要操作的网页</h2>
    <p class="hint">输入网址直接打开；输入关键词则用百度搜索。登录状态会保存在这个浏览器里，下次打开仍然有效。</p>
    <form class="go" id="go" autocomplete="off">
      <input id="addr" type="text" placeholder="输入网址，例如 https://www.baidu.com；或输入关键词搜索" autofocus>
      <button type="submit">打开</button>
    </form>
    <div class="links">
      <span>常用：</span>
      <a href="https://www.baidu.com">百度</a>
      <a href="https://cn.bing.com">必应</a>
      <a href="/demo"><b>示例页面（试试拾取）</b></a>
    </div>
  </div>

  <div class="card">
    <h2>怎么拾取元素</h2>
    <p class="hint">拾取就是「在网页上点一下你要操作的元素」，Free-RPA 会自动生成稳定的定位器并填进组件里。</p>
    <ol class="steps">
      <li><span class="num">1</span><div><b>打开目标网页</b><br><span>在上面输入网址，或在右上角地址栏直接访问。</span></div></li>
      <li><span class="num">2</span><div><b>开始拾取</b><br><span>点击浏览器右上角的 <b>蓝色靶心图标</b>（如图标没显示，点地址栏右边的「扩展」拼图找到「Free-RPA 元素拾取器」）；也可以回到 Free-RPA 里点「拾取元素」自动触发。</span></div></li>
      <li><span class="num">3</span><div><b>在网页上单击目标元素</b><br><span>鼠标移到元素上会出现高亮框，单击一下，定位器就会自动发送回 Free-RPA。</span></div></li>
      <li><span class="num">4</span><div><b>取消 / 重来</b><br><span>按 <kbd>Esc</kbd> 退出拾取；再点一次靶心图标即可重新开始。</span></div></li>
    </ol>
  </div>

  <div class="foot">
    这是独立配置的浏览器，不会影响你的日常浏览器；关闭本窗口即退出。拾取服务地址：${base}<br>
    顶部若显示「Chrome 测试版 · 仅适用于自动测试」横幅，是随应用分发的 Chromium 自带的版本提示，不影响拾取和自动化。
  </div>
</div>
<script>
(function () {
  var pill = document.getElementById('bridgeStatus');
  function setPill(state, text) { pill.className = 'pill ' + state; pill.textContent = text; }
  function refresh() {
    fetch('${base}/bridge/status', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j && (j.waiters > 0 || j.connected)) setPill('ok', '● 插件已连接 · 可以拾取');
        else setPill('wait', '○ 插件正在启动…');
      })
      .catch(function () { setPill('bad', '○ 正在等待 Free-RPA 启动'); });
  }
  refresh();
  setInterval(refresh, 1500);

  var form = document.getElementById('go');
  var addr = document.getElementById('addr');
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var v = (addr.value || '').trim();
    if (!v) { addr.focus(); return; }
    var url;
    if (/^https?:\\/\\//i.test(v)) url = v;
    else if (/^[^\\s]+\\.[a-z]{2,}(?:[\\/:?#].*)?$/i.test(v)) url = 'https://' + v;
    else url = 'https://www.baidu.com/s?wd=' + encodeURIComponent(v);
    location.href = url;
  });
})();
</script>
</body>
</html>`;
}

/** 示例页面：给用户一个「立刻能试」的目标，不依赖外网 */
export function demoPageHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>示例页面 · Free-RPA 拾取浏览器</title>
<style>${BASE_STYLE}
  .demo-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 14px; margin-top: 14px; }
  .tile { background: var(--elev); border: 1px solid rgba(255,255,255,.06); border-radius: 12px; padding: 14px; }
  .tile h3 { margin: 0 0 8px; font-size: 13px; color: var(--muted); font-weight: 600; }
  .tile .ghost { background: #22304a; color: #cfe3ff; box-shadow: none; border: 1px solid #33486a; }
  .tile select { width: 100%; height: 38px; border-radius: 9px; background: #0f141c; color: var(--text); border: 1px solid #32415b; padding: 0 10px; }
  .tile ul { margin: 0; padding-left: 18px; color: var(--muted); font-size: 13px; }
  .tile ul li { margin: 3px 0; }
  .crumb { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); font-size: 12.5px; margin-bottom: 12px; }
  .tip { margin-top: 14px; padding: 10px 13px; border-radius: 10px; background: rgba(77,156,255,.09); border: 1px solid rgba(77,156,255,.25); color: #b9d5ff; font-size: 12.5px; }
</style>
</head>
<body>
<div class="wrap">
  <a class="crumb" href="/start">← 返回使用说明</a>
  <div class="brandrow">
    ${LOGO_SVG(40)}
    <div>
      <h1>示例页面</h1>
      <div class="sub">用来试试元素拾取：点右上角蓝色靶心图标后，单击下面任意一个元素。</div>
    </div>
  </div>

  <div class="card">
    <h2>交互元素</h2>
    <p class="hint">这些元素覆盖了 RPA 最常用的操作对象：按钮、输入框、下拉框、列表项、链接。</p>
    <div class="demo-grid">
      <div class="tile">
        <h3>按钮 / 链接</h3>
        <button id="demo-btn" type="button">提交订单</button>
        <p><a id="demo-link" href="#detail">查看订单详情</a></p>
      </div>
      <div class="tile">
        <h3>输入框</h3>
        <input id="demo-input" type="text" placeholder="请输入手机号" style="width:100%">
      </div>
      <div class="tile">
        <h3>下拉框</h3>
        <select id="demo-select">
          <option value="bj">北京</option>
          <option value="sh">上海</option>
          <option value="gz">广州</option>
        </select>
      </div>
      <div class="tile">
        <h3>列表</h3>
        <ul id="demo-list">
          <li>订单 A001 · 待付款</li>
          <li>订单 A002 · 已发货</li>
          <li>订单 A003 · 已完成</li>
        </ul>
      </div>
    </div>
    <div class="tip">💡 拾取后回到 Free-RPA：在属性面板里可以看到生成的元素对象，后续组件直接引用它即可。按 <kbd>Esc</kbd> 取消拾取。</div>
  </div>
</div>
</body>
</html>`;
}
