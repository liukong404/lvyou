<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref } from 'vue';
import { onLoad, onShow } from '@dcloudio/uni-app';
import AppBar from '../../components/AppBar.vue';
import AppIcon from '../../components/AppIcon.vue';
import type { IconName } from '../../components/AppIcon.vue';
import AppTabBar from '../../components/AppTabBar.vue';
import ChatMarkdown from '../../components/ChatMarkdown.vue';
import GraphDayCard from '../../components/GraphDayCard.vue';
import StateView from '../../components/StateView.vue';
import type { AgentRoutePlan, GraphFeedJob, GraphFeedStatus } from '../../services/graph-agent';
import {
  abortAgentRun,
  continueAgentRun,
  createAgentSession,
  deleteAgentSession,
  getAgentEvents,
  getAgentSession,
  getLocalAgentHealth,
  getModelConfig,
  listAgentSessions,
  listModelProviders,
  renameAgentSession,
  retryAgentRun,
  runErrorMessage,
  saveModelConfig,
  sendAgentMessage,
} from '../../services/agent';
import type {
  AgentImageAttachment,
  AgentEvent,
  AgentSessionDetail,
  AgentSessionMeta,
  ModelConfigView,
  ModelProviderPreset,
} from '../../services/agent';
import { MAX_CHAT_IMAGES, pickChatImages } from '../../services/chat-images';
import { plainPreview, stripEmoji } from '../../utils/chat-text';

type MessageRole = 'user' | 'assistant' | 'error' | 'notice';
type MessageAction = 'retry' | 'continue' | 'reload' | 'client-retry';

interface ChatMessage {
  id: string;
  role: MessageRole;
  text: string;
  images?: AgentImageAttachment[];
  plan?: AgentRoutePlan;
  job?: GraphFeedJob;
  details?: ToolExecutionDetail[];
  detailsOpen?: boolean;
  streaming?: boolean;
  action?: MessageAction;
  retryText?: string;
  retryImages?: AgentImageAttachment[];
  verificationUrl?: string;
}

interface ToolExecutionDetail {
  callId: string;
  name: string;
  arguments: string;
  running: boolean;
  ok?: boolean;
  summary?: string;
}

const FEED_STEPS = ['读取', '抽取', '写入并重建'] as const;
const TOOL_LABELS: Record<string, string> = {
  list_cities: '查看已有路线的城市',
  search_routes: '正在规划路线',
  search_graph: '正在检索图库',
  get_route: '正在读取路线',
  feed_xhs_note: '正在读取并写入本地图库',
  get_feed_job: '正在查询投喂进度',
  load_skill: '正在加载技能说明',
  search_xhs: '正在搜索小红书',
  read_xhs_note: '正在读取小红书笔记',
};
const TOOL_TITLES: Record<string, string> = {
  list_cities: '查看城市',
  search_routes: '规划路线',
  search_graph: '检索图库',
  get_route: '读取路线',
  feed_xhs_note: '投喂笔记',
  get_feed_job: '查询投喂进度',
  load_skill: '加载技能',
  search_xhs: '搜索小红书',
  read_xhs_note: '读取小红书笔记',
};

const showConnection = ref(false);
const connected = ref(true);
const checking = ref(false);
const connectionError = ref('');
const verificationPrompted = new Set<string>();

const modelProviders = ref<ModelProviderPreset[]>([]);
const modelConfig = ref<ModelConfigView | null>(null);
const modelProvider = ref('');
const modelNameInput = ref('');
const modelBaseUrlInput = ref('');
const modelKeyInput = ref('');
const modelBusy = ref(false);
const modelError = ref('');
const modelLoading = ref(false);

const sessions = ref<AgentSessionMeta[]>([]);
const sessionsBusy = ref(false);
const sessionsError = ref('');
const showSessions = ref(false);
const renamingId = ref<string | null>(null);
const renameInput = ref('');
const sessionGroups = computed(() => {
  const groups = [
    { label: '今天', items: [] as AgentSessionMeta[] },
    { label: '昨天', items: [] as AgentSessionMeta[] },
    { label: '7 天内', items: [] as AgentSessionMeta[] },
    { label: '30 天内', items: [] as AgentSessionMeta[] },
    { label: '更早', items: [] as AgentSessionMeta[] },
  ];
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  for (const session of sessions.value) {
    const timestamp = Date.parse(session.updatedAt);
    const days = Number.isNaN(timestamp)
      ? Number.POSITIVE_INFINITY
      : Math.floor((startOfToday - timestamp) / 86_400_000);
    if (days <= 0) groups[0]!.items.push(session);
    else if (days === 1) groups[1]!.items.push(session);
    else if (days <= 7) groups[2]!.items.push(session);
    else if (days <= 30) groups[3]!.items.push(session);
    else groups[4]!.items.push(session);
  }
  return groups.filter((group) => group.items.length > 0);
});

const activeSessionId = ref<string | null>(null);
const messages = ref<ChatMessage[]>([]);
const loadingSession = ref(false);
const input = ref('');
const pickedImages = ref<AgentImageAttachment[]>([]);
const sending = ref(false);
const runningRunId = ref<string | null>(null);
const aborting = ref(false);
const streamingTool = ref('');
const eventError = ref('');
const scrollTarget = ref('');

let cursor = 0;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let disposed = false;

const selectedModelProvider = computed(
  () => modelProviders.value.find((item) => item.id === modelProvider.value) ?? null,
);
const modelOptions = computed(() => selectedModelProvider.value?.models ?? []);
const modelSupportsImages = computed(() => {
  const current = modelConfig.value;
  if (!current?.configured) return false;
  const provider = modelProviders.value.find((item) => item.id === current.provider);
  if (!provider) return true;
  const option = provider.models.find((item) => item.id === current.model);
  return option ? option.vision : true;
});
const modelCurrentText = computed(() => {
  if (modelBusy.value) return '保存中';
  if (modelLoading.value) return '正在读取';
  const current = modelConfig.value;
  if (!current?.configured) return '未配置';
  return `${current.providerName ?? '模型'} · ${current.model ?? ''}`;
});
const running = computed(() => runningRunId.value !== null);
const canSend = computed(
  () =>
    connected.value &&
    !running.value &&
    !sending.value &&
    (input.value.trim().length > 0 || pickedImages.value.length > 0),
);
const canAttach = computed(
  () =>
    !running.value &&
    !sending.value &&
    pickedImages.value.length < MAX_CHAT_IMAGES,
);
const composerPlaceholder = computed(() => {
  if (running.value) return aborting.value ? '正在停止' : '助手正在回复';
  return '问路线、景点或美食';
});

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return '操作未完成，请稍后重试。';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nextId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function imageAttachmentsOf(value: unknown): AgentImageAttachment[] {
  if (!Array.isArray(value)) return [];
  const images: AgentImageAttachment[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.dataUrl !== 'string') continue;
    if (!item.dataUrl.startsWith('data:image/')) continue;
    images.push({ dataUrl: item.dataUrl });
  }
  return images.slice(0, MAX_CHAT_IMAGES);
}

async function pickImages(): Promise<void> {
  if (!canAttach.value) return;
  if (!modelConfig.value?.configured) {
    uni.showToast({ title: '请先配置支持图片的模型', icon: 'none' });
    return;
  }
  if (!modelSupportsImages.value) {
    uni.showToast({ title: '当前模型不支持图片，请更换模型', icon: 'none' });
    return;
  }
  try {
    const images = await pickChatImages(MAX_CHAT_IMAGES - pickedImages.value.length);
    if (images.length > 0) {
      pickedImages.value = [...pickedImages.value, ...images].slice(0, MAX_CHAT_IMAGES);
    }
  } catch (error) {
    uni.showToast({ title: messageOf(error), icon: 'none' });
  }
}

