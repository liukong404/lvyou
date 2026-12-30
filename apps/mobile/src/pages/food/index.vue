<script setup lang="ts">
import { computed, ref } from 'vue';
import type { Food } from '@lvyou/core';
import AppBar from '../../components/AppBar.vue';
import AppIcon from '../../components/AppIcon.vue';
import AppSheet from '../../components/AppSheet.vue';
import AppTabBar from '../../components/AppTabBar.vue';
import FoodCard from '../../components/FoodCard.vue';
import StateView from '../../components/StateView.vue';
import { sourceLabel } from '../../data/selectors';
import { useTravelStore } from '../../stores/travel';

type FoodCategory = 'all' | 'hotpot' | 'snack' | 'dessert' | 'other';

const store = useTravelStore();
const query = ref('');
const category = ref<FoodCategory>('all');
const selectedFood = ref<Food | null>(null);

const filters: Array<{ key: FoodCategory; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'hotpot', label: '火锅' },
  { key: 'snack', label: '小吃' },
  { key: 'dessert', label: '甜品' },
  { key: 'other', label: '其他' },
];

const pack = computed(() => store.currentPack);
const items = computed(() =>
  (pack.value?.foods ?? []).map((food) => ({
    food,
    category: foodCategory(food),
    source: pack.value ? sourceLabel(pack.value, food.sourceId) : '本地记录',
  })),
);
const filtered = computed(() => {
  const keyword = query.value.normalize('NFKC').trim().toLowerCase();
  return items.value.filter((item) => {
    if (category.value !== 'all' && item.category !== category.value) return false;
    if (!keyword) return true;
    const haystack = [item.food.name, ...item.food.dishes, item.food.review ?? '']
      .join(' ')
      .normalize('NFKC')
      .toLowerCase();
    return haystack.includes(keyword);
  });
});
const selectedSource = computed(() => {
  if (!pack.value || !selectedFood.value) return '';
  return pack.value.sources.find((source) => source.id === selectedFood.value?.sourceId)?.ref ?? '';
});
const selectedPhoto = computed(() => {
  if (!pack.value || !selectedFood.value?.photo) return '';
  return store.imageUrl(pack.value.trip.id, selectedFood.value.photo);
});

function foodCategory(food: Food): FoodCategory {
  const text = [food.name, ...food.dishes, food.review ?? ''].join(' ');
  if (text.includes('火锅')) return 'hotpot';
  if (text.includes('红豆') || text.includes('甜') || text.includes('冰')) return 'dessert';
  if (/(小面|面庄|酸辣粉|糯米|好吃街|小吃|羊肉粉|冒菜|烧烤|卤菜|豆花)/.test(text)) return 'snack';
  return 'other';
}

function goHome(): void {
  uni.reLaunch({ url: '/pages/footprints/index' });
}

function openTrip(): void {
  uni.reLaunch({ url: '/pages/trips/index' });
}

function openSettings(): void {
  uni.navigateTo({ url: '/pages/settings/index' });
}

function resetFilters(): void {
  query.value = '';
  category.value = 'all';
}
</script>

