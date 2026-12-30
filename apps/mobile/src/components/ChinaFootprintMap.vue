<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as echarts from 'echarts/core';
import { LinesChart, ScatterChart } from 'echarts/charts';
import { GeoComponent } from 'echarts/components';
import { LabelLayout } from 'echarts/features';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsType } from 'echarts/core';
import {
  gcj02ToWgs84,
  getNationalMapCities,
  getProvinceView,
} from '@lvyou/core';
import type { FootprintIndex, CityFootprint, ProvinceFootprint } from '@lvyou/core';
import {
  boundaryLineCoords,
  loadChinaMapBundle,
  mapDataDigest,
  provinceBounds,
  provinceCenter,
} from '../data/china-map';

echarts.use([GeoComponent, ScatterChart, LinesChart, LabelLayout, CanvasRenderer]);

const props = withDefaults(
  defineProps<{
    index: FootprintIndex;
    view: 'national' | 'province';
    provinceName?: string;
    selectedCityAdminCode?: string | null;
  }>(),
  {
    provinceName: '',
    selectedCityAdminCode: null,
  },
);

const emit = defineEmits<{
  (event: 'select-province', name: string): void;
  (event: 'select-city', adminCode: string): void;
  (event: 'clear-selection'): void;
  (event: 'unsupported-region', name: string): void;
  (event: 'ready'): void;
  (event: 'error', message: string): void;
}>();

const container = ref<unknown>(null);
let chart: EChartsType | null = null;
let resizeObserver: ResizeObserver | null = null;
let themeMedia: MediaQueryList | null = null;
let disposed = false;

interface MapTokens {
  surface: string;
  mapLand: string;
  mapLandLit: string;
  mapBorder: string;
  mapSelected: string;
  mapLabel: string;
  mapLabelStrong: string;
  mapLit: string;
  mapPlanned: string;
  mapUnlit: string;
  badgeBg: string;
  badgeText: string;
  primary: string;
}

interface CityMapDatum {
  name: string;
  value: [number, number];
  cityAdminCode: string;
  lit: boolean;
  planned: boolean;
  tripCount: number;
  itemStyle?: Record<string, unknown>;
  label?: Record<string, unknown>;
  symbolSize?: number;
}

function elementOf(value: unknown): HTMLElement | null {
  if (value === null || value === undefined) return null;
  if (value instanceof HTMLElement) return value;
  if (typeof value === 'object' && '$el' in value) {
    const el = (value as { $el?: unknown }).$el;
    return el instanceof HTMLElement ? el : null;
  }
  return null;
}

function tokensOf(el: HTMLElement): MapTokens {
  const style = getComputedStyle(el);
  const read = (name: string, fallback: string): string => style.getPropertyValue(name).trim() || fallback;
  return {
    surface: read('--surface', '#ffffff'),
    mapLand: read('--map-land', '#f1ede5'),
    mapLandLit: read('--map-land-lit', '#e1eeeb'),
    mapBorder: read('--map-border', '#e4ded2'),
    mapSelected: read('--map-selected', '#f6e4de'),
    mapLabel: read('--map-label', '#5f5b52'),
    mapLabelStrong: read('--map-label-strong', '#1c1b18'),
    mapLit: read('--map-lit', '#2e6b62'),
    mapPlanned: read('--map-planned', '#b7791f'),
    mapUnlit: read('--map-unlit', '#8a857a'),
    badgeBg: read('--map-province-badge-bg', '#e1eeeb'),
    badgeText: read('--map-province-badge-text', '#2e6b62'),
    primary: read('--primary', '#b5432a'),
  };
}

function wgsCenter(city: CityFootprint): [number, number] {
  return gcj02ToWgs84(city.center[0], city.center[1]);
}

