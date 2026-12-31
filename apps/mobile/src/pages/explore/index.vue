<script setup lang="ts">
import { computed, ref } from 'vue';
import { onReachBottom } from '@dcloudio/uni-app';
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
  foodsForCity,
  routesForListing,
  routeDisplayName,
  searchGraphRoutes,
  transitLabel,
} from '../../services/graph-search';
import type {
  GraphCityFood,
  GraphDayPlan,
  GraphFoodSort,
  GraphRoute,
  GraphRouteSort,
  GraphSearchResult,
} from '../../services/graph-search';
import {
  favoriteRouteIds,
  loadFavoriteRouteIds,
  toggleFavoriteRoute,
} from '../../services/favorites';
import { openPlaceNavigation } from '../../services/navigation';
import { hasXhsArticleLink, openXhsArticle } from '../../services/source-links';

type ExploreMode = 'routes' | 'foods';
const cityList = computed(() => cities());
const city = ref(cityList.value[0]?.name ?? '');
const keyword = ref('');
const mode = ref<ExploreMode>('routes');
const foodQuery = ref('');
const days = ref(3);
const dayOptions = [2, 3, 4, 5];
const preferences = ref<string[]>(['food']);
const base = ref<string | null>(null);
const results = ref<GraphSearchResult | null>(null);
const searched = ref(false);
const routeSort = ref<GraphRouteSort>('latest');
const foodSort = ref<GraphFoodSort>('latest');
const ROUTE_PAGE_SIZE = 6;
const FOOD_PAGE_SIZE = 8;
const visibleRouteCount = ref(ROUTE_PAGE_SIZE);
const visibleFoodCount = ref(FOOD_PAGE_SIZE);
loadFavoriteRouteIds();

const cityBaseAreas = computed(() => baseAreasForCity(city.value));
const plan = computed<GraphDayPlan[]>(() => results.value?.plan ?? []);
const showResults = computed(() => searched.value && plan.value.length > 0);
const showEmpty = computed(() => searched.value && plan.value.length === 0);
const allListedRoutes = computed<GraphRoute[]>(() => routesForListing(city.value, routeSort.value));
const listedRoutes = computed<GraphRoute[]>(() => allListedRoutes.value.slice(0, visibleRouteCount.value));
const allCityFoods = computed<GraphCityFood[]>(() =>
  foodsForCity(city.value, foodQuery.value, foodSort.value),
);
const cityFoods = computed<GraphCityFood[]>(() => allCityFoods.value.slice(0, visibleFoodCount.value));
const hasMoreRoutes = computed(() => listedRoutes.value.length < allListedRoutes.value.length);
const hasMoreFoods = computed(() => cityFoods.value.length < allCityFoods.value.length);
const searchPlaceholder = computed(() =>
  mode.value === 'foods' ? '搜索美食或区域' : '搜索景点、美食、路线',
);
const searchButtonText = computed(() => (mode.value === 'foods' ? '搜美食' : '搜路线'));

function runSearch(): void {
  if (mode.value === 'foods') {
    foodQuery.value = keyword.value.trim();
    resetFoods();
    return;
  }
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
  foodQuery.value = '';
  resetRoutes();
  resetFoods();
}

function clearSearch(): void {
  keyword.value = '';
  foodQuery.value = '';
  results.value = null;
  searched.value = false;
  resetRoutes();
  resetFoods();
}

function setMode(value: ExploreMode): void {
  if (mode.value === value) return;
  mode.value = value;
  resetRoutes();
  resetFoods();
  if (value === 'foods') foodQuery.value = keyword.value.trim();
}

function resetRoutes(): void {
  visibleRouteCount.value = ROUTE_PAGE_SIZE;
}

function resetFoods(): void {
  visibleFoodCount.value = FOOD_PAGE_SIZE;
}

function setRouteSort(value: GraphRouteSort): void {
  if (routeSort.value === value) return;
  routeSort.value = value;
  resetRoutes();
}

function setFoodSort(value: GraphFoodSort): void {
  if (foodSort.value === value) return;
  foodSort.value = value;
  resetFoods();
}

function loadMoreRoutes(): void {
  if (!hasMoreRoutes.value) return;
  visibleRouteCount.value += ROUTE_PAGE_SIZE;
}

function loadMoreFoods(): void {
  if (!hasMoreFoods.value) return;
  visibleFoodCount.value += FOOD_PAGE_SIZE;
}

onReachBottom(() => {
  if (mode.value === 'foods') {
    loadMoreFoods();
    return;
  }
  if (searched.value) return;
  loadMoreRoutes();
});

function foodSource(item: GraphCityFood): string {
  return displaySourceTitle(item.articleTitle || item.routeName);
}

