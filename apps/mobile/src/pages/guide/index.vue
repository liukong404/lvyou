<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import AppBar from '../../components/AppBar.vue';
import AppIcon from '../../components/AppIcon.vue';
import AppTabBar from '../../components/AppTabBar.vue';
import StateView from '../../components/StateView.vue';
import { useTravelStore } from '../../stores/travel';

const store = useTravelStore();
const openSections = ref<number[]>([0, 1]);
const newNote = ref('');

const pack = computed(() => store.currentPack);
const trip = computed(() => pack.value?.trip ?? null);
const sections = computed(() => pack.value?.guide ?? []);
const notes = computed(() =>
  store.notes
    .filter((note) => note.tripId === trip.value?.id)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
);
const checklistTotal = computed(() =>
  sections.value.reduce(
    (sum, section) =>
      sum + section.blocks.filter((block) => block.type === 'list').reduce((n, block) => n + (block.type === 'list' ? block.content.length : 0), 0),
    0,
  ),
);
const checklistDone = computed(() => {
  if (!trip.value) return 0;
  return Object.entries(store.guideChecks).filter(
    ([key, checked]) => checked && key.startsWith(`${trip.value!.id}:`),
  ).length;
});

watch(
  () => trip.value?.id,
  () => {
    openSections.value = sections.value.length > 1 ? [0, 1] : sections.value.length === 1 ? [0] : [];
    newNote.value = '';
  },
);

function isOpen(index: number): boolean {
  return openSections.value.includes(index);
}

function toggleSection(index: number): void {
  openSections.value = isOpen(index)
    ? openSections.value.filter((item) => item !== index)
    : [...openSections.value, index];
}

function checkKey(sectionIndex: number, blockIndex: number, itemIndex: number): string {
  return `${trip.value?.id ?? ''}:${sectionIndex}:${blockIndex}:${itemIndex}`;
}

function isChecked(sectionIndex: number, blockIndex: number, itemIndex: number): boolean {
  return Boolean(store.guideChecks[checkKey(sectionIndex, blockIndex, itemIndex)]);
}

function toggleCheck(sectionIndex: number, blockIndex: number, itemIndex: number): void {
  store.toggleGuideCheck(checkKey(sectionIndex, blockIndex, itemIndex));
}

function addNote(): void {
  if (!trip.value) return;
  const content = newNote.value.trim();
  if (!content) return;
  if (store.addNote(trip.value.id, content)) {
    newNote.value = '';
    uni.showToast({ title: '备忘已保存', icon: 'none' });
  }
}

function deleteNote(noteId: string): void {
  uni.showModal({
    title: '删除这条备忘？',
    content: '删除后无法恢复。',
    confirmText: '删除',
    confirmColor: '#C0362C',
    success: (result) => {
      if (result.confirm) store.deleteNote(noteId);
    },
  });
}

function goHome(): void {
  uni.reLaunch({ url: '/pages/footprints/index' });
}
</script>

