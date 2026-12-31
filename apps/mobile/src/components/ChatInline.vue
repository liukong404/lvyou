<script setup lang="ts">
import type { InlineToken } from '../utils/chat-text';

defineProps<{ tokens: InlineToken[] }>();

function copyLink(href: string): void {
  uni.setClipboardData({
    data: href,
    success: () => uni.showToast({ title: '链接已复制', icon: 'none' }),
  });
}
</script>

<template>
  <template v-for="(token, index) in tokens" :key="index">
    <text v-if="token.type === 'bold'" class="md-bold">{{ token.text }}</text>
    <text v-else-if="token.type === 'code'" class="md-code">{{ token.text }}</text>
    <text v-else-if="token.type === 'link'" class="md-link" @click="copyLink(token.href)">{{
      token.text
    }}</text>
    <text v-else>{{ token.text }}</text>
  </template>
</template>

<style scoped>
.md-bold {
  font-weight: 700;
}
.md-code {
  padding: 1px 4px;
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.92em;
}
.md-link {
  color: var(--primary);
  text-decoration: underline;
  word-break: break-all;
}
</style>
