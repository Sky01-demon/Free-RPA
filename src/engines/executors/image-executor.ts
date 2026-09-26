import { ExecutionContext } from './activity-router';
import { loadPixels, matchTemplate, findColorInPixels, parseColor, toHexColor, Pixels } from '../../utils/image-search';

type RegisterFn = (type: string, fn: (ctx: ExecutionContext) => Promise<any>) => void;

function getApi(): any {
  return typeof window !== 'undefined' ? (window as any).electronAPI : undefined;
}

/** 截取整个主屏幕，返回 dataUrl */
export async function captureScreen(): Promise<string> {
  const api = getApi();
  if (!api?.screenshot) throw new Error('屏幕截图需要 Electron 桌面版');
  const res = await api.screenshot();
  if (!res?.success || !res.dataUrl) throw new Error(res?.error || '屏幕截图失败');
  return String(res.dataUrl);
}

/** 解析 "x,y,w,h" 区域 */
export function parseRegion(region?: string): { x: number; y: number; width: number; height: number } | null {
  if (!region) return null;
  const parts = String(region).split(',').map((v) => Number(v.trim()));
  if (parts.length < 4 || parts.some((v) => !Number.isFinite(v))) return null;
  const [x, y, width, height] = parts;
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

function pixelsToCanvas(pixels: Pixels): any {
  const globals: any = globalThis as any;
  if (typeof globals.OffscreenCanvas === 'undefined' && typeof document === 'undefined') {
    throw new Error('当前环境不支持画布，无法处理图片');
  }
  const canvas: any = typeof globals.OffscreenCanvas !== 'undefined'
    ? new globals.OffscreenCanvas(pixels.width, pixels.height)
    : Object.assign(document.createElement('canvas'), { width: pixels.width, height: pixels.height });
  const ctx = canvas.getContext('2d');
  ctx.putImageData(new ImageData(pixels.data as any, pixels.width, pixels.height), 0, 0);
  return canvas;
}

/** 裁切像素区域 */
export function cropPixels(pixels: Pixels, region: { x: number; y: number; width: number; height: number }): Pixels {
  const x = Math.max(0, Math.min(pixels.width - 1, Math.round(region.x)));
  const y = Math.max(0, Math.min(pixels.height - 1, Math.round(region.y)));
  const width = Math.max(1, Math.min(pixels.width - x, Math.round(region.width)));
  const height = Math.max(1, Math.min(pixels.height - y, Math.round(region.height)));
  const data = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * pixels.width + x) * 4;
    data.set(pixels.data.subarray(from, from + width * 4), row * width * 4);
  }
  return { width, height, data };
}

/** 像素 → PNG dataUrl */
async function pixelsToDataUrl(pixels: Pixels): Promise<string> {
  const canvas = pixelsToCanvas(pixels);
  if (typeof canvas.convertToBlob === 'function') {
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('图片编码失败'));
      reader.readAsDataURL(blob);
    });
  }
  return canvas.toDataURL('image/png');
}

/** 把 dataUrl 保存成文件（base64 直写，二进制安全） */
async function saveDataUrl(filePath: string, dataUrl: string): Promise<string> {
  const api = getApi();
  if (!api?.writeFile) throw new Error('保存文件需要 Electron 桌面版');
  const base64 = String(dataUrl).replace(/^data:[^,]+,/, '');
  await api.writeFile(filePath, base64, { encoding: 'base64', mode: 'overwrite' });
  return filePath;
}

/** 读取图片文件 / dataUrl / http → dataUrl */
async function readImageSource(src: string): Promise<string> {
  if (!src) throw new Error('缺少图片路径');
  if (src.startsWith('data:') || /^https?:/.test(src)) return src;
  const api = getApi();
  if (!api?.readFile) throw new Error('读取图片需要 Electron 桌面版');
  const base64 = await api.readFile(src, 'base64');
  return `data:image/png;base64,${String(base64).replace(/^data:[^,]+,/, '')}`;
}

