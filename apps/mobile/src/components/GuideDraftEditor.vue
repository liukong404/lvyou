<script setup lang="ts">
import { computed, ref } from 'vue';
import { isValidTime } from '@lvyou/core';
import type { PoiCategory, TripPack } from '@lvyou/core';
import AppIcon from './AppIcon.vue';
import {
  addDraftDayItem,
  addDraftFood,
  addDraftPoi,
  moveDraftDayItem,
  removeDraftDayItem,
  removeDraftFood,
  removeDraftPoi,
  setDraftDayItemTime,
  updateDraftFood,
  updateDraftPoi,
  updateDraftTripMeta,
} from '../utils/guide-draft';

const props = defineProps<{
  pack: TripPack;
}>();

const emit = defineEmits<{
  (event: 'change', pack: TripPack): void;
}>();

const categoryOptions: Array<{ value: PoiCategory; label: string }> = [
  { value: 'spot', label: '景点' },
  { value: 'food', label: '美食' },
  { value: 'transit', label: '交通' },
  { value: 'stay', label: '住宿' },
  { value: 'other', label: '其他' },
];

const orderedDays = computed(() => [...props.pack.days].sort((left, right) => left.index - right.index));
const foodPoiChoices = computed(() =>
  props.pack.pois.filter(
    (poi) => poi.cat === 'food' && !props.pack.foods.some((food) => food.poiId === poi.id),
  ),
);

const expandedPoiId = ref<string | null>(null);
const expandedFoodIndex = ref<number | null>(null);
const newPoiName = ref('');
const newPoiCat = ref<PoiCategory>('spot');

function eventValue(event: unknown): string {
  const detail = (event as { detail?: { value?: unknown } } | undefined)?.detail;
  return typeof detail?.value === 'string' ? detail.value : '';
}

function eventIndex(event: unknown): number {
  const detail = (event as { detail?: { value?: unknown } } | undefined)?.detail;
  return typeof detail?.value === 'number' ? detail.value : Number(detail?.value);
}

function emitChange(next: TripPack): void {
  emit('change', next);
}

function categoryLabel(category: PoiCategory): string {
  return categoryOptions.find((item) => item.value === category)?.label ?? '其他';
}

function categoryIndex(category: PoiCategory): number {
  return Math.max(0, categoryOptions.findIndex((item) => item.value === category));
}

function poiName(poiId: string): string {
  return props.pack.pois.find((poi) => poi.id === poiId)?.name ?? poiId;
}

function onTitleInput(event: unknown): void {
  emitChange(updateDraftTripMeta(props.pack, { title: eventValue(event) }));
}

function onDateChange(field: 'startDate' | 'endDate', event: unknown): void {
  const value = eventValue(event);
  if (value) emitChange(updateDraftTripMeta(props.pack, { [field]: value }));
}

function onPoiField(poiId: string, field: 'name' | 'district' | 'ticket' | 'hours' | 'intro' | 'tips', event: unknown): void {
  emitChange(updateDraftPoi(props.pack, poiId, { [field]: eventValue(event) }));
}

function onPoiCategory(poiId: string, event: unknown): void {
  const category = categoryOptions[eventIndex(event)]?.value;
  if (category) emitChange(updateDraftPoi(props.pack, poiId, { cat: category }));
}

function onNewPoiCategory(event: unknown): void {
  newPoiCat.value = categoryOptions[eventIndex(event)]?.value ?? 'spot';
}

function onAddPoi(): void {
  const name = newPoiName.value.trim();
  if (!name) {
    uni.showToast({ title: '请填写地点名称', icon: 'none' });
    return;
  }
  emitChange(addDraftPoi(props.pack, { name, cat: newPoiCat.value }));
  newPoiName.value = '';
}

function removePoi(poiId: string): void {
  const name = poiName(poiId);
  uni.showModal({
    title: '移除这个地点？',
    content: `“${name}”会从地点列表移除，路线中的安排也会清理；美食条目保留为未关联状态。`,
    confirmText: '移除',
    success: (response) => {
      if (!response.confirm) return;
      if (expandedPoiId.value === poiId) expandedPoiId.value = null;
      emitChange(removeDraftPoi(props.pack, poiId));
    },
  });
}

function poiChoices(dayIndex: number): string[] {
  const day = props.pack.days.find((item) => item.index === dayIndex);
  const used = new Set(day?.items.map((item) => item.poiId) ?? []);
  return props.pack.pois.filter((poi) => !used.has(poi.id)).map((poi) => poi.name);
}