function removePickedImage(index: number): void {
  pickedImages.value = pickedImages.value.filter((_, position) => position !== index);
}

function previewImages(images: AgentImageAttachment[], index: number): void {
  const urls = images.map((image) => image.dataUrl);
  const current = urls[index];
  if (!current) return;
  uni.previewImage({ urls, current });
}

function toolLabel(name: string): string {
  return TOOL_LABELS[name] ?? '正在处理';
}

function toolTitle(name: string): string {
  return TOOL_TITLES[name] ?? (name || '工具调用');
}

function formatToolArguments(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '无参数';
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return trimmed;
  }
}

function detailStateText(detail: ToolExecutionDetail): string {
  if (detail.running) return '执行中';
  return detail.ok === false ? '失败' : '完成';
}

function detailStateIcon(detail: ToolExecutionDetail): IconName {
  if (detail.running) return 'loader-circle';
  return detail.ok === false ? 'circle-alert' : 'check';
}

function ensureToolDetail(
  bubble: ChatMessage,
  callId: string,
  name: string,
  args: string,
): ToolExecutionDetail {
  if (!bubble.details) bubble.details = [];
  const existing = bubble.details.find((item) => item.callId === callId);
  if (existing) {
    if (name) existing.name = name;
    if (args) existing.arguments = args;
    return existing;
  }
  const created: ToolExecutionDetail = {
    callId,
    name,
    arguments: args,
    running: true,
  };
  bubble.details.push(created);
  return created;
}

function toggleDetails(message: ChatMessage): void {
  message.detailsOpen = !message.detailsOpen;
}

function actionLabel(action: MessageAction): string {
  switch (action) {
    case 'retry':
      return '重试';
    case 'continue':
      return '继续';
    case 'reload':
      return '重新同步';
    default:
      return '重新发送';
  }
}

function actionIcon(action: MessageAction): IconName {
  if (action === 'reload') return 'refresh-cw';
  if (action === 'client-retry') return 'refresh-cw';
  return 'rotate-cw';
}

function scrollToBottom(): void {
  void nextTick(() => {
    scrollTarget.value = '';
    void nextTick(() => {
      const last = messages.value[messages.value.length - 1];
      if (last) scrollTarget.value = `msg-${last.id}`;
    });
  });
}

function addMessage(message: Omit<ChatMessage, 'id'>): ChatMessage {
  const created: ChatMessage = { id: nextId(), ...message };
  messages.value.push(created);
  return messages.value[messages.value.length - 1] as ChatMessage;
}

function findMessage(id: string): ChatMessage | undefined {
  return messages.value.find((message) => message.id === id);
}

function removeMessage(id: string): void {
  const index = messages.value.findIndex((message) => message.id === id);
  if (index >= 0) messages.value.splice(index, 1);
}

function ensureStreamingBubble(runId: string): ChatMessage {
  const id = `stream-${runId}`;
  const existing = findMessage(id);
  if (existing) return existing;
  const created: ChatMessage = {
    id,
    role: 'assistant',
    text: '',
    streaming: true,
    details: [],
    detailsOpen: false,
  };
  messages.value.push(created);
  return messages.value[messages.value.length - 1] as ChatMessage;
}

