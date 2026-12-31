<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import { onShow } from '@dcloudio/uni-app';
import AppBar from '../../components/AppBar.vue';
import AppIcon from '../../components/AppIcon.vue';
import AppTabBar from '../../components/AppTabBar.vue';
import { graphSnapshotGeneratedAt } from '../../services/graph-search';
import {
  getLocalAgentHealth,
  getLocalXhsSessionStatus,
  getModelConfig,
  logoutLocalXhsSession,
} from '../../services/agent';
import type {
  LocalAgentHealth,
  LocalXhsSessionStatus,
  ModelConfigView,
} from '../../services/agent';
import { isDeveloperMode, setDeveloperMode } from '../../services/developer-mode';
import manifest from '../../manifest.json';

// HBuilder 调试基座的 appVersion 返回基座版本（如 15.39），必须从应用 manifest 构建期取值。
const APP_VERSION = manifest.versionName;
const developerMode = ref(isDeveloperMode());
let versionTapCount = 0;
let versionTapTimer: ReturnType<typeof setTimeout> | null = null;
const health = ref<LocalAgentHealth | null>(null);
const modelConfig = ref<ModelConfigView | null>(null);
const checking = ref(false);
const errorText = ref('');
const xhsStatus = ref<LocalXhsSessionStatus | null>(null);
const xhsBusy = ref(false);
const xhsError = ref('');

const connected = computed(() => health.value?.ok === true);
const modelReady = computed(
  () => modelConfig.value?.configured === true || health.value?.llmConfigured === true,
);
const statusText = computed(() => {
  if (checking.value) return '正在检查';
  if (!connected.value) return '不可用';
  return modelReady.value ? '可用' : '模型未配置';
});
const modelText = computed(() => {
  if (!connected.value) return '未检查';
  if (modelConfig.value?.configured) {
    return `${modelConfig.value.providerName ?? '模型'} · ${modelConfig.value.model ?? ''}`;
  }
  return health.value?.llmConfigured ? '已配置' : '未配置';
});
const snapshotText = computed(() => {
  const generatedAt = graphSnapshotGeneratedAt();
  if (!generatedAt) return '尚未同步';
  const date = new Date(generatedAt);
  if (Number.isNaN(date.getTime())) return '尚未同步';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
});
const xhsText = computed(() => {
  if (xhsBusy.value) return '处理中';
  if (!xhsStatus.value) return '检查中';
  if (!xhsStatus.value.supported) return '仅 Android App';
  return xhsStatus.value.configured ? '已登录' : '未登录';
});

async function refresh(): Promise<void> {
  checking.value = true;
  errorText.value = '';
  try {
    const [result, model, xhs] = await Promise.all([
      getLocalAgentHealth(),
      getModelConfig().catch(() => null),
      getLocalXhsSessionStatus().catch(() => null),
    ]);
    health.value = result;
    modelConfig.value = model;
    xhsStatus.value = xhs;
  } catch (error) {
    health.value = null;
    modelConfig.value = null;
    xhsStatus.value = null;
    errorText.value = error instanceof Error && error.message ? error.message : '本地助手暂时不可用。';
  } finally {
    checking.value = false;
  }
}

function openConnection(): void {
  if (!developerMode.value) return;
  uni.reLaunch({ url: '/pages/agent/index?settings=1' });
}

function openAgent(): void {
  uni.reLaunch({ url: '/pages/agent/index' });
}

function openFavorites(): void {
  uni.navigateTo({ url: '/pages/favorites/index' });
}

function openXhsLogin(): void {
  if (xhsBusy.value) return;
  xhsError.value = '';
  uni.navigateTo({ url: '/pages/xhs-login/index' });
}

function confirmLogoutXhs(): void {
  if (xhsBusy.value) return;
  uni.showModal({
    title: '退出小红书',
    content: '退出后搜索小红书需要重新登录。',
    confirmText: '退出',
    success: (result) => {
      if (result.confirm) void logoutXhs();
    },
  });
}

async function logoutXhs(): Promise<void> {
  xhsBusy.value = true;
  xhsError.value = '';
  try {
    await logoutLocalXhsSession();
    xhsStatus.value = await getLocalXhsSessionStatus();
    uni.showToast({ title: '已退出小红书', icon: 'none' });
  } catch (error) {
    xhsError.value =
      error instanceof Error && error.message ? error.message : '退出小红书失败，请稍后重试';
  } finally {
    xhsBusy.value = false;
  }
}

function tapVersion(): void {
  versionTapCount += 1;
  if (versionTapTimer) clearTimeout(versionTapTimer);
  versionTapTimer = setTimeout(() => {
    versionTapCount = 0;
    versionTapTimer = null;
  }, 2000);
  if (versionTapCount < 7) return;
  versionTapCount = 0;
  if (versionTapTimer) {
    clearTimeout(versionTapTimer);
    versionTapTimer = null;
  }
  const next = !developerMode.value;
  setDeveloperMode(next);
  developerMode.value = next;
  uni.showToast({ title: next ? '已开启开发者设置' : '已关闭开发者设置', icon: 'none' });
}

onShow(() => {
  developerMode.value = isDeveloperMode();
  void refresh();
});

onUnmounted(() => {
  if (versionTapTimer) clearTimeout(versionTapTimer);
});
</script>

