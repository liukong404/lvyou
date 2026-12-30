import { createSSRApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import './design/tokens.css';
import './design/base.css';

export function createApp() {
  const app = createSSRApp(App);
  app.use(createPinia());
  return { app };
}
