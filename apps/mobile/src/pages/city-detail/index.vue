<script setup lang="ts">
import { computed, ref } from 'vue';
import { onLoad } from '@dcloudio/uni-app';
import { getCityByAdminCode } from '@lvyou/core';
import AppBar from '../../components/AppBar.vue';
import AppIcon from '../../components/AppIcon.vue';
import AppSheet from '../../components/AppSheet.vue';
import FoodCard from '../../components/FoodCard.vue';
import SpotCard from '../../components/SpotCard.vue';
import StateView from '../../components/StateView.vue';
import type { FoodCard as FoodCardData, SpotCard as SpotCardData } from '../../data/selectors';
import { sourceLabel } from '../../data/selectors';
import { useTravelStore } from '../../stores/travel';
import { addDaysIso, formatDateCn, formatDateRange, formatDateTime, todayIso } from '../../utils/date';

type CityTab = 'trips' | 'spots' | 'foods';

const store = useTravelStore();
const adminCode = ref('500000');
const activeTab = ref<CityTab>('trips');
const selectedSpot = ref<SpotCardData | null>(null);
const selectedFood = ref<FoodCardData | null>(null);

onLoad((options) => {
  const code = options?.adminCode;
  if (typeof code === 'string' && getCityByAdminCode(code)) {
    adminCode.value = code;
  }
  const tab = options?.tab;
  if (tab === 'trips' || tab === 'spots' || tab === 'foods') {
    activeTab.value = tab;
  }
});

const city = computed(() => getCityByAdminCode(adminCode.value));
const trips = computed(() => store.cityTrips(adminCode.value));
const spots = computed(() => store.citySpots(adminCode.value));
const foods = computed(() => store.cityFoods(adminCode.value));
const lit = computed(() => trips.value.some((trip) => trip.pack.trip.status === 'completed'));
const firstLit = computed(() => store.firstLitAt[adminCode.value]);

const sourceGallery = computed(() => {
  const result: Array<{ key: string; url: string; label: string; sourceId: string }> = [];
  for (const trip of trips.value) {
    for (const source of trip.pack.sources) {
      for (const path of source.files) {
        const url = store.imageUrl(trip.pack.trip.id, path);
        if (!url) continue;
        result.push({
          key: `${trip.pack.trip.id}:${source.id}:${path}`,
          url,
          label: source.author ?? sourceLabel(trip.pack, source.id),
          sourceId: source.id,
        });
      }
    }
  }
  return result;
});

const selectedFullSource = computed(() => {
  const target = selectedSpot.value ?? selectedFood.value;
  if (!target) return null;
  const trip = store.trips.find((item) => item.pack.trip.id === target.tripId);
  const sourceId = selectedSpot.value ? selectedSpot.value.poi.sourceId : selectedFood.value?.food.sourceId;
  const source = sourceId ? trip?.pack.sources.find((item) => item.id === sourceId) : undefined;
  return { trip, source };
});

function statusLabel(status: string): string {
  return status === 'completed' ? '已完成' : status === 'ongoing' ? '进行中' : '计划中';
}

function statusClass(status: string): string {
  return status === 'completed' ? 'done' : status === 'ongoing' ? 'active' : 'planned';
}

function spotUrl(card: SpotCardData): string {
  return card.poi.photo ? store.imageUrl(card.tripId, card.poi.photo) : '';
}

function foodUrl(card: FoodCardData): string {
  return card.food.photo ? store.imageUrl(card.tripId, card.food.photo) : '';
}

function openTrip(tripId: string): void {
  store.setCurrentTrip(tripId);
  uni.reLaunch({ url: '/pages/trips/index' });
}

function openMapFor(tripId: string): void {
  store.setCurrentTrip(tripId);
  uni.reLaunch({ url: '/pages/map/index' });
}

function openFoodFor(tripId: string): void {
  store.setCurrentTrip(tripId);
  uni.reLaunch({ url: '/pages/food/index' });
}

