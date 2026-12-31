import { describe, expect, it, vi } from 'vitest';
import { LocalAgentError } from '../src/local-agent/errors';
import { LocalGraphFeedService, buildFeedPrompt } from '../src/local-agent/feed';
import type { LocalGraphFeedPort } from '../src/local-agent/feed';
import type { LlmChatClient, LlmChatMessage, LlmChatOptions, LlmChatResult, LlmToolDefinition } from '../src/local-agent/llm';
import { loadSkillRegistry } from '../src/local-agent/skills';
import { createLocalAgentTools } from '../src/local-agent/tools';
import type { XhsToolService } from '../src/local-agent/xhs/service';
import { parseXhsNoteUrl } from '../src/local-agent/xhs/service';
import type { XhsNote } from '../src/local-agent/xhs/types';
import type { LocalLlmConfig } from '../src/local-agent/model-config';
import {
  collectGraphContext,
  validateLocalGraphDraft,
} from '../src/services/graph-local';
import type {
  GraphBaseIndex,
  LocalArticleRecord,
  LocalGraphDraft,
  LocalGraphLookup,
} from '../src/services/graph-local';

const noteId = '000000000000000000000099';
const modelConfig: LocalLlmConfig = {
  provider: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  apiKey: 'sk-feed-test-key',
  model: 'deepseek-flash',
  timeoutMs: 120_000,
};

const baseIndex: GraphBaseIndex = {
  articles: [],
  entities: [
    { id: 'city:重庆', type: 'city', name: '重庆', city: null, district: null, kinds: [], aliases: [] },
    { id: 'spot:重庆:洪崖洞', type: 'spot', name: '洪崖洞', city: '重庆', district: null, kinds: ['night_view'], aliases: [] },
  ],
  hierarchy: [{ child: 'spot:重庆:洪崖洞', parent: 'city:重庆' }],
  claims: [{ ref: 'spot:重庆:洪崖洞', value: '夜景' }],
};

function sampleNote(): XhsNote {
  return {
    noteId,
    title: '重庆夜景散步',
    desc: '从洪崖洞沿江边走，夜景很好看。',
    author: { id: null, name: '山城走读', avatar: null },
    stats: { liked: 100, collected: 20, commented: 3, shared: 0 },
    cover: null,
    images: [
      'https://sns-webpic-qc.xhscdn.com/1.jpg',
      'https://sns-webpic-qc.xhscdn.com/2.jpg',
    ],
    tags: ['重庆'],
    publishedAt: null,
    noteType: 'normal',
    xsecToken: 'token-1',
    xsecSource: 'pc_search',
    url: `https://www.xiaohongshu.com/explore/${noteId}?xsec_token=token-1`,
    source: 'api',
  };
}

function fakeXhs(note = sampleNote()) {
  const search = vi.fn(async () => ({
    keyword: '重庆',
    sort: 'general' as const,
    page: 1,
    pageSize: 6,
    hasMore: false,
    notes: [],
  }));
  const readNote = vi.fn(
    async (_args: {
      url?: string;
      noteId?: string;
      xsecToken?: string;
      xsecSource?: string;
    }) => note,
  );
  return {
    search,
    readNote,
    service: { search, readNote } as unknown as XhsToolService,
  };
}

function fakeModel(outputs: string[]) {
  let index = 0;
  const chat = vi.fn(
    async (
      _messages: LlmChatMessage[],
      _tools?: LlmToolDefinition[],
      _options?: LlmChatOptions,
    ): Promise<LlmChatResult> => {
      const content = outputs[Math.min(index, outputs.length - 1)]!;
      index += 1;
      return { content, toolCalls: [], finishReason: 'stop' };
    },
  );
  const client: LlmChatClient = { chat };
  return { client, chat, config: modelConfig };
}

