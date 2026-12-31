<script setup lang="ts">
import { onLaunch } from '@dcloudio/uni-app';

onLaunch(() => {
  // 页面自身负责从本地仓储初始化；此处只做全局启动钩子。
  // #ifdef APP-PLUS
  // 设计规范：v1 锁定竖屏（uni-app 的 manifest screenOrientation 在部分基座不生效，双保险）。
  plus.screen.lockOrientation('portrait-primary');
  // #endif
});
</script>

<style>
page {
  background: var(--bg);
  color: var(--text-1);
}
</style>
