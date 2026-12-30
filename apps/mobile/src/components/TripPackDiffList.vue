<script setup lang="ts">
import type { TripPackDiff, TripPackDiffAction } from '@lvyou/core';
import AppIcon from './AppIcon.vue';

defineProps<{
  diff: TripPackDiff;
}>();

const actionLabels: Record<TripPackDiffAction, string> = {
  added: '新增',
  removed: '移除',
  changed: '修改',
  moved: '调整',
};
</script>

<template>
  <view class="diff-list">
    <view v-if="diff.changes.length === 0" class="diff-empty">
      <AppIcon name="check-circle" :size="16" />
      <text>没有可比较的内容变化</text>
    </view>
    <view
      v-for="(change, index) in diff.changes"
      :key="`${change.kind}-${change.label}-${index}`"
      class="diff-row"
      :class="`is-${change.action}`"
    >
      <text class="diff-action">{{ actionLabels[change.action] }}</text>
      <view class="diff-copy">
        <text class="diff-label">{{ change.label }}</text>
        <text class="diff-detail">{{ change.detail }}</text>
      </view>
    </view>
  </view>
</template>

<style scoped>
.diff-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.diff-empty {
  min-height: 48px;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--success);
  font-size: var(--text-caption);
}
.diff-row {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
}
.diff-row.is-added {
  border-color: color-mix(in srgb, var(--success) 36%, var(--border));
  background: color-mix(in srgb, var(--success) 7%, var(--surface));
}
.diff-row.is-removed {
  border-color: color-mix(in srgb, var(--error) 32%, var(--border));
  background: color-mix(in srgb, var(--error) 6%, var(--surface));
}
.diff-row.is-changed,
.diff-row.is-moved {
  border-color: color-mix(in srgb, var(--warning) 34%, var(--border));
  background: color-mix(in srgb, var(--warning) 7%, var(--surface));
}
.diff-action {
  flex: none;
  min-width: 34px;
  padding: 2px var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--text-2);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  text-align: center;
}
.is-added .diff-action {
  background: color-mix(in srgb, var(--success) 14%, var(--surface));
  color: var(--success);
}
.is-removed .diff-action {
  background: color-mix(in srgb, var(--error) 12%, var(--surface));
  color: var(--error);
}
.is-changed .diff-action,
.is-moved .diff-action {
  background: color-mix(in srgb, var(--warning) 14%, var(--surface));
  color: var(--warning);
}
.diff-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.diff-label {
  color: var(--text-1);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  font-weight: 600;
  overflow-wrap: anywhere;
}
.diff-detail {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  overflow-wrap: anywhere;
}
</style>
