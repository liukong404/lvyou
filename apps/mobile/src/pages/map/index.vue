<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Poi } from '@lvyou/core';
import AppBar from '../../components/AppBar.vue';
import AppIcon from '../../components/AppIcon.vue';
import AppSheet from '../../components/AppSheet.vue';
import AppTabBar from '../../components/AppTabBar.vue';
import OnlineTripMap from '../../components/OnlineTripMap.vue';
import StateView from '../../components/StateView.vue';
import { AMAP_CONFIGURED } from '../../config/map';
import { useTravelStore } from '../../stores/travel';
import { openExternalNavigation } from '../../services/external-nav';

type FilterKey = 'all' | Poi['cat'];

const store = useTravelStore();
const filter = ref<FilterKey>('all');
const selectedPoi = ref<Poi | null>(null);

const filters: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'spot', label: '景点' },
  { key: 'food', label: '美食' },
  { key: 'transit', label: '交通' },
  { key: 'stay', label: '住宿' },
  { key: 'other', label: '其他' },
];

const pack = computed(() => store.currentPack);
const currentTrip = computed(() => store.currentTrip);
const filteredPois = computed(() => {
  const pois = pack.value?.pois ?? [];
  return filter.value === 'all' ? pois : pois.filter((poi) => poi.cat === filter.value);
});
function isPlaced(poi: Poi): boolean {
  return poi.geo !== 'unknown' && poi.lng != null && poi.lat != null;
}
const placedPins = computed(() =>
  filteredPois.value
    .filter(isPlaced)
    .map((poi) => ({ poi, lng: poi.lng as number, lat: poi.lat as number })),
);
const unplacedPois = computed(() => filteredPois.value.filter((poi) => !isPlaced(poi)));
const selectedSource = computed(() => {
  if (!pack.value || !selectedPoi.value) return '';
  return pack.value.sources.find((source) => source.id === selectedPoi.value?.sourceId)?.ref ?? '';
});
const dayOrder = computed(() => {
  const result: Record<string, { day: number; order: number }> = {};
  for (const day of pack.value?.days ?? []) {
    let order = 0;
    for (const item of day.items) {
      order += 1;
      if (!result[item.poiId]) result[item.poiId] = { day: day.index, order };
    }
  }
  return result;
});
const mapMarkers = computed(() =>
  placedPins.value.map(({ poi, lng, lat }) => {
    const slot = dayOrder.value[poi.id];
    return {
      id: poi.id,
      name: poi.name,
      cat: poi.cat,
      district: poi.district ?? '',
      lng,
      lat,
      label: slot ? String(slot.order) : '',
      day: slot?.day ?? 0,
    };
  }),
);
const mapRoutes = computed(() => {
  const placed = new Map(placedPins.value.map((pin) => [pin.poi.id, pin]));
  return (pack.value?.days ?? [])
    .map((day) => {
      const points: number[][] = [];
      for (const item of day.items) {
        const pin = placed.get(item.poiId);
        if (pin) points.push([pin.lng, pin.lat]);
      }
      return { day: day.index, points };
    })
    .filter((route) => route.points.length >= 2);
});
const mapCenter = computed<number[]>(() =>
  pack.value ? [pack.value.city.center[0], pack.value.city.center[1]] : [],
);
const mapConfigured = AMAP_CONFIGURED;
const mapError = ref('');
const mapReady = ref(false);
const mapVersion = ref(0);

function onMapReady(): void {
  mapError.value = '';
  mapReady.value = true;
}

function onMapError(message: string): void {
  mapError.value = message;
  mapReady.value = false;
}

function retryMap(): void {
  mapError.value = '';
  mapReady.value = false;
  mapVersion.value += 1;
}

function onMapSelect(id: string): void {
  const poi = filteredPois.value.find((item) => item.id === id);
  if (poi) selectedPoi.value = poi;
}

function categoryLabel(category: Poi['cat']): string {
  return category === 'spot'
    ? '景点'
    : category === 'food'
      ? '美食'
      : category === 'transit'
        ? '交通'
        : category === 'stay'
          ? '住宿'
          : '其他';
}

