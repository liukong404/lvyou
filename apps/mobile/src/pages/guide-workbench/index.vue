<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import {
  diffTripPacks,
  getCityByAdminCode,
  hasCityAdminCode,
  searchCities,
  validateTripPack,
} from '@lvyou/core';
import type {
  CityDictionaryEntry,
  DayItem,
  Poi,
  Source,
  TripPack,
  TripPackDiff,
  ValidationIssue,
} from '@lvyou/core';
import AppBar from '../../components/AppBar.vue';
import AppSheet from '../../components/AppSheet.vue';
import GuideDraftEditor from '../../components/GuideDraftEditor.vue';
import AppIcon from '../../components/AppIcon.vue';
import type { IconName } from '../../components/AppIcon.vue';
import StateView from '../../components/StateView.vue';
import TripPackDiffList from '../../components/TripPackDiffList.vue';
import {
  GuideGatewayError,
  autoPlanGuide,
  buildGuidePack,
  clearGuideSession,
  fetchGuideAsset,
  getGuideHealth,
  getGuideLibrary,
  getGuideSession,
  importGuideLibraryLink,
  imageBytesToDataUrl,
  isGuideGatewayError,
  loadGuideConfig,
  normalizeGuideEndpoint,
  reviseGuidePack,
  resolveGuideResourceUrl,
  resolveGuideNote,
  saveGuideConfig,
  searchGuideNotes,
  setGuideLibraryHidden,
  setGuideSessionCookie,
  verifyGuideSession,
} from '../../services/guide-gateway';
import type {
  GuideAutoPlanRequest,
  GuideAutoPlanResult,
  GuideBuildNoteRef,
  GuideBuildRequest,
  GuideBuildResult,
  GuideGatewayConfig,
  GuideHealth,
  GuideLibraryCatalog,
  GuideLibraryNote,
  GuideNote,
  GuideRevisionResult,
  GuideSession,
  GuideSort,
  GuideSearchResult,
} from '../../services/guide-gateway';
import { getAndroidXhsLoginSupport, readAndroidXhsCookie } from '../../services/xhs-login';
import { useTravelStore } from '../../stores/travel';
import {
  addDaysIso,
  formatDateRange,
  formatDateShort,
  formatDateTime,
  inclusiveDays,
  todayIso,
  weekdayOf,
} from '../../utils/date';

const store = useTravelStore();

function messageOf(error: unknown): string {
  if (isGuideGatewayError(error)) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return '操作未完成，请稍后重试。';
}

/* ------------------------------ 攻略服务连接 ------------------------------ */

const initialConfig = loadGuideConfig();
const activeConfig = ref<GuideGatewayConfig>({ ...initialConfig });
const endpointInput = ref(initialConfig.endpoint);
const tokenInput = ref(initialConfig.token);
const connected = ref(false);
const connecting = ref(false);
const connectionError = ref('');
const health = ref<GuideHealth | null>(null);
const showConnectionForm = ref(initialConfig.token.trim().length === 0);
const connectionOpen = computed(() => showConnectionForm.value || !connected.value);

async function connectGateway(config: GuideGatewayConfig): Promise<void> {
  connecting.value = true;
  connectionError.value = '';
  try {
    const healthResult = await getGuideHealth(config);
    if (!healthResult.ok) {
      throw new GuideGatewayError('NOT_READY', '攻略服务尚未就绪，请稍后重试。', { retryable: true });
    }
    health.value = healthResult;
    connected.value = true;
    activeConfig.value = { ...config };
    session.value = healthResult.session;
    showConnectionForm.value = false;
    try {
      session.value = await getGuideSession(config);
      sessionError.value = '';
    } catch (sessionFailure) {
      sessionError.value = messageOf(sessionFailure);
      console.warn('[lvyou] 读取小红书登录态失败', sessionFailure);
    }
    void loadLibrary();
  } catch (error) {
    connected.value = false;
    health.value = null;
    session.value = null;
    sessionError.value = '';
    connectionError.value = messageOf(error);
    console.warn('[lvyou] 连接攻略服务失败', error);
  } finally {
    connecting.value = false;
  }
}

async function saveConnection(): Promise<void> {
  if (connecting.value) return;
  const endpoint = normalizeGuideEndpoint(endpointInput.value);
  if (!endpoint) {
    connectionError.value = '攻略服务地址无效。请填写类似 http://192.168.1.20:38765 的地址。';
    showConnectionForm.value = true;
    return;
  }
  const token = tokenInput.value.trim();
  if (!token) {
    connectionError.value = '请填写攻略服务启动输出中的访问令牌。';
    showConnectionForm.value = true;
    return;
  }
  endpointInput.value = endpoint;
  try {
    const config = saveGuideConfig({ endpoint, token });
    activeConfig.value = { ...config };
    await connectGateway(config);
  } catch (error) {
    connectionError.value = messageOf(error);
    console.warn('[lvyou] 保存攻略服务配置失败', error);
  }
}

function openConnectionEdit(): void {
  endpointInput.value = activeConfig.value.endpoint;
  tokenInput.value = activeConfig.value.token;
  connectionError.value = '';
  showConnectionForm.value = true;
}

function cancelConnectionEdit(): void {
  endpointInput.value = activeConfig.value.endpoint;
  tokenInput.value = activeConfig.value.token;
  connectionError.value = '';
  showConnectionForm.value = false;
}

/* ------------------------------ 小红书登录态 ------------------------------ */

const session = ref<GuideSession | null>(null);
const cookieInput = ref('');
const sessionError = ref('');
const sessionBusyAction = ref<'' | 'save' | 'verify' | 'clear' | 'refresh' | 'android'>('');
const sessionLoggedIn = computed(() => Boolean(session.value?.hasA1 && session.value?.hasWebSession));
const sessionIsEnv = computed(() => session.value?.source === 'env');
const androidLoginSupported = getAndroidXhsLoginSupport().supported;

const sessionStatusLabel = computed(() => {
  if (!connected.value) return '待连接';
  if (!session.value) return sessionError.value ? '读取失败' : '读取中';
  if (sessionLoggedIn.value) return '已登录';
  if (session.value.configured) return '登录态不完整';
  return '未登录';
});

const sessionStatusTone = computed(() => {
  if (!connected.value) return 'muted';
  if (!session.value) return sessionError.value ? 'warn' : 'muted';
  if (sessionLoggedIn.value) return 'ok';
  if (session.value.configured) return 'warn';
  return 'muted';
});

const sessionSourceLabel = computed(() => {
  const source = session.value?.source;
  if (source === 'env') return '攻略服务环境变量';
  if (source === 'file') return '攻略服务本地存储';
  if (source === 'none') return '未配置';
  return '攻略服务';
});

type SearchAccess = 'disconnected' | 'loading' | 'locked' | 'ready';

const searchAccess = computed<SearchAccess>(() => {
  if (!connected.value) return 'disconnected';
  if (!session.value) return sessionError.value ? 'locked' : 'loading';
  return sessionLoggedIn.value ? 'ready' : 'locked';
});
const canSearch = computed(() => searchAccess.value === 'ready');

function normalizeCookieText(input: string): string {
  return input.trim().replace(/[\r\n]+\s*/g, '; ');
}

async function refreshSession(): Promise<void> {
  if (!connected.value || sessionBusyAction.value) return;
  sessionBusyAction.value = 'refresh';
  sessionError.value = '';
  try {
    session.value = await getGuideSession(activeConfig.value);
  } catch (error) {
    sessionError.value = messageOf(error);
    console.warn('[lvyou] 刷新小红书登录态失败', error);
  } finally {
    sessionBusyAction.value = '';
  }
}

async function saveCookie(): Promise<void> {
  if (!connected.value || sessionBusyAction.value || sessionIsEnv.value) return;
  const cookie = normalizeCookieText(cookieInput.value);
  if (!cookie) {
    sessionError.value = '请先填写 Cookie。';
    return;
  }
  sessionBusyAction.value = 'save';
  sessionError.value = '';
  try {
    session.value = await setGuideSessionCookie(activeConfig.value, cookie);
    cookieInput.value = '';
    uni.showToast({ title: '登录态已保存到攻略服务', icon: 'none' });
  } catch (error) {
    sessionError.value = messageOf(error);
    console.warn('[lvyou] 保存登录态失败', error);
  } finally {
    sessionBusyAction.value = '';
  }
}

async function verifyCookie(): Promise<void> {
  if (!connected.value || sessionBusyAction.value || sessionIsEnv.value) return;
  if (!session.value?.configured) return;
  sessionBusyAction.value = 'verify';
  sessionError.value = '';
  try {
    session.value = await verifyGuideSession(activeConfig.value);
    uni.showToast({ title: '登录态校验通过', icon: 'none' });
  } catch (error) {
    sessionError.value = messageOf(error);
    console.warn('[lvyou] 校验登录态失败', error);
  } finally {
    sessionBusyAction.value = '';
  }
}

function openAndroidLogin(): void {
  if (!androidLoginSupported) {
    uni.showToast({ title: '当前环境不支持 App 内登录', icon: 'none' });
    return;
  }
  uni.navigateTo({ url: '/pages/xhs-login/index' });
}

async function useAndroidLogin(): Promise<void> {
  if (!connected.value || sessionBusyAction.value || sessionIsEnv.value) return;
  if (!androidLoginSupported) {
    sessionError.value = '当前环境不支持读取手机登录态，请使用 Cookie 方式。';
    return;
  }
  sessionBusyAction.value = 'android';
  sessionError.value = '';
  try {
    const cookie = readAndroidXhsCookie();
    session.value = await setGuideSessionCookie(activeConfig.value, cookie);
    cookieInput.value = '';
    uni.showToast({ title: '已读取手机登录态并保存', icon: 'none' });
  } catch (error) {
    sessionError.value = messageOf(error);
    console.warn('[lvyou] 读取手机登录态失败', error);
  } finally {
    sessionBusyAction.value = '';
  }
}

function logoutCookie(): void {
  if (
    !connected.value ||
    sessionBusyAction.value ||
    sessionIsEnv.value ||
    !session.value?.configured
  ) {
    return;
  }
  uni.showModal({
    title: '退出小红书登录态？',
    content: '会清除攻略服务保存的登录态；本机已选素材和行程不受影响。',
    confirmText: '退出',
    success: (response) => {
      if (response.confirm) void clearCookieOnGateway();
    },
  });
}

async function clearCookieOnGateway(): Promise<void> {
  if (!connected.value || sessionBusyAction.value) return;
  sessionBusyAction.value = 'clear';
  sessionError.value = '';
  try {
    session.value = await clearGuideSession(activeConfig.value);
    cookieInput.value = '';
    uni.showToast({ title: '已退出小红书登录态', icon: 'none' });
  } catch (error) {
    sessionError.value = messageOf(error);
    console.warn('[lvyou] 清除登录态失败', error);
  } finally {
    sessionBusyAction.value = '';
  }
}

/* ------------------------------ 规划条件 ------------------------------ */

const currentTripCity = computed<CityDictionaryEntry | null>(() => {
  const code = store.currentTrip?.pack.city.adminCode;
  return code ? (getCityByAdminCode(code) ?? null) : null;
});
const selectedCity = ref<CityDictionaryEntry | null>(currentTripCity.value);
const cityQuery = ref('');
const cityResults = computed<CityDictionaryEntry[]>(() => {
  const keyword = cityQuery.value.trim();
  if (!keyword) return [];
  return searchCities(keyword).slice(0, 20);
});

const startDate = ref(todayIso());
const endDate = ref(addDaysIso(startDate.value, 2));
const titleInput = ref('');
const preferenceInput = ref('');
const dateError = computed(() => {
  if (!startDate.value || !endDate.value) return '请选择出发和返回日期。';
  return endDate.value < startDate.value ? '返回日期不能早于出发日期。' : '';
});
const tripDays = computed(() => (dateError.value ? 0 : inclusiveDays(startDate.value, endDate.value)));

function selectCity(city: CityDictionaryEntry): void {
  selectedCity.value = city;
  cityQuery.value = '';
}

function clearCity(): void {
  selectedCity.value = null;
  cityQuery.value = '';
}

function onStartDateChange(event: { detail: { value: string } }): void {
  const value = event.detail.value;
  if (!value) return;
  const previousStart = startDate.value;
  const previousEnd = endDate.value;
  startDate.value = value;
  if (previousEnd && value > previousEnd) {
    const span = Math.max(0, inclusiveDays(previousStart, previousEnd) - 1);
    endDate.value = addDaysIso(value, span);
  }
}

function onEndDateChange(event: { detail: { value: string } }): void {
  const value = event.detail.value;
  if (value) endDate.value = value;
}

/* ------------------------------ 搜索笔记 ------------------------------ */

const sortOptions: Array<{ value: GuideSort; label: string }> = [
  { value: 'general', label: '综合' },
  { value: 'latest', label: '最新' },
  { value: 'popular', label: '最多点赞' },
];
const keywordInput = ref('');
const sort = ref<GuideSort>('general');
const searchResults = ref<GuideNote[]>([]);
const searchedKeyword = ref('');
const searchedSort = ref<GuideSort>('general');
const searchPage = ref(1);
const searchHasMore = ref(false);
const searchTouched = ref(false);
const searching = ref(false);
const loadingMore = ref(false);
const searchError = ref('');
const searchBusy = computed(() => searching.value || loadingMore.value);
const coverFailed = ref<Record<string, boolean>>({});
let searchSequence = 0;

function coverSource(note: GuideNote): string {
  if (!note.coverProxy) return '';
  return resolveGuideResourceUrl(activeConfig.value.endpoint, note.coverProxy);
}

function markCoverFailed(noteId: string): void {
  coverFailed.value = { ...coverFailed.value, [noteId]: true };
}

function formatCount(value: number | undefined | null): string {
  const count = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  if (count >= 10000) {
    return `${(count / 10000).toFixed(count >= 100000 ? 0 : 1).replace(/\.0$/, '')}万`;
  }
  return String(count);
}

function noteAuthorName(note: GuideNote): string {
  return note.author?.name?.trim() || '作者未知';
}

function noteTags(note: GuideNote): string[] {
  return (note.tags ?? []).filter((tag) => typeof tag === 'string' && tag.length > 0).slice(0, 4);
}

