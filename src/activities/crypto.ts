import { ActivityDefinition } from '../types';

const HASH_OPTIONS = [
  { label: 'SHA-256（默认，推荐）', value: 'SHA-256' },
  { label: 'SHA-1', value: 'SHA-1' },
  { label: 'SHA-384', value: 'SHA-384' },
  { label: 'SHA-512', value: 'SHA-512' },
];

const ENCODING_OPTIONS = [
  { label: '十六进制 hex', value: 'hex' },
  { label: 'Base64', value: 'base64' },
];

/** 加解密（对齐影刀「加解密」类别）：哈希 / HMAC 签名 / 对称加密解密 */
export const cryptoActivities: ActivityDefinition[] = [
  {
    type: 'crypto.hash',
    label: '哈希计算',
    category: 'crypto',
    icon: '🔐',
    color: '#c41d7f',
    description: '对文本做 SHA-1 / SHA-256 / SHA-384 / SHA-512 哈希（常用于去重、指纹、校验）',
    properties: [
      { name: 'input', label: '文本', type: 'expression', required: true, placeholder: '要计算哈希的内容，支持 {{变量}}', group: '基本设置' },
      { name: 'algorithm', label: '算法', type: 'select', defaultValue: 'SHA-256', options: HASH_OPTIONS, group: '基本设置' },
      { name: 'encoding', label: '输出编码', type: 'select', defaultValue: 'hex', options: ENCODING_OPTIONS, group: '高级设置' },
      { name: 'resultVariable', label: '结果变量', type: 'string', defaultValue: 'hashValue', group: '基本设置' },
    ],
    outputs: [
      { name: 'value', label: '哈希值', type: 'string' },
      { name: 'algorithm', label: '算法', type: 'string' },
      { name: 'encoding', label: '输出编码', type: 'string' },
    ],
  },
  {
    type: 'crypto.hmac',
    label: 'HMAC 签名',
    category: 'crypto',
    icon: '🧾',
    color: '#c41d7f',
    description: '用密钥对内容做 HMAC 签名（接口验签、鉴权头常用）',
    properties: [
      { name: 'message', label: '待签名内容', type: 'expression', required: true, group: '基本设置' },
      { name: 'secret', label: '密钥', type: 'string', required: true, group: '基本设置' },
      { name: 'algorithm', label: '算法', type: 'select', defaultValue: 'SHA-256', options: HASH_OPTIONS, group: '基本设置' },
      { name: 'encoding', label: '输出编码', type: 'select', defaultValue: 'hex', options: ENCODING_OPTIONS, group: '高级设置' },
      { name: 'resultVariable', label: '结果变量', type: 'string', defaultValue: 'signature', group: '基本设置' },
    ],
    outputs: [
      { name: 'value', label: '签名', type: 'string' },
      { name: 'algorithm', label: '算法', type: 'string' },
      { name: 'encoding', label: '输出编码', type: 'string' },
    ],
  },
  {
    type: 'crypto.aes',
    label: '对称加密/解密',
    category: 'crypto',
    icon: '🔒',
    color: '#c41d7f',
    description: '用密码对文本做 AES-GCM 加密或解密（输出 salt:iv:密文，可存文件/数据库）',
    properties: [
      { name: 'operation', label: '操作', type: 'select', defaultValue: 'encrypt', options: [
        { label: '加密', value: 'encrypt' },
        { label: '解密', value: 'decrypt' },
      ], group: '基本设置' },
      { name: 'input', label: '文本 / 密文', type: 'expression', required: true, group: '基本设置' },
      { name: 'password', label: '密码', type: 'string', required: true, description: '加密与解密必须用同一个密码', group: '基本设置' },
      { name: 'iterations', label: '密钥迭代次数', type: 'number', defaultValue: 10000, description: '越大越难爆破、也越慢；默认 10000', group: '高级设置' },
      { name: 'resultVariable', label: '结果变量', type: 'string', defaultValue: 'cryptoResult', group: '基本设置' },
    ],
    outputs: [{ name: 'value', label: '加密后密文 / 解密后明文', type: 'string' }],
  },
];
