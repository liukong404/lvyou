<script setup lang="ts">
import AppIcon from './AppIcon.vue';

defineProps<{
  open: boolean;
  title: string;
  subtitle?: string;
}>();

const emit = defineEmits<{ (event: 'close'): void }>();
</script>

<template>
  <view v-if="open" class="sheet-layer">
    <view class="sheet-mask" @click="emit('close')" />
    <view class="sheet-panel" role="dialog" aria-modal="true" :aria-label="title">
      <view class="sheet-handle" />
      <view class="sheet-head">
        <view class="sheet-titles">
          <text class="sheet-title">{{ title }}</text>
          <text v-if="subtitle" class="sheet-subtitle">{{ subtitle }}</text>
        </view>
        <button class="sheet-close focus-ring" aria-label="关闭" @click="emit('close')">
          <AppIcon name="x" :size="20" />
        </button>
      </view>
      <view class="sheet-body">
        <slot />
      </view>
    </view>
  </view>
</template>

<style scoped>
.sheet-layer {
  position: fixed;
  z-index: 80;
  inset: 0;
  display: flex;
  align-items: flex-end;
  justify-content: center;
}
.sheet-mask {
  position: absolute;
  inset: 0;
  background: var(--overlay);
}
.sheet-panel {
  position: relative;
  width: 100%;
  max-width: 520px;
  max-height: 72vh;
  overflow-y: auto;
  padding: var(--space-2) var(--space-4) calc(var(--space-5) + env(safe-area-inset-bottom));
  border-radius: var(--radius-xl) var(--radius-xl) 0 0;
  background: var(--surface);
  box-shadow: 0 -10px 40px rgba(0, 0, 0, 0.16);
  animation: sheet-in var(--dur-base) var(--ease);
}
.sheet-handle {
  width: 36px;
  height: 4px;
  margin: 0 auto var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--border);
}
.sheet-head {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding-bottom: var(--space-3);
}
.sheet-titles {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.sheet-title {
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
}
.sheet-subtitle {
  margin-top: 2px;
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.sheet-close {
  width: 48px;
  height: 48px;
  margin-top: -8px;
  margin-right: -8px;
  border-radius: var(--radius-pill);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-2);
}
.sheet-body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
@keyframes sheet-in {
  from {
    opacity: 0;
    transform: translateY(24px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
</style>
