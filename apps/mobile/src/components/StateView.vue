<script setup lang="ts">
import AppIcon from './AppIcon.vue';
import type { IconName } from './AppIcon.vue';

const props = withDefaults(
  defineProps<{
    kind: 'empty' | 'error' | 'offline' | 'disabled' | 'loading' | 'success';
    title: string;
    description?: string;
    actionLabel?: string;
  }>(),
  {
    description: '',
    actionLabel: '',
  },
);

const emit = defineEmits<{ (event: 'action'): void }>();

const iconByKind: Record<typeof props.kind, IconName> = {
  empty: 'map-pin-off',
  error: 'circle-alert',
  offline: 'wifi-off',
  disabled: 'circle-dashed',
  loading: 'loader-circle',
  success: 'check-circle',
};
</script>

<template>
  <view class="state" :class="`state-${kind}`">
    <view class="state-icon">
      <AppIcon :name="iconByKind[kind]" :size="28" />
    </view>
    <text class="state-title">{{ title }}</text>
    <text v-if="description" class="state-description">{{ description }}</text>
    <button v-if="actionLabel" class="state-action focus-ring" @click="emit('action')">
      {{ actionLabel }}
    </button>
  </view>
</template>

<style scoped>
.state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  padding: var(--space-6) var(--space-4);
  text-align: center;
}
.state-icon {
  width: 56px;
  height: 56px;
  border-radius: var(--radius-pill);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-2);
  background: var(--surface-2);
}
.state-error .state-icon {
  color: var(--error);
  background: var(--primary-weak);
}
.state-success .state-icon {
  color: var(--accent);
  background: var(--accent-weak);
}
.state-title {
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
}
.state-description {
  max-width: 300px;
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.state-action {
  min-height: 48px;
  margin-top: var(--space-2);
  padding: 0 var(--space-5);
  border-radius: var(--radius-pill);
  background: var(--primary);
  color: #fff;
  font-weight: 600;
}
</style>
