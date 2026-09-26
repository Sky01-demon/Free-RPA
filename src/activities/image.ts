import { ActivityDefinition } from '../types';

export const imageActivities: ActivityDefinition[] = [
  {
    type: 'image.screenshot',
    label: '屏幕截图',
    category: 'image',
    icon: '📸',
    color: '#722ed1',
    description: '截取屏幕或指定区域的截图（可用于后续图像查找）',
    properties: [
      { name: 'savePath', label: '保存路径', type: 'string', placeholder: 'screenshots/shot.png（留空则不保存到磁盘）', group: '基本设置' },
      { name: 'region', label: '截取区域', type: 'string', placeholder: 'x,y,w,h 留空截全屏', group: '高级设置' },
    ],
    outputs: [{ name: 'screenshot', label: '截图数据', type: 'object' }],
  },
  {
    type: 'image.findTemplate',
    label: '图像查找',
    category: 'image',
    icon: '🔍',
    color: '#722ed1',
    description: '在屏幕中查找指定图片模板的位置',
    properties: [
      { name: 'templatePath', label: '模板图片路径', type: 'string', required: true, group: '基本设置' },
      { name: 'threshold', label: '匹配阈值', type: 'number', defaultValue: 0.8, description: '0-1之间，越高要求越精确', group: '高级设置' },
      { name: 'tolerance', label: '像素容差', type: 'number', defaultValue: 30, description: '单点颜色差异容忍度，抗缩放/压缩噪声', group: '高级设置' },
    ],
    outputs: [
      { name: 'found', label: '是否找到', type: 'boolean' },
      { name: 'x', label: 'X坐标', type: 'number' },
      { name: 'y', label: 'Y坐标', type: 'number' },
      { name: 'confidence', label: '相似度', type: 'number' },
    ],
  },
  {
    type: 'image.ocr',
    label: '文字识别(OCR)',
    category: 'image',
    icon: '📝',
    color: '#722ed1',
    description: '识别图片或屏幕截图中的文字',
    properties: [
      { name: 'imagePath', label: '图片路径', type: 'string', placeholder: '留空=识别当前屏幕，可填文件路径或URL', group: '基本设置' },
      { name: 'language', label: '识别语言', type: 'select', defaultValue: 'chi_sim+eng', options: [
        { label: '中文+英文', value: 'chi_sim+eng' },
        { label: '仅中文', value: 'chi_sim' },
        { label: '仅英文', value: 'eng' },
        { label: '日文', value: 'jpn' },
      ], group: '基本设置' },
      { name: 'resultVariable', label: '结果变量', type: 'string', defaultValue: 'ocrResult', description: '识别文本会写入该变量', group: '输出设置' },
    ],
    outputs: [
      { name: 'text', label: '识别文本', type: 'string' },
      { name: 'confidence', label: '置信度', type: 'number' },
    ],
  },
  {
    type: 'image.findText',
    label: '屏幕文字查找',
    category: 'image',
    icon: '🔎',
    color: '#722ed1',
    description: '在屏幕截图中查找指定文字的位置',
    properties: [
      { name: 'text', label: '查找文字', type: 'string', required: true, group: '基本设置' },
      { name: 'language', label: '识别语言', type: 'select', defaultValue: 'chi_sim+eng', options: [
        { label: '中文+英文', value: 'chi_sim+eng' },
        { label: '仅中文', value: 'chi_sim' },
        { label: '仅英文', value: 'eng' },
      ], group: '基本设置' },
    ],
    outputs: [
      { name: 'found', label: '是否找到', type: 'boolean' },
      { name: 'x', label: 'X坐标', type: 'number' },
      { name: 'y', label: 'Y坐标', type: 'number' },
    ],
  },
  {
    type: 'image.findColor',
    label: '颜色查找',
    category: 'image',
    icon: '🎨',
    color: '#722ed1',
    description: '在屏幕中查找指定颜色的位置',
    properties: [
      { name: 'color', label: '颜色值', type: 'string', required: true, placeholder: '#FF0000', group: '基本设置' },
      { name: 'tolerance', label: '容差', type: 'number', defaultValue: 10, group: '高级设置' },
    ],
    outputs: [
      { name: 'found', label: '是否找到', type: 'boolean' },
      { name: 'x', label: 'X坐标', type: 'number' },
      { name: 'y', label: 'Y坐标', type: 'number' },
    ],
  },
];