function stopPolling(): void {
  if (pollTimer !== null) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

async function refreshHealth(markError = true): Promise<boolean> {
  if (checking.value) return connected.value;
  checking.value = true;
  if (markError) connectionError.value = '';
  try {
    const result = await getLocalAgentHealth();
    if (!result.ok) throw new Error('本地助手初始化失败，请重试。');
    connected.value = true;
    connectionError.value = '';
    return true;
  } catch (error) {
    connected.value = false;
    connectionError.value = messageOf(error);
    return false;
  } finally {
    checking.value = false;
  }
}

async function loadSessions(): Promise<void> {
  sessionsBusy.value = true;
  sessionsError.value = '';
  try {
    sessions.value = await listAgentSessions();
  } catch (error) {
    sessionsError.value = messageOf(error);
  } finally {
    sessionsBusy.value = false;
  }
}

async function loadModelSettings(): Promise<void> {
  modelLoading.value = true;
  try {
    const [providers, current] = await Promise.all([
      listModelProviders(),
      getModelConfig(),
    ]);
    modelProviders.value = providers;
    modelConfig.value = current;
    modelError.value = '';
    if (current.configured) {
      modelProvider.value =
        current.provider ??
        providers.find((item) => item.baseUrl && item.baseUrl === current.baseUrl)?.id ??
        'custom';
      modelNameInput.value = current.model ?? '';
      modelBaseUrlInput.value = current.baseUrl ?? '';
    } else if (!modelProvider.value) {
      const first = providers.find((item) => item.group !== 'custom') ?? providers[0];
      modelProvider.value = first?.id ?? '';
      modelNameInput.value = first?.defaultModel ?? '';
      modelBaseUrlInput.value = '';
    }
  } catch (error) {
    modelError.value = messageOf(error);
  } finally {
    modelLoading.value = false;
  }
}

function selectModelProvider(id: string): void {
  if (modelBusy.value) return;
  modelProvider.value = id;
  modelError.value = '';
  const preset = modelProviders.value.find((item) => item.id === id);
  modelNameInput.value = preset?.defaultModel ?? '';
  modelBaseUrlInput.value = preset?.group === 'custom' ? (modelConfig.value?.baseUrl ?? '') : '';
  modelKeyInput.value = '';
}

function selectModelName(id: string): void {
  if (modelBusy.value) return;
  modelNameInput.value = id;
  modelError.value = '';
}

async function saveModelSettings(): Promise<void> {
  if (modelBusy.value) return;
  const provider = modelProvider.value.trim();
  if (!provider) {
    modelError.value = '请选择模型供应商。';
    return;
  }
  const modelId = modelNameInput.value.trim();
  if (!modelId) {
    modelError.value = '请填写模型名称。';
    return;
  }
  const preset = selectedModelProvider.value;
  const isCustom = preset?.group === 'custom';
  const baseUrl = modelBaseUrlInput.value.trim();
  if (isCustom && !baseUrl) {
    modelError.value = '请填写模型服务地址。';
    return;
  }
  const apiKey = modelKeyInput.value.trim();
  if (!apiKey && (!modelConfig.value?.hasApiKey || modelConfig.value.baseUrl?.replace(/\/+$/, '') !== (isCustom ? baseUrl.replace(/\/+$/, '') : preset?.baseUrl ?? ''))) {
    modelError.value = '请填写 API Key。';
    return;
  }
  modelBusy.value = true;
  modelError.value = '';
  try {
    const saved = await saveModelConfig({
      provider,
      model: modelId,
      ...(isCustom ? { baseUrl } : {}),
      ...(apiKey ? { apiKey } : {}),
    });
    modelConfig.value = saved;
    modelKeyInput.value = '';
    await refreshHealth(false);
    showConnection.value = false;
    uni.showToast({ title: '模型已保存', icon: 'none' });
  } catch (error) {
    modelError.value = messageOf(error);
  } finally {
    modelBusy.value = false;
  }
}

function openConnection(): void {
  connectionError.value = '';
  showSessions.value = false;
  showConnection.value = true;
  void loadModelSettings();
}

function closeConnection(): void {
  connectionError.value = '';
  showConnection.value = false;
}

function toggleConnection(): void {
  if (showConnection.value) closeConnection();
  else openConnection();
}

function retryConnection(): void {
  void (async () => {
    const ok = await refreshHealth(true);
    if (!ok) return;
    await loadSessions();
    void loadModelSettings();
    if (sessions.value.length > 0 && !activeSessionId.value) await openSession(sessions.value[0]!.id);
  })();
}

function toggleSessions(): void {
  if (showSessions.value) {
    showSessions.value = false;
    return;
  }
  showConnection.value = false;
  showSessions.value = true;
  void loadSessions();
}

function resetConversation(): void {
  stopPolling();
  activeSessionId.value = null;
  messages.value = [];
  cursor = 0;
  runningRunId.value = null;
  aborting.value = false;
  streamingTool.value = '';
  eventError.value = '';
}

function newSession(): void {
  resetConversation();
  showSessions.value = false;
  sending.value = false;
}

function buildMessages(detail: AgentSessionDetail): ChatMessage[] {
  const list: ChatMessage[] = [];
  const detailsByRun = new Map<string, ToolExecutionDetail[]>();
  const detailsByCall = new Map<string, ToolExecutionDetail>();
  const jobsByRun = new Map<string, GraphFeedJob>();
  const plansByRun = new Map<string, AgentRoutePlan>();
  const verificationByRun = new Map<string, string>();
  for (const raw of detail.entries) {
    const runId = typeof raw.runId === 'string' ? raw.runId : '';
    if (raw.type === 'message' && raw.visibility === 'internal') {
      const calls = Array.isArray(raw.toolCalls) ? raw.toolCalls : [];
      for (const call of calls) {
        if (!isRecord(call) || typeof call.id !== 'string' || !isRecord(call.function)) continue;
        const entry: ToolExecutionDetail = {
          callId: call.id,
          name: typeof call.function.name === 'string' ? call.function.name : '',
          arguments: typeof call.function.arguments === 'string' ? call.function.arguments : '',
          running: true,
        };
        const bucket = detailsByRun.get(runId) ?? [];
        bucket.push(entry);
        detailsByRun.set(runId, bucket);
        detailsByCall.set(`${runId}|${entry.callId}`, entry);
      }
      continue;
    }
    if (raw.type === 'tool_result') {
      const callId = typeof raw.callId === 'string' ? raw.callId : '';
      if (!callId) continue;
      const key = `${runId}|${callId}`;
      let entry = detailsByCall.get(key);
      if (!entry) {
        entry = {
          callId,
          name: typeof raw.name === 'string' ? raw.name : '',
          arguments: '',
          running: true,
        };
        const bucket = detailsByRun.get(runId) ?? [];
        bucket.push(entry);
        detailsByRun.set(runId, bucket);
        detailsByCall.set(key, entry);
      }
      entry.running = false;
      entry.ok = raw.ok === true;
      entry.summary = typeof raw.summary === 'string' ? raw.summary : '';
      if (isRecord(raw.data)) {
        const job = jobFromToolData(raw.data);
        if (job) jobsByRun.set(runId, job);
        if (
          raw.data.riskControl === true &&
          typeof raw.data.verificationUrl === 'string'
        ) {
          verificationByRun.set(runId, raw.data.verificationUrl);
        }
        if (raw.data.type === 'route-plan' && isRecord(raw.data.plan)) {
          plansByRun.set(runId, raw.data.plan as unknown as AgentRoutePlan);
        }
      }
      continue;
    }
    if (raw.type !== 'message' || raw.visibility === 'internal') continue;
    const role = raw.role === 'user' ? 'user' : raw.role === 'assistant' ? 'assistant' : null;
    const content = typeof raw.content === 'string' ? raw.content : '';
    const images = raw.role === 'user' ? imageAttachmentsOf(raw.images) : [];
    if (!role) continue;
    if (role === 'assistant' && !content.trim()) continue;
    const message: ChatMessage = {
      id: String(raw.id ?? nextId()),
      role,
      text: content,
      ...(images.length > 0 ? { images } : {}),
    };
    if (role === 'assistant') {
      const tools = detailsByRun.get(runId);
      if (tools && tools.length > 0) {
        message.details = tools.map((item) => ({ ...item }));
        message.detailsOpen = false;
      }
      const job = jobsByRun.get(runId);
      if (job) message.job = job;
      const plan = plansByRun.get(runId);
      if (plan) message.plan = plan;
      const verificationUrl = verificationByRun.get(runId);
      if (verificationUrl) message.verificationUrl = verificationUrl;
      detailsByRun.delete(runId);
      jobsByRun.delete(runId);
      plansByRun.delete(runId);
      verificationByRun.delete(runId);
    }
    list.push(message);
  }
  if (!detail.running) {
    const runs = detail.entries.filter((entry) => entry.type === 'run');
    const lastRun = runs[runs.length - 1];
    const lastChat = [...list].reverse().find((item) => item.role === 'user' || item.role === 'assistant');
    if (lastChat?.role === 'user') {
      const status = typeof lastRun?.status === 'string' ? lastRun.status : '';
      if (status === 'aborted') {
        list.push({ id: `notice-${nextId()}`, role: 'notice', text: '已停止生成', action: 'continue' });
      } else if (status === 'failed') {
        list.push({
          id: `err-${nextId()}`,
          role: 'error',
          text: runErrorMessage(lastRun?.error),
          action: 'retry',
        });
      } else if (status === 'interrupted' || !status) {
        list.push({
          id: `err-${nextId()}`,
          role: 'error',
          text: '上次运行中断，可重试',
          action: 'retry',
        });
      } else {
        list.push({
          id: `err-${nextId()}`,
          role: 'error',
          text: '上次运行未完成，可重试',
          action: 'retry',
        });
      }
    }
  }
  return list;
}

async function openSession(id: string): Promise<void> {
  if (activeSessionId.value === id && !showSessions.value && messages.value.length > 0) {
    showSessions.value = false;
    return;
  }
  stopPolling();
  showSessions.value = false;
  showConnection.value = false;
  loadingSession.value = true;
  eventError.value = '';
  streamingTool.value = '';
  aborting.value = false;
  try {
    const detail = await getAgentSession(id);
    activeSessionId.value = id;
    const restored = buildMessages(detail);
    messages.value = restored;
    cursor = detail.cursor;
    if (detail.running) {
      runningRunId.value = detail.session.runId ?? 'pending';
      startPolling(id, detail.cursor);
    } else {
      runningRunId.value = null;
    }
    scrollToBottom();
  } catch (error) {
    eventError.value = messageOf(error);
  } finally {
    loadingSession.value = false;
  }
}

function startRename(session: AgentSessionMeta): void {
  renamingId.value = session.id;
  renameInput.value = session.title || session.preview || '新对话';
}

function openSessionMenu(session: AgentSessionMeta): void {
  uni.showActionSheet({
    itemList: ['重命名', '删除'],
    success: (response) => {
      if (response.tapIndex === 0) startRename(session);
      else if (response.tapIndex === 1) confirmDelete(session);
    },
  });
}

function cancelRename(): void {
  renamingId.value = null;
  renameInput.value = '';
}

async function saveRename(): Promise<void> {
  const id = renamingId.value;
  const title = renameInput.value.trim();
  if (!id || !title) return;
  try {
    const updated = await renameAgentSession(id, title);
    sessions.value = sessions.value.map((item) => (item.id === id ? updated : item));
    cancelRename();
  } catch (error) {
    sessionsError.value = messageOf(error);
  }
}

function confirmDelete(session: AgentSessionMeta): void {
  uni.showModal({
    title: '删除会话',
    content: `确定删除「${session.title || '新对话'}」吗？删除后无法恢复。`,
    confirmText: '删除',
    success: (response) => {
      if (response.confirm) void removeSession(session.id);
    },
  });
}

async function removeSession(id: string): Promise<void> {
  try {
    await deleteAgentSession(id);
    sessions.value = sessions.value.filter((item) => item.id !== id);
    if (activeSessionId.value === id) resetConversation();
  } catch (error) {
    sessionsError.value = messageOf(error);
  }
}

function statusLabel(status: GraphFeedStatus): string {
  switch (status) {
    case 'queued':
      return '等待处理';
    case 'reading':
      return '读取正文与图片';
    case 'extracting':
      return '抽取路线与地点';
    case 'storing':
      return '写入图库并更新路线';
    case 'done':
      return '路线库已更新';
    case 'failed':
      return '处理失败';
  }
}

function jobStepIndex(status: GraphFeedStatus): number {
  switch (status) {
    case 'queued':
      return 0;
    case 'reading':
      return 0;
    case 'extracting':
      return 1;
    case 'storing':
      return 2;
    case 'done':
      return 3;
    case 'failed':
      return 0;
  }
}

function stepState(status: GraphFeedStatus, index: number): 'done' | 'active' | 'pending' {
  if (status === 'done') return 'done';
  const current = jobStepIndex(status);
  if (index < current) return 'done';
  if (index === current && status !== 'failed') return 'active';
  return 'pending';
}

function isJobActive(job: GraphFeedJob | undefined): boolean {
  return Boolean(job && ['queued', 'reading', 'extracting', 'storing'].includes(job.status));
}

function jobIcon(status: GraphFeedStatus): IconName {
  if (status === 'done') return 'check';
  if (status === 'failed') return 'circle-alert';
  return 'loader-circle';
}

function jobFromToolData(data: Record<string, unknown>): GraphFeedJob | null {
  const feed = isRecord(data.feed) ? data.feed : null;
  if (feed && isRecord(feed.job)) return feed.job as unknown as GraphFeedJob;
  if (isRecord(data.job)) return data.job as unknown as GraphFeedJob;
  return null;
}

function applyToolResult(event: AgentEvent, runId: string): void {
  const data = event.data;
  if (!isRecord(data)) return;
  const key = runId || runningRunId.value || '';
  if (!key) return;
  const bubble = ensureStreamingBubble(key);
  if (data.type === 'route-plan' && isRecord(data.plan)) {
    bubble.plan = data.plan as unknown as AgentRoutePlan;
  }
  const job = jobFromToolData(data);
  if (job) {
    bubble.job = job;
  }
  if (data.riskControl === true && typeof data.verificationUrl === 'string') {
    const verificationUrl = data.verificationUrl;
    bubble.verificationUrl = verificationUrl;
    const promptKey = `${key}|${verificationUrl}`;
    if (!verificationPrompted.has(promptKey)) {
      verificationPrompted.add(promptKey);
      uni.showModal({
        title: '需要人工验证',
        content: '小红书要求人机校验。打开页面完成验证后返回助手重试。',
        confirmText: '打开验证',
        cancelText: '稍后',
        success: (result) => {
          if (result.confirm) openXhsVerification(verificationUrl);
        },
      });
    }
  }
  scrollToBottom();
}

function finishRun(runId: string, status: string, error: unknown): void {
  const key = runId || runningRunId.value || '';
  if (key) {
    const bubble = findMessage(`stream-${key}`);
    if (bubble) {
      bubble.streaming = false;
      if (status === 'failed' || status === 'aborted' || status === 'interrupted') {
        if (!bubble.text.trim() && !bubble.plan && !bubble.job) removeMessage(bubble.id);
      }
    }
  }
  if (status === 'failed') {
    addMessage({
      role: 'error',
      text: isRecord(error) && typeof error.message === 'string' ? error.message : '助手处理失败，请重试',
      action: 'retry',
    });
  } else if (status === 'aborted') {
    addMessage({ role: 'notice', text: '已停止生成', action: 'continue' });
  } else if (status === 'interrupted') {
    addMessage({ role: 'error', text: '上次运行中断，可继续', action: 'continue' });
  }
  runningRunId.value = null;
  streamingTool.value = '';
  aborting.value = false;
  scrollToBottom();
}

function finalizeWithoutEnd(): void {
  for (const message of messages.value) {
    if (message.streaming) message.streaming = false;
  }
  runningRunId.value = null;
  streamingTool.value = '';
  aborting.value = false;
}

function handleEvent(event: AgentEvent, sessionId: string): void {
  if (activeSessionId.value !== sessionId) return;
  const runId = typeof event.runId === 'string' ? event.runId : '';
  switch (event.type) {
    case 'run_start': {
      if (runId) {
        runningRunId.value = runId;
        ensureStreamingBubble(runId);
      }
      break;
    }
    case 'assistant_delta': {
      if (!runId) break;
      const bubble = ensureStreamingBubble(runId);
      bubble.text += typeof event.delta === 'string' ? event.delta : '';
      scrollToBottom();
      break;
    }
    case 'tool_call': {
      if (!runId) break;
      const bubble = ensureStreamingBubble(runId);
      const name = typeof event.name === 'string' ? event.name : '';
      const callId = typeof event.callId === 'string' && event.callId ? event.callId : `call-${nextId()}`;
      ensureToolDetail(
        bubble,
        callId,
        name,
        typeof event.arguments === 'string' ? event.arguments : '',
      );
      streamingTool.value = toolLabel(name);
      scrollToBottom();
      break;
    }
    case 'tool_result': {
      if (runId) {
        const bubble = ensureStreamingBubble(runId);
        const callId = typeof event.callId === 'string' && event.callId ? event.callId : `call-${nextId()}`;
        const detail = ensureToolDetail(
          bubble,
          callId,
          typeof event.name === 'string' ? event.name : '',
          '',
        );
        detail.running = false;
        detail.ok = event.ok === true;
        detail.summary = typeof event.summary === 'string' ? event.summary : '';
      }
      applyToolResult(event, runId);
      streamingTool.value = '';
      scrollToBottom();
      break;
    }
    case 'assistant_message': {
      if (!runId) break;
      const bubble = ensureStreamingBubble(runId);
      bubble.text = typeof event.text === 'string' ? event.text : '';
      scrollToBottom();
      break;
    }
    case 'run_end': {
      finishRun(runId, typeof event.status === 'string' ? event.status : 'done', event.error);
      break;
    }
    default:
      break;
  }
}

function startPolling(sessionId: string, fromCursor: number): void {
  stopPolling();
  cursor = fromCursor;
  eventError.value = '';
  const tick = async (): Promise<void> => {
    if (disposed) return;
    try {
      const page = await getAgentEvents(sessionId, cursor);
      if (disposed || activeSessionId.value !== sessionId) return;
      cursor = Math.max(cursor, page.cursor);
      for (const event of page.events) handleEvent(event, sessionId);
      if (page.running) {
        pollTimer = setTimeout(() => void tick(), 280);
      } else {
        if (runningRunId.value !== null) finalizeWithoutEnd();
        pollTimer = null;
      }
    } catch (error) {
      if (disposed || activeSessionId.value !== sessionId) return;
      eventError.value = messageOf(error);
      finalizeWithoutEnd();
      addMessage({
        role: 'error',
        text: '与会话服务连接中断，消息可能仍在后台处理。',
        action: 'reload',
      });
    }
  };
  void tick();
}

async function sendMessage(): Promise<void> {
  const text = input.value.trim();
  const images = pickedImages.value.map((image) => ({ ...image }));
  if (
    (!text && images.length === 0) ||
    sending.value ||
    running.value ||
    !connected.value
  ) {
    return;
  }
  if (images.length > 0) {
    if (!modelConfig.value?.configured) {
      uni.showToast({ title: '请先配置支持图片的模型', icon: 'none' });
      return;
    }
    if (!modelSupportsImages.value) {
      uni.showToast({ title: '当前模型不支持图片，请更换模型', icon: 'none' });
      return;
    }
  }
  sending.value = true;
  eventError.value = '';
  input.value = '';
  pickedImages.value = [];
  const localId = `local-${nextId()}`;
  messages.value.push({
    id: localId,
    role: 'user',
    text,
    ...(images.length > 0 ? { images } : {}),
  });
  scrollToBottom();
  try {
    let sessionId = activeSessionId.value;
    if (!sessionId) {
      const created = await createAgentSession();
      sessionId = created.id;
      activeSessionId.value = sessionId;
      sessions.value = [created, ...sessions.value];
    }
    const handle = await sendAgentMessage(sessionId, text, images);
    cursor = handle.cursor;
    runningRunId.value = handle.runId;
    const bubble = ensureStreamingBubble(handle.runId);
    bubble.streaming = true;
    startPolling(sessionId, handle.cursor);
    void loadSessions();
  } catch (error) {
    removeMessage(localId);
    input.value = text;
    pickedImages.value = images;
    addMessage({
      role: 'error',
      text: messageOf(error),
      action: 'client-retry',
      retryText: text,
      ...(images.length > 0 ? { retryImages: images } : {}),
    });
  } finally {
    sending.value = false;
  }
}

async function stopRun(): Promise<void> {
  if (!activeSessionId.value || !running.value || aborting.value) return;
  aborting.value = true;
  try {
    await abortAgentRun(activeSessionId.value);
  } catch (error) {
    aborting.value = false;
    eventError.value = messageOf(error);
  }
}

async function handleAction(message: ChatMessage): Promise<void> {
  const action = message.action;
  if (!action) return;
  if (action === 'client-retry') {
    const text = message.retryText ?? '';
    const images = (message.retryImages ?? []).map((image) => ({ ...image }));
    removeMessage(message.id);
    input.value = text;
    pickedImages.value = images;
    if (text || images.length > 0) {
      await sendMessage();
    }
    return;
  }
  if (action === 'reload') {
    removeMessage(message.id);
    if (activeSessionId.value) await openActiveSession();
    return;
  }
  const sessionId = activeSessionId.value;
  if (!sessionId || running.value) return;
  removeMessage(message.id);
  try {
    const handle =
      action === 'continue'
        ? await continueAgentRun(sessionId)
        : await retryAgentRun(sessionId);
    cursor = handle.cursor;
    runningRunId.value = handle.runId;
    const bubble = ensureStreamingBubble(handle.runId);
    bubble.streaming = true;
    startPolling(sessionId, handle.cursor);
  } catch (error) {
    addMessage({ role: 'error', text: messageOf(error), action: action === 'continue' ? 'continue' : 'retry' });
  }
}

async function openActiveSession(): Promise<void> {
  const id = activeSessionId.value;
  if (!id) return;
  stopPolling();
  loadingSession.value = true;
  eventError.value = '';
  try {
    const detail = await getAgentSession(id);
    const restored = buildMessages(detail);
    messages.value = restored;
    cursor = detail.cursor;
    streamingTool.value = '';
    aborting.value = false;
    if (detail.running) {
      runningRunId.value = detail.session.runId ?? 'pending';
      startPolling(id, detail.cursor);
    } else {
      runningRunId.value = null;
    }
  } catch (error) {
    eventError.value = messageOf(error);
  } finally {
    loadingSession.value = false;
  }
}

function goExplore(): void {
  uni.reLaunch({ url: '/pages/explore/index' });
}

function openXhsVerification(url?: string): void {
  if (!url) return;
  uni.navigateTo({
    url: `/pages/xhs-verify/index?url=${encodeURIComponent(url)}`,
    fail: () => uni.showToast({ title: '无法打开验证页面', icon: 'none' }),
  });
}

onLoad((query) => {
  if (query?.settings) showConnection.value = true;
});

onShow(() => {
  void (async () => {
    const ok = await refreshHealth(false);
    if (ok) {
      await loadSessions();
      void loadModelSettings();
    }
  })();
});

onUnmounted(() => {
  disposed = true;
  stopPolling();
});

</script>

<template>
  <view class="page-shell mobile-frame agent-page">
    <AppBar title="">
      <template #left>
        <button class="icon-button focus-ring" aria-label="对话列表" @click="toggleSessions">
          <AppIcon name="list" :size="23" />
        </button>
      </template>
      <template #actions>
        <button class="icon-button focus-ring" aria-label="新建对话" @click="newSession">
          <AppIcon name="plus" :size="23" />
        </button>
        <button class="icon-button focus-ring" aria-label="模型设置" @click="toggleConnection">
          <AppIcon name="sliders" :size="22" />
        </button>
      </template>
    </AppBar>

    <view v-if="showConnection" class="sheet-mask" @click="closeConnection"></view>
    <view v-if="showConnection" class="connection-panel model-sheet">
      <view class="sheet-head">
        <view class="sheet-title-wrap">
          <text class="sheet-title">模型设置</text>
          <text class="model-current">{{ modelCurrentText }}</text>
        </view>
        <button class="row-action focus-ring" aria-label="关闭模型设置" @click="closeConnection">
          <AppIcon name="x" :size="20" />
        </button>
      </view>
      <text v-if="connectionError" class="connection-error">{{ connectionError }}</text>
      <view v-if="connected" class="model-section">
        <view class="connection-field">
            <text class="field-label">供应商</text>
            <scroll-view scroll-x class="model-scroll" :show-scrollbar="false">
              <view class="model-chips">
                <button
                  v-for="item in modelProviders"
                  :key="item.id"
                  class="model-chip focus-ring"
                  :class="{ active: modelProvider === item.id }"
                  @click="selectModelProvider(item.id)"
                >
                  {{ item.name }}
                </button>
              </view>
            </scroll-view>
          </view>
          <view v-if="selectedModelProvider?.group === 'custom'" class="connection-field">
            <text class="field-label">服务地址</text>
            <input
              v-model="modelBaseUrlInput"
              class="field-input"
              placeholder="https://example.com/v1"
              :disabled="modelBusy"
            />
          </view>
          <view class="connection-field">
            <text class="field-label">模型</text>
            <scroll-view v-if="modelOptions.length" scroll-x class="model-scroll" :show-scrollbar="false">
              <view class="model-chips">
                <button
                  v-for="item in modelOptions"
                  :key="item.id"
                  class="model-chip focus-ring"
                  :class="{ active: modelNameInput === item.id }"
                  @click="selectModelName(item.id)"
                >
                  {{ item.name }}
                </button>
              </view>
            </scroll-view>
            <input
              v-else
              v-model="modelNameInput"
              class="field-input"
              placeholder="模型名称"
              :disabled="modelBusy"
            />
          </view>
          <view class="connection-field">
            <text class="field-label">API Key</text>
            <input
              v-model="modelKeyInput"
              class="field-input"
              password
              :placeholder="modelConfig?.hasApiKey ? '已保存，留空保持不变' : '供应商控制台创建的 API Key'"
              confirm-type="done"
              :disabled="modelBusy"
            />
          </view>
          <text v-if="modelError" class="connection-error">{{ modelError }}</text>
          <view class="panel-actions">
            <button
              class="connection-primary focus-ring"
              :class="{ busy: modelBusy }"
              :disabled="modelBusy || !modelProvider"
              @click="saveModelSettings"
            >
              <AppIcon v-if="modelBusy" name="loader-circle" :size="16" class="spin" />
              <text>{{ modelBusy ? '保存中' : '保存模型' }}</text>
            </button>
        </view>
      </view>
    </view>

    <view v-if="showSessions" class="session-mask" @click="showSessions = false"></view>
    <view v-if="showSessions" class="sessions-panel">
      <view class="sessions-head">
        <text class="sessions-title">对话</text>
        <button class="new-session-button focus-ring" @click="newSession">
          <AppIcon name="plus" :size="16" />
          <text>新对话</text>
        </button>
      </view>
      <text v-if="sessionsError" class="connection-error">{{ sessionsError }}</text>
      <view v-if="sessionsBusy && sessions.length === 0" class="sessions-hint">正在加载</view>
      <view v-else-if="sessions.length === 0" class="sessions-hint">还没有会话</view>
      <scroll-view v-else scroll-y class="sessions-list">
        <view v-for="group in sessionGroups" :key="group.label" class="session-group">
          <text class="session-group-title">{{ group.label }}</text>
          <view
            v-for="item in group.items"
            :key="item.id"
            class="session-row"
            :class="{ active: item.id === activeSessionId }"
          >
            <view v-if="renamingId === item.id" class="rename-row">
              <input v-model="renameInput" class="rename-input" :maxlength="80" />
              <button class="row-action focus-ring" aria-label="保存标题" @click="saveRename">
                <AppIcon name="check" :size="18" />
              </button>
              <button class="row-action focus-ring" aria-label="取消重命名" @click="cancelRename">
                <AppIcon name="x" :size="18" />
              </button>
            </view>
            <template v-else>
              <button class="session-main focus-ring" @click="openSession(item.id)">
                <text class="session-title">{{ plainPreview(item.title) || '新对话' }}</text>
              </button>
              <button class="row-action focus-ring" aria-label="会话操作" @click="openSessionMenu(item)">
                <AppIcon name="ellipsis" :size="18" />
              </button>
            </template>
          </view>
        </view>
      </scroll-view>
    </view>

    <template v-if="connected">
      <scroll-view scroll-y class="messages" :scroll-into-view="scrollTarget" scroll-with-animation>
        <view class="message-list">
          <view v-if="messages.length === 0" class="empty-state">
            <image class="empty-logo" src="/static/brand/logo-256.png" mode="aspectFit" />
            <text class="empty-greeting">你好，想去哪里？</text>
          </view>

          <view
            v-for="message in messages"
            :id="`msg-${message.id}`"
            :key="message.id"
            class="message-row"
            :class="message.role"
          >
            <view v-if="message.role === 'assistant'" class="assistant-mark">
              <image class="assistant-logo" src="/static/brand/logo-256.png" mode="aspectFit" />
            </view>
            <view class="bubble" :class="[message.role, { streaming: message.streaming }]">
              <view
                v-if="message.images && message.images.length"
                class="message-images"
                :class="{
                  single: message.images.length === 1,
                  'has-text': Boolean(message.text),
                }"
              >
                <image
                  v-for="(image, imageIndex) in message.images"
                  :key="imageIndex"
                  class="message-image"
                  :src="image.dataUrl"
                  mode="aspectFill"
                  @click="previewImages(message.images ?? [], imageIndex)"
                />
              </view>
              <view
                v-if="message.streaming && !message.text && !message.plan && !message.job"
                class="typing"
              >
                <AppIcon name="loader-circle" :size="17" class="spin" />
                <text>{{ streamingTool || '思考中' }}</text>
              </view>
              <ChatMarkdown
                v-else-if="message.text && message.role === 'assistant'"
                :text="message.text"
              />
              <text v-else-if="message.text" class="message-text">{{ message.text }}</text>

              <text
                v-if="message.streaming && streamingTool && (message.text || message.plan)"
                class="tool-hint"
              >{{ streamingTool }}</text>

              <view
                v-if="message.role === 'assistant' && message.details && message.details.length"
                class="execution-details"
              >
                <button
                  class="details-toggle focus-ring"
                  :aria-expanded="message.detailsOpen ? 'true' : 'false'"
                  @click="toggleDetails(message)"
                >
                  <view class="details-toggle-label">
                    <AppIcon name="list" :size="15" />
                    <text>执行详情</text>
                    <text class="details-count">{{ message.details.length }}</text>
                  </view>
                  <AppIcon :name="message.detailsOpen ? 'chevron-down' : 'chevron-right'" :size="16" />
                </button>
                <view v-if="message.detailsOpen" class="details-list">
                  <view
                    v-for="(detail, index) in message.details"
                    :key="detail.callId || index"
                    class="detail-item"
                  >
                    <view
                      class="detail-head"
                      :class="{ failed: !detail.running && detail.ok === false }"
                    >
                      <AppIcon
                        :name="detailStateIcon(detail)"
                        :size="14"
                        :class="{ spin: detail.running }"
                      />
                      <text class="detail-name">{{ toolTitle(detail.name) }}</text>
                      <text
                        class="detail-state"
                        :class="{ failed: !detail.running && detail.ok === false }"
                      >{{ detailStateText(detail) }}</text>
                    </view>
                    <text class="detail-label">参数</text>
                    <text class="detail-text">{{
                      stripEmoji(formatToolArguments(detail.arguments))
                    }}</text>
                    <template v-if="detail.summary">
                      <text class="detail-label">结果</text>
                      <text class="detail-text">{{ stripEmoji(detail.summary) }}</text>
                    </template>
                  </view>
                </view>
              </view>

              <view
                v-if="message.role === 'assistant' && message.verificationUrl"
                class="message-action"
              >
                <button
                  class="action-button focus-ring"
                  @click="openXhsVerification(message.verificationUrl)"
                >
                  <AppIcon name="external-link" :size="14" />
                  <text>打开小红书验证</text>
                </button>
              </view>

              <view v-if="message.role === 'error' && message.action" class="message-action">
                <button class="action-button focus-ring" @click="handleAction(message)">
                  <AppIcon :name="actionIcon(message.action)" :size="14" />
                  <text>{{ actionLabel(message.action) }}</text>
                </button>
              </view>
              <view v-if="message.role === 'notice' && message.action" class="message-action">
                <button class="action-button focus-ring" @click="handleAction(message)">
                  <AppIcon name="rotate-cw" :size="14" />
                  <text>继续</text>
                </button>
              </view>

              <view v-if="message.plan" class="plan-list">
                <GraphDayCard
                  v-for="day in message.plan.dayList"
                  :key="`${message.id}-${day.routeId}`"
                  :day="day"
                />
              </view>

              <view v-if="message.job" class="job-card">
                <view class="job-head">
                  <view class="job-status-icon" :class="message.job.status">
                    <AppIcon
                      :name="jobIcon(message.job.status)"
                      :size="16"
                      :class="{ spin: isJobActive(message.job) }"
                    />
                  </view>
                  <text class="job-status">{{ statusLabel(message.job.status) }}</text>
                </view>
                <view class="job-steps">
                  <view v-for="(step, index) in FEED_STEPS" :key="step" class="job-step">
                    <view class="step-marker" :class="stepState(message.job.status, index)">
                      <AppIcon
                        v-if="stepState(message.job.status, index) === 'done'"
                        name="check"
                        :size="11"
                      />
                      <view v-else class="step-dot" />
                    </view>
                    <text class="step-label" :class="stepState(message.job.status, index)">{{ step }}</text>
                  </view>
                </view>
                <text v-if="message.job.status === 'failed' && message.job.error" class="job-error">
                  {{ message.job.error.message }}
                </text>
                <button
                  v-if="message.job.status === 'done'"
                  class="explore-action focus-ring"
                  @click="goExplore"
                >
                  <text>查看新路线</text>
                  <AppIcon name="chevron-right" :size="16" />
                </button>
              </view>
            </view>
          </view>
        </view>
      </scroll-view>

      <view v-if="eventError" class="event-error">
        <AppIcon name="circle-alert" :size="15" />
        <text>{{ eventError }}</text>
      </view>

      <view class="composer">
        <view v-if="pickedImages.length" class="composer-attachments">
          <view
            v-for="(image, index) in pickedImages"
            :key="index"
            class="attachment-item"
          >
            <image
              class="attachment-image"
              :src="image.dataUrl"
              mode="aspectFill"
              @click="previewImages(pickedImages, index)"
            />
            <button
              class="attachment-remove focus-ring"
              :disabled="running || sending"
              aria-label="移除图片"
              @click="removePickedImage(index)"
            >
              <view class="attachment-remove-badge">
                <AppIcon name="x" :size="13" />
              </view>
            </button>
          </view>
        </view>
        <view class="composer-box">
          <button
            class="attach-button focus-ring"
            :disabled="!canAttach"
            aria-label="上传图片"
            @click="pickImages"
          >
            <AppIcon name="image" :size="21" />
          </button>
          <textarea
            v-model="input"
            class="composer-input"
            :placeholder="composerPlaceholder"
            :maxlength="4000"
            auto-height
            :show-confirm-bar="false"
            confirm-type="send"
            :disabled="running || sending"
            @confirm="sendMessage"
          />
          <button
            v-if="running"
            class="send-button stop focus-ring"
            :disabled="aborting"
            aria-label="停止生成"
            @click="stopRun"
          >
            <AppIcon v-if="aborting" name="loader-circle" :size="18" class="spin" />
            <AppIcon v-else name="x" :size="20" />
          </button>
          <button
            v-else
            class="send-button focus-ring"
            :class="{ ready: canSend }"
            :disabled="!canSend"
            aria-label="发送"
            @click="sendMessage"
          >
            <AppIcon :name="sending ? 'loader-circle' : 'arrow-up'" :size="19" :class="{ spin: sending }" />
          </button>
        </view>
      </view>
    </template>

    <view v-else-if="!showConnection" class="disconnected">
      <StateView
        kind="error"
        title="本地助手暂不可用"
        :description="connectionError || '请稍后重试'"
      />
      <button class="primary-action focus-ring" @click="retryConnection">
        重试
      </button>
    </view>

    <AppTabBar active="agent" />
  </view>
