<script setup lang="ts">
import { computed } from 'vue';
import ChatInline from './ChatInline.vue';
import { parseMarkdownBlocks } from '../utils/chat-text';
import type { MarkdownBlock } from '../utils/chat-text';

const props = defineProps<{ text: string }>();
const blocks = computed<MarkdownBlock[]>(() => parseMarkdownBlocks(props.text));
</script>

<template>
  <view class="markdown">
    <template v-for="(block, blockIndex) in blocks" :key="blockIndex">
      <view v-if="block.type === 'paragraph'" class="md-paragraph">
        <ChatInline :tokens="block.tokens" />
      </view>
      <view
        v-else-if="block.type === 'heading'"
        class="md-heading"
        :class="`md-heading-${block.level}`"
      >
        <ChatInline :tokens="block.tokens" />
      </view>
      <view v-else-if="block.type === 'list'" class="md-list">
        <view v-for="(item, itemIndex) in block.items" :key="itemIndex" class="md-list-item">
          <text class="md-marker">{{ block.ordered ? `${item.marker}.` : item.marker }}</text>
          <view class="md-item-body">
            <ChatInline :tokens="item.tokens" />
          </view>
        </view>
      </view>
      <view v-else-if="block.type === 'code'" class="md-code-block">
        <text>{{ block.text }}</text>
      </view>
    </template>
  </view>
</template>

<style scoped>
.markdown {
  font-size: inherit;
  line-height: inherit;
  color: inherit;
  word-break: break-word;
}
.md-paragraph {
  white-space: pre-wrap;
  word-break: break-word;
}
.md-paragraph + .md-paragraph {
  margin-top: var(--space-2);
}
.md-heading {
  margin: var(--space-2) 0 var(--space-1);
  font-weight: 600;
}
.md-heading-1,
.md-heading-2 {
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
}
.md-heading-3 {
  font-size: var(--text-body);
  line-height: var(--leading-body);
}
.md-list {
  margin: var(--space-1) 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.md-list-item {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
}
.md-marker {
  flex: none;
  min-width: 16px;
  color: var(--text-3);
  font-variant-numeric: tabular-nums;
}
.md-item-body {
  flex: 1;
  min-width: 0;
  white-space: pre-wrap;
}
.md-code-block {
  margin: var(--space-2) 0;
  padding: var(--space-3);
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface-2);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
