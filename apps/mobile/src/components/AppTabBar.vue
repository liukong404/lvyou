<script setup lang="ts">
import AppIcon from './AppIcon.vue';
import type { IconName } from './AppIcon.vue';

type TabKey = 'explore' | 'agent' | 'mine';

const props = defineProps<{ active: TabKey }>();

const items: Array<{ key: TabKey; label: string; icon: IconName; path: string }> = [
  { key: 'explore', label: '探索', icon: 'search', path: '/pages/explore/index' },
  { key: 'agent', label: '助手', icon: 'message-circle', path: '/pages/agent/index' },
  { key: 'mine', label: '我的', icon: 'user-round', path: '/pages/mine/index' },
];

function go(key: TabKey, path: string): void {
  if (key === props.active) return;
  uni.reLaunch({ url: path });
}
</script>

<template>
  <view class="tabbar-wrap">
    <view class="tabbar" role="tablist" aria-label="主导航">
      <button
        v-for="item in items"
        :key="item.key"
        class="tab focus-ring"
        :class="{ active: item.key === active }"
        role="tab"
        :aria-selected="item.key === active"
        :aria-label="item.label"
        @click="go(item.key, item.path)"
      >
        <view class="tab-icon">
          <AppIcon :name="item.icon" :size="21" />
          <view v-if="item.key === active" class="active-dot" />
        </view>
        <text class="tab-label">{{ item.label }}</text>
      </button>
    </view>
  </view>
</template>

<style scoped>
.tabbar-wrap {
  position: fixed;
  z-index: 40;
  left: 50%;
  bottom: 0;
  transform: translateX(-50%);
  width: 100%;
  max-width: 520px;
  padding-bottom: env(safe-area-inset-bottom);
  background: color-mix(in srgb, var(--surface) 94%, transparent);
  border-top: 1px solid var(--border);
  box-shadow: 0 -4px 18px rgba(0, 0, 0, 0.04);
  backdrop-filter: blur(12px);
}
.tabbar {
  height: var(--tabbar-height);
  display: flex;
  align-items: stretch;
  justify-content: space-around;
}
.tab {
  flex: 1;
  min-width: 48px;
  min-height: 48px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  color: var(--text-3);
  transition: color var(--dur-base) var(--ease);
}
.tab.active {
  color: var(--primary);
}
.tab-icon {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
}
.active-dot {
  position: absolute;
  top: -2px;
  right: -5px;
  width: 5px;
  height: 5px;
  border-radius: var(--radius-pill);
  background: var(--primary);
}
.tab-label {
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  font-weight: 500;
}
</style>
