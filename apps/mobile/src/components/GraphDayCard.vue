<script setup lang="ts">
import AppIcon from './AppIcon.vue';
import {
  displaySourceTitle,
  foodDisplayName,
  routeDisplayName,
  transitLabel,
} from '../services/graph-search';
import type { AgentPlanDay } from '../services/graph-agent';

defineProps<{ day: AgentPlanDay }>();
</script>

<template>
  <view class="day-card">
    <view class="day-head">
      <view class="day-badge">
        <text>Day {{ day.day }}</text>
      </view>
      <view class="day-head-text">
        <text class="day-route-name">{{ routeDisplayName(day.routeName) }}</text>
        <text v-if="day.sourceArticleTitle" class="day-source">{{ displaySourceTitle(day.sourceArticleTitle) }}</text>
      </view>
    </view>

    <view class="stops">
      <view v-for="stop in day.stops" :key="stop.id" class="stop">
        <view class="stop-rail">
          <view class="stop-dot" />
          <view v-if="stop.order < day.stops.length" class="stop-line" />
        </view>
        <view class="stop-body">
          <view class="stop-title-row">
            <text class="stop-name">{{ stop.name }}</text>
            <text v-if="stop.arrive" class="stop-time">{{ stop.arrive }}</text>
          </view>
          <text v-if="stop.transit" class="stop-transit">{{ transitLabel(stop.transit) }}</text>
          <text v-for="(highlight, index) in stop.highlights" :key="index" class="stop-highlight">
            {{ highlight }}
          </text>
        </view>
      </view>
    </view>

    <view v-if="day.foods.length" class="foods">
      <view class="foods-head">
        <AppIcon name="utensils-crossed" :size="15" />
        <text>吃什么</text>
      </view>
      <view v-for="food in day.foods" :key="food.id" class="food-row">
        <text class="food-name">{{ foodDisplayName(food) }}</text>
        <text v-if="food.recNote" class="food-reason">{{ food.recNote }}</text>
      </view>
    </view>

    <text v-if="day.note" class="day-note">{{ day.note }}</text>
  </view>
</template>

<style scoped>
.day-card {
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
  flex: none;
  width: 9px;
  height: 9px;
  margin-top: 7px;
  border-radius: var(--radius-pill);
  background: var(--primary);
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
</style>
