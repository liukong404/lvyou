<script setup lang="ts">
import { computed, ref } from 'vue';
import { CITY_DICTIONARY_META } from '@lvyou/core';
import AppBar from '../../components/AppBar.vue';
import AppIcon from '../../components/AppIcon.vue';
import { buildTripPackZip, downloadBytes, parsePackFile } from '../../data/pack-io';
import type { ParsedPackFile } from '../../data/pack-io';
import { useTravelStore } from '../../stores/travel';

const store = useTravelStore();
const busy = ref(false);
const pendingFile = ref<ParsedPackFile | null>(null);
const importMessage = ref('');
const exportedBusy = ref(false);

const current = computed(() => store.currentTrip);
const currentPack = computed(() => store.currentPack);

function openNativeFilePicker(): void {
  if (typeof document === 'undefined') {
    uni.showToast({ title: 'Android 文件选择会在打包阶段接入', icon: 'none', duration: 2200 });
    return;
  }
  document.getElementById('pack-file-input')?.click();
}

function openGuideWorkbench(): void {
  uni.navigateTo({ url: '/pages/guide-workbench/index' });
}

function rawTripId(input: unknown): string | null {
  if (typeof input !== 'object' || input === null) return null;
  const trip = (input as { trip?: unknown }).trip;
  if (typeof trip !== 'object' || trip === null) return null;
  const id = (trip as { id?: unknown }).id;
  return typeof id === 'string' ? id : null;
}

function finishImport(mode: 'overwrite' | 'copy'): void {
  const parsed = pendingFile.value;
  if (!parsed) return;
  const result = store.applyImport(parsed.input, parsed.images, { mode });
  pendingFile.value = null;
  if (!result.ok) {
    importMessage.value = result.issues.slice(0, 4).join('\n') || '导入校验失败';
    uni.showModal({ title: '导入失败', content: importMessage.value, showCancel: false });
    return;
  }
  importMessage.value = result.issues.length > 0 ? result.issues.join('\n') : '';
  const modeLabel = mode === 'copy' ? '已另存为新行程' : '已导入并更新行程';
  uni.showModal({
    title: '导入成功',
    content: `${modeLabel}${importMessage.value ? `\n\n提示：${importMessage.value.slice(0, 240)}` : ''}`,
    confirmText: '打开行程',
    cancelText: '留在设置',
    success: (response) => {
      if (response.confirm) uni.reLaunch({ url: '/pages/trips/index' });
    },
  });
}

async function onFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement | null;
  const file = input?.files?.[0];
  if (!file || busy.value) return;
  busy.value = true;
  try {
    const parsed = await parsePackFile(file);
    if (input) input.value = '';
    if (parsed.errors.length > 0) {
      uni.showModal({ title: '文件无法读取', content: parsed.errors.slice(0, 5).join('\n'), showCancel: false });
      return;
    }
    const id = rawTripId(parsed.input);
    const exists = id ? store.trips.some((trip) => trip.pack.trip.id === id) : false;
    if (exists) {
      pendingFile.value = parsed;
      uni.showModal({
        title: '发现相同行程',
        content: '覆盖会保留本地状态与打卡，修订号 +1；另存为会新建一条计划中行程。',
        confirmText: '覆盖',
        cancelText: '另存为',
        success: (response) => finishImport(response.confirm ? 'overwrite' : 'copy'),
      });
      return;
    }
    pendingFile.value = parsed;
    finishImport('overwrite');
  } catch (error) {
    uni.showModal({
      title: '导入失败',
      content: error instanceof Error ? error.message : String(error),
      showCancel: false,
    });
  } finally {
    busy.value = false;
  }
}

async function exportCurrent(): Promise<void> {
  if (!current.value || !currentPack.value || exportedBusy.value) return;
  exportedBusy.value = true;
  try {
    const exported = store.exportPack(current.value.pack.trip.id);
    if (!exported) throw new Error('当前行程不存在');
    const result = await buildTripPackZip(exported, (path) =>
      store.imageUrl(current.value!.pack.trip.id, path),
    );
    if (!result.bytes) {
      uni.showModal({ title: '导出失败', content: result.errors.join('\n'), showCancel: false });
      return;
    }
    downloadBytes(result.bytes, `${exported.city.name}-${exported.trip.startDate}.lvpack`, 'application/zip');
    uni.showToast({ title: '已导出当前行程', icon: 'none' });
  } catch (error) {
    uni.showModal({ title: '导出失败', content: error instanceof Error ? error.message : String(error), showCancel: false });
  } finally {
    exportedBusy.value = false;
  }
}

