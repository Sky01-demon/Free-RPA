import React from 'react';
import ReactDOM from 'react-dom/client';
// React 19 兼容补丁：antd v5 的静态方法（message / Modal.info / notification）
// 依赖已被 React 19 移除的 ReactDOM.render，不引入补丁会「调用成功但界面毫无反馈」。
// 必须在任何 antd 组件渲染之前引入。
import '@ant-design/v5-patch-for-react-19';
import App from './App';
import './index.css';
import { applyThemeTokens } from './theme/palette';
import { useUIStore } from './store/ui-store';

// 画出第一帧之前就把主题令牌写进 :root：不然会先按样式表里的兜底色闪一下再变成用户选的主题
applyThemeTokens(useUIStore.getState().theme);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
