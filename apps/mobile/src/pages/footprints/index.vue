<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { onBackPress } from '@dcloudio/uni-app';
import { getCityByAdminCode, searchCities } from '@lvyou/core';
import AppBar from '../../components/AppBar.vue';
import AppIcon from '../../components/AppIcon.vue';
import AppSheet from '../../components/AppSheet.vue';
import AppTabBar from '../../components/AppTabBar.vue';
import ChinaFootprintMap from '../../components/ChinaFootprintMap.vue';
import StateView from '../../components/StateView.vue';
import { useTravelStore } from '../../stores/travel';
import { addDaysIso, formatDateRange, formatDateTime, inclusiveDays, todayIso } from '../../utils/date';
import mapManifest from '../../../../../packages/map-data/map-manifest.json';

const store = useTravelStore();
const query = ref('');
const mapView = ref<'national' | 'province'>('national');
const mapProvinceName = ref('');
const selectedCityAdminCode = ref<string | null>(null);
const citySheetOpen = ref(false);
const mapError = ref('');
const mapLoading = ref(true);
const mapKey = ref(0);
const aboutMapOpen = ref(false);

const nextTrip = computed(() => {
  if (store.currentTrip) return store.currentTrip;
  return [...store.trips].sort((a, b) => a.pack.trip.startDate.localeCompare(b.pack.trip.startDate))[0];
});

const hasTrips = computed(() => store.trips.length > 0);

const cityCards = computed(() => {
  const fromIndex = store.footprintIndex.provinces
    .flatMap((province) => province.cities)
    .filter((city) => city.tripCount > 0);
  return fromIndex
    .map((city) => {
      const dictionary = getCityByAdminCode(city.adminCode);
      const trips = store.cityTrips(city.adminCode);
      const days = trips.reduce(
        (sum, trip) => sum + inclusiveDays(trip.pack.trip.startDate, trip.pack.trip.endDate),
        0,
      );
      return {
        ...city,
        fullName: dictionary?.fullName ?? city.name,
        spotCount: city.spotCount,
        foodCount: city.foodCount,
        days,
      };
    })
    .sort((a, b) => b.tripCount - a.tripCount || a.adminCode.localeCompare(b.adminCode));
});

const searchResults = computed(() => {
  const keyword = query.value.trim();
  if (!keyword) return [];
  return searchCities(keyword).slice(0, 24);
});

const provinceStats = computed(() =>
  store.footprintIndex.provinces.find((province) => province.provinceName === mapProvinceName.value),
);

const selectedCity = computed(() => {
  const code = selectedCityAdminCode.value;
  if (!code) return null;
  const dictionary = getCityByAdminCode(code);
  const city = store.footprintIndex.provinces
    .flatMap((province) => province.cities)
    .find((item) => item.adminCode === code);
  if (!dictionary || !city) return null;
  return {
    ...city,
    fullName: dictionary.fullName,
    firstLitAt: store.firstLitAt[code] ?? null,
  };
});

function statusLabel(status: string): string {
  return status === 'completed' ? '已完成' : status === 'ongoing' ? '进行中' : '计划中';
}

function statusClass(status: string): string {
  return status === 'completed' ? 'done' : status === 'ongoing' ? 'active' : 'planned';
}

function openSettings(): void {
  uni.navigateTo({ url: '/pages/settings/index' });
}

function openGuideWorkbench(): void {
  uni.navigateTo({ url: '/pages/guide-workbench/index' });
}

function openTrip(): void {
  if (!nextTrip.value) return;
  store.setCurrentTrip(nextTrip.value.pack.trip.id);
  uni.reLaunch({ url: '/pages/trips/index' });
}

function openCity(adminCode: string): void {
  uni.navigateTo({ url: `/pages/city-detail/index?adminCode=${adminCode}` });
}

function openSearchResult(adminCode: string): void {
  query.value = '';
  openCity(adminCode);
}

