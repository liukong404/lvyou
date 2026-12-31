import { isLocalAgentError } from './errors';
import { LocalOpenAiClient } from './llm';
import type { LlmChatClient } from './llm';
import { LocalModelConfigService } from './model-config';
import type { ModelConfigInput, ModelConfigView } from './model-config';
import { MODEL_PROVIDERS } from './providers';
import type { ModelProviderPreset } from './providers';
import { LocalAgentRuntime } from './runtime';
import { LocalAgentSessionStore } from './sessions';
import type { AgentImageAttachment } from './sessions';
import { loadSkillRegistry } from './skills';
import { UniKeyValueStorage } from './storage';
import type { KeyValueStorage } from './storage';
import { createLocalAgentTools } from './tools';
import { LocalXhsService } from './xhs/service';
import type { LocalXhsSessionStatus } from './xhs/service';
import { LocalGraphFeedService } from './feed';
import type { LocalGraphFeedPort } from './feed';
import {
  commitLocalGraphDraft,
  findExistingGraphArticle,
  getLocalGraphContext,
} from '../services/graph-search';

export type { AgentEvent, AgentSessionMeta } from './sessions';
export type { AgentImageAttachment } from './sessions';
export type { AgentSessionView as AgentSessionDetail } from './runtime';
export type { ModelConfigInput, ModelConfigView } from './model-config';
export type { ModelProviderPreset } from './providers';
export type { ProviderModelOption as ModelProviderModel } from './providers';
export type { LocalAgentHealth } from './health';
export type { LocalAgentErrorPayload } from './errors';
export type { LocalXhsSessionStatus } from './xhs/service';
export { isLocalAgentError } from './errors';
import type { LocalAgentHealth } from './health';

export interface LocalAgentRuntimeBundle {
  runtime: LocalAgentRuntime;
  store: LocalAgentSessionStore;
  models: LocalModelConfigService;
  xhs: LocalXhsService;
}

let bundle: LocalAgentRuntimeBundle | null = null;
let initPromise: Promise<LocalAgentRuntime> | null = null;

function createBundle(storage: KeyValueStorage = new UniKeyValueStorage()): LocalAgentRuntimeBundle {
  const store = new LocalAgentSessionStore(storage);
  const models = new LocalModelConfigService(storage);
  const skills = loadSkillRegistry();
  const xhs = new LocalXhsService();
  const getModel = () => {
    const config = models.getConfig();
    if (!config) return null;
    const client: LlmChatClient = new LocalOpenAiClient(config);
    return { client, config };
  };
  const graph: LocalGraphFeedPort = {
    context: getLocalGraphContext,
    findExistingNote: findExistingGraphArticle,
    commit: commitLocalGraphDraft,
  };
  const feed = new LocalGraphFeedService({ xhs, graph, getModel });
  const runtime = new LocalAgentRuntime({
    store,
    skills,
    tools: createLocalAgentTools(skills, xhs, feed),
    getModel,
  });
  return { runtime, store, models, xhs };
}

export function getLocalAgentRuntimeBundle(): LocalAgentRuntimeBundle {
  bundle ??= createBundle();
  return bundle;
}

async function ready(): Promise<LocalAgentRuntime> {
  const runtime = getLocalAgentRuntimeBundle().runtime;
  if (!initPromise) {
    initPromise = runtime.init().then(
      () => runtime,
      (error) => {
        initPromise = null;
        throw error;
      },
    );
  }
  return initPromise;
}

export async function getLocalAgentHealth(): Promise<LocalAgentHealth> {
  await ready();
  const view = getLocalAgentRuntimeBundle().models.describe();
  return {
    ok: true,
    llmConfigured: view.configured,
    llmModel: view.model,
    provider: view.provider,
  };
}

export async function listAgentSessions() {
  return (await ready()).listSessions();
}

export async function createAgentSession(title?: string) {
  return (await ready()).createSession(title);
}

export async function getAgentSession(sessionId: string) {
  return (await ready()).getSession(sessionId);
}

export async function renameAgentSession(sessionId: string, title: string) {
  return (await ready()).renameSession(sessionId, title);
}

export async function deleteAgentSession(sessionId: string): Promise<void> {
  await (await ready()).deleteSession(sessionId);
}

export async function forkAgentSession(sessionId: string) {
  return (await ready()).forkSession(sessionId);
}

export async function sendAgentMessage(
  sessionId: string,
  text: string,
  images?: AgentImageAttachment[],
) {
  return (await ready()).sendMessage(sessionId, text, images);
}

export async function continueAgentRun(sessionId: string) {
  return (await ready()).continueSession(sessionId);
}

export async function retryAgentRun(sessionId: string) {
  return (await ready()).retrySession(sessionId);
}

export async function abortAgentRun(
  sessionId: string,
): Promise<{ stopped: boolean; running: boolean }> {
  const runtime = await ready();
  const stopped = runtime.abort(sessionId);
  return { stopped, running: stopped };
}

export async function getAgentEvents(sessionId: string, afterSeq: number) {
  return (await ready()).readEvents(sessionId, afterSeq);
}

export async function listModelProviders(): Promise<ModelProviderPreset[]> {
  return MODEL_PROVIDERS.map((provider) => ({
    ...provider,
    models: provider.models.map((model) => ({ ...model })),
  }));
}

export async function getModelConfig(): Promise<ModelConfigView> {
  await ready();
  return getLocalAgentRuntimeBundle().models.describe();
}

export async function saveModelConfig(input: ModelConfigInput): Promise<ModelConfigView> {
  await ready();
  return getLocalAgentRuntimeBundle().models.save(input);
}

export async function getLocalXhsSessionStatus(): Promise<LocalXhsSessionStatus> {
  await ready();
  return getLocalAgentRuntimeBundle().xhs.getStatus();
}

export async function verifyLocalXhsSession(): Promise<{ ok: true }> {
  await ready();
  return getLocalAgentRuntimeBundle().xhs.verify();
}

export async function logoutLocalXhsSession(): Promise<void> {
  await ready();
  getLocalAgentRuntimeBundle().xhs.logout();
}

export function runErrorMessage(error: unknown): string {
  if (isLocalAgentError(error)) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message) return message;
  }
  return '处理失败，请重试';
}