function makeGraph() {
  let records: LocalArticleRecord[] = [];
  const findExistingNote = vi.fn((id: string): LocalGraphLookup | null => {
    const record = records.find((item) => item.draft.article.noteId === id);
    if (!record) return null;
    return {
      articleId: record.draft.article.id,
      title: record.draft.article.title,
      routeCount: record.draft.routes.length,
      source: 'local',
    };
  });
  const commit = vi.fn((draft: LocalGraphDraft) => {
    const normalized = validateLocalGraphDraft(draft, {
      baseIndex,
      localArticles: records,
    });
    records = [
      ...records,
      { draft: normalized, addedAt: '2027-01-01T03:00:00.000Z' },
    ];
    return {
      ok: true as const,
      duplicate: false,
      articleId: normalized.article.id,
      routeCount: normalized.routes.length,
      generatedAt: '2027-01-01T03:00:00.000Z',
      stats: { routes: records.length },
    };
  });
  const graph: LocalGraphFeedPort = {
    context: () => collectGraphContext(baseIndex, records),
    findExistingNote,
    commit,
  };
  return { graph, findExistingNote, commit, records: () => records };
}

function validOutput() {
  return {
    article: { city: '重庆' },
    images: [{ index: 1, label: '夜景路线', text: '洪崖洞夜景' }],
    entities: [],
    hierarchy: [],
    routes: [
      {
        id: 'day1',
        day: 1,
        name: '洪崖洞夜游',
        stops: [{ ref: 'spot:重庆:洪崖洞', order: 1 }],
      },
    ],
    recommendations: [],
    relations: [],
    claims: [{ ref: 'spot:重庆:洪崖洞', field: 'tip', value: '夜景' }],
  };
}

function ocrOutput() {
  return {
    images: [
      { index: 1, label: '夜景路线', text: '洪崖洞夜景' },
      { index: 2, label: '沿江地图', text: '沿江步行路线' },
    ],
  };
}

describe('本地投喂提示词与图片', () => {
  it('提示词包含已有实体、正文和图片序号', () => {
    const note = sampleNote();
    const prompt = buildFeedPrompt(
      note,
      collectGraphContext(baseIndex, []),
      [1, 3],
    );
    expect(prompt).toContain('spot:重庆:洪崖洞');
    expect(prompt).toContain('重庆夜景散步');
    expect(prompt).toContain('图片序号=3');
  });

  it('接受完整链接并解析 noteId 与 xsec 参数', () => {
    expect(parseXhsNoteUrl(sampleNote().url)).toEqual({
      noteId,
      xsecToken: 'token-1',
      xsecSource: '',
    });
  });
});