</template>

<style scoped>
.agent-page {
  height: 100vh;
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding-bottom: calc(var(--tabbar-height) + env(safe-area-inset-bottom));
  box-sizing: border-box;
}

.icon-button {
  width: 48px;
  height: 48px;
  border-radius: var(--radius-pill);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-1);
}

.icon-button:active {
  background: var(--surface-2);
}

.connection-panel {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 101;
  max-height: 84vh;
  margin: 0;
  padding: var(--space-4) var(--space-4) calc(var(--space-5) + env(safe-area-inset-bottom));
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  background: var(--surface);
  border-top: 1px solid var(--border);
  border-radius: var(--radius-xl) var(--radius-xl) 0 0;
  box-shadow: var(--shadow-soft);
}

.model-section {
  margin-top: var(--space-3);
}

.sheet-mask,
.session-mask {
  position: fixed;
  inset: 0;
  background: var(--overlay);
}

.sheet-mask {
  z-index: 100;
}

.session-mask {
  z-index: 110;
}

.sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: var(--space-2);
}

.sheet-title-wrap {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.sheet-title {
  color: var(--text-1);
  font-size: var(--text-headline);
  line-height: var(--leading-headline);
  font-weight: 600;
}

.model-current {
  min-width: 0;
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  text-align: right;
  word-break: break-all;
}

.model-scroll {
  width: 100%;
  white-space: nowrap;
}

.model-chips {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding-bottom: 2px;
}

.model-chip {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 40px;
  padding: 0 var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--text-2);
  font-size: var(--text-caption);
}

