<script setup lang="ts">
import { computed, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import AppBar from '../../components/AppBar.vue';
import AppIcon from '../../components/AppIcon.vue';
import AppTabBar from '../../components/AppTabBar.vue';
import StateView from '../../components/StateView.vue';
import {
  GRAPH_PREFERENCES,
  baseAreasForCity,
  cities,
  displaySourceTitle,
  foodDisplayName,
  popularRoutes,
  routeDisplayName,
  searchGraphRoutes,
  transitLabel,
} from '../../services/graph-search';
import type { GraphDayPlan, GraphRoute, GraphSearchResult } from '../../services/graph-search';
import { loadGuideConfig } from '../../services/guide-gateway';
import { syncGraphSnapshot } from '../../services/graph-agent';

const cityList = computed(() => cities());
const city = ref(cityList.value[0]?.name ?? '');
const keyword = ref('');
const days = ref(3);
const dayOptions = [2, 3, 4, 5];
const preferences = ref<string[]>(['food']);
const base = ref<string | null>(null);
const results = ref<GraphSearchResult | null>(null);
const searched = ref(false);

const cityBaseAreas = computed(() => baseAreasForCity(city.value));
const plan = computed<GraphDayPlan[]>(() => results.value?.plan ?? []);
const showResults = computed(() => searched.value && plan.value.length > 0);
const showEmpty = computed(() => searched.value && plan.value.length === 0);
const popular = computed<GraphRoute[]>(() => popularRoutes(city.value).slice(0, 6));

function runSearch(): void {
  results.value = searchGraphRoutes({
    city: city.value,
    days: days.value,
    keyword: keyword.value,
    preferences: preferences.value,
    base: base.value,
  });
  searched.value = true;
}

function refreshIfSearched(): void {
  if (searched.value) runSearch();
}

function togglePreference(key: string): void {
  const index = preferences.value.indexOf(key);
  if (index >= 0) preferences.value.splice(index, 1);
  else preferences.value.push(key);
  refreshIfSearched();
}

function setDays(value: number): void {
  days.value = value;
  refreshIfSearched();
}

function selectBase(name: string | null): void {
  base.value = name;
  refreshIfSearched();
}

function selectCity(name: string): void {
  if (city.value === name) return;
  city.value = name;
  base.value = null;
  results.value = null;
  searched.value = false;
}

function clearSearch(): void {
  keyword.value = '';
  results.value = null;
  searched.value = false;
}

function openAgent(): void {
  uni.reLaunch({ url: '/pages/agent/index' });
}

function openRoute(routeId: string): void {
  uni.navigateTo({ url: `/pages/route-detail/index?routeId=${encodeURIComponent(routeId)}` });
}

function stopsPreview(route: GraphRoute): string {
  return route.stops.map((stop) => stop.name).join(' → ');
}

function foodsPreview(route: GraphRoute): string {
  return route.foods
    .slice(0, 2)
    .map((food) => food.name)
    .join(' · ');
}

async function syncSnapshot(): Promise<void> {
  const config = loadGuideConfig();
  if (!config.token.trim()) return;
  try {
    await syncGraphSnapshot(config);
    if (!cityList.value.some((item) => item.name === city.value)) {
      city.value = cityList.value[0]?.name ?? '';
      base.value = null;
      results.value = null;
      searched.value = false;
    } else if (searched.value) {
      runSearch();
    }
  } catch (error) {
    // 离线或网关不可用时继续使用随包快照，探索页不受影响。
    console.warn('[lvyou] 同步路线库快照失败，继续使用本机快照', error);
  }
}

onShow(() => {
  void syncSnapshot();
});
</script>

<template>
  <view class="page-shell mobile-frame explore">
    <AppBar title="探索">
      <template #actions>
        <button class="feed-btn focus-ring" @click="openAgent">
          <AppIcon name="message-circle" :size="16" />
          <text>助手</text>
        </button>
      </template>
    </AppBar>

    <view class="page-pad">
      <view class="search-box">
        <AppIcon name="search" :size="20" />
        <input
          v-model="keyword"
          class="search-input"
          placeholder="搜索景点、美食、路线"
          confirm-type="search"
          @confirm="runSearch"
        />
        <button v-if="keyword" class="clear-btn focus-ring" aria-label="清空搜索" @click="clearSearch">
          <AppIcon name="x" :size="18" />
        </button>
        <button class="search-btn focus-ring" @click="runSearch">搜路线</button>
      </view>

      <template v-if="cityList.length">
        <view class="filter-row">
          <text class="filter-label">城市</text>
          <scroll-view scroll-x class="chip-scroll" :show-scrollbar="false">
            <view class="chip-row">
              <button
                v-for="item in cityList"
                :key="item.name"
                class="chip focus-ring"
                :class="{ active: city === item.name }"
                @click="selectCity(item.name)"
              >
                {{ item.name }}
              </button>
            </view>
          </scroll-view>
        </view>

        <view class="filter-row">
          <text class="filter-label">天数</text>
          <scroll-view scroll-x class="chip-scroll" :show-scrollbar="false">
            <view class="chip-row">
              <button
                v-for="value in dayOptions"
                :key="value"
                class="chip focus-ring"
                :class="{ active: days === value }"
                @click="setDays(value)"
              >
                {{ value }}天
              </button>
            </view>
          </scroll-view>
        </view>

        <view class="filter-row">
          <text class="filter-label">偏好</text>
          <scroll-view scroll-x class="chip-scroll" :show-scrollbar="false">
            <view class="chip-row">
              <button
                v-for="item in GRAPH_PREFERENCES"
                :key="item.key"
                class="chip focus-ring"
                :class="{ active: preferences.includes(item.key) }"
                @click="togglePreference(item.key)"
              >
                {{ item.label }}
              </button>
            </view>
          </scroll-view>
        </view>

        <view v-if="cityBaseAreas.length" class="filter-row">
          <text class="filter-label">住宿</text>
          <scroll-view scroll-x class="chip-scroll" :show-scrollbar="false">
            <view class="chip-row">
              <button class="chip focus-ring" :class="{ active: base === null }" @click="selectBase(null)">不限</button>
              <button
                v-for="item in cityBaseAreas"
                :key="item.name"
                class="chip focus-ring"
                :class="{ active: base === item.name }"
                @click="selectBase(item.name)"
              >
                {{ item.name }}
              </button>
            </view>
          </scroll-view>
        </view>
      </template>

      <template v-if="showResults">
        <view class="section-head">
          <text class="section-title">路线方案</text>
        </view>
        <view v-for="dayPlan in plan" :key="dayPlan.route.id" class="day-card">
          <view class="day-head">
            <view class="day-badge">
              <text>Day {{ dayPlan.day }}</text>
            </view>
            <view class="day-head-text">
              <text class="day-route-name">{{ routeDisplayName(dayPlan.route.name) }}</text>
              <text class="day-source">{{ displaySourceTitle(dayPlan.route.articleTitle) }}</text>
            </view>
            <button class="chevron-btn focus-ring" aria-label="路线详情" @click="openRoute(dayPlan.route.id)">
              <AppIcon name="chevron-right" :size="20" />
            </button>
          </view>

          <view class="stops">
            <view v-for="stop in dayPlan.route.stops" :key="stop.id" class="stop">
              <view class="stop-rail">
                <view class="stop-dot" />
                <view v-if="stop.order < dayPlan.route.stops.length" class="stop-line" />
              </view>
              <view class="stop-body">
                <view class="stop-title-row">
                  <text class="stop-name">{{ stop.name }}</text>
                  <text v-if="stop.arrive" class="stop-time">{{ stop.arrive }}</text>
                </view>
                <text v-if="stop.transit" class="stop-transit">{{ transitLabel(stop.transit) }}</text>
                <text v-if="stop.highlights.length" class="stop-highlight">{{ stop.highlights[0] }}</text>
              </view>
            </view>
          </view>

          <view v-if="dayPlan.foods.length" class="foods">
            <view class="foods-head">
              <AppIcon name="utensils-crossed" :size="15" />
              <text>吃什么</text>
            </view>
            <view v-for="food in dayPlan.foods" :key="food.id" class="food-row">
              <text class="food-name">{{ foodDisplayName(food) }}</text>
              <text v-if="food.recNote" class="food-reason">{{ food.recNote }}</text>
            </view>
          </view>

          <text v-if="dayPlan.route.note" class="day-note">{{ dayPlan.route.note }}</text>
        </view>
      </template>

      <StateView
        v-else-if="showEmpty"
        kind="empty"
        title="没有匹配的路线"
        description="换一个关键词，或清空条件再搜"
        action-label="清空条件"
        @action="clearSearch"
      />

      <StateView
        v-else-if="!cityList.length"
        kind="empty"
        title="路线库还是空的"
        description="投喂一篇攻略，路线会慢慢长出来"
        action-label="投喂攻略"
        @action="openAgent"
      />

      <template v-else>
        <view class="section-head">
          <text class="section-title">热门路线</text>
        </view>
        <view v-for="route in popular" :key="route.id" class="route-card" @click="openRoute(route.id)">
          <view class="route-card-head">
            <text class="route-card-day">Day{{ route.day ?? '' }}</text>
            <text class="route-card-name">{{ routeDisplayName(route.name) }}</text>
            <AppIcon name="chevron-right" :size="18" />
          </view>
          <text class="route-card-stops">{{ stopsPreview(route) }}</text>
          <text v-if="route.foods.length" class="route-card-food">{{ foodsPreview(route) }}</text>
          <text class="route-card-source">{{ displaySourceTitle(route.articleTitle) }}</text>
        </view>
      </template>
    </view>

    <AppTabBar active="explore" />
  </view>
</template>

<style scoped>
.explore {
  min-height: 100vh;
}

.feed-btn {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-height: 40px;
  padding: 0 var(--space-3);
  border-radius: var(--radius-pill);
  background: var(--primary-weak);
  color: var(--primary);
  font-size: var(--text-caption);
  font-weight: 600;
}

.search-box {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 54px;
  padding: 0 var(--space-2) 0 var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  box-shadow: var(--shadow-soft);
  color: var(--text-3);
}

.search-input {
  flex: 1;
  min-width: 0;
  height: 48px;
  font-size: var(--text-body);
  color: var(--text-1);
}

.clear-btn {
  width: 36px;
  height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-3);
}

