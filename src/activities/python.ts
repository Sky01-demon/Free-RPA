import { ActivityDefinition } from '../types';

/**
 * Python 组件：跑自定义脚本 / 调自定义模块里的函数 / pip 装包 / 环境检查。
 *
 * 真正执行在主进程（electron/python-manager.ts），这里只描述面板字段与输出，
 * 由 src/engines/executors/python-executor.ts 翻译成 electronAPI.python.* 调用。
 */
export const pythonActivities: ActivityDefinition[] = [
  {
    type: 'python.run',
    label: '运行 Python',
    category: 'python',
    icon: '🐍',
    color: '#2f9e44',
    description: '运行 .py 脚本或内联 Python 代码：拿 stdout / 退出码，stdout 是 JSON 时自动解析成对象（可 import 已安装的第三方库）',
    properties: [
      { name: 'source', label: '代码来源', type: 'select', defaultValue: 'script', options: [
        { label: '📄 脚本文件（.py）', value: 'script' },
        { label: '✏️ 内联代码', value: 'code' },
      ], group: '基本设置' },
      { name: 'scriptPath', label: '脚本路径', type: 'string', placeholder: 'D:\\py\\my_job.py', description: '「脚本文件」时使用，支持 {{变量}}', group: '基本设置' },
      { name: 'code', label: 'Python 代码', type: 'code', defaultValue: 'import json\n\n# 内联代码会写成临时 .py 执行：可用 print 输出文本，\n# 也可用 json.dumps 打印结构化结果（配合下面「输出解析=JSON」）。\nprint(json.dumps({"hello": "world"}, ensure_ascii=False))', description: '「内联代码」时使用', group: '基本设置' },
      { name: 'args', label: '命令行参数', type: 'string', placeholder: '按空格拆分；也可写 JSON 数组 ["a","b"]，带空格的参数用引号包住', description: '脚本里用 sys.argv[1:] 取', group: '基本设置' },
      { name: 'outputMode', label: '输出解析', type: 'select', defaultValue: 'text', options: [
        { label: '文本（stdout 原文）', value: 'text' },
        { label: 'JSON（解析成对象/数组）', value: 'json' },
      ], description: 'JSON 模式取 stdout 里最后一段合法 JSON 放进 result', group: '基本设置' },
      { name: 'resultVariable', label: '结果变量', type: 'string', defaultValue: 'pythonResult', description: '存 {stdout, stderr, exitCode, result, success}', group: '基本设置' },
      { name: 'workDir', label: '工作目录', type: 'string', placeholder: '留空=脚本所在目录', description: '会加进 sys.path，旁边的 .py 可以直接 import', group: '高级设置' },
      { name: 'moduleDirs', label: '自定义模块目录', type: 'textarea', placeholder: '一行一个目录（可以留空）', description: '这些目录会加进 sys.path；应用自己的模块目录也会自动带上', group: '高级设置' },
      { name: 'interpreter', label: '解释器', type: 'select', defaultValue: 'auto', options: [
        { label: '自动探测', value: 'auto' },
        { label: 'py 启动器（py -3）', value: 'py' },
        { label: 'python 命令', value: 'python' },
        { label: '自定义路径', value: 'custom' },
      ], group: '高级设置' },
      { name: 'interpreterPath', label: '解释器路径', type: 'string', placeholder: 'C:\\Python312\\python.exe', description: '仅「自定义路径」时使用', group: '高级设置' },
      { name: 'timeout', label: '超时(秒)', type: 'number', defaultValue: 300, description: '0 = 不限时；超时会强制结束整棵进程树', group: '高级设置' },
    ],
    outputs: [
      { name: 'stdout', label: '标准输出', type: 'string' },
      { name: 'stderr', label: '错误输出', type: 'string' },
      { name: 'exitCode', label: '退出码', type: 'number' },
      { name: 'result', label: '解析结果', type: 'string' },
      { name: 'success', label: '是否成功', type: 'boolean' },
    ],
  },
  {
    type: 'python.callModule',
    label: '调用 Python 模块',
    category: 'python',
    icon: '🐍',
    color: '#2f9e44',
    description: 'import 你的自定义模块（模块名或 .py 路径）并调用里面的函数/方法：参数用 JSON 传，返回值自动转成 JSON 存进变量',
    properties: [
      { name: 'module', label: '模块', type: 'string', required: true, placeholder: 'mylib 或 D:\\py\\mylib.py', description: '模块名会被 import；带路径的 .py 直接按文件加载', group: '基本设置' },
      { name: 'function', label: '函数 / 方法', type: 'string', placeholder: 'process_data 或 MyClass.run', description: '留空 = 只导入模块，不调用', group: '基本设置' },
      { name: 'args', label: '位置参数（JSON 数组）', type: 'code', defaultValue: '[]', placeholder: '[1, "abc"]', description: '按顺序传给函数；单个值会自动包成数组', group: '基本设置' },
      { name: 'kwargs', label: '关键字参数（JSON 对象）', type: 'code', defaultValue: '{}', placeholder: '{"debug": true}', group: '基本设置' },
      { name: 'resultVariable', label: '结果变量', type: 'string', defaultValue: 'pythonResult', description: '存 {result, resultJson, success, error, stderr}', group: '基本设置' },
      { name: 'moduleDirs', label: '自定义模块目录', type: 'textarea', placeholder: '一行一个目录（可以留空）', description: '模块不在默认模块目录时，把所在目录填这里', group: '高级设置' },
      { name: 'workDir', label: '工作目录', type: 'string', placeholder: '留空=应用目录', group: '高级设置' },
      { name: 'interpreter', label: '解释器', type: 'select', defaultValue: 'auto', options: [
        { label: '自动探测', value: 'auto' },
        { label: 'py 启动器（py -3）', value: 'py' },
        { label: 'python 命令', value: 'python' },
        { label: '自定义路径', value: 'custom' },
      ], group: '高级设置' },
      { name: 'interpreterPath', label: '解释器路径', type: 'string', placeholder: 'C:\\Python312\\python.exe', description: '仅「自定义路径」时使用', group: '高级设置' },
      { name: 'timeout', label: '超时(秒)', type: 'number', defaultValue: 300, description: '0 = 不限时', group: '高级设置' },
    ],
    outputs: [
      { name: 'result', label: '函数返回值', type: 'object' },
      { name: 'resultJson', label: '返回值 JSON 文本', type: 'string' },
      { name: 'success', label: '是否成功', type: 'boolean' },
      { name: 'error', label: '错误信息', type: 'string' },
      { name: 'stderr', label: '模块输出/报错流', type: 'string' },
    ],
  },
  {
    type: 'python.pipInstall',
    label: '安装 Python 包',
    category: 'python',
    icon: '📦',
    color: '#2f9e44',
    description: 'pip install 第三方库（内置国内镜像，可升级、可装到用户目录），也可按 requirements.txt 安装',
    properties: [
      { name: 'packages', label: '要安装的包', type: 'code', required: true, defaultValue: 'requests', placeholder: 'requests,pandas\n或一行一个；也可直接写 requirements.txt 的路径', description: '逗号/空格/换行分隔；带 .txt 的按 requirements.txt 安装（路径含空格时请用引号括起来）', group: '基本设置' },
      { name: 'mirror', label: '下载源', type: 'select', defaultValue: 'tsinghua', options: [
        { label: '清华镜像（国内快）', value: 'tsinghua' },
        { label: '阿里云镜像', value: 'aliyun' },
        { label: '腾讯云镜像', value: 'tencent' },
        { label: '中科大镜像', value: 'ustc' },
        { label: '官方源 pypi.org', value: 'official' },
        { label: '自定义（下面填地址）', value: 'custom' },
      ], description: '国内网络建议用镜像；装不上时换官方源试试', group: '基本设置' },
      { name: 'mirrorUrl', label: '自定义镜像地址', type: 'string', placeholder: 'https://pypi.example.com/simple', description: '仅「自定义」时使用', group: '基本设置' },
      { name: 'upgrade', label: '升级到最新版', type: 'boolean', defaultValue: false, description: '已装过时加 --upgrade 强制升级', group: '基本设置' },
      { name: 'userSite', label: '装到当前用户目录', type: 'boolean', defaultValue: false, description: '对应 pip --user：没有写入权限、又不想用管理员时勾上', group: '基本设置' },
      { name: 'resultVariable', label: '结果变量', type: 'string', defaultValue: 'pythonPipResult', description: '存 {success, installed, exitCode, output}', group: '基本设置' },
      { name: 'interpreter', label: '解释器', type: 'select', defaultValue: 'auto', options: [
        { label: '自动探测', value: 'auto' },
        { label: 'py 启动器（py -3）', value: 'py' },
        { label: 'python 命令', value: 'python' },
        { label: '自定义路径', value: 'custom' },
      ], description: '装到哪个 Python 由它决定', group: '高级设置' },
      { name: 'interpreterPath', label: '解释器路径', type: 'string', placeholder: 'C:\\Python312\\python.exe', description: '仅「自定义路径」时使用', group: '高级设置' },
      { name: 'timeout', label: '超时(秒)', type: 'number', defaultValue: 600, description: '0 = 不限时；大包下载慢时调大', group: '高级设置' },
    ],
    outputs: [
      { name: 'success', label: '是否成功', type: 'boolean' },
      { name: 'installed', label: '本次安装的包', type: 'array' },
      { name: 'exitCode', label: '退出码', type: 'number' },
      { name: 'output', label: 'pip 输出', type: 'string' },
    ],
  },
  {
    type: 'python.checkEnv',
    label: '检查 Python 环境',
    category: 'python',
    icon: '🔍',
    color: '#2f9e44',
    description: '探测本机 Python（版本/路径/可用性），可选列出已安装的包，并给出自定义模块目录',
    properties: [
      { name: 'interpreter', label: '解释器', type: 'select', defaultValue: 'auto', options: [
        { label: '自动探测', value: 'auto' },
        { label: 'py 启动器（py -3）', value: 'py' },
        { label: 'python 命令', value: 'python' },
        { label: '自定义路径', value: 'custom' },
      ], group: '基本设置' },
      { name: 'interpreterPath', label: '解释器路径', type: 'string', placeholder: 'C:\\Python312\\python.exe', description: '仅「自定义路径」时使用', group: '基本设置' },
      { name: 'listPackages', label: '同时列出已安装的包', type: 'boolean', defaultValue: false, description: '会执行一次 pip list（稍慢，但方便排查缺哪个库）', group: '基本设置' },
      { name: 'resultVariable', label: '结果变量', type: 'string', defaultValue: 'pythonEnv', description: '存 {available, version, path, packages, modulesDir}', group: '基本设置' },
    ],
    outputs: [
      { name: 'available', label: '是否可用', type: 'boolean' },
      { name: 'version', label: 'Python 版本', type: 'string' },
      { name: 'path', label: '解释器路径', type: 'string' },
      { name: 'packages', label: '已安装的包', type: 'array' },
      { name: 'modulesDir', label: '自定义模块目录', type: 'string' },
    ],
  },
  {
    type: 'python.openModulesDir',
    label: '打开 Python 模块目录',
    category: 'python',
    icon: '📂',
    color: '#2f9e44',
    description: '在资源管理器里打开应用的「自定义模块目录」：把 mylib.py 丢进去，任何 Python 组件里都能直接 import mylib',
    properties: [
      { name: 'resultVariable', label: '结果变量', type: 'string', placeholder: '留空=不写变量；写变量名则保存目录路径', group: '基本设置' },
    ],
    outputs: [
      { name: 'dir', label: '模块目录', type: 'string' },
      { name: 'opened', label: '是否已打开', type: 'boolean' },
    ],
  },
];