.model-chip.active {
  border-color: var(--primary);
  background: var(--primary-weak);
  color: var(--primary);
  font-weight: 600;
}

.sessions-panel {
  position: fixed;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 111;
  width: min(84vw, 320px);
  padding: calc(var(--space-4) + env(safe-area-inset-top)) var(--space-3)
    calc(var(--space-5) + env(safe-area-inset-bottom));
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border-right: 1px solid var(--border);
  box-shadow: var(--shadow-soft);
}

.connection-field {
  margin-bottom: var(--space-3);
}

.field-label {
  display: block;
  margin-bottom: var(--space-2);
  color: var(--text-3);
  font-size: var(--text-micro);
  font-weight: 600;
  letter-spacing: 0.04em;
}

.field-input {
  width: 100%;
  height: 48px;
  padding: 0 var(--space-3);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  color: var(--text-1);
  font-size: var(--text-body);
}

.connection-error {
  display: block;
  margin-bottom: var(--space-3);
  color: var(--error);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}

.panel-actions {
  display: flex;
  margin-bottom: var(--space-4);
}

.panel-actions .connection-primary {
  flex: 1;
  min-height: 48px;
  font-size: var(--text-body);
}

.connection-primary {
  min-height: 44px;
  padding: 0 var(--space-4);
  border-radius: var(--radius-pill);
  font-size: var(--text-caption);
  font-weight: 600;
}

