import {
  GUIDE_REQUEST_TIMEOUTS,
  GuideGatewayError,
  requestGuideJson,
} from './guide-gateway';
import type { GuideGatewayConfig, GuideRequestOptions } from './guide-gateway';
import { applyGraphSnapshot } from './graph-search';
import type { GraphTransit } from './graph-search';

export type GraphFeedStatus = 'queued' | 'reading' | 'extracting' | 'storing' | 'done' | 'failed';

export interface GraphFeedError {
  code: string;
  message: string;
  retryable: boolean;
}

export interface GraphFeedJob {
  id: string;
  status: GraphFeedStatus;
  url: string;
  noteId: string | null;
  articleId: string | null;
  title: string | null;
  routeCount: number | null;
  duplicate: boolean;
  error: GraphFeedError | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentStop {
  order: number;
  id: string;
  name: string;
  arrive: string | null;
  transit: GraphTransit | null;
  highlights: string[];
}

export interface AgentFood {
  id: string;
  name: string;
  branch: string | null;
  recNote: string | null;
}

export interface AgentPlanDay {
  day: number;
  routeId: string;
  routeName: string;
  sourceArticleTitle: string | null;
  sourceArticleId?: string | null;
  sourceArticleUrl?: string | null;
  note: string | null;
  stops: AgentStop[];
  foods: AgentFood[];
}

export interface AgentRoutePlan {
  city: string;
  days: number;
  base: string | null;
  preferences: string[];
  dayList: AgentPlanDay[];
}

export interface AgentPlanSpec {
  city: string;
  days: number;
  base: string | null;
  preferences: string[];
}

export type GraphChatResponse =
  | {
      type: 'feed';
      answer: string;
      duplicate: boolean;
      job?: GraphFeedJob;
      articleId?: string;
      routeCount?: number;
    }
  | {
      type: 'route-plan';
      answer: string;
      spec: AgentPlanSpec;
      iterations: unknown[];
      best: unknown;
      plan: AgentRoutePlan;
    }
  | { type: 'text'; answer: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidResponse(detail: string): GuideGatewayError {
  return new GuideGatewayError(
    'INVALID_RESPONSE',
    `旅行服务返回的${detail}无法识别。请确认服务地址正确，并检查网关版本是否匹配。`,
  );
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function normalizeTransit(value: unknown): GraphTransit | null {
  if (!isRecord(value) || typeof value.mode !== 'string') return null;
  const minutes =
    typeof value.minutes === 'number' && Number.isFinite(value.minutes) ? value.minutes : null;
  return { mode: value.mode, minutes };
}

function normalizeFeedError(value: unknown): GraphFeedError | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value) || typeof value.code !== 'string' || typeof value.message !== 'string') {
    throw invalidResponse('投喂任务错误');
  }
  return {
    code: value.code,
    message: value.message,
    retryable: value.retryable === true,
  };
}

function normalizeJob(value: unknown): GraphFeedJob {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.url !== 'string') {
    throw invalidResponse('投喂任务');
  }
  const status = value.status;
  if (
    status !== 'queued' &&
    status !== 'reading' &&
    status !== 'extracting' &&
    status !== 'storing' &&
    status !== 'done' &&
    status !== 'failed'
  ) {
    throw invalidResponse('投喂任务状态');
  }
  return {
    id: value.id,
    status,
    url: value.url,
    noteId: stringOrNull(value.noteId),
    articleId: stringOrNull(value.articleId),
    title: stringOrNull(value.title),
    routeCount:
      typeof value.routeCount === 'number' && Number.isFinite(value.routeCount) ? value.routeCount : null,
    duplicate: value.duplicate === true,
    error: normalizeFeedError(value.error),
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : '',
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : '',
  };
}

function normalizeStop(value: unknown, index: number): AgentStop | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') return null;
  return {
    order: typeof value.order === 'number' && Number.isFinite(value.order) ? value.order : index + 1,
    id: value.id,
    name: value.name,
    arrive: stringOrNull(value.arrive),
    transit: normalizeTransit(value.transit),
    highlights: Array.isArray(value.highlights)
      ? value.highlights.filter((item): item is string => typeof item === 'string')
      : [],
  };
}

function normalizeFood(value: unknown): AgentFood | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') return null;
  return {
    id: value.id,
    name: value.name,
    branch: stringOrNull(value.branch),
    recNote: stringOrNull(value.recNote),
  };
}

function normalizePlanDay(value: unknown, index: number): AgentPlanDay | null {
  if (
    !isRecord(value) ||
    typeof value.routeId !== 'string' ||
    typeof value.routeName !== 'string' ||
    !Array.isArray(value.stops) ||
    !Array.isArray(value.foods)
  ) {
    return null;
  }
  const stops = value.stops.map(normalizeStop);
  const foods = value.foods.map(normalizeFood);
  if (stops.some((stop) => stop === null) || foods.some((food) => food === null)) return null;
  return {
    day: typeof value.day === 'number' && Number.isFinite(value.day) ? value.day : index + 1,
    routeId: value.routeId,
    routeName: value.routeName,
    sourceArticleTitle: stringOrNull(value.sourceArticleTitle),
    sourceArticleId: stringOrNull(value.sourceArticleId),
    sourceArticleUrl: stringOrNull(value.sourceArticleUrl),
    note: stringOrNull(value.note),
    stops: stops as AgentStop[],
    foods: foods as AgentFood[],
  };
}