function categoryIcon(category: Poi['cat']) {
  return category === 'food'
    ? ('utensils-crossed' as const)
    : category === 'transit'
      ? ('train-front' as const)
      : category === 'stay'
        ? ('bed-double' as const)
        : category === 'spot'
          ? ('map-pin' as const)
          : ('compass' as const);
}

function openTrip(): void {
  uni.reLaunch({ url: '/pages/trips/index' });
}

function openHome(): void {
  uni.reLaunch({ url: '/pages/footprints/index' });
}

function navigate(): void {
  const poi = selectedPoi.value;
  if (!poi || poi.geo === 'unknown' || poi.lng == null || poi.lat == null) {
    uni.showToast({ title: '该地点缺少坐标，无法打开导航', icon: 'none' });
    return;
  }
  openExternalNavigation(poi.lng, poi.lat, poi.name);
}
</script>

<template>
  <view class="page-shell">
    <view class="mobile-frame map-page">
      <AppBar title="行程地图" :subtitle="pack ? `${pack.city.name} · ${pack.trip.title}` : '当前行程的地图'" />

      <view v-if="pack && currentTrip" class="page-pad page-stack">
        <view class="map-intro">
          <view class="filter-row">
            <button
              v-for="item in filters"
              :key="item.key"
              class="filter-chip focus-ring"
              :class="{ active: filter === item.key }"
              @click="filter = item.key"
            >
              {{ item.label }}
            </button>
          </view>
        </view>

        <view class="map-card card">
          <view class="map-topline">
            <view class="map-title-row">
              <AppIcon name="map" :size="17" />
              <text>{{ pack.city.name }} · 地图</text>
            </view>
            <text class="map-count tabular">{{ placedPins.length }} 个已定位</text>
          </view>
          <view class="map-canvas">
            <OnlineTripMap
              v-if="mapConfigured"
              :key="mapVersion"
              :markers="mapMarkers"
              :routes="mapRoutes"
              :selected-id="selectedPoi?.id ?? ''"
              :center="mapCenter"
              height="300px"
              @select="onMapSelect"
              @ready="onMapReady"
              @error="onMapError"
            />
            <view v-if="!mapConfigured" class="map-empty">
              <StateView
                kind="empty"
                title="未配置高德地图 Key"
                description="请在 apps/mobile/.env.local 填写 VITE_AMAP_WEB_JS_KEY 与 VITE_AMAP_SECURITY_JS_CODE 后重新构建。"
              />
            </view>
            <view v-else-if="mapError" class="map-empty">
              <StateView
                kind="error"
                title="地图加载失败"
                :description="mapError"
                action-label="重试"
                @action="retryMap"
              />
            </view>
            <view v-else-if="!mapReady" class="map-loading" aria-label="地图加载中">
              <AppIcon name="loader-circle" :size="22" />
              <text>正在加载地图</text>
            </view>
            <view v-if="mapConfigured && placedPins.length === 0 && mapReady && !mapError" class="map-empty">
              <StateView
                kind="empty"
                :title="filteredPois.length === 0 ? '这个筛选下还没有地点' : '这些地点缺少坐标'"
                :description="filteredPois.length === 0 ? '换个筛选看看，或回到行程页。' : '仍可在下方清单中查看地点信息。'"
              />
              <button class="primary-button focus-ring" @click="openTrip">
                <AppIcon name="calendar-days" :size="17" />
                <text>回到行程页</text>
              </button>
            </view>
          </view>
          <view class="map-legend">
            <view class="legend-item"><view class="legend-dot day-1" /><text>第1天</text></view>
            <view class="legend-item"><view class="legend-dot day-2" /><text>第2天</text></view>
            <view class="legend-item"><view class="legend-dot day-3" /><text>第3天</text></view>
          </view>
        </view>

        <view v-if="unplacedPois.length > 0" class="missing-note">
          <AppIcon name="map-pin-off" :size="16" />
          <text>{{ unplacedPois.length }} 个地点缺少坐标，未画在图上：{{ unplacedPois.map((poi) => poi.name).join('、') }}</text>
        </view>

        <view class="section-head">
          <text class="section-title">地点清单</text>
        </view>
        <view class="poi-list">
          <button
            v-for="poi in filteredPois"
            :key="poi.id"
            class="poi-row card focus-ring"
            @click="selectedPoi = poi"
          >
            <view class="poi-icon" :class="`cat-${poi.cat}`">
              <AppIcon :name="categoryIcon(poi.cat)" :size="18" />
            </view>
            <view class="poi-info">
              <view class="poi-title-row">
                <text class="poi-name">{{ poi.name }}</text>
                <text class="poi-cat">{{ categoryLabel(poi.cat) }}</text>
              </view>
              <text class="poi-sub">
                {{ poi.district ?? '区域未记录' }} · {{ poi.geo === 'unknown' ? '缺少坐标' : '已定位' }}
              </text>
            </view>
            <AppIcon name="chevron-right" :size="18" />
          </button>
        </view>
      </view>

      <view v-else class="page-pad">
        <StateView
          kind="empty"
          title="还没有可查看的行程"
          description="先打开一条行程，再看它的地图。"
          action-label="回到足迹"
          @action="openHome"
        />
      </view>
    </view>
    <AppTabBar active="map" />

    <AppSheet
      :open="selectedPoi !== null"
      :title="selectedPoi?.name ?? ''"
      :subtitle="selectedPoi ? `${categoryLabel(selectedPoi.cat)}${selectedPoi.district ? ` · ${selectedPoi.district}` : ''}` : ''"
      @close="selectedPoi = null"
    >
      <template v-if="selectedPoi">
        <view class="detail-tags">
          <text v-for="tag in selectedPoi.tags" :key="tag" class="detail-tag">{{ tag }}</text>
        </view>
        <text v-if="selectedPoi.intro" class="detail-text">{{ selectedPoi.intro }}</text>
        <view v-if="selectedPoi.tips" class="detail-note">
          <AppIcon name="info" :size="16" />
          <text>{{ selectedPoi.tips }}</text>
        </view>
        <view class="coordinate-line">
          <AppIcon name="locate-fixed" :size="15" />
          <text v-if="selectedPoi.geo === 'unknown' || selectedPoi.lng == null || selectedPoi.lat == null">该地点未定位。</text>
          <text v-else class="tabular">GCJ-02 {{ selectedPoi.lng.toFixed(5) }}, {{ selectedPoi.lat.toFixed(5) }}</text>
        </view>
        <text v-if="selectedSource" class="detail-source">来源：{{ selectedSource }}</text>
        <view class="sheet-actions">
          <button class="primary-button focus-ring" :disabled="selectedPoi.geo === 'unknown' || selectedPoi.lng == null || selectedPoi.lat == null" @click="navigate">
            <AppIcon name="navigation" :size="16" />
            <text>{{ selectedPoi.geo === 'unknown' || selectedPoi.lng == null ? '缺少坐标，无法导航' : '打开外部导航' }}</text>
          </button>
          <button class="secondary-button focus-ring" @click="openTrip">查看行程</button>
        </view>
      </template>
    </AppSheet>
  </view>