.connection-primary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  color: #fff;
  background: var(--primary);
}

.connection-primary.busy {
  opacity: 0.72;
}

.sessions-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--space-3);
}

.sessions-title {
  font-size: var(--text-body);
  font-weight: 600;
}

.new-session-button {
  min-height: 40px;
  padding: 0 var(--space-3);
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  border-radius: var(--radius-pill);
  color: var(--primary);
  background: var(--primary-weak);
  font-size: var(--text-caption);
  font-weight: 600;
}

.sessions-hint {
  padding: var(--space-4) 0;
  text-align: center;
  color: var(--text-3);
  font-size: var(--text-caption);
}

.sessions-list {
  flex: 1;
  min-height: 0;
}

.session-group {
  margin-bottom: var(--space-4);
}

.session-group-title {
  display: block;
  padding: 0 var(--space-2) var(--space-1);
  color: var(--text-3);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}

.session-row {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  padding: 2px var(--space-1);
  border-radius: var(--radius-md);
}

.session-row.active {
  background: var(--surface-2);
}

.session-row.active .session-title {
  color: var(--text-1);
}

.session-main {
  flex: 1;
  min-width: 0;
  min-height: 48px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 2px;
  text-align: left;
}

.session-title {
  max-width: 100%;
  color: var(--text-1);
  font-size: var(--text-caption);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-action {
  flex: none;
  width: 40px;
  height: 40px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-pill);
  color: var(--text-2);
}

