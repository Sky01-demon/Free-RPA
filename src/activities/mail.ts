import { ActivityDefinition } from '../types';

const ACCOUNT_PROPS = [
  { name: 'host', label: '服务器地址', type: 'string', required: true, placeholder: 'smtp.qq.com / imap.qq.com', group: '基本设置' },
  { name: 'port', label: '端口', type: 'number', placeholder: '留空按加密方式取默认（SSL 465/993，STARTTLS 587/143）', group: '基本设置' },
  { name: 'secure', label: '加密方式', type: 'select', defaultValue: 'ssl', options: [
    { label: 'SSL/TLS（465/993）', value: 'ssl' },
    { label: 'STARTTLS / 不加密（587/143）', value: 'starttls' },
  ], description: 'QQ/163 等邮箱要用「授权码」当密码，不是登录密码', group: '基本设置' },
  { name: 'user', label: '账号', type: 'string', required: true, placeholder: 'you@qq.com', group: '基本设置' },
  { name: 'password', label: '密码/授权码', type: 'string', required: true, group: '基本设置' },
] as const;

/** 邮件自动化：SMTP 发送 / IMAP 收取 / 附件下载（影刀「邮件自动化」同类） */
export const mailActivities: ActivityDefinition[] = [
  {
    type: 'mail.send',
    label: '发送邮件',
    category: 'mail',
    icon: '📤',
    color: '#fa541c',
    description: '通过 SMTP 发送邮件，支持抄送/密送/HTML 正文/附件',
    properties: [
      ...ACCOUNT_PROPS,
      { name: 'to', label: '收件人', type: 'string', required: true, placeholder: 'a@x.com;b@x.com', description: '多个用分号或换行分隔', group: '基本设置' },
      { name: 'cc', label: '抄送', type: 'string', placeholder: '多个用分号分隔', group: '基本设置' },
      { name: 'bcc', label: '密送', type: 'string', placeholder: '多个用分号分隔', group: '基本设置' },
      { name: 'subject', label: '主题', type: 'string', group: '基本设置' },
      { name: 'bodyType', label: '正文类型', type: 'select', defaultValue: 'text', options: [
        { label: '纯文本', value: 'text' },
        { label: 'HTML', value: 'html' },
      ], group: '基本设置' },
      { name: 'body', label: '正文', type: 'textarea', placeholder: '支持 {{变量}} 插值', group: '基本设置' },
      { name: 'attachments', label: '附件', type: 'string', placeholder: 'D:\\报表.xlsx;D:\\发票.pdf', description: '多个用分号或换行分隔', group: '高级设置' },
    ],
    outputs: [
      { name: 'messageId', label: '邮件ID', type: 'string' },
      { name: 'sent', label: '是否成功', type: 'boolean' },
    ],
  },
  {
    type: 'mail.receive',
    label: '收取邮件',
    category: 'mail',
    icon: '📥',
    color: '#fa541c',
    description: '通过 IMAP 拉取邮件列表（主题/发件人/时间/附件名），结果存成列表变量',
    properties: [
      ...ACCOUNT_PROPS,
      { name: 'folder', label: '文件夹', type: 'string', defaultValue: 'INBOX', group: '高级设置' },
      { name: 'unreadOnly', label: '只取未读', type: 'boolean', defaultValue: false, group: '基本设置' },
      { name: 'subjectContains', label: '主题包含', type: 'string', placeholder: '留空=不过滤', group: '基本设置' },
      { name: 'fromContains', label: '发件人包含', type: 'string', placeholder: '留空=不过滤', group: '基本设置' },
      { name: 'sinceDays', label: '最近几天', type: 'number', placeholder: '留空=不限；填 7 = 只看最近 7 天', group: '高级设置' },
      { name: 'limit', label: '最多取几封', type: 'number', defaultValue: 10, group: '基本设置' },
      { name: 'resultVariable', label: '结果变量', type: 'string', defaultValue: 'mails', required: true, description: '列表里每封：{ uid, subject, from, to, date, seen, attachments }；主题/正文里用 {{mails[0].subject}} 取', group: '基本设置' },
    ],
    outputs: [
      { name: 'messages', label: '邮件列表', type: 'array' },
      { name: 'count', label: '数量', type: 'number' },
    ],
  },
  {
    type: 'mail.attachments',
    label: '下载邮件附件',
    category: 'mail',
    icon: '📎',
    color: '#fa541c',
    description: '把某封邮件的附件全部下载到指定目录（重名自动加序号，不覆盖）',
    properties: [
      ...ACCOUNT_PROPS,
      { name: 'folder', label: '文件夹', type: 'string', defaultValue: 'INBOX', group: '高级设置' },
      { name: 'uid', label: '邮件 uid', type: 'string', placeholder: '「收取邮件」结果里的 {{mails[0].uid}}；填了优先按它找', group: '基本设置' },
      { name: 'subjectContains', label: '主题包含（uid 没填时用）', type: 'string', placeholder: '按主题模糊匹配最新一封', group: '基本设置' },
      { name: 'saveDir', label: '保存目录', type: 'string', required: true, placeholder: 'D:\\下载\\附件', group: '基本设置' },
      { name: 'resultVariable', label: '结果变量', type: 'string', defaultValue: 'mailFiles', description: '下载到的文件路径列表', group: '基本设置' },
    ],
    outputs: [
      { name: 'files', label: '文件列表', type: 'array' },
      { name: 'count', label: '数量', type: 'number' },
      { name: 'success', label: '是否成功', type: 'boolean' },
    ],
  },
];
