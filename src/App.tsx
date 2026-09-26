import React from 'react';
import { ConfigProvider, theme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import MainLayout from './components/Layout/MainLayout';
import FlowRunner from './components/Runner/FlowRunner';
import DialogHost from './components/Dialogs/DialogHost';

const App: React.FC = () => {
  // 定时任务运行器模式：主进程触发时以 ?autorun=1 加载，只渲染运行器
  const isRunner = new URLSearchParams(window.location.search).get('autorun') === '1';

  return (
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: theme.darkAlgorithm,
        token: {
          colorPrimary: '#1677ff',
          colorBgContainer: '#2d2d30',
          colorBgElevated: '#252526',
          colorBgLayout: '#1e1e1e',
          colorBorder: '#3e3e42',
          colorText: '#cccccc',
          colorTextSecondary: '#969696',
          borderRadius: 4,
          fontSize: 13,
        },
        components: {
          Input: {
            colorBgContainer: '#3c3c3c',
            colorBorder: '#555',
            colorText: '#ccc',
          },
          Select: {
            colorBgContainer: '#3c3c3c',
            colorBorder: '#555',
          },
          Table: {
            colorBgContainer: '#252526',
            headerBg: '#2a2a2a',
            headerColor: '#999',
            rowHoverBg: '#2a2a2a',
            borderColor: '#333',
          },
          Tabs: {
            colorBgContainer: '#252526',
          },
        },
      }}
    >
      {isRunner ? <FlowRunner /> : <MainLayout />}
      {/* 对话框组件（输入/选择/自定义表单）的宿主：编辑器与机器人运行器都要有 */}
      <DialogHost />
    </ConfigProvider>
  );
};

export default App;
