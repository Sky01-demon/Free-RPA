/**
 * 办公文档自动化（主进程）：PDF 提取/合并/拆分 + Word 读取/生成/转 PDF。
 *
 * - PDF：pdf-parse（读文本，v3 的 PDFParse 类）+ pdf-lib（合并/拆分，纯 JS）
 * - Word 读：mammoth（.docx → 纯文本/HTML）
 * - Word 写：docx 库（按行解析简单标记：# 标题 / - 列表 / 普通段落）
 * - Word → PDF：本机 COM（需要装了 Microsoft Word；WPS 不支持此通道）
 *
 * 与 mail-manager 同一套分法：纯函数导出供 selftest 真跑，registerOfficeIPC() 只做包装。
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFile } from 'node:child_process';

function loadDriver(name: string): any {
  try {
    return require(name);
  } catch (err: any) {
    throw new Error(`文档驱动 ${name} 未安装：${err.message}`);
  }
}

/** "1,2" / 换行分号分隔的多路径 → 数组（与上传文件组件同一套写法习惯） */
function splitPaths(raw: any): string[] {
  return String(raw || '').split(/[;\n]/).map((s) => s.trim()).filter(Boolean);
}

/** pdf-parse v3 会在文本末尾给每页加 "-- n of m --" 分隔行，输出前剥掉 */
function stripPageMarkers(text: string): string {
  return String(text || '')
    .split(/\r?\n/)
    .filter((line) => !/^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/.test(line))
    .join('\n')
    .trim();
}

/** 提取 PDF 文本（全部页） */
export async function pdfExtractText(filePath: string): Promise<{ text: string; pages: number }> {
  if (!filePath) throw new Error('缺少 PDF 文件路径');
  const { PDFParse } = loadDriver('pdf-parse');
  const data = new Uint8Array(await fs.promises.readFile(filePath));
  const parser = new PDFParse({ data });
  try {
    const result = await parser.getText();
    return { text: stripPageMarkers(result?.text || ''), pages: Number(result?.total) || 0 };
  } finally {
    await parser.destroy?.().catch?.(() => {});
  }
}

/** 合并多个 PDF（按传入顺序） */
export async function pdfMerge(paths: string[], outPath: string): Promise<{ success: boolean; pages: number; path: string }> {
  const list = splitPaths(Array.isArray(paths) ? paths.join('\n') : paths);
  if (list.length < 2) throw new Error('合并至少需要 2 个 PDF 文件');
  if (!outPath) throw new Error('缺少输出路径');
  const { PDFDocument } = loadDriver('pdf-lib');
  const out = await PDFDocument.create();
  for (const p of list) {
    const src = await PDFDocument.load(await fs.promises.readFile(p), { ignoreEncryption: true });
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach((pg: any) => out.addPage(pg));
  }
  await fs.promises.mkdir(path.dirname(outPath), { recursive: true });
  await fs.promises.writeFile(outPath, Buffer.from(await out.save()));
  return { success: true, pages: out.getPageCount(), path: outPath };
}

/** 拆分 PDF：mode=each 每页一个文件；mode=range 按页码范围（1 起，如 "2-4"）拆出一个文件 */
export async function pdfSplit(
  filePath: string,
  outDir: string,
  mode: 'each' | 'range' = 'each',
  range?: string,
): Promise<{ success: boolean; files: string[] }> {
  if (!filePath) throw new Error('缺少 PDF 文件路径');
  const { PDFDocument } = loadDriver('pdf-lib');
  const src = await PDFDocument.load(await fs.promises.readFile(filePath), { ignoreEncryption: true });
  const total = src.getPageCount();
  const base = path.basename(filePath, path.extname(filePath));
  const dir = outDir || path.dirname(filePath);
  await fs.promises.mkdir(dir, { recursive: true });
  const files: string[] = [];

  if (mode === 'range') {
    const m = /^(\d+)\s*-\s*(\d+)$/.exec(String(range || '').trim());
    if (!m) throw new Error(`页码范围格式应为「2-4」（当前 PDF 共 ${total} 页）`);
    const start = Math.max(1, parseInt(m[1], 10));
    const end = Math.min(total, parseInt(m[2], 10));
    if (start > end) throw new Error(`页码范围无效：${start}-${end}`);
    const out = await PDFDocument.create();
    const indices = [];
    for (let i = start - 1; i < end; i++) indices.push(i);
    const pages = await out.copyPages(src, indices);
    pages.forEach((pg: any) => out.addPage(pg));
    const outPath = path.join(dir, `${base}_p${start}-${end}.pdf`);
    await fs.promises.writeFile(outPath, Buffer.from(await out.save()));
    files.push(outPath);
  } else {
    for (let i = 0; i < total; i++) {
      const out = await PDFDocument.create();
      const pages = await out.copyPages(src, [i]);
      pages.forEach((pg: any) => out.addPage(pg));
      const outPath = path.join(dir, `${base}_第${i + 1}页.pdf`);
      await fs.promises.writeFile(outPath, Buffer.from(await out.save()));
      files.push(outPath);
    }
  }
  return { success: true, files };
}

/** 提取 Word（.docx）文本或 HTML */
export async function wordExtractText(filePath: string, format: 'text' | 'html' = 'text'): Promise<{ content: string }> {
  if (!filePath) throw new Error('缺少 Word 文件路径');
  if (!/\.docx$/i.test(filePath)) throw new Error('只支持 .docx（旧版 .doc 请先用 Word 另存为 .docx）');
  const mammoth = loadDriver('mammoth');
  const buffer = await fs.promises.readFile(filePath);
  if (format === 'html') {
    const r = await mammoth.convertToHtml({ buffer });
    return { content: String(r?.value || '') };
  }
  const r = await mammoth.extractRawText({ buffer });
  return { content: String(r?.value || '') };
}