function createTrip(): void {
  const startDate = todayIso();
  const tripId = store.createTrip(adminCode.value, {
    title: `${city.value?.name ?? ''}旅行`,
    startDate,
    endDate: addDaysIso(startDate, 2),
  });
  if (!tripId) {
    uni.showToast({ title: '新建行程失败', icon: 'none' });
    return;
  }
  uni.showToast({ title: '已创建行程', icon: 'none' });
  uni.reLaunch({ url: '/pages/trips/index' });
}

function goImport(): void {
  uni.navigateTo({ url: '/pages/settings/index?section=import' });
}

function openSourceImage(index: number): void {
  const item = sourceGallery.value[index];
  if (!item) return;
  selectedSpot.value = null;
  selectedFood.value = null;
  uni.previewImage({ urls: sourceGallery.value.map((entry) => entry.url), current: item.url });
}

function goHome(): void {
  uni.reLaunch({ url: '/pages/footprints/index' });
}
</script>

<template>
  <view class="page-shell">
    <view class="mobile-frame city-page">
      <AppBar :title="city?.name ?? '城市'" :subtitle="city?.fullName ?? '城市不存在'" back />

      <view v-if="city" class="page-pad page-stack">
        <view class="city-hero card">
          <view class="hero-top">
            <view class="hero-icon">
              <AppIcon :name="lit ? 'flame' : 'building-2'" :size="28" />
            </view>
            <view class="hero-status">
              <view class="state-chip" :class="{ lit }">
                <AppIcon :name="lit ? 'sun' : 'circle-dashed'" :size="14" />
                <text>{{ lit ? '已点亮' : '未点亮' }}</text>
              </view>
              <text v-if="firstLit" class="assistive">首次点亮 {{ formatDateTime(firstLit) }}</text>
            </view>
          </view>
          <text class="city-name">{{ city.name }}</text>
          <text class="city-full">{{ city.fullName }} · {{ city.province }}</text>
          <view class="city-stats">
            <view class="city-stat"><text class="city-stat-value tabular">{{ trips.length }}</text><text>行程</text></view>
            <view class="city-stat"><text class="city-stat-value tabular">{{ spots.length }}</text><text>景点</text></view>
            <view class="city-stat"><text class="city-stat-value tabular">{{ foods.length }}</text><text>美食</text></view>
          </view>
          <view class="hero-buttons">
            <button class="primary-button focus-ring" @click="createTrip">
              <AppIcon name="plus" :size="17" />
              <text>新建行程</text>
            </button>
            <button class="secondary-button focus-ring" @click="goImport">
              <AppIcon name="upload" :size="16" />
              <text>导入 Trip Pack</text>
            </button>
          </view>
        </view>

        <view class="segmented" role="tablist" aria-label="城市内容">
          <button class="segment focus-ring" :class="{ active: activeTab === 'trips' }" @click="activeTab = 'trips'">
            行程 <text class="segment-count tabular">{{ trips.length }}</text>
          </button>
          <button class="segment focus-ring" :class="{ active: activeTab === 'spots' }" @click="activeTab = 'spots'">
            景点 <text class="segment-count tabular">{{ spots.length }}</text>
          </button>
          <button class="segment focus-ring" :class="{ active: activeTab === 'foods' }" @click="activeTab = 'foods'">
            美食 <text class="segment-count tabular">{{ foods.length }}</text>
          </button>
        </view>

        <template v-if="activeTab === 'trips'">
          <view v-if="sourceGallery.length > 0" class="source-strip">
            <view class="strip-head">
              <view class="strip-title"><AppIcon name="link" :size="16" /><text>小红书灵感来源</text></view>
              <text class="assistive">仅作个人行程留档</text>
            </view>
            <view class="source-scroll">
              <button
                v-for="(item, index) in sourceGallery"
                :key="item.key"
                class="source-thumb focus-ring"
                :aria-label="`查看来源图片 ${index + 1}`"
                @click="openSourceImage(index)"
              >
                <image class="source-image" :src="item.url" mode="aspectFill" :alt="item.label" />
                <text class="source-caption">{{ item.label }}</text>
              </button>
            </view>
          </view>

          <view v-if="trips.length > 0" class="trip-list">
            <button
              v-for="trip in trips"
              :key="trip.pack.trip.id"
              class="trip-row card focus-ring"
              :aria-label="`打开 ${trip.pack.trip.title}`"
              @click="openTrip(trip.pack.trip.id)"
            >
              <view class="trip-color" :class="statusClass(trip.pack.trip.status)" />
              <view class="trip-main">
                <view class="trip-title-row">
                  <text class="trip-title">{{ trip.pack.trip.title }}</text>
                  <view class="trip-status" :class="statusClass(trip.pack.trip.status)">
                    {{ statusLabel(trip.pack.trip.status) }}
                  </view>
                </view>
                <text class="trip-date tabular">
                  {{ formatDateRange(trip.pack.trip.startDate, trip.pack.trip.endDate) }}
                </text>
                <text class="trip-meta tabular">
                  {{ trip.pack.days.length }} 天路书 · {{ trip.pack.pois.length }} 个地点 · 修订 {{ trip.pack.revision }}
                </text>
              </view>
              <AppIcon name="chevron-right" :size="18" />
            </button>
          </view>
          <view v-else class="empty-card card">
            <StateView
              kind="empty"
              title="这座城市还没有行程"
              description="新建一段计划，或导入一份 Trip Pack，把攻略变成一起出发的路书。"
              action-label="新建行程"
              @action="createTrip"
            />
          </view>
        </template>

        <template v-else-if="activeTab === 'spots'">
          <view v-if="spots.length > 0" class="masonry">
            <view v-for="card in spots" :key="card.poi.id" class="masonry-item">
              <SpotCard
                :name="card.poi.name"
                :district="card.poi.district"
                :tags="card.poi.tags"
                :source-label="card.sourceLabel"
                :trip-count="card.tripCount"
                :photo-url="spotUrl(card)"
                @open="selectedSpot = card"
              />
            </view>
          </view>
          <view v-else class="empty-card card">
            <StateView kind="empty" title="还没有景点卡片" description="导入含该城市的 Trip Pack 后，景点会按双列卡片自动汇总。" action-label="导入 Trip Pack" @action="goImport" />
          </view>
        </template>

        <template v-else>
          <view v-if="foods.length > 0" class="masonry">
            <view v-for="card in foods" :key="`${card.tripId}:${card.food.name}`" class="masonry-item">
              <FoodCard
                :name="card.food.name"
                :dishes="card.food.dishes"
                :price="card.food.price"
                :review="card.food.review"
                :source-label="card.sourceLabel"
                :trip-count="card.tripCount"
                :photo-url="foodUrl(card)"
                @open="selectedFood = card"
              />
            </view>
          </view>
          <view v-else class="empty-card card">
            <StateView kind="empty" title="还没有美食卡片" description="导入含该城市内容的 Trip Pack 后，店铺与推荐菜会自动汇总。" action-label="导入 Trip Pack" @action="goImport" />
          </view>
        </template>

        <view class="attribution">
          <AppIcon name="info" :size="12" />
          <text>内容来自本机导入的 Trip Pack；小红书来源仅作个人行程整理。</text>
        </view>
      </view>
      <view v-else class="page-pad">
        <StateView kind="error" title="城市不存在" description="行政区划代码不在内置城市字典中。" action-label="返回足迹" @action="goHome" />
      </view>
    </view>

    <AppSheet
      :open="selectedSpot !== null"
      :title="selectedSpot?.poi.name ?? ''"
      :subtitle="selectedSpot?.poi.district ? `${selectedSpot.poi.district} · ${selectedSpot.sourceLabel}` : selectedSpot?.sourceLabel"
      @close="selectedSpot = null"
    >
      <template v-if="selectedSpot">
        <view class="detail-tags">
          <text v-for="tag in selectedSpot.poi.tags" :key="tag" class="detail-tag">{{ tag }}</text>
        </view>
        <text v-if="selectedSpot.poi.intro" class="detail-text">{{ selectedSpot.poi.intro }}</text>
        <view v-if="selectedSpot.poi.tips" class="detail-note">
          <AppIcon name="info" :size="16" />
          <text>{{ selectedSpot.poi.tips }}</text>
        </view>
        <view class="detail-grid">
          <view v-if="selectedSpot.poi.ticket" class="detail-cell">
            <AppIcon name="ticket" :size="16" />
            <view><text class="detail-label">门票</text><text class="detail-value">{{ selectedSpot.poi.ticket }}</text></view>
          </view>
          <view v-if="selectedSpot.poi.hours" class="detail-cell">
            <AppIcon name="clock" :size="16" />
            <view><text class="detail-label">时间</text><text class="detail-value">{{ selectedSpot.poi.hours }}</text></view>
          </view>
        </view>
        <text v-if="selectedFullSource?.source" class="detail-source">
          来源：{{ selectedFullSource.source.ref }}
        </text>
        <view class="sheet-actions">
          <button class="primary-button focus-ring" @click="openMapFor(selectedSpot.tripId)">
            <AppIcon name="map" :size="17" />
            <text>在行程地图查看</text>
          </button>
          <button class="secondary-button focus-ring" @click="openTrip(selectedSpot.tripId)">
            <text>打开所在行程</text>
          </button>
        </view>
      </template>
    </AppSheet>

    <AppSheet
      :open="selectedFood !== null"
      :title="selectedFood?.food.name ?? ''"
      :subtitle="selectedFood?.sourceLabel"
      @close="selectedFood = null"
    >
      <template v-if="selectedFood">
        <view class="food-detail-top">
          <view v-if="selectedFood.food.price" class="food-price tabular">{{ selectedFood.food.price }}</view>
          <text v-for="dish in selectedFood.food.dishes" :key="dish" class="detail-tag">{{ dish }}</text>
        </view>
        <text v-if="selectedFood.food.review" class="detail-text">{{ selectedFood.food.review }}</text>
        <text v-if="selectedFullSource?.source" class="detail-source">
          来源：{{ selectedFullSource.source.ref }}
        </text>
        <view class="sheet-actions">
          <button class="primary-button focus-ring" @click="openFoodFor(selectedFood.tripId)">
            <AppIcon name="utensils-crossed" :size="17" />
            <text>打开美食页</text>
          </button>
          <button class="secondary-button focus-ring" @click="openTrip(selectedFood.tripId)">
            <text>打开所在行程</text>
          </button>
        </view>
      </template>
    </AppSheet>
  </view>
