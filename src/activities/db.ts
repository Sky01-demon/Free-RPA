import { ActivityDefinition } from '../types';

/** 数据库自动化：连接 / 执行 SQL / 断开（驱动在主进程，全部纯 JS） */
export const dbActivities: ActivityDefinition[] = [
  {
    type: 'db.connect',
    label: '连接数据库',
    category: 'db',
    icon: '🗄️',
    color: '#2f54eb',
    description: '打开一个数据库连接，句柄存进变量；后续「执行 SQL」用 {{变量}} 引用',
    properties: [
      { name: 'type', label: '数据库类型', type: 'select', defaultValue: 'mysql', options: [
        { label: 'MySQL', value: 'mysql' },
        { label: 'PostgreSQL', value: 'postgres' },
        { label: 'SQL Server', value: 'mssql' },
        { label: 'SQLite（本地文件）', value: 'sqlite' },
      ], group: '基本设置' },
      { name: 'host', label: '主机', type: 'string', defaultValue: '127.0.0.1', description: 'SQLite 不需要', group: '基本设置' },
      { name: 'port', label: '端口', type: 'number', placeholder: '留空按类型取默认（3306/5432/1433）', group: '基本设置' },
      { name: 'user', label: '用户名', type: 'string', group: '基本设置' },
      { name: 'password', label: '密码', type: 'string', group: '基本设置' },
      { name: 'database', label: '数据库名', type: 'string', group: '基本设置' },
      { name: 'filePath', label: '数据库文件', type: 'string', placeholder: 'D:\\data\\app.db', description: '仅 SQLite：文件不存在会自动新建', group: '基本设置' },
      { name: 'timeoutSec', label: '连接超时(秒)', type: 'number', defaultValue: 15, group: '高级设置' },
      { name: 'resultVariable', label: '连接变量', type: 'string', defaultValue: 'dbConn', required: true, description: '句柄存这里；后续组件「连接」填 {{dbConn}}', group: '基本设置' },
    ],
    outputs: [
      { name: 'handle', label: '连接句柄', type: 'string' },
      { name: 'success', label: '是否成功', type: 'boolean' },
    ],
  },
  {
    type: 'db.query',
    label: '执行 SQL',
    category: 'db',
    icon: '🧾',
    color: '#2f54eb',
    description: '在连接上执行 SQL：查询返回行列表，增删改返回受影响行数；参数占位符统一用 ?',
    properties: [
      { name: 'handle', label: '连接', type: 'string', required: true, placeholder: '{{dbConn}}', description: '「连接数据库」产出的句柄变量', group: '基本设置' },
      { name: 'sql', label: 'SQL 语句', type: 'textarea', required: true, placeholder: 'SELECT * FROM users WHERE age > ?', group: '基本设置' },
      { name: 'params', label: '参数', type: 'string', placeholder: '["张三", 18] 或 {{列表变量}}', description: 'JSON 数组，按 ? 顺序填；pg 自动换 $1…，mssql 自动换 @p1…', group: '高级设置' },
      { name: 'resultVariable', label: '结果变量', type: 'string', defaultValue: 'dbResult', required: true, description: 'SELECT 存行列表（对象数组），增删改存受影响行数', group: '基本设置' },
    ],
    outputs: [
      { name: 'rows', label: '行列表', type: 'array' },
      { name: 'rowCount', label: '行数', type: 'number' },
      { name: 'affected', label: '受影响行数', type: 'number' },
    ],
  },
  {
    type: 'db.close',
    label: '断开数据库',
    category: 'db',
    icon: '🔌',
    color: '#2f54eb',
    description: '关闭一个数据库连接（SQLite 未保存的写入会在此时落盘）',
    properties: [
      { name: 'handle', label: '连接', type: 'string', required: true, placeholder: '{{dbConn}}', group: '基本设置' },
    ],
    outputs: [
      { name: 'success', label: '是否成功', type: 'boolean' },
    ],
  },
];