function focusCityList(): void {
  if (typeof document !== 'undefined') {
    document.getElementById('my-cities')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

type MapHistoryView = 'province' | 'sheet';

interface MapHistoryState {
  lvyouView?: MapHistoryView;
  provinceName?: string;
  adminCode?: string;
}

let ignoringPop = false;

function isH5Runtime(): boolean {
  // #ifdef H5
  return true;
  // #endif
  // #ifndef H5
  return false;
  // #endif
}

function currentMapHistory(): MapHistoryState | null {
  if (!isH5Runtime() || typeof window === 'undefined') return null;
  const state = window.history.state as MapHistoryState | null;
  return state && (state.lvyouView === 'province' || state.lvyouView === 'sheet') ? state : null;
}

function pushMapHistory(view: MapHistoryView, extra: Omit<MapHistoryState, 'lvyouView'> = {}): void {
  if (!isH5Runtime() || typeof window === 'undefined') return;
  try {
    window.history.pushState({ ...extra, lvyouView: view }, '', window.location.href);
  } catch (error) {
    console.warn('[lvyou] 地图返回栈不可用，返回键将跳过本轮下钻', error);
  }
}

function popOwnMapHistory(): void {
  if (!currentMapHistory() || typeof window === 'undefined') return;
  ignoringPop = true;
  window.history.back();
  window.setTimeout(() => {
    ignoringPop = false;
  }, 500);
}

function toNational(): void {
  mapView.value = 'national';
  mapProvinceName.value = '';
  selectedCityAdminCode.value = null;
  citySheetOpen.value = false;
}

function selectProvince(name: string): void {
  mapProvinceName.value = name;
  mapView.value = 'province';
  selectedCityAdminCode.value = null;
  citySheetOpen.value = false;
  pushMapHistory('province', { provinceName: name });
}

function backToNational(): void {
  toNational();
  popOwnMapHistory();
}

function selectCity(adminCode: string): void {
  if (!getCityByAdminCode(adminCode)) return;
  selectedCityAdminCode.value = adminCode;
  citySheetOpen.value = true;
  pushMapHistory('sheet', { adminCode });
}

function closeCitySheet(): void {
  if (!citySheetOpen.value) return;
  citySheetOpen.value = false;
  // 关闭 Sheet 后保留城市选中态；若当前历史项是本页压入的，退回到省/全国层级。
  popOwnMapHistory();
}

function clearCitySelection(): void {
  selectedCityAdminCode.value = null;
  citySheetOpen.value = false;
}

function handlePopState(event: PopStateEvent): void {
  if (ignoringPop) {
    ignoringPop = false;
    return;
  }
  const state = (event.state ?? null) as MapHistoryState | null;
  if (citySheetOpen.value) {
    // 系统返回先关闭 Sheet，保留省视图与选中态。
    citySheetOpen.value = false;
    return;
  }
  if (state && state.lvyouView === 'sheet') {
    // 从城市详情等页面返回：保留省视图与选中态，并移除多余的 Sheet 历史项。
    popOwnMapHistory();
    return;
  }
  if (mapView.value === 'province') {
    toNational();
  }
}

function unsupportedRegion(name: string): void {
  uni.showToast({
    title: `${name}仅作地图完整展示；当前城市字典覆盖内地地级及以上城市`,
    icon: 'none',
    duration: 2800,
  });
}

function mapReady(): void {
  mapLoading.value = false;
  mapError.value = '';
}

function handleMapError(message: string): void {
  mapLoading.value = false;
  mapError.value = message;
}

function retryMap(): void {
  mapError.value = '';
  mapLoading.value = true;
  mapKey.value += 1;
}

function openCityTab(tab: 'trips' | 'spots' | 'foods'): void {
  const code = selectedCityAdminCode.value;
  if (!code) return;
  // 保留选中态与省份层级：从城市详情返回时仍停留在省视图。
  citySheetOpen.value = false;
  uni.navigateTo({ url: `/pages/city-detail/index?adminCode=${code}&tab=${tab}` });
}

function createTripFromSheet(): void {
  const city = selectedCity.value;
  if (!city) return;
  const startDate = todayIso();
  const tripId = store.createTrip(city.adminCode, {
    title: `${city.name}旅行`,
    startDate,
    endDate: addDaysIso(startDate, 2),
  });
  if (!tripId) {
    uni.showToast({ title: '新建行程失败', icon: 'none' });
    return;
  }
  selectedCityAdminCode.value = null;
  citySheetOpen.value = false;
  uni.showToast({ title: '已创建行程', icon: 'none' });
  uni.reLaunch({ url: '/pages/trips/index' });
}

function importFromSheet(): void {
  selectedCityAdminCode.value = null;
  citySheetOpen.value = false;
  uni.navigateTo({ url: '/pages/settings/index' });
}

onMounted(() => {
  if (isH5Runtime() && typeof window !== 'undefined') {
    window.addEventListener('popstate', handlePopState);
  }
});

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('popstate', handlePopState);
  }
});

