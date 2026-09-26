import React from 'react';
import { ActivityDefinition } from '../../types';

interface Props {
  activity: ActivityDefinition;
}

const DraggableActivity: React.FC<Props> = ({ activity }) => {
  const onDragStart = (event: React.DragEvent<HTMLDivElement>) => {
    event.dataTransfer.setData('application/rpa-activity', JSON.stringify({
      type: activity.type,
      label: activity.label,
      category: activity.category,
      icon: activity.icon,
      color: activity.color,
    }));
    event.dataTransfer.effectAllowed = 'move';
  };

  return (
    <div
      draggable
      onDragStart={onDragStart}
      className="flex items-center gap-2 px-4 py-1.5 mx-2 my-0.5 rounded cursor-grab transition-all hover:bg-white/10 active:cursor-grabbing group"
      title={activity.description}
    >
      {/* Color indicator */}
      <div
        className="w-1 h-6 rounded-full flex-shrink-0"
        style={{ backgroundColor: activity.color }}
      />
      
      {/* Icon */}
      <span className="text-base flex-shrink-0">{activity.icon}</span>
      
      {/* Label & Description */}
      <div className="flex-1 min-w-0">
        <div className="text-xs font-medium truncate" style={{ color: '#ccc' }}>
          {activity.label}
        </div>
        <div className="text-xs truncate" style={{ color: '#777', fontSize: '10px' }}>
          {activity.description}
        </div>
      </div>
    </div>
  );
};

export default DraggableActivity;
