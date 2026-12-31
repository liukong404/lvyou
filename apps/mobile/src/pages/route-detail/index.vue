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
  routeDisplayName,
  transitLabel,
} from '../../services/graph-search';
import type { GraphRoute } from '../../services/graph-search';

const route = ref<GraphRoute | null>(null);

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

function goExplore(): void {
  uni.reLaunch({ url: '/pages/explore/index' });
}
</script>

<template>
  <view class="page-shell detail-page">
    <AppBar title="路线" back />

    <view v-if="route" class="page-pad detail-body">
      <view class="detail-head">
        <view v-if="route.day" class="day-badge">
          <text>Day {{ route.day }}</text>
        </view>
        <text class="detail-title">{{ title }}</text>
        <text v-if="route.articleTitle" class="detail-source">{{ displaySourceTitle(route.articleTitle) }}</text>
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
          </view>
        </view>
      </view>

      <view v-if="foods.length" class="foods-section">
        <view class="foods-head">
          <AppIcon name="utensils-crossed" :size="15" />
          <text>吃什么</text>
        </view>
        <view v-for="food in foods" :key="food.id" class="food-item">
          <text class="food-name">{{ foodDisplayName(food) }}</text>
          <text class="food-reason">{{ food.reason }}</text>
          <text v-if="food.recNote" class="food-note">{{ food.recNote }}</text>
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

.food-name {
  color: var(--text-1);
  font-size: var(--text-body);
  font-weight: 600;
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
