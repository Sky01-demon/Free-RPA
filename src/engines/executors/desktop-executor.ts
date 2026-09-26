import { ExecutionContext } from './activity-router';
import { loadPixels, matchTemplate } from '../../utils/image-search';
import { captureScreen } from './image-executor';

type RegisterFn = (type: string, fn: (ctx: ExecutionContext) => Promise<any>) => void;

function getApi(): any {
  return typeof window !== 'undefined' ? (window as any).electronAPI : undefined;
}

/** 图像识别定位：找模板图在屏幕上的中心坐标 */
async function locateByImage(ctx: ExecutionContext, templatePath: string, threshold: number): Promise<{ x: number; y: number } | null> {
  const api = getApi();
  if (!api?.readFile) throw new Error('图像识别需要 Electron 桌面版');
  const screen = await loadPixels(await captureScreen());
  const base64 = await api.readFile(templatePath, 'base64');
  const template = await loadPixels(`data:image/png;base64,${String(base64).replace(/^data:[^,]+,/, '')}`);
  const hit = matchTemplate(screen, template, { threshold: Number(threshold) || 0.8 });
  if (!hit) return null;
  ctx.log('info', `🎯 图像定位成功 (${hit.x}, ${hit.y}) 相似度 ${(hit.confidence * 100).toFixed(1)}%`);
  return { x: hit.x + Math.floor(template.width / 2), y: hit.y + Math.floor(template.height / 2) };
}