function poiChoicesForDay(dayIndex: number) {
  const day = props.pack.days.find((item) => item.index === dayIndex);
  const used = new Set(day?.items.map((item) => item.poiId) ?? []);
  return props.pack.pois.filter((poi) => !used.has(poi.id));
}

function onAddDayItem(dayIndex: number, event: unknown): void {
  const choice = poiChoicesForDay(dayIndex)[eventIndex(event)];
  if (!choice) return;
  emitChange(addDraftDayItem(props.pack, dayIndex, choice.id));
}

function onMoveDayItem(dayIndex: number, itemIndex: number, delta: -1 | 1): void {
  emitChange(moveDraftDayItem(props.pack, dayIndex, itemIndex, delta));
}

function onRemoveDayItem(dayIndex: number, itemIndex: number): void {
  emitChange(removeDraftDayItem(props.pack, dayIndex, itemIndex));
}

function onItemTime(dayIndex: number, itemIndex: number, event: unknown): void {
  const raw = eventValue(event).trim();
  if (raw && !isValidTime(raw)) {
    uni.showToast({ title: '时间格式应为 HH:mm，例如 09:30', icon: 'none' });
    return;
  }
  emitChange(setDraftDayItemTime(props.pack, dayIndex, itemIndex, raw || null));
}

function onAddFood(event: unknown): void {
  const choice = foodPoiChoices.value[eventIndex(event)];
  if (!choice) return;
  emitChange(addDraftFood(props.pack, choice.id));
}

function onFoodField(foodIndex: number, field: 'name' | 'price' | 'review', event: unknown): void {
  emitChange(updateDraftFood(props.pack, foodIndex, { [field]: eventValue(event) }));
}

function removeFood(foodIndex: number): void {
  if (expandedFoodIndex.value === foodIndex) expandedFoodIndex.value = null;
  emitChange(removeDraftFood(props.pack, foodIndex));
}
</script>