<template>
  <view class="page-shell">
    <view class="mobile-frame food-page">
      <AppBar title="美食" :subtitle="pack ? `${pack.city.name} · ${pack.trip.title}` : '跟着真实笔记吃，不编造评分'" />

      <view v-if="pack" class="page-pad page-stack">
        <view class="food-hero card">
          <view class="hero-copy">
            <text class="hero-kicker">这一趟，先吃好</text>
            <text class="hero-title">{{ pack.foods.length }} 家店与小吃</text>
            <text class="hero-desc">把小红书上写到的店名、推荐菜和原话整理在一起，找不到人均就留空。</text>
          </view>
          <view class="hero-dish" aria-hidden="true">
            <AppIcon name="utensils-crossed" :size="44" />
          </view>
        </view>

        <view class="search-box">
          <AppIcon name="search" :size="17" />
          <input
            v-model="query"
            class="search-input"
            type="text"
            confirm-type="search"
            placeholder="搜索店名、推荐菜或笔记原话"
            placeholder-class="search-placeholder"
          />
          <button v-if="query" class="clear-button focus-ring" aria-label="清空搜索" @click="query = ''">
            <AppIcon name="x" :size="15" />
          </button>
        </view>

        <view class="filter-row">
          <button
            v-for="item in filters"
            :key="item.key"
            class="filter-chip focus-ring"
            :class="{ active: category === item.key }"
            @click="category = item.key"
          >
            {{ item.label }}
          </button>
        </view>

        <view class="result-head">
          <text class="result-title">{{ query || category !== 'all' ? '筛选结果' : '全部美食' }}</text>
          <text class="result-count tabular">{{ filtered.length }} / {{ items.length }}</text>
        </view>

        <view v-if="filtered.length > 0" class="masonry">
          <view v-for="item in filtered" :key="item.food.name" class="masonry-item">
            <FoodCard
              :name="item.food.name"
              :dishes="item.food.dishes"
              :price="item.food.price"
              :review="item.food.review"
              :source-label="item.source"
              :trip-count="1"
              :photo-url="item.food.photo ? store.imageUrl(pack.trip.id, item.food.photo) : ''"
              @open="selectedFood = item.food"
            />
          </view>
        </view>
        <view v-else class="empty-card card">
          <StateView
            kind="empty"
            :title="items.length === 0 ? '这份路书还没有美食' : '没有匹配的美食'"
            :description="items.length === 0 ? '导入含美食内容的 Trip Pack 后，店铺会自动出现在这里。' : '换一个关键词或分类试试。'"
            :action-label="items.length === 0 ? '去导入' : '清空筛选'"
            @action="items.length === 0 ? openSettings() : resetFilters()"
          />
        </view>

        <view class="attribution">
          <AppIcon name="info" :size="12" />
          <text>只展示 Trip Pack 里的真实字段；无点赞数、作者头像与虚构评分。</text>
        </view>
      </view>

      <view v-else class="page-pad">
        <StateView
          kind="empty"
          title="还没有当前行程"
          description="先选一条行程，再看这趟要吃什么。"
          action-label="回到足迹"
          @action="goHome"
        />
      </view>
    </view>
    <AppTabBar active="food" />

    <AppSheet
      :open="selectedFood !== null"
      :title="selectedFood?.name ?? ''"
      :subtitle="pack && selectedFood ? sourceLabel(pack, selectedFood.sourceId) : ''"
      @close="selectedFood = null"
    >
      <template v-if="selectedFood">
        <image v-if="selectedPhoto" class="food-detail-image" :src="selectedPhoto" mode="aspectFill" :alt="selectedFood.name" />
        <view class="food-detail-top">
          <view v-if="selectedFood.price" class="food-price tabular">{{ selectedFood.price }}</view>
          <text v-for="dish in selectedFood.dishes" :key="dish" class="detail-tag">{{ dish }}</text>
        </view>
        <text v-if="selectedFood.review" class="detail-text">{{ selectedFood.review }}</text>
        <view class="detail-note">
          <AppIcon name="info" :size="16" />
          <text>推荐内容来自笔记原话或整理摘要；人均、营业时间和排队情况请以门店当日信息为准。</text>
        </view>
        <text v-if="selectedSource" class="detail-source">来源：{{ selectedSource }}</text>
        <view class="sheet-actions">
          <button class="primary-button focus-ring" @click="openTrip">
            <AppIcon name="calendar-days" :size="16" />
            <text>打开所在行程</text>
          </button>
          <button class="secondary-button focus-ring" @click="selectedFood = null">关闭</button>
        </view>
      </template>
    </AppSheet>
  </view>
</template>