.search-btn {
  min-height: 40px;
  padding: 0 var(--space-4);
  border-radius: var(--radius-pill);
  background: var(--primary);
  color: #fff;
  font-size: var(--text-caption);
  font-weight: 600;
}

.filter-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin-top: var(--space-3);
}

.filter-label {
  flex: none;
  width: 34px;
  color: var(--text-3);
  font-size: var(--text-caption);
  font-weight: 500;
  line-height: var(--leading-caption);
}

.chip-scroll {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
}

.chip-row {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding: 1px 0;
}

.chip {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  background: var(--surface);
  color: var(--text-2);
  font-size: var(--text-caption);
}

.chip.active {
  border-color: var(--primary);
  background: var(--primary-weak);
  color: var(--primary);
  font-weight: 600;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: var(--space-6) 0 var(--space-3);
}

.section-title {
  font-size: var(--text-headline);
  font-weight: 600;
}

.day-card {
  margin-bottom: var(--space-3);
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

.chevron-btn {
  flex: none;
  width: 36px;
  height: 36px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-3);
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

.food-name {
  color: var(--text-1);
  font-size: var(--text-caption);
  font-weight: 600;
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

.route-card {
  margin-bottom: var(--space-3);
  padding: var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-soft);
}

.route-card-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.route-card-day {
  flex: none;
  padding: 2px var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--primary-weak);
  color: var(--primary);
  font-size: var(--text-micro);
  font-weight: 700;
}

.route-card-name {
  flex: 1;
  min-width: 0;
  color: var(--text-1);
  font-size: var(--text-body);
  font-weight: 600;
}

.route-card-stops {
  display: block;
  margin-top: var(--space-2);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}

.route-card-food {
  display: block;
  margin-top: var(--space-2);
  color: var(--accent);
  font-size: var(--text-caption);
}

.route-card-source {
  display: block;
  margin-top: var(--space-2);
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
</style>
