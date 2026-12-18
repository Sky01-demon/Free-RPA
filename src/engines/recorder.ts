/**
 * 操作录制器：把「鼠标点击 / 键盘输入 / 快捷键 / 滚动 / 等待」录成一条流程。
 *
 * 这份实现修掉了老版本的几个真机问题：
 *  1. **配置项名和组件定义对不上**：老代码写 `clickType: 'click'`，而 `desktop.mouseClick`
 *     面板上根本没有 clickType（读的是 clickMode / x / y），录出来的节点属性面板一片空白、
 *     运行起来按 (0,0) 点击。现在一律按组件定义里的字段名写。
 *  2. **连字被打碎**：老的「50ms 内跳过」规则会把「张三丰」拆成三个节点、丢字。
 *     现在连续键入合并成一条 `desktop.keyboard`，遇到点击/快捷键/滚动/停顿超过 800ms 才断开。
 *  3. **录到自己头上**：点「停止录制」按钮会被记成一次点击。现在明确忽略录制控制按钮。
 *  4. **多录一条结束节点**：返回的节点已含开始/结束，上层不必再拼。
 */
import { Node, Edge } from '@xyflow/react';
import { generateId } from '../utils/id-generator';
import { getActivityByType } from '../activities';

export interface RecordedEvent {
  type: 'mouseClick' | 'mouseMove' | 'keyboard' | 'scroll' | 'hotkey' | 'wait';
  timestamp: number;
  data: Record<string, any>;
}

/** 连续键入的合并窗口：两次按键间隔小于它就算同一次输入 */
const TYPING_GAP_MS = 800;
/** 两个动作之间的停顿超过它，就插一个「等待」节点还原节奏 */
const AUTOWAIT_THRESHOLD_MS = 1200;

/** 录制时不该被录进去的界面元素（录制备忘：点「停止」按钮本身不该变成点击节点） */
const IGNORE_SELECTOR = '[data-recorder-ignore], [data-rpa-recorder-ignore]';

export class ActionRecorder {
  private events: RecordedEvent[] = [];
  private isRecording = false;
  private startTime = 0;
  private lastKeyTime = 0;
  private typingBuffer = '';
  private listeners: (() => void)[] = [];
  private onEventCallback?: (event: RecordedEvent) => void;

  start(onEvent?: (event: RecordedEvent) => void) {
    if (this.isRecording) return;
    this.isRecording = true;
    this.events = [];
    this.startTime = Date.now();
    this.lastKeyTime = 0;
    this.typingBuffer = '';
    this.onEventCallback = onEvent;

    /** 把「正在拼的这串字符」落成一个事件（中断时才调） */
    const flushTyping = () => {
      if (!this.typingBuffer) return;
      const evt: RecordedEvent = {
        type: 'keyboard',
        timestamp: Date.now() - this.startTime,
        data: { text: this.typingBuffer },
      };
      this.typingBuffer = '';
      this.events.push(evt);
      this.onEventCallback?.(evt);
    };

    const clickHandler = (e: MouseEvent) => {
      if (!this.isRecording) return;
      const target = e.target as Element | null;
      // 录制控制条（开始/停止按钮）自己不该被录
      if (target && typeof target.closest === 'function' && target.closest(IGNORE_SELECTOR)) return;
      flushTyping();
      const event: RecordedEvent = {
        type: 'mouseClick',
        timestamp: Date.now() - this.startTime,
        data: {
          x: Math.round((e as MouseEvent).clientX),
          y: Math.round((e as MouseEvent).clientY),
          button: e.button === 0 ? 'left' : e.button === 2 ? 'right' : 'middle',
          clickCount: 1,
          target: this.getElementSelector(target),
          targetText: (target?.textContent || '').trim().slice(0, 24),
        },
      };
      this.events.push(event);
      this.onEventCallback?.(event);
    };

    const keyHandler = (e: KeyboardEvent) => {
      if (!this.isRecording) return;
      // 只记修饰键：它在为后面的组合键做准备，单独记没意义
      if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return;

      const now = Date.now();
      const isHotkey = e.ctrlKey || e.metaKey || e.altKey;

      if (isHotkey) {
        flushTyping();
        const parts: string[] = [];
        if (e.ctrlKey) parts.push('ctrl');
        if (e.shiftKey) parts.push('shift');
        if (e.altKey) parts.push('alt');
        parts.push(e.key.length === 1 ? e.key.toLowerCase() : e.key);
        const event: RecordedEvent = {
          type: 'hotkey',
          timestamp: now - this.startTime,
          data: { keys: parts.join('+') },
        };
        this.events.push(event);
        this.onEventCallback?.(event);
        return;
      }

      // 普通键入：可打印字符进缓冲区；回车/Tab/退格单独成键
      if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'Backspace' || e.key === 'Escape') {
        flushTyping();
        const event: RecordedEvent = {
          type: 'keyboard',
          timestamp: now - this.startTime,
          data: { text: e.key === 'Enter' ? '\n' : e.key === 'Tab' ? '\t' : e.key === 'Backspace' ? '\b' : 'Escape' },
        };
        this.events.push(event);
        this.onEventCallback?.(event);
        return;
      }

      if (e.key.length !== 1) return;
      // 停顿太久 = 换了个输入框，先断开
      if (this.lastKeyTime && now - this.lastKeyTime > TYPING_GAP_MS) flushTyping();
      this.typingBuffer += e.key;
      this.lastKeyTime = now;
      // 实时把「正在输入」推给界面，用户能看到录了什么（不新增事件，只更新最后一条）
      this.onEventCallback?.({
        type: 'keyboard',
        timestamp: now - this.startTime,
        data: { text: this.typingBuffer, partial: true },
      });
    };