function resetDemo(): void {
  uni.showModal({
    title: '恢复重庆示例？',
    content: '当前本地数据会被重置为重庆元旦 3 天 2 夜示例，你新增的行程和备忘会丢失。',
    confirmText: '恢复示例',
    success: (result) => {
      if (!result.confirm) return;
      store.seedDemo();
      uni.showToast({ title: '已恢复示例数据', icon: 'none' });
      uni.reLaunch({ url: '/pages/footprints/index' });
    },
  });
}

function clearAll(): void {
  uni.showModal({
    title: '清空全部本地数据？',
    content: '行程、打卡、备忘和导入的图片都会从本机删除。该操作不可撤销，建议先导出当前行程。',
    confirmText: '清空',
    confirmColor: '#C0362C',
    success: (result) => {
      if (!result.confirm) return;
      store.clearAllData();
      uni.showToast({ title: '本地数据已清空', icon: 'none' });
      uni.reLaunch({ url: '/pages/footprints/index' });
    },
  });
}
</script>

<template>
  <view class="page-shell">
    <view class="mobile-frame settings-page">
      <AppBar title="设置" subtitle="本地优先，数据在你手里" back />
      <view class="page-pad page-stack">
        <view class="settings-card card">
          <view class="card-title-row">
            <view class="title-icon guide-entry-icon"><AppIcon name="route" :size="19" /></view>
            <view>
              <text class="card-title">做攻略</text>
              <text class="card-subtitle">AI 自动查小红书，或手动挑选笔记，生成路线后保存到本机</text>
            </view>
          </view>
          <view class="action-list">
            <button class="row-action primary-soft focus-ring" @click="openGuideWorkbench">
              <view class="row-icon"><AppIcon name="sparkles" :size="19" /></view>
              <view class="row-copy">
                <text class="row-title">打开攻略工作台</text>
                <text class="row-subtitle">目的地、日期与一句要求即可开始</text>
              </view>
              <AppIcon name="chevron-right" :size="18" />
            </button>
          </view>
        </view>

        <view class="settings-card card">
          <view class="card-title-row">
            <view class="title-icon"><AppIcon name="database" :size="19" /></view>
            <view>
              <text class="card-title">数据与备份</text>
              <text class="card-subtitle">Trip Pack 是交换格式，本机是事实源</text>
            </view>
          </view>
          <input id="pack-file-input" class="native-file-input" type="file" accept=".lvpack,.zip,.json,application/json,application/zip" @change="onFileChange" />
          <view class="action-list">
            <button class="row-action primary-soft focus-ring" :disabled="busy" @click="openNativeFilePicker">
              <view class="row-icon"><AppIcon name="upload" :size="19" /></view>
              <view class="row-copy"><text class="row-title">{{ busy ? '正在读取…' : '导入 Trip Pack' }}</text><text class="row-subtitle">支持 .lvpack、.zip 或 pack.json；导入前先校验</text></view>
              <AppIcon name="chevron-right" :size="18" />
            </button>
            <button v-if="current" class="row-action focus-ring" :disabled="exportedBusy" @click="exportCurrent">
              <view class="row-icon"><AppIcon name="download" :size="19" /></view>
              <view class="row-copy"><text class="row-title">{{ exportedBusy ? '正在打包…' : '导出当前行程' }}</text><text class="row-subtitle">{{ current.pack.city.name }} · {{ current.pack.trip.startDate }} · .lvpack</text></view>
              <AppIcon name="chevron-right" :size="18" />
            </button>
            <button class="row-action focus-ring" @click="resetDemo">
              <view class="row-icon"><AppIcon name="refresh-cw" :size="19" /></view>
              <view class="row-copy"><text class="row-title">恢复重庆示例</text><text class="row-subtitle">回到 2027 元旦 3 天 2 夜的演示行程</text></view>
              <AppIcon name="chevron-right" :size="18" />
            </button>
            <button class="row-action danger focus-ring" @click="clearAll">
              <view class="row-icon"><AppIcon name="trash-2" :size="19" /></view>
              <view class="row-copy"><text class="row-title">清空本地数据</text><text class="row-subtitle">不可撤销；只清理本机，不影响小红书来源</text></view>
              <AppIcon name="chevron-right" :size="18" />
            </button>
          </view>
        </view>

        <view class="settings-card card">
          <view class="card-title-row">
            <view class="title-icon"><AppIcon name="map" :size="19" /></view>
            <view>
              <text class="card-title">地图与合规</text>
              <text class="card-subtitle">中国足迹地图遵守离线与审图门槛</text>
            </view>
          </view>
          <view class="info-box warning">
            <AppIcon name="info" :size="17" />
            <text>地图底图尚未接入：审图号、许可、边界完整性尚未完成核验，因此首页不绘制边界，也不会使用占位审图号。</text>
          </view>
          <view class="meta-list">
            <view class="meta-row"><text>城市字典</text><text>{{ CITY_DICTIONARY_META.cityCount }} 个内地地级及以上行政区</text></view>
            <view class="meta-row"><text>数据来源</text><text>{{ CITY_DICTIONARY_META.sourceName }} {{ CITY_DICTIONARY_META.sourceVersion }}</text></view>
            <view class="meta-row"><text>坐标口径</text><text>{{ CITY_DICTIONARY_META.coordinateSystem }} · 用于城市点位</text></view>
            <view class="meta-row"><text>地图边界</text><text>待 T25 合规核验</text></view>
          </view>
        </view>

        <view class="settings-card card">
          <view class="card-title-row">
            <view class="title-icon"><AppIcon name="heart" :size="19" /></view>
            <view>
              <text class="card-title">关于 lvyou</text>
              <text class="card-subtitle">给情侣和好朋友的长久旅行记录本</text>
            </view>
          </view>
          <text class="about-copy">
            每次旅行是一条 Trip：先看攻略、排几天怎么走，再把吃过的、拍过的、一起走过的留成足迹。核心功能离线可用，在线 Agent 放在最后，不让网络成为出发的前提。
          </text>
          <view class="about-foot">
            <text>版本 0.1.0 · 本地核心闭环</text>
            <text>内容来源以小红书为主，仅个人行程整理</text>
          </view>
        </view>
      </view>
    </view>
  </view>