function cityData(
  cities: readonly CityFootprint[],
  view: 'national' | 'province',
  selectedAdminCode: string | null,
  tokens: MapTokens,
): CityMapDatum[] {
  const labelIds = new Set<string>();
  if (selectedAdminCode) labelIds.add(selectedAdminCode);
  if (view === 'province') {
    for (const city of cities) if (city.lit || city.planned) labelIds.add(city.adminCode);
  } else {
    // 全国视图只给少量高优先级城市展示名称，避免 300+ 标签堆叠。
    const prioritized = cities
      .filter((city) => city.lit || city.planned)
      .sort((a, b) => Number(b.lit) - Number(a.lit) || b.tripCount - a.tripCount)
      .slice(0, 6);
    for (const city of prioritized) labelIds.add(city.adminCode);
  }
  return cities.map((city) => {
    const [lng, lat] = wgsCenter(city);
    const selected = city.adminCode === selectedAdminCode;
    const fill = city.lit
      ? { color: tokens.mapLit, borderColor: tokens.surface, borderWidth: 1.5 }
      : city.planned
        ? { color: 'rgba(0,0,0,0)', borderColor: tokens.mapPlanned, borderWidth: 2.2 }
        : { color: tokens.mapUnlit, borderColor: tokens.surface, borderWidth: 1 };
    const showLabel = labelIds.has(city.adminCode);
    return {
      name: city.name,
      value: [lng, lat],
      cityAdminCode: city.adminCode,
      lit: city.lit,
      planned: city.planned,
      tripCount: city.tripCount,
      symbolSize: selected ? 15 : city.lit || city.planned ? 11 : 8,
      itemStyle: { ...fill, opacity: selected ? 1 : 0.96 },
      label: {
        show: showLabel,
        formatter: city.name,
        position: 'right',
        distance: 4,
        color: city.lit || city.planned || selected ? tokens.mapLabelStrong : tokens.mapLabel,
        fontSize: 10,
        fontWeight: city.lit || city.planned || selected ? 600 : 400,
        textBorderColor: tokens.surface,
        textBorderWidth: 3,
      },
    };
  });
}

function nationalCities(index: FootprintIndex): CityFootprint[] {
  return [...getNationalMapCities(index)];
}

function provinceCities(index: FootprintIndex, name: string): CityFootprint[] {
  return [...(getProvinceView(index, name)?.cities ?? [])];
}

