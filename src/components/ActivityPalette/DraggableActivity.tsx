import React from 'react';
import { Tooltip } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { ActivityDefinition } from '../../types';
import { useUIStore } from '../../store/ui-store';

interface Props {
  activity: ActivityDefinition;
}

/** 拖拽时用它分辨「这是组件库里的组件」 */
export const ACTIVITY_MIME = 'application/rpa-activity';

/**
 * 组件面板里的一行：拖到画布 / 清单即创建节点；双击或点 + 加到流程末尾。
 * 图标底色取自组件自己的颜色，一眼能认出属于哪个分组。
 */
const DraggableActivity: React.FC<Props> = ({ activity }) => {
  const requestQuickAdd = useUIStore(s => s.requestQuickAdd);
  // 拖动期间把说明气泡关掉：拖走之后鼠标不会再经过 mouseleave，气泡会一直挂在原地
  const [dragging, setDragging] = React.useState(false);

  const onDragStart = (event: React.DragEvent<HTMLDivElement>) => {
    event.dataTransfer.setData(ACTIVITY_MIME, JSON.stringify({
      type: activity.type,
      label: activity.label,
      category: activity.category,
      icon: activity.icon,
      color: activity.color,
    }));
    event.dataTransfer.effectAllowed = 'move';
    setDragging(true);
  };

  return (
    <Tooltip title={activity.description} mouseEnterDelay={0.6} placement="right" open={dragging ? false : undefined} key={activity.type}>
      <div
        draggable
        onDragStart={onDragStart}
        onDragEnd={() => setDragging(false)}
        onDoubleClick={() => requestQuickAdd(activity.type)}
        className={`palette-item ${dragging ? 'is-dragging' : ''}`}
      >
        <span className="palette-item__icon tint" style={{ '--c': activity.color } as React.CSSProperties}>
          {activity.icon}
        </span>
        {/* 类名 text-xs 被 e2e 脚本用来读组件名，别去掉 */}
        <div className="palette-item__name text-xs">{activity.label}</div>
        <Tooltip title="加到流程末尾" mouseEnterDelay={0.8}>
          <button
            className="icon-btn palette-item__add"
            onClick={(e) => { e.stopPropagation(); requestQuickAdd(activity.type); }}
          >
            <PlusOutlined />
          </button>
        </Tooltip>
      </div>
    </Tooltip>
  );
};

export default DraggableActivity;
