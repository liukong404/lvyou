<script setup lang="ts">
import { ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import StateView from '../../components/StateView.vue';
import { parseHttpUrl } from '../../local-agent/url';
import { isAllowedXhsHost } from '../../local-agent/xhs/link';

const targetUrl = ref('');
const errorText = ref('缺少小红书验证地址');

onLoad((query) => {
  const raw = query?.url;
  if (typeof raw !== 'string' || !raw.trim()) return;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // 参数未编码时直接使用原值。
  }
  const url = parseHttpUrl(decoded);
  if (!url) {
    errorText.value = '验证地址格式不正确';
    return;
  }
  if (!isAllowedXhsHost(url.hostname)) {
    errorText.value = '只允许打开小红书页面';
    return;
  }
  targetUrl.value = url.href;
  errorText.value = '';
});

function back(): void {
  uni.navigateBack({ fail: () => uni.reLaunch({ url: '/pages/agent/index' }) });
}
</script>

<template>
  <view class="verify-page">
    <web-view v-if="targetUrl" :src="targetUrl" />
    <view v-else class="verify-empty">
      <StateView kind="error" title="无法打开验证页面" :description="errorText" />
      <button class="verify-back focus-ring" @click="back">返回助手</button>
    </view>
  </view>
</template>

<style scoped>
.verify-page {
  min-height: 100vh;
  background: var(--bg);
}
.verify-empty {
  min-height: 70vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-4);
  padding: var(--space-6);
}
.verify-back {
  min-height: 48px;
  padding: 0 var(--space-5);
  border-radius: var(--radius-pill);
  background: var(--primary);
  color: var(--surface);
  font-size: var(--text-body);
  font-weight: 600;
}
</style>