<template>
  <view class="editor-root">
    <view class="editor-tip">
      <AppIcon name="info" :size="16" />
      <text>修改只进入当前草稿；关闭后仍可在部署前保存校验。已保存的本地行程不会被自动改写。</text>
    </view>

    <view class="editor-section">
      <view class="section-heading">
        <AppIcon name="calendar-days" :size="18" />
        <text>行程信息</text>
      </view>
      <label class="editor-field">
        <text class="editor-label">标题</text>
        <input class="editor-input" :value="pack.trip.title" maxlength="80" @input="onTitleInput" />
      </label>
      <view class="date-grid">
        <picker class="date-field" mode="date" :value="pack.trip.startDate" @change="onDateChange('startDate', $event)">
          <text class="editor-label">出发日期</text>
          <view class="date-value">
            <AppIcon name="calendar-days" :size="15" />
            <text>{{ pack.trip.startDate }}</text>
          </view>
        </picker>
        <picker class="date-field" mode="date" :value="pack.trip.endDate" @change="onDateChange('endDate', $event)">
          <text class="editor-label">返回日期</text>
          <view class="date-value">
            <AppIcon name="calendar-days" :size="15" />
            <text>{{ pack.trip.endDate }}</text>
          </view>
        </picker>
      </view>
    </view>

    <view class="editor-section">
      <view class="section-heading">
        <AppIcon name="map-pin" :size="18" />
        <text>地点</text>
        <text class="section-count">{{ pack.pois.length }} 个</text>
      </view>
      <text v-if="pack.pois.length === 0" class="section-empty">还没有地点，可先在下方新增。</text>
      <view v-for="poi in pack.pois" :key="poi.id" class="poi-row">
        <view class="row-head">
          <view class="row-copy">
            <text class="row-title">{{ poi.name }}</text>
            <text class="row-meta">{{ categoryLabel(poi.cat) }}{{ poi.district ? ` · ${poi.district}` : '' }}</text>
          </view>
          <view class="row-actions">
            <button class="icon-button focus-ring" :aria-label="`编辑${poi.name}`" @click="expandedPoiId = expandedPoiId === poi.id ? null : poi.id">
              <AppIcon name="pencil" :size="16" />
            </button>
            <button class="icon-button danger focus-ring" :aria-label="`移除${poi.name}`" @click="removePoi(poi.id)">
              <AppIcon name="trash-2" :size="16" />
            </button>
          </view>
        </view>
        <view v-if="expandedPoiId === poi.id" class="edit-panel">
          <label class="editor-field">
            <text class="editor-label">名称</text>
            <input class="editor-input" :value="poi.name" maxlength="80" @input="onPoiField(poi.id, 'name', $event)" />
          </label>
          <label class="editor-field">
            <text class="editor-label">分类</text>
            <picker :range="categoryOptions" range-key="label" :value="categoryIndex(poi.cat)" @change="onPoiCategory(poi.id, $event)">
              <view class="select-value">
                <text>{{ categoryLabel(poi.cat) }}</text>
                <AppIcon name="chevron-down" :size="16" />
              </view>
            </picker>
          </label>
          <label class="editor-field">
            <text class="editor-label">区域</text>
            <input class="editor-input" :value="poi.district ?? ''" maxlength="40" @input="onPoiField(poi.id, 'district', $event)" />
          </label>
          <view class="date-grid">
            <label class="editor-field">
              <text class="editor-label">开放时间</text>
              <input class="editor-input" :value="poi.hours ?? ''" maxlength="200" @input="onPoiField(poi.id, 'hours', $event)" />
            </label>
            <label class="editor-field">
              <text class="editor-label">门票</text>
              <input class="editor-input" :value="poi.ticket ?? ''" maxlength="200" @input="onPoiField(poi.id, 'ticket', $event)" />
            </label>
          </view>
          <label class="editor-field">
            <text class="editor-label">简介</text>
            <textarea class="editor-textarea" :value="poi.intro ?? ''" maxlength="4000" @input="onPoiField(poi.id, 'intro', $event)" />
          </label>
          <label class="editor-field">
            <text class="editor-label">贴士</text>
            <textarea class="editor-textarea" :value="poi.tips ?? ''" maxlength="4000" @input="onPoiField(poi.id, 'tips', $event)" />
          </label>
        </view>
      </view>
      <view class="add-panel">
        <text class="editor-label">新增地点</text>
        <view class="add-row">
          <input v-model="newPoiName" class="editor-input add-name" placeholder="地点名称" maxlength="80" />
          <picker :range="categoryOptions" range-key="label" :value="categoryIndex(newPoiCat)" @change="onNewPoiCategory">
            <view class="select-value compact">
              <text>{{ categoryLabel(newPoiCat) }}</text>
              <AppIcon name="chevron-down" :size="15" />
            </view>
          </picker>
          <button class="secondary-button compact-button focus-ring" @click="onAddPoi">
            <AppIcon name="plus" :size="16" />
            <text>添加</text>
          </button>
        </view>
      </view>
    </view>

    <view class="editor-section">
      <view class="section-heading">
        <AppIcon name="route" :size="18" />
        <text>按天路线</text>
        <text class="section-count">{{ orderedDays.length }} 天</text>
      </view>
      <view v-for="day in orderedDays" :key="day.index" class="day-editor">
        <view class="day-editor-head">
          <text class="row-title">第 {{ day.index }} 天</text>
          <picker
            v-if="poiChoices(day.index).length > 0"
            :range="poiChoices(day.index)"
            @change="onAddDayItem(day.index, $event)"
          >
            <view class="add-link">
              <AppIcon name="plus" :size="14" />
              <text>添加地点</text>
            </view>
          </picker>
        </view>
        <text v-if="day.items.length === 0" class="section-empty">这一天还没有安排。</text>
        <view v-for="(item, itemIndex) in day.items" :key="`${item.poiId}-${itemIndex}`" class="route-row">
          <view class="route-copy">
            <text class="row-title">{{ poiName(item.poiId) }}</text>
            <input
              class="time-input"
              :value="item.time ?? ''"
              placeholder="时间 HH:mm"
              maxlength="5"
              @blur="onItemTime(day.index, itemIndex, $event)"
            />
          </view>
          <view class="row-actions">
            <button class="icon-button focus-ring" :disabled="itemIndex === 0" aria-label="上移" @click="onMoveDayItem(day.index, itemIndex, -1)">
              <AppIcon name="arrow-up" :size="16" />
            </button>
            <button class="icon-button focus-ring" :disabled="itemIndex === day.items.length - 1" aria-label="下移" @click="onMoveDayItem(day.index, itemIndex, 1)">
              <AppIcon name="arrow-down" :size="16" />
            </button>
            <button class="icon-button danger focus-ring" aria-label="移除安排" @click="onRemoveDayItem(day.index, itemIndex)">
              <AppIcon name="trash-2" :size="16" />
            </button>
          </view>
        </view>
      </view>
    </view>

    <view class="editor-section">
      <view class="section-heading">
        <AppIcon name="utensils-crossed" :size="18" />
        <text>美食</text>
        <text class="section-count">{{ pack.foods.length }} 条</text>
      </view>
      <text v-if="pack.foods.length === 0" class="section-empty">这份草稿还没有美食条目。</text>
      <view v-for="(food, foodIndex) in pack.foods" :key="`${food.name}-${foodIndex}`" class="food-edit-row">
        <view class="row-head">
          <view class="row-copy">
            <text class="row-title">{{ food.name }}</text>
            <text class="row-meta">{{ food.price || '未标注价格' }}{{ food.poiId ? ` · ${poiName(food.poiId)}` : '' }}</text>
          </view>
          <view class="row-actions">
            <button class="icon-button focus-ring" :aria-label="`编辑${food.name}`" @click="expandedFoodIndex = expandedFoodIndex === foodIndex ? null : foodIndex">
              <AppIcon name="pencil" :size="16" />
            </button>
            <button class="icon-button danger focus-ring" :aria-label="`移除${food.name}`" @click="removeFood(foodIndex)">
              <AppIcon name="trash-2" :size="16" />
            </button>
          </view>
        </view>
        <view v-if="expandedFoodIndex === foodIndex" class="edit-panel">
          <label class="editor-field">
            <text class="editor-label">名称</text>
            <input class="editor-input" :value="food.name" maxlength="80" @input="onFoodField(foodIndex, 'name', $event)" />
          </label>
          <label class="editor-field">
            <text class="editor-label">人均/价格</text>
            <input class="editor-input" :value="food.price ?? ''" maxlength="40" @input="onFoodField(foodIndex, 'price', $event)" />
          </label>
          <label class="editor-field">
            <text class="editor-label">短评</text>
            <textarea class="editor-textarea" :value="food.review ?? ''" maxlength="2000" @input="onFoodField(foodIndex, 'review', $event)" />
          </label>
        </view>
      </view>
      <view v-if="foodPoiChoices.length > 0" class="add-panel">
        <text class="editor-label">从美食地点补充条目</text>
        <picker :range="foodPoiChoices.map((poi) => poi.name)" @change="onAddFood">
          <view class="select-value">
            <text>选择美食地点</text>
            <AppIcon name="chevron-down" :size="16" />
          </view>
        </picker>
      </view>
    </view>
  </view>