<style scoped>
.food-page { padding-bottom: var(--space-8); }
.bar-button { width: 48px; height: 48px; border-radius: var(--radius-pill); display: inline-flex; align-items: center; justify-content: center; color: var(--text-1); }
.page-stack { display: flex; flex-direction: column; gap: var(--space-4); padding-top: var(--space-2); }
.food-hero { position: relative; overflow: hidden; padding: var(--space-5); display: flex; align-items: center; gap: var(--space-3); background: radial-gradient(circle at 95% 5%, var(--primary-weak), transparent 46%), var(--surface); }
.hero-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.hero-kicker { color: var(--primary); font-size: var(--text-caption); line-height: var(--leading-caption); font-weight: 600; letter-spacing: 0.08em; }
.hero-title { font-size: var(--text-title); line-height: var(--leading-title); font-weight: 600; }
.hero-desc { color: var(--text-2); font-size: var(--text-caption); line-height: var(--leading-caption); max-width: 290px; }
.hero-dish { flex: none; width: 86px; height: 86px; border-radius: var(--radius-pill); background: var(--surface); border: 1px solid var(--border); display: flex; align-items: center; justify-content: center; color: var(--primary); transform: rotate(-8deg); }
.search-box { min-height: 48px; display: flex; align-items: center; gap: var(--space-2); padding: 0 var(--space-3); border-radius: var(--radius-md); background: var(--surface-2); color: var(--text-2); }
.search-input { flex: 1; min-width: 0; height: 44px; color: var(--text-1); font-size: var(--text-body); background: transparent; }
.clear-button { width: 32px; height: 32px; border-radius: var(--radius-pill); display: inline-flex; align-items: center; justify-content: center; color: var(--text-2); }
.filter-row { display: flex; gap: var(--space-2); overflow-x: auto; padding-bottom: 2px; }
.filter-chip { flex: none; min-height: 40px; padding: 0 var(--space-3); border-radius: var(--radius-pill); background: var(--surface); border: 1px solid var(--border); color: var(--text-2); font-size: var(--text-caption); }
.filter-chip.active { background: var(--primary); border-color: var(--primary); color: #fff; font-weight: 600; }
.result-head { display: flex; align-items: baseline; justify-content: space-between; }
.result-title { font-size: var(--text-headline); line-height: var(--leading-headline); font-weight: 600; }
.result-count { color: var(--text-3); font-size: var(--text-caption); }
.masonry { column-count: 2; column-gap: var(--space-3); }
.masonry-item { break-inside: avoid; margin-bottom: var(--space-3); display: inline-block; width: 100%; }
.empty-card { overflow: hidden; }
.attribution { display: flex; align-items: flex-start; gap: 5px; color: var(--text-3); font-size: var(--text-micro); line-height: var(--leading-micro); }
.food-detail-image { width: 100%; max-height: 280px; border-radius: var(--radius-md); background: var(--surface-2); }
.food-detail-top { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
.food-price { padding: 4px 10px; border-radius: var(--radius-pill); background: var(--primary-weak); color: var(--primary); font-size: var(--text-caption); font-weight: 600; }
.detail-tag { padding: 4px 9px; border-radius: var(--radius-sm); background: var(--surface-2); color: var(--text-2); font-size: var(--text-caption); }
.detail-text { font-size: var(--text-body); line-height: var(--leading-body); }
.detail-note { display: flex; gap: var(--space-2); padding: var(--space-3); border-radius: var(--radius-md); background: var(--surface-2); color: var(--text-2); font-size: var(--text-caption); line-height: var(--leading-caption); }
.detail-source { color: var(--text-3); font-size: var(--text-micro); line-height: 1.6; word-break: break-all; }
.sheet-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }
.primary-button { min-height: 48px; padding: 0 var(--space-4); border-radius: var(--radius-pill); background: var(--primary); color: #fff; display: inline-flex; align-items: center; justify-content: center; gap: 6px; font-size: var(--text-caption); font-weight: 600; }
.secondary-button { min-height: 48px; padding: 0 var(--space-4); border-radius: var(--radius-pill); border: 1px solid var(--border); background: var(--surface); color: var(--text-1); font-size: var(--text-caption); }
</style>