</template>

<style scoped>
.city-page {
  padding-bottom: var(--space-8);
}
.page-stack {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding-top: var(--space-2);
}
.city-hero {
  padding: var(--space-5);
  background:
    radial-gradient(circle at 100% 0%, var(--primary-weak), transparent 48%),
    var(--surface);
}
.hero-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
}
.hero-icon {
  width: 56px;
  height: 56px;
  border-radius: var(--radius-lg);
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--surface);
  border: 1px solid var(--border);
  color: var(--primary);
}
.hero-status {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}
.state-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.state-chip.lit {
  background: var(--accent-weak);
  color: var(--accent);
}
.city-name {
  display: block;
  margin-top: var(--space-4);
  font-size: var(--text-display);
  line-height: var(--leading-display);
  font-weight: 600;
}
.city-full {
  display: block;
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  margin-top: 2px;
}
.city-stats {
  display: flex;
  gap: var(--space-6);
  margin-top: var(--space-4);
}
.city-stat {
  display: flex;
  flex-direction: column;
  gap: 1px;
  color: var(--text-2);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.city-stat-value {
  color: var(--text-1);
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
}
.hero-buttons,
.sheet-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: var(--space-4);
}
.primary-button {
  min-height: 48px;
  padding: 0 var(--space-4);
  border-radius: var(--radius-pill);
  background: var(--primary);
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: var(--text-caption);
  font-weight: 600;
}
.primary-button:active { background: var(--primary-pressed); }
.secondary-button {
  min-height: 48px;
  padding: 0 var(--space-4);
  border-radius: var(--radius-pill);
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-1);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: var(--text-caption);
  font-weight: 500;
}
.segmented {
  display: flex;
  padding: 4px;
  border-radius: var(--radius-lg);
  background: var(--surface-2);
  gap: 4px;
}
.segment {
  flex: 1;
  min-height: 44px;
  border-radius: var(--radius-md);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  color: var(--text-2);
  font-size: var(--text-caption);
  font-weight: 500;
  transition: all var(--dur-base) var(--ease);
}
.segment.active {
  color: var(--primary);
  background: var(--surface);
  box-shadow: var(--shadow-soft);
  font-weight: 600;
}
.segment-count {
  font-size: var(--text-micro);
  color: var(--text-3);
}
.source-strip {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.strip-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
}
.strip-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--text-caption);
  font-weight: 600;
}
.source-scroll {
  display: flex;
  gap: var(--space-2);
  overflow-x: auto;
  padding-bottom: 2px;
}
.source-thumb {
  flex: 0 0 104px;
  width: 104px;
  padding: 0;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.source-image {
  width: 104px;
  height: 132px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  background: var(--surface-2);
}
.source-caption {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.trip-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.trip-row {
  width: 100%;
  min-height: 96px;
  padding: var(--space-3);
  display: flex;
  align-items: center;
  gap: var(--space-3);
  text-align: left;
  color: var(--text-1);
}
.trip-row:active { background: var(--surface-2); }
.trip-color {
  flex: none;
  width: 4px;
  align-self: stretch;
  border-radius: var(--radius-pill);
  background: var(--warning);
}
.trip-color.done { background: var(--accent); }
.trip-color.active { background: var(--primary); }
.trip-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.trip-title-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-2);
}
.trip-title {
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
}
.trip-status {
  flex: none;
  padding: 2px 8px;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--warning) 14%, var(--surface));
  color: var(--warning);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.trip-status.done { background: var(--accent-weak); color: var(--accent); }
