<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import AppIcon from '../../components/AppIcon.vue';
import {
  isGuideGatewayError,
  loadGuideConfig,
  saveXhsSessionCookie,
} from '../../services/guide-gateway';
import { getAndroidXhsLoginSupport, readAndroidXhsCookie } from '../../services/xhs-login';

/* 小红书网页版登录入口：裸 /login 会 404，需要带 redirectPath 才会进入登录页。 */
const loginUrl =
  'https://www.xiaohongshu.com/login?redirectPath=https%3A%2F%2Fwww.xiaohongshu.com%2Fexplore';
const supported = ref(false);
const reason = ref('正在检查登录环境');
let timer: ReturnType<typeof setInterval> | null = null;
let busy = false;
let finished = false;
let warned = false;
let baselineCookie = '';
let ignoreInitialCookie = false;
let retryAfter = 0;

function stopTimer(): void {
  if (timer === null) return;
  clearInterval(timer);
  timer = null;
}

function back(): void {
  uni.navigateBack({ fail: () => uni.reLaunch({ url: '/pages/mine/index' }) });
}

async function trySubmit(): Promise<void> {
  if (busy || finished) return;
  let cookie = '';
  try {
    cookie = readAndroidXhsCookie();
  } catch {
    // 用户还未完成登录；静默等待下一次检测。
    return;
  }
  // 进入登录页前就存在的旧登录态（可能已失效）不算本次登录结果。
  // 只有用户完成网页登录后 Cookie 发生变化，才提交给网关校验。
  if (ignoreInitialCookie) {
    const initialCookie = cookie;
    ignoreInitialCookie = false;
    baselineCookie = cookie;
    if (initialCookie) return;
  }
  if (cookie === baselineCookie || Date.now() < retryAfter) return;
  busy = true;
  try {
    await saveXhsSessionCookie(loadGuideConfig(), cookie);
    finished = true;
    stopTimer();
    uni.showToast({ title: '小红书已登录', icon: 'none' });
    setTimeout(back, 400);
  } catch (error) {
    const code = isGuideGatewayError(error) ? error.code : '';
    if (code === 'UNAUTHENTICATED' || code === 'RISK_CONTROL') {
      // 同一份失效 Cookie 不重复触发小红书请求；等待网页登录更新 Cookie 后再试。
      baselineCookie = cookie;
    } else {
      retryAfter = Date.now() + 5000;
    }
    if (!warned) {
      warned = true;
      uni.showToast({
        title:
          code === 'UNAUTHENTICATED'
            ? '登录尚未完成，请在小红书页面完成登录'
            : code === 'RISK_CONTROL'
              ? '小红书校验未通过，请稍后重试'
            : '登录态保存失败，请检查网络后重试',
        icon: 'none',
      });
    }
    console.warn('[lvyou] 保存小红书登录态失败', error);
  } finally {
    busy = false;
  }
}

onMounted(() => {
  const support = getAndroidXhsLoginSupport();
  supported.value = support.supported;
  reason.value = support.reason;
  if (!supported.value) return;
  try {
    baselineCookie = readAndroidXhsCookie();
    ignoreInitialCookie = Boolean(baselineCookie);
  } catch {
    baselineCookie = '';
    ignoreInitialCookie = false;
  }
  void trySubmit();
  timer = setInterval(() => void trySubmit(), 1500);
});

onUnmounted(stopTimer);
</script>

<template>
  <view class="xhs-login">
    <web-view v-if="supported" :src="loginUrl" />
    <view v-else class="unsupported">
      <view class="unsupported-icon">
        <AppIcon name="info" :size="26" />
      </view>
      <text class="unsupported-title">请在 Android App 内登录小红书</text>
      <text class="unsupported-copy">{{ reason }}</text>
      <button class="back-button focus-ring" @click="back">返回</button>
    </view>
  </view>
</template>

<style scoped>
.xhs-login {
  min-height: 100vh;
  background: var(--bg);
}
.unsupported {
  min-height: 100vh;
  padding: var(--space-10) var(--space-6) var(--space-8);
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
.unsupported-title {
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
  color: var(--text-1);
}
.unsupported-copy {
  max-width: 300px;
  color: var(--text-2);
  font-size: var(--text-body);
  line-height: var(--leading-body);
}
.back-button {
  margin-top: var(--space-4);
  min-height: 48px;
  padding: 0 var(--space-5);
  border-radius: var(--radius-pill);
  background: var(--primary);
  color: var(--surface);
  font-size: var(--text-body);
  font-weight: 600;
}
</style>
