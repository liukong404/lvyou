<script setup lang="ts">
import AppIcon from './AppIcon.vue';

withDefaults(
  defineProps<{
    title: string;
    subtitle?: string;
    back?: boolean;
  }>(),
  {
    subtitle: '',
    back: false,
  },
);

const emit = defineEmits<{ (event: 'back'): void }>();

function goBack(): void {
  emit('back');
  if (getCurrentPages().length > 1) {
    uni.navigateBack({ fail: () => uni.reLaunch({ url: '/pages/explore/index' }) });
  } else {
    uni.reLaunch({ url: '/pages/explore/index' });
  }
}
</script>

<template>
  <view class="appbar">
    <view v-if="back" class="appbar-left">
      <button class="icon-button focus-ring" aria-label="返回" @click="goBack">
        <AppIcon name="chevron-left" :size="24" />
      </button>
    </view>
    <view v-else-if="$slots.left" class="appbar-left">
      <slot name="left" />
    </view>
    <view class="appbar-title">
      <text class="title-text">{{ title }}</text>
      <text v-if="subtitle" class="subtitle-text">{{ subtitle }}</text>
    </view>
    <view class="appbar-actions">
      <slot name="actions" />
    </view>
  </view>
</template>

<style scoped>
.appbar {
  /* Android App 的 WebView 不提供 env(safe-area-inset-top)；uni-app 会注入 --status-bar-height。 */
  --appbar-safe-top: max(env(safe-area-inset-top, 0px), var(--status-bar-height, 0px));
  min-height: calc(var(--appbar-height) + var(--appbar-safe-top));
  padding-top: var(--appbar-safe-top);
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding-left: var(--space-4);
  padding-right: var(--space-4);
  background: var(--bg);
}
.appbar-left {
  margin-left: calc(var(--space-2) * -1);
}
.appbar-title {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.title-text {
  font-size: var(--text-title);
  line-height: var(--leading-title);
  font-weight: 600;
  letter-spacing: 0.01em;
}
.subtitle-text {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.appbar-actions {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}
.icon-button {
  width: 48px;
  height: 48px;
  border-radius: var(--radius-pill);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-1);
}
.icon-button:active {
  background: var(--surface-2);
}
</style>