async function runSearch(mode: 'new' | 'more' = 'new'): Promise<void> {
  if (searchBusy.value) return;
  if (!canSearch.value) {
    if (mode === 'new') {
      uni.showToast({ title: '关键词搜索需要先登录小红书', icon: 'none' });
    }
    return;
  }
  const isNew = mode === 'new';
  const keyword = isNew ? keywordInput.value.trim() : searchedKeyword.value.trim();
  if (!keyword) {
    if (isNew) uni.showToast({ title: '请输入搜索关键词', icon: 'none' });
    return;
  }
  if (!isNew && !searchHasMore.value) return;

  const sequence = ++searchSequence;
  searchError.value = '';
  const requestSort = isNew ? sort.value : searchedSort.value;
  const requestPage = isNew ? 1 : searchPage.value + 1;

  if (isNew) {
    searching.value = true;
    searchResults.value = [];
    searchHasMore.value = false;
    searchPage.value = 1;
    searchedKeyword.value = keyword;
    searchedSort.value = sort.value;
    searchTouched.value = true;
    coverFailed.value = {};
  } else {
    loadingMore.value = true;
  }

  try {
    const result: GuideSearchResult = await searchGuideNotes(activeConfig.value, {
      keyword,
      sort: requestSort,
      page: requestPage,
      pageSize: 20,
    });
    if (sequence !== searchSequence) return;
    if (isNew) {
      searchResults.value = result.notes;
      searchedKeyword.value = result.keyword || keyword;
      searchedSort.value = result.sort;
    } else {
      const existing = new Set(searchResults.value.map((note) => note.noteId));
      searchResults.value = [
        ...searchResults.value,
        ...result.notes.filter((note) => !existing.has(note.noteId)),
      ];
    }
    searchPage.value = result.page;
    searchHasMore.value = result.hasMore;
  } catch (error) {
    if (sequence !== searchSequence) return;
    searchError.value = messageOf(error);
    console.warn('[lvyou] 搜索小红书笔记失败', error);
  } finally {
    if (sequence === searchSequence) {
      searching.value = false;
      loadingMore.value = false;
    }
  }
}

function retrySearch(): void {
  if (!keywordInput.value.trim() && searchedKeyword.value) {
    keywordInput.value = searchedKeyword.value;
  }
  void runSearch('new');
}

function selectSort(value: GuideSort): void {
  if (searchBusy.value || !canSearch.value || sort.value === value) return;
  sort.value = value;
  const keyword = keywordInput.value.trim() || searchedKeyword.value;
  if (keyword) {
    keywordInput.value = keyword;
    void runSearch('new');
  }
}

/* ------------------------------ 已选搜索笔记 ------------------------------ */

const selectedNoteMap = ref<Record<string, GuideNote>>({});
const selectedNotes = computed(() => Object.values(selectedNoteMap.value));

function isNoteSelected(noteId: string): boolean {
  return Boolean(selectedNoteMap.value[noteId]);
}

function toggleNote(note: GuideNote): void {
  const next = { ...selectedNoteMap.value };
  if (next[note.noteId]) delete next[note.noteId];
  else next[note.noteId] = note;
  selectedNoteMap.value = next;
}

/* ------------------------------ 链接笔记 ------------------------------ */

type LinkStatus = 'pending' | 'checking' | 'resolved' | 'error';

interface LinkEntry {
  id: string;
  url: string;
  status: LinkStatus;
  noteId: string;
  xsecToken: string;
  xsecSource: string;
  error: string;
}

const linkEntries = ref<LinkEntry[]>([]);
const linkInput = ref('');
const linkInputError = ref('');
let linkSequence = 0;
const resolvedLinks = computed(() =>
  linkEntries.value.filter((entry) => entry.status === 'resolved' && entry.url && entry.noteId),
);

function isXhsHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'xiaohongshu.com' ||
    host.endsWith('.xiaohongshu.com') ||
    host === 'xhslink.com' ||
    host.endsWith('.xhslink.com')
  );
}

function extractXhsUrl(text: string): string | null {
  for (const match of text.matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
    const candidate = match[0].replace(/[),.;!?，。；！？）]+$/u, '');
    try {
      const parsed = new URL(candidate);
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && isXhsHost(parsed.hostname)) {
        return candidate;
      }
    } catch {
      // 忽略无法解析的片段，继续寻找下一个链接。
    }
  }
  return null;
}

function updateLink(id: string, patch: Partial<LinkEntry>): void {
  linkEntries.value = linkEntries.value.map((entry) =>
    entry.id === id ? { ...entry, ...patch } : entry,
  );
}

function removeLink(id: string): void {
  linkEntries.value = linkEntries.value.filter((entry) => entry.id !== id);
}

function readLink(): void {
  if (!connected.value) {
    linkInputError.value = '请先连接攻略服务，再读取链接。';
    return;
  }
  const extracted = extractXhsUrl(linkInput.value);
  if (!extracted) {
    linkInputError.value = '没有识别到小红书链接。请粘贴包含 https:// 的 xiaohongshu.com 或 xhslink.com 链接。';
    return;
  }
  if (linkEntries.value.some((entry) => entry.url === extracted)) {
    uni.showToast({ title: '该链接已在清单中', icon: 'none' });
    return;
  }
  linkInputError.value = '';
  const entry: LinkEntry = {
    id: `guide-link-${++linkSequence}`,
    url: extracted,
    status: 'pending',
    noteId: '',
    xsecToken: '',
    xsecSource: '',
    error: '',
  };
  linkEntries.value = [...linkEntries.value, entry];
  linkInput.value = '';
  void resolveLinkEntry(entry.id);
}

async function resolveLinkEntry(id: string): Promise<void> {
  const current = linkEntries.value.find((entry) => entry.id === id);
  if (!current || current.status === 'checking') return;
  if (!connected.value) {
    updateLink(id, { status: 'error', error: '请先连接攻略服务，再校验链接。' });
    return;
  }
  const extracted = extractXhsUrl(current.url);
  if (!extracted) {
    updateLink(id, {
      status: 'error',
      error: '没有识别到小红书链接，请修改链接后重试。',
      noteId: '',
      xsecToken: '',
      xsecSource: '',
    });
    return;
  }
  updateLink(id, {
    url: extracted,
    status: 'checking',
    error: '',
    noteId: '',
    xsecToken: '',
    xsecSource: '',
  });
  try {
    const resolved = await resolveGuideNote(activeConfig.value, extracted);
    if (!linkEntries.value.some((entry) => entry.id === id)) return;
    const duplicate = linkEntries.value.find(
      (entry) => entry.id !== id && entry.status === 'resolved' && entry.noteId === resolved.noteId,
    );
    if (duplicate) {
      linkEntries.value = linkEntries.value.filter((entry) => entry.id !== id);
      uni.showToast({ title: '该笔记已在链接清单中', icon: 'none' });
      return;
    }
    updateLink(id, {
      url: resolved.url,
      status: 'resolved',
      noteId: resolved.noteId,
      xsecToken: resolved.xsecToken,
      xsecSource: resolved.xsecSource,
      error: '',
    });
  } catch (error) {
    updateLink(id, {
      status: 'error',
      error: messageOf(error),
      noteId: '',
      xsecToken: '',
      xsecSource: '',
    });
    console.warn('[lvyou] 校验小红书链接失败', error);
  }
}

function inputValueFromEvent(event: unknown): string {
  if (event && typeof event === 'object') {
    const detail = (event as { detail?: { value?: unknown } }).detail;
    if (detail && typeof detail.value === 'string') return detail.value;
    const target = (event as { target?: { value?: unknown } }).target;
    if (target && typeof target.value === 'string') return target.value;
  }
  return '';
}

function onLinkUrlInput(id: string, event: unknown): void {
  const current = linkEntries.value.find((entry) => entry.id === id);
  if (!current || current.status === 'checking') return;
  updateLink(id, {
    url: inputValueFromEvent(event),
    status: 'pending',
    error: '',
    noteId: '',
    xsecToken: '',
    xsecSource: '',
  });
}

function linkStatusLabel(status: LinkStatus): string {
  if (status === 'resolved') return '已校验链接';
  if (status === 'checking') return '正在读取链接';
  return '未解析链接';
}

function linkStatusIcon(status: LinkStatus): IconName {
  if (status === 'resolved') return 'check-circle';
  if (status === 'checking') return 'loader-circle';
  if (status === 'error') return 'circle-alert';
  return 'link';
}

/* ------------------------------ 本地素材库 ------------------------------ */

type LibraryCategoryValue = '' | 'route' | 'spot' | 'food' | 'planning';

const libraryCategoryOptions: Array<{ value: Exclude<LibraryCategoryValue, ''>; label: string }> = [
  { value: 'route', label: '路线' },
  { value: 'spot', label: '景点' },
  { value: 'food', label: '美食' },
  { value: 'planning', label: '规划' },
];
const libraryCatalog = ref<GuideLibraryCatalog | null>(null);
const libraryLoading = ref(false);
const libraryError = ref('');
const libraryImportInput = ref('');
const libraryImportCategory = ref<LibraryCategoryValue>('');
const libraryImporting = ref(false);
const libraryImportError = ref('');
const libraryImportNotice = ref('');
const libraryActionNoteKey = ref('');
const selectedLibraryMap = ref<Record<string, GuideLibraryNote>>({});
const selectedLibraryNotes = computed(() => Object.values(selectedLibraryMap.value));

function libraryNoteKey(note: Pick<GuideLibraryNote, 'batchId' | 'noteId'>): string {
  return `${note.batchId}:${note.noteId}`;
}

function libraryCategoryLabel(category: string): string {
  return libraryCategoryOptions.find((option) => option.value === category)?.label ?? '未分类';
}

function libraryNoteMeta(note: GuideLibraryNote): string {
  const categories = note.category.map(libraryCategoryLabel).join(' / ') || '未分类';
  return `${note.author || '作者未知'} · ${categories} · ${note.origin === 'manual' ? '手动收藏' : '正式素材'}`;
}

function libraryNoteMetaShort(note: GuideLibraryNote): string {
  const categories = note.category.map(libraryCategoryLabel).join(' / ') || '未分类';
  return `${categories} · ${note.origin === 'manual' ? '手动收藏' : '正式素材'}`;
}

function isLibraryNoteSelected(note: GuideLibraryNote): boolean {
  return Boolean(selectedLibraryMap.value[libraryNoteKey(note)]);
}

function toggleLibraryNote(note: GuideLibraryNote): void {
  const key = libraryNoteKey(note);
  const next = { ...selectedLibraryMap.value };
  if (next[key]) delete next[key];
  else next[key] = note;
  selectedLibraryMap.value = next;
}

function findLibraryNote(batchId: string, noteId: string): GuideLibraryNote | null {
  for (const batch of libraryCatalog.value?.batches ?? []) {
    if (batch.batchId !== batchId) continue;
    const note = batch.notes.find((item) => item.noteId === noteId);
    if (note) return note;
  }
  return null;
}

async function loadLibrary(): Promise<void> {
  if (!connected.value || libraryLoading.value) return;
  libraryLoading.value = true;
  libraryError.value = '';
  try {
    const catalog = await getGuideLibrary(activeConfig.value);
    libraryCatalog.value = catalog;
    const available = new Set(
      catalog.batches.flatMap((batch) => batch.notes.map((note) => libraryNoteKey(note))),
    );
    const next: Record<string, GuideLibraryNote> = {};
    for (const [key, note] of Object.entries(selectedLibraryMap.value)) {
      if (available.has(key)) next[key] = note;
    }
    selectedLibraryMap.value = next;
  } catch (error) {
    libraryError.value = messageOf(error);
    console.warn('[lvyou] 读取本地素材库失败', error);
  } finally {
    libraryLoading.value = false;
  }
}

async function importLibraryItem(): Promise<void> {
  if (libraryImporting.value) return;
  if (!connected.value) {
    libraryImportError.value = '请先连接攻略服务，再加入素材库。';
    return;
  }
  const url = libraryImportInput.value.trim();
  if (!url) {
    libraryImportError.value = '请粘贴小红书分享文案或链接。';
    return;
  }
  libraryImporting.value = true;
  libraryImportError.value = '';
  libraryImportNotice.value = '';
  try {
    const result = await importGuideLibraryLink(activeConfig.value, {
      url,
      ...(libraryImportCategory.value ? { category: libraryImportCategory.value } : {}),
    });
    libraryImportInput.value = '';
    await loadLibrary();
    const imported = findLibraryNote(result.batchId, result.noteId);
    if (imported && !isLibraryNoteSelected(imported)) toggleLibraryNote(imported);
    libraryImportNotice.value =
      result.status === 'added'
        ? `已加入素材库并选中：${result.title}`
        : result.status === 'restored'
          ? `已恢复素材库条目并选中：${result.title}`
          : result.status === 'already-formal'
            ? `这篇已在正式素材库中，已选中：${result.title}`
            : `这篇已收藏过，已选中：${result.title}`;
    uni.showToast({ title: '素材已可在本次攻略中使用', icon: 'none' });
  } catch (error) {
    libraryImportError.value = messageOf(error);
    console.warn('[lvyou] 手动加入素材库失败', error);
  } finally {
    libraryImporting.value = false;
  }
}

function confirmHideLibraryNote(note: GuideLibraryNote): void {
  if (libraryActionNoteKey.value) return;
  uni.showModal({
    title: '下架这篇素材？',
    content: `将不再显示在素材库列表，也不参与勾选。原始抓取、正式笔记和筛选记录都会保留，重新导入同一链接可恢复。\n\n${note.title}`,
    confirmText: '下架',
    success: (response) => {
      if (response.confirm) void hideLibraryNote(note);
    },
  });
}

async function hideLibraryNote(note: GuideLibraryNote): Promise<void> {
  const key = libraryNoteKey(note);
  if (libraryActionNoteKey.value) return;
  libraryActionNoteKey.value = key;
  libraryError.value = '';
  try {
    await setGuideLibraryHidden(activeConfig.value, {
      batchId: note.batchId,
      noteId: note.noteId,
      hidden: true,
    });
    if (selectedLibraryMap.value[key]) toggleLibraryNote(note);
    if (libraryImportNotice.value.includes(note.title)) libraryImportNotice.value = '';
    await loadLibrary();
    uni.showToast({ title: '已从素材库下架，原文仍保留', icon: 'none' });
  } catch (error) {
    libraryError.value = messageOf(error);
    console.warn('[lvyou] 下架素材库条目失败', error);
  } finally {
    libraryActionNoteKey.value = '';
  }
}

/* ------------------------------ 生成草稿 ------------------------------ */

const draft = ref<GuideBuildResult | null>(null);
const generating = ref(false);
const generateError = ref('');

const materialCount = computed(
  () => selectedNotes.value.length + selectedLibraryNotes.value.length + resolvedLinks.value.length,
);
const generateBlockers = computed<string[]>(() => {
  const blockers: string[] = [];
  if (!connected.value) blockers.push('请先连接攻略服务。');
  if (!selectedCity.value) blockers.push('请选择目的地城市。');
  if (!startDate.value || !endDate.value) blockers.push('请选择出发和返回日期。');
  else if (dateError.value) blockers.push(dateError.value);
  if (materialCount.value === 0) {
    blockers.push('请至少选择一篇搜索笔记、本地素材或一条已校验链接。');
  }
  return blockers;
});