function openAgent(): void {
  uni.reLaunch({ url: '/pages/agent/index' });
}

function openRoute(routeId: string): void {
  uni.navigateTo({ url: `/pages/route-detail/index?routeId=${encodeURIComponent(routeId)}` });
}

function isFavorite(routeId: string): boolean {
  return favoriteRouteIds.value.includes(routeId);
}

function toggleFavorite(routeId: string): void {
  try {
    const saved = toggleFavoriteRoute(routeId);
    uni.showToast({ title: saved ? '已收藏' : '已取消收藏', icon: 'none' });
  } catch (error) {
    uni.showToast({
      title: error instanceof Error ? error.message : '收藏失败',
      icon: 'none',
    });
  }
}

function openArticle(url: string | null | undefined, articleId?: string | null): void {
  openXhsArticle(url, articleId);
}

function navigateToFood(item: GraphCityFood): void {
  const area = item.food.areas[0] ?? '';
  const query = [foodDisplayName(item.food), area, city.value]
    .filter(Boolean)
    .join(' ');
  openPlaceNavigation(query, city.value);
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
          :placeholder="searchPlaceholder"
          confirm-type="search"
          @confirm="runSearch"
        />
        <button v-if="keyword" class="clear-btn focus-ring" aria-label="清空搜索" @click="clearSearch">
          <AppIcon name="x" :size="18" />
        </button>
        <button class="search-btn focus-ring" @click="runSearch">{{ searchButtonText }}</button>
      </view>

      <view class="mode-switch" role="tablist">
        <button
          class="mode-btn focus-ring"
          :class="{ active: mode === 'routes' }"
          @click="setMode('routes')"
        >
          路线
        </button>
        <button
          class="mode-btn focus-ring"
          :class="{ active: mode === 'foods' }"
          @click="setMode('foods')"
        >
          美食
        </button>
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

        <view v-if="mode === 'routes'" class="filter-row">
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

        <view v-if="mode === 'routes'" class="filter-row">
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

        <view v-if="mode === 'routes' && cityBaseAreas.length" class="filter-row">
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

      <template v-if="mode === 'routes'">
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
          <view class="route-card-actions">
            <button
              class="card-action focus-ring"
              :class="{ active: isFavorite(dayPlan.route.id) }"
              @click="toggleFavorite(dayPlan.route.id)"
            >
              <AppIcon name="bookmark" :size="15" />
              <text>{{ isFavorite(dayPlan.route.id) ? '已收藏' : '收藏' }}</text>
            </button>
            <button
              v-if="hasXhsArticleLink(dayPlan.route.articleUrl, dayPlan.route.articleId)"
              class="card-action focus-ring"
              @click="openArticle(dayPlan.route.articleUrl, dayPlan.route.articleId)"
            >
              <AppIcon name="external-link" :size="15" />
              <text>原文</text>
            </button>
          </view>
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
          <text class="section-title">{{ routeSort === 'latest' ? '最新路线' : '热门路线' }}</text>
          <view class="sort-switch" role="tablist" aria-label="路线排序">
            <button
              class="sort-btn focus-ring"
              :class="{ active: routeSort === 'latest' }"
              @click="setRouteSort('latest')"
            >
              最新
            </button>
            <button
              class="sort-btn focus-ring"
              :class="{ active: routeSort === 'hot' }"
              @click="setRouteSort('hot')"
            >
              热门
            </button>
          </view>
        </view>
        <view v-for="route in listedRoutes" :key="route.id" class="route-card" @click="openRoute(route.id)">
          <view class="route-card-head">
            <text class="route-card-day">Day{{ route.day ?? '' }}</text>
            <text class="route-card-name">{{ routeDisplayName(route.name) }}</text>
            <AppIcon name="chevron-right" :size="18" />
          </view>
          <text class="route-card-stops">{{ stopsPreview(route) }}</text>
          <text v-if="route.foods.length" class="route-card-food">{{ foodsPreview(route) }}</text>
          <text class="route-card-source">{{ displaySourceTitle(route.articleTitle) }}</text>
          <view class="route-card-actions" @click.stop>
            <button
              class="card-action focus-ring"
              :class="{ active: isFavorite(route.id) }"
              @click="toggleFavorite(route.id)"
            >
              <AppIcon name="bookmark" :size="15" />
              <text>{{ isFavorite(route.id) ? '已收藏' : '收藏' }}</text>
            </button>
            <button
              v-if="hasXhsArticleLink(route.articleUrl, route.articleId)"
              class="card-action focus-ring"
              @click="openArticle(route.articleUrl, route.articleId)"
            >
              <AppIcon name="external-link" :size="15" />
              <text>原文</text>
            </button>
          </view>
        </view>
        <button v-if="hasMoreRoutes" class="show-all-btn focus-ring" @click="loadMoreRoutes">
          <AppIcon name="chevron-down" :size="16" />
          <text>加载更多路线</text>
        </button>
      </template>
      </template>

      <template v-else>
        <view class="section-head">
          <text class="section-title">美食</text>
          <view class="sort-switch" role="tablist" aria-label="美食排序">
            <button
              class="sort-btn focus-ring"
              :class="{ active: foodSort === 'latest' }"
              @click="setFoodSort('latest')"
            >
              最新
            </button>
            <button
              class="sort-btn focus-ring"
              :class="{ active: foodSort === 'heat' }"
              @click="setFoodSort('heat')"
            >
              热度
            </button>
          </view>
        </view>
        <template v-if="cityFoods.length">
          <view class="food-list">
            <view
              v-for="item in cityFoods"
              :key="item.food.id || `${item.food.name}-${item.food.branch ?? ''}`"
              class="food-card"
              @click="openRoute(item.routeId)"
            >
            <view class="food-card-head">
              <view class="food-card-icon">
                <AppIcon name="utensils-crossed" :size="16" />
              </view>
              <text class="food-card-name">{{ foodDisplayName(item.food) }}</text>
              <text class="food-card-heat">热度 {{ item.mentions }}</text>
              <AppIcon name="chevron-right" :size="16" />
            </view>
            <text v-if="item.food.areas.length" class="food-card-area">
              {{ item.food.areas.join(' · ') }}
            </text>
            <text v-if="item.food.recNote" class="food-card-note">
              {{ item.food.recNote }}
            </text>
            <text class="food-card-source">{{ foodSource(item) }}</text>
            <view class="food-card-actions" @click.stop>
              <button class="card-action focus-ring" @click="navigateToFood(item)">
                <AppIcon name="navigation" :size="15" />
                <text>导航</text>
              </button>
              <button
                v-if="hasXhsArticleLink(item.articleUrl, item.articleId)"
                class="card-action focus-ring"
                @click="openArticle(item.articleUrl, item.articleId)"
              >
                <AppIcon name="external-link" :size="15" />
                <text>原文</text>
              </button>
            </view>
            </view>
          </view>
          <button v-if="hasMoreFoods" class="show-all-btn focus-ring" @click="loadMoreFoods">
            <AppIcon name="chevron-down" :size="16" />
            <text>加载更多美食</text>
          </button>
        </template>
        <StateView
          v-else
          kind="empty"
          title="没有匹配的美食"
          description="换一个关键词或城市试试"
          action-label="清空条件"
          @action="clearSearch"
        />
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

.mode-switch {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-top: var(--space-3);
  padding: 3px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
}

.mode-btn {
  min-height: 48px;
  padding: 0 var(--space-5);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--radius-pill);
  color: var(--text-2);
  background: transparent;
  font-size: var(--text-caption);
  font-weight: 600;
}

