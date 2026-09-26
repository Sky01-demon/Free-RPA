/**
 * 办公文档执行器（PDF / Word）。
 *
 * 真正的解析与生成在主进程 electron/office-manager.ts（pdf-lib / pdf-parse / mammoth / docx，
 * Word→PDF 走本机 COM），渲染进程只经 preload 的 electronAPI.office 调用。
 * 这里把面板字段翻译成调用参数，并把内容/路径回填成变量。
 */
import { ExecutionContext } from './activity-router';
import { getApi } from './io-helpers';

type RegisterFn = (type: string, fn: (ctx: ExecutionContext) => Promise<any>) => void;

/** 「PDF 列表」这类多值字段：每行一个，也接受分号分隔 */
export function splitPaths(raw: any): string[] {
  return String(raw ?? '')
    .split(/[;\n\r]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function officeApi(ctx: ExecutionContext, feature: string): any {
  const api = getApi();
  if (!api?.office) {
    ctx.log('warn', `ℹ️ ${feature}需要 Electron 桌面版（当前环境不可用，已跳过）`);
    return null;
  }
  return api.office;
}

export function registerOfficeExecutors(register: RegisterFn) {
  register('pdf.extractText', async (ctx) => {
    const { filePath, resultVariable } = ctx.config;
    const api = officeApi(ctx, '提取 PDF 文本');
    if (!api) return { text: '', pages: 0 };
    const file = String(filePath ?? '');
    ctx.log('info', `📄 正在提取 PDF 文本：${file}`);
    const res = await api.pdfExtractText(file);
    const text = String(res?.text ?? '');
    const pages = Number(res?.pages ?? 0) || 0;
    if (resultVariable) ctx.setVariable(resultVariable, text);
    ctx.log('success', `✅ 提取完成：${pages} 页 / ${text.length} 字符，已存入变量 {{${resultVariable}}}`);
    if (!text.trim()) ctx.log('warn', '⚠️ 没提取到文字：可能是扫描件（没有文字层），这种要先 OCR');
    return { text, pages };
  });

  register('pdf.merge', async (ctx) => {
    const { paths, outPath } = ctx.config;
    const api = officeApi(ctx, '合并 PDF');
    if (!api) return { pages: 0, success: false };
    const list = splitPaths(paths);
    const out = String(outPath ?? '');
    if (list.length < 2) {
      ctx.log('error', `❌ 合并至少需要 2 个 PDF（当前填了 ${list.length} 个）`);
      return { pages: 0, success: false };
    }
    ctx.log('info', `📚 正在合并 ${list.length} 个 PDF → ${out}`);
    const res = await api.pdfMerge(list, out);
    const pages = Number(res?.pages ?? 0) || 0;
    ctx.log('success', `✅ 合并完成：${pages} 页 → ${res?.path || out}`);
    return { pages, success: res?.success !== false };
  });

  register('pdf.split', async (ctx) => {
    const { filePath, mode, range, outDir, resultVariable } = ctx.config;
    const api = officeApi(ctx, '拆分 PDF');
    if (!api) return { files: [], success: false };
    const file = String(filePath ?? '');
    const splitMode = String(mode || 'each') === 'range' ? 'range' : 'each';
    const dir = String(outDir ?? '');
    ctx.log('info', `✂️ 正在拆分 PDF：${file}（${splitMode === 'range' ? `页码范围 ${range || '(未填)'}` : '每页一个文件'}）`);
    const res = await api.pdfSplit(file, dir, splitMode, String(range ?? ''));
    const files: string[] = Array.isArray(res?.files) ? res.files : [];
    if (resultVariable) ctx.setVariable(resultVariable, files);
    ctx.log('success', `✅ 拆分完成：${files.length} 个文件，已存入变量 {{${resultVariable}}}`);
    return { files, success: res?.success !== false };
  });

  register('word.extractText', async (ctx) => {
    const { filePath, format, resultVariable } = ctx.config;
    const api = officeApi(ctx, '读取 Word');
    if (!api) return { content: '' };
    const file = String(filePath ?? '');
    const outFormat = String(format || 'text') === 'html' ? 'html' : 'text';
    ctx.log('info', `📃 正在读取 Word：${file}（${outFormat === 'html' ? 'HTML' : '纯文本'}）`);
    const res = await api.wordExtractText(file, outFormat);
    const content = String(res?.content ?? '');
    if (resultVariable) ctx.setVariable(resultVariable, content);
    ctx.log('success', `✅ 读取完成：${content.length} 字符，已存入变量 {{${resultVariable}}}`);
    return { content };
  });

  register('word.create', async (ctx) => {
    const { filePath, title, content } = ctx.config;
    const api = officeApi(ctx, '生成 Word');
    if (!api) return { path: '', success: false };
    const file = String(filePath ?? '');
    ctx.log('info', `📝 正在生成 Word：${file}`);
    const res = await api.wordCreate(file, String(content ?? ''), String(title ?? ''));
    const out = String(res?.path || file);
    ctx.log('success', `✅ 已生成 ${out}`);
    return { path: out, success: res?.success !== false };
  });

  register('word.toPdf', async (ctx) => {
    const { filePath, outPath, resultVariable } = ctx.config;
    const api = officeApi(ctx, 'Word 转 PDF');
    if (!api) return { path: '', success: false };
    const file = String(filePath ?? '');
    const out = String(outPath ?? '');
    ctx.log('info', `🖨️ 正在把 Word 转 PDF：${file}${out ? ` → ${out}` : '（输出到同目录）'}`);
    const res = await api.wordToPdf(file, out);
    const path = String(res?.path || out);
    if (resultVariable && path) ctx.setVariable(resultVariable, path);
    ctx.log('success', `✅ 转换完成：${path}`);
    return { path, success: res?.success !== false };
  });
}
