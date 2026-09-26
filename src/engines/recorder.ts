import { Node, Edge } from '@xyflow/react';
import { generateId } from '../utils/id-generator';

export interface RecordedEvent {
  type: 'mouseClick' | 'mouseMove' | 'keyboard' | 'scroll' | 'hotkey' | 'wait';
  timestamp: number;
  data: Record<string, any>;
}

export class ActionRecorder {
  private events: RecordedEvent[] = [];
  private isRecording = false;
  private startTime = 0;
  private listeners: (() => void)[] = [];
  private onEventCallback?: (event: RecordedEvent) => void;

  start(onEvent?: (event: RecordedEvent) => void) {
    if (this.isRecording) return;
    this.isRecording = true;
    this.events = [];
    this.startTime = Date.now();
    this.onEventCallback = onEvent;

    // Capture mouse clicks
    const clickHandler = (e: MouseEvent) => {
      if (!this.isRecording) return;
      const event: RecordedEvent = {
        type: 'mouseClick',
        timestamp: Date.now() - this.startTime,
        data: {
          x: e.clientX,
          y: e.clientY,
          button: e.button === 0 ? 'left' : e.button === 2 ? 'right' : 'middle',
          target: this.getElementSelector(e.target as Element),
        },
      };
      this.events.push(event);
      this.onEventCallback?.(event);
    };

    // Capture keyboard
    const keyHandler = (e: KeyboardEvent) => {
      if (!this.isRecording) return;
      // Skip modifier-only keys
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;

      const event: RecordedEvent = {
        type: e.ctrlKey || e.metaKey ? 'hotkey' : 'keyboard',
        timestamp: Date.now() - this.startTime,
        data: {
          key: e.key,
          ctrlKey: e.ctrlKey,
          shiftKey: e.shiftKey,
          altKey: e.altKey,
          text: e.key.length === 1 ? e.key : '',
        },
      };
      this.events.push(event);
      this.onEventCallback?.(event);
    };

    // Capture scroll
    const scrollHandler = (e: WheelEvent) => {
      if (!this.isRecording) return;
      const event: RecordedEvent = {
        type: 'scroll',
        timestamp: Date.now() - this.startTime,
        data: {
          x: e.clientX,
          y: e.clientY,
          direction: e.deltaY > 0 ? 'down' : 'up',
          amount: Math.abs(Math.round(e.deltaY / 100)),
        },
      };
      this.events.push(event);
      this.onEventCallback?.(event);
    };

    document.addEventListener('click', clickHandler, true);
    document.addEventListener('keydown', keyHandler, true);
    document.addEventListener('wheel', scrollHandler, { passive: true });

    this.listeners.push(
      () => document.removeEventListener('click', clickHandler, true),
      () => document.removeEventListener('keydown', keyHandler, true),
      () => document.removeEventListener('wheel', scrollHandler),
    );
  }

  stop(): RecordedEvent[] {
    this.isRecording = false;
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

  // Convert recorded events to workflow nodes and edges
  generateWorkflow(events?: RecordedEvent[]): { nodes: Node[]; edges: Edge[] } {
    const evts = events || this.events;
    if (evts.length === 0) return { nodes: [], edges: [] };

    const nodes: Node[] = [];
    const edges: Edge[] = [];

    // Add start node
    nodes.push({
      id: 'start',
      type: 'startEnd',
      position: { x: 400, y: 50 },
      data: { label: '开始', activityType: 'start' },
    });

    let lastNodeId = 'start';
    let y = 150;

    for (let i = 0; i < evts.length; i++) {
      const evt = evts[i];
      // Skip very rapid events (within 50ms of each other for keyboard)
      if (i > 0 && evt.type === 'keyboard' && evt.timestamp - evts[i - 1].timestamp < 50) {
        continue;
      }

      const nodeId = generateId();
      let nodeData: any;

      switch (evt.type) {
        case 'mouseClick':
          nodeData = {
            label: `点击 (${evt.data.x}, ${evt.data.y})`,
            activityType: 'desktop.mouseClick',
            config: {
              x: evt.data.x,
              y: evt.data.y,
              button: evt.data.button || 'left',
              clickType: 'click',
            },
            outputs: {},
          };
          break;

        case 'keyboard':
          if (!evt.data.text) continue;
          nodeData = {
            label: `输入 "${evt.data.text}"`,
            activityType: 'desktop.keyboard',
            config: {
              text: evt.data.text,
              delay: 0,
            },
            outputs: {},
          };
          break;

        case 'hotkey': {
          const parts: string[] = [];
          if (evt.data.ctrlKey) parts.push('ctrl');
          if (evt.data.shiftKey) parts.push('shift');
          if (evt.data.altKey) parts.push('alt');
          parts.push(evt.data.key);
          nodeData = {
            label: `快捷键 ${parts.join('+')}`,
            activityType: 'desktop.hotkey',
            config: { keys: parts.join('+') },
            outputs: {},
          };
          break;
        }

        case 'scroll':
          nodeData = {
            label: `滚动 ${evt.data.direction}`,
            activityType: 'desktop.scroll',
            config: {
              direction: evt.data.direction,
              amount: evt.data.amount,
            },
            outputs: {},
          };
          break;

        default:
          continue;
      }

      nodes.push({
        id: nodeId,
        type: 'base',
        position: { x: 400, y },
        data: nodeData,
      });

      edges.push({
        id: `edge_${lastNodeId}_${nodeId}`,
        source: lastNodeId,
        target: nodeId,
        type: 'smoothstep',
        animated: true,
        style: { stroke: '#555', strokeWidth: 2 },
      } as any);

      lastNodeId = nodeId;
      y += 100;
    }

    // Add end node
    const endNodeId = generateId();
    nodes.push({
      id: endNodeId,
      type: 'startEnd',
      position: { x: 400, y },
      data: { label: '结束', activityType: 'flow.end' },
    });
    edges.push({
      id: `edge_${lastNodeId}_${endNodeId}`,
      source: lastNodeId,
      target: endNodeId,
      type: 'smoothstep',
      animated: true,
      style: { stroke: '#555', strokeWidth: 2 },
    } as any);

    return { nodes, edges };
  }

  private getElementSelector(el: Element | null): string {
    if (!el) return '';
    if (el.id) return `#${el.id}`;
    if (el.className && typeof el.className === 'string') {
      const classes = el.className.split(' ').filter(c => c && !c.startsWith('react-')).slice(0, 2);
      if (classes.length > 0) return `${el.tagName.toLowerCase()}.${classes.join('.')}`;
    }
    return el.tagName?.toLowerCase() || '';
  }
}

// Singleton instance
export const recorder = new ActionRecorder();