function normalizePlan(value: unknown): AgentRoutePlan | null {
  if (!isRecord(value) || typeof value.city !== 'string' || typeof value.days !== 'number' || !Array.isArray(value.dayList)) {
    return null;
  }
  const dayList = value.dayList.map(normalizePlanDay);
  if (dayList.some((day) => day === null)) return null;
  return {
    city: value.city,
    days: value.days,
    base: stringOrNull(value.base),
    preferences: Array.isArray(value.preferences)
      ? value.preferences.filter((item): item is string => typeof item === 'string')
      : [],
    dayList: dayList as AgentPlanDay[],
  };
}

function normalizeSpec(value: unknown): AgentPlanSpec | null {
  if (!isRecord(value) || typeof value.city !== 'string' || typeof value.days !== 'number') return null;
  return {
    city: value.city,
    days: value.days,
    base: stringOrNull(value.base),
    preferences: Array.isArray(value.preferences)
      ? value.preferences.filter((item): item is string => typeof item === 'string')
      : [],
  };
}

function normalizeFeedResponse(data: Record<string, unknown>): GraphChatResponse {
  if (typeof data.answer !== 'string' || data.answer.trim().length === 0) {
    throw invalidResponse('投喂回复');
  }
  const duplicate = data.duplicate === true;
  const job = data.job === undefined || data.job === null ? undefined : normalizeJob(data.job);
  const articleId = stringOrNull(data.articleId) ?? undefined;
  if (!job && !articleId) throw invalidResponse('投喂回复');
  return {
    type: 'feed',
    answer: data.answer,
    duplicate,
    ...(job ? { job } : {}),
    ...(articleId
      ? {
          articleId,
          routeCount:
            typeof data.routeCount === 'number' && Number.isFinite(data.routeCount) ? data.routeCount : undefined,
        }
      : {}),
  };
}

/** 自然语言路线咨询；如果消息里含小红书链接，网关会自动转为投喂任务。 */
export async function graphChat(
  config: GuideGatewayConfig,
  message: string,
  options: GuideRequestOptions = {},
): Promise<GraphChatResponse> {
  const text = message.trim();
  if (!text) throw new GuideGatewayError('BAD_REQUEST', '请输入路线需求或粘贴小红书链接。');
  const data = await requestGuideJson<unknown>(config, '/v1/graph/chat', {
    method: 'POST',
    body: { message: text },
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.graphChat,
  });
  if (!isRecord(data)) throw invalidResponse('对话结果');
  if (data.type === 'text') {
    if (typeof data.answer !== 'string') throw invalidResponse('对话结果');
    return { type: 'text', answer: data.answer };
  }
  if (data.type === 'feed') return normalizeFeedResponse(data);
  if (data.type === 'route-plan') {
    const plan = normalizePlan(data.plan);
    const spec = normalizeSpec(data.spec);
    if (!plan || !spec || typeof data.answer !== 'string') throw invalidResponse('路线方案');
    return {
      type: 'route-plan',
      answer: data.answer,
      spec,
      iterations: Array.isArray(data.iterations) ? data.iterations : [],
      best: data.best,
      plan,
    };
  }
  throw invalidResponse('对话结果');
}

/** 查询投喂任务当前阶段；只返回任务状态，不包含模型配置。 */
export async function getGraphFeedJob(
  config: GuideGatewayConfig,
  id: string,
  options: GuideRequestOptions = {},
): Promise<GraphFeedJob> {
  const jobId = id.trim();
  if (!/^[a-f0-9]{32}$/.test(jobId)) {
    throw new GuideGatewayError('BAD_REQUEST', '投喂任务编号无效。');
  }
  const data = await requestGuideJson<unknown>(config, `/v1/graph/feed/${jobId}`, {
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.graphJob,
  });
  if (!isRecord(data) || !('job' in data)) throw invalidResponse('投喂任务');
  return normalizeJob(data.job);
}

/** 拉取网关最新图库快照；只含文字与结构化路线，不包含原始笔记图片。 */
export async function fetchGraphSnapshot(
  config: GuideGatewayConfig,
  options: GuideRequestOptions = {},
): Promise<unknown> {
  return requestGuideJson<unknown>(config, '/v1/graph/snapshot', {
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.graphSnapshot,
  });
}

/** 拉取并校验新快照，成功后更新 App 当前使用的路线库。 */
export async function syncGraphSnapshot(
  config: GuideGatewayConfig,
  options: GuideRequestOptions = {},
): Promise<boolean> {
  const snapshot = await fetchGraphSnapshot(config, options);
  if (!applyGraphSnapshot(snapshot)) {
    throw new GuideGatewayError(
      'INVALID_RESPONSE',
      '旅行服务返回的路线库快照无法识别，已保留本机现有路线。',
    );
  }
  return true;
}