</template>

<style scoped>
.map-page { padding-bottom: var(--space-8); }
.page-stack { display: flex; flex-direction: column; gap: var(--space-4); padding-top: var(--space-2); }
.map-intro { display: flex; flex-direction: column; gap: var(--space-2); }
.filter-row { display: flex; gap: var(--space-2); overflow-x: auto; padding-bottom: 2px; }
.filter-chip { flex: none; min-height: 40px; padding: 0 var(--space-3); border-radius: var(--radius-pill); background: var(--surface); border: 1px solid var(--border); color: var(--text-2); font-size: var(--text-caption); }
.filter-chip.active { background: var(--primary); border-color: var(--primary); color: #fff; font-weight: 600; }
.map-card { overflow: hidden; padding: var(--space-3); }
.map-topline { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); padding: 0 var(--space-1) var(--space-2); }
.map-title-row { display: flex; align-items: center; gap: 6px; font-weight: 600; font-size: var(--text-caption); }
.map-count { color: var(--text-3); font-size: var(--text-micro); }
.map-canvas {
  position: relative; min-height: 300px; overflow: hidden; border-radius: var(--radius-lg);
  background: var(--surface-2);
  border: 1px solid var(--border);
  color: var(--text-2);
}
.legend-dot.day-1 { background: var(--primary); }
.legend-dot.day-2 { background: var(--accent); }
.legend-dot.day-3 { background: var(--warning); }
.map-loading { position: absolute; inset: 0; z-index: 5; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--space-2); background: color-mix(in srgb, var(--surface) 86%, transparent); color: var(--text-3); font-size: var(--text-caption); }
.map-empty { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; background: color-mix(in srgb, var(--surface) 84%, transparent); }
.map-empty :deep(.state) { padding-bottom: var(--space-2); }
.map-legend { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-3); padding: var(--space-3) var(--space-1) 0; }
.legend-item { display: flex; align-items: center; gap: 5px; color: var(--text-2); font-size: var(--text-micro); }
.legend-dot { width: 12px; height: 2px; border-radius: var(--radius-pill); }
.missing-note { display: flex; align-items: flex-start; gap: var(--space-2); padding: var(--space-3); border-radius: var(--radius-md); background: var(--surface-2); color: var(--text-2); font-size: var(--text-caption); line-height: var(--leading-caption); }
.section-head { display: flex; align-items: baseline; justify-content: space-between; }
.section-title { font-size: var(--text-headline); line-height: var(--leading-headline); font-weight: 600; }
.section-caption { color: var(--text-3); font-size: var(--text-caption); }
.poi-list { display: flex; flex-direction: column; gap: var(--space-2); }
.poi-row { width: 100%; min-height: 64px; padding: var(--space-3); display: flex; align-items: center; gap: var(--space-3); text-align: left; color: var(--text-1); }
.poi-row:active { background: var(--surface-2); }
.poi-icon { width: 40px; height: 40px; flex: none; border-radius: var(--radius-md); display: flex; align-items: center; justify-content: center; background: var(--surface-2); color: var(--text-2); }
.poi-icon.cat-spot { background: var(--accent-weak); color: var(--accent); }
.poi-icon.cat-food { background: var(--primary-weak); color: var(--primary); }
.poi-icon.cat-transit { background: color-mix(in srgb, var(--warning) 14%, var(--surface)); color: var(--warning); }
.poi-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.poi-title-row { display: flex; align-items: baseline; gap: var(--space-2); }
.poi-name { font-size: var(--text-body); line-height: var(--leading-body); font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.poi-cat { flex: none; color: var(--text-3); font-size: var(--text-micro); }
.poi-sub { color: var(--text-3); font-size: var(--text-caption); line-height: var(--leading-caption); }
.primary-button { min-height: 48px; padding: 0 var(--space-4); border-radius: var(--radius-pill); background: var(--primary); color: #fff; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-size: var(--text-caption); font-weight: 600; }
.primary-button:disabled,
.primary-button[disabled] { background: var(--surface-2); color: var(--text-3); }
.secondary-button { min-height: 48px; padding: 0 var(--space-4); border-radius: var(--radius-pill); border: 1px solid var(--border); background: var(--surface); color: var(--text-1); font-size: var(--text-caption); }
.detail-tags { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.detail-tag { padding: 4px 9px; border-radius: var(--radius-sm); background: var(--surface-2); color: var(--text-2); font-size: var(--text-caption); }
.detail-text { font-size: var(--text-body); line-height: var(--leading-body); }
.detail-note { display: flex; gap: var(--space-2); padding: var(--space-3); border-radius: var(--radius-md); background: var(--surface-2); color: var(--text-2); font-size: var(--text-caption); line-height: var(--leading-caption); }
.coordinate-line { display: flex; align-items: center; gap: 5px; color: var(--text-2); font-size: var(--text-caption); }
.detail-source { color: var(--text-3); font-size: var(--text-micro); line-height: 1.6; word-break: break-all; }
.sheet-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }
</style>