    const blurHandler = () => {
      if (!this.isRecording) return;
      flushTyping();
    };

    const scrollHandler = (e: WheelEvent) => {
      if (!this.isRecording) return;
      const event: RecordedEvent = {
        type: 'scroll',
        timestamp: Date.now() - this.startTime,
        data: {
          x: Math.round(e.clientX),
          y: Math.round(e.clientY),
          direction: e.deltaY > 0 ? 'down' : 'up',
          amount: Math.max(1, Math.abs(Math.round(e.deltaY / 100))),
        },
      };
      this.events.push(event);
      this.onEventCallback?.(event);
    };

    document.addEventListener('click', clickHandler, true);
    document.addEventListener('keydown', keyHandler, true);
    document.addEventListener('wheel', scrollHandler, { passive: true });
    window.addEventListener('blur', blurHandler);

    this.listeners.push(
      () => document.removeEventListener('click', clickHandler, true),
      () => document.removeEventListener('keydown', keyHandler, true),
      () => document.removeEventListener('wheel', scrollHandler),
      () => window.removeEventListener('blur', blurHandler),
    );
  }

  stop(): RecordedEvent[] {
    this.isRecording = false;
    // 收尾：把还没落盘的那串输入记进去
    if (this.typingBuffer) {
      this.events.push({
        type: 'keyboard',
        timestamp: Date.now() - this.startTime,
        data: { text: this.typingBuffer },
      });
      this.typingBuffer = '';
    }
    this.listeners.forEach(unsub => unsub());
    this.listeners = [];
    return [...this.events];
  }

  isRecordingActive(): boolean {
    return this.isRecording;
  }

  getEvents(): RecordedEvent[] {
    return [...this.events];
  }

  /**
   * 把录制事件翻译成流程节点/连线。
   *
   * 默认会补上「开始」/「结束」节点；节点配置严格按组件定义写，避免录出来的流程跑不动。
   * @param opts.withStartEnd 是否自带开始/结束节点（默认 true；上层已有开始节点时传 false）
   */
  generateWorkflow(
    events?: RecordedEvent[],
    opts: { withStartEnd?: boolean; autoWait?: boolean } = {},
  ): { nodes: Node[]; edges: Edge[] } {
    const withStartEnd = opts.withStartEnd !== false;
    const autoWait = opts.autoWait !== false;
    const rawEvents = (events || this.events).filter(e => !e.data?.partial);
    if (rawEvents.length === 0) return { nodes: [], edges: [] };

    const nodes: Node[] = [];
    const edges: Edge[] = [];
    const makeNode = (label: string, activityType: string, config: Record<string, any>, y: number, x = 400) => {
      const id = generateId();
      // 默认值兜底：以组件定义里的 defaultValue 打底，保证录出来的节点属性面板是完整的
      const def = getActivityByType(activityType);
      const base: Record<string, any> = {};
      def?.properties.forEach(p => {
        if (p.defaultValue !== undefined) base[p.name] = p.defaultValue;
      });
      nodes.push({
        id,
        type: 'base',
        position: { x, y },
        data: { label, activityType, config: { ...base, ...config }, outputs: {} },
      });
      return id;
    };

    let lastNodeId: string | null = null;

    if (withStartEnd) {
      nodes.push({
        id: 'start',
        type: 'startEnd',
        position: { x: 400, y: 40 },
        data: { label: '开始', activityType: 'start', config: {}, outputs: {} },
      });
      lastNodeId = 'start';
    }

    let y = withStartEnd ? 160 : 60;
    let lastTs = rawEvents[0]?.timestamp ?? 0;

    for (const evt of rawEvents) {
      // 两个动作之间停顿明显 → 补一个等待节点，还原原来的节奏
      const gap = evt.timestamp - lastTs;
      if (autoWait && lastNodeId && gap > AUTOWAIT_THRESHOLD_MS) {
        const waitId = makeNode(`等待 ${Math.round(gap / 100) / 10} 秒`, 'flow.wait', { duration: Math.round(gap / 100) * 100 }, y);
        if (lastNodeId) edges.push(this.makeEdge(lastNodeId, waitId));
        lastNodeId = waitId;
        y += 110;
      }
      lastTs = evt.timestamp;

      let nodeId: string | null = null;

      switch (evt.type) {
        case 'mouseClick': {
          const { x, y: cy, button = 'left', clickCount = 1, targetText } = evt.data;
          // 字段名与 desktop.mouseClick 组件定义一致：clickMode / x / y / button / clickCount
          nodeId = makeNode(
            `点击 ${clickCount >= 2 ? '双击' : '鼠标'} (${x}, ${cy})${targetText ? ` · ${targetText}` : ''}`,
            'desktop.mouseClick',
            { clickMode: 'coordinates', x, y: cy, button, clickCount: clickCount >= 2 ? 2 : 1 },
            y,
          );
          break;
        }

        case 'keyboard': {
          const text = String(evt.data.text ?? '');
          if (!text) break;
          const KEY_LABEL: Record<string, string> = { '\n': '回车', '\t': 'Tab', '\b': '退格', Escape: 'Esc' };
          const shown = KEY_LABEL[text] || text;
          nodeId = makeNode(`输入 "${shown.length > 18 ? shown.slice(0, 18) + '…' : shown}"`, 'desktop.keyboard', { text, interval: 0 }, y);
          break;
        }

        case 'hotkey': {
          // 兼容旧格式的录制事件（老版本只存 key/ctrlKey/shiftKey/altKey，没有 keys）
          const keys = String(
            evt.data.keys
            ?? [
              evt.data.ctrlKey ? 'ctrl' : '',
              evt.data.shiftKey ? 'shift' : '',
              evt.data.altKey ? 'alt' : '',
              evt.data.key ?? '',
            ].filter(Boolean).join('+')
            ?? '',
          );
          if (!keys) break;
          nodeId = makeNode(`快捷键 ${keys}`, 'desktop.hotkey', { keys }, y);
          break;
        }

        case 'scroll': {
          const { direction = 'down', amount = 3, x, y: cy } = evt.data;
          nodeId = makeNode(`滚动 ${direction === 'up' ? '向上' : '向下'}`, 'desktop.scroll', { direction, amount, x, y: cy }, y);
          break;
        }

        default:
          break;
      }

      if (!nodeId) continue;
      if (lastNodeId) edges.push(this.makeEdge(lastNodeId, nodeId));
      lastNodeId = nodeId;
      y += 110;
    }

    if (withStartEnd) {
      const endId = generateId();
      nodes.push({
        id: endId,
        type: 'startEnd',
        position: { x: 400, y: y + 20 },
        data: { label: '结束', activityType: 'flow.end', config: {}, outputs: {} },
      });
      if (lastNodeId) edges.push(this.makeEdge(lastNodeId, endId));
    }

    return { nodes, edges };
  }

  private makeEdge(source: string, target: string): Edge {
    return {
      id: generateId(),
      source,
      target,
      sourceHandle: 'default',
      type: 'smoothstep',
      animated: true,
      style: { stroke: '#2f3d54', strokeWidth: 2 },
      markerEnd: { type: 'arrowclosed', color: '#2f3d54' } as any,
    } as Edge;
  }

  private getElementSelector(el: Element | null | undefined): string {
    if (!el) return '';
    if (el.id) return `#${el.id}`;
    const cls = el.className;
    if (cls && typeof cls === 'string') {
      const classes = cls.split(/\s+/).filter(c => c && !c.startsWith('react-')).slice(0, 2);
      if (classes.length > 0) return `${el.tagName.toLowerCase()}.${classes.join('.')}`;
    }
    return el.tagName?.toLowerCase() || '';
  }
}

// Singleton instance
export const recorder = new ActionRecorder();
