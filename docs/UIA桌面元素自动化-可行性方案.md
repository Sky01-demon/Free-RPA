# Windows 元素级自动化（UIA）——可行性与架构方案

> 状态：方案（未动产品代码）
> 实测日期：2026-09-26 ｜ 实测环境：Windows 11 家庭中文版 build 26200、1536×864、系统 DPI 96（100% 缩放）、当前进程未提权
> 目标：给 Free-RPA 补上「桌面软件自动化」的元素级能力（取元素 / 写入 / 等待 / 判断存在 / 窗口绑定），交互对标影刀式桌面拾取。
> 本篇所有耗时数字都是本机实测（复现命令见文末附录），不是估算。

---

## 0. 结论摘要

1. **技术上完全可行，且不需要新增任何第三方依赖**：Windows 自带的 UI Automation（UIA）通过 .NET Framework 的 `UIAutomationClient` 可用；机器上现成有 `csc.exe`（随 .NET Framework 4.x 提供），可以把一个 C# 助手**首次运行时编译**并常驻。
2. **性能上必须用常驻助手，不能用一次性 PowerShell**：实测一次性 PowerShell 调 UIA 单次 **1256ms**（进程启动占 95%），一次性 C# exe **约 130ms**，而**常驻 C# 助手单条命令 0～7ms**（首次调用含预热 173ms）。前者连「悬停高亮」都做不了，后者能跑 60fps。
3. **最关键的一条架构约束**：在 Chromium/Electron 目标上，UIA 的「全后代（Descendants）搜索」**120 秒都跑不完**，而「逐层（Children）搜索」只要 **28～54ms**。因此定位算法必须是**逐层下钻 + CacheRequest + 会话级缓存**，并且每条命令都要有看门狗超时——跨进程 UIA 调用一旦卡住就是永久阻塞。
4. **能力面比预期大**：不只是 Win32 老程序。本机实测经典 Win32（字符映射表）与 Chromium/Electron 应用（我们自己的 Free-RPA 主界面）都能读出完整元素树与控制模式（Value/Invoke/Toggle/SelectionItem/ExpandCollapse），意味着**用 Electron/Qt/Web 技术写的商业软件也能被元素级自动化**——这正是自研 RPA 相对「纯图像识别」的分水岭。
5. 风险面已明确、有兜底：提权程序（需以管理员运行整个工具）、Java 程序（需 Java Access Bridge）、游戏/自绘界面（无 UIA 树，继续走已有的图像识别/坐标组件）。

---

## 1. 现状与差距

现有 `desktop` 分类（6 个组件）走的是**像素路线**：

| 现有组件 | 定位方式 | 局限 |
|---|---|---|
| desktop.mouseClick | 坐标 / 模板图匹配 | 换皮肤、换分辨率、窗口挪位即失效 |
| desktop.mouseMove / scroll / keyboard / hotkey | 坐标 / 焦点 | 无元素概念，必须先手动把焦点摆对 |
| desktop.window | EnumWindows + 标题模糊匹配 | 只能操作窗口，进不到控件 |

底层实现（`electron/main.ts` + `electron/desktop-powershell.ts`）是「一次性 PowerShell + 内联 C# Add-Type」，且脚本构造已抽成**纯函数**便于单测——这个模式本方案继续沿用（元素选择器序列化、命令构造都可单测）。

**差距**：影刀类产品的桌面自动化是**元素级**的——拾取一次「确定按钮」，之后无论窗口挪到哪、分辨率怎么变、按钮换皮肤都不受影响；还有等待元素出现/消失、判断元素是否存在这种流程控制。我们目前完全没有这层。

---

## 2. 可行性实证（本机实测）

### 2.1 通道与延迟（决定性数据）

| 通道 | 单次调用 | 首个调用（预热） | 悬停拾取（≥15Hz） | 运行期动作 |
|---|---|---|---|---|
| 一次性 PowerShell 5.1 + UIAutomationClient | **1256ms** | — | ✗ | ✗ 太慢 |
| 一次性 C# exe（已编译） | **126～135ms** | 1074ms（磁盘冷） | ✗ 勉强 | ~还行 |
| **常驻 C# 助手（stdin/stdout 命令循环）** | **0～7ms** | 173ms | ✓ | ✓ |

