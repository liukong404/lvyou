<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { DayItem, Poi, Transit } from '@lvyou/core';
import AppBar from '../../components/AppBar.vue';
import AppIcon from '../../components/AppIcon.vue';
import AppSheet from '../../components/AppSheet.vue';
import AppTabBar from '../../components/AppTabBar.vue';
import StateView from '../../components/StateView.vue';
import { downloadBytes, buildTripPackZip } from '../../data/pack-io';
import { useTravelStore } from '../../stores/travel';
import { formatDateRange, formatDateShort, weekdayOf } from '../../utils/date';
import { openExternalNavigation } from '../../services/external-nav';

interface TimelineItem {
  item: DayItem;
  poi: Poi;
  index: number;
}

const store = useTravelStore();
const activeDay = ref(1);
const selectedPoi = ref<Poi | null>(null);
const editOpen = ref(false);
const editTitle = ref('');
const editStartDate = ref('');
const editEndDate = ref('');
const editErrors = ref<string[]>([]);
const exportBusy = ref(false);

const pack = computed(() => store.currentPack);
const trip = computed(() => pack.value?.trip ?? null);
const tripId = computed(() => trip.value?.id ?? '');
const days = computed(() => pack.value?.days ?? []);
const currentDay = computed(
  () => days.value.find((day) => day.index === activeDay.value) ?? days.value[0] ?? null,
);
const checkedCount = computed(() => {
  if (!trip.value) return 0;
  return Object.keys(store.checkins[trip.value.id] ?? {}).length;
});
const timelineItems = computed<TimelineItem[]>(() => {
  if (!pack.value || !currentDay.value) return [];
  const byId = new Map(pack.value.pois.map((poi) => [poi.id, poi]));
  const result: TimelineItem[] = [];
  currentDay.value.items.forEach((item, index) => {
    const poi = byId.get(item.poiId);
    if (poi) result.push({ item, poi, index });
  });
  return result;
});
const selectedSource = computed(() => {
  if (!pack.value || !selectedPoi.value) return '';
  return pack.value.sources.find((source) => source.id === selectedPoi.value?.sourceId)?.ref ?? '';
});

watch(
  days,
  (nextDays) => {
    if (nextDays.length > 0 && !nextDays.some((day) => day.index === activeDay.value)) {
      activeDay.value = nextDays[0]!.index;
    }
  },
  { immediate: true },
);

watch(
  trip,
  (nextTrip) => {
    if (nextTrip && nextTrip.startDate !== editStartDate.value) {
      editStartDate.value = nextTrip.startDate;
      editEndDate.value = nextTrip.endDate;
      editTitle.value = nextTrip.title;
    }
  },
  { immediate: true, deep: true },
);

function statusLabel(status: string): string {
  return status === 'completed' ? '已完成' : status === 'ongoing' ? '进行中' : '计划中';
}

