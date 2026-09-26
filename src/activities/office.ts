import { ActivityDefinition } from '../types';

/** 办公文档自动化：PDF 提取/合并/拆分 + Word 读取/生成/转 PDF（处理在主进程） */
export const officeActivities: ActivityDefinition[] = [
  {
    type: 'pdf.extractText',
    label: '提取PDF文本',
    category: 'office',
    icon: '📄',
    color: '#8231d3',
    description: '读取 PDF 全部页的文本内容（扫描件没有文字层时请配合 OCR）',
    properties: [
      { name: 'filePath', label: 'PDF 文件', type: 'string', required: true, placeholder: 'D:\\报表.pdf', group: '基本设置' },
      { name: 'resultVariable', label: '结果变量', type: 'string', defaultValue: 'pdfText', required: true, group: '基本设置' },
    ],
    outputs: [
      { name: 'text', label: '文本内容', type: 'string' },
      { name: 'pages', label: '页数', type: 'number' },
    ],
  },
  {
    type: 'pdf.merge',
    label: '合并PDF',
    category: 'office',
    icon: '📚',
    color: '#8231d3',
    description: '按顺序把多个 PDF 合成一个',
    properties: [
      { name: 'paths', label: 'PDF 列表', type: 'textarea', required: true, placeholder: 'D:\\a.pdf\nD:\\b.pdf', description: '每行一个（也可分号分隔），按从上到下的顺序合并', group: '基本设置' },
      { name: 'outPath', label: '输出到', type: 'string', required: true, placeholder: 'D:\\合并.pdf', group: '基本设置' },
    ],
    outputs: [
      { name: 'pages', label: '总页数', type: 'number' },
      { name: 'success', label: '是否成功', type: 'boolean' },
    ],
  },
  {
    type: 'pdf.split',
    label: '拆分PDF',
    category: 'office',
    icon: '✂️',
    color: '#8231d3',
    description: '按「每页一个文件」或「页码范围」拆分 PDF',
    properties: [
      { name: 'filePath', label: 'PDF 文件', type: 'string', required: true, placeholder: 'D:\\报表.pdf', group: '基本设置' },
      { name: 'mode', label: '拆分方式', type: 'select', defaultValue: 'each', options: [
        { label: '每页一个文件', value: 'each' },
        { label: '按页码范围', value: 'range' },
      ], group: '基本设置' },
      { name: 'range', label: '页码范围', type: 'string', placeholder: '2-4（第 2 到第 4 页，1 起）', description: '仅「按页码范围」时填写', group: '基本设置' },
      { name: 'outDir', label: '输出目录', type: 'string', placeholder: '留空=和原文件同目录', group: '基本设置' },
      { name: 'resultVariable', label: '结果变量', type: 'string', defaultValue: 'pdfFiles', description: '拆出的文件路径列表', group: '高级设置' },
    ],
    outputs: [
      { name: 'files', label: '文件列表', type: 'array' },
      { name: 'success', label: '是否成功', type: 'boolean' },
    ],
  },
  {
    type: 'word.extractText',
    label: '读取Word',
    category: 'office',
    icon: '📃',
    color: '#8231d3',
    description: '读取 .docx 的文本或 HTML（旧版 .doc 请先另存为 .docx）',
    properties: [
      { name: 'filePath', label: 'Word 文件', type: 'string', required: true, placeholder: 'D:\\文档.docx', group: '基本设置' },
      { name: 'format', label: '输出格式', type: 'select', defaultValue: 'text', options: [
        { label: '纯文本', value: 'text' },
        { label: 'HTML', value: 'html' },
      ], group: '基本设置' },
      { name: 'resultVariable', label: '结果变量', type: 'string', defaultValue: 'wordText', required: true, group: '基本设置' },
    ],
    outputs: [
      { name: 'content', label: '内容', type: 'string' },
    ],
  },
  {
    type: 'word.create',
    label: '生成Word',
    category: 'office',
    icon: '📝',
    color: '#8231d3',
    description: '按行生成 .docx：# 一级标题、## 二级标题、- 项目符号、其余为普通段落（支持 {{变量}}）',
    properties: [
      { name: 'filePath', label: '输出到', type: 'string', required: true, placeholder: 'D:\\周报.docx', group: '基本设置' },
      { name: 'title', label: '文档标题', type: 'string', placeholder: '留空=不加大标题', group: '基本设置' },
      { name: 'content', label: '正文内容', type: 'textarea', placeholder: '# 本周完成\n- 完成了xx\n## 下周计划\n- 开始yy', group: '基本设置' },
    ],
    outputs: [
      { name: 'path', label: '文件路径', type: 'string' },
      { name: 'success', label: '是否成功', type: 'boolean' },
    ],
  },
  {
    type: 'word.toPdf',
    label: 'Word转PDF',
    category: 'office',
    icon: '🖨️',
    color: '#8231d3',
    description: '把 .docx/.doc 转成 PDF（用本机 Word 的转换能力，需装有 Microsoft Word）',
    properties: [
      { name: 'filePath', label: 'Word 文件', type: 'string', required: true, placeholder: 'D:\\文档.docx', group: '基本设置' },
      { name: 'outPath', label: 'PDF 输出到', type: 'string', placeholder: '留空=同目录同名 .pdf', group: '基本设置' },
      { name: 'resultVariable', label: '结果变量', type: 'string', defaultValue: 'pdfPath', description: '生成的 PDF 路径', group: '高级设置' },
    ],
    outputs: [
      { name: 'path', label: 'PDF 路径', type: 'string' },
      { name: 'success', label: '是否成功', type: 'boolean' },
    ],
  },
];