.mode-btn.active {
  color: var(--primary);
  background: var(--surface);
  box-shadow: var(--shadow-soft);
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

.sort-switch {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
}

.sort-btn {
  min-height: 44px;
  padding: 0 var(--space-4);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--radius-pill);
  color: var(--text-2);
  background: transparent;
  font-size: var(--text-caption);
  font-weight: 600;
}

.sort-btn.active {
  color: var(--primary);
  background: var(--surface);
  box-shadow: var(--shadow-soft);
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

.show-all-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-1);
  width: 100%;
  min-height: 48px;
  margin: var(--space-1) 0 var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  background: var(--surface);
  color: var(--primary);
  font-size: var(--text-caption);
  font-weight: 600;
}

.food-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.food-card {
  padding: var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-soft);
}

.food-card-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.food-card-icon {
  flex: none;
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-md);
  color: var(--accent);
  background: var(--accent-weak);
}

.food-card-name {
  flex: 1;
  min-width: 0;
  color: var(--text-1);
  font-size: var(--text-body);
  font-weight: 600;
}

.food-card-heat {
  flex: none;
  padding: 2px var(--space-2);
  border-radius: var(--radius-pill);
  color: var(--primary);
  background: var(--primary-weak);
  font-size: var(--text-micro);
  font-weight: 600;
  line-height: 20px;
}

.food-card-area {
  display: block;
  margin-top: var(--space-2);
  color: var(--accent);
  font-size: var(--text-caption);
  font-weight: 600;
}

.food-card-note {
  display: block;
  margin-top: var(--space-2);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}

.food-card-source {
  display: block;
  margin-top: var(--space-2);
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}

.route-card-actions,
.food-card-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
  margin-top: var(--space-2);
}

.card-action {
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

.card-action.active {
  color: var(--primary);
  background: var(--primary-weak);
}
</style>
