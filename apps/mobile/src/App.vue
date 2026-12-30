<script setup lang="ts">
import { onLaunch } from '@dcloudio/uni-app';

onLaunch(() => {
  // 页面自身负责从本地仓储初始化；此处只做全局启动钩子。
});
</script>

<style>
page {
  background: var(--bg);
  color: var(--text-1);
}
</style>
