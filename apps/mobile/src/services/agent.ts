import {
  GUIDE_REQUEST_TIMEOUTS,
  GuideGatewayError,
  requestGuideJson,
} from './guide-gateway';
import type { GuideGatewayConfig, GuideRequestOptions } from './guide-gateway';
import type { AgentRoutePlan, GraphFeedJob } from './graph-agent';

export interface AgentSessionMeta {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  leafId: string | null;
  running: boolean;
  runId: string | null;
  messageCount: number;
  preview: string;
}

export interface AgentEvent {
  seq: number;
  timestamp: string;
  type: string;
  runId?: string;
  [key: string]: unknown;
}

export interface AgentSessionDetail {
  session: AgentSessionMeta;
  entries: Array<Record<string, unknown>>;
  latestEventSeq: number;
  cursor: number;
  running: boolean;
}

export interface AgentRunHandle {
  runId: string;
  sessionId: string;
  cursor: number;
}

export interface AgentRunError {
  code: string;
  message: string;
  retryable: boolean;
}

export interface AgentEventsPage {
  events: AgentEvent[];
  running: boolean;
  cursor: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(detail: string): GuideGatewayError {
  return new GuideGatewayError(
    'INVALID_RESPONSE',
    `旅行服务返回的${detail}无法识别，请确认网关版本是否匹配。`,
  );
}

function normalizeSession(value: unknown): AgentSessionMeta {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.createdAt !== 'string') {
    throw invalid('会话');
  }
  return {
    id: value.id,
    title: typeof value.title === 'string' ? value.title : '',
    createdAt: value.createdAt,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : value.createdAt,
    leafId: typeof value.leafId === 'string' ? value.leafId : null,
    running: value.running === true,
    runId: typeof value.runId === 'string' ? value.runId : null,
    messageCount: typeof value.messageCount === 'number' ? value.messageCount : 0,
    preview: typeof value.preview === 'string' ? value.preview : '',
  };
}

function normalizeEvent(value: unknown): AgentEvent {
  if (!isRecord(value) || typeof value.seq !== 'number' || typeof value.type !== 'string') {
    throw invalid('会话事件');
  }
  return value as AgentEvent;
}

export async function listAgentSessions(
  config: GuideGatewayConfig,
  options: GuideRequestOptions = {},
): Promise<AgentSessionMeta[]> {
  const data = await requestGuideJson<unknown>(config, '/v1/agent/sessions', {
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session,
  });
  if (!isRecord(data) || !Array.isArray(data.sessions)) throw invalid('会话列表');
  return data.sessions.map(normalizeSession);
}

export async function createAgentSession(
  config: GuideGatewayConfig,
  title?: string,
  options: GuideRequestOptions = {},
): Promise<AgentSessionMeta> {
  const data = await requestGuideJson<unknown>(config, '/v1/agent/sessions', {
    method: 'POST',
    body: title ? { title } : {},
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session,
  });
  if (!isRecord(data) || !('session' in data)) throw invalid('会话');
  return normalizeSession(data.session);
}

export async function getAgentSession(
  config: GuideGatewayConfig,
  sessionId: string,
  options: GuideRequestOptions = {},
): Promise<AgentSessionDetail> {
  const data = await requestGuideJson<unknown>(
    config,
    `/v1/agent/sessions/${encodeURIComponent(sessionId)}`,
    { timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session },
  );
  if (!isRecord(data) || !('session' in data) || !Array.isArray(data.entries)) throw invalid('会话详情');
  return {
    session: normalizeSession(data.session),
    entries: data.entries.filter(isRecord),
    latestEventSeq: typeof data.latestEventSeq === 'number' ? data.latestEventSeq : 0,
    cursor: typeof data.cursor === 'number' ? data.cursor : 0,
    running: data.running === true || normalizeSession(data.session).running,
  };
}