/**
 * 生成 Word（.docx）。content 按行解析：
 *   "# 文本" → 一级标题；"## 文本" → 二级标题；"- 文本" → 项目符号；空行跳过；其余为普通段落。
 * 支持 {{变量}} 吗？—— 支持：执行器先插值，这里只拿到最终文本。
 */
export async function wordCreate(filePath: string, content: string, title?: string): Promise<{ success: boolean; path: string }> {
  if (!filePath) throw new Error('缺少输出路径');
  if (!/\.docx$/i.test(filePath)) throw new Error('输出文件需要是 .docx');
  const { Document, Packer, Paragraph, TextRun, HeadingLevel } = loadDriver('docx');
  const children: any[] = [];
  if (title) children.push(new Paragraph({ text: title, heading: HeadingLevel.TITLE }));
  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    if (line.startsWith('## ')) children.push(new Paragraph({ text: line.slice(3), heading: HeadingLevel.HEADING_2 }));
    else if (line.startsWith('# ')) children.push(new Paragraph({ text: line.slice(2), heading: HeadingLevel.HEADING_1 }));
    else if (line.startsWith('- ')) children.push(new Paragraph({ text: line.slice(2), bullet: { level: 0 } }));
    else children.push(new Paragraph({ children: [new TextRun(line)] }));
  }
  const doc = new Document({ sections: [{ children: children.length ? children : [new Paragraph('')] }] });
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await fs.promises.writeFile(filePath, Buffer.from(await Packer.toBuffer(doc)));
  return { success: true, path: filePath };
}

/** COM 转 PDF 的 PowerShell 脚本生成器（单独导出供 selftest 做语法/转义校验） */
export function buildWordToPdfScript(src: string, out: string): string {
  const q = (s: string) => `'${String(s).replace(/'/g, "''")}'`;
  return [
    '$ErrorActionPreference = "Stop"',
    '$word = New-Object -ComObject Word.Application',
    '$word.Visible = $false',
    'try {',
    `  $doc = $word.Documents.Open(${q(src)}, $false, $true)`,
    `  $doc.SaveAs2(${q(out)}, 17)`,
    '  $doc.Close($false)',
    '} finally {',
    '  $word.Quit()',
    '}',
    'Write-Output "OK"',
  ].join('\r\n');
}

/** Word → PDF（需要本机装有 Microsoft Word；走 COM，转完校验文件真的生成） */
export async function wordToPdf(filePath: string, outPath?: string): Promise<{ success: boolean; path: string }> {
  if (!filePath) throw new Error('缺少 Word 文件路径');
  if (!/\.docx?$/i.test(filePath)) throw new Error('只支持 .doc / .docx');
  const src = path.resolve(filePath);
  const out = path.resolve(outPath || path.join(path.dirname(src), `${path.basename(src, path.extname(src))}.pdf`));
  await fs.promises.mkdir(path.dirname(out), { recursive: true });
  const script = buildWordToPdfScript(src, out);
  // 记录转换前输出文件的 mtime：把「这次新写的」和「上次残留的旧文件」区分开
  let outBefore = -1;
  try { outBefore = fs.statSync(out).mtimeMs; } catch { /* 还不存在 */ }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Word 转 PDF 超时（60s）：文档可能太大或 Word 弹了对话框')), 60_000);
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], (err) => {
      clearTimeout(timer);
      // Word COM 自动化的常见怪癖：SaveAs2 已经成功，善后的 $word.Quit() 却报 RPC 断开（0x800706BE）。
      // 只要 PDF 真的是这次生成的（新建或 mtime 更新），就当成功 —— 不让「善后失败」毁掉「正事成功」。
      if (!err) { resolve(); return; }
      try {
        if (fs.statSync(out).mtimeMs > outBefore) { resolve(); return; }
      } catch { /* 没生成 */ }
      // 真失败：只有「类未注册 / 找不到 ActiveX」这类才值得提示装 Word，别把普通 COM 错（如 COMException）都归成没装 Word
      const raw = String(err.message);
      const msg = /800A01AD|80040154|检索 COM 类工厂|没有注册类|ActiveX/i.test(raw)
        ? `Word 转 PDF 失败：需要本机安装 Microsoft Word（${raw.split('\n')[0]}）`
        : `Word 转 PDF 失败：${raw.split('\n')[0]}`;
      reject(new Error(msg));
    });
  });
  if (!fs.existsSync(out)) throw new Error('Word 转 PDF 结束但没找到输出文件（可能被 Word 拒绝转换）');
  return { success: true, path: out };
}

export function registerOfficeIPC(ipcMain: any) {
  ipcMain.handle('pdf:extract-text', async (_e: any, filePath: string) => pdfExtractText(filePath));
  ipcMain.handle('pdf:merge', async (_e: any, paths: string[], outPath: string) => pdfMerge(paths, outPath));
  ipcMain.handle('pdf:split', async (_e: any, filePath: string, outDir: string, mode: 'each' | 'range', range?: string) => pdfSplit(filePath, outDir, mode, range));
  ipcMain.handle('word:extract-text', async (_e: any, filePath: string, format: 'text' | 'html') => wordExtractText(filePath, format));
  ipcMain.handle('word:create', async (_e: any, filePath: string, content: string, title?: string) => wordCreate(filePath, content, title));
  ipcMain.handle('word:to-pdf', async (_e: any, filePath: string, outPath?: string) => wordToPdf(filePath, outPath));
}
