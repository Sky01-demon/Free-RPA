/**
 * 屏幕像素查找工具（模板匹配 / 颜色查找）。
 * 纯算法部分不依赖浏览器 API，可在 Node 自检里用合成像素数据直接验证。
 */

export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** 把图片（dataUrl / Blob / 字节）解码成像素数据 */
/** base64 → 字节（dataUrl 不走 fetch，Node/浏览器都可用） */
export function base64ToBytes(base64: string): Uint8Array {
  const clean = String(base64 || '').replace(/^data:[^,]+,/, '');
  if (typeof atob === 'function') {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(clean, 'base64'));
}

export async function loadPixels(src: string | Blob | Uint8Array): Promise<Pixels> {
  let blob: Blob;
  if (typeof src === 'string') {
    if (src.startsWith('data:')) blob = new Blob([base64ToBytes(src) as unknown as BlobPart], { type: 'image/png' });
    else if (/^https?:/.test(src)) blob = await (await fetch(src)).blob();
    else throw new Error('无法识别的图片来源');
  } else if (src instanceof Uint8Array) {
    blob = new Blob([src as unknown as BlobPart], { type: 'image/png' });
  } else {
    blob = src;
  }

  const globals: any = globalThis as any;
  if (typeof globals.createImageBitmap !== 'function') {
    throw new Error('当前环境不支持图片解码（需要 Electron 渲染进程）');
  }
  const bitmap = await globals.createImageBitmap(blob);
  const canvas: any = typeof globals.OffscreenCanvas !== 'undefined'
    ? new globals.OffscreenCanvas(bitmap.width, bitmap.height)
    : Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 画布');
  ctx.drawImage(bitmap, 0, 0);
  const image = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  return { width: bitmap.width, height: bitmap.height, data: image.data };
}

interface TemplatePoint { dx: number; dy: number; r: number; g: number; b: number }

function samplePoints(template: Pixels, stride: number): TemplatePoint[] {
  const points: TemplatePoint[] = [];
  const step = Math.max(1, Math.round(stride));
  for (let y = 0; y < template.height; y += step) {
    for (let x = 0; x < template.width; x += step) {
      const i = (y * template.width + x) * 4;
      points.push({ dx: x, dy: y, r: template.data[i], g: template.data[i + 1], b: template.data[i + 2] });
    }
  }
  return points;
}

const DEFAULT_TOLERANCE = 30;

function closeEnough(screen: Pixels, idx: number, r: number, g: number, b: number, tolerance: number): boolean {
  return Math.abs(screen.data[idx] - r) + Math.abs(screen.data[idx + 1] - g) + Math.abs(screen.data[idx + 2] - b) <= tolerance;
}

/**
 * 在大图中查找模板，返回左上角坐标与相似度（0-1）。
 * 先用「中心 + 左上角」像素做快速过滤，再按步长采样比对，命中率达标即认为匹配。
 */
export function matchTemplate(
  screen: Pixels,
  template: Pixels,
  options: { threshold?: number; tolerance?: number; sampleStride?: number } = {},
): { x: number; y: number; confidence: number } | null {
  const threshold = options.threshold ?? 0.8;
  const tolerance = options.tolerance ?? DEFAULT_TOLERANCE;
  if (template.width > screen.width || template.height > screen.height) return null;

  const points = samplePoints(template, options.sampleStride ?? Math.max(1, Math.floor(Math.min(template.width, template.height) / 40)));
  if (!points.length) return null;

  const anchorX = Math.floor(template.width / 2);
  const anchorY = Math.floor(template.height / 2);
  const anchorIdx = (anchorY * template.width + anchorX) * 4;
  const anchor = { r: template.data[anchorIdx], g: template.data[anchorIdx + 1], b: template.data[anchorIdx + 2] };

  let best: { x: number; y: number; confidence: number } | null = null;
  const maxY = screen.height - template.height;
  const maxX = screen.width - template.width;

  for (let oy = 0; oy <= maxY; oy++) {
    for (let ox = 0; ox <= maxX; ox++) {
      // 快速过滤：中心像素不符直接跳过
      const sIdx = ((oy + anchorY) * screen.width + (ox + anchorX)) * 4;
      if (!closeEnough(screen, sIdx, anchor.r, anchor.g, anchor.b, tolerance)) continue;

      let hits = 0;
      let tooManyMisses = false;
      const need = Math.ceil(points.length * threshold);
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const idx = ((oy + p.dy) * screen.width + (ox + p.dx)) * 4;
        if (closeEnough(screen, idx, p.r, p.g, p.b, tolerance)) hits++;
        // 剩余未比对的点已经不足以达标：提前退出
        if (hits + (points.length - i - 1) < need) { tooManyMisses = true; break; }
      }
      if (tooManyMisses) continue;
      const confidence = hits / points.length;
      if (confidence >= threshold && (!best || confidence > best.confidence)) {
        best = { x: ox, y: oy, confidence };
        if (confidence === 1) return best;
      }
    }
  }
  return best;
}

/** 查找指定颜色（可带容差）首次出现的位置 */
export function findColorInPixels(
  screen: Pixels,
  color: { r: number; g: number; b: number },
  tolerance = 10,
): { x: number; y: number } | null {
  const limit = Math.max(0, tolerance) * 3;
  for (let y = 0; y < screen.height; y++) {
    for (let x = 0; x < screen.width; x++) {
      const idx = (y * screen.width + x) * 4;
      if (closeEnough(screen, idx, color.r, color.g, color.b, limit)) return { x, y };
    }
  }
  return null;
}

/** #RRGGBB / #RGB / rgb(1,2,3) → {r,g,b} */
export function parseColor(input: string): { r: number; g: number; b: number } | null {
  const text = String(input || '').trim();
  const rgbMatch = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(text);
  if (rgbMatch) return { r: Number(rgbMatch[1]), g: Number(rgbMatch[2]), b: Number(rgbMatch[3]) };
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (!hex) return null;
  let value = hex[1];
  if (value.length === 3) value = value.split('').map((c) => c + c).join('');
  return {
    r: parseInt(value.slice(0, 2), 16),
    g: parseInt(value.slice(2, 4), 16),
    b: parseInt(value.slice(4, 6), 16),
  };
}

export function toHexColor(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
}
