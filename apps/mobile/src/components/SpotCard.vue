<script setup lang="ts">
import AppIcon from './AppIcon.vue';

const props = withDefaults(
  defineProps<{
    name: string;
    district?: string | null;
    tags: string[];
    sourceLabel: string;
    tripCount: number;
    photoUrl?: string;
    categoryLabel?: string;
  }>(),
  {
    district: null,
    photoUrl: '',
    categoryLabel: '景点',
  },
);

const emit = defineEmits<{ (event: 'open'): void }>();

const visibleTags = () => {
  const base = [props.district, ...props.tags].filter(
    (value): value is string => Boolean(value && value.trim()),
  );
  return base.slice(0, 3);
};
</script>

<template>
  <button class="card spot-card focus-ring" :aria-label="`查看 ${name}`" @click="emit('open')">
    <view class="cover">
      <image v-if="photoUrl" class="cover-image" :src="photoUrl" mode="aspectFill" :alt="name" />
      <view v-else class="cover-placeholder">
        <view class="placeholder-ring">
          <AppIcon name="map-pin" :size="30" />
        </view>
        <text class="placeholder-label">{{ categoryLabel }}</text>
      </view>
      <view class="cover-badge">{{ categoryLabel }}</view>
    </view>
    <view class="card-body">
      <text class="name">{{ name }}</text>
      <view class="tags">
        <text v-for="tag in visibleTags()" :key="tag" class="tag">{{ tag }}</text>
        <text v-if="district !== null && tags.length + 1 > 3" class="tag tag-more">
          +{{ tags.length + 1 - 3 }}
        </text>
        <text v-else-if="district === null && tags.length > 3" class="tag tag-more">
          +{{ tags.length - 3 }}
        </text>
      </view>
      <view class="meta">
        <view class="source">
          <AppIcon name="link" :size="12" />
          <text class="source-text">{{ sourceLabel }}</text>
        </view>
        <text class="trip-count tabular">{{ tripCount }} 次行程</text>
      </view>
    </view>
  </button>
</template>

<style scoped>
.spot-card {
  width: 100%;
  padding: 0;
  overflow: hidden;
  text-align: left;
  display: flex;
  flex-direction: column;
  color: var(--text-1);
  transition:
    transform var(--dur-fast) var(--ease),
    box-shadow var(--dur-base) var(--ease);
}
.spot-card:active {
  transform: scale(0.985);
}
.cover {
  position: relative;
  width: 100%;
  aspect-ratio: 3 / 4;
  background: var(--surface-2);
  overflow: hidden;
}
.cover-image {
  width: 100%;
  height: 100%;
  display: block;
}
.cover-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  background:
    radial-gradient(circle at 80% 18%, color-mix(in srgb, var(--accent-weak) 80%, transparent), transparent 45%),
    linear-gradient(155deg, var(--surface-2), color-mix(in srgb, var(--primary-weak) 45%, var(--surface-2)));
  color: var(--text-2);
}
.placeholder-ring {
  width: 64px;
  height: 64px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--surface) 68%, transparent);
}
.placeholder-label {
  font-size: var(--text-caption);
  letter-spacing: 0.18em;
  color: var(--text-3);
}
.cover-badge {
  position: absolute;
  left: var(--space-2);
  top: var(--space-2);
  padding: 3px 8px;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--surface) 88%, transparent);
  color: var(--text-2);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  backdrop-filter: blur(6px);
}
.card-body {
  padding: var(--space-3);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.name {
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  min-height: 22px;
}
.tag {
  padding: 2px 7px;
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  color: var(--text-2);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.tag-more {
  color: var(--text-3);
}
.meta {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding-top: 2px;
}
.source {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--text-3);
}
.source-text {
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.trip-count {
  flex: none;
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
</style>