function buildOption(el: HTMLElement): Record<string, unknown> {
  const tokens = tokensOf(el);
  const bundle = loadChinaMapBundle();
  const national = props.view === 'national';
  const selectedProvince = props.provinceName;
  const provinceFootprints = new Map<string, ProvinceFootprint>(
    props.index.provinces.map((province) => [province.provinceName, province]),
  );
  const badges = national
    ? props.index.provinces
        .filter((province) => province.litCityCount > 0)
        .map((province) => {
          const center = provinceCenter(province.provinceName);
          return center
            ? {
                name: province.provinceName,
                provinceName: province.provinceName,
                value: center as [number, number],
                count: province.litCityCount,
                symbolSize: 28,
                // 直辖市只有一个地级 City，计数徽章与城市点几乎重合，向上让开。
                symbolOffset: province.totalCities === 1 ? [0, -24] : [0, 0],
                itemStyle: {
                  color: tokens.badgeBg,
                  borderColor: tokens.badgeBg,
                  borderWidth: 0,
                },
                label: {
                  show: true,
                  formatter: province.litCityCount > 99 ? '99+' : String(province.litCityCount),
                  color: tokens.badgeText,
                  fontSize: 11,
                  fontWeight: 600,
                },
                labelLine: { show: false },
              }
            : null;
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
    : [];
  const regions = bundle.provinces.features.map((feature) => {
    const footprint = provinceFootprints.get(feature.properties.name);
    const isSelected = !national && feature.properties.name === selectedProvince;
    const hasLit = Boolean(footprint && footprint.litCityCount > 0);
    return {
      name: feature.properties.name,
      itemStyle: {
        areaColor: isSelected ? tokens.mapSelected : hasLit ? tokens.mapLandLit : tokens.mapLand,
        borderColor: tokens.mapBorder,
        borderWidth: isSelected ? 1.3 : 0.6,
        opacity: 1,
      },
    };
  });
  const bounds = national
    ? ([73, 3, 136, 54] as const)
    : provinceBounds(selectedProvince) ?? ([73, 3, 136, 54] as const);
  const padLng = Math.max(0.4, (bounds[2] - bounds[0]) * 0.08);
  const padLat = Math.max(0.4, (bounds[3] - bounds[1]) * 0.08);
  const boundingCoords = [
    [bounds[0] - padLng, bounds[1] - padLat],
    [bounds[2] + padLng, bounds[3] + padLat],
  ];
  const cities = national
    ? nationalCities(props.index)
    : selectedProvince
      ? provinceCities(props.index, selectedProvince)
      : [];
  const visibleCities = cityData(
    cities,
    props.view,
    props.selectedCityAdminCode ?? null,
    tokens,
  );
  const hitCityData = visibleCities.map((city) => ({
    name: city.name,
    value: city.value,
    cityAdminCode: city.cityAdminCode,
    symbolSize: 48,
    itemStyle: { color: 'rgba(0,0,0,0)' },
    label: { show: false },
  }));
  const badgeHitData = badges.map((badge) => ({
    name: badge.name,
    value: badge.value,
    provinceName: badge.provinceName,
    symbolSize: 48,
    symbolOffset: badge.symbolOffset,
    itemStyle: { color: 'rgba(0,0,0,0)' },
    label: { show: false },
  }));
  return {
    backgroundColor: 'transparent',
    animationDuration: 240,
    animationDurationUpdate: 160,
    geo: {
      map: 'lvyou-china',
      roam: true,
      scaleLimit: { min: 0.75, max: 18 },
      layoutCenter: ['50%', '50%'],
      layoutSize: '97%',
      boundingCoords,
      itemStyle: { areaColor: tokens.mapLand, borderColor: tokens.mapBorder, borderWidth: 0.6 },
      label: {
        show: false,
      },
      emphasis: {
        itemStyle: { areaColor: tokens.mapLandLit },
        label: { show: true, color: tokens.mapLabelStrong },
      },
      selectedMode: false,
      regions,
    },
    series: [
      {
        id: 'boundary-lines',
        type: 'lines',
        coordinateSystem: 'geo',
        silent: true,
        z: 2,
        animation: false,
        lineStyle: { color: tokens.mapLabel, width: 1.1, opacity: 0.78 },
        data: boundaryLineCoords().map((coords) => ({ coords })),
      },
      {
        id: 'province-badge-hit',
        type: 'scatter',
        coordinateSystem: 'geo',
        z: 4,
        symbol: 'circle',
        data: badgeHitData,
        tooltip: { show: false },
      },
      {
        id: 'province-badges',
        type: 'scatter',
        coordinateSystem: 'geo',
        z: 5,
        silent: true,
        animation: false,
        data: badges,
        tooltip: { show: false },
      },
      {
        id: 'city-hit',
        type: 'scatter',
        coordinateSystem: 'geo',
        z: 6,
        symbol: 'circle',
        data: hitCityData,
        tooltip: { show: false },
      },
      {
        id: 'city-dots',
        type: 'scatter',
        coordinateSystem: 'geo',
        z: 7,
        silent: true,
        data: visibleCities,
        labelLayout: { hideOverlap: true },
        tooltip: { show: false },
      },
    ],
  };
}

function handleClick(params: {
  componentType?: string;
  seriesId?: string;
  name?: string;
  data?: { cityAdminCode?: string; provinceName?: string };
}): void {
  if (params.componentType === 'geo') {
    if (props.view === 'national') {
      if (!params.name) return;
      const supported = props.index.provinces.some((province) => province.provinceName === params.name);
      if (supported) emit('select-province', params.name);
      else emit('unsupported-region', params.name);
    } else {
      // 省视图中点到省份面（含目标省面）即视为空白区域：取消城市选中。
      emit('clear-selection');
    }
    return;
  }
  if (params.seriesId === 'city-hit' && params.data?.cityAdminCode) {
    emit('select-city', params.data.cityAdminCode);
    return;
  }
  if (params.seriesId === 'province-badge-hit' && params.data?.provinceName) {
    if (props.view === 'national') emit('select-province', params.data.provinceName);
  }
}

function render(): void {
  if (!chart || disposed) return;
  const el = elementOf(container.value);
  // 页面切换（reLaunch/navigateTo）期间容器会脱离文档且尺寸归零，
  // 此时 ECharts 的 geo resize 会读到空视图矩形并抛错，直接跳过。
  if (!el || !el.isConnected || el.clientWidth === 0 || el.clientHeight === 0) return;
  try {
    chart.setOption(buildOption(el) as never, true);
  } catch (error) {
    console.warn('[lvyou] 地图渲染失败', error);
    emit('error', error instanceof Error ? error.message : '地图渲染失败');
  }
}

function resize(): void {
  if (!chart || disposed) return;
  const el = elementOf(container.value);
  if (!el || !el.isConnected || el.clientWidth === 0 || el.clientHeight === 0) return;
  try {
    chart.resize();
  } catch (error) {
    // 隐藏/销毁中的页面不显示错误浮层，只记录。
    console.warn('[lvyou] 地图尺寸更新失败', error);
  }
}

function handleThemeChange(): void {
  render();
}

onMounted(() => {
  const el = elementOf(container.value);
  if (!el) {
    emit('error', '没有找到地图画布');
    return;
  }
  try {
    const bundle = loadChinaMapBundle();
    // 官方 GeoJSON 不裁剪、不简化；注册给 ECharts 时原样使用。
    echarts.registerMap('lvyou-china', bundle.provinces as never);
    chart = echarts.init(el, undefined, { renderer: 'canvas' });
    chart.on('click', handleClick as never);
    resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(el);
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', resize);
      themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
      themeMedia.addEventListener('change', handleThemeChange);
    }
    render();
    emit('ready');
  } catch (error) {
    emit('error', error instanceof Error ? error.message : String(error));
  }
});

watch(
  () => [props.view, props.provinceName, props.selectedCityAdminCode, props.index] as const,
  () => {
    // 首次由 onMounted 绘制；后续视图、选中态或点亮状态变化时增量重绘。
    if (chart && !disposed) render();
  },
  { deep: true },
);

onBeforeUnmount(() => {
  disposed = true;
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', resize);
    themeMedia?.removeEventListener('change', handleThemeChange);
  }
  themeMedia = null;
  chart?.dispose();
  chart = null;
});