.row-action:active {
  background: var(--surface-2);
}

.rename-row {
  flex: 1;
  display: flex;
  align-items: center;
  gap: var(--space-1);
}

.rename-input {
  flex: 1;
  min-width: 0;
  height: 44px;
  padding: 0 var(--space-3);
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  color: var(--text-1);
  font-size: var(--text-caption);
}

.messages {
  flex: 1;
  min-height: 0;
  height: 0;
}

.message-list {
  padding: var(--space-3) var(--space-4) var(--space-5);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.empty-state {
  min-height: 52vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-4);
}

.empty-logo {
  width: 72px;
  height: 72px;
  border-radius: var(--radius-pill);
}

.empty-greeting {
  color: var(--text-1);
  font-size: var(--text-title);
  line-height: var(--leading-title);
  font-weight: 600;
}

.message-row {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
}

.message-row.user {
  justify-content: flex-end;
}

.assistant-mark {
  flex: none;
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 2px;
}

.assistant-logo {
  width: 28px;
  height: 28px;
  border-radius: var(--radius-pill);
}

.bubble {
  max-width: 88%;
  min-width: 0;
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-lg);
  font-size: var(--text-body);
  line-height: var(--leading-body);
}

.bubble.user {
  max-width: 82%;
  background: var(--primary);
  color: #fff;
  border-bottom-right-radius: var(--radius-sm);
}

