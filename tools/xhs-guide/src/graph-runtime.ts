import { AgentService } from './agent-runtime.js';
import { GraphChatService } from './graph-chat.js';
import { GraphFeedService } from './graph-feed.js';
import type { LlmClient } from './llm.js';
import type { LlmRuntime } from './llm-runtime.js';
import type { GuideService } from './service.js';
import type { GuideConfig } from './types.js';

export interface GraphAgentRuntime {
  feed: GraphFeedService;
  chat: GraphChatService;
  agent: AgentService;
}

export async function createGraphAgentRuntime(options: {
  config: GuideConfig;
  service: Pick<GuideService, 'resolveLink' | 'downloadNoteImages'> &
    Partial<Pick<GuideService, 'search' | 'getNote'>>;
  llm: LlmClient | LlmRuntime | null;
  cookieFor?: (userId?: string) => Promise<string | null>;
  now?: () => number;
}): Promise<GraphAgentRuntime> {
  const feed = new GraphFeedService({
    config: options.config,
    service: options.service,
    llm: options.llm,
    ...(options.now ? { now: options.now } : {}),
  });
  await feed.init();
  const chat = new GraphChatService({ config: options.config, feed });
  const search = options.service.search;
  const getNote = options.service.getNote;
  const xhs =
    search && getNote
      ? {
          search: (
            keyword: string,
            sort: Parameters<typeof search>[1],
            page: number,
            pageSize: number,
            cookie: string | null,
          ) => search.call(options.service, keyword, sort, page, pageSize, cookie),
          getNote: (ref: Parameters<typeof getNote>[0], cookie: string | null) =>
            getNote.call(options.service, ref, cookie),
          cookieFor: options.cookieFor ?? (async () => null),
        }
      : undefined;
  const agent = new AgentService({
    config: options.config,
    feed,
    chat,
    llm: options.llm,
    ...(xhs ? { xhs } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  await agent.init();
  return { feed, chat, agent };
}