let digest = {
  reviewNumber: '地图数据未配置',
  source: '待核验',
  version: '',
};
try {
  digest = mapDataDigest();
} catch {
  // 数据错误由 onMounted 的 try/catch 通过 error 事件反馈给页面。
}
</script>

<template>
  <view class="china-map-wrap">
    <view ref="container" class="china-map-canvas" aria-label="中国足迹地图" />
    <view class="map-data-caption">
      <text>审图号：{{ digest.reviewNumber }} · 地图数据：{{ digest.source }}</text>
    </view>
  </view>
</template>

<style scoped>
.china-map-wrap {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  width: 100%;
}
.china-map-canvas {
  width: 100%;
  height: 360px;
  min-height: 320px;
  overflow: hidden;
  border-radius: var(--radius-lg);
  background:
    radial-gradient(circle at 15% 15%, color-mix(in srgb, var(--accent-weak) 75%, transparent), transparent 50%),
    radial-gradient(circle at 85% 85%, color-mix(in srgb, var(--primary-weak) 62%, transparent), transparent 52%),
    var(--map-bg);
  border: 1px solid var(--border);
}
.map-data-caption {
  display: flex;
  align-items: flex-start;
  gap: 4px;
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  padding: 0 var(--space-1);
  word-break: break-word;
}
@media (max-width: 380px) {
  .china-map-canvas {
    height: 320px;
  }
}
</style>