function scrollToElement(id: string): void {
  if (typeof document !== 'undefined') {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  uni.pageScrollTo({ scrollTop: 999999, duration: 250 });
}

function scrollToDraft(): void {
  scrollToElement('guide-draft');
}

async function generateDraft(): Promise<void> {
  if (generating.value || autoRunning.value) return;
  const city = selectedCity.value;
  if (generateBlockers.value.length > 0 || !city) {
    generateError.value = generateBlockers.value[0] ?? '请先补全生成条件。';
    return;
  }
  generateError.value = '';
  generating.value = true;
  try {
    const notes: GuideBuildNoteRef[] = [
      ...selectedNotes.value.map((note) => ({
        noteId: note.noteId,
        xsecToken: note.xsecToken,
        xsecSource: note.xsecSource,
      })),
      ...selectedLibraryNotes.value.map((note) => ({
        noteId: note.noteId,
        library: true as const,
        batchId: note.batchId,
      })),
      ...resolvedLinks.value.map((entry) => ({ url: entry.url })),
    ];
    const request: GuideBuildRequest = {
      cityAdminCode: city.adminCode,
      cityName: city.name,
      startDate: startDate.value,
      endDate: endDate.value,
      notes,
      includeImages: true,
    };
    const title = titleInput.value.trim();
    if (title) request.title = title;
    const preference = preferenceInput.value.trim();
    if (preference) request.preference = preference;
    const result = await buildGuidePack(activeConfig.value, request);
    draft.value = result;
    autoResult.value = null;
    resetDraftFollowUps();
    saveError.value = '';
    saveSuccess.value = false;
    await nextTick();
    scrollToDraft();
  } catch (error) {
    generateError.value = messageOf(error);
    console.warn('[lvyou] 生成攻略草稿失败', error);
  } finally {
    generating.value = false;
  }
}

/* ------------------------------ 草稿预览视图 ------------------------------ */

interface DraftDayItemView {
  key: string;
  time: string;
  name: string;
  category: string;
  categoryClass: string;
  meta: string;
  intro: string;
  transit: string;
}

interface DraftDayView {
  index: number;
  dateLabel: string;
  items: DraftDayItemView[];
}

interface DraftView {
  mode: 'ai' | 'material';
  pack: TripPack;
  days: DraftDayView[];
  hasRoute: boolean;
  warnings: string[];
  issues: ValidationIssue[];
  errorCount: number;
}

function categoryLabel(category: Poi['cat']): string {
  if (category === 'spot') return '景点';
  if (category === 'food') return '美食';
  if (category === 'transit') return '交通';
  if (category === 'stay') return '住宿';
  return '其他';
}

function tripStatusLabel(status: TripPack['trip']['status']): string {
  if (status === 'completed') return '已完成';
  if (status === 'ongoing') return '进行中';
  return '计划中';
}

function transitText(transit: DayItem['transit']): string {
  if (!transit) return '';
  const mode = transit.mode === 'walk' ? '步行' : transit.mode === 'taxi' ? '打车' : '地铁';
  return `${mode}约 ${transit.minutes} 分钟${transit.note ? ` · ${transit.note}` : ''}`;
}

function packDayDateLabel(start: string, index: number): string {
  try {
    const date = addDaysIso(start, index - 1);
    return `${formatDateShort(date)} ${weekdayOf(date)}`;
  } catch {
    return '';
  }
}

const draftView = computed<DraftView | null>(() => {
  const result = draft.value;
  if (!result) return null;
  const pack = result.pack;
  const poiById = new Map(pack.pois.map((poi) => [poi.id, poi]));
  const days: DraftDayView[] = [...pack.days]
    .sort((left, right) => left.index - right.index)
    .map((day) => ({
      index: day.index,
      dateLabel: packDayDateLabel(pack.trip.startDate, day.index),
      items: day.items.map((item, itemIndex) => {
        const poi = poiById.get(item.poiId);
        return {
          key: `${day.index}-${item.poiId}-${itemIndex}`,
          time: item.time ?? '待定',
          name: poi?.name ?? '地点信息缺失',
          category: poi ? categoryLabel(poi.cat) : '',
          categoryClass: poi ? `cat-${poi.cat}` : '',
          meta: poi
            ? [
                poi.district ?? '',
                poi.hours ? `开放 ${poi.hours}` : '',
                poi.ticket ? `门票 ${poi.ticket}` : '',
              ]
                .filter((part) => part.length > 0)
                .join(' · ')
            : '草稿引用了未提供的地点',
          intro: poi?.intro ?? '',
          transit: transitText(item.transit),
        };
      }),
    }));
  const warnings = [...new Set(result.warnings ?? [])];
  const assetPaths = new Set((result.assets ?? []).map((asset) => asset.path));
  const localValidation = validateTripPack(pack, {
    cityExists: hasCityAdminCode,
    imageExists: (path) => assetPaths.has(path),
  });
  const issues = localValidation.issues;
  return {
    mode: result.mode,
    pack,
    days,
    hasRoute: days.some((day) => day.items.length > 0),
    warnings,
    issues,
    errorCount: issues.filter((issue) => issue.severity === 'error').length,
  };
});

/* ------------------------------ 草稿编辑与 AI 修改提案 ------------------------------ */

const editorOpen = ref(false);
const revisionInstruction = ref('');
const revisionRunning = ref(false);
const revisionError = ref('');
const revisionProposal = ref<(GuideRevisionResult & { diff: TripPackDiff }) | null>(null);
const overwritePreview = ref<{
  diff: TripPackDiff;
  beforeRevision: number;
  afterRevision: number;
  status: TripPack['trip']['status'];
} | null>(null);

function resetDraftFollowUps(): void {
  revisionProposal.value = null;
  revisionError.value = '';
  overwritePreview.value = null;
}

function openDraftEditor(): void {
  if (!draft.value) return;
  editorOpen.value = true;
}

function onDraftEdited(pack: TripPack): void {
  const current = draft.value;
  if (!current) return;
  draft.value = { ...current, pack };
  resetDraftFollowUps();
  saveError.value = '';
  saveSuccess.value = false;
}

function sourceIcon(type: Source['type']): IconName {
  if (type === 'note') return 'notebook-pen';
  if (type === 'link') return 'link';
  if (type === 'screenshot') return 'image';
  return 'book-open';
}

function sourceMeta(source: Source): string {
  return [
    source.type === 'note'
      ? '笔记'
      : source.type === 'link'
        ? '链接'
        : source.type === 'screenshot'
          ? '截图'
          : '文本',
    source.author ?? '',
    source.capturedAt ?? '',
    source.files.length > 0 ? `${source.files.length} 张图片` : '',
  ]
    .filter((part) => part.length > 0)
    .join(' · ');
}

/* ------------------------------ AI 自动做攻略 ------------------------------ */

const autoInstruction = ref('');
const autoRunning = ref(false);
const autoError = ref('');
const autoErrorCode = ref('');
const autoResult = ref<GuideAutoPlanResult | null>(null);

const autoBlockers = computed<string[]>(() => {
  const blockers: string[] = [];
  if (!connected.value) blockers.push('请先连接攻略服务。');
  if (!selectedCity.value) blockers.push('请先选择目的地城市。');
  if (!startDate.value || !endDate.value) blockers.push('请选择出发和返回日期。');
  else if (dateError.value) blockers.push(dateError.value);
  return blockers;
});

const autoErrorHint = computed(() => {
  if (!autoError.value) return '';
  if (autoErrorCode.value === 'UNAUTHENTICATED') {
    return '请先在下方“小红书登录态”区域保存并校验 Cookie，再重试自动做攻略。';
  }
  if (autoErrorCode.value === 'LLM_NOT_CONFIGURED') {
    return '攻略服务尚未配置 AI 模型。请配置模型后重试；也可以使用下方的手动搜索或链接入口生成素材草稿。';
  }
  if (autoErrorCode.value === 'LLM_OUTPUT_INVALID') {
    return '模型返回的攻略结构不符合要求，可以调整指令后重试；手动搜索和链接入口仍可用。';
  }
  return '';
});

async function runAutoPlan(): Promise<void> {
  if (autoRunning.value || generating.value) return;
  const city = selectedCity.value;
  if (autoBlockers.value.length > 0 || !city) {
    autoError.value = autoBlockers.value[0] ?? '请先补全目的地与日期。';
    autoErrorCode.value = '';
    return;
  }
  autoError.value = '';
  autoErrorCode.value = '';
  autoResult.value = null;
  autoRunning.value = true;
  try {
    const request: GuideAutoPlanRequest = {
      cityAdminCode: city.adminCode,
      cityName: city.name,
      startDate: startDate.value,
      endDate: endDate.value,
      includeImages: true,
    };
    const instruction = autoInstruction.value.trim();
    if (instruction) request.instruction = instruction;
    const title = titleInput.value.trim();
    if (title) request.title = title;
    const result = await autoPlanGuide(activeConfig.value, request);
    draft.value = result;
    autoResult.value = result;
    resetDraftFollowUps();
    saveError.value = '';
    saveSuccess.value = false;
    await nextTick();
    scrollToDraft();
  } catch (error) {
    if (isGuideGatewayError(error)) autoErrorCode.value = error.code;
    autoError.value = messageOf(error);
    console.warn('[lvyou] AI 自动做攻略失败', error);
  } finally {
    autoRunning.value = false;
  }
}

/* ------------------------------ AI 修改提案 ------------------------------ */

async function runRevision(): Promise<void> {
  if (!draft.value || revisionRunning.value || generating.value || autoRunning.value) return;
  if (!connected.value) {
    revisionError.value = '请先连接攻略服务，再让 AI 修改这份攻略。';
    return;
  }
  if (health.value && !health.value.llmConfigured) {
    revisionError.value = '攻略服务尚未配置 AI 模型，无法生成修改提案。';
    return;
  }
  const instruction = revisionInstruction.value.trim();
  if (!instruction) {
    revisionError.value = '请填写希望 AI 如何修改这份攻略。';
    return;
  }
  revisionRunning.value = true;
  revisionError.value = '';
  revisionProposal.value = null;
  try {
    const result = await reviseGuidePack(activeConfig.value, {
      pack: draft.value.pack,
      instruction,
    });
    revisionProposal.value = {
      ...result,
      diff: diffTripPacks(draft.value.pack, result.pack),
    };
  } catch (error) {
    revisionError.value = messageOf(error);
    console.warn('[lvyou] AI 修改攻略失败', error);
  } finally {
    revisionRunning.value = false;
  }
}

function discardRevision(): void {
  if (revisionRunning.value) return;
  revisionProposal.value = null;
  revisionError.value = '';
}

async function applyRevision(): Promise<void> {
  const proposal = revisionProposal.value;
  const current = draft.value;
  if (!proposal || !current || proposal.diff.changes.length === 0) return;
  draft.value = {
    ...current,
    mode: 'ai',
    pack: proposal.pack,
    issues: proposal.issues,
    warnings: [...new Set([...(current.warnings ?? []), ...proposal.warnings])],
  };
  revisionProposal.value = null;
  revisionInstruction.value = '';
  overwritePreview.value = null;
  saveError.value = '';
  saveSuccess.value = false;
  uni.showToast({ title: '修改已应用到草稿，尚未写入本机', icon: 'none' });
  await nextTick();
  scrollToDraft();
}

/* ------------------------------ 保存到本机 ------------------------------ */

const saving = ref(false);
const saveStage = ref<'' | 'downloading' | 'saving'>('');
const saveError = ref('');
const saveSuccess = ref(false);

function cancelOverwrite(): void {
  overwritePreview.value = null;
  saveError.value = '';
}

async function saveDraft(confirmed = false): Promise<void> {
  if (!draft.value || saving.value) return;
  const current = draft.value;
  const pack = current.pack;
  saveError.value = '';

  const assetUrls: Record<string, string> = {};
  for (const asset of current.assets ?? []) {
    if (asset.path && asset.url) assetUrls[asset.path] = asset.url;
  }

  const validation = validateTripPack(pack, {
    cityExists: hasCityAdminCode,
    imageExists: (path) => Object.prototype.hasOwnProperty.call(assetUrls, path),
  });
  if (!validation.ok || !validation.pack) {
    const issues = validation.issues
      .filter((issue) => issue.severity === 'error')
      .map((issue) => issue.message);
    saveError.value = issues.join('；') || '草稿未通过本地校验。';
    uni.showModal({
      title: '草稿无法保存',
      content: issues.slice(0, 5).join('\n') || '草稿未通过本地校验。',
      showCancel: false,
    });
    console.warn('[lvyou] 草稿本地校验失败', issues);
    return;
  }

  const existing = store.trips.find((trip) => trip.pack.trip.id === pack.trip.id);
  if (existing && !confirmed) {
    overwritePreview.value = {
      diff: diffTripPacks(existing.pack, pack),
      beforeRevision: existing.pack.revision,
      afterRevision: Math.max(existing.pack.revision, pack.revision) + 1,
      status: existing.pack.trip.status,
    };
    saveSuccess.value = false;
    await nextTick();
    scrollToElement('guide-save');
    return;
  }
  if (existing && confirmed) {
    const latestDiff = diffTripPacks(existing.pack, pack);
    if (!overwritePreview.value || JSON.stringify(latestDiff) !== JSON.stringify(overwritePreview.value.diff)) {
      overwritePreview.value = {
        diff: latestDiff,
        beforeRevision: existing.pack.revision,
        afterRevision: Math.max(existing.pack.revision, pack.revision) + 1,
        status: existing.pack.trip.status,
      };
      saveError.value = '本机行程或草稿内容已变化，请重新核对修改对比后再确认。';
      await nextTick();
      scrollToElement('guide-save');
      return;
    }
  }
  overwritePreview.value = null;

  saving.value = true;
  saveStage.value = 'downloading';
  saveSuccess.value = false;
  try {
    const images: Record<string, string> = {};
    for (const [path, url] of Object.entries(assetUrls)) {
      const asset = await fetchGuideAsset(activeConfig.value, url);
      images[path] = imageBytesToDataUrl(asset.bytes, asset.contentType, path);
    }
    saveStage.value = 'saving';
    const result = store.applyImport(pack, images, { mode: 'overwrite' });
    if (!result.ok) {
      saveError.value = result.issues.join('；') || '本机行程保存失败。';
      uni.showModal({
        title: '保存失败',
        content: result.issues.slice(0, 5).join('\n') || '本机行程保存失败。',
        showCancel: false,
      });
      console.warn('[lvyou] 本机行程校验失败', result.issues);
      return;
    }
    saveSuccess.value = true;
    uni.showModal({
      title: '已保存到我的行程',
      content: `${pack.city.name} · ${pack.trip.title}\n可在“行程”中查看并继续补充。`,
      confirmText: '查看行程',
      cancelText: '留在本页',
      success: (response) => {
        if (response.confirm) uni.reLaunch({ url: '/pages/trips/index' });
      },
    });
  } catch (error) {
    saveError.value = `保存未完成：${messageOf(error)}`;
    uni.showModal({
      title: '保存未完成',
      content: `${saveError.value}\n\n本地行程未被修改，可以重试保存。`,
      showCancel: false,
    });
    console.warn('[lvyou] 保存攻略草稿失败', error);
  } finally {
    saving.value = false;
    saveStage.value = '';
  }
}

async function confirmOverwriteSave(): Promise<void> {
  if (!overwritePreview.value) return;
  await saveDraft(true);
}

onMounted(() => {
  if (activeConfig.value.token) {
    showConnectionForm.value = false;
    void connectGateway(activeConfig.value);
  } else {
    showConnectionForm.value = true;
  }
});
</script>

<template>
  <view class="page-shell">
    <view class="mobile-frame guide-page">
      <AppBar title="做攻略" subtitle="从笔记到路线，先预览再保存" back />

      <view class="page-pad page-stack">
        <!-- AI 自动做攻略 -->
        <view class="card step-card ai-card">
          <view class="card-head">
            <view class="step-icon ai-icon"><AppIcon name="sparkles" :size="18" /></view>
            <view class="head-copy">
              <text class="card-title">AI 自动做攻略</text>
              <text class="card-desc">只下发指令，AI 自己去查小红书并整理</text>
            </view>
            <view v-if="autoResult" class="count-badge">AI 已生成</view>
          </view>
          <text class="helper">你负责提出要求与做决定。AI 会根据城市、日期和指令检索小红书、挑选笔记，再整理成可预览、可修改的攻略草稿。</text>
          <view class="ai-context">
            <view class="ai-context-item" :class="{ missing: !selectedCity }">
              <AppIcon name="map-pin" :size="15" />
              <text>{{ selectedCity ? selectedCity.name : '尚未选择城市' }}</text>
            </view>
            <view class="ai-context-item">
              <AppIcon name="calendar-days" :size="15" />
              <text v-if="!dateError" class="tabular">{{ startDate }} 至 {{ endDate }}</text>
              <text v-else>日期待调整</text>
            </view>
          </view>
          <text class="field-hint">城市与日期沿用下方“规划条件”，可以先修改再回来生成。</text>
          <view class="field">
            <text class="field-label">你的要求</text>
            <textarea
              v-model="autoInstruction"
              class="field-textarea instruction-textarea"
              :maxlength="1000"
              placeholder="例如：帮我做重庆3天2晚，少走路，想吃火锅，住解放碑附近"
            />
            <text class="field-hint">可以写节奏、同行人、想吃什么、住在哪里；不写时 AI 按城市和日期自行判断。</text>
          </view>
          <view v-if="connected && health && !health.llmConfigured" class="warn-box">
            <AppIcon name="triangle-alert" :size="17" />
            <text>攻略服务未配置 AI 模型，自动做攻略会失败。请让攻略服务配置模型后重试；手动搜索与链接生成仍可使用。</text>
          </view>
          <view v-if="connected && session && !sessionLoggedIn" class="warn-box">
            <AppIcon name="triangle-alert" :size="17" />
            <text>AI 自动检索需要小红书登录态。请先在下方“小红书登录态”保存并校验 Cookie；未登录时可使用链接生成攻略。</text>
          </view>
          <view v-if="autoRunning" class="generating-box">
            <AppIcon name="loader-circle" :size="22" class="spin" />
            <view class="generating-copy">
              <text class="generating-title">AI 正在查小红书并做攻略</text>
              <text class="generating-desc">正在生成检索词、读取候选笔记并规划路线；通常需要一到数分钟，请保持本页打开。</text>
            </view>
          </view>
          <view v-else-if="autoError" class="error-box">
            <AppIcon name="circle-alert" :size="17" />
            <text>{{ autoError }}</text>
          </view>
          <view v-if="autoErrorHint" class="warn-box">
            <AppIcon name="triangle-alert" :size="17" />
            <text>{{ autoErrorHint }}</text>
          </view>
          <text v-if="autoBlockers.length > 0 && !autoRunning" class="blocker-hint">
            <AppIcon name="info" :size="14" />
            <text>{{ autoBlockers[0] }}</text>
          </text>
          <button
            class="primary-button wide focus-ring"
            :disabled="autoBlockers.length > 0 || autoRunning || generating"
            @click="runAutoPlan"
          >
            <AppIcon
              :name="autoRunning ? 'loader-circle' : 'sparkles'"
              :size="18"
              :class="{ spin: autoRunning }"
            />
            <text>{{ autoRunning ? 'AI 正在检索与规划…' : '让 AI 查小红书并做攻略' }}</text>
          </button>
          <view v-if="autoResult" class="auto-result">
            <view class="auto-result-head">
              <AppIcon name="check-circle" :size="17" />
              <text>AI 已检索 {{ autoResult.candidatesScanned }} 篇，采用 {{ autoResult.selectedNotes.length }} 篇</text>
            </view>
            <view v-if="autoResult.queries.length > 0" class="auto-result-block">
              <text class="auto-result-label">检索词</text>
              <view class="auto-queries">
                <text v-for="query in autoResult.queries" :key="query" class="auto-query">{{ query }}</text>
              </view>
            </view>
            <view v-if="autoResult.selectedNotes.length > 0" class="auto-result-block">
              <text class="auto-result-label">采用的笔记</text>
              <view v-for="note in autoResult.selectedNotes" :key="note.noteId" class="auto-note">
                <AppIcon name="notebook-pen" :size="14" />
                <view class="auto-note-copy">
                  <text class="auto-note-title">{{ note.title || '未显示标题' }}</text>
                  <text class="auto-note-meta">{{ note.author || '作者未知' }} · 赞 {{ formatCount(note.stats?.liked) }}</text>
                </view>
              </view>
            </view>
            <text class="field-hint">草稿已进入页面下方的预览，可继续调整指令后重新生成，再保存到本机。</text>
          </view>
        </view>

        <!-- 1. 攻略服务 -->
        <view id="guide-connection" class="card step-card">
          <view class="card-head">
            <view class="step-icon"><AppIcon name="server" :size="18" /></view>
            <view class="head-copy">
              <text class="card-title">攻略服务</text>
              <text class="card-desc">连接后搜索笔记、生成攻略草稿</text>
            </view>
            <view v-if="connected" class="status-badge ok">
              <view class="status-dot" />
              <text>已连接</text>
            </view>
          </view>

          <view v-if="connecting" class="inline-loading">
            <AppIcon name="loader-circle" :size="17" class="spin" />
            <text>正在连接攻略服务…</text>
          </view>

          <template v-if="connectionOpen">
            <text class="helper">攻略服务是这个 App 连接的后台地址。在手机上使用时，请填写手机能够访问的地址；访问令牌可在攻略服务启动输出中查看。</text>
            <view class="field">
              <text class="field-label">服务地址</text>
              <input
                v-model="endpointInput"
                class="field-input"
                type="text"
                :maxlength="200"
                :disabled="connecting"
                placeholder="http://127.0.0.1:38765"
              />
              <text class="field-hint">默认地址为 http://127.0.0.1:38765，只需填到服务根地址，不要包含 /v1。</text>
            </view>
            <view class="field">
              <text class="field-label">访问令牌</text>
              <input
                v-model="tokenInput"
                class="field-input"
                type="text"
                password
                :maxlength="200"
                :disabled="connecting"
                placeholder="粘贴攻略服务启动时输出的 token"
              />
            </view>
            <view v-if="connectionError" class="error-box">
              <AppIcon name="circle-alert" :size="17" />
              <text>{{ connectionError }}</text>
            </view>
            <view class="button-row">
              <button
                class="primary-button grow focus-ring"
                :disabled="connecting || !endpointInput.trim() || !tokenInput.trim()"
                @click="saveConnection"
              >
                <AppIcon name="wifi" :size="17" />
                <text>{{ connecting ? '正在连接…' : '保存并连接' }}</text>
              </button>
              <button
                v-if="connected"
                class="secondary-button focus-ring"
                :disabled="connecting"
                @click="cancelConnectionEdit"
              >
                取消
              </button>
            </view>
          </template>

          <template v-else-if="connected && health">
            <view class="summary-list">
              <view class="summary-row">
                <text class="summary-label">服务版本</text>
                <text class="summary-value">{{ health.version || '未知' }}</text>
              </view>
              <view class="summary-row">
                <text class="summary-label">AI 模型</text>
                <text class="summary-value" :class="{ 'value-warn': !health.llmConfigured }">
                  {{ health.llmConfigured ? (health.llmModel ? `可用 · ${health.llmModel}` : '可用') : '未配置，仅生成素材草稿' }}
                </text>
              </view>
            </view>
            <view v-if="!health.llmConfigured" class="warn-box">
              <AppIcon name="triangle-alert" :size="17" />
              <text>未配置 AI 模型：生成结果只整理素材，不会包含路线。可以先保存为行程，或在配置模型后重新生成。</text>
            </view>
            <button class="secondary-button wide focus-ring" @click="openConnectionEdit">
              <AppIcon name="settings" :size="16" />
              <text>连接设置</text>
            </button>
          </template>
        </view>

        <!-- 2. 登录态 -->
        <view class="card step-card">
          <view class="card-head">
            <view class="step-icon"><AppIcon name="user-round" :size="18" /></view>
            <view class="head-copy">
              <text class="card-title">小红书登录态</text>
              <text class="card-desc">关键词搜索与排序需要登录</text>
            </view>
            <view class="status-badge" :class="sessionStatusTone">
              <view class="status-dot" />
              <text>{{ sessionStatusLabel }}</text>
            </view>
          </view>

          <view v-if="!connected" class="info-box">
            <AppIcon name="info" :size="16" />
            <text>连接攻略服务后，这里会显示登录态。没有登录态也可以先用链接生成攻略。</text>
          </view>
          <template v-else>
            <view v-if="sessionError" class="error-box">
              <AppIcon name="circle-alert" :size="17" />
              <text>{{ sessionError }}</text>
              <button
                class="inline-action focus-ring"
                :disabled="sessionBusyAction !== ''"
                @click="refreshSession"
              >
                {{ sessionBusyAction === 'refresh' ? '重试中…' : '重试' }}
              </button>
            </view>

            <template v-if="session">
              <view class="session-checks">
                <view class="session-check" :class="{ ok: session.hasA1 }">
                  <AppIcon :name="session.hasA1 ? 'check' : 'x'" :size="13" />
                  <text>a1 {{ session.hasA1 ? '已具备' : '缺失' }}</text>
                </view>
                <view class="session-check" :class="{ ok: session.hasWebSession }">
                  <AppIcon :name="session.hasWebSession ? 'check' : 'x'" :size="13" />
                  <text>web_session {{ session.hasWebSession ? '已具备' : '缺失' }}</text>
                </view>
              </view>
              <text class="helper">
                来源：{{ sessionSourceLabel }}<template v-if="session.updatedAt"> · 更新于 {{ formatDateTime(session.updatedAt) }}</template>
              </text>

              <view v-if="sessionIsEnv" class="info-box">
                <AppIcon name="info" :size="16" />
                <text>登录态由攻略服务环境变量提供，无法在 App 内修改。</text>
              </view>

              <template v-else>
                <view v-if="androidLoginSupported" class="field">
                  <text class="field-label">Android App 内登录</text>
                  <text class="field-hint">
                    在打开的页面登录小红书，完成后返回本页，再点“读取手机登录态”。登录态只发送给攻略服务，不保存在本机。
                  </text>
                  <view class="button-row">
                    <button
                      class="primary-button grow focus-ring"
                      :disabled="sessionBusyAction !== ''"
                      @click="openAndroidLogin"
                    >
                      <AppIcon name="external-link" :size="17" />
                      <text>打开小红书登录</text>
                    </button>
                    <button
                      class="secondary-button grow focus-ring"
                      :disabled="sessionBusyAction !== ''"
                      @click="useAndroidLogin"
                    >
                      <AppIcon
                        :name="sessionBusyAction === 'android' ? 'loader-circle' : 'check-circle'"
                        :size="17"
                        :class="{ spin: sessionBusyAction === 'android' }"
                      />
                      <text>{{ sessionBusyAction === 'android' ? '正在读取…' : '读取手机登录态' }}</text>
                    </button>
                  </view>
                </view>
                <view class="field">
                  <text class="field-label">Cookie</text>
                  <textarea
                    v-model="cookieInput"
                    class="field-textarea cookie-textarea"
                    :maxlength="24000"
                    :disabled="sessionBusyAction !== ''"
                    placeholder="粘贴包含 a1 与 web_session 的 Cookie，例如 a1=...; web_session=..."
                  />
                  <text class="field-hint">支持多行粘贴，发送前会合并为一行。Cookie 只发给攻略服务，不保存在本机。</text>
                </view>
                <view class="button-row">
                  <button
                    class="primary-button grow focus-ring"
                    :disabled="!cookieInput.trim() || sessionBusyAction !== ''"
                    @click="saveCookie"
                  >
                    <AppIcon
                      :name="sessionBusyAction === 'save' ? 'loader-circle' : 'upload'"
                      :size="17"
                      :class="{ spin: sessionBusyAction === 'save' }"
                    />
                    <text>{{ sessionBusyAction === 'save' ? '正在保存…' : '保存登录态' }}</text>
                  </button>
                </view>
                <view class="button-row">
                  <button
                    class="secondary-button grow focus-ring"
                    :disabled="!session.configured || sessionBusyAction !== ''"
                    @click="verifyCookie"
                  >
                    <AppIcon
                      :name="sessionBusyAction === 'verify' ? 'loader-circle' : 'check-circle'"
                      :size="17"
                      :class="{ spin: sessionBusyAction === 'verify' }"
                    />
                    <text>{{ sessionBusyAction === 'verify' ? '正在校验…' : '校验登录态' }}</text>
                  </button>
                  <button
                    class="secondary-button danger-soft grow focus-ring"
                    :disabled="!session.configured || sessionBusyAction !== ''"
                    @click="logoutCookie"
                  >
                    <AppIcon
                      :name="sessionBusyAction === 'clear' ? 'loader-circle' : 'log-out'"
                      :size="17"
                      :class="{ spin: sessionBusyAction === 'clear' }"
                    />
                    <text>{{ sessionBusyAction === 'clear' ? '正在退出…' : '退出登录' }}</text>
                  </button>
                </view>
              </template>

              <view v-if="!sessionLoggedIn" class="warn-box">
                <AppIcon name="triangle-alert" :size="17" />
                <text>关键词搜索需要同时具备 a1 与 web_session。未登录或登录态不完整时，搜索会保持禁用；仍可粘贴链接生成攻略。</text>
              </view>
            </template>

            <view v-else-if="!sessionError" class="inline-loading">
              <AppIcon name="loader-circle" :size="17" class="spin" />
              <text>正在读取登录态…</text>
            </view>
          </template>
        </view>

        <!-- 3. 规划条件 -->
        <view class="card step-card">
          <view class="card-head">
            <view class="step-icon"><AppIcon name="compass" :size="18" /></view>
            <view class="head-copy">
              <text class="card-title">规划条件</text>
              <text class="card-desc">告诉攻略服务目的地与日期</text>
            </view>
          </view>

          <view class="field">
            <text class="field-label">目的地城市</text>
            <template v-if="selectedCity">
              <view class="selected-city">
                <view class="selected-city-icon"><AppIcon name="map-pin" :size="18" /></view>
                <view class="selected-city-copy">
                  <text class="selected-city-name">{{ selectedCity.name }}</text>
                  <text class="selected-city-meta">{{ selectedCity.province }} · {{ selectedCity.adminCode }}</text>
                </view>
                <button class="text-button focus-ring" @click="clearCity">更换</button>
              </view>
            </template>
            <template v-else>
              <view class="input-wrap">
                <AppIcon name="search" :size="17" />
                <input
                  v-model="cityQuery"
                  class="input-wrap-field"
                  type="text"
                  placeholder="搜索城市或省份，例如 重庆"
                />
                <button v-if="cityQuery" class="clear-button focus-ring" aria-label="清空城市搜索" @click="cityQuery = ''">
                  <AppIcon name="x" :size="15" />
                </button>
              </view>
              <view v-if="cityQuery.trim().length > 0" class="city-results">
                <button
                  v-for="city in cityResults"
                  :key="city.adminCode"
                  class="city-result focus-ring"
                  @click="selectCity(city)"
                >
                  <view class="city-result-icon"><AppIcon name="building-2" :size="15" /></view>
                  <text class="city-result-name">{{ city.name }}</text>
                  <text class="city-result-province">{{ city.province }}</text>
                </button>
                <text v-if="cityResults.length === 0" class="field-hint city-empty">没有匹配的城市，换个城市名或省份试试。</text>
              </view>
              <text v-else class="field-hint">输入城市名或省份，从列表中选择目的地。</text>
            </template>
          </view>

          <view class="date-row">
            <view class="field date-field">
              <text class="field-label">出发日期</text>
              <picker mode="date" :value="startDate" @change="onStartDateChange">
                <view class="date-picker">
                  <text class="tabular">{{ startDate }}</text>
                  <AppIcon name="calendar-days" :size="16" />
                </view>
              </picker>
            </view>
            <view class="field date-field">
              <text class="field-label">返回日期</text>
              <picker mode="date" :value="endDate" :start="startDate" @change="onEndDateChange">
                <view class="date-picker">
                  <text class="tabular">{{ endDate }}</text>
                  <AppIcon name="calendar-days" :size="16" />
                </view>
              </picker>
            </view>
          </view>
          <view v-if="dateError" class="error-box">
            <AppIcon name="circle-alert" :size="17" />
            <text>{{ dateError }}</text>
          </view>
          <text v-else class="field-hint">共 {{ tripDays }} 天{{ selectedCity ? ` · ${selectedCity.name}` : '' }}。预览后仍可修改日期并重新生成。</text>

          <view class="field">
            <text class="field-label">攻略标题（可选）</text>
            <input
              v-model="titleInput"
              class="field-input"
              type="text"
              :maxlength="80"
              placeholder="不填写时由攻略服务生成"
            />
          </view>
          <view class="field">
            <text class="field-label">偏好补充（可选）</text>
            <textarea
              v-model="preferenceInput"
              class="field-textarea preference-textarea"
              :maxlength="300"
              placeholder="例如：亲子、少走路、想把美食排得更密"
            />
          </view>
        </view>

        <!-- 4. 搜索 -->
        <view class="card step-card">
          <view class="card-head">
            <view class="step-icon"><AppIcon name="search" :size="18" /></view>
            <view class="head-copy">
              <text class="card-title">搜索笔记</text>
              <text class="card-desc">按关键词查找路线与美食笔记</text>
            </view>
            <view v-if="canSearch && searchTouched && searchResults.length > 0" class="count-badge">
              {{ searchResults.length }} 篇
            </view>
          </view>

          <view v-if="searchAccess === 'disconnected'" class="info-box">
            <AppIcon name="info" :size="16" />
            <text>连接攻略服务后，可按关键词搜索小红书笔记。未登录时也可以直接使用下方链接生成攻略。</text>
          </view>
          <view v-else-if="searchAccess === 'loading'" class="inline-loading">
            <AppIcon name="loader-circle" :size="17" class="spin" />
            <text>正在读取登录态…</text>
          </view>
          <view v-else-if="searchAccess === 'locked'" class="warn-box">
            <AppIcon name="triangle-alert" :size="17" />
            <text>关键词搜索和排序需要完整的小红书登录态（a1 与 web_session）。请先在“小红书登录态”保存并校验 Cookie；未登录时仍可粘贴链接生成攻略。</text>
          </view>

          <view class="search-bar">
            <AppIcon name="search" :size="17" />
            <input
              v-model="keywordInput"
              class="search-field"
              type="text"
              confirm-type="search"
              :disabled="!canSearch || searchBusy"
              placeholder="例如：重庆 三天两夜 美食"
              @confirm="runSearch('new')"
            />
            <button
              v-if="keywordInput"
              class="clear-button focus-ring"
              aria-label="清空关键词"
              :disabled="!canSearch || searchBusy"
              @click="keywordInput = ''"
            >
              <AppIcon name="x" :size="15" />
            </button>
          </view>
          <view class="sort-row">
            <button
              v-for="option in sortOptions"
              :key="option.value"
              class="sort-chip focus-ring"
              :class="{ active: sort === option.value }"
              :disabled="!canSearch || searchBusy"
              :aria-pressed="sort === option.value ? 'true' : 'false'"
              @click="selectSort(option.value)"
            >
              <text>{{ option.label }}</text>
            </button>
          </view>
          <button
            class="primary-button wide focus-ring"
            :disabled="!canSearch || searchBusy || !keywordInput.trim()"
            @click="runSearch('new')"
          >
            <AppIcon
              :name="searching ? 'loader-circle' : 'search'"
              :size="17"
              :class="{ spin: searching }"
            />
            <text>{{ searching ? '正在搜索…' : '搜索' }}</text>
          </button>

          <template v-if="canSearch">
            <view v-if="searching" class="state-wrap">
              <StateView
                kind="loading"
                title="正在搜索小红书笔记"
                description="正在按所选排序读取候选笔记，请稍候。"
              />
            </view>
            <template v-else>
              <view v-if="searchError && searchResults.length === 0" class="state-wrap">
                <StateView
                  kind="error"
                  title="搜索没有完成"
                  :description="searchError"
                  action-label="重试"
                  @action="retrySearch"
                />
              </view>
              <view v-else-if="!searchTouched && searchResults.length === 0" class="quiet-box">
                <AppIcon name="info" :size="15" />
                <text>输入关键词并选择排序，搜索候选笔记后勾选想用的素材。</text>
              </view>
              <view v-else-if="searchTouched && searchResults.length === 0" class="state-wrap">
                <StateView
                  kind="empty"
                  title="没有找到相关笔记"
                  description="换个关键词或排序再试；也可以直接粘贴小红书链接。"
                />
              </view>
              <template v-else>
                <view v-if="searchError" class="error-box">
                  <AppIcon name="circle-alert" :size="17" />
                  <text>{{ searchError }}</text>
                  <button
                    v-if="searchHasMore"
                    class="inline-action focus-ring"
                    :disabled="searchBusy"
                    @click="runSearch('more')"
                  >
                    重试
                  </button>
                </view>
                <view class="note-list">
                  <button
                    v-for="note in searchResults"
                    :key="note.noteId"
                    class="note-card focus-ring"
                    :class="{ selected: isNoteSelected(note.noteId) }"
                    role="checkbox"
                    :aria-checked="isNoteSelected(note.noteId) ? 'true' : 'false'"
                    :aria-label="`${isNoteSelected(note.noteId) ? '取消选择' : '选择'}笔记：${note.title}`"
                    @click="toggleNote(note)"
                  >
                    <view class="note-cover">
                      <image
                        v-if="note.coverProxy && !coverFailed[note.noteId]"
                        class="note-cover-image"
                        :src="coverSource(note)"
                        mode="aspectFill"
                        @error="markCoverFailed(note.noteId)"
                      />
                      <view v-else class="note-cover-fallback">
                        <AppIcon name="image" :size="22" />
                        <text>暂无封面</text>
                      </view>
                    </view>
                    <view class="note-body">
                      <text class="note-title">{{ note.title }}</text>
                      <view class="note-author">
                        <AppIcon name="user-round" :size="13" />
                        <text>{{ noteAuthorName(note) }}</text>
                      </view>
                      <view class="note-stats">
                        <view class="note-stat">
                          <AppIcon name="heart" :size="13" />
                          <text>赞 {{ formatCount(note.stats?.liked) }}</text>
                        </view>
                        <view class="note-stat">
                          <AppIcon name="bookmark" :size="13" />
                          <text>藏 {{ formatCount(note.stats?.collected) }}</text>
                        </view>
                        <view class="note-stat">
                          <AppIcon name="message-circle" :size="13" />
                          <text>评 {{ formatCount(note.stats?.commented) }}</text>
                        </view>
                      </view>
                      <view v-if="noteTags(note).length > 0" class="note-tags">
                        <text v-for="tag in noteTags(note)" :key="tag" class="note-tag">{{ tag }}</text>
                      </view>
                    </view>
                    <view class="note-check" :class="{ checked: isNoteSelected(note.noteId) }">
                      <AppIcon
                        v-if="isNoteSelected(note.noteId)"
                        name="check"
                        :size="14"
                        :stroke-width="2.4"
                      />
                    </view>
                  </button>
                </view>
                <view v-if="searchHasMore" class="load-more-row">
                  <button
                    class="secondary-button wide focus-ring"
                    :disabled="searchBusy"
                    @click="runSearch('more')"
                  >
                    <AppIcon
                      :name="loadingMore ? 'loader-circle' : 'chevron-down'"
                      :size="16"
                      :class="{ spin: loadingMore }"
                    />
                    <text>{{ loadingMore ? '正在加载更多…' : '加载更多' }}</text>
                  </button>
                </view>
                <text v-else class="field-hint center">已显示全部结果，可继续勾选或调整排序。</text>
              </template>
            </template>
          </template>
        </view>

        <!-- 5. 链接 -->
        <view class="card step-card">
          <view class="card-head">
            <view class="step-icon"><AppIcon name="link" :size="18" /></view>
            <view class="head-copy">
              <text class="card-title">粘贴链接</text>
              <text class="card-desc">分享文案或笔记链接均可</text>
            </view>
            <view v-if="resolvedLinks.length > 0" class="count-badge">
              {{ resolvedLinks.length }} 条可用
            </view>
          </view>

          <textarea
            v-model="linkInput"
            class="field-textarea link-textarea"
            :maxlength="1200"
            :disabled="!connected"
            placeholder="粘贴小红书分享文案或链接"
            @input="linkInputError = ''"
          />
          <view v-if="!connected" class="info-box">
            <AppIcon name="info" :size="16" />
            <text>连接攻略服务后，可以读取并校验链接。链接解析不要求小红书登录。</text>
          </view>
          <view v-else-if="linkInputError" class="error-box">
            <AppIcon name="circle-alert" :size="17" />
            <text>{{ linkInputError }}</text>
          </view>
          <view class="button-row">
            <button
              class="primary-button grow focus-ring"
              :disabled="!connected || !linkInput.trim()"
              @click="readLink"
            >
              <AppIcon name="link" :size="17" />
              <text>读取笔记</text>
            </button>
          </view>
          <text class="field-hint">链接解析不依赖小红书登录态；未登录时也能用链接生成攻略。读取后只展示链接与笔记 ID，不虚构标题或封面。</text>

          <view v-if="linkEntries.length > 0" class="link-list">
            <view
              v-for="link in linkEntries"
              :key="link.id"
              class="link-card"
              :class="`link-${link.status}`"
            >
              <view class="link-top">
                <view class="link-status-icon">
                  <AppIcon
                    :name="linkStatusIcon(link.status)"
                    :size="17"
                    :class="{ spin: link.status === 'checking' }"
                  />
                </view>
                <view class="link-copy">
                  <text class="link-title">{{ linkStatusLabel(link.status) }}</text>
                  <text v-if="link.status === 'resolved'" class="link-note-id tabular">笔记 ID {{ link.noteId }}</text>
                  <text v-else-if="link.status === 'error'" class="link-error">{{ link.error }}</text>
                  <text v-else class="link-state">
                    {{ link.status === 'checking' ? '正在向攻略服务确认笔记，请稍候。' : '尚未校验；校验通过后才会用于生成。' }}
                  </text>
                </view>
                <button
                  v-if="link.status === 'pending' || link.status === 'error'"
                  class="icon-button focus-ring"
                  aria-label="重新校验链接"
                  :disabled="!connected"
                  @click="resolveLinkEntry(link.id)"
                >
                  <AppIcon name="rotate-cw" :size="17" />
                </button>
                <button
                  class="icon-button danger focus-ring"
                  aria-label="移除链接"
                  :disabled="link.status === 'checking'"
                  @click="removeLink(link.id)"
                >
                  <AppIcon name="trash-2" :size="17" />
                </button>
              </view>
              <input
                class="field-input link-url-input"
                type="text"
                :value="link.url"
                :disabled="link.status === 'checking'"
                placeholder="小红书链接"
                @input="onLinkUrlInput(link.id, $event)"
              />
            </view>
            <text class="field-hint">可修改链接后重新校验；只有已校验的链接会计入生成素材。</text>
          </view>
        </view>

        <!-- 5b. 本地素材库 -->
        <view class="card step-card">
          <view class="card-head">
            <view class="step-icon"><AppIcon name="book-open" :size="18" /></view>
            <view class="head-copy">
              <text class="card-title">本地素材库</text>
              <text class="card-desc">勾选已收录素材，或收藏新的链接</text>
            </view>
            <view v-if="libraryCatalog" class="count-badge">{{ libraryCatalog.totalNotes }} 篇</view>
          </view>

          <view v-if="!connected" class="info-box">
            <AppIcon name="info" :size="16" />
            <text>连接攻略服务后，可读取并管理本地素材库。</text>
          </view>
          <template v-else>
            <view class="button-row">
              <button
                class="secondary-button grow focus-ring"
                :disabled="libraryLoading"
                @click="loadLibrary"
              >
                <AppIcon
                  :name="libraryLoading ? 'loader-circle' : 'refresh-cw'"
                  :size="16"
                  :class="{ spin: libraryLoading }"
                />
                <text>{{ libraryLoading ? '正在读取素材库…' : libraryCatalog ? '刷新素材库' : '读取素材库' }}</text>
              </button>
            </view>
            <view v-if="libraryError" class="error-box">
              <AppIcon name="circle-alert" :size="17" />
              <text>{{ libraryError }}</text>
            </view>
            <view v-for="(warning, warningIndex) in libraryCatalog?.warnings ?? []" :key="warningIndex" class="warn-box">
              <AppIcon name="triangle-alert" :size="16" />
              <text>{{ warning }}</text>
            </view>

            <view v-if="libraryCatalog && libraryCatalog.batches.length === 0" class="state-wrap">
              <StateView
                kind="empty"
                title="素材库里还没有可用内容"
                description="可以在下方粘贴一条小红书链接加入素材库，或确认网关已把素材库指向 research/xhs-notes。"
              />
            </view>

            <template v-if="libraryCatalog && libraryCatalog.batches.length > 0">
              <view v-for="batch in libraryCatalog.batches" :key="batch.batchId" class="library-batch">
                <view class="library-batch-head">
                  <view class="library-batch-copy">
                    <text class="library-batch-title">{{ batch.city?.name ?? batch.batchId }}</text>
                    <text class="library-batch-meta">
                      {{ batch.batchId }} · {{ batch.notes.length }} 篇{{ batch.collectedAt ? ` · 采集于 ${batch.collectedAt}` : '' }}
                    </text>
                  </view>
                  <text class="library-batch-count tabular">
                    {{ batch.counts.route }} 路线 · {{ batch.counts.food }} 美食 · {{ batch.counts.spot }} 景点 · {{ batch.counts.planning }} 规划
                  </text>
                </view>
                <view class="selected-list">
                  <view
                    v-for="note in batch.notes"
                    :key="libraryNoteKey(note)"
                    class="selected-item library-item"
                  >
                    <view class="selected-icon"><AppIcon name="book-open" :size="16" /></view>
                    <button
                      class="library-select-button focus-ring"
                      role="checkbox"
                      :aria-checked="isLibraryNoteSelected(note) ? 'true' : 'false'"
                      :aria-label="`${isLibraryNoteSelected(note) ? '取消选择' : '选择'}本地素材：${note.title}`"
                      @click="toggleLibraryNote(note)"
                    >
                      <view class="selected-copy">
                        <text class="selected-title">{{ note.title }}</text>
                        <text class="selected-meta">{{ libraryNoteMeta(note) }}</text>
                        <text v-if="note.summary" class="library-summary">{{ note.summary }}</text>
                      </view>
                      <view class="library-check" :class="{ checked: isLibraryNoteSelected(note) }">
                        <AppIcon
                          v-if="isLibraryNoteSelected(note)"
                          name="check"
                          :size="14"
                          :stroke-width="2.4"
                        />
                      </view>
                    </button>
                    <button
                      class="icon-button danger focus-ring"
                      :aria-label="`下架素材：${note.title}`"
                      :disabled="libraryActionNoteKey === libraryNoteKey(note)"
                      @click="confirmHideLibraryNote(note)"
                    >
                      <AppIcon
                        :name="libraryActionNoteKey === libraryNoteKey(note) ? 'loader-circle' : 'trash-2'"
                        :size="16"
                        :class="{ spin: libraryActionNoteKey === libraryNoteKey(note) }"
                      />
                    </button>
                  </view>
                </view>
              </view>
            </template>

            <view class="library-import">
              <view class="field">
                <text class="field-label">手动收藏新的链接</text>
                <textarea
                  v-model="libraryImportInput"
                  class="field-textarea link-textarea"
                  :maxlength="1200"
                  :disabled="!connected || libraryImporting"
                  placeholder="粘贴小红书分享文案或链接"
                  @input="libraryImportError = ''; libraryImportNotice = ''"
                />
              </view>
              <view class="sort-row">
                <button
                  v-for="option in libraryCategoryOptions"
                  :key="option.value"
                  class="sort-chip focus-ring"
                  :class="{ active: libraryImportCategory === option.value }"
                  :disabled="!connected || libraryImporting"
                  :aria-pressed="libraryImportCategory === option.value ? 'true' : 'false'"
                  @click="libraryImportCategory = libraryImportCategory === option.value ? '' : option.value"
                >
                  <text>{{ option.label }}</text>
                </button>
              </view>
              <view v-if="libraryImportError" class="error-box">
                <AppIcon name="circle-alert" :size="17" />
                <text>{{ libraryImportError }}</text>
              </view>
              <view v-else-if="libraryImportNotice" class="success-box">
                <AppIcon name="check-circle" :size="17" />
                <text>{{ libraryImportNotice }}</text>
              </view>
              <text class="field-hint">
                分类可选。加入时按 noteId 去重，已抓到的原文不会覆盖；只写入素材库的原始池和手动收藏清单，不改正式素材的质量门槛。
              </text>
              <button
                class="secondary-button wide focus-ring"
                :disabled="!connected || libraryImporting || !libraryImportInput.trim()"
                @click="importLibraryItem"
              >
                <AppIcon
                  :name="libraryImporting ? 'loader-circle' : 'bookmark'"
                  :size="17"
                  :class="{ spin: libraryImporting }"
                />
                <text>{{ libraryImporting ? '正在加入素材库…' : '加入素材库' }}</text>
              </button>
            </view>
          </template>
        </view>

        <!-- 6. 已选素材与生成 -->
        <view class="card step-card generate-card">
          <view class="card-head">
            <view class="step-icon"><AppIcon name="sparkles" :size="18" /></view>
            <view class="head-copy">
              <text class="card-title">生成攻略草稿</text>
              <text class="card-desc">整理素材为路线、景点与美食</text>
            </view>
          </view>

          <view class="material-summary">
            <view class="material-count">
              <text class="material-number tabular">{{ materialCount }}</text>
              <text class="material-label">篇素材</text>
            </view>
            <view class="material-breakdown">
              <text>搜索笔记 {{ selectedNotes.length }} 篇</text>
              <text>本地素材 {{ selectedLibraryNotes.length }} 篇</text>
              <text>已校验链接 {{ resolvedLinks.length }} 条</text>
            </view>
          </view>

          <view v-if="selectedNotes.length > 0" class="selected-list">
            <view v-for="note in selectedNotes" :key="note.noteId" class="selected-item">
              <view class="selected-icon"><AppIcon name="notebook-pen" :size="16" /></view>
              <view class="selected-copy">
                <text class="selected-title">{{ note.title }}</text>
                <text class="selected-meta">{{ noteAuthorName(note) }} · 搜索笔记</text>
              </view>
              <button class="icon-button focus-ring" aria-label="移除所选笔记" @click="toggleNote(note)">
                <AppIcon name="x" :size="17" />
              </button>
            </view>
          </view>
          <view v-if="selectedLibraryNotes.length > 0" class="selected-list">
            <view v-for="note in selectedLibraryNotes" :key="libraryNoteKey(note)" class="selected-item">
              <view class="selected-icon"><AppIcon name="book-open" :size="16" /></view>
              <view class="selected-copy">
                <text class="selected-title">{{ note.title }}</text>
                <text class="selected-meta">{{ libraryNoteMetaShort(note) }}</text>
              </view>
              <button class="icon-button focus-ring" aria-label="移除本地素材" @click="toggleLibraryNote(note)">
                <AppIcon name="x" :size="17" />
              </button>
            </view>
          </view>
          <view v-if="resolvedLinks.length > 0" class="selected-list">
            <view v-for="link in resolvedLinks" :key="link.id" class="selected-item">
              <view class="selected-icon"><AppIcon name="link" :size="16" /></view>
              <view class="selected-copy">
                <text class="selected-title">链接素材</text>
                <text class="selected-meta tabular">笔记 ID {{ link.noteId }}</text>
              </view>
              <button class="icon-button focus-ring" aria-label="移除链接素材" @click="removeLink(link.id)">
                <AppIcon name="x" :size="17" />
              </button>
            </view>
          </view>

          <view v-if="materialCount === 0" class="state-wrap">
            <StateView
              kind="empty"
              title="还没有选择素材"
              description="在上方搜索并勾选笔记、从本地素材库选几篇，或粘贴链接并读取校验。至少准备一篇素材后才能生成攻略。"
            />
          </view>

          <view v-if="generating" class="generating-box">
            <AppIcon name="loader-circle" :size="22" class="spin" />
            <view class="generating-copy">
              <text class="generating-title">正在生成攻略草稿</text>
              <text class="generating-desc">攻略服务正在读取素材并整理内容；配置 AI 模型时可能需要更久，请保持本页打开。</text>
            </view>
          </view>
          <view v-else-if="generateError" class="error-box">
            <AppIcon name="circle-alert" :size="17" />
            <text>{{ generateError }}</text>
          </view>

          <text v-if="generateBlockers.length > 0 && !generating" class="blocker-hint">
            <AppIcon name="info" :size="14" />
            <text>{{ generateBlockers[0] }}</text>
          </text>
          <button
            class="primary-button wide focus-ring"
            :disabled="generateBlockers.length > 0 || generating || autoRunning"
            @click="generateDraft"
          >
            <AppIcon
              :name="generating ? 'loader-circle' : 'sparkles'"
              :size="18"
              :class="{ spin: generating }"
            />
            <text>{{ generating ? '正在生成…' : draft ? '重新生成攻略草稿' : '生成攻略草稿' }}</text>
          </button>
          <text v-if="draft" class="field-hint">修改上方条件或素材后重新生成，即可更新当前预览；已保存的行程不会被自动修改。</text>
        </view>

        <!-- 草稿预览 -->
        <view v-if="draftView" id="guide-draft" class="preview-section">
          <view class="section-head">
            <view class="section-title-wrap">
              <text class="section-title">草稿预览</text>
              <text class="section-caption">核对内容后再保存到本机</text>
            </view>
            <view class="mode-badge" :class="draftView.mode === 'material' ? 'material' : 'ai'">
              <AppIcon
                :name="draftView.mode === 'material' ? 'triangle-alert' : 'sparkles'"
                :size="14"
              />
              <text>{{ draftView.mode === 'material' ? '仅素材' : 'AI 已生成' }}</text>
            </view>
          </view>
          <view class="draft-toolbar">
            <button class="secondary-button focus-ring" @click="openDraftEditor">
              <AppIcon name="pencil" :size="16" />
              <text>编辑草稿</text>
            </button>
            <text class="field-hint">可直接改地点、路线顺序、美食与时间。</text>
          </view>

          <view v-if="draftView.mode === 'material'" class="material-alert">
            <view class="alert-icon"><AppIcon name="triangle-alert" :size="20" /></view>
            <view class="alert-body">
              <text class="alert-title">仅素材，尚未生成路线</text>
              <text class="alert-text">攻略服务未配置 AI 模型，这份草稿只整理了来源笔记，逐日路线、景点与美食尚未生成。保存后可以手动补充，或在配置模型后重新生成。</text>
            </view>
          </view>
          <view v-else class="ai-note">
            <AppIcon name="sparkles" :size="16" />
            <text>AI 已生成。内容来自所选笔记，出发前请核对时间、交通、价格与营业信息。</text>
          </view>

          <view class="draft-card card">
            <view class="draft-head">
              <view class="draft-city">
                <AppIcon name="map-pin" :size="15" />
                <text>{{ draftView.pack.city.name }}</text>
                <text class="draft-province">{{ draftView.pack.city.province }}</text>
              </view>
              <text class="draft-title">{{ draftView.pack.trip.title }}</text>
              <text class="draft-date tabular">{{ formatDateRange(draftView.pack.trip.startDate, draftView.pack.trip.endDate) }}</text>
              <view class="draft-stats">
                <view class="draft-stat">
                  <text class="draft-stat-value tabular">{{ draftView.pack.days.length }}</text>
                  <text class="draft-stat-label">天行程</text>
                </view>
                <view class="draft-stat">
                  <text class="draft-stat-value tabular">{{ draftView.pack.pois.length }}</text>
                  <text class="draft-stat-label">个地点</text>
                </view>
                <view class="draft-stat">
                  <text class="draft-stat-value tabular">{{ draftView.pack.foods.length }}</text>
                  <text class="draft-stat-label">条美食</text>
                </view>
                <view class="draft-stat">
                  <text class="draft-stat-value tabular">{{ draftView.pack.sources.length }}</text>
                  <text class="draft-stat-label">篇来源</text>
                </view>
              </view>
            </view>

            <view class="draft-block">
              <view class="block-head">
                <AppIcon name="route" :size="18" />
                <text class="block-title">按天路线</text>
                <text v-if="draftView.hasRoute" class="block-count">{{ draftView.days.length }} 天</text>
              </view>
              <view v-if="draftView.hasRoute" class="day-list">
                <view v-for="day in draftView.days" :key="day.index" class="day-card">
                  <view class="day-head">
                    <text class="day-title">第 {{ day.index }} 天</text>
                    <text class="day-date">{{ day.dateLabel }}</text>
                  </view>
                  <view v-if="day.items.length === 0" class="day-empty">
                    <text>这一天还没有安排，保存后可以继续补充。</text>
                  </view>
                  <view v-else class="day-items">
                    <view v-for="(item, itemIndex) in day.items" :key="item.key" class="day-item">
                      <view class="item-rail">
                        <text class="item-time tabular">{{ item.time }}</text>
                        <view v-if="itemIndex < day.items.length - 1" class="item-line" />
                      </view>
                      <view class="item-main">
                        <view class="item-title-row">
                          <text class="item-name" :class="{ missing: !item.category }">{{ item.name }}</text>
                          <text v-if="item.category" class="item-category" :class="item.categoryClass">
                            {{ item.category }}
                          </text>
                        </view>
                        <text v-if="item.meta" class="item-meta">{{ item.meta }}</text>
                        <text v-if="item.intro" class="item-intro">{{ item.intro }}</text>
                        <view v-if="item.transit" class="transit-row">
                          <AppIcon name="train-front" :size="14" />
                          <text>{{ item.transit }}</text>
                        </view>
                      </view>
                    </view>
                  </view>
                </view>
              </view>
              <view v-else class="state-wrap">
                <StateView
                  kind="empty"
                  title="这份草稿还没有逐日路线"
                  :description="draftView.mode === 'material' ? '仅素材模式不会生成路线。配置 AI 模型后重新生成，或先保存为行程再手动补充。' : '攻略服务这次没有返回路线安排，可以调整日期、素材或偏好后重新生成。'"
                />
              </view>
            </view>

            <view class="draft-block">
              <view class="block-head">
                <AppIcon name="utensils-crossed" :size="18" />
                <text class="block-title">美食清单</text>
                <text class="block-count">{{ draftView.pack.foods.length }} 条</text>
              </view>
              <view v-if="draftView.pack.foods.length > 0" class="food-list">
                <view
                  v-for="(food, foodIndex) in draftView.pack.foods"
                  :key="`${food.name}-${foodIndex}`"
                  class="food-row"
                >
                  <view class="food-head">
                    <text class="food-name">{{ food.name }}</text>
                    <text v-if="food.price" class="food-price">{{ food.price }}</text>
                  </view>
                  <text v-if="food.dishes.length > 0" class="food-dishes">推荐：{{ food.dishes.join('、') }}</text>
                  <text v-if="food.review" class="food-review">{{ food.review }}</text>
                </view>
              </view>
              <text v-else class="block-empty">这份草稿还没有美食清单。</text>
            </view>

            <view class="draft-block">
              <view class="block-head">
                <AppIcon name="book-open" :size="18" />
                <text class="block-title">指南</text>
                <text class="block-count">{{ draftView.pack.guide.length }} 节</text>
              </view>
              <view v-if="draftView.pack.guide.length > 0" class="guide-list">
                <view
                  v-for="(section, sectionIndex) in draftView.pack.guide"
                  :key="`${section.section}-${sectionIndex}`"
                  class="guide-section"
                >
                  <text class="guide-title">{{ section.section }}</text>
                  <view
                    v-for="(block, blockIndex) in section.blocks"
                    :key="`${sectionIndex}-${blockIndex}`"
                  >
                    <text v-if="block.type === 'text'" class="guide-text">{{ block.content }}</text>
                    <view v-else class="guide-bullets">
                      <view v-for="(line, lineIndex) in block.content" :key="lineIndex" class="guide-bullet">
                        <view class="bullet-dot" />
                        <text class="bullet-text">{{ line }}</text>
                      </view>
                    </view>
                  </view>
                </view>
              </view>
              <text v-else class="block-empty">这份草稿还没有指南内容。</text>
            </view>

            <view class="draft-block">
              <view class="block-head">
                <AppIcon name="link" :size="18" />
                <text class="block-title">来源笔记</text>
                <text class="block-count">{{ draftView.pack.sources.length }} 条</text>
              </view>
              <view v-if="draftView.pack.sources.length > 0" class="source-list">
                <view v-for="source in draftView.pack.sources" :key="source.id" class="source-row">
                  <view class="source-icon">
                    <AppIcon :name="sourceIcon(source.type)" :size="15" />
                  </view>
                  <view class="source-copy">
                    <text class="source-ref">{{ source.ref }}</text>
                    <text class="source-meta">{{ sourceMeta(source) }}</text>
                  </view>
                </view>
              </view>
              <text v-else class="block-empty">这份草稿没有来源信息。</text>
            </view>

            <view
              v-if="draftView.warnings.length > 0 || draftView.issues.length > 0"
              class="draft-block notices-block"
            >
              <text class="notice-heading">生成提示与校验</text>
              <view v-if="draftView.warnings.length > 0" class="notice-group">
                <text class="notice-subtitle">提示</text>
                <view
                  v-for="(warning, warningIndex) in draftView.warnings"
                  :key="`warning-${warningIndex}`"
                  class="notice-row warning"
                >
                  <AppIcon name="triangle-alert" :size="15" />
                  <text>{{ warning }}</text>
                </view>
              </view>
              <view v-if="draftView.issues.length > 0" class="notice-group">
                <text class="notice-subtitle">
                  {{ draftView.errorCount > 0 ? `校验发现 ${draftView.errorCount} 个错误` : '校验提示' }}
                </text>
                <view
                  v-for="(issue, issueIndex) in draftView.issues"
                  :key="`issue-${issueIndex}`"
                  class="notice-row"
                  :class="issue.severity === 'error' ? 'error' : 'warning'"
                >
                  <AppIcon
                    :name="issue.severity === 'error' ? 'circle-alert' : 'triangle-alert'"
                    :size="15"
                  />
                  <text>{{ issue.message }}</text>
                </view>
              </view>
            </view>
            <view v-else class="draft-block">
              <view class="notice-row ok">
                <AppIcon name="check-circle" :size="15" />
                <text>攻略服务未报告校验问题。</text>
              </view>
            </view>
          </view>

          <view class="card revision-card">
            <view class="revision-head">
              <view class="revision-icon"><AppIcon name="sparkles" :size="18" /></view>
              <view class="head-copy">
                <text class="card-title">让 AI 修改这份草稿</text>
                <text class="card-desc">先看修改对比，再决定是否应用到草稿</text>
              </view>
            </view>
            <text class="revision-note">AI 只返回提案，不会直接改写本地行程。请用一句具体指令说明要改哪里，例如“第二天少走路，把夜景挪到晚上”。</text>
            <textarea
              v-model="revisionInstruction"
              class="field-textarea revision-textarea"
              :maxlength="1000"
              placeholder="例如：第二天下午加一个博物馆，晚上保留江景，不要安排太满"
            />
            <view v-if="connected && health && !health.llmConfigured" class="warn-box">
              <AppIcon name="triangle-alert" :size="17" />
              <text>攻略服务尚未配置 AI 模型，暂时只能手动编辑草稿。</text>
            </view>
            <view v-if="revisionRunning" class="generating-box">
              <AppIcon name="loader-circle" :size="22" class="spin" />
              <view class="generating-copy">
                <text class="generating-title">AI 正在生成修改提案</text>
                <text class="generating-desc">模型只会在当前攻略基础上提出修改，完成后还需要你确认。</text>
              </view>
            </view>
            <view v-else-if="revisionError" class="error-box">
              <AppIcon name="circle-alert" :size="17" />
              <text>{{ revisionError }}</text>
            </view>
            <button
              class="secondary-button wide focus-ring"
              :disabled="!connected || (health ? !health.llmConfigured : false) || revisionRunning || generating || autoRunning || saving"
              @click="runRevision"
            >
              <AppIcon
                :name="revisionRunning ? 'loader-circle' : 'message-circle'"
                :size="17"
                :class="{ spin: revisionRunning }"
              />
              <text>{{ revisionRunning ? '正在生成提案…' : '生成修改提案' }}</text>
            </button>
            <view v-if="revisionProposal" class="proposal-box">
              <view class="proposal-head">
                <AppIcon name="sparkles" :size="16" />
                <text class="proposal-title">AI 修改提案</text>
                <text class="proposal-count">{{ revisionProposal.diff.changes.length }} 项变化</text>
              </view>
              <text class="proposal-note">下面只是提案；点击“应用到草稿”后仍需再保存到本机。</text>
              <TripPackDiffList :diff="revisionProposal.diff" />
              <view v-if="revisionProposal.warnings.length > 0" class="proposal-warnings">
                <text v-for="(warning, warningIndex) in revisionProposal.warnings" :key="warningIndex">{{ warning }}</text>
              </view>
              <view class="button-row">
                <button class="secondary-button grow focus-ring" :disabled="revisionRunning" @click="discardRevision">
                  <AppIcon name="x" :size="16" />
                  <text>放弃提案</text>
                </button>
                <button
                  class="primary-button grow focus-ring"
                  :disabled="revisionProposal.diff.changes.length === 0 || revisionRunning || saving"
                  @click="applyRevision"
                >
                  <AppIcon name="check" :size="16" />
                  <text>应用到草稿</text>
                </button>
              </view>
              <text v-if="revisionProposal.diff.changes.length === 0" class="field-hint">AI 没有提出可应用的修改，可以换一种更具体的说法后再试。</text>
            </view>
          </view>

          <view id="guide-save" class="save-card card">
            <view>
              <text class="save-title">保存到本机</text>
              <text class="save-desc">图片会先全部下载并转为本地数据；下载失败不会改动现有行程。若本机已有同一行程，会先展示逐项差异，确认后才写入。</text>
            </view>
            <view v-if="saveSuccess" class="success-box">
              <AppIcon name="check-circle" :size="17" />
              <text>已保存到我的行程，可在“行程”中查看和继续补充。</text>
            </view>
            <view v-if="saveError" class="error-box">
              <AppIcon name="circle-alert" :size="17" />
              <text>{{ saveError }}</text>
            </view>
            <view v-if="overwritePreview" class="overwrite-review">
              <view class="overwrite-head">
                <AppIcon name="refresh-cw" :size="17" />
                <text class="overwrite-title">保存前核对修改</text>
              </view>
              <text class="overwrite-note">将覆盖本机同一行程。当前的“{{ tripStatusLabel(overwritePreview.status) }}”状态、打卡和备忘会保留；本轮内容修改共 {{ overwritePreview.diff.changes.length }} 项。</text>
              <TripPackDiffList :diff="overwritePreview.diff" />
              <text class="field-hint">确认后才会下载图片并写入；保存成功时本地 revision 由 {{ overwritePreview.beforeRevision }} 变为 {{ overwritePreview.afterRevision }}。任一步失败都不会改动本机。</text>
              <view class="button-row">
                <button class="secondary-button grow focus-ring" :disabled="saving" @click="cancelOverwrite">
                  <AppIcon name="pencil" :size="16" />
                  <text>返回继续修改</text>
                </button>
                <button class="primary-button grow focus-ring" :disabled="saving" @click="confirmOverwriteSave">
                  <AppIcon
                    :name="saving ? 'loader-circle' : 'check'"
                    :size="17"
                    :class="{ spin: saving }"
                  />
                  <text>{{ saving ? (saveStage === 'saving' ? '正在写入…' : '正在下载图片…') : '确认覆盖写入' }}</text>
                </button>
              </view>
            </view>
            <button v-else class="primary-button wide focus-ring" :disabled="saving" @click="saveDraft()">
              <AppIcon
                :name="saving ? 'loader-circle' : 'download'"
                :size="18"
                :class="{ spin: saving }"
              />
              <text>{{ saving ? (saveStage === 'saving' ? '正在写入本机行程…' : '正在下载图片…') : saveError ? '重试保存' : '保存到我的行程' }}</text>
            </button>
            <text class="field-hint">想在保存前调整内容？点击上方“编辑草稿”，或让 AI 生成修改提案。</text>
          </view>
        </view>
      </view>

      <AppSheet
        :open="editorOpen"
        title="编辑攻略草稿"
        subtitle="修改先进入当前草稿，保存时才写入本机"
        @close="editorOpen = false"
      >
        <GuideDraftEditor v-if="draft" :pack="draft.pack" @change="onDraftEdited" />
        <view class="editor-footer">
          <button class="primary-button wide focus-ring" @click="editorOpen = false">
            <AppIcon name="check" :size="17" />
            <text>完成编辑</text>
          </button>
          <text class="field-hint">关闭后回到草稿预览；保存前仍会进行 Trip Pack 校验。</text>
        </view>
      </AppSheet>
    </view>
  </view>
</template>

<style scoped>
.guide-page {
  padding-bottom: calc(var(--space-10) + env(safe-area-inset-bottom));
}
.page-stack {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding-top: var(--space-2);
}
.step-card {
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.ai-card {
  background:
    radial-gradient(circle at 100% 0%, color-mix(in srgb, var(--accent-weak) 80%, transparent), transparent 42%),
    radial-gradient(circle at 0% 100%, color-mix(in srgb, var(--primary-weak) 65%, transparent), transparent 46%),
    var(--surface);
}
.ai-icon {
  background: var(--accent-weak);
  color: var(--accent);
}
.ai-context {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.ai-context-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 32px;
  padding: 4px 9px;
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  background: var(--surface);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.ai-context-item.missing {
  color: var(--warning);
  border-color: color-mix(in srgb, var(--warning) 35%, var(--border));
}
.ai-context-item :deep(svg) {
  color: var(--primary);
}
.instruction-textarea {
  height: 112px;
  background: var(--surface);
}
.auto-result {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-3);
  border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--border));
  border-radius: var(--radius-md);
  background: var(--surface);
}
.auto-result-head {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  color: var(--accent);
  font-size: var(--text-body);
  line-height: var(--leading-body);
  font-weight: 600;
}
.auto-result-head :deep(svg) {
  flex: none;
  margin-top: 3px;
}
.auto-result-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.auto-result-label {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  font-weight: 600;
}
.auto-queries {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.auto-query {
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  word-break: break-word;
}
.auto-note {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  color: var(--text-2);
}
.auto-note :deep(svg) {
  flex: none;
  margin-top: 3px;
}
.auto-note-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.auto-note-title {
  color: var(--text-1);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  font-weight: 600;
  word-break: break-word;
}
.auto-note-meta {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.card-head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.step-icon {
  width: 38px;
  height: 38px;
  flex: none;
  border-radius: var(--radius-md);
  background: var(--surface-2);
  color: var(--primary);
  display: flex;
  align-items: center;
  justify-content: center;
}
.head-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.card-title {
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
}
.card-desc {
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.status-badge {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 9px;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--text-2);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  white-space: nowrap;
}
.status-badge.ok {
  background: var(--accent-weak);
  color: var(--accent);
}
.status-badge.warn {
  background: color-mix(in srgb, var(--warning) 14%, var(--surface));
  color: var(--warning);
}
.status-badge.muted {
  background: var(--surface-2);
  color: var(--text-3);
}
.status-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: currentColor;
}
.count-badge {
  flex: none;
  padding: 4px 9px;
  border-radius: var(--radius-pill);
  background: var(--primary-weak);
  color: var(--primary);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  font-weight: 600;
  white-space: nowrap;
}
.helper,
.field-hint {
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.field-hint.center {
  display: block;
  text-align: center;
}
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.field-label {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  font-weight: 600;
}
.field-input {
  width: 100%;
  height: 48px;
  padding: 0 var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface-2);
  color: var(--text-1);
  font-size: var(--text-body);
}
.field-textarea {
  width: 100%;
  height: 96px;
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface-2);
  color: var(--text-1);
  font-size: var(--text-body);
  line-height: var(--leading-body);
  resize: none;
}
.cookie-textarea {
  height: 120px;
}
.preference-textarea {
  height: 80px;
}
.link-textarea {
  height: 96px;
}
.field-input[disabled],
.field-textarea[disabled],
.search-field[disabled],
.input-wrap-field[disabled] {
  opacity: 0.55;
}
.button-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}
.grow {
  flex: 1;
  min-width: 0;
}
.wide {
  width: 100%;
}
.primary-button {
  min-height: 48px;
  padding: 0 var(--space-4);
  border-radius: var(--radius-pill);
  background: var(--primary);
  color: var(--bg);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  font-weight: 600;
}
.primary-button:active {
  background: var(--primary-pressed);
}
.primary-button:disabled,
.primary-button[disabled] {
  background: var(--surface-2);
  color: var(--text-3);
}
.secondary-button {
  min-height: 48px;
  padding: 0 var(--space-4);
  border-radius: var(--radius-pill);
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-1);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  font-weight: 500;
}
.secondary-button:active {
  background: var(--surface-2);
}
.secondary-button:disabled,
.secondary-button[disabled] {
  background: var(--surface-2);
  color: var(--text-3);
  opacity: 0.7;
}
.secondary-button.danger-soft {
  background: var(--primary-weak);
  border-color: transparent;
  color: var(--error);
}
.secondary-button.danger-soft:disabled,
.secondary-button.danger-soft[disabled] {
  background: var(--surface-2);
  color: var(--text-3);
  border-color: transparent;
}
.text-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 48px;
  padding: 0 var(--space-2);
  margin-right: calc(var(--space-2) * -1);
  color: var(--primary);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  font-weight: 600;
  white-space: nowrap;
}
.icon-button {
  width: 48px;
  height: 48px;
  flex: none;
  border-radius: var(--radius-pill);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-2);
}
.icon-button:active {
  background: var(--surface-2);
}
.icon-button:disabled,
.icon-button[disabled] {
  opacity: 0.4;
}
.icon-button.danger {
  color: var(--error);
}
.clear-button {
  width: 48px;
  height: 48px;
  flex: none;
  margin-right: calc(var(--space-2) * -1);
  border-radius: var(--radius-pill);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-2);
}
.inline-loading {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.spin {
  animation: guide-spin 1s linear infinite;
}
@keyframes guide-spin {
  to {
    transform: rotate(360deg);
  }
}
.info-box,
.warn-box,
.error-box,
.success-box,
.quiet-box {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-3);
  border-radius: var(--radius-md);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.info-box,
.quiet-box {
  background: var(--surface-2);
  color: var(--text-2);
}
.quiet-box {
  color: var(--text-3);
}
.warn-box {
  background: color-mix(in srgb, var(--warning) 12%, var(--surface));
  color: var(--text-2);
}
.error-box {
  background: color-mix(in srgb, var(--error) 9%, var(--surface));
  color: var(--error);
}
.success-box {
  background: var(--accent-weak);
  color: var(--accent);
}
.info-box :deep(svg),
.warn-box :deep(svg),
.error-box :deep(svg),
.success-box :deep(svg),
.quiet-box :deep(svg),
.blocker-hint :deep(svg) {
  flex: none;
  margin-top: 2px;
}
.warn-box :deep(svg) {
  color: var(--warning);
}
.error-box :deep(svg) {
  color: var(--error);
}
.error-box text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}
.inline-action {
  flex: none;
  min-height: 48px;
  padding: 0 var(--space-2);
  margin: calc(var(--space-2) * -1) 0;
  color: var(--primary);
  font-size: var(--text-caption);
  font-weight: 600;
}
.state-wrap {
  margin: calc(var(--space-2) * -1) 0;
}
.summary-list {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  overflow: hidden;
}
.summary-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3);
  border-top: 1px solid var(--border);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.summary-row:first-child {
  border-top: 0;
}
.summary-label {
  flex: none;
  color: var(--text-3);
}
.summary-value {
  color: var(--text-2);
  text-align: right;
  word-break: break-word;
}
.summary-value.value-warn {
  color: var(--warning);
}
.session-checks {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.session-check {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--error) 10%, var(--surface));
  color: var(--error);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.session-check.ok {
  background: var(--accent-weak);
  color: var(--accent);
}
.selected-city {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 60px;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-md);
  background: var(--surface-2);
}
.selected-city-icon {
  width: 38px;
  height: 38px;
  flex: none;
  border-radius: var(--radius-md);
  background: var(--primary-weak);
  color: var(--primary);
  display: flex;
  align-items: center;
  justify-content: center;
}
.selected-city-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.selected-city-name {
  font-size: var(--text-body);
  line-height: var(--leading-body);
  font-weight: 600;
}
.selected-city-meta {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.input-wrap,
.search-bar {
  height: 48px;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 0 var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface-2);
  color: var(--text-2);
}
.search-bar {
  padding-right: var(--space-2);
}
.input-wrap-field,
.search-field {
  flex: 1;
  min-width: 0;
  height: 100%;
  background: transparent;
  color: var(--text-1);
  font-size: var(--text-body);
}
.city-results {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  overflow: hidden;
}
.city-result {
  width: 100%;
  min-height: 48px;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: 0 var(--space-3);
  text-align: left;
  color: var(--text-1);
  border-top: 1px solid var(--border);
}
.city-result:first-child {
  border-top: 0;
}
.city-result:active {
  background: var(--surface-2);
}
.city-result-icon {
  width: 30px;
  height: 30px;
  flex: none;
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  color: var(--text-2);
  display: flex;
  align-items: center;
  justify-content: center;
}
.city-result-name {
  font-size: var(--text-body);
  line-height: var(--leading-body);
  font-weight: 600;
}
.city-result-province {
  margin-left: auto;
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  white-space: nowrap;
}
.city-empty {
  display: block;
  padding: var(--space-3);
}
.date-row {
  display: flex;
  gap: var(--space-3);
}
.date-field {
  flex: 1;
  min-width: 0;
}
.date-picker {
  height: 48px;
  padding: 0 var(--space-3);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface-2);
  color: var(--text-1);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.sort-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.sort-chip {
  min-height: 48px;
  padding: 0 var(--space-4);
  border: 1px solid transparent;
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.sort-chip.active {
  background: var(--primary-weak);
  color: var(--primary);
  border-color: color-mix(in srgb, var(--primary) 32%, transparent);
  font-weight: 600;
}
.sort-chip:disabled,
.sort-chip[disabled] {
  opacity: 0.55;
}
.note-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.note-card {
  position: relative;
  width: 100%;
  display: flex;
  align-items: stretch;
  gap: var(--space-3);
  padding: var(--space-3);
  text-align: left;
  color: var(--text-1);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  min-height: 148px;
}
.note-card:active {
  background: var(--surface);
}
.note-card.selected {
  border-color: var(--primary);
  background: color-mix(in srgb, var(--primary-weak) 60%, var(--surface));
}
.note-cover {
  width: 92px;
  height: 124px;
  flex: none;
  border-radius: var(--radius-sm);
  overflow: hidden;
  background: var(--surface);
  border: 1px solid var(--border);
  color: var(--text-3);
  display: flex;
  align-items: center;
  justify-content: center;
}
.note-cover-image {
  width: 100%;
  height: 100%;
  display: block;
}
.note-cover-fallback {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.note-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-right: 18px;
}
.note-title {
  font-size: var(--text-body);
  line-height: var(--leading-body);
  font-weight: 600;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
.note-author {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.note-author text {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.note-stats {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  color: var(--text-2);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.note-stat {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  white-space: nowrap;
}
.note-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.note-tag {
  max-width: 100%;
  padding: 2px 6px;
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text-2);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.note-check {
  position: absolute;
  top: var(--space-2);
  right: var(--space-2);
  width: 24px;
  height: 24px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border);
  background: var(--surface);
  color: transparent;
  display: flex;
  align-items: center;
  justify-content: center;
}
.note-check.checked {
  background: var(--primary);
  border-color: var(--primary);
  color: var(--bg);
}
.load-more-row {
  margin-top: var(--space-1);
}
.link-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.link-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface-2);
}
.link-card.link-resolved {
  border-color: color-mix(in srgb, var(--accent) 35%, var(--border));
}
.link-card.link-error {
  border-color: color-mix(in srgb, var(--error) 30%, var(--border));
}
.link-top {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
}
.link-status-icon {
  width: 32px;
  height: 32px;
  flex: none;
  border-radius: var(--radius-pill);
  background: var(--surface);
  color: var(--text-2);
  display: flex;
  align-items: center;
  justify-content: center;
}
.link-resolved .link-status-icon {
  background: var(--accent-weak);
  color: var(--accent);
}
.link-error .link-status-icon {
  background: color-mix(in srgb, var(--error) 12%, var(--surface));
  color: var(--error);
}
.link-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.link-title {
  color: var(--text-1);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  font-weight: 600;
}
.link-note-id {
  color: var(--accent);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  word-break: break-all;
}
.link-error {
  color: var(--error);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  word-break: break-word;
}
.link-state {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.link-url-input {
  font-size: var(--text-caption);
}
.material-summary {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-3);
  border-radius: var(--radius-md);
  background: var(--surface-2);
}
.material-count {
  display: flex;
  align-items: baseline;
  gap: 4px;
  flex: none;
}
.material-number {
  color: var(--primary);
  font-size: var(--text-title);
  line-height: var(--leading-title);
  font-weight: 600;
}
.material-label {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.material-breakdown {
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.selected-list {
  display: flex;
  flex-direction: column;
}
.selected-item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 56px;
  padding: var(--space-1) 0;
}
.selected-icon {
  width: 34px;
  height: 34px;
  flex: none;
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  color: var(--text-2);
  display: flex;
  align-items: center;
  justify-content: center;
}
.selected-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.selected-title {
  color: var(--text-1);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  font-weight: 600;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
.selected-meta {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  word-break: break-all;
}
.generating-box {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-3);
  border-radius: var(--radius-md);
  background: var(--accent-weak);
  color: var(--accent);
}
.generating-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.generating-title {
  color: var(--accent);
  font-size: var(--text-body);
  line-height: var(--leading-body);
  font-weight: 600;
}
.generating-desc {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.blocker-hint {
  display: flex;
  align-items: flex-start;
  gap: 5px;
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.preview-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  scroll-margin-top: var(--space-4);
}
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
.section-title-wrap {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.section-title {
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
}
.section-caption {
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.mode-badge {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 9px;
  border-radius: var(--radius-pill);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  font-weight: 600;
  white-space: nowrap;
}
.mode-badge.material {
  background: color-mix(in srgb, var(--warning) 15%, var(--surface));
  color: var(--warning);
}
.mode-badge.ai {
  background: var(--accent-weak);
  color: var(--accent);
}
.material-alert {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-4);
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--warning) 13%, var(--surface));
  border: 1px solid color-mix(in srgb, var(--warning) 35%, var(--border));
}
.alert-icon {
  width: 38px;
  height: 38px;
  flex: none;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--warning) 18%, var(--surface));
  color: var(--warning);
  display: flex;
  align-items: center;
  justify-content: center;
}
.alert-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.alert-title {
  color: var(--text-1);
  font-size: var(--text-body);
  line-height: var(--leading-body);
  font-weight: 600;
}
.alert-text {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.ai-note {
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
.ai-note :deep(svg) {
  flex: none;
  margin-top: 2px;
}
.draft-card {
  overflow: hidden;
}
.draft-head {
  padding: var(--space-5) var(--space-4) var(--space-4);
  background:
    radial-gradient(circle at 100% 0%, color-mix(in srgb, var(--accent-weak) 85%, transparent), transparent 48%),
    var(--surface);
}
.draft-city {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--primary);
  font-size: var(--text-body);
  line-height: var(--leading-body);
  font-weight: 600;
}
.draft-province {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  font-weight: 400;
}
.draft-title {
  display: block;
  margin-top: var(--space-2);
  font-size: var(--text-title);
  line-height: var(--leading-title);
  font-weight: 600;
  word-break: break-word;
}
.draft-date {
  display: block;
  margin-top: var(--space-1);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.draft-stats {
  display: flex;
  margin-top: var(--space-4);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}
.draft-stat {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.draft-stat-value {
  color: var(--text-1);
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
}
.draft-stat-label {
  white-space: nowrap;
}
.draft-block {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4);
  border-top: 1px solid var(--border);
}
.block-head {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-1);
}
.block-head :deep(svg) {
  color: var(--primary);
}
.block-title {
  flex: 1;
  min-width: 0;
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
}
.block-count {
  flex: none;
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.block-empty {
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.day-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.day-card {
  padding: var(--space-3);
  border-radius: var(--radius-md);
  background: var(--surface-2);
}
.day-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: var(--space-3);
}
.day-title {
  font-size: var(--text-body);
  line-height: var(--leading-body);
  font-weight: 600;
}
.day-date {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.day-empty {
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.day-items {
  display: flex;
  flex-direction: column;
}
.day-item {
  display: flex;
  align-items: stretch;
  gap: var(--space-3);
}
.item-rail {
  flex: none;
  width: 46px;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.item-time {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  font-weight: 600;
  white-space: nowrap;
  padding-top: 1px;
}
.item-line {
  width: 1px;
  flex: 1;
  min-height: 14px;
  margin: var(--space-2) 0;
  background: var(--border);
}
.item-main {
  flex: 1;
  min-width: 0;
  padding-bottom: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.day-item:last-child .item-main {
  padding-bottom: 0;
}
.item-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.item-name {
  font-size: var(--text-body);
  line-height: var(--leading-body);
  font-weight: 600;
  word-break: break-word;
}
.item-name.missing {
  color: var(--text-3);
  font-weight: 500;
}
.item-category {
  padding: 2px 7px;
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text-2);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  white-space: nowrap;
}
.item-category.cat-spot {
  background: var(--primary-weak);
  color: var(--primary);
}
.item-category.cat-food {
  background: var(--accent-weak);
  color: var(--accent);
}
.item-category.cat-stay {
  background: color-mix(in srgb, var(--warning) 14%, var(--surface));
  color: var(--warning);
}
.item-meta {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-caption);
  word-break: break-word;
}
.item-intro {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  word-break: break-word;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.transit-row {
  align-self: flex-start;
  display: inline-flex;
  align-items: flex-start;
  gap: 5px;
  margin-top: 2px;
  padding: 4px 8px;
  border-radius: var(--radius-sm);
  background: var(--accent-weak);
  color: var(--accent);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}
.food-list {
  display: flex;
  flex-direction: column;
}
.food-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: var(--space-3) 0;
  border-top: 1px solid var(--border);
}
.food-row:first-child {
  border-top: 0;
  padding-top: 0;
}
.food-row:last-child {
  padding-bottom: 0;
}
.food-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
}
.food-name {
  color: var(--text-1);
  font-size: var(--text-body);
  line-height: var(--leading-body);
  font-weight: 600;
  word-break: break-word;
}
.food-price {
  flex: none;
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  white-space: nowrap;
}
.food-dishes {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  word-break: break-word;
}
.food-review {
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  word-break: break-word;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.guide-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}
.guide-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.guide-title {
  color: var(--text-1);
  font-size: var(--text-body);
  line-height: var(--leading-body);
  font-weight: 600;
}
.guide-text {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  white-space: pre-wrap;
  word-break: break-word;
}
.guide-bullets {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.guide-bullet {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.bullet-dot {
  width: 5px;
  height: 5px;
  flex: none;
  margin-top: 8px;
  border-radius: var(--radius-pill);
  background: var(--primary);
}
.bullet-text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}
.source-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.source-row {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
}
.source-icon {
  width: 32px;
  height: 32px;
  flex: none;
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  color: var(--text-2);
  display: flex;
  align-items: center;
  justify-content: center;
}
.source-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.source-ref {
  color: var(--text-1);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  word-break: break-all;
}
.source-meta {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-caption);
  word-break: break-word;
}
.notice-heading {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  font-weight: 600;
}
.notice-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.notice-subtitle {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  font-weight: 600;
}
.notice-row {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  word-break: break-word;
}
.notice-row :deep(svg) {
  flex: none;
  margin-top: 2px;
}
.notice-row.warning :deep(svg) {
  color: var(--warning);
}
.notice-row.error {
  color: var(--error);
}
.notice-row.error :deep(svg) {
  color: var(--error);
}
.notice-row.ok {
  color: var(--accent);
}
.notice-row.ok :deep(svg) {
  color: var(--accent);
}
.save-card {
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.save-title {
  display: block;
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
}
.save-desc {
  display: block;
  margin-top: 2px;
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.draft-toolbar {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  flex-wrap: wrap;
}
.draft-toolbar .field-hint {
  flex: 1;
  min-width: 150px;
}
.revision-card {
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.revision-head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.revision-icon {
  flex: none;
  width: 38px;
  height: 38px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-md);
  background: var(--accent-weak);
  color: var(--accent);
}
.revision-note {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}
.revision-textarea {
  height: 92px;
}
.proposal-box,
.overwrite-review {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3);
  border: 1px solid color-mix(in srgb, var(--warning) 34%, var(--border));
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--warning) 5%, var(--surface));
}
.proposal-head,
.overwrite-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--warning);
}
.proposal-title,
.overwrite-title {
  color: var(--text-1);
  font-size: var(--text-body);
  line-height: var(--leading-body);
  font-weight: 600;
}
.proposal-count {
  margin-left: auto;
  color: var(--text-2);
  font-size: var(--text-caption);
}
.proposal-note,
.proposal-warnings,
.overwrite-note {
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  overflow-wrap: anywhere;
}
.proposal-warnings {
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--warning);
}
.editor-footer {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-4) 0 var(--space-2);
  border-top: 1px solid var(--border);
}
.library-batch {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.library-batch-head {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-2);
  border-radius: var(--radius-md);
  background: var(--surface-2);
}
.library-batch-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.library-batch-title {
  color: var(--text-1);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  font-weight: 600;
}
.library-batch-meta,
.library-batch-count {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  overflow-wrap: anywhere;
}
.library-item {
  align-items: flex-start;
}
.library-select-button {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-1) 0;
  border: 0;
  background: transparent;
  color: var(--text-1);
  text-align: left;
}
.library-select-button .selected-copy {
  text-align: left;
}
.library-check {
  width: 24px;
  height: 24px;
  flex: none;
  margin-top: 2px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border);
  background: var(--surface);
  color: transparent;
  display: flex;
  align-items: center;
  justify-content: center;
}
.library-check.checked {
  background: var(--primary);
  border-color: var(--primary);
  color: var(--bg);
}
.library-summary {
  color: var(--text-2);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
.library-import {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}
</style>
