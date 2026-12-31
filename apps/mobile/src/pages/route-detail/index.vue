<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import AppBar from '../../components/AppBar.vue';
import AppIcon from '../../components/AppIcon.vue';
import StateView from '../../components/StateView.vue';
import {
  findRoute,
  displaySourceTitle,
  foodDisplayName,
  foodsForCity,
  routeDisplayName,
  transitLabel,
} from '../../services/graph-search';
import type { GraphFood, GraphRoute } from '../../services/graph-search';
import {
  favoriteRouteIds,
  loadFavoriteRouteIds,
  toggleFavoriteRoute,
} from '../../services/favorites';
import { openPlaceNavigation } from '../../services/navigation';
import { hasXhsArticleLink, openXhsArticle } from '../../services/source-links';

const route = ref<GraphRoute | null>(null);
loadFavoriteRouteIds();

onLoad((query) => {
  const raw = typeof query?.routeId === 'string' ? query.routeId : '';
  let routeId = raw;
  try {
    routeId = decodeURIComponent(raw);
  } catch {
    routeId = raw;
  }
  route.value = findRoute(routeId) ?? null;
});

const title = computed(() => (route.value ? routeDisplayName(route.value.name) : ''));
const stops = computed(() => route.value?.stops ?? []);
const foods = computed(() => route.value?.foods ?? []);
const note = computed(() => route.value?.note ?? '');
const unresolvedCount = computed(() => route.value?.unresolvedStops?.length ?? 0);
const favorite = computed(
  () => route.value !== null && favoriteRouteIds.value.includes(route.value.id),
);
const foodHeatById = computed(() => {
  const map = new Map<string, number>();
  if (!route.value) return map;
  for (const item of foodsForCity(route.value.city)) {
    map.set(item.food.id, item.mentions);
  }
  return map;
});

function toggleFavorite(): void {
  if (!route.value) return;
  try {
    const saved = toggleFavoriteRoute(route.value.id);
    uni.showToast({ title: saved ? '已收藏' : '已取消收藏', icon: 'none' });
  } catch (error) {
    uni.showToast({
      title: error instanceof Error ? error.message : '收藏失败',
      icon: 'none',
    });
  }
}

function openSource(): void {
  if (!route.value) return;
  openXhsArticle(route.value.articleUrl, route.value.articleId);
}

function navigateStop(name: string): void {
  if (!route.value) return;
  openPlaceNavigation(`${name} ${route.value.city}`, route.value.city);
}

function navigateFood(food: GraphFood): void {
  if (!route.value) return;
  openPlaceNavigation(
    `${foodDisplayName(food)} ${route.value.city}`,
    route.value.city,
  );
}

function goExplore(): void {
  uni.reLaunch({ url: '/pages/explore/index' });
}
</script>