// #ifdef APP-PLUS
onBackPress(() => {
  if (citySheetOpen.value) {
    citySheetOpen.value = false;
    return true;
  }
  if (mapView.value === 'province') {
    toNational();
    return true;
  }
  return false;
});
// #endif
</script>

<template>
  <view class="page-shell">
    <view class="mobile-frame">
      <AppBar title="足迹" subtitle="把一起走过的地方，慢慢点亮">
        <template #actions>
          <button class="guide-entry focus-ring" aria-label="做攻略" @click="openGuideWorkbench">
            <AppIcon name="route" :size="17" />
            <text>做攻略</text>
          </button>
          <button class="bar-button focus-ring" aria-label="设置" @click="openSettings">
            <AppIcon name="settings" :size="21" />
          </button>
        </template>
      </AppBar>

      <view class="page-pad page-stack">
        <view v-if="nextTrip" class="hero card">
          <view class="hero-top">
            <view class="hero-eyebrow">
              <AppIcon name="compass" :size="14" />
              <text>下一段一起出发</text>
            </view>
            <view class="status-chip" :class="statusClass(nextTrip.pack.trip.status)">
              <view class="status-dot" />
              <text>{{ statusLabel(nextTrip.pack.trip.status) }}</text>
            </view>
          </view>
          <text class="hero-city">{{ nextTrip.pack.city.name }}</text>
          <text class="hero-title">{{ nextTrip.pack.trip.title }}</text>
          <text class="hero-date tabular">
            {{ formatDateRange(nextTrip.pack.trip.startDate, nextTrip.pack.trip.endDate) }}
          </text>
          <view class="hero-actions">
            <button class="primary-button focus-ring" @click="openTrip">
              <AppIcon name="book-open" :size="18" />
              <text>打开路书</text>
            </button>
            <button class="ghost-button focus-ring" @click="openCity(nextTrip.pack.city.adminCode)">
              <text>城市主页</text>
              <AppIcon name="chevron-right" :size="16" />
            </button>
          </view>
          <view class="hero-ornament" aria-hidden="true">
            <view class="ornament-arc arc-one" />
            <view class="ornament-arc arc-two" />
            <view class="ornament-dot dot-one" />
            <view class="ornament-dot dot-two" />
          </view>
        </view>

        <view class="stats card">
          <view class="stat">
            <text class="stat-value tabular">{{ store.dashboard.litCityCount }}</text>
            <text class="stat-label">点亮城市</text>
          </view>
          <view class="stat-divider" />
          <view class="stat">
            <text class="stat-value tabular">{{ store.dashboard.tripCount }}</text>
            <text class="stat-label">行程</text>
          </view>
          <view class="stat-divider" />
          <view class="stat">
            <text class="stat-value tabular">{{ store.dashboard.travelDays }}</text>
            <text class="stat-label">旅行天数</text>
          </view>
          <view class="stat-divider" />
          <view class="stat">
            <text class="stat-value tabular">{{ store.dashboard.checkinCount }}</text>
            <text class="stat-label">打卡点</text>
          </view>
        </view>

        <view class="section-head">
          <view class="section-title-wrap">
            <text class="section-title">中国足迹</text>
            <text class="section-caption">离线地图 · 全国 / 省两级</text>
          </view>
          <button class="text-button focus-ring" @click="focusCityList">
            <AppIcon name="list" :size="15" />
            <text>城市列表</text>
          </button>
        </view>

        <view class="map-card card">
          <view class="map-topline">
            <view class="map-title-row">
              <AppIcon name="map" :size="16" />
              <text>{{ mapView === 'province' ? mapProvinceName : '中国足迹' }}</text>
            </view>
            <text class="map-scale">
              {{ mapView === 'province' ? `省视图 · 已点亮 ${provinceStats?.litCityCount ?? 0} / 共 ${provinceStats?.totalCities ?? 0} 城市` : '全国视图 · 点省下钻' }}
            </text>
          </view>
          <view v-if="mapView === 'province'" class="province-bar">
            <button class="back-chip focus-ring" @click="backToNational">
              <AppIcon name="chevron-left" :size="16" />
              <text>返回全国</text>
            </button>
            <text class="province-hint">点城市名称或圆点打开城市卡片</text>
          </view>
          <view v-if="mapError" class="map-error">
            <StateView
              kind="error"
              title="地图加载失败"
              :description="mapError"
              action-label="重试"
              @action="retryMap"
            />
            <button class="text-button focus-ring" @click="focusCityList">
              <AppIcon name="list" :size="14" />
              <text>切换到城市列表</text>
            </button>
          </view>
          <view v-else class="map-stage">
            <ChinaFootprintMap
              :key="mapKey"
              :index="store.footprintIndex"
              :view="mapView"
              :province-name="mapProvinceName"
              :selected-city-admin-code="selectedCityAdminCode"
              @select-province="selectProvince"
              @select-city="selectCity"
              @clear-selection="clearCitySelection"
              @unsupported-region="unsupportedRegion"
              @ready="mapReady"
              @error="handleMapError"
            />
            <view v-if="mapLoading" class="map-loading" aria-label="地图加载中">
              <AppIcon name="loader-circle" :size="22" />
              <text>正在加载离线地图</text>
            </view>
          </view>
          <view class="legend">
            <view class="legend-item"><view class="legend-dot lit" /><text>已点亮</text></view>
            <view class="legend-item"><view class="legend-dot planned" /><text>计划中</text></view>
            <view class="legend-item"><view class="legend-dot unlit" /><text>未点亮</text></view>
            <view class="legend-item"><view class="legend-badge">1</view><text>省级计数</text></view>
          </view>
          <view class="map-footer">
            <button class="map-info-button focus-ring" @click="aboutMapOpen = true">
              <AppIcon name="info" :size="14" />
              <text>关于地图</text>
            </button>
            <text class="map-foot-note">全国 → 省 → 城市 · 离线</text>
          </view>
        </view>

        <view id="my-cities" class="section-head section-anchor">
          <view class="section-title-wrap">
            <text class="section-title">我的城市</text>
            <text class="section-caption">{{ cityCards.length }} 个城市有记录</text>
          </view>
        </view>

        <view v-if="cityCards.length > 0" class="city-list">
          <button
            v-for="city in cityCards"
            :key="city.adminCode"
            class="city-row card focus-ring"
            :aria-label="`查看 ${city.name}`"
            @click="openCity(city.adminCode)"
          >
            <view class="city-symbol" :class="{ lit: city.lit, planned: city.planned }">
              <AppIcon :name="city.lit ? 'flame' : 'building-2'" :size="21" />
            </view>
            <view class="city-info">
              <view class="city-name-row">
                <text class="city-name">{{ city.name }}</text>
                <text class="city-province">{{ city.province }}</text>
              </view>
              <text class="city-meta tabular">
                {{ city.tripCount }} 次行程 · {{ city.days }} 天 · {{ city.spotCount }} 个景点 · {{ city.foodCount }} 家美食
              </text>
            </view>
            <view class="city-right">
              <view class="mini-state" :class="{ lit: city.lit }">
                <AppIcon :name="city.lit ? 'sun' : 'circle-dashed'" :size="13" />
                <text>{{ city.lit ? '已点亮' : city.planned ? '计划中' : '未点亮' }}</text>
              </view>
              <AppIcon name="chevron-right" :size="18" />
            </view>
          </button>
        </view>
        <view v-else class="empty-card card">
          <StateView
            kind="empty"
            title="还没有足迹"
            description="从一座想去的城市开始，或者导入一份 Trip Pack。"
            action-label="导入 Trip Pack"
            @action="openSettings"
          />
        </view>

        <view class="explore card">
          <view class="explore-head">
            <view class="explore-title-wrap">
              <text class="section-title">找一座城市</text>
              <text class="section-caption">覆盖 337 个内地地级及以上城市</text>
            </view>
            <AppIcon name="search" :size="19" />
          </view>
          <view class="search-box">
            <AppIcon name="search" :size="17" />
            <input
              v-model="query"
              class="search-input"
              type="text"
              confirm-type="search"
              placeholder="搜索城市、省份或行政区划代码"
              placeholder-class="search-placeholder"
            />
            <button v-if="query" class="clear-button focus-ring" aria-label="清空搜索" @click="query = ''">
              <AppIcon name="x" :size="15" />
            </button>
          </view>
          <view v-if="query" class="search-results">
            <button
              v-for="city in searchResults"
              :key="city.adminCode"
              class="search-row focus-ring"
              @click="openSearchResult(city.adminCode)"
            >
              <view class="search-symbol"><AppIcon name="map-pin" :size="17" /></view>
              <view class="search-info">
                <text class="search-name">{{ city.name }}</text>
                <text class="search-meta">{{ city.fullName }} · {{ city.province }}</text>
              </view>
              <text class="search-code tabular">{{ city.adminCode }}</text>
            </button>
            <text v-if="searchResults.length === 0" class="assistive">没有匹配的城市，换个关键词试试。</text>
          </view>
          <view v-else class="explore-hint">
            <view class="hint-chip"><AppIcon name="heart" :size="14" /><text>一起去吃火锅</text></view>
            <view class="hint-chip"><AppIcon name="route" :size="14" /><text>三天两夜刚刚好</text></view>
          </view>
        </view>
      </view>
    </view>

    <AppSheet
      :open="selectedCity !== null && citySheetOpen"
      :title="selectedCity?.name ?? ''"
      :subtitle="selectedCity ? `${selectedCity.fullName} · ${selectedCity.lit ? '已点亮' : selectedCity.planned ? '计划中' : '未点亮'}` : ''"
      @close="closeCitySheet"
    >
      <template v-if="selectedCity">
        <view class="sheet-city-stats">
          <view class="sheet-city-stat"><text class="sheet-city-value tabular">{{ selectedCity.tripCount }}</text><text>行程</text></view>
          <view class="sheet-city-stat"><text class="sheet-city-value tabular">{{ selectedCity.spotCount }}</text><text>景点</text></view>
          <view class="sheet-city-stat"><text class="sheet-city-value tabular">{{ selectedCity.foodCount }}</text><text>美食</text></view>
        </view>
        <text v-if="selectedCity.firstLitAt" class="assistive">首次点亮：{{ formatDateTime(selectedCity.firstLitAt) }}</text>
        <view class="sheet-actions">
          <button class="sheet-main focus-ring" :disabled="selectedCity.spotCount === 0" @click="openCityTab('spots')">
            <AppIcon name="map-pin" :size="17" />
            <text>看景点 {{ selectedCity.spotCount }}</text>
          </button>
          <button class="sheet-main food focus-ring" :disabled="selectedCity.foodCount === 0" @click="openCityTab('foods')">
            <AppIcon name="utensils-crossed" :size="17" />
            <text>看美食 {{ selectedCity.foodCount }}</text>
          </button>
        </view>
        <button class="sheet-secondary focus-ring" @click="openCityTab('trips')">
          <text>城市主页 · 行程与新建入口</text>
          <AppIcon name="chevron-right" :size="17" />
        </button>
        <view v-if="selectedCity.spotCount === 0 && selectedCity.foodCount === 0" class="sheet-empty">
          <text class="sheet-empty-title">这座城市还没有景点或美食内容</text>
          <text class="sheet-empty-text">可以先新建一条行程，或导入一份含这座城市内容的 Trip Pack。</text>
          <view class="sheet-empty-actions">
            <button class="sheet-main focus-ring" @click="createTripFromSheet">
              <AppIcon name="plus" :size="16" />
              <text>新建行程</text>
            </button>
            <button class="sheet-secondary compact focus-ring" @click="importFromSheet">
              <AppIcon name="upload" :size="16" />
              <text>导入 Trip Pack</text>
            </button>
          </view>
        </view>
        <text v-else-if="selectedCity.spotCount === 0 || selectedCity.foodCount === 0" class="assistive">
          暂无所选分类的内容，对应入口已置灰；导入含该内容的 Trip Pack 后会出现。
        </text>
        <text class="sheet-footnote">统计来自该城市全部行程；点亮需存在已完成行程。地图点位不是导航数据。</text>
      </template>
    </AppSheet>

    <AppSheet
      :open="aboutMapOpen"
      title="关于地图"
      subtitle="中国足迹地图 · 离线官方底图"
      @close="aboutMapOpen = false"
    >
      <view class="about-map-grid">
        <view class="about-map-row"><text>底图名称</text><text>{{ mapManifest.sourceName }}</text></view>
        <view class="about-map-row"><text>审图号</text><text>{{ mapManifest.reviewNumber }}</text></view>
        <view class="about-map-row"><text>数据版本</text><text>{{ mapManifest.sourceVersion }}</text></view>
        <view class="about-map-row"><text>坐标系统</text><text>{{ mapManifest.crs }}</text></view>
        <view class="about-map-row"><text>简化</text><text>{{ mapManifest.simplified ? '有简化' : '未简化，原样使用官方几何' }}</text></view>
        <view class="about-map-row"><text>使用边界</text><text>{{ mapManifest.license }}</text></view>
      </view>
      <text class="detail-text">
        全国视图显示省级区域、已点亮与计划中城市、省级点亮计数；点省下钻到该省全部地级及以上城市。地图数据打包在应用内，不请求在线瓦片或字体。
      </text>
      <text class="detail-source">来源：{{ mapManifest.sourceUrl }}</text>
      <text class="detail-source tabular">文件 SHA-256：{{ mapManifest.sha256 }}</text>
    </AppSheet>

    <AppTabBar active="footprints" />
  </view>