</template>

<style scoped>
.editor-root {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding-bottom: var(--space-4);
}
.editor-tip {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-3);
  border-radius: var(--radius-md);
  background: var(--accent-weak);
  color: var(--accent);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.editor-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.section-heading {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--text-1);
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
}
.section-count {
  margin-left: auto;
  color: var(--text-3);
  font-size: var(--text-caption);
  font-weight: 400;
}
.section-empty {
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.editor-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.editor-label {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.editor-input,
.editor-textarea,
.select-value,
.date-value {
  min-height: 44px;
  width: 100%;
  box-sizing: border-box;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text-1);
  font-size: var(--text-body);
  line-height: var(--leading-body);
}
.editor-textarea {
  min-height: 84px;
  resize: vertical;
}
.select-value,
.date-value {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  color: var(--text-1);
}
.select-value.compact {
  min-width: 76px;
  width: auto;
  min-height: 40px;
  padding: var(--space-1) var(--space-2);
}
.date-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-2);
}
.date-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.date-value {
  justify-content: flex-start;
}
.poi-row,
.food-edit-row,
.day-editor,
.add-panel {
  padding: var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface);
}
.day-editor {
  background: var(--surface-2);
}
.row-head,
.route-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.row-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.row-title {
  color: var(--text-1);
  font-size: var(--text-body);
  line-height: var(--leading-body);
  font-weight: 600;
}
.row-meta {
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.row-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-1);
}
.icon-button {
  width: 44px;
  height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  background: var(--surface);
  color: var(--text-2);
}
.icon-button.danger {
  color: var(--error);
}
.icon-button[disabled] {
  opacity: 0.35;
}
.edit-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding-top: var(--space-3);
}
.add-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.add-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.add-name {
  flex: 1;
  min-width: 0;
  min-height: 40px;
}
.compact-button {
  flex: none;
  min-height: 40px;
  padding: var(--space-1) var(--space-3);
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  background: var(--surface);
  color: var(--text-1);
  font-size: var(--text-caption);
}
.day-editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}
.add-link {
  min-height: 40px;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: 0 var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--accent-weak);
  color: var(--accent);
  font-size: var(--text-caption);
}
.route-row {
  min-height: 56px;
  padding: var(--space-2);
  margin-top: var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--surface);
}
.route-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.time-input {
  min-height: 34px;
  width: 128px;
  padding: 2px var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  color: var(--text-2);
  font-size: var(--text-caption);
}
.food-edit-row {
  background: var(--surface-2);
}
@media (max-width: 360px) {
  .date-grid {
    grid-template-columns: 1fr;
  }
  .add-row {
    flex-wrap: wrap;
  }
  .add-name {
    flex-basis: 100%;
  }
}
</style>