<template>
  <view class="page-shell">
    <view class="mobile-frame guide-page">
      <AppBar title="指南" :subtitle="pack ? `${pack.city.name} · ${pack.trip.title}` : '把出发前的小事，一件件准备好'" />

      <view v-if="pack && trip" class="page-pad page-stack">
        <view class="guide-hero card">
          <view class="hero-top">
            <view class="hero-kicker"><AppIcon name="notebook-pen" :size="15" /><text>出发前的小纸条</text></view>
            <view class="hero-progress tabular">{{ checklistDone }} / {{ checklistTotal }}</view>
          </view>
          <text class="hero-title">一起把细节准备好，剩下的交给出发。</text>
          <text class="hero-desc">勾选和备忘只保存在本机，断网也能看、能改。</text>
        </view>

        <view v-if="sections.length > 0" class="sections">
          <view v-for="(section, sectionIndex) in sections" :key="`${section.section}:${sectionIndex}`" class="section-card card">
            <button class="section-head focus-ring" :aria-expanded="isOpen(sectionIndex)" @click="toggleSection(sectionIndex)">
              <view class="section-number tabular">{{ String(sectionIndex + 1).padStart(2, '0') }}</view>
              <text class="section-title">{{ section.section }}</text>
              <view class="section-chevron">
                <AppIcon :name="isOpen(sectionIndex) ? 'chevron-up' : 'chevron-down'" :size="18" />
              </view>
            </button>
            <view v-if="isOpen(sectionIndex)" class="section-body">
              <template v-for="(block, blockIndex) in section.blocks" :key="`${sectionIndex}:${blockIndex}`">
                <text v-if="block.type === 'text'" class="guide-text">{{ block.content }}</text>
                <view v-else class="checklist">
                  <button
                    v-for="(item, itemIndex) in block.content"
                    :key="`${blockIndex}:${itemIndex}`"
                    class="check-row focus-ring"
                    :class="{ checked: isChecked(sectionIndex, blockIndex, itemIndex) }"
                    :aria-label="item"
                    @click="toggleCheck(sectionIndex, blockIndex, itemIndex)"
                  >
                    <view class="check-box" :class="{ checked: isChecked(sectionIndex, blockIndex, itemIndex) }">
                      <AppIcon v-if="isChecked(sectionIndex, blockIndex, itemIndex)" name="check" :size="14" :stroke-width="2.4" />
                    </view>
                    <text class="check-text">{{ item }}</text>
                  </button>
                </view>
              </template>
            </view>
          </view>
        </view>
        <view v-else class="empty-card card">
          <StateView kind="empty" title="这份指南还没有文字" description="可以先用下面的我的备忘，记下你们自己的约定。" />
        </view>

        <view class="memo-card card">
          <view class="memo-head">
            <view class="memo-title-row"><AppIcon name="pencil" :size="17" /><text class="memo-title">我的备忘</text></view>
            <text class="assistive">{{ notes.length }} 条</text>
          </view>
          <textarea
            v-model="newNote"
            class="memo-input"
            auto-height
            maxlength="2000"
            placeholder="比如：带上充电宝、提前确认轮渡、记得拍合照……"
            placeholder-class="memo-placeholder"
          />
          <view class="memo-actions">
            <text class="assistive">仅保存在当前行程，不上传。</text>
            <button class="primary-button focus-ring" :disabled="!newNote.trim()" @click="addNote">
              <AppIcon name="plus" :size="16" />
              <text>添加备忘</text>
            </button>
          </view>

          <view v-if="notes.length > 0" class="note-list">
            <view v-for="note in notes" :key="note.id" class="note-row">
              <view class="note-bullet"><AppIcon name="heart" :size="13" /></view>
              <text class="note-text">{{ note.content }}</text>
              <button class="note-delete focus-ring" aria-label="删除备忘" @click="deleteNote(note.id)">
                <AppIcon name="trash-2" :size="16" />
              </button>
            </view>
          </view>
          <view v-else class="note-empty">
            <AppIcon name="heart" :size="16" />
            <text>还没有自己写的备忘，记下一条一起出发的小约定吧。</text>
          </view>
        </view>

        <view class="attribution">
          <AppIcon name="info" :size="12" />
          <text>指南内容来自 Trip Pack；勾选状态与本地备忘写在本机。</text>
        </view>
      </view>

      <view v-else class="page-pad">
        <StateView kind="empty" title="还没有当前行程" description="先选一条行程，再看它的指南和备忘。" action-label="回到足迹" @action="goHome" />
      </view>
    </view>
    <AppTabBar active="guide" />
  </view>
</template>