export async function renameAgentSession(
  config: GuideGatewayConfig,
  sessionId: string,
  title: string,
  options: GuideRequestOptions = {},
): Promise<AgentSessionMeta> {
  const data = await requestGuideJson<unknown>(
    config,
    `/v1/agent/sessions/${encodeURIComponent(sessionId)}/rename`,
    {
      method: 'POST',
      body: { title },
      timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session,
    },
  );
  if (!isRecord(data) || !('session' in data)) throw invalid('会话');
  return normalizeSession(data.session);
}

export async function deleteAgentSession(
  config: GuideGatewayConfig,
  sessionId: string,
  options: GuideRequestOptions = {},
): Promise<void> {
  await requestGuideJson<unknown>(config, `/v1/agent/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session,
  });
}

export async function forkAgentSession(
  config: GuideGatewayConfig,
  sessionId: string,
  options: GuideRequestOptions = {},
): Promise<AgentSessionMeta> {
  const data = await requestGuideJson<unknown>(
    config,
    `/v1/agent/sessions/${encodeURIComponent(sessionId)}/fork`,
    { method: 'POST', body: {}, timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session },
  );
  if (!isRecord(data) || !('session' in data)) throw invalid('会话');
  return normalizeSession(data.session);
}

function normalizeRunHandle(data: unknown): AgentRunHandle {
  if (
    !isRecord(data) ||
    typeof data.runId !== 'string' ||
    typeof data.sessionId !== 'string' ||
    typeof data.cursor !== 'number'
  ) {
    throw invalid('运行句柄');
  }
  return { runId: data.runId, sessionId: data.sessionId, cursor: data.cursor };
}

export async function sendAgentMessage(
  config: GuideGatewayConfig,
  sessionId: string,
  text: string,
  options: GuideRequestOptions = {},
): Promise<AgentRunHandle> {
  const data = await requestGuideJson<unknown>(
    config,
    `/v1/agent/sessions/${encodeURIComponent(sessionId)}/messages`,
    {
      method: 'POST',
      body: { text },
      timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.graphChat,
    },
  );
  return normalizeRunHandle(data);
}

export async function continueAgentRun(
  config: GuideGatewayConfig,
  sessionId: string,
  options: GuideRequestOptions = {},
): Promise<AgentRunHandle> {
  const data = await requestGuideJson<unknown>(
    config,
    `/v1/agent/sessions/${encodeURIComponent(sessionId)}/continue`,
    { method: 'POST', body: {}, timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session },
  );
  return normalizeRunHandle(data);
}

export async function retryAgentRun(
  config: GuideGatewayConfig,
  sessionId: string,
  options: GuideRequestOptions = {},
): Promise<AgentRunHandle> {
  const data = await requestGuideJson<unknown>(
    config,
    `/v1/agent/sessions/${encodeURIComponent(sessionId)}/retry`,
    { method: 'POST', body: {}, timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session },
  );
  return normalizeRunHandle(data);
}

export async function abortAgentRun(
  config: GuideGatewayConfig,
  sessionId: string,
  options: GuideRequestOptions = {},
): Promise<{ stopped: boolean; running: boolean }> {
  const data = await requestGuideJson<unknown>(
    config,
    `/v1/agent/sessions/${encodeURIComponent(sessionId)}/abort`,
    { method: 'POST', body: {}, timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session },
  );
  if (!isRecord(data)) throw invalid('停止结果');
  return { stopped: data.stopped === true, running: data.running === true };
}

export async function getAgentEvents(
  config: GuideGatewayConfig,
  sessionId: string,
  afterSeq: number,
  options: GuideRequestOptions = {},
): Promise<AgentEventsPage> {
  const data = await requestGuideJson<unknown>(
    config,
    `/v1/agent/sessions/${encodeURIComponent(sessionId)}/events?afterSeq=${Math.max(0, Math.floor(afterSeq))}`,
    { timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.graphJob },
  );
  if (!isRecord(data) || !Array.isArray(data.events)) throw invalid('会话事件');
  return {
    events: data.events.map(normalizeEvent),
    running: data.running === true,
    cursor: typeof data.cursor === 'number' ? data.cursor : afterSeq,
  };
}

export function runErrorMessage(error: unknown): string {
  if (isRecord(error) && typeof error.message === 'string') return error.message;
  return '处理失败，请重试';
}

export interface AgentFeedPayload {
  job?: GraphFeedJob;
  articleId?: string;
  routeCount?: number;
  duplicate?: boolean;
}

export type AgentEventData = AgentRoutePlan | null;

export interface ModelProviderModel {
  id: string;
  name: string;
  vision: boolean;
}

export interface ModelProviderPreset {
  id: string;
  name: string;
  group: string;
  baseUrl: string;
  websiteUrl: string;
  apiKeyUrl: string;
  models: ModelProviderModel[];
  defaultModel: string;
  note?: string;
}

export interface ModelConfigView {
  configured: boolean;
  provider: string | null;
  providerName: string | null;
  baseUrl: string | null;
  model: string | null;
  timeoutMs: number | null;
  hasApiKey: boolean;
}

export interface ModelConfigInput {
  provider: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
}

function normalizeProvider(value: unknown): ModelProviderPreset {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') {
    throw invalid('模型供应商');
  }
  const models = Array.isArray(value.models)
    ? value.models.filter(isRecord).map((model) => ({
        id: typeof model.id === 'string' ? model.id : '',
        name: typeof model.name === 'string' ? model.name : '',
        vision: model.vision === true,
      })).filter((model) => model.id && model.name)
    : [];
  return {
    id: value.id,
    name: value.name,
    group: typeof value.group === 'string' ? value.group : 'custom',
    baseUrl: typeof value.baseUrl === 'string' ? value.baseUrl : '',
    websiteUrl: typeof value.websiteUrl === 'string' ? value.websiteUrl : '',
    apiKeyUrl: typeof value.apiKeyUrl === 'string' ? value.apiKeyUrl : '',
    models,
    defaultModel: typeof value.defaultModel === 'string' ? value.defaultModel : models[0]?.id ?? '',
    ...(typeof value.note === 'string' && value.note ? { note: value.note } : {}),
  };
}

function normalizeModelConfig(value: unknown): ModelConfigView {
  if (!isRecord(value)) throw invalid('模型配置');
  return {
    configured: value.configured === true,
    provider: typeof value.provider === 'string' ? value.provider : null,
    providerName: typeof value.providerName === 'string' ? value.providerName : null,
    baseUrl: typeof value.baseUrl === 'string' ? value.baseUrl : null,
    model: typeof value.model === 'string' ? value.model : null,
    timeoutMs: typeof value.timeoutMs === 'number' ? value.timeoutMs : null,
    hasApiKey: value.hasApiKey === true,
  };
}

export async function listModelProviders(
  config: GuideGatewayConfig,
  options: GuideRequestOptions = {},
): Promise<ModelProviderPreset[]> {
  const data = await requestGuideJson<unknown>(config, '/v1/models/providers', {
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session,
  });
  if (!isRecord(data) || !Array.isArray(data.providers)) throw invalid('模型供应商列表');
  return data.providers.map(normalizeProvider);
}

export async function getModelConfig(
  config: GuideGatewayConfig,
  options: GuideRequestOptions = {},
): Promise<ModelConfigView> {
  const data = await requestGuideJson<unknown>(config, '/v1/models/config', {
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session,
  });
  if (!isRecord(data) || !('config' in data)) throw invalid('模型配置');
  return normalizeModelConfig(data.config);
}

export async function saveModelConfig(
  config: GuideGatewayConfig,
  input: ModelConfigInput,
  options: GuideRequestOptions = {},
): Promise<ModelConfigView> {
  const data = await requestGuideJson<unknown>(config, '/v1/models/config', {
    method: 'POST',
    body: input as unknown as Record<string, unknown>,
    timeoutMs: options.timeoutMs ?? GUIDE_REQUEST_TIMEOUTS.session,
  });
  if (!isRecord(data) || !('config' in data)) throw invalid('模型配置');
  return normalizeModelConfig(data.config);
}