</template>

<style scoped>
.settings-page { padding-bottom: var(--space-8); }
.page-stack { display: flex; flex-direction: column; gap: var(--space-4); padding-top: var(--space-2); }
.settings-card { padding: var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); }
.card-title-row { display: flex; align-items: center; gap: var(--space-3); }
.title-icon { width: 42px; height: 42px; flex: none; border-radius: var(--radius-md); background: var(--surface-2); display: flex; align-items: center; justify-content: center; color: var(--primary); }
.guide-entry-icon { background: var(--accent-weak); color: var(--accent); }
.card-title { display: block; font-size: var(--text-headline); line-height: var(--leading-headline); font-weight: 600; }
.card-subtitle { display: block; color: var(--text-3); font-size: var(--text-caption); line-height: var(--leading-caption); margin-top: 2px; }
.native-file-input { display: none; }
.action-list { display: flex; flex-direction: column; }
.row-action { width: 100%; min-height: 64px; display: flex; align-items: center; gap: var(--space-3); text-align: left; padding: var(--space-2) 0; color: var(--text-1); border-top: 1px solid var(--border); }
.row-action:first-child { border-top: 0; }
.row-action:disabled,
.row-action[disabled] { opacity: 0.55; }
.row-icon { width: 38px; height: 38px; flex: none; border-radius: var(--radius-md); background: var(--surface-2); display: flex; align-items: center; justify-content: center; color: var(--text-2); }
.primary-soft .row-icon { background: var(--primary-weak); color: var(--primary); }
.row-action.danger .row-icon { background: var(--primary-weak); color: var(--error); }
.row-action.danger .row-title { color: var(--error); }
.row-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.row-title { font-size: var(--text-body); line-height: var(--leading-body); font-weight: 600; }
.row-subtitle { color: var(--text-3); font-size: var(--text-caption); line-height: var(--leading-caption); }
.info-box { display: flex; align-items: flex-start; gap: var(--space-2); padding: var(--space-3); border-radius: var(--radius-md); background: var(--surface-2); color: var(--text-2); font-size: var(--text-caption); line-height: var(--leading-caption); }
.info-box.warning { color: var(--text-2); }
.info-box.warning :deep(svg) { color: var(--warning); }
.meta-list { display: flex; flex-direction: column; gap: 0; }
.meta-row { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-3); padding: var(--space-2) 0; border-top: 1px solid var(--border); font-size: var(--text-caption); line-height: var(--leading-caption); }
.meta-row text:first-child { color: var(--text-3); flex: none; }
.meta-row text:last-child { color: var(--text-2); text-align: right; word-break: break-word; }
.about-copy { color: var(--text-2); font-size: var(--text-body); line-height: var(--leading-body); }
.about-foot { display: flex; flex-direction: column; gap: 3px; color: var(--text-3); font-size: var(--text-micro); line-height: var(--leading-micro); }
</style>