<style scoped>
.guide-page { padding-bottom: var(--space-8); }
.page-stack { display: flex; flex-direction: column; gap: var(--space-4); padding-top: var(--space-2); }
.guide-hero { padding: var(--space-5); background: radial-gradient(circle at 100% 0%, var(--primary-weak), transparent 48%), var(--surface); }
.hero-top { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.hero-kicker { display: inline-flex; align-items: center; gap: 5px; color: var(--primary); font-size: var(--text-caption); line-height: var(--leading-caption); font-weight: 600; }
.hero-progress { color: var(--accent); background: var(--accent-weak); border-radius: var(--radius-pill); padding: 3px 10px; font-size: var(--text-caption); font-weight: 600; }
.hero-title { display: block; margin-top: var(--space-4); font-size: var(--text-headline); line-height: var(--leading-headline); font-weight: 600; max-width: 340px; }
.hero-desc { display: block; margin-top: var(--space-2); color: var(--text-2); font-size: var(--text-caption); line-height: var(--leading-caption); }
.sections { display: flex; flex-direction: column; gap: var(--space-2); }
.section-card { overflow: hidden; }
.section-head { width: 100%; min-height: 64px; padding: var(--space-3) var(--space-4); display: flex; align-items: center; gap: var(--space-3); text-align: left; color: var(--text-1); }
.section-head:active { background: var(--surface-2); }
.section-number { flex: none; color: var(--primary); font-size: var(--text-caption); font-weight: 600; letter-spacing: 0.06em; }
.section-title { flex: 1; font-size: var(--text-body); line-height: var(--leading-body); font-weight: 600; }
.section-chevron { color: var(--text-3); display: inline-flex; }
.section-body { padding: 0 var(--space-4) var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); border-top: 1px solid var(--border); padding-top: var(--space-3); }
.guide-text { color: var(--text-2); font-size: var(--text-body); line-height: var(--leading-body); }
.checklist { display: flex; flex-direction: column; gap: 2px; }
.check-row { width: 100%; min-height: 48px; display: flex; align-items: flex-start; gap: var(--space-3); padding: var(--space-2) 0; text-align: left; color: var(--text-1); }
.check-box { flex: none; width: 22px; height: 22px; margin-top: 1px; border-radius: 6px; border: 1.5px solid var(--border); background: var(--surface); display: flex; align-items: center; justify-content: center; color: #fff; transition: all var(--dur-fast) var(--ease); }
.check-box.checked { background: var(--accent); border-color: var(--accent); }
.check-text { flex: 1; color: var(--text-1); font-size: var(--text-body); line-height: var(--leading-body); }
.check-row.checked .check-text { color: var(--text-3); text-decoration: line-through; }
.empty-card { overflow: hidden; }
.memo-card { padding: var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); }
.memo-head { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.memo-title-row { display: flex; align-items: center; gap: 6px; color: var(--text-1); }
.memo-title { font-size: var(--text-headline); line-height: var(--leading-headline); font-weight: 600; }
.memo-input { width: 100%; min-height: 96px; padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface-2); color: var(--text-1); font-size: var(--text-body); line-height: var(--leading-body); }
.memo-actions { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.primary-button { min-height: 48px; padding: 0 var(--space-4); border-radius: var(--radius-pill); background: var(--primary); color: #fff; display: inline-flex; align-items: center; justify-content: center; gap: 5px; font-size: var(--text-caption); font-weight: 600; }
.primary-button:disabled,
.primary-button[disabled] { background: var(--surface-2); color: var(--text-3); }
.note-list { display: flex; flex-direction: column; gap: var(--space-2); padding-top: var(--space-2); border-top: 1px solid var(--border); }
.note-row { display: flex; align-items: flex-start; gap: var(--space-2); padding: var(--space-3); border-radius: var(--radius-md); background: var(--surface-2); }
.note-bullet { flex: none; color: var(--primary); margin-top: 2px; }
.note-text { flex: 1; color: var(--text-1); font-size: var(--text-caption); line-height: var(--leading-caption); white-space: pre-wrap; word-break: break-word; }
.note-delete { flex: none; width: 36px; height: 36px; margin-top: -6px; margin-right: -6px; display: inline-flex; align-items: center; justify-content: center; color: var(--text-3); border-radius: var(--radius-pill); }
.note-empty { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-3); border-radius: var(--radius-md); background: var(--surface-2); color: var(--text-3); font-size: var(--text-caption); line-height: var(--leading-caption); }
.attribution { display: flex; align-items: flex-start; gap: 5px; color: var(--text-3); font-size: var(--text-micro); line-height: var(--leading-micro); }
</style>
