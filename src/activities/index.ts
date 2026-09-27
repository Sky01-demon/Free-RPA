import { ActivityDefinition, CategoryInfo } from '../types';
import { browserActivities, browserExtActivities } from './browser';
import { desktopActivities } from './desktop';
import { dataActivities } from './data';
import { flowControlActivities } from './flow-control';
import { fileActivities, fileExtActivities } from './file';
import { httpActivities } from './http';
import { imageActivities } from './image';
import { tableActivities } from './table';
import { systemActivities, processActivities } from './system';
import { cryptoActivities } from './crypto';
import { mailActivities } from './mail';
import { dbActivities } from './db';
import { officeActivities } from './office';
import { pythonActivities } from './python';

// Category display configuration
export const categories: CategoryInfo[] = [
  { key: 'browser', label: '🌐 浏览器', icon: 'GlobalOutlined', color: '#1677ff' },
  { key: 'desktop', label: '🖱️ 鼠标键盘', icon: 'MouseOutlined', color: '#722ed1' },
  { key: 'data', label: '📊 数据处理', icon: 'DatabaseOutlined', color: '#13c2c2' },
  { key: 'flow', label: '🔄 流程控制', icon: 'BranchesOutlined', color: '#fa8c16' },
  { key: 'file', label: '📁 文件操作', icon: 'FolderOutlined', color: '#52c41a' },
  { key: 'http', label: '🌐 HTTP请求', icon: 'ApiOutlined', color: '#eb2f96' },
  { key: 'image', label: '🖼️ 图像识别', icon: 'CameraOutlined', color: '#722ed1' },
  { key: 'table', label: '🗂️ 数据表', icon: 'TableOutlined', color: '#08979c' },
  { key: 'system', label: '🖥️ 系统交互', icon: 'DesktopOutlined', color: '#d4380d' },
  { key: 'crypto', label: '🔐 加解密', icon: 'LockOutlined', color: '#c41d7f' },
  { key: 'mail', label: '📧 邮件', icon: 'MailOutlined', color: '#fa541c' },
  { key: 'db', label: '🗄️ 数据库', icon: 'DatabaseOutlined', color: '#2f54eb' },
  { key: 'office', label: '📄 办公文档', icon: 'FileWordOutlined', color: '#8231d3' },
  { key: 'python', label: '🐍 Python', icon: 'CodeOutlined', color: '#2f9e44' },
];

// All activities registry
export const allActivities: ActivityDefinition[] = [
  ...browserActivities,
  ...browserExtActivities,
  ...desktopActivities,
  ...dataActivities,
  ...flowControlActivities,
  ...fileActivities,
  ...fileExtActivities,
  ...httpActivities,
  ...imageActivities,
  ...tableActivities,
  ...systemActivities,
  ...cryptoActivities,
  ...processActivities,
  ...mailActivities,
  ...dbActivities,
  ...officeActivities,
  ...pythonActivities,
];

// Get activities by category
export function getActivitiesByCategory(category: string): ActivityDefinition[] {
  return allActivities.filter(a => a.category === category);
}

// Get activity definition by type
export function getActivityByType(type: string): ActivityDefinition | undefined {
  return allActivities.find(a => a.type === type);
}