describe('LocalGraphFeedService', () => {
  it('读取笔记、视觉抽取、校验并写入本地图库，返回 done 任务', async () => {
    const xhs = fakeXhs();
    const graph = makeGraph();
    const model = fakeModel([JSON.stringify(ocrOutput()), JSON.stringify(validOutput())]);
    const fetcher = {
      fetch: vi.fn(async (url: string) => `data:image/jpeg;base64,${url.endsWith('1.jpg') ? 'AAAA' : 'BBBB'}`),
    };
    const service = new LocalGraphFeedService({
      xhs: xhs.service,
      graph: graph.graph,
      getModel: () => ({ client: model.client, config: model.config }),
      imageFetcher: fetcher,
      now: () => Date.parse('2027-01-01T03:00:00.000Z'),
    });
    const result = await service.feed({ url: sampleNote().url }, undefined);
    expect(result.duplicate).toBe(false);
    expect(result.job).toMatchObject({
      status: 'done',
      noteId,
      title: '重庆夜景散步',
      routeCount: 1,
      duplicate: false,
      error: null,
    });
    expect(result.summary).toContain('写入本地图库');
    expect(graph.records()).toHaveLength(1);
    expect(fetcher.fetch).toHaveBeenCalledTimes(2);
    expect(model.chat).toHaveBeenCalledTimes(2);
    const ocrMessages = model.chat.mock.calls[0]![0];
    expect(ocrMessages[1]!.images).toHaveLength(2);
    expect(ocrMessages[1]!.content).toContain('图片文字读取');
    const finalMessages = model.chat.mock.calls[1]![0];
    expect(finalMessages[1]!.images).toBeUndefined();
    expect(finalMessages[1]!.content).toContain('spot:重庆:洪崖洞');
    expect(finalMessages[1]!.content).toContain('洪崖洞夜景');
    const draft = model.chat.mock.calls.length > 0 ? graph.records()[0]!.draft : null;
    expect(draft?.images).toEqual(
      expect.arrayContaining([
        { index: 1, label: '夜景路线', text: '洪崖洞夜景' },
        { index: 2, label: '沿江地图', text: '沿江步行路线' },
      ]),
    );
  });

  it('已入库笔记短路：不读小红书、不调用模型', async () => {
    const xhs = fakeXhs();
    const graph = makeGraph();
    graph.findExistingNote.mockReturnValueOnce({
      articleId: 'a1',
      title: '已有路线',
      routeCount: 2,
      source: 'base',
    });
    const model = fakeModel([JSON.stringify(ocrOutput()), JSON.stringify(validOutput())]);
    const service = new LocalGraphFeedService({
      xhs: xhs.service,
      graph: graph.graph,
      getModel: () => ({ client: model.client, config: model.config }),
      imageFetcher: { fetch: vi.fn() },
    });
    const result = await service.feed({ noteId });
    expect(result.duplicate).toBe(true);
    expect(result.job).toMatchObject({ status: 'done', duplicate: true, routeCount: 2 });
    expect(xhs.readNote).not.toHaveBeenCalled();
    expect(model.chat).not.toHaveBeenCalled();
    expect(graph.commit).not.toHaveBeenCalled();
  });

  it('超过 4 张图时按轮读取图片文字，最后做纯文本抽取', async () => {
    const note = sampleNote();
    note.images = Array.from(
      { length: 6 },
      (_, index) => `https://sns-webpic-qc.xhscdn.com/${index + 1}.jpg`,
    );
    const xhs = fakeXhs(note);
    const graph = makeGraph();
    const batchOutput = (start: number, end: number) => ({
      images: Array.from({ length: end - start + 1 }, (_, offset) => ({
        index: start + offset,
        label: `图${start + offset}`,
        text: `文字${start + offset}`,
      })),
    });
    const model = fakeModel([
      JSON.stringify(batchOutput(1, 4)),
      JSON.stringify(batchOutput(5, 6)),
      JSON.stringify(validOutput()),
    ]);
    const service = new LocalGraphFeedService({
      xhs: xhs.service,
      graph: graph.graph,
      getModel: () => ({ client: model.client, config: model.config }),
      imageFetcher: { fetch: async () => 'data:image/jpeg;base64,AAAA' },
    });
    const result = await service.feed({ noteId });
    expect(result.routeCount).toBe(1);
    expect(model.chat).toHaveBeenCalledTimes(3);
    expect(model.chat.mock.calls[0]![0][1]!.images).toHaveLength(4);
    expect(model.chat.mock.calls[1]![0][1]!.images).toHaveLength(2);
    expect(model.chat.mock.calls[2]![0][1]!.images).toBeUndefined();
    const draft = graph.records()[0]!.draft;
    expect(draft.images.map((image) => image.index)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(draft.images[5]).toMatchObject({ index: 6, label: '图6', text: '文字6' });
  });

  it('xhslink 短链先本地解析，再把 xsec 参数交给笔记读取', async () => {
    const xhs = fakeXhs();
    const graph = makeGraph();
    const model = fakeModel([JSON.stringify(ocrOutput()), JSON.stringify(validOutput())]);
    const resolveLink = vi.fn(async () => ({
      noteId,
      xsecToken: 'tok=',
      xsecSource: 'app_share',
      url: `https://www.xiaohongshu.com/explore/${noteId}?xsec_token=tok%3D&xsec_source=app_share`,
    }));
    const service = new LocalGraphFeedService({
      xhs: xhs.service,
      graph: graph.graph,
      getModel: () => ({ client: model.client, config: model.config }),
      imageFetcher: { fetch: async () => 'data:image/jpeg;base64,AAAA' },
      resolveLink,
    });
    const result = await service.feed({ url: 'https://xhslink.com/o/4DbLposiHdZ' });
    expect(result.duplicate).toBe(false);
    expect(resolveLink).toHaveBeenCalledWith('https://xhslink.com/o/4DbLposiHdZ', undefined);
    expect(xhs.readNote.mock.calls[0]![0]).toMatchObject({
      noteId,
      xsecToken: 'tok=',
      xsecSource: 'app_share',
      url: `https://www.xiaohongshu.com/explore/${noteId}?xsec_token=tok%3D&xsec_source=app_share`,
    });
    expect(graph.records()).toHaveLength(1);
  });

  it('首次抽取引用不存在实体时带错误反馈修复一轮', async () => {
    const xhs = fakeXhs();
    const graph = makeGraph();
    const invalid = validOutput();
    invalid.routes[0]!.stops[0]!.ref = 'spot:重庆:不存在';
    const model = fakeModel([
      JSON.stringify(ocrOutput()),
      JSON.stringify(invalid),
      JSON.stringify(validOutput()),
    ]);
    const service = new LocalGraphFeedService({
      xhs: xhs.service,
      graph: graph.graph,
      getModel: () => ({ client: model.client, config: model.config }),
      imageFetcher: {
        fetch: async () => 'data:image/jpeg;base64,AAAA',
      },
      sleep: async () => undefined,
    });
    const result = await service.feed({ noteId });
    expect(result.routeCount).toBe(1);
    expect(model.chat).toHaveBeenCalledTimes(3);
    const secondPrompt = model.chat.mock.calls[2]![0][1]!.content;
    expect(secondPrompt).toContain('上次输出未通过校验');
    expect(graph.commit).toHaveBeenCalledTimes(2);
  });

  it('未配置模型时给出可读错误；未登录/风控错误原样上抛', async () => {
    const xhs = fakeXhs();
    const graph = makeGraph();
    const noModel = new LocalGraphFeedService({
      xhs: xhs.service,
      graph: graph.graph,
      getModel: () => null,
    });
    await expect(noModel.feed({ noteId })).rejects.toMatchObject({
      code: 'LLM_NOT_CONFIGURED',
    });
    expect(xhs.readNote).not.toHaveBeenCalled();

    xhs.readNote.mockRejectedValueOnce(
      new LocalAgentError('RISK_CONTROL', '小红书触发了人机校验'),
    );
    const withModel = new LocalGraphFeedService({
      xhs: xhs.service,
      graph: graph.graph,
      getModel: () => ({ client: fakeModel(['{}']).client, config: modelConfig }),
    });
    await expect(withModel.feed({ noteId })).rejects.toMatchObject({
      code: 'RISK_CONTROL',
    });
  });

  it('未知异常会带出阶段信息，便于真机定位', async () => {
    const xhs = fakeXhs();
    xhs.readNote.mockRejectedValueOnce(new Error('parse failed'));
    const graph = makeGraph();
    const model = fakeModel([JSON.stringify(ocrOutput()), JSON.stringify(validOutput())]);
    const service = new LocalGraphFeedService({
      xhs: xhs.service,
      graph: graph.graph,
      getModel: () => ({ client: model.client, config: model.config }),
    });
    await expect(service.feed({ noteId })).rejects.toMatchObject({
      code: 'UPSTREAM',
      message: expect.stringContaining('读取笔记'),
    });
  });

  it('工具成功时把 done 任务放进 data，供助手展示路线库已更新卡片', async () => {
    const xhs = fakeXhs();
    const graph = makeGraph();
    const model = fakeModel([JSON.stringify(ocrOutput()), JSON.stringify(validOutput())]);
    const service = new LocalGraphFeedService({
      xhs: xhs.service,
      graph: graph.graph,
      getModel: () => ({ client: model.client, config: model.config }),
      imageFetcher: { fetch: async () => 'data:image/jpeg;base64,AAAA' },
    });
    const tools = createLocalAgentTools(loadSkillRegistry(), xhs.service, service);
    const result = await tools.find((tool) => tool.name === 'feed_xhs_note')!.execute({
      url: sampleNote().url,
    });
    expect(result.ok).toBe(true);
    expect(result.summary).toContain('写入本地图库');
    expect((result.data as { job: { status: string } }).job.status).toBe('done');
  });
});