export function registerDesktopExecutors(register: RegisterFn) {
  register('desktop.mouseClick', async (ctx) => {
    const cfg = ctx.config;
    const clickMode = String(cfg.clickMode || 'coordinates');
    const button = cfg.button || 'left';
    const clickCount = Math.max(1, Math.round(Number(cfg.clickCount) || 1));
    const delay = Math.max(0, Number(cfg.delay) || 0);
    let x = Number(cfg.x) || 0;
    let y = Number(cfg.y) || 0;

    const api = getApi();
    if (!api?.desktopClick) {
      ctx.log('warn', '⚠️ 桌面鼠标控制需要 Electron 桌面版');
      return { success: false };
    }

    try {
      if (clickMode === 'image') {
        if (!cfg.templatePath) throw new Error('图像识别点击需要填写「模板图片路径」');
        const point = await locateByImage(ctx, String(cfg.templatePath), Number(cfg.threshold) || 0.8);
        if (!point) {
          ctx.log('error', `❌ 未在屏幕上找到模板图: ${cfg.templatePath}`);
          return { success: false, error: '图像未找到' };
        }
        x = point.x; y = point.y;
      }
      ctx.log('info', `🖱️ 鼠标点击: (${x}, ${y}) ${button} ×${clickCount}`);
      await api.desktopClick({
        x,
        y,
        button,
        clickType: clickCount >= 2 ? 'dblclick' : 'click',
        clickCount,
        duration: Math.max(0, Number(cfg.moveDuration) || 0),
      });
      if (delay > 0) await new Promise((r) => setTimeout(r, delay));
      ctx.log('success', `✅ 已点击 (${x}, ${y})`);
      return { success: true, x, y };
    } catch (err: any) {
      ctx.log('error', `❌ 鼠标点击失败: ${err.message}`);
      return { success: false, error: err.message };
    }
  });

  register('desktop.mouseMove', async (ctx) => {
    const { x, y, duration = 0 } = ctx.config;
    ctx.log('info', `🖱️ 鼠标移动到 (${x || 0}, ${y || 0})${Number(duration) > 0 ? ` (用时 ${duration}ms)` : ''}`);
    const api = getApi();
    if (!api?.desktopClick) {
      ctx.log('warn', '⚠️ 桌面鼠标控制需要 Electron 桌面版');
      return { success: false };
    }
    try {
      await api.desktopClick({
        x: Number(x) || 0,
        y: Number(y) || 0,
        button: 'none',
        clickType: 'move',
        duration: Math.max(0, Number(duration) || 0),
      });
      ctx.log('success', '✅ 已移动');
      return { success: true };
    } catch (err: any) {
      ctx.log('error', `❌ 鼠标移动失败: ${err.message}`);
      return { success: false, error: err.message };
    }
  });

  register('desktop.keyboard', async (ctx) => {
    const cfg = ctx.config;
    const text = String(cfg.text ?? '');
    const interval = Math.max(0, Number(cfg.interval ?? cfg.delay) || 0);
    ctx.log('info', `⌨️ 键盘输入: "${text}" (间隔${interval}ms)`);
    const api = getApi();
    if (api?.desktopKeys) {
      try {
        if (interval > 0) {
          for (const char of text) {
            await api.desktopKeys(char);
            await new Promise((r) => setTimeout(r, interval));
          }
        } else {
          await api.desktopKeys(text);
        }
        ctx.log('success', '✅ 已输入');
        return { success: true };
      } catch (err: any) {
        ctx.log('error', `❌ 键盘输入失败: ${err.message}`);
        return { success: false, error: err.message };
      }
    }
    // 浏览器模式：仅向当前焦点元素派发键盘事件
    if (typeof document !== 'undefined') {
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl) {
        for (const char of text) {
          activeEl.dispatchEvent(new KeyboardEvent('keydown', { key: char, bubbles: true }));
          activeEl.dispatchEvent(new KeyboardEvent('keyup', { key: char, bubbles: true }));
          if (interval > 0) await new Promise((r) => setTimeout(r, interval));
        }
      }
      return { success: true };
    }
    ctx.log('warn', '⚠️ 桌面键盘控制需要 Electron 桌面版');
    return { success: false };
  });

  register('desktop.hotkey', async (ctx) => {
    const { keys } = ctx.config;
    ctx.log('info', `🔥 快捷键: ${keys || '未指定'}`);
    const api = getApi();
    if (api?.desktopHotkey) {
      try {
        const r = await api.desktopHotkey(String(keys || ''));
        if (r?.success) { ctx.log('success', '✅ 已发送快捷键'); return { success: true }; }
        ctx.log('error', `❌ ${r?.error || '快捷键发送失败'}`);
        return { success: false, error: r?.error };
      } catch (err: any) {
        ctx.log('error', `❌ 快捷键发送失败: ${err.message}`);
        return { success: false, error: err.message };
      }
    }
    ctx.log('warn', '⚠️ 桌面快捷键需要 Electron 桌面版');
    return { success: false };
  });

  register('desktop.scroll', async (ctx) => {
    const { direction = 'down', amount = 3, x, y } = ctx.config;
    ctx.log('info', `📜 滚动: ${direction} x${amount}${x || y ? ` @(${x || 0}, ${y || 0})` : ''}`);
    const api = getApi();
    if (api?.desktopScroll) {
      try {
        await api.desktopScroll({
          x: Number(x) || 0,
          y: Number(y) || 0,
          direction: String(direction),
          amount: Number(amount) || 3,
        });
        ctx.log('success', '✅ 已滚动');
        return { success: true };
      } catch (err: any) {
        ctx.log('error', `❌ 滚动失败: ${err.message}`);
        return { success: false, error: err.message };
      }
    }
    // 浏览器模式：向当前页面派发滚轮事件
    if (typeof document !== 'undefined') {
      const horizontal = direction === 'left' || direction === 'right';
      document.dispatchEvent(new WheelEvent('wheel', {
        deltaX: horizontal ? (direction === 'right' ? Number(amount) * 100 : -Number(amount) * 100) : 0,
        deltaY: horizontal ? 0 : (direction === 'up' ? -Number(amount) * 100 : Number(amount) * 100),
        bubbles: true,
      }));
      return { success: true };
    }
    ctx.log('warn', '⚠️ 桌面滚动需要 Electron 桌面版');
    return { success: false };
  });

  register('desktop.window', async (ctx) => {
    const action = String(ctx.config.action || 'maximize');
    const windowTitle = String(ctx.config.windowTitle || '').trim();
    ctx.log('info', `🪟 窗口操作: ${action}${windowTitle ? ` → 「${windowTitle}」` : ' (本应用窗口)'}`);
    const api = getApi();

    if (api?.desktopWindow) {
      try {
        const r = await api.desktopWindow({ action, title: windowTitle });
        if (r?.success) {
          ctx.log('success', `✅ 窗口${action}完成${r.target ? `: ${r.target}` : ''}`);
          return { success: true };
        }
        ctx.log('error', `❌ 窗口操作失败: ${r?.error || '未知错误'}`);
        return { success: false, error: r?.error };
      } catch (err: any) {
        ctx.log('error', `❌ 窗口操作失败: ${err.message}`);
        return { success: false, error: err.message };
      }
    }

    // 浏览器回退：只能操作本应用窗口
    if (typeof window !== 'undefined' && api) {
      if (action === 'minimize') await api.minimize?.();
      else if (action === 'maximize') await api.maximize?.();
      else if (action === 'close') await api.close?.();
      else if (action === 'restore' || action === 'activate') { /* 浏览器无法恢复窗口 */ }
      return { success: true };
    }
    ctx.log('warn', '⚠️ 窗口操作需要 Electron 桌面版');
    return { success: false };
  });
}