.trip-status.active { background: var(--primary-weak); color: var(--primary); }
.trip-date { color: var(--text-2); font-size: var(--text-caption); line-height: var(--leading-caption); }
.trip-meta { color: var(--text-3); font-size: var(--text-micro); line-height: var(--leading-micro); }
.empty-card { overflow: hidden; }
.masonry {
  column-count: 2;
  column-gap: var(--space-3);
}
.masonry-item {
  break-inside: avoid;
  margin-bottom: var(--space-3);
  display: inline-block;
  width: 100%;
}
.attribution {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  padding: var(--space-2) var(--space-1) 0;
}
.detail-tags,
.food-detail-top {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}
.detail-tag {
  padding: 4px 9px;
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.detail-text {
  color: var(--text-1);
  font-size: var(--text-body);
  line-height: var(--leading-body);
}
.detail-note {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-3);
  border-radius: var(--radius-md);
  background: var(--surface-2);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.detail-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
}
.detail-cell {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  color: var(--text-2);
}
.detail-label { display: block; color: var(--text-3); font-size: var(--text-micro); line-height: var(--leading-micro); }
.detail-value { display: block; color: var(--text-1); font-size: var(--text-caption); line-height: var(--leading-caption); }
.detail-source {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: 1.6;
  word-break: break-all;
}
.food-price {
  padding: 4px 10px;
  border-radius: var(--radius-pill);
  background: var(--primary-weak);
  color: var(--primary);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  font-weight: 600;
}
</style>
