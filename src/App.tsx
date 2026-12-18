import React from 'react';
import { ConfigProvider, App as AntdApp } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import MainLayout from './components/Layout/MainLayout';
import FlowRunner from './components/Runner/FlowRunner';
import DialogHost from './components/Dialogs/DialogHost';
import { useUIStore } from './store/ui-store';
import { applyThemeTokens, buildAntdTheme } from './theme/palette';

const App: React.FC = () => {
  // 定时任务运行器模式：主进程触发时以 ?autorun=1 加载，只渲染运行器
  const isRunner = new URLSearchParams(window.location.search).get('autorun') === '1';
  const themeName = useUIStore(s => s.theme);

  // 主题：令牌（CSS 变量）和 antd 主题出自同一份 palette，自己画的面板和组件库才是同一个观感。
  // 首帧之前 main.tsx 已经注入过一次；这里负责切换主题时重新注入（在浏览器绘制之前做完，不闪）。
  React.useLayoutEffect(() => applyThemeTokens(themeName), [themeName]);
  const antdTheme = React.useMemo(() => buildAntdTheme(themeName), [themeName]);

  return (
    <ConfigProvider locale={zhCN} theme={antdTheme}>
      {/* antd 的 App 容器：message/notification 之类的静态方法能拿到当前主题上下文，
          否则控制台会一直提示「Static function can not consume context like dynamic theme」 */}
      <AntdApp>
        {isRunner ? <FlowRunner /> : <MainLayout />}
        {/* 对话框组件（输入/选择/自定义表单）的宿主：编辑器与机器人运行器都要有 */}
        <DialogHost />
      </AntdApp>
    </ConfigProvider>
  );
};

export default App;