细分：PowerShell 里 `Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes` 只花 22ms，根级 `FindAll(Children)` 175ms——**慢的全是进程启动，不是 UIA 本身**。
常驻模式实测：`ping` 0ms、`findpoint`（FromPoint）第 2 次起 **1ms**、`dump` 一层 65ms、`ValuePattern.SetValue` 46ms（Win32 目标）。

### 2.2 元素树与控制模式（经典 Win32：charmap.exe）

```
Window "字符映射表" (#32770)
├─ Pane  "字符网格"          aid=108  cls=CharGridWClass
├─ Edit  "复制字符(A):"      aid=104  cls=RICHEDIT50W   [Value,Text]
├─ Button "选择(S)"          aid=103                    [Invoke]
├─ Button "复制(C)"          aid=102                    [Invoke]
├─ CheckBox "高级查看(V)"    aid=119                    [Toggle]
└─ ComboBox "字体(F):"       aid=105  cls=ComboBox      [ExpandCollapse]
   └─ List → ListItem "Arial" …                        [SelectionItem]
```

写入实测：`set 104 "HELLO-UIA"` → `{"ok":true,"mode":"ValuePattern","readback":"HELLO-UIA"}`——**ValuePattern 直写 + 回读校验**成立（不经焦点、不经键盘，比模拟打字稳得多）。

### 2.3 Chromium/Electron 目标（Free-RPA 自身主界面）

```
Pane "Free-RPA - 可视化流程自动化平台" (Chrome_WidgetWin_1)
└─ Document "Free-RPA - …" aid=290144 (Chrome_RenderWidgetHostHWND) [Value]
   ├─ Image "thunderbolt" / Text "Free-RPA"
   ├─ Button "play-circle 运行"      b=[539,10,79,30]
   ├─ Button "download 导出 ?"       b=[335,10,98,30]
   ├─ Button "api 拾取浏览器（推荐）"
   ├─ Text "就绪" / Text "Free-RPA v1.6.0"
   └─ Custom / Window / …
```

结论：
- **Chromium 默认就会在 UIA 客户端查询时打开无障碍树**（实测无需 `--force-renderer-accessibility`），DOM 映射成 UIA 控件（button→Button 等）。
- 但 **automationId 基本为空**，名字是图标字体拼出来的（"play-circle 运行"）。也就是说桌面元素定位在 Chromium 类应用上**更依赖「名字 + 结构路径 + 兄弟序号」**，这直接影响元素模型设计（见 §4）。
- 代价：Chromium 的树更贵——同窗口上 `dump` 深度 2/3/4 分别 **277ms / 845ms / 1406ms**，`FromPoint` 命中 **59～264ms**（约 4Hz）。悬停高亮需要节流，不能按 Win32 那样 60fps 刷。

### 2.4 实测踩到的三个坑（都已定因）

1. **按进程名找窗口会命中 Chromium 的辅助小窗**：Free-RPA 进程下有个 91×32 的 tooltip 窗口（`Chrome_WidgetWin_1`，ProcessName 相同），第一次探测就抓到了它。→ 窗口绑定必须加过滤（可见 + 有标题 + 尺寸下限 + 优先标题精确匹配），并把「拾取时的 hwnd」与「重定位规则」分开存。
2. **全后代搜索在 Chromium 上不可用**：`FindAll(Descendants, ControlType=Button)` 在同一窗口上 120 秒未返回（就是它把一次命令拖到 180s 超时）；换成 `FindAll(Children, …)` 后 **54ms（普通）/ 28ms（带 CacheRequest）**。→ 定位算法定为逐层下钻，禁止全后代扫描。
3. **中文输出的编码**：C# 控制台输出走系统代码页（GBK），Node 侧按 UTF-8 读会乱码。→ 助手必须显式 `Console.OutputEncoding = Encoding.UTF8`（stdin 同理），这条要写进实现规范。

### 2.5 还没验证的（如实列出）

