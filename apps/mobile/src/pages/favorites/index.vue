<script setup lang="ts">
import { computed } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import AppBar from '../../components/AppBar.vue';
import AppIcon from '../../components/AppIcon.vue';
import StateView from '../../components/StateView.vue';
import {
  displaySourceTitle,
  findRoute,
  foodDisplayName,
  routeDisplayName,
} from '../../services/graph-search';
import type { GraphRoute } from '../../services/graph-search';
import {
  favoriteRouteIds,
  loadFavoriteRouteIds,
  removeFavoriteRoute,
} from '../../services/favorites';
import { hasXhsArticleLink, openXhsArticle } from '../../services/source-links';

loadFavoriteRouteIds();

const routes = computed<GraphRoute[]>(() =>
  favoriteRouteIds.value
    .map((id) => findRoute(id))
    .filter((route): route is GraphRoute => route !== undefined),
);

onShow(() => {
  loadFavoriteRouteIds(true);
});

function goExplore(): void {
  uni.reLaunch({ url: '/pages/explore/index' });
}

function openRoute(routeId: string): void {
  uni.navigateTo({ url: `/pages/route-detail/index?routeId=${encodeURIComponent(routeId)}` });
}

function removeFavorite(route: GraphRoute): void {
  try {
    removeFavoriteRoute(route.id);
    uni.showToast({ title: '已取消收藏', icon: 'none' });
  } catch (error) {
    uni.showToast({
      title: error instanceof Error ? error.message : '操作失败',
      icon: 'none',
    });
  }
}

function openSource(route: GraphRoute): void {
  openXhsArticle(route.articleUrl, route.articleId);
}

function stopsPreview(route: GraphRoute): string {
  return route.stops.map((stop) => stop.name).join(' → ');
}

function foodsPreview(route: GraphRoute): string {
  return route.foods
    .slice(0, 2)
    .map((food) => foodDisplayName(food))
    .join(' · ');
}
</script>

<template>
  <view class="page-shell favorites-page">
    <AppBar title="收藏夹" back />
    <view class="page-pad">
      <template v-if="routes.length">
        <view v-for="route in routes" :key="route.id" class="favorite-card">
          <view class="favorite-head">
            <view class="favorite-head-text" @click="openRoute(route.id)">
              <text class="favorite-name">{{ routeDisplayName(route.name) }}</text>
              <text class="favorite-source">{{ displaySourceTitle(route.articleTitle) }}</text>
            </view>
            <button
              class="favorite-remove focus-ring"
              aria-label="取消收藏"
              @click="removeFavorite(route)"
            >
              <AppIcon name="bookmark" :size="18" />
            </button>
          </view>
          <view class="favorite-body" @click="openRoute(route.id)">
            <text class="favorite-stops">{{ stopsPreview(route) }}</text>
            <text v-if="route.foods.length" class="favorite-foods">{{ foodsPreview(route) }}</text>
          </view>
          <view
            v-if="hasXhsArticleLink(route.articleUrl, route.articleId)"
            class="favorite-actions"
          >
            <button
              class="card-action focus-ring"
              @click="openSource(route)"
            >
              <AppIcon name="external-link" :size="15" />
              <text>原文</text>
            </button>
          </view>
        </view>
      </template>
      <StateView
        v-else
        kind="empty"
        title="还没有收藏的路线"
        description="在路线卡片上点收藏，会出现在这里"
        action-label="去探索"
        @action="goExplore"
      />
    </view>
  </view>
</template>

<style scoped>
.favorites-page {
  min-height: 100vh;
  padding-bottom: calc(var(--space-10) + env(safe-area-inset-bottom));
}

.favorite-card {
  margin-bottom: var(--space-3);
  padding: var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-soft);
}

.favorite-head {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
}

.favorite-head-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.favorite-name {
  color: var(--text-1);
  font-size: var(--text-body);
  font-weight: 600;
}

.favorite-source {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}

.favorite-remove {
  flex: none;
  width: 48px;
  height: 48px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--radius-pill);
  color: var(--primary);
  background: var(--primary-weak);
}

.favorite-body {
  margin-top: var(--space-3);
}

.favorite-stops {
  display: block;
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}

.favorite-foods {
  display: block;
  margin-top: var(--space-2);
  color: var(--accent);
  font-size: var(--text-caption);
}

.favorite-actions {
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
</style>
