<script setup lang="ts">
import { computed } from 'vue';
import AppIcon from './AppIcon.vue';
import {
  displaySourceTitle,
  findRoute,
  foodDisplayName,
  foodsForCity,
  routeDisplayName,
  transitLabel,
} from '../services/graph-search';
import type { AgentPlanDay } from '../services/graph-agent';
import {
  favoriteRouteIds,
  loadFavoriteRouteIds,
  toggleFavoriteRoute,
} from '../services/favorites';
import { hasXhsArticleLink, openXhsArticle } from '../services/source-links';

const props = defineProps<{ day: AgentPlanDay }>();
loadFavoriteRouteIds();

const route = computed(() => findRoute(props.day.routeId));
const favorite = computed(() => favoriteRouteIds.value.includes(props.day.routeId));
const foodHeatById = computed(() => {
  const map = new Map<string, number>();
  const city = route.value?.city;
  if (!city) return map;
  for (const item of foodsForCity(city)) map.set(item.food.id, item.mentions);
  return map;
});

function openSource(): void {
  openXhsArticle(props.day.sourceArticleUrl, props.day.sourceArticleId);
}

function toggleFavorite(): void {
  try {
    const saved = toggleFavoriteRoute(props.day.routeId);
    uni.showToast({ title: saved ? '已收藏' : '已取消收藏', icon: 'none' });
  } catch (error) {
    uni.showToast({
      title: error instanceof Error ? error.message : '收藏失败',
      icon: 'none',
    });
  }
}

</script>

<template>
  <view class="day-card">
    <view class="day-head">
      <view class="day-badge">
        <text>Day {{ day.day }}</text>
      </view>
      <view class="day-head-text">
        <text class="day-route-name">{{ routeDisplayName(day.routeName) }}</text>
        <button
          v-if="day.sourceArticleTitle && hasXhsArticleLink(day.sourceArticleUrl, day.sourceArticleId)"
          class="day-source-button focus-ring"
          @click="openSource"
        >
          <text class="day-source">{{ displaySourceTitle(day.sourceArticleTitle) }}</text>
          <AppIcon name="external-link" :size="12" />
        </button>
        <text v-else-if="day.sourceArticleTitle" class="day-source">
          {{ displaySourceTitle(day.sourceArticleTitle) }}
        </text>
      </view>
    </view>

    <view class="stops">
      <view v-for="stop in day.stops" :key="stop.id" class="stop">
        <view class="stop-rail">
          <view class="stop-dot" />
          <view v-if="stop.order < day.stops.length" class="stop-line" />
        </view>
        <view class="stop-body">
          <view class="stop-title-row">
            <text class="stop-name">{{ stop.name }}</text>
            <text v-if="stop.arrive" class="stop-time">{{ stop.arrive }}</text>
          </view>
          <text v-if="stop.transit" class="stop-transit">{{ transitLabel(stop.transit) }}</text>
          <text v-for="(highlight, index) in stop.highlights" :key="index" class="stop-highlight">
            {{ highlight }}
          </text>
        </view>
      </view>
    </view>

    <view v-if="day.foods.length" class="foods">
      <view class="foods-head">
        <AppIcon name="utensils-crossed" :size="15" />
        <text>吃什么</text>
      </view>
      <view v-for="food in day.foods" :key="food.id" class="food-row">
        <view class="food-title-row">
          <text class="food-name">{{ foodDisplayName(food) }}</text>
          <text v-if="foodHeatById.get(food.id)" class="food-heat">
            热度 {{ foodHeatById.get(food.id) }}
          </text>
        </view>
        <text v-if="food.recNote" class="food-reason">{{ food.recNote }}</text>
      </view>
    </view>

    <text v-if="day.note" class="day-note">{{ day.note }}</text>
    <view class="day-actions">
      <button
        class="day-action focus-ring"
        :class="{ active: favorite }"
        @click="toggleFavorite"
      >
        <AppIcon name="bookmark" :size="14" />
        <text>{{ favorite ? '已收藏' : '收藏' }}</text>
      </button>
    </view>
  </view>
</template>

<style scoped>
.day-card {
  padding: var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-soft);
}

.day-head {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
}

.day-badge {
  flex: none;
  padding: 2px var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--primary);
  color: #fff;
  font-size: var(--text-micro);
  font-weight: 700;
  line-height: 20px;
}

.day-head-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.day-route-name {
  font-size: var(--text-body);
  font-weight: 600;
  color: var(--text-1);
}

.day-source {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}

.day-source-button .day-source {
  color: inherit;
}

.day-source-button {
  align-self: flex-start;
  min-height: 36px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  border: none;
  color: var(--primary);
  background: transparent;
  text-align: left;
}

.stops {
  margin-top: var(--space-3);
}

.stop {
  display: flex;
  gap: var(--space-3);
}

.stop-rail {
  flex: none;
  width: 14px;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.stop-dot {
  flex: none;
  width: 9px;
  height: 9px;
  margin-top: 7px;
  border-radius: var(--radius-pill);
  background: var(--primary);
}

.stop-line {
  flex: 1;
  width: 1px;
  min-height: 16px;
  margin-top: var(--space-1);
  background: var(--border);
}

.stop-body {
  flex: 1;
  min-width: 0;
  padding-bottom: var(--space-3);
}

.stop-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
}

.stop-name {
  font-size: var(--text-body);
  font-weight: 600;
}

.stop-time {
  color: var(--primary);
  font-size: var(--text-caption);
  font-weight: 600;
}

.stop-transit {
  display: block;
  margin-top: 2px;
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}

.stop-highlight {
  display: block;
  margin-top: var(--space-1);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}

.foods {
  margin-top: var(--space-1);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}

.foods-head {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  margin-bottom: var(--space-1);
  color: var(--accent);
  font-size: var(--text-caption);
  font-weight: 600;
}

.food-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-1) 0;
}

.food-title-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.food-name {
  flex: 1;
  min-width: 0;
  color: var(--text-1);
  font-size: var(--text-caption);
  font-weight: 600;
}

.food-heat {
  flex: none;
  padding: 2px var(--space-2);
  border-radius: var(--radius-pill);
  color: var(--primary);
  background: var(--primary-weak);
  font-size: var(--text-micro);
  font-weight: 600;
  line-height: 20px;
}

.food-reason {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}

.day-note {
  display: block;
  margin-top: var(--space-2);
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}

.day-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.day-action {
  flex: none;
  min-height: 36px;
  padding: 0 var(--space-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  border: none;
  border-radius: var(--radius-pill);
  color: var(--text-2);
  background: var(--surface-2);
  font-size: var(--text-caption);
  font-weight: 600;
}

.day-action.active {
  color: var(--primary);
  background: var(--primary-weak);
}
</style>