| 项 | 状态 |
|---|---|
| DPI 非 100% 的坐标换算 | **未验证**（本机 96 DPI）。UIA 的 BoundingRectangle 是**物理像素**，Electron 的 `screen` 是逻辑像素（DIP），高缩放机型上叠高亮框需要换算 |
| 提权目标程序（UIPI 边界） | 未验证但**可预判**：当前进程非管理员，无法自动化以管理员运行的程序；影刀同样要求以管理员身份运行整个工具。方案里给「以管理员身份重启」提示 |
| Java 程序（Java Access Bridge）、UWP 应用、Qt 程序 | 未测；UIA 对 Qt/UWP 通常可用，Java 需 JAB |
| 真机浏览器（Chrome/Edge）作为目标 | 未测；行为预期与 Electron 一致（同一 Chromium 无障碍栈） |
| 32 位目标、多显示器负坐标、Win10 | 未测；设计上按「物理坐标 + 逐屏转换」处理 |
| 本机记事本 | **异常**：Win11 商店版记事本 `Start-Process` 后自行退出（两次），无法作为测试靶；测试改用 charmap / explorer / 自身应用 |

---

## 3. 技术选型

| 方案 | 依赖 | 单次延迟 | 结论 |
|---|---|---|---|
| node 原生模块（winax / node-ffi-napi） | 需编译原生模块，ABI 与 Electron 版本绑定 | — | ✗ 与「零额外依赖、打包稳定」冲突；UIA COM 是 vtable 接口，winax(IDispatch) 也够不着 |
| 一次性 PowerShell + UIAutomationClient | 系统自带 | 1256ms | ✗ 仅作**兜底** |
| 常驻 PowerShell 命令循环 | 系统自带 | 估 30～200ms | △ 兜底可用，但每步反射开销大、异常处理弱 |
| **`csc.exe` 首次编译 C# 助手 + 常驻** | 系统自带（.NET Framework 4.x 的 csc.exe，本机确认存在） | **0～7ms** | ✓ **主通道** |
| 预编译 exe 随包分发 | 需要构建期有 .NET SDK，且要处理杀软误报 | — | 后续可选优化（把首次编译移到打包期） |

**选型：编译型 C# 常驻助手**。落地细节：

- 源码以字符串常量放在主进程（`electron/uia-helper.ts`），首次使用编译到 `<userData>/uia-helper/<源码哈希>/uia-helper.exe`；哈希变则重编译，避免「改了源码还用旧 exe」。
- 编译命令（实测 0.85s，产物 11.7KB）：
  ```
  C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe -nologo -optimize+ -platform:x64
    -r:<FW>\WPF\UIAutomationClient.dll -r:<FW>\WPF\UIAutomationTypes.dll -r:<FW>\WPF\WindowsBase.dll
    -out:uia-helper.exe uia-helper.cs
  ```
- **降级链**：csc 缺失或编译失败 → 常驻 PowerShell 助手（功能同构、更慢）→ 仍失败 → 组件层明确报错「当前系统不支持元素级自动化，可改用坐标/图像组件」，不静默失败。
- 打包影响：**不新增随包二进制**，app.asar 不膨胀；机器人（便携 exe）模式同样首次运行时编译。

---

## 4. 元素模型（对标影刀「元素库」）

### 4.1 与现有元素库的关系

浏览器元素库已有 `RpaElement`（css/xpath 选择器 + 相似元素组）与 `ElementObject` 运行时对象，属性类型 `element` 已支持「从元素库选 / 手写选择器」。桌面元素**复用同一套库与属性管线**，只做**向后兼容的扩展**：

```ts
// src/types/index.ts（扩展，旧数据 kind 缺省 = 'web'）
export interface RpaElement {
  /* …现有字段不动… */
  kind?: 'web' | 'desktop';        // 新增：来源类型
  desktop?: UiaElementDescriptor;  // 新增：桌面元素描述符
}

export interface UiaElementDescriptor {
  window: {
    processName: string;           // 如 'Free-RPA'
    title?: string;                // 拾取时的标题（可含动态段）
    titleMatch?: 'exact' | 'contains' | 'regex';
    className?: string;            // 如 'Chrome_WidgetWin_1' / '#32770'
    hwnd?: number;                 // 拾取时的句柄（仅作提示，运行期要重定位）
  };
  path: UiaPathLevel[];            // 从窗口根往下的逐层下钻条件
  fallbackPoint?: { x: number; y: number };  // 物理像素兜底锚点（最后手段）
  lastKnownBounds?: { x: number; y: number; width: number; height: number };
  pickedAt: string;                // 拾取时间
  dpiScale?: number;               // 拾取时的缩放（坐标换算依据）
  app: { controlType: string; name?: string; automationId?: string; className?: string };
}

export interface UiaPathLevel {
  controlType?: string;            // Button / Edit / Document …
  name?: string;                   // 名称（Chromium 应用主要靠它）
  automationId?: string;           // 首选锚点（Win32 程序常有）
  className?: string;              // 如 RICHEDIT50W
  siblingIndex?: number;           // 同级里第几个（重名时的消歧，1 起）
  required?: boolean;              // 该层必须命中（否则整条路径失败）
}
```