<template>
  <view class="page-shell mobile-frame mine">
    <AppBar title="我的" />

    <view class="mine-content">
        <view class="summary-card">
          <view class="summary-head">
            <view class="summary-icon" :class="{ online: connected && modelReady }">
              <AppIcon name="sparkles" :size="20" />
            </view>
            <view class="summary-title">
              <text class="summary-label">本地助手</text>
              <text class="summary-status">{{ statusText }}</text>
            </view>
            <button v-if="developerMode" class="ghost-button focus-ring" @click="openConnection">
              <AppIcon name="settings" :size="16" />
              <text>模型设置</text>
            </button>
          </view>
        <view class="detail-row">
          <text class="detail-label">模型</text>
          <text class="detail-value">{{ modelText }}</text>
          <button
            v-if="connected && developerMode"
            class="row-action focus-ring"
            @click="openConnection"
          >
            配置
          </button>
        </view>
        <text v-if="errorText" class="error-text">{{ errorText }}</text>
      </view>

      <view class="action-card">
        <view class="action-head">
          <view class="action-icon">
            <AppIcon name="bookmark" :size="20" />
          </view>
          <view class="action-title">
            <text class="action-label">收藏夹</text>
            <text class="action-sub">收藏的路线</text>
          </view>
        </view>
        <button class="primary-button focus-ring" @click="openFavorites">
          <AppIcon name="bookmark" :size="17" />
          <text>打开收藏夹</text>
        </button>
      </view>

      <view class="action-card">
        <view class="action-head">
          <view class="action-icon" :class="{ online: xhsStatus?.configured }">
            <AppIcon name="book-open" :size="20" />
          </view>
          <view class="action-title">
            <text class="action-label">小红书</text>
            <text class="action-sub">{{ xhsText }}</text>
          </view>
        </view>
        <button
          v-if="xhsStatus?.supported && !xhsStatus.configured"
          class="primary-button focus-ring"
          :disabled="xhsBusy"
          @click="openXhsLogin"
        >
          <AppIcon name="user-round" :size="17" />
          <text>登录小红书</text>
        </button>
        <button
          v-else-if="xhsStatus?.configured"
          class="secondary-button focus-ring"
          :disabled="xhsBusy"
          @click="confirmLogoutXhs"
        >
          <AppIcon name="log-out" :size="17" />
          <text>退出登录</text>
        </button>
        <text v-if="xhsError" class="error-text">{{ xhsError }}</text>
      </view>

      <view class="action-card">
        <view class="action-head">
          <view class="action-icon">
            <AppIcon name="database" :size="20" />
          </view>
          <view class="action-title">
            <text class="action-label">路线库</text>
            <text class="action-sub">快照 {{ snapshotText }}</text>
          </view>
        </view>
        <button class="primary-button focus-ring" @click="openAgent">
          <AppIcon name="message-circle" :size="17" />
          <text>打开助手</text>
        </button>
      </view>

      <view class="version-row" @click="tapVersion">
        <text>版本 {{ APP_VERSION }}</text>
      </view>
    </view>

    <AppTabBar active="mine" />
  </view>
</template>

<style scoped>
.mine {
  min-height: 100vh;
  padding-bottom: calc(var(--tabbar-height) + env(safe-area-inset-bottom) + var(--space-6));
}
.mine-content {
  padding: var(--space-3) var(--space-4) 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.summary-card,
.action-card {
  padding: var(--space-4);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-soft);
}
.summary-head,
.action-head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.action-head {
  margin-bottom: var(--space-4);
}
.summary-icon,
.action-icon {
  width: 40px;
  height: 40px;
  border-radius: var(--radius-md);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-2);
  background: var(--surface-2);
}
.summary-icon.online {
  color: var(--success);
}
.action-icon.online {
  color: var(--success);
}
.summary-title,
.action-title {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.summary-label,
.action-label {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.summary-status,
.action-sub {
  color: var(--text-1);
  font-size: var(--text-body);
  line-height: var(--leading-body);
  font-weight: 600;
}
.ghost-button {
  min-height: 44px;
  padding: 0 var(--space-3);
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  color: var(--text-1);
  background: var(--surface-2);
  font-size: var(--text-caption);
  font-weight: 600;
}
.detail-row {
  display: flex;
  align-items: baseline;
  gap: var(--space-3);
  margin-top: var(--space-3);
}
.detail-label {
  flex: none;
  width: 44px;
  color: var(--text-3);
  font-size: var(--text-caption);
}
.detail-value {
  min-width: 0;
  flex: 1;
  color: var(--text-1);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  word-break: break-all;
}
.row-action {
  flex: none;
  min-height: 36px;
  padding: 0 var(--space-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--primary);
  font-size: var(--text-caption);
  font-weight: 600;
}
.error-text {
  display: block;
  margin-top: var(--space-3);
  color: var(--error);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.primary-button {
  width: 100%;
  min-height: 48px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  border-radius: var(--radius-pill);
  color: #fff;
  background: var(--primary);
  font-size: var(--text-body);
  font-weight: 600;
}
.secondary-button {
  width: 100%;
  min-height: 48px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  color: var(--text-1);
  background: var(--surface-2);
  font-size: var(--text-body);
  font-weight: 600;
}
.primary-button[disabled],
.secondary-button[disabled] {
  opacity: 0.6;
}
.version-row {
  padding: var(--space-4) 0 var(--space-2);
  text-align: center;
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
</style>