</template>

<style scoped>
.guide-entry {
  min-height: 48px;
  padding: 0 var(--space-3);
  border-radius: var(--radius-pill);
  background: var(--primary);
  color: var(--bg);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  font-weight: 600;
  white-space: nowrap;
}
.guide-entry:active {
  background: var(--primary-pressed);
}
.bar-button {
  width: 48px;
  height: 48px;
  border-radius: var(--radius-pill);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-1);
}
.page-stack {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  padding-bottom: var(--space-8);
}
.hero {
  position: relative;
  overflow: hidden;
  padding: var(--space-5);
  color: var(--text-1);
  background:
    radial-gradient(circle at 95% 0%, color-mix(in srgb, var(--primary-weak) 88%, transparent), transparent 45%),
    var(--surface);
}
.hero-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.hero-eyebrow {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.status-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 9px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.status-chip.done {
  background: var(--accent-weak);
  color: var(--accent);
}
.status-chip.planned {
  background: color-mix(in srgb, var(--warning) 14%, var(--surface));
  color: var(--warning);
}
.status-chip.active {
  background: var(--primary-weak);
  color: var(--primary);
}
.status-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: currentColor;
}
.hero-city {
  display: block;
  margin-top: var(--space-5);
  color: var(--primary);
  font-size: var(--text-display);
  line-height: var(--leading-display);
  font-weight: 600;
  letter-spacing: 0.06em;
}
.hero-title {
  display: block;
  margin-top: 2px;
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
}
.hero-date {
  display: block;
  margin-top: var(--space-2);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.hero-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin-top: var(--space-4);
  position: relative;
  z-index: 1;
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
  gap: 7px;
  font-weight: 600;
}
.primary-button:active {
  background: var(--primary-pressed);
}
.ghost-button {
  min-height: 48px;
  padding: 0 var(--space-3);
  border-radius: var(--radius-pill);
  display: inline-flex;
  align-items: center;
  gap: 2px;
  color: var(--text-2);
}
.hero-ornament {
  position: absolute;
  right: -60px;
  bottom: -90px;
  width: 250px;
  height: 250px;
  pointer-events: none;
  opacity: 0.7;
}
.ornament-arc {
  position: absolute;
  border-radius: var(--radius-pill);
  border: 1px solid color-mix(in srgb, var(--primary) 22%, transparent);
}
.arc-one {
  inset: 0;
}
.arc-two {
  inset: 27px;
  border-style: dashed;
  border-color: color-mix(in srgb, var(--accent) 25%, transparent);
}
.ornament-dot {
  position: absolute;
  border-radius: var(--radius-pill);
}
.dot-one {
  top: 38px;
  left: 50px;
  width: 10px;
  height: 10px;
  background: var(--accent);
}
.dot-two {
  right: 44px;
  bottom: 46px;
  width: 7px;
  height: 7px;
  background: var(--primary);
}
.stats {
  display: flex;
  align-items: stretch;
  padding: var(--space-4) var(--space-2);
  box-shadow: var(--shadow-soft);
}
.stat {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}
.stat-value {
  font-size: var(--text-title);
  line-height: var(--leading-title);
  font-weight: 600;
  color: var(--text-1);
}
.stat-label {
  color: var(--text-2);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  white-space: nowrap;
}
.stat-divider {
  width: 1px;
  background: var(--border);
  margin: 4px 0;
}
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
.section-anchor {
  scroll-margin-top: var(--space-4);
}
.section-title-wrap,
.explore-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.section-title {
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
}
.section-caption {
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.text-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 48px;
  padding: 0 var(--space-1);
  color: var(--primary);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  font-weight: 500;
}
.map-card {
  overflow: hidden;
  padding: var(--space-4);
  background:
    linear-gradient(color-mix(in srgb, var(--surface) 92%, transparent), color-mix(in srgb, var(--surface) 92%, transparent)),
    radial-gradient(circle at 10% 10%, var(--surface-2), transparent 45%);
}
.map-topline {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.map-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--text-2);
  font-size: var(--text-caption);
}
.map-scale {
  color: var(--text-3);
  font-size: var(--text-micro);
}
.map-disabled {
  min-height: 230px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  padding: var(--space-4) var(--space-2);
  text-align: center;
}
.map-icon-wrap {
  width: 68px;
  height: 68px;
  border-radius: var(--radius-xl);
  background: var(--surface-2);
  border: 1px dashed var(--border);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-2);
}
.map-title {
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
}
.map-description {
  max-width: 320px;
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.map-actions {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: 2px;
}
.secondary-button {
  min-height: 48px;
  padding: 0 var(--space-4);
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  background: var(--surface);
  color: var(--text-1);
  font-size: var(--text-caption);
  font-weight: 500;
}
.legend {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4);
  padding: var(--space-3) 0;
  border-top: 1px solid var(--border);
}
.legend-item {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-2);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.legend-dot {
  width: 10px;
  height: 10px;
  border-radius: var(--radius-pill);
}
.legend-dot.lit {
  background: var(--map-lit);
}
.legend-dot.planned {
  border: 2px solid var(--map-planned);
}
.legend-badge {
  width: 18px;
  height: 18px;
  border-radius: var(--radius-pill);
  background: var(--map-province-badge-bg);
  color: var(--map-province-badge-text);
  font-size: 10px;
  line-height: 18px;
  text-align: center;
  font-weight: 600;
}
.map-source {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.city-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.city-row {
  width: 100%;
  min-height: 84px;
  padding: var(--space-3);
  display: flex;
  align-items: center;
  gap: var(--space-3);
  text-align: left;
  color: var(--text-1);
}
.city-row:active {
  background: var(--surface-2);
}
.city-symbol {
  flex: none;
  width: 46px;
  height: 46px;
  border-radius: var(--radius-md);
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--surface-2);
  color: var(--text-2);
}
.city-symbol.lit {
  background: var(--accent-weak);
  color: var(--accent);
}
.city-symbol.planned {
  background: color-mix(in srgb, var(--warning) 14%, var(--surface));
  color: var(--warning);
}
.city-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.city-name-row {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  min-width: 0;
}
.city-name {
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
}
.city-province {
  color: var(--text-3);
  font-size: var(--text-micro);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.city-meta {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.city-right {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: var(--space-2);
  color: var(--text-3);
}
.mini-state {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.mini-state.lit {
  color: var(--accent);
}
.empty-card {
  overflow: hidden;
}
.explore {
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.explore-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--text-2);
}
.search-box {
  min-height: 48px;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 0 var(--space-3);
  border-radius: var(--radius-md);
  background: var(--surface-2);
  color: var(--text-2);
}
.search-input {
  flex: 1;
  min-width: 0;
  height: 44px;
  font-size: var(--text-body);
  color: var(--text-1);
  background: transparent;
}
.clear-button {
  width: 32px;
  height: 32px;
  border-radius: var(--radius-pill);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-2);
}
.search-results {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 360px;
  overflow-y: auto;
}
.search-row {
  width: 100%;
  min-height: 56px;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) 0;
  text-align: left;
  color: var(--text-1);
  border-bottom: 1px solid var(--border);
}
.search-row:last-child {
  border-bottom: 0;
}
.search-symbol {
  width: 36px;
  height: 36px;
  border-radius: var(--radius-md);
  background: var(--surface-2);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-2);
}
.search-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.search-name {
  font-weight: 600;
  font-size: var(--text-body);
  line-height: var(--leading-body);
}
.search-meta {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.search-code {
  color: var(--text-3);
  font-size: var(--text-caption);
}
.explore-hint {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.hint-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 10px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.map-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-1);
  font-size: var(--text-caption);
  font-weight: 600;
}
.province-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding-bottom: var(--space-2);
}
.back-chip {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-height: 48px;
  padding: 0 var(--space-2);
  margin-left: -8px;
  border-radius: var(--radius-pill);
  color: var(--primary);
  font-size: var(--text-caption);
  font-weight: 600;
}
.province-hint {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  text-align: right;
}
.map-stage {
  position: relative;
}
.map-loading {
  position: absolute;
  inset: 0;
  border-radius: var(--radius-lg);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  color: var(--text-2);
  background: color-mix(in srgb, var(--surface-2) 82%, transparent);
  backdrop-filter: blur(4px);
  font-size: var(--text-caption);
}
.map-loading :deep(svg) {
  animation: map-spin 1.2s linear infinite;
}
@keyframes map-spin {
  to { transform: rotate(360deg); }
}
.map-error {
  min-height: 280px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
}
.legend-dot.unlit {
  width: 8px;
  height: 8px;
  background: var(--map-unlit);
}
.map-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  padding: 0 var(--space-1) var(--space-1);
  border-top: 1px solid var(--border);
  padding-top: var(--space-2);
}
.map-info-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 48px;
  padding: 0 var(--space-1);
  color: var(--text-2);
  font-size: var(--text-caption);
}
.map-foot-note {
  color: var(--text-3);
  font-size: var(--text-micro);
}
.sheet-city-stats {
  display: flex;
  gap: var(--space-6);
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-md);
  background: var(--surface-2);
}
.sheet-city-stat {
  display: flex;
  flex-direction: column;
  gap: 1px;
  color: var(--text-2);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.sheet-city-value {
  color: var(--text-1);
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
}
.sheet-actions {
  display: flex;
  gap: var(--space-2);
  margin-top: var(--space-1);
}
.sheet-main {
  flex: 1;
  min-height: 48px;
  padding: 0 var(--space-3);
  border-radius: var(--radius-pill);
  background: var(--primary);
  color: #fff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  font-size: var(--text-caption);
  font-weight: 600;
}
.sheet-main.food {
  background: var(--accent);
}
.sheet-main:disabled,
.sheet-main[disabled] {
  background: var(--surface-2);
  color: var(--text-3);
}
.sheet-secondary {
  min-height: 48px;
  padding: 0 var(--space-4);
  border-radius: var(--radius-pill);
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-1);
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: var(--text-caption);
  font-weight: 500;
}
.sheet-secondary.compact {
  padding: 0 var(--space-3);
}
.sheet-empty {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3);
  border-radius: var(--radius-md);
  background: var(--surface-2);
}
.sheet-empty-title {
  color: var(--text-1);
  font-size: var(--text-body);
  line-height: var(--leading-body);
  font-weight: 600;
}
.sheet-empty-text {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.sheet-empty-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: var(--space-1);
}
.sheet-empty-actions .sheet-main {
  flex: 1 1 112px;
}
.sheet-empty-actions .sheet-secondary {
  flex: 1 1 140px;
}
.sheet-footnote {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.about-map-grid {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  overflow: hidden;
}
.about-map-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3);
  border-top: 1px solid var(--border);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.about-map-row:first-child {
  border-top: 0;
}
.about-map-row text:first-child {
  flex: none;
  color: var(--text-3);
}
.about-map-row text:last-child {
  color: var(--text-2);
  text-align: right;
  word-break: break-word;
}
.detail-text {
  color: var(--text-1);
  font-size: var(--text-body);
  line-height: var(--leading-body);
}
.detail-source {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: 1.6;
  word-break: break-all;
}
</style>