.bubble.assistant {
  flex: 1;
  padding: var(--space-2) 0;
  background: transparent;
  border: none;
  border-radius: 0;
  box-shadow: none;
}

.bubble.error,
.bubble.notice {
  flex: 1;
  background: var(--surface);
  border: 1px solid var(--border);
}

.bubble.error {
  border-color: color-mix(in srgb, var(--error) 35%, var(--border));
}

.message-images {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  max-width: 240px;
}

.message-images.has-text {
  margin-bottom: var(--space-2);
}

.message-images.single {
  max-width: 200px;
}

.bubble.user .message-images {
  margin-left: auto;
}

.message-image {
  width: 112px;
  height: 112px;
  border-radius: var(--radius-md);
  background: var(--surface-2);
}

.message-images.single .message-image {
  width: 180px;
  height: 180px;
}

.message-text {
  display: block;
  white-space: pre-wrap;
  word-break: break-word;
}

.bubble.error .message-text {
  color: var(--error);
}

.typing {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--text-3);
  font-size: var(--text-caption);
}

.tool-hint {
  display: block;
  margin-top: var(--space-2);
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}

.execution-details {
  margin-top: var(--space-3);
  padding-top: var(--space-2);
  border-top: 1px solid var(--border);
}

.details-toggle {
  width: 100%;
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  color: var(--text-2);
  font-size: var(--text-caption);
  font-weight: 600;
}

.details-toggle-label {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.details-count {
  min-width: 20px;
  padding: 0 var(--space-1);
  border-radius: var(--radius-pill);
  background: var(--surface-2);
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: 20px;
  text-align: center;
}

.details-list {
  margin-top: var(--space-1);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.detail-item {
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface-2);
}

.detail-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--primary);
}

.detail-head.failed {
  color: var(--error);
}

.detail-name {
  flex: 1;
  min-width: 0;
  color: var(--text-1);
  font-size: var(--text-caption);
  font-weight: 600;
}

.detail-state {
  flex: none;
  color: var(--text-3);
  font-size: var(--text-micro);
}

.detail-state.failed {
  color: var(--error);
}

.detail-label {
  display: block;
  margin-top: var(--space-2);
  color: var(--text-3);
  font-size: var(--text-micro);
  font-weight: 600;
  letter-spacing: 0.04em;
}

.detail-text {
  display: block;
  margin-top: var(--space-1);
  color: var(--text-2);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
  white-space: pre-wrap;
  word-break: break-word;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.message-action {
  margin-top: var(--space-2);
}

.action-button {
  min-height: 40px;
  padding: 0 var(--space-3);
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  border-radius: var(--radius-pill);
  color: var(--primary);
  background: var(--primary-weak);
  font-size: var(--text-caption);
  font-weight: 600;
}

.plan-list {
  margin-top: var(--space-3);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.plan-list :deep(.day-card) {
  box-shadow: none;
  background: var(--surface-2);
}

.job-card {
  margin-top: var(--space-3);
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
}

.job-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.job-status-icon {
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-pill);
  color: var(--primary);
  background: var(--primary-weak);
}

.job-status-icon.done {
  color: var(--accent);
  background: var(--accent-weak);
}

.job-status-icon.failed {
  color: var(--error);
}

.job-status {
  font-size: var(--text-caption);
  font-weight: 600;
  color: var(--text-1);
}

.job-steps {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-2);
  margin-top: var(--space-4);
}

.job-step {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-1);
  position: relative;
}

.job-step:not(:last-child)::after {
  content: '';
  position: absolute;
  top: 10px;
  left: calc(50% + 16px);
  right: calc(-50% + 16px);
  height: 1px;
  background: var(--border);
}

.step-marker {
  width: 21px;
  height: 21px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-pill);
  border: 1px solid var(--border);
  background: var(--surface);
  color: #fff;
}

.step-marker.done {
  border-color: var(--accent);
  background: var(--accent);
}

.step-marker.active {
  border-color: var(--primary);
  background: var(--primary-weak);
}

.step-dot {
  width: 5px;
  height: 5px;
  border-radius: var(--radius-pill);
  background: var(--border);
}

.step-marker.active .step-dot {
  background: var(--primary);
}

.step-label {
  color: var(--text-3);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
  text-align: center;
}

.step-label.done {
  color: var(--text-2);
}

.step-label.active {
  color: var(--primary);
  font-weight: 600;
}

.job-error {
  display: block;
  margin-top: var(--space-3);
  color: var(--error);
  font-size: var(--text-caption);
  line-height: var(--leading-caption);
}

.explore-action {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-height: 42px;
  margin-top: var(--space-3);
  padding: 0 var(--space-4);
  border-radius: var(--radius-pill);
  color: var(--primary);
  background: var(--primary-weak);
  font-size: var(--text-caption);
  font-weight: 600;
}

.event-error {
  flex: none;
  margin: 0 var(--space-4) var(--space-2);
  padding: var(--space-2) var(--space-3);
  display: flex;
  align-items: center;
  gap: var(--space-2);
  border-radius: var(--radius-md);
  background: var(--primary-weak);
  color: var(--text-2);
  font-size: var(--text-micro);
  line-height: var(--leading-micro);
}

.composer {
  flex: none;
  padding: var(--space-3) var(--space-4) var(--space-3);
  background: var(--bg);
}

.composer-attachments {
  display: flex;
  gap: var(--space-2);
  padding: 0 var(--space-1) var(--space-2);
  overflow-x: auto;
}

.attachment-item {
  position: relative;
  flex: none;
  width: 72px;
  height: 72px;
  border-radius: var(--radius-md);
  background: var(--surface-2);
}

.attachment-image {
  width: 72px;
  height: 72px;
  border-radius: var(--radius-md);
}

.attachment-remove {
  position: absolute;
  top: -10px;
  right: -10px;
  width: 48px;
  height: 48px;
  padding: 6px 6px 0 0;
  display: inline-flex;
  align-items: flex-start;
  justify-content: flex-end;
  border: none;
  background: transparent;
}

.attachment-remove-badge {
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-pill);
  color: #fff;
  background: rgba(0, 0, 0, 0.62);
}

.composer-box {
  display: flex;
  align-items: flex-end;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-2) var(--space-2) var(--space-1);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  box-shadow: var(--shadow-soft);
}

.attach-button {
  flex: none;
  width: 44px;
  height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: var(--text-3);
}

.attach-button[disabled] {
  opacity: 0.45;
}

.composer-input {
  flex: 1;
  min-height: 44px;
  max-height: 120px;
  padding: 11px 0;
  color: var(--text-1);
  font-size: var(--text-body);
  line-height: var(--leading-body);
}

.send-button {
  flex: none;
  width: 44px;
  height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-pill);
  color: var(--text-3);
  background: var(--surface-2);
}

.send-button.ready {
  color: #fff;
  background: var(--primary);
}

.send-button.stop {
  color: var(--error);
  background: color-mix(in srgb, var(--error) 12%, var(--surface));
}

.disconnected {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-3);
  padding: var(--space-4);
}

.primary-action {
  min-height: 48px;
  padding: 0 var(--space-5);
  border-radius: var(--radius-pill);
  color: #fff;
  background: var(--primary);
  font-size: var(--text-body);
  font-weight: 600;
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