**拾取时自动裁剪路径**：从命中元素向上回溯，把「唯一锚点（automationId 唯一、或 Name+ControlType 唯一）」尽量放在靠上的层级，舍弃冗余中间层——路径越短越抗布局变化。

### 4.2 定位算法（运行期）

```
1) 绑定窗口：按 processName + 标题/类名过滤 EnumWindows
   过滤规则：可见 + 标题非空 + 尺寸 > 100×100 + 标题精确匹配优先
   → 得到 hwnd（缓存进本次运行的「窗口句柄表」，后续同级元素复用）
2) 逐层下钻（禁止 Descendants 全扫）：
   对每一层 level：
     hits = FindAllBuildCache(Children, AndCondition(ControlType?, Name?, AutomationId?, ClassName?))
     命中多个 → 用 siblingIndex 取第 N 个；命中 0 个 → 该层回退策略：
       a) 放宽该层条件（丢 className → 丢 name → 只留 controlType）
       b) 若 level.required=false，跳过该层继续往下
     每层结果进会话缓存（同一流程内同一路径只解析一次，元素失效时清缓存重定位）
3) 全部失败 → 抛可读错误：哪一层没找到、当层实际候选（最多 5 个的 ct/name/aid/bounds）
   流程层已接「失败自动截图」（flow:error-screenshot），桌面元素失败也走它留证
```

### 4.3 与浏览器侧一致的两个概念

- **相似元素组**：桌面侧同样支持「一个描述符匹配多个同类控件 + 第几个」——列表项、大纲节点等场景复用同一交互（属性面板「第几个」）。
- **元素对象变量**：`uia.bindWindow` 产出窗口对象，`uia.getElements`（阶段 2）产出元素对象数组；变量类型沿用现有 `page`/`element` 的同伴，新增 `window` 类型或复用 `element`（实现时定，倾向新增 `window` 以免混淆）。

---

## 5. 拾取交互（对标影刀式桌面拾取）

```
进入拾取模式
  ① 主进程开全屏透明覆盖窗（每显示器一个，或一个覆盖整个虚拟桌面，alwaysOnTop + 透明 + 无边框）
  ② 覆盖窗「吃掉鼠标事件」（setIgnoreMouseEvents(false)）→ 点击不会落进被自动化程序，避免误触
  ③ 鼠标位置：主进程定时（50ms）取 screen.getCursorScreenPoint()，不依赖覆盖窗的 mousemove
  ④ 命中元素：调助手 fromPoint(x, y) → 元素信息
     - Win32 目标 1～7ms → 可 15～20Hz 跟随
     - Chromium 目标 59～264ms → 自适应节流到 3～5Hz，并先画「已知粗框」再补精确信息
     移动距离 < 4px 不重复命中（避免抖动时刷爆跨进程调用）
  ⑤ 高亮：覆盖窗按元素 BoundingRectangle 画描边（物理→逻辑像素换算）+ 角落信息卡
     （控件类型 / 名称 / automationId / 类名 / 是否可点击可输入 / 路径面包屑）
  ⑥ 单击捕获（也可 F2 捕获、Esc 取消）；Ctrl+单击 = 拾取「相似元素组」（阶段 2）
  ⑦ 捕获后：生成描述符 → 自动裁剪路径 → 可选「校验一次」（原地重定位，确认唯一命中）
     → 存入元素库（可命名）或直接写回组件属性（elementId 引用，与浏览器拾取同一套管线）
```

