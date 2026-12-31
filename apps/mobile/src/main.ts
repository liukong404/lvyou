import './local-agent/xhs/runtime-globals';
import { createSSRApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import './design/tokens.css';
import './design/base.css';
import { installAbortControllerPolyfill } from './local-agent/abort';

// App 端（非浏览器）的 JS 引擎缺少 AbortController；本地 Agent 运行时依赖它。
installAbortControllerPolyfill();

export function createApp() {
  const app = createSSRApp(App);
  app.use(createPinia());
  return { app };
}
