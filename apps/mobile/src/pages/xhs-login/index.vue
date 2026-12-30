<script setup lang="ts">
import { onMounted, ref } from 'vue';
import AppIcon from '../../components/AppIcon.vue';
import { getAndroidXhsLoginSupport } from '../../services/xhs-login';

const supported = ref(false);
const reason = ref('正在检查登录环境…');
const loginUrl = 'https://www.xiaohongshu.com/login';

onMounted(() => {
  const support = getAndroidXhsLoginSupport();
  supported.value = support.supported;
  reason.value = support.reason;
});

function goBack(): void {
  uni.navigateBack({ fail: () => uni.reLaunch({ url: '/pages/footprints/index' }) });
}
</script>

<template>
  <view class="login-shell">
    <web-view v-if="supported" :src="loginUrl" />
    <view v-else class="unsupported">
      <view class="unsupported-icon"><AppIcon name="info" :size="26" /></view>
      <text class="unsupported-title">这里仅支持 Android App 内登录</text>
      <text class="unsupported-copy">{{ reason }}</text>
      <button class="back-button focus-ring" @click="goBack">返回攻略工作台</button>
    </view>
  </view>
</template>

<style scoped>
.login-shell { min-height: 100vh; background: var(--bg); }
.unsupported {
  min-height: 100vh;
  padding: calc(var(--space-10) + env(safe-area-inset-top)) var(--space-6) var(--space-8);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-3);
  text-align: center;
}
.unsupported-icon {
  width: 56px;
  height: 56px;
  border-radius: var(--radius-lg);
  background: var(--surface-2);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--primary);
}
.unsupported-title { font-size: var(--text-headline); line-height: var(--leading-headline); font-weight: 600; color: var(--text-1); }
.unsupported-copy { max-width: 300px; color: var(--text-2); font-size: var(--text-body); line-height: var(--leading-body); }
.back-button { margin-top: var(--space-4); min-height: 48px; padding: 0 var(--space-5); border-radius: var(--radius-pill); background: var(--primary); color: var(--surface); font-size: var(--text-body); font-weight: 600; }
</style>