<template>
  <view class="page-shell detail-page">
    <AppBar title="路线" back>
      <template #actions>
        <button
          class="favorite-button focus-ring"
          :class="{ active: favorite }"
          :aria-label="favorite ? '取消收藏' : '收藏路线'"
          @click="toggleFavorite"
        >
          <AppIcon name="bookmark" :size="20" />
        </button>
      </template>
    </AppBar>

    <view v-if="route" class="page-pad detail-body">
      <view class="detail-head">
        <view v-if="route.day" class="day-badge">
          <text>Day {{ route.day }}</text>
        </view>
        <text class="detail-title">{{ title }}</text>
        <button
          v-if="route.articleTitle && hasXhsArticleLink(route.articleUrl, route.articleId)"
          class="detail-source-button focus-ring"
          @click="openSource"
        >
          <text class="detail-source">{{ displaySourceTitle(route.articleTitle) }}</text>
          <AppIcon name="external-link" :size="14" />
        </button>
        <text v-else-if="route.articleTitle" class="detail-source">
          {{ displaySourceTitle(route.articleTitle) }}
        </text>
      </view>

      <view class="stops">
        <view v-for="stop in stops" :key="stop.id" class="stop">
          <view class="stop-rail">
            <view class="stop-dot" />
            <view v-if="stop.order < stops.length" class="stop-line" />
          </view>
          <view class="stop-body">
            <view class="stop-title-row">
              <text class="stop-name">{{ stop.name }}</text>
              <text v-if="stop.arrive" class="stop-time">{{ stop.arrive }}</text>
            </view>
            <text v-if="stop.transit" class="stop-transit">{{ transitLabel(stop.transit) }}</text>
            <text v-for="(highlight, index) in stop.highlights" :key="index" class="stop-highlight">{{ highlight }}</text>
            <view v-if="stop.foodsHere.length" class="here-foods">
              <text class="here-label">这一带吃</text>
              <text
                v-for="food in stop.foodsHere"
                :key="`${food.name}-${food.branch ?? ''}`"
                class="here-food"
              >
                {{ foodDisplayName(food) }}
              </text>
            </view>
            <view class="stop-actions">
              <button class="stop-nav focus-ring" @click="navigateStop(stop.name)">
                <AppIcon name="navigation" :size="13" />
                <text>导航</text>
              </button>
            </view>
          </view>
        </view>
      </view>

      <view v-if="foods.length" class="foods-section">
        <view class="foods-head">
          <AppIcon name="utensils-crossed" :size="15" />
          <text>吃什么</text>
        </view>
        <view v-for="food in foods" :key="food.id" class="food-item">
          <view class="food-title-row">
            <text class="food-name">{{ foodDisplayName(food) }}</text>
            <text v-if="foodHeatById.get(food.id)" class="food-heat">
              热度 {{ foodHeatById.get(food.id) }}
            </text>
          </view>
          <text class="food-reason">{{ food.reason }}</text>
          <text v-if="food.recNote" class="food-note">{{ food.recNote }}</text>
          <view class="food-actions">
            <button class="stop-nav focus-ring" @click="navigateFood(food)">
              <AppIcon name="navigation" :size="13" />
              <text>导航</text>
            </button>
          </view>
        </view>
      </view>

      <text v-if="note" class="route-note">{{ note }}</text>
      <text v-if="unresolvedCount" class="route-note">原文有 {{ unresolvedCount }} 个被遮挡、未入库的站点</text>
    </view>

    <view v-else class="page-pad">
      <StateView
        kind="empty"
        title="路线不存在"
        description="回到探索页重新选择"
        action-label="回到探索"
        @action="goExplore"
      />
    </view>
  </view>
</template>

<style scoped>
.detail-page {
  min-height: 100vh;
  padding-bottom: calc(var(--space-10) + env(safe-area-inset-bottom));
}

.favorite-button {
  width: 48px;
  height: 48px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--radius-pill);
  color: var(--text-2);
  background: var(--surface-2);
}

.favorite-button.active {
  color: #fff;
  background: var(--primary);
}

.detail-head {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
  margin-top: var(--space-2);
  margin-bottom: var(--space-5);
}

.day-badge {
  padding: 2px var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--primary);
  color: #fff;
  font-size: var(--text-micro);
  font-weight: 700;
  line-height: 20px;
}

.detail-title {
  color: var(--text-1);
  font-size: var(--text-title);
  font-weight: 600;
  line-height: var(--leading-title);
}

.detail-source {
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}

.detail-source-button .detail-source {
  color: inherit;
}

.detail-source-button {
  min-height: 48px;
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
  display: flex;
  flex-direction: column;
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
  width: 9px;
  height: 9px;
  margin-top: 7px;
  border-radius: var(--radius-pill);
  background: var(--primary);
  flex: none;
}

.stop-line {
  flex: 1;
  width: 1px;
  min-height: 20px;
  margin-top: var(--space-1);
  background: var(--border);
}

.stop-body {
  flex: 1;
  min-width: 0;
  padding-bottom: var(--space-4);
}

.stop-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
}

.stop-name {
  font-size: var(--text-headline);
  font-weight: 600;
  line-height: var(--leading-headline);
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

.here-foods {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.here-label {
  color: var(--text-3);
  font-size: var(--text-micro);
}

.here-food {
  padding: 2px var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--accent-weak);
  color: var(--accent);
  font-size: var(--text-micro);
  line-height: 22px;
}

.stop-actions,
.food-actions {
  margin-top: var(--space-2);
}

.stop-nav {
  min-height: 48px;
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

.foods-section {
  margin-top: var(--space-2);
  padding-top: var(--space-4);
  border-top: 1px solid var(--border);
}

.foods-head {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  margin-bottom: var(--space-2);
  color: var(--accent);
  font-size: var(--text-caption);
  font-weight: 600;
}

.food-item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-2) 0;
  border-bottom: 1px solid var(--border);
}

.food-item:last-child {
  border-bottom: none;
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
  font-size: var(--text-body);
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
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}

.food-note {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}

.route-note {
  display: block;
  margin-top: var(--space-4);
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
</style>
