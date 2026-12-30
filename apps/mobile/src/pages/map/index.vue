<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Poi } from '@lvyou/core';
import { projectPoints } from '@lvyou/core';
import AppBar from '../../components/AppBar.vue';
import AppIcon from '../../components/AppIcon.vue';
import AppSheet from '../../components/AppSheet.vue';
import AppTabBar from '../../components/AppTabBar.vue';
import StateView from '../../components/StateView.vue';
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
const projection = computed(() =>
  projectPoints(
    filteredPois.value.map((poi) => ({ lng: poi.lng ?? null, lat: poi.lat ?? null, geo: poi.geo })),
    360,
    300,
    34,
  ),
);
const placedPins = computed(() =>
  projection.value.placed
    .map((point) => {
      const poi = filteredPois.value[point.index];
      return poi ? { ...point, poi } : null;
    })
    .filter((pin): pin is NonNullable<typeof pin> => pin !== null),
);
const unplacedPois = computed(() =>
  projection.value.unplaced
    .map((index) => filteredPois.value[index])
    .filter((poi): poi is Poi => Boolean(poi)),
);
const selectedSource = computed(() => {
  if (!pack.value || !selectedPoi.value) return '';
  return pack.value.sources.find((source) => source.id === selectedPoi.value?.sourceId)?.ref ?? '';
});
const routeSegments = computed(() => {
  const byId = new Map(placedPins.value.map((pin) => [pin.poi.id, pin]));
  const segments: Array<{ key: string; x1: number; y1: number; x2: number; y2: number; day: number }> = [];
  for (const day of pack.value?.days ?? []) {
    const points = day.items
      .map((item) => byId.get(item.poiId))
      .filter((pin): pin is NonNullable<typeof pin> => Boolean(pin));
    for (let i = 0; i < points.length - 1; i += 1) {
      const from = points[i]!;
      const to = points[i + 1]!;
      segments.push({
        key: `${day.index}-${i}-${from.poi.id}-${to.poi.id}`,
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
        day: day.index,
      });
    }
  }
  return segments;
});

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
      <AppBar title="行程地图" :subtitle="pack ? `${pack.city.name} · ${pack.trip.title}` : '当前行程的离线示意图'" />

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
          <text class="assistive">仅使用本地 GCJ-02 坐标；不请求在线瓦片。</text>
        </view>

        <view class="map-card card">
          <view class="map-topline">
            <view class="map-title-row">
              <AppIcon name="map" :size="17" />
              <text>{{ pack.city.name }} · 点位示意</text>
            </view>
            <text class="map-count tabular">{{ placedPins.length }} 个已定位</text>
          </view>
          <view class="map-canvas">
            <svg class="map-svg" viewBox="0 0 360 300" role="img" aria-label="行程地点离线示意图">
              <defs>
                <pattern id="grid" width="30" height="30" patternUnits="userSpaceOnUse">
                  <path d="M 30 0 L 0 0 0 30" fill="none" stroke="currentColor" stroke-opacity="0.07" stroke-width="1" />
                </pattern>
              </defs>
              <rect x="0" y="0" width="360" height="300" fill="url(#grid)" />
              <path
                v-for="segment in routeSegments"
                :key="segment.key"
                :d="`M ${segment.x1} ${segment.y1} L ${segment.x2} ${segment.y2}`"
                class="route-line"
                :class="`day-${((segment.day - 1) % 3) + 1}`"
              />
              <g
                v-for="pin in placedPins"
                :key="pin.poi.id"
                class="pin-group"
                :aria-label="`${pin.poi.name}，点击查看`"
                @click="selectedPoi = pin.poi"
              >
                <circle
                  v-if="selectedPoi?.id === pin.poi.id"
                  :cx="pin.x"
                  :cy="pin.y"
                  r="17"
                  class="pin-selected-ring"
                />
                <circle :cx="pin.x" :cy="pin.y" r="25" fill="transparent" />
                <circle :cx="pin.x" :cy="pin.y" r="8" class="pin-halo" />
                <circle :cx="pin.x" :cy="pin.y" r="5.5" class="pin-dot" :class="`pin-${pin.poi.cat}`" />
                <text v-if="selectedPoi?.id === pin.poi.id" :x="pin.x + 14" :y="pin.y - 12" class="pin-label">
                  {{ pin.poi.name }}
                </text>
              </g>
            </svg>
            <view class="map-compass"><AppIcon name="compass" :size="16" /><text>示意</text></view>
            <view v-if="placedPins.length === 0" class="map-empty">
              <StateView
                kind="empty"
                :title="filteredPois.length === 0 ? '这个筛选下还没有地点' : '这些地点缺少坐标'"
                :description="filteredPois.length === 0 ? '换个筛选看看，或回到行程页。' : '仍可在下方清单中查看地点信息；缺少坐标的地点不会被硬画到图上。'"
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
            <view class="legend-tip"><AppIcon name="grip-vertical" :size="13" /><text>点击圆点看地点</text></view>
          </view>
        </view>

        <view v-if="unplacedPois.length > 0" class="missing-note">
          <AppIcon name="map-pin-off" :size="16" />
          <text>{{ unplacedPois.length }} 个地点缺少坐标，未画在图上：{{ unplacedPois.map((poi) => poi.name).join('、') }}</text>
        </view>

        <view class="section-head">
          <text class="section-title">地点清单</text>
          <text class="section-caption">{{ filteredPois.length }} 个地点</text>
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
                {{ poi.district ?? '区域未记录' }} · {{ poi.geo === 'unknown' ? '缺少坐标' : '离线已定位' }}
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
          description="先打开一条行程，再看它的离线 POI 示意图。"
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
          <text v-if="selectedPoi.geo === 'unknown' || selectedPoi.lng == null || selectedPoi.lat == null">该地点未定位，不会强行画点。</text>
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
  position: relative; overflow: hidden; border-radius: var(--radius-lg);
  background:
    radial-gradient(circle at 15% 18%, color-mix(in srgb, var(--accent-weak) 85%, transparent), transparent 48%),
    radial-gradient(circle at 88% 80%, color-mix(in srgb, var(--primary-weak) 70%, transparent), transparent 50%),
    var(--surface-2);
  border: 1px solid var(--border);
  color: var(--text-2);
}
.map-svg { display: block; width: 100%; height: auto; aspect-ratio: 360 / 300; }
.route-line { fill: none; stroke-width: 1.6; stroke-linecap: round; stroke-dasharray: 4 5; opacity: 0.7; }
.route-line.day-1, .legend-dot.day-1 { stroke: var(--primary); background: var(--primary); }
.route-line.day-2, .legend-dot.day-2 { stroke: var(--accent); background: var(--accent); }
.route-line.day-3, .legend-dot.day-3 { stroke: var(--warning); background: var(--warning); }
.pin-group { cursor: pointer; }
.pin-halo { fill: var(--surface); stroke: var(--border); stroke-width: 1; }
.pin-dot { stroke: var(--surface); stroke-width: 1.5; }
.pin-spot { fill: var(--accent); }
.pin-food { fill: var(--primary); }
.pin-transit { fill: var(--warning); }
.pin-stay { fill: var(--info); }
.pin-other { fill: var(--text-3); }
.pin-selected-ring { fill: none; stroke: var(--primary); stroke-width: 1.5; stroke-dasharray: 3 3; }
.pin-label { fill: var(--text-1); font-size: 11px; font-weight: 600; paint-order: stroke; stroke: var(--surface); stroke-width: 4px; }
.map-compass { position: absolute; top: var(--space-3); right: var(--space-3); display: flex; align-items: center; gap: 3px; padding: 4px 8px; border-radius: var(--radius-pill); background: color-mix(in srgb, var(--surface) 84%, transparent); color: var(--text-3); font-size: var(--text-micro); }
.map-empty { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; background: color-mix(in srgb, var(--surface) 84%, transparent); }
.map-empty :deep(.state) { padding-bottom: var(--space-2); }
.map-legend { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-3); padding: var(--space-3) var(--space-1) 0; }
.legend-item { display: flex; align-items: center; gap: 5px; color: var(--text-2); font-size: var(--text-micro); }
.legend-dot { width: 12px; height: 2px; border-radius: var(--radius-pill); }
.legend-tip { margin-left: auto; display: flex; align-items: center; gap: 3px; color: var(--text-3); font-size: var(--text-micro); }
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