**为什么用 Electron 覆盖窗而不是助手画框**：高亮要跟手、要画信息卡、要响应 Esc，Electron 侧做视觉效果最省事；助手只负责「坐标 → 元素」的命中查询（它是本地进程间调用，无需每帧重开进程）。

**待定项（实现时需要拍板的两个交互细节）**：
- 拾取模式是否允许「点击穿透」到目标程序（影刀默认不穿透；不穿透最安全，但用户无法在拾取过程中操作目标程序——建议不穿透 + Esc 退出）。
- 拾取会话里是否顺带缓存整棵子树（一次 dump 换后续悬停 0ms）：Win32 便宜可缓存；Chromium 一次 depth-3 dump 要 845ms，建议**只缓存命中路径**，不做全树快照。

---

## 6. 组件清单（第一批）

新增分类 `uia`（`🪟 Windows 元素`，加在 `src/activities/index.ts` 的 `categories` 与 `allActivities`）。

| # | type | 名称 | 关键属性 | 输出 | 底层命令（助手侧） | 阶段 |
|---|---|---|---|---|---|---|
| 1 | `uia.bindWindow` | 绑定窗口 | 进程名/标题(匹配方式)/类名 | window 对象、hwnd、pid、title | `findWindow` | P0 |
| 2 | `uia.elementExists` | 判断元素是否存在 | 元素、超时(默认 0=即时) | exists(boolean) | `resolve` (即时/短等) | P0 |
| 3 | `uia.waitElement` | 等待元素出现/消失 | 元素、状态(出现/消失/可点击)、超时、轮询间隔 | 实际等待毫秒数 | `resolve` 轮询（循环在主进程，助手单次命令保持短） | P0 |
| 4 | `uia.clickElement` | 点击元素 | 元素、方式(自动/UIA模式/鼠标模拟)、按键、次数、偏移、点击前激活窗口 | 成功、实际坐标 | `invoke` / `click`(SetCursorPos+mouse_event) | P0 |
| 5 | `uia.setValue` | 输入文本 | 元素、内容、模式(自动/Value直写/模拟键入)、清空方式、输入间隔 | 成功、实际写入值 | `setValue` (+回读校验) | P0 |
| 6 | `uia.getText` | 获取文本 | 元素、取值方式(Name/Value/文本模式) | text | `getText` | P0 |
| 7 | `uia.getAttribute` | 获取元素属性 | 元素、属性(可多选) | enabled/visible/bounds/name/aid/ct… | `getAttr` | P0 |
| 8 | `uia.focusElement` | 元素聚焦/激活窗口 | 元素、是否激活所属窗口 | 成功 | `focus` / `activateWindow` | P0 |
| 9 | `uia.selectItem` | 选择/勾选元素 | 元素、方式(Toggle/Select/展开收起) | 成功、状态 | `pattern` | P1 |
| 10 | `uia.getTable` | 读取表格/列表 | 元素(容器)、列映射、最大行数 | 数据表 | `getTable`(Grid/Table/List 模式) | P1 |
| 11 | `uia.screenshotElement` | 元素截图 | 元素、保存路径、是否失败留证 | 文件路径、尺寸 | `bounds` + Electron 截图裁切 | P1 |
| 12 | `uia.dragElement` | 拖拽元素 | 源元素、目标元素/坐标、时长 | 成功 | `drag` | P2 |

沿用不改：`desktop.mouseClick`（坐标/图像）、`desktop.keyboard`/`hotkey`/`scroll`、`desktop.window`（窗口操作）作为**兜底与补充**（无 UIA 树的程序仍需它们）。

**属性面板**：`uia.*` 组件复用 `type: 'element'` 属性；`PropertiesPanel` 与 `ElementPickerModal` 增加「桌面元素」拾取入口（浏览器拾取流程不动）。

---

## 7. 进程与协议架构

```
渲染进程（组件执行器 uia-executor.ts）
   └─ window.electronAPI.uia.*            ← preload 暴露
        └─ 主进程 uia-manager.ts          ← 生命周期 + 队列 + 看门狗 + 缓存
             └─ 常驻子进程 uia-helper.exe（C#，stdin/stdout JSON Lines）
                  └─ UIAutomationClient / Win32 P/Invoke
```

