<script setup lang="ts">
import AppIcon from './AppIcon.vue';

const props = withDefaults(
  defineProps<{
    name: string;
    dishes: string[];
    price?: string | null;
    review?: string | null;
    sourceLabel: string;
    tripCount: number;
    photoUrl?: string;
  }>(),
  {
    price: null,
    review: null,
    photoUrl: '',
  },
);

const emit = defineEmits<{ (event: 'open'): void }>();

function visibleTags(): string[] {
  const tags = props.dishes.filter((dish) => dish.trim().length > 0);
  if (tags.length > 0) return tags.slice(0, 3);
  if (props.price) return [props.price];
  return [];
}
</script>

<template>
  <button class="card food-card focus-ring" :aria-label="`查看 ${name}`" @click="emit('open')">
    <view class="cover">
      <image v-if="photoUrl" class="cover-image" :src="photoUrl" mode="aspectFill" :alt="name" />
      <view v-else class="cover-placeholder">
        <view class="placeholder-ring">
          <AppIcon name="utensils-crossed" :size="30" />
        </view>
        <text class="placeholder-label">美食</text>
      </view>
      <view v-if="price" class="price-pill tabular">{{ price }}</view>
    </view>
    <view class="card-body">
      <text class="name">{{ name }}</text>
      <view v-if="visibleTags().length > 0" class="tags">
        <text v-for="tag in visibleTags()" :key="tag" class="tag">{{ tag }}</text>
      </view>
      <text v-if="review" class="review">{{ review }}</text>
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
.food-card {
  width: 100%;
  padding: 0;
  overflow: hidden;
  text-align: left;
  display: flex;
  flex-direction: column;
  color: var(--text-1);
  transition: transform var(--dur-fast) var(--ease);
}
.food-card:active {
  transform: scale(0.985);
}
.cover {
  position: relative;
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
    radial-gradient(circle at 20% 15%, color-mix(in srgb, var(--primary-weak) 70%, transparent), transparent 52%),
    linear-gradient(150deg, var(--surface-2), color-mix(in srgb, var(--accent-weak) 42%, var(--surface-2)));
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
.price-pill {
  position: absolute;
  right: var(--space-2);
  bottom: var(--space-2);
  padding: 4px 9px;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--surface) 92%, transparent);
  color: var(--primary);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  font-weight: 600;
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
}
.tag {
  padding: 2px 7px;
  border-radius: var(--radius-sm);
  background: var(--primary-weak);
  color: var(--primary);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.review {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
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