function statusClass(status: string): string {
  return status === 'completed' ? 'done' : status === 'ongoing' ? 'active' : 'planned';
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

function isChecked(poiId: string): boolean {
  return Boolean(trip.value && store.checkins[trip.value.id]?.[poiId]);
}

function toggleCheckin(poiId: string): void {
  if (!trip.value) return;
  store.toggleCheckin(trip.value.id, poiId);
}

function transitText(transit: Transit | null): string {
  if (!transit) return '';
  const mode = transit.mode === 'walk' ? '步行' : transit.mode === 'taxi' ? '打车' : '地铁';
  return `${mode} ${transit.minutes} 分钟${transit.note ? ` · ${transit.note}` : ''}`;
}

function dayDate(index: number): string {
  if (!trip.value) return '';
  const start = new Date(`${trip.value.startDate}T00:00:00`);
  if (Number.isNaN(start.getTime())) return '';
  start.setDate(start.getDate() + index - 1);
  const month = String(start.getMonth() + 1).padStart(2, '0');
  const day = String(start.getDate()).padStart(2, '0');
  return `${start.getFullYear()}-${month}-${day}`;
}

function completeTrip(): void {
  if (!pack.value) return;
  const cityName = pack.value.city.name;
  uni.showModal({
    title: '完成这次旅行？',
    content: `完成后${cityName}将点亮，足迹统计会更新；仍可以恢复为计划中。`,
    confirmText: '完成旅行',
    success: (result) => {
      if (!result.confirm || !trip.value) return;
      if (store.completeTrip(trip.value.id)) {
        uni.showToast({ title: `${cityName}已点亮`, icon: 'none' });
      }
    },
  });
}

function startTrip(): void {
  if (!trip.value) return;
  if (store.setTripStatus(trip.value.id, 'ongoing')) {
    uni.showToast({ title: '已开始旅行', icon: 'none' });
  }
}

function reopenTrip(): void {
  if (!trip.value) return;
  if (store.reopenTrip(trip.value.id)) {
    uni.showToast({ title: '已恢复为计划中', icon: 'none' });
  }
}

function openEdit(): void {
  if (!trip.value) return;
  editTitle.value = trip.value.title;
  editStartDate.value = trip.value.startDate;
  editEndDate.value = trip.value.endDate;
  editErrors.value = [];
  editOpen.value = true;
}

function saveEdit(): void {
  if (!trip.value) return;
  const errors = store.updateTripMeta(trip.value.id, {
    title: editTitle.value,
    startDate: editStartDate.value,
    endDate: editEndDate.value,
  });
  editErrors.value = errors;
  if (errors.length === 0) {
    editOpen.value = false;
    uni.showToast({ title: '已保存行程', icon: 'none' });
  }
}

function onStartDateChange(event: { detail: { value: string } }): void {
  editStartDate.value = event.detail.value;
}

function onEndDateChange(event: { detail: { value: string } }): void {
  editEndDate.value = event.detail.value;
}

async function exportCurrent(): Promise<void> {
  if (!pack.value || !trip.value || exportBusy.value) return;
  exportBusy.value = true;
  try {
    const exported = store.exportPack(trip.value.id);
    if (!exported) throw new Error('当前行程不存在');
    const result = await buildTripPackZip(exported, (path) =>
      store.imageUrl(trip.value!.id, path),
    );
    if (!result.bytes) {
      uni.showModal({ title: '导出失败', content: result.errors.join('\n'), showCancel: false });
      return;
    }
    downloadBytes(
      result.bytes,
      `${exported.city.name}-${exported.trip.startDate}.lvpack`,
      'application/zip',
    );
    uni.showToast({ title: '已导出 Trip Pack', icon: 'none' });
  } catch (error) {
    uni.showModal({
      title: '导出失败',
      content: error instanceof Error ? error.message : String(error),
      showCancel: false,
    });
  } finally {
    exportBusy.value = false;
  }
}

function deleteTrip(): void {
  if (!trip.value) return;
  const title = trip.value.title;
  uni.showModal({
    title: '删除这条行程？',
    content: `“${title}”会从本机删除，打卡和备忘也会一并清理。`,
    confirmText: '删除',
    confirmColor: '#C0362C',
    success: (result) => {
      if (result.confirm && store.deleteTrip(tripId.value)) {
        uni.showToast({ title: '行程已删除', icon: 'none' });
        uni.reLaunch({ url: '/pages/footprints/index' });
      }
    },
  });
}

function goHome(): void {
  uni.reLaunch({ url: '/pages/footprints/index' });
}

function navigateToPoi(): void {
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
    <view class="mobile-frame trip-page">
      <AppBar title="行程" :subtitle="pack ? `${pack.city.name} · ${pack.trip.title}` : '还没有当前行程'">
        <template #actions>
          <button v-if="pack" class="bar-button focus-ring" aria-label="导出行程" :disabled="exportBusy" @click="exportCurrent">
            <AppIcon name="download" :size="20" />
          </button>
          <button v-if="pack" class="bar-button focus-ring" aria-label="编辑行程" @click="openEdit">
            <AppIcon name="pencil" :size="20" />
          </button>
        </template>
      </AppBar>

      <view v-if="pack && trip" class="page-pad page-stack">
        <view class="trip-hero card">
          <view class="trip-hero-top">
            <view class="trip-kicker">
              <AppIcon name="calendar-days" :size="15" />
              <text>{{ weekdayOf(trip.startDate) }}出发 · {{ days.length || 3 }} 天</text>
            </view>
            <view class="trip-status" :class="statusClass(trip.status)">{{ statusLabel(trip.status) }}</view>
          </view>
          <text class="trip-title">{{ trip.title }}</text>
          <text class="trip-date tabular">{{ formatDateRange(trip.startDate, trip.endDate) }}</text>
          <view class="trip-stat-row">
            <view class="trip-stat"><text class="trip-stat-value tabular">{{ pack.pois.length }}</text><text>地点</text></view>
            <view class="trip-stat"><text class="trip-stat-value tabular">{{ pack.foods.length }}</text><text>美食</text></view>
            <view class="trip-stat"><text class="trip-stat-value tabular">{{ checkedCount }}</text><text>已打卡</text></view>
            <view class="trip-stat"><text class="trip-stat-value tabular">{{ pack.revision }}</text><text>修订</text></view>
          </view>
          <view class="trip-actions">
            <button v-if="trip.status === 'completed'" class="secondary-button focus-ring" @click="reopenTrip">
              <AppIcon name="rotate-cw" :size="16" />
              <text>恢复为计划中</text>
            </button>
            <template v-else>
              <button v-if="trip.status === 'planning'" class="secondary-button focus-ring" @click="startTrip">
                <AppIcon name="route" :size="16" />
                <text>开始旅行</text>
              </button>
              <button class="primary-button focus-ring" @click="completeTrip">
                <AppIcon name="flame" :size="16" />
                <text>完成旅行</text>
              </button>
            </template>
          </view>
        </view>

        <view v-if="days.length > 0" class="day-tabs" role="tablist" aria-label="按天行程">
          <button
            v-for="day in days"
            :key="day.index"
            class="day-tab focus-ring"
            :class="{ active: activeDay === day.index }"
            @click="activeDay = day.index"
          >
            <text class="day-tab-number">Day {{ day.index }}</text>
            <text class="day-tab-date tabular">{{ formatDateShort(dayDate(day.index)) }} · {{ weekdayOf(dayDate(day.index)) }}</text>
          </button>
        </view>

        <view v-if="currentDay" class="day-head">
          <view>
            <text class="day-title">第 {{ currentDay.index }} 天</text>
            <text class="day-subtitle">{{ currentDay.items.length }} 个安排</text>
          </view>
          <view class="day-progress">
            <AppIcon name="check-circle" :size="14" />
            <text>{{ currentDay.items.filter((item) => isChecked(item.poiId)).length }} / {{ currentDay.items.length }}</text>
          </view>
        </view>

        <view v-if="currentDay && timelineItems.length > 0" class="timeline">
          <view v-for="row in timelineItems" :key="`${row.item.poiId}:${row.index}`" class="timeline-row">
            <view class="timeline-rail">
              <view class="timeline-dot" :class="{ done: isChecked(row.poi.id), food: row.poi.cat === 'food' }">
                <text class="tabular">{{ row.index + 1 }}</text>
              </view>
              <view v-if="row.index < timelineItems.length - 1" class="timeline-line" />
            </view>
            <view class="timeline-card card">
              <view class="timeline-card-top">
                <button class="timeline-main focus-ring" @click="selectedPoi = row.poi">
                  <view class="timeline-time-row">
                    <text class="timeline-time tabular">{{ row.item.time ?? '任意时间' }}</text>
                    <view class="category-tag">
                      <AppIcon :name="categoryIcon(row.poi.cat)" :size="13" />
                      <text>{{ categoryLabel(row.poi.cat) }}</text>
                    </view>
                    <text v-if="row.poi.district" class="timeline-district">{{ row.poi.district }}</text>
                  </view>
                  <text class="timeline-name" :class="{ crossed: isChecked(row.poi.id) }">{{ row.poi.name }}</text>
                  <text v-if="row.poi.intro" class="timeline-intro">{{ row.poi.intro }}</text>
                  <view v-if="row.item.transit" class="transit-badge">
                    <AppIcon :name="row.item.transit.mode === 'walk' ? 'footprints' : row.item.transit.mode === 'taxi' ? 'car' : 'train-front'" :size="13" />
                    <text>{{ transitText(row.item.transit) }}</text>
                  </view>
                </button>
                <button
                  class="check-button focus-ring"
                  :class="{ checked: isChecked(row.poi.id) }"
                  :aria-label="isChecked(row.poi.id) ? `取消${row.poi.name}打卡` : `打卡${row.poi.name}`"
                  @click="toggleCheckin(row.poi.id)"
                >
                  <AppIcon :name="isChecked(row.poi.id) ? 'check-circle' : 'circle-dashed'" :size="22" />
                </button>
              </view>
              <view class="reorder-row">
                <view class="reorder-label">
                  <AppIcon name="grip-vertical" :size="15" />
                  <text>调整顺序</text>
                </view>
                <view class="reorder-buttons">
                  <button
                    class="reorder-button focus-ring"
                    aria-label="上移"
                    :disabled="row.index === 0"
                    @click="store.reorderDayItem(trip.id, currentDay.index, row.index, -1)"
                  >
                    <AppIcon name="arrow-up" :size="15" />
                  </button>
                  <button
                    class="reorder-button focus-ring"
                    aria-label="下移"
                    :disabled="row.index === timelineItems.length - 1"
                    @click="store.reorderDayItem(trip.id, currentDay.index, row.index, 1)"
                  >
                    <AppIcon name="arrow-down" :size="15" />
                  </button>
                </view>
              </view>
            </view>
          </view>
        </view>
        <view v-else class="empty-card card">
          <StateView
            kind="empty"
            title="这一天还没有安排"
            description="当前版本可以从 Trip Pack 导入内容；后续会补上 App 内新增地点。"
          />
        </view>

        <view class="danger-zone">
          <button class="danger-link focus-ring" @click="deleteTrip">
            <AppIcon name="trash-2" :size="15" />
            <text>删除这条行程</text>
          </button>
        </view>
      </view>

      <view v-else class="page-pad">
        <StateView
          kind="empty"
          title="还没有当前行程"
          description="去足迹页选一座城市，或者导入一份 Trip Pack。"
          action-label="回到足迹"
          @action="goHome"
        />
      </view>
    </view>
    <AppTabBar active="trips" />

    <AppSheet :open="selectedPoi !== null" :title="selectedPoi?.name ?? ''" :subtitle="selectedPoi ? `${categoryLabel(selectedPoi.cat)}${selectedPoi.district ? ` · ${selectedPoi.district}` : ''}` : ''" @close="selectedPoi = null">
      <template v-if="selectedPoi">
        <view class="detail-tags">
          <text v-for="tag in selectedPoi.tags" :key="tag" class="detail-tag">{{ tag }}</text>
        </view>
        <text v-if="selectedPoi.intro" class="detail-text">{{ selectedPoi.intro }}</text>
        <view v-if="selectedPoi.tips" class="detail-note">
          <AppIcon name="info" :size="16" />
          <text>{{ selectedPoi.tips }}</text>
        </view>
        <view v-if="selectedPoi.ticket || selectedPoi.hours" class="detail-grid">
          <view v-if="selectedPoi.ticket" class="detail-cell">
            <AppIcon name="ticket" :size="16" />
            <view><text class="detail-label">门票</text><text class="detail-value">{{ selectedPoi.ticket }}</text></view>
          </view>
          <view v-if="selectedPoi.hours" class="detail-cell">
            <AppIcon name="clock" :size="16" />
            <view><text class="detail-label">时间</text><text class="detail-value">{{ selectedPoi.hours }}</text></view>
          </view>
        </view>
        <text v-if="selectedSource" class="detail-source">来源：{{ selectedSource }}</text>
        <view class="sheet-actions">
          <button class="primary-button focus-ring" :disabled="selectedPoi.geo === 'unknown' || selectedPoi.lng == null || selectedPoi.lat == null" @click="navigateToPoi">
            <AppIcon name="navigation" :size="16" />
            <text>{{ selectedPoi.geo === 'unknown' || selectedPoi.lng == null ? '缺少坐标，无法导航' : '打开外部导航' }}</text>
          </button>
          <button class="secondary-button focus-ring" @click="selectedPoi = null">关闭</button>
        </view>
      </template>
    </AppSheet>

    <AppSheet :open="editOpen" title="编辑行程" subtitle="改标题、日期或让行程重新回到计划中" @close="editOpen = false">
      <view class="form">
        <text class="field-label">行程标题</text>
        <input v-model="editTitle" class="field-input" type="text" :maxlength="80" placeholder="例如：重庆元旦3天2夜" />
        <view class="date-row">
          <view class="date-field">
            <text class="field-label">开始日期</text>
            <picker mode="date" :value="editStartDate" @change="onStartDateChange">
              <view class="date-picker">{{ editStartDate }} <AppIcon name="calendar-days" :size="15" /></view>
            </picker>
          </view>
          <view class="date-field">
            <text class="field-label">结束日期</text>
            <picker mode="date" :value="editEndDate" @change="onEndDateChange">
              <view class="date-picker">{{ editEndDate }} <AppIcon name="calendar-days" :size="15" /></view>
            </picker>
          </view>
        </view>
        <view v-if="editErrors.length > 0" class="form-error">
          <AppIcon name="circle-alert" :size="16" />
          <text>{{ editErrors[0] }}</text>
        </view>
        <view class="sheet-actions">
          <button class="primary-button focus-ring" @click="saveEdit">保存</button>
          <button class="secondary-button focus-ring" @click="editOpen = false">取消</button>
        </view>
      </view>
    </AppSheet>
  </view>
</template>

<style scoped>
.trip-page { padding-bottom: var(--space-8); }
.bar-button {
  width: 48px; height: 48px; border-radius: var(--radius-pill);
  display: inline-flex; align-items: center; justify-content: center; color: var(--text-1);
}
.page-stack { display: flex; flex-direction: column; gap: var(--space-4); padding-top: var(--space-2); }
.trip-hero {
  padding: var(--space-5);
  background: radial-gradient(circle at 100% 0%, var(--accent-weak), transparent 48%), var(--surface);
}
.trip-hero-top { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.trip-kicker { display: inline-flex; align-items: center; gap: 5px; color: var(--text-2); font-size: var(--text-caption); line-height: var(--leading-caption); }
.trip-status { display: inline-flex; padding: 3px 10px; border-radius: var(--radius-pill); font-size: var(--text-caption); line-height: var(--leading-caption); background: color-mix(in srgb, var(--warning) 14%, var(--surface)); color: var(--warning); }
.trip-status.done { background: var(--accent-weak); color: var(--accent); }
.trip-status.active { background: var(--primary-weak); color: var(--primary); }
.trip-title { display: block; margin-top: var(--space-4); font-size: var(--text-title); line-height: var(--leading-title); font-weight: 600; }
.trip-date { display: block; margin-top: var(--space-1); color: var(--text-2); font-size: var(--text-caption); line-height: var(--leading-caption); }
.trip-stat-row { display: flex; gap: var(--space-6); margin-top: var(--space-4); padding-top: var(--space-3); border-top: 1px solid var(--border); }
.trip-stat { display: flex; flex-direction: column; gap: 1px; color: var(--text-2); font-size: var(--text-micro); line-height: var(--leading-micro); }
.trip-stat-value { color: var(--text-1); font-size: var(--text-headline); line-height: var(--leading-headline); font-weight: 600; }
.trip-actions, .sheet-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-4); }
.primary-button {
  min-height: 48px; padding: 0 var(--space-4); border-radius: var(--radius-pill);
  background: var(--primary); color: #fff; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-size: var(--text-caption); font-weight: 600;
}
.primary-button:active { background: var(--primary-pressed); }
.primary-button:disabled,
.primary-button[disabled] { background: var(--surface-2); color: var(--text-3); }
.secondary-button {
  min-height: 48px; padding: 0 var(--space-4); border-radius: var(--radius-pill);
  border: 1px solid var(--border); background: var(--surface); color: var(--text-1);
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-size: var(--text-caption); font-weight: 500;
}
.day-tabs { display: flex; gap: var(--space-2); overflow-x: auto; padding-bottom: 2px; }
.day-tab {
  flex: 1 0 104px; min-height: 56px; padding: var(--space-2) var(--space-3); border-radius: var(--radius-md);
  border: 1px solid var(--border); background: var(--surface); display: flex; flex-direction: column; align-items: flex-start; gap: 2px; color: var(--text-2);
}
.day-tab.active { border-color: var(--primary); background: var(--primary-weak); color: var(--primary); }
.day-tab-number { font-size: var(--text-caption); font-weight: 600; line-height: var(--leading-caption); }
.day-tab-date { font-size: var(--text-micro); line-height: var(--leading-micro); }
.day-head { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--space-3); }
.day-title { display: block; font-size: var(--text-headline); line-height: var(--leading-headline); font-weight: 600; }
.day-subtitle { display: block; color: var(--text-3); font-size: var(--text-caption); line-height: var(--leading-caption); margin-top: 2px; }
.day-progress { display: inline-flex; align-items: center; gap: 5px; color: var(--accent); font-size: var(--text-caption); }
.timeline { display: flex; flex-direction: column; gap: 0; }
.timeline-row { display: flex; align-items: stretch; gap: var(--space-3); }
.timeline-rail { flex: none; width: 28px; display: flex; flex-direction: column; align-items: center; }
.timeline-dot { width: 26px; height: 26px; margin-top: var(--space-3); border-radius: var(--radius-pill); display: flex; align-items: center; justify-content: center; background: var(--surface); border: 1px solid var(--border); color: var(--text-2); font-size: var(--text-micro); font-weight: 600; }
.timeline-dot.done { background: var(--accent); border-color: var(--accent); color: #fff; }
.timeline-dot.food { border-color: var(--primary); color: var(--primary); }
.timeline-dot.food.done { background: var(--primary); color: #fff; }
.timeline-line { flex: 1; width: 1px; min-height: 20px; background: var(--border); }
.timeline-card { flex: 1; min-width: 0; margin-bottom: var(--space-3); overflow: hidden; }
.timeline-card-top { display: flex; align-items: flex-start; gap: var(--space-2); padding: var(--space-3) var(--space-3) 0; }
.timeline-main { flex: 1; min-width: 0; padding: 0; text-align: left; color: var(--text-1); display: flex; flex-direction: column; gap: 5px; }
.timeline-time-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.timeline-time { color: var(--text-1); font-size: var(--text-caption); line-height: var(--leading-caption); font-weight: 600; }
.category-tag { display: inline-flex; align-items: center; gap: 3px; padding: 2px 6px; border-radius: var(--radius-sm); background: var(--surface-2); color: var(--text-2); font-size: var(--text-micro); line-height: var(--leading-micro); }
.timeline-district { margin-left: auto; color: var(--text-3); font-size: var(--text-micro); line-height: var(--leading-micro); white-space: nowrap; }
.timeline-name { font-size: var(--text-headline); line-height: var(--leading-headline); font-weight: 600; }
.timeline-name.crossed { color: var(--text-3); text-decoration: line-through; text-decoration-thickness: 1px; }
.timeline-intro { color: var(--text-2); font-size: var(--text-caption); line-height: var(--leading-caption); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.transit-badge { align-self: flex-start; display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border-radius: var(--radius-sm); background: var(--accent-weak); color: var(--accent); font-size: var(--text-micro); line-height: var(--leading-micro); }
.check-button { flex: none; width: 48px; height: 48px; margin-top: -6px; margin-right: -6px; border-radius: var(--radius-pill); display: inline-flex; align-items: center; justify-content: center; color: var(--text-3); }
.check-button.checked { color: var(--accent); }
.reorder-row { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); padding: var(--space-1) var(--space-2) var(--space-2) var(--space-3); margin-top: var(--space-2); border-top: 1px solid var(--border); color: var(--text-3); }
.reorder-label { display: inline-flex; align-items: center; gap: 4px; font-size: var(--text-micro); line-height: var(--leading-micro); }
.reorder-buttons { display: flex; gap: 2px; }
.reorder-button { width: 44px; height: 44px; display: inline-flex; align-items: center; justify-content: center; border-radius: var(--radius-md); color: var(--text-2); }
.reorder-button:active { background: var(--surface-2); }
.reorder-button:disabled,
.reorder-button[disabled] { color: var(--border); }
.empty-card { overflow: hidden; }
.danger-zone { display: flex; justify-content: center; padding-top: var(--space-2); }
.danger-link { display: inline-flex; align-items: center; gap: 5px; min-height: 48px; padding: 0 var(--space-3); color: var(--error); font-size: var(--text-caption); }
.detail-tags { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.detail-tag { padding: 4px 9px; border-radius: var(--radius-sm); background: var(--surface-2); color: var(--text-2); font-size: var(--text-caption); line-height: var(--leading-caption); }
.detail-text { color: var(--text-1); font-size: var(--text-body); line-height: var(--leading-body); }
.detail-note { display: flex; align-items: flex-start; gap: var(--space-2); padding: var(--space-3); border-radius: var(--radius-md); background: var(--surface-2); color: var(--text-2); font-size: var(--text-caption); line-height: var(--leading-caption); }
.detail-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-2); }
.detail-cell { display: flex; align-items: flex-start; gap: var(--space-2); padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-md); color: var(--text-2); }
.detail-label { display: block; color: var(--text-3); font-size: var(--text-micro); line-height: var(--leading-micro); }
.detail-value { display: block; color: var(--text-1); font-size: var(--text-caption); line-height: var(--leading-caption); }
.detail-source { color: var(--text-3); font-size: var(--text-micro); line-height: 1.6; word-break: break-all; }
.form { display: flex; flex-direction: column; gap: var(--space-2); }
.field-label { color: var(--text-2); font-size: var(--text-caption); line-height: var(--leading-caption); }
.field-input { min-height: 48px; padding: 0 var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface-2); color: var(--text-1); font-size: var(--text-body); }
.date-row { display: flex; gap: var(--space-3); }
.date-field { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--space-1); }
.date-picker { min-height: 48px; padding: 0 var(--space-3); display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface-2); color: var(--text-1); font-size: var(--text-caption); }
.form-error { display: flex; align-items: flex-start; gap: 5px; color: var(--error); font-size: var(--text-caption); line-height: var(--leading-caption); }
</style>