**协议**（JSON Lines，行内 UTF-8）：

```jsonc
// 请求
{"id":41,"cmd":"resolve","args":{"hwnd":393986,"path":[…],"timeoutMs":0}}
// 响应
{"id":41,"ok":true,"ms":37,"data":{"found":true,"elementRef":"e17",
  "info":{"ct":"Button","name":"play-circle 运行","aid":"","cls":"",
          "bounds":[539,10,79,30],"patterns":["Invoke"],"enabled":true}}}
```

- **elementRef**：助手内部对已解析元素的短期引用（缓存表），后续 `invoke`/`setValue` 直接传 ref，避免重复下钻；元素失效（ElementNotAvailable）时返回 `stale:true`，manager 清缓存并重定位一次。
- **看门狗（必须有）**：每条命令带超时（交互类 3s、常规 10s、显式长任务另设）。超过 → 杀死并重启助手，把本次调用判失败并回报「目标程序无响应」。理由：UIA 跨进程调用会永久阻塞（第一版探针就被 Chromium 全后代搜索卡死 120s+）。
- **串行化**：所有命令经一条队列（UIA 客户端多线程并发查询同一元素树收益低、易踩 COM 线程问题）；`waitElement` 的轮询循环放在 manager 里（每轮发一条短命令），这样单条命令永远短、看门狗简单可靠。
- **编码**：助手显式 UTF-8 输入输出（§2.4 坑 3）。

**IPC 形状**（preload，对齐现有 `mail`/`process` 风格）：

```ts
uia: {
  pickStart: (opts?: { mode?: 'element' | 'similar' }) => ipcRenderer.invoke('uia:pick-start', opts),
  pickStop: () => ipcRenderer.invoke('uia:pick-stop'),
  onPick: (cb) => …,            // 拾取结果（描述符 + 信息卡数据）
  findWindow: (q) => …,          // 绑定窗口
  resolve: (desc, opts) => …,    // 定位元素（含 exists 语义）
  invoke: (ref|desc, opts) => …, // 点击
  setValue: (ref|desc, text, opts) => …,
  getText / getAttr / focus / pattern / bounds / screenshotElement …
  helperStatus: () => …          // 助手是否就绪/降级中（面板上给提示）
}
```

---

## 8. 风险与不适用场景

| 风险 | 影响 | 对策 |
|---|---|---|
| 提权目标程序（UIPI） | 看不到/点不动管理员窗口 | 检测完整性级别，明确提示「以管理员身份重启 Free-RPA」；文档写清 |
| Chromium 树昂贵 | 定位慢、悬停卡 | 逐层下钻 + CacheRequest + 会话缓存 + 自适应节流 + 看门狗 |
| 全后代搜索卡死 | 流程永久挂起 | 代码层禁用 Descendants 扫描（只允许 Children），命令级看门狗兜底 |
| DPI ≠ 100% 未验证 | 高亮框/点击坐标偏移 | 高亮与点击统一在「物理像素 ↔ DIP」换算层；上真机（125%/150%）验收后再发版 |
| Java/自绘/游戏界面无 UIA | 元件找不到 | 组件报错文案引导改用图像识别/坐标组件；不假装成功 |
| 元素树变化（软件升级） | 描述符失效 | 多锚点 + 每层回退 + 失败时给出候选诊断 + 一键重拾（元素库元素可「更新」） |
| 杀软误报新 exe | 首次编译产物被拦 | 产物固定路径 + 版本哈希目录；被杀软拦截时降级 PowerShell 通道 |
| 助手进程泄漏 | 残留进程 | app 退出/异常时统一 kill；启动时清理孤儿（按 exe 路径匹配） |

---

## 9. 测试方案