/** tesseract.js 按需加载（未安装时返回 null，不阻塞流程） */
async function loadTesseract(): Promise<any> {
  try {
    const importFn = new Function('specifier', 'return import(specifier)');
    return await importFn('tesseract.js');
  } catch {
    return null;
  }
}

/** 从 tesseract 结果里取出带坐标的词 */
export function extractWords(data: any): { text: string; x: number; y: number }[] {
  const out: { text: string; x: number; y: number }[] = [];
  const push = (w: any) => {
    if (!w?.text) return;
    const box = w.bbox || {};
    out.push({
      text: String(w.text),
      x: Math.round((box.x0 ?? 0) + ((box.x1 ?? 0) - (box.x0 ?? 0)) / 2),
      y: Math.round((box.y0 ?? 0) + ((box.y1 ?? 0) - (box.y0 ?? 0)) / 2),
    });
  };
  if (Array.isArray(data?.words)) data.words.forEach(push);
  for (const block of data?.blocks || []) {
    for (const para of block.paragraphs || []) {
      for (const line of para.lines || []) {
        (line.words || []).forEach(push);
      }
    }
  }
  // 去重（words 与 blocks 同时存在时会重复）
  const seen = new Set<string>();
  return out.filter((w) => {
    const key = `${w.text}@${w.x},${w.y}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function registerImageExecutors(register: RegisterFn) {
  register('image.screenshot', async (ctx) => {
    const { savePath, region } = ctx.config;
    ctx.log('info', `📸 屏幕截图${region ? ` (区域 ${region})` : ''}...`);

    try {
      let dataUrl = await captureScreen();
      const parsed = parseRegion(region);
      if (parsed) {
        try {
          const pixels = await loadPixels(dataUrl);
          dataUrl = await pixelsToDataUrl(cropPixels(pixels, parsed));
          ctx.log('info', `✂️ 已裁切区域 ${parsed.width}×${parsed.height}`);
        } catch (cropErr: any) {
          // 裁切失败不应让整个截图失败：退化为全屏截图
          ctx.log('warn', `⚠️ 区域裁切失败（${cropErr.message}），已改用全屏截图`);
        }
      }
      ctx.setVariable('_screenshot', dataUrl);
      let saved = '';
      if (savePath) {
        try {
          saved = await saveDataUrl(savePath, dataUrl);
          ctx.log('success', `✅ 截图完成并保存: ${saved}`);
        } catch (err: any) {
          ctx.log('warn', `⚠️ 截图成功但保存失败: ${err.message}`);
        }
      } else {
        ctx.log('success', '✅ 截图完成');
      }
      return { screenshot: dataUrl, path: saved || savePath || '' };
    } catch (err: any) {
      ctx.log('error', `❌ 截图失败: ${err.message}`);
      return { screenshot: null, error: err.message };
    }
  });

  register('image.findTemplate', async (ctx) => {
    const { templatePath, threshold = 0.8, tolerance = 30 } = ctx.config;
    ctx.log('info', `🔍 屏幕查找图像: ${templatePath || '未指定'} (阈值 ${threshold})`);
    try {
      if (!templatePath) throw new Error('缺少模板图片路径');
      const screenPixels = await loadPixels(await captureScreen());
      const templatePixels = await loadPixels(await readImageSource(String(templatePath)));
      const hit = matchTemplate(screenPixels, templatePixels, {
        threshold: Number(threshold) || 0.8,
        tolerance: Number(tolerance) || 30,
      });
      if (hit) {
        ctx.log('success', `✅ 找到图像，位置 (${hit.x}, ${hit.y})，相似度 ${(hit.confidence * 100).toFixed(1)}%`);
        return { found: true, x: hit.x, y: hit.y, confidence: Number(hit.confidence.toFixed(4)) };
      }
      ctx.log('warn', '⚠️ 未在屏幕中找到匹配图像');
      return { found: false, x: 0, y: 0, confidence: 0 };
    } catch (err: any) {
      ctx.log('error', `❌ 图像查找失败: ${err.message}`);
      return { found: false, x: 0, y: 0, confidence: 0, error: err.message };
    }
  });

  register('image.ocr', async (ctx) => {
    const { imagePath, language = 'chi_sim+eng', resultVariable } = ctx.config;
    ctx.log('info', `📝 OCR识别中 (语言: ${language})...`);
    try {
      const Tesseract = await loadTesseract();
      if (!Tesseract) {
        ctx.log('warn', '⚠️ OCR需要安装: npm install tesseract.js（当前未安装，已跳过识别）');
        return { text: '', confidence: 0 };
      }
      const source = imagePath ? await readImageSource(String(imagePath)) : await captureScreen();
      const result = await Tesseract.recognize(source, String(language || 'chi_sim+eng'));
      const text = String(result?.data?.text || '');
      const confidence = Number(result?.data?.confidence) || 0;
      if (resultVariable) ctx.setVariable(String(resultVariable), text);
      ctx.setVariable('_ocrText', text);
      ctx.log('success', `✅ OCR识别完成: ${text.replace(/\s+/g, ' ').substring(0, 50)}`);
      return { text, confidence };
    } catch (err: any) {
      ctx.log('error', `❌ OCR识别失败: ${err.message}`);
      return { text: '', confidence: 0, error: err.message };
    }
  });

  register('image.findText', async (ctx) => {
    const { text, language = 'chi_sim+eng' } = ctx.config;
    ctx.log('info', `🔎 屏幕查找文字: "${text || ''}" (语言: ${language})`);
    try {
      if (!text) throw new Error('缺少要查找的文字');
      const Tesseract = await loadTesseract();
      if (!Tesseract) {
        ctx.log('warn', '⚠️ 屏幕文字查找需要 OCR（npm install tesseract.js），当前未安装');
        return { found: false, x: 0, y: 0 };
      }
      const result = await Tesseract.recognize(await captureScreen(), String(language || 'chi_sim+eng'));
      const words = extractWords(result?.data || {});
      const target = String(text);
      const hit = words.find((w) => w.text.includes(target))
        || (/[\u4e00-\u9fa5]/.test(target) ? words.find((w) => target.includes(w.text)) : undefined);
      if (hit) {
        ctx.log('success', `✅ 找到文字 "${target}"，位置 (${hit.x}, ${hit.y})`);
        return { found: true, x: hit.x, y: hit.y };
      }
      ctx.log('warn', `⚠️ 屏幕中未找到文字: ${target}`);
      return { found: false, x: 0, y: 0 };
    } catch (err: any) {
      ctx.log('error', `❌ 文字查找失败: ${err.message}`);
      return { found: false, x: 0, y: 0, error: err.message };
    }
  });

  register('image.findColor', async (ctx) => {
    const { color, tolerance = 10 } = ctx.config;
    ctx.log('info', `🎨 查找颜色: ${color || '#000000'} (容差: ${tolerance})`);
    try {
      const rgb = parseColor(String(color || ''));
      if (!rgb) throw new Error(`无法识别的颜色值: ${color}（支持 #RRGGBB / rgb(r,g,b)）`);
      const screen = await loadPixels(await captureScreen());
      const hit = findColorInPixels(screen, rgb, Number(tolerance) || 0);
      if (hit) {
        ctx.log('success', `✅ 找到颜色 ${toHexColor(rgb.r, rgb.g, rgb.b)} 于 (${hit.x}, ${hit.y})`);
        return { found: true, x: hit.x, y: hit.y };
      }
      ctx.log('warn', `⚠️ 屏幕中未找到颜色: ${toHexColor(rgb.r, rgb.g, rgb.b)}`);
      return { found: false, x: 0, y: 0 };
    } catch (err: any) {
      ctx.log('error', `❌ 颜色查找失败: ${err.message}`);
      return { found: false, x: 0, y: 0, error: err.message };
    }
  });
}
