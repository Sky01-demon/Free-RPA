import React, { useState } from 'react';
import { Input } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import { categories, getActivitiesByCategory } from '../../activities';
import DraggableActivity from './DraggableActivity';
import { useUIStore } from '../../store/ui-store';

const ActivityPalette: React.FC = () => {
  const [expandedCategories, setExpandedCategories] = useState<string[]>(
    categories.map(c => c.key)
  );
  const searchQuery = useUIStore(s => s.searchQuery);
  const setSearchQuery = useUIStore(s => s.setSearchQuery);

  const toggleCategory = (key: string) => {
    setExpandedCategories(prev =>
      prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
    );
  };

  return (
    <div className="flex flex-col h-full" style={{ background: '#252526' }}>
      {/* Header */}
      <div className="px-3 py-2 border-b" style={{ borderColor: '#3e3e42' }}>
        <div className="text-sm font-semibold mb-2" style={{ color: '#ccc' }}>
          📦 组件面板
        </div>
        <Input
          size="small"
          placeholder="搜索组件..."
          prefix={<SearchOutlined style={{ color: '#666' }} />}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          style={{
            background: '#3c3c3c',
            borderColor: '#555',
            color: '#ccc',
          }}
        />
      </div>

      {/* Activity List */}
      <div className="flex-1 overflow-y-auto py-1">
        {categories.map(category => {
          const activities = getActivitiesByCategory(category.key).filter(
            a => !searchQuery || 
              a.label.toLowerCase().includes(searchQuery.toLowerCase()) ||
              a.description.toLowerCase().includes(searchQuery.toLowerCase())
          );
          
          if (activities.length === 0 && searchQuery) return null;

          return (
            <div key={category.key} className="mb-1">
              {/* Category Header */}
              <div
                className="flex items-center gap-1 px-3 py-1.5 cursor-pointer select-none hover:bg-white/5 transition-colors"
                onClick={() => toggleCategory(category.key)}
              >
                <span
                  className="text-xs transition-transform"
                  style={{ transform: expandedCategories.includes(category.key) ? 'rotate(90deg)' : 'rotate(0deg)' }}
                >
                  ▶
                </span>
                <span className="text-sm" style={{ color: category.color }}>
                  {category.label}
                </span>
                <span className="text-xs ml-auto" style={{ color: '#666' }}>
                  {activities.length}
                </span>
              </div>

              {/* Activities */}
              {expandedCategories.includes(category.key) && (
                <div className="pb-1">
                  {activities.map(activity => (
                    <DraggableActivity
                      key={activity.type}
                      activity={activity}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default ActivityPalette;