1. **单元测试（对齐 `desktop-powershell.ts` 的纯函数模式）**：路径裁剪、描述符序列化/反序列化（含旧数据无 `kind` 的兼容）、条件构造、C# 源码模板拼接（编译前可做括号/引号自检）。接入现有 `npm run selftest`。
2. **静态审计**：`scripts/audit-lib.ts` 的 `EXPECTED_CALLS` 补 12 项、`fixturesFor` 补描述符样例、`createMock` 补 `window.electronAPI.uia.*` 桩（浏览器模式跑流程时给确定性返回）。
3. **可重复靶程序（关键基建，等价于邮件测试里的「假 SMTP 服务器」）**：用同样的 csc 通道编一个 WinForms 靶应用（带固定 `automationId` 的输入框/按钮/复选/列表/树/表格），e2e 断言「输入 → 回读 → 点击 → 事件回执 → 等待 → 存在性判断」全链路。好处：确定、可重复、不依赖系统自带程序。
4. **真机 e2e（打包版 exe + CDP，沿用现有套路）**：
   - classic Win32：`charmap.exe`（本机已验证元素树）；`explorer.exe` 窗口。
   - Chromium：**Free-RPA 自身**（最方便、最直接体现 Chromium 类商业软件的支持度）。
   - 真实浏览器（Chrome/Edge）与 Qt/UWP 程序留待有环境时补。
   - 注意：本机 Win11 商店版记事本无法启动（§2.5），不要把它写进测试脚本。
5. **验收门槛**：首批组件在「Win32 靶程序 + Chromium 自身」两类目标上，点击/输入/等待/存在性判断全绿，且单次动作在 Win32 上 <100ms、在 Chromium 上 <500ms。

---

## 10. 分阶段落地

| 阶段 | 内容 | 预估 |
|---|---|---|
| P0-a 基建 | `uia-manager.ts`（编译/常驻/看门狗/队列/缓存）+ C# 助手（findWindow/resolve/invoke/setValue/getText/getAttr/fromPoint）+ preload/IPC + 单元与审计接入 | 1.5～2 天 |
| P0-b 拾取 | 覆盖窗高亮 + 悬停命中 + 点击捕获 + 描述符生成/裁剪 + `ElementPickerModal` 桌面模式 + 元素库存取 | 1.5～2 天 |
| P0-c 组件 | 组件 1～8（绑定窗口/存在/等待/点击/输入/取文本/取属性/聚焦）+ executor + 靶程序 e2e | 1～1.5 天 |
| P1 | 9～11（选择勾选/读表格/元素截图）+ 相似元素组 + 多显示器与 DPI 换算实测 + 文档/README | 1.5～2 天 |
| P2 | 拖拽、元素录制（`recorder.ts` 已有浏览器录制，可扩桌面）、UWP/Java 适配调研、预编译 exe 打包优化 | 按需 |

---

## 11. 附录：本次实证的复现命令

```bash
# 1) csc 是否存在
ls "C:/Windows/Microsoft.NET/Framework64/v4.0.30319/csc.exe"

# 2) PowerShell 一次性通道耗时（≈1.26s）
time powershell.exe -NoProfile -NonInteractive -Command \
  "Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; \
   ([System.Windows.Automation.AutomationElement]::RootElement).FindAll([System.Windows.Automation.TreeScope]::Children,[System.Windows.Automation.Condition]::TrueCondition).Count"

# 3) 编译探针（约 0.85s）
FW="C:/Windows/Microsoft.NET/Framework64/v4.0.30319"
"$FW/csc.exe" -nologo -optimize+ -platform:x64 \
  -r:"$FW/WPF/UIAutomationClient.dll" -r:"$FW/WPF/UIAutomationTypes.dll" -r:"$FW/WPF/WindowsBase.dll" \
  -out:UiaSpike.exe UiaSpike.cs

# 4) 常驻模式延迟 / 元素树 / 写入 / 逐层 vs 全后代
printf 'ping\nfindpoint 200 300\n' | ./UiaSpike.exe serve          # 0ms / 1ms
./UiaSpike.exe dump proc:charmap 4                                 # 经典 Win32 元素树
./UiaSpike.exe set 104 "HELLO-UIA"                                 # ValuePattern 写入 + 回读
./UiaSpike.exe find "hwnd:<主窗口>" Button - child                 # 28～54ms
./UiaSpike.exe find "hwnd:<主窗口>" Button - desc                  # >120s 未返回（禁止）
```

> 探针源码为临时文件（`scripts/uia-spike/`），验证完即删除；本方案已把关键结论与代码要点固化在文档里，实现阶段无需依赖它。
