import { describe, expect, it, vi } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { GraphChatService, extractXhsLinks } from '../src/graph-chat.js';
import { GraphFeedService } from '../src/graph-feed.js';
import type { GraphFeedJob } from '../src/graph-feed.js';
import type { GuideService } from '../src/service.js';
import type { GuideConfig, XhsNote } from '../src/types.js';
import { catchGuideErrorAsync, makeNote } from './helpers.js';
import { createGraphFixture } from './graph-fixture.js';

function configFor(fixture: ReturnType<typeof createGraphFixture>, withLlm: boolean): GuideConfig {
  const base = loadConfig({
    XHS_GUIDE_DATA_DIR: fixture.dataDir,
    XHS_GUIDE_CONFIG_FILE: path.join(fixture.dataDir, 'missing-config.json'),
  });
  return {
    ...base,
    graphRepoRoot: fixture.repoRoot,
    llm: withLlm
      ? {
          baseUrl: 'https://llm.example.test/v1',
          apiKey: 'sk-test-fake-key-only',
          model: 'vision-test-model',
          timeoutMs: 5_000,
        }
      : null,
  };
}

function noteAndImage(noteId: string): { note: XhsNote; image: { path: string; bytes: Uint8Array; contentType: string } } {
  return {
    note: makeNote({
      noteId,
      title: '重庆两日路线',
      desc: '解放碑步行到洪崖洞。',
      author: { id: 'author-1', name: '测试作者', avatar: null },
      images: ['https://sns-webpic-qc.xhscdn.com/one.jpg'],
      url: `https://www.xiaohongshu.com/explore/${noteId}`,
    }),
    image: {
      path: `images/${noteId}-01.jpg`,
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
      contentType: 'image/jpeg',
    },
  };
}

function mockExtraction(): unknown {
  return {
    article: { city: '重庆' },
    images: [{ index: 1, label: '路线图', text: '解放碑步行到洪崖洞。' }],
    entities: [
      {
        id: 'spot:重庆:测试空区',
        type: 'spot',
        name: '测试空区',
        city: '重庆',
        district: null,
        kinds: ['landmark'],
        aliases: null,
      },
    ],
    hierarchy: [],
    routes: [
      {
        id: 'day1',
        day: 1,
        name: 'Day1 渝中步行',
        stops: [
          { ref: 'area:重庆:解放碑', order: 1, evidence: { image: 1, quote: '解放碑' } },
          {
            ref: 'spot:重庆:洪崖洞',
            order: 2,
            transit: { mode: 'walk', minutes: 10 },
            evidence: { image: 1, quote: '步行到洪崖洞' },
          },
        ],
        evidence: { image: 1, quote: '解放碑步行到洪崖洞' },
      },
    ],
    recommendations: [],
    relations: [],
    claims: [],
  };
}

describe('graph feed', () => {
  it('已入库的 noteId 直接返回 duplicate，不创建任务、不调用模型', async () => {
    const fixture = createGraphFixture();
    try {
      const template = JSON.parse(
        readFileSync(path.join(fixture.repoRoot, 'data', 'graph', 'articles', 'guide-a.json'), 'utf8'),
      ) as { article: Record<string, unknown> };
      template.article.id = 'known-note';
      template.article.noteId = 'known-note';
      writeFileSync(
        path.join(fixture.repoRoot, 'data', 'graph', 'articles', 'known-note.json'),
        JSON.stringify(template),
        'utf8',
      );
      const service = {
        resolveLink: vi.fn(async () => ({
          noteId: 'known-note',
          xsecToken: '',
          xsecSource: '',
          url: 'https://www.xiaohongshu.com/explore/known-note',
        })),
        downloadNoteImages: vi.fn(),
      } as unknown as Pick<GuideService, 'resolveLink' | 'downloadNoteImages'>;
      const feed = new GraphFeedService({ config: configFor(fixture, false), service, llm: null });
      await feed.init();
      const result = await feed.submit('https://www.xiaohongshu.com/explore/known-note');
      expect(result).toMatchObject({
        duplicate: true,
        articleId: 'known-note',
        routeCount: 3,
      });
      expect('job' in result).toBe(false);
      expect(service.downloadNoteImages).not.toHaveBeenCalled();
    } finally {
      fixture.cleanup();
    }
  });

  it('未配置模型时拒绝新任务，并提示手动配置 config.json', async () => {
    const fixture = createGraphFixture();
    try {
      const service = {
        resolveLink: vi.fn(async () => ({
          noteId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
          xsecToken: '',
          xsecSource: '',
          url: 'https://www.xiaohongshu.com/explore/bbbbbbbbbbbbbbbbbbbbbbbb',
        })),
        downloadNoteImages: vi.fn(),
      } as unknown as Pick<GuideService, 'resolveLink' | 'downloadNoteImages'>;
      const feed = new GraphFeedService({ config: configFor(fixture, false), service, llm: null });
      await feed.init();
      const error = await catchGuideErrorAsync(() =>
        feed.submit('https://www.xiaohongshu.com/explore/bbbbbbbbbbbbbbbbbbbbbbbb'),
      );
      expect(error.code).toBe('LLM_NOT_CONFIGURED');
      expect(error.message).toContain('模型');
      expect(error.message).not.toContain('sk-test');
    } finally {
      fixture.cleanup();
    }
  });

  it('模型抽取成功后通过 ingest 入库并重建快照', async () => {
    const fixture = createGraphFixture();
    try {
      const noteId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
      const { note, image } = noteAndImage(noteId);
      const service = {
        resolveLink: vi.fn(async () => ({
          noteId,
          xsecToken: '',
          xsecSource: '',
          url: note.url,
        })),
        downloadNoteImages: vi.fn(async () => ({ note, images: [image] })),
      } as unknown as Pick<GuideService, 'resolveLink' | 'downloadNoteImages'>;
      const completeJson = vi.fn(async () => mockExtraction());
      const feed = new GraphFeedService({
        config: configFor(fixture, true),
        service,
        llm: { completeJson },
        now: () => Date.parse('2026-12-31T08:00:00.000Z'),
      });
      await feed.init();
      const submitted = await feed.submit(note.url);
      expect(submitted.duplicate).toBe(false);
      if (submitted.duplicate) throw new Error('预期创建新任务');
      await feed.idle();
      const job = await feed.getJob(submitted.job.id);
      expect(job.status).toBe('done');
      expect(job.articleId).toBe(noteId);
      expect(job.routeCount).toBe(1);
      expect(job.error).toBeNull();
      expect(completeJson).toHaveBeenCalledTimes(1);
      const prompt = String((completeJson.mock.calls[0] as unknown[] | undefined)?.[0] ?? '');
      expect(prompt).toContain('逐张图片');
      expect(prompt).toContain('仅');
      const images = (completeJson.mock.calls[0] as unknown[] | undefined)?.[1] as unknown[];
      expect(images).toHaveLength(1);
      const article = fixture.readArticle(noteId);
      expect(article?.article).toMatchObject({
        id: noteId,
        noteId,
        sourceType: 'user_link',
        title: '重庆两日路线',
        author: '测试作者',
        city: '重庆',
      });
      expect((article?.images as Array<{ text?: string }>)[0]?.text).toContain('解放碑');
      const snapshot = JSON.parse(
        readFileSync(path.join(fixture.repoRoot, 'apps', 'mobile', 'src', 'data', 'graph-snapshot.json'), 'utf8'),
      ) as { routes: Record<string, Array<{ articleId: string }>> };
      expect(snapshot.routes['重庆']?.some((route) => route.articleId === noteId)).toBe(true);
    } finally {
      fixture.cleanup();
    }
  }, 40_000);

  it('模型错误信息进入任务前会脱敏，不泄漏模型密钥', async () => {
    const fixture = createGraphFixture();
    try {
      const noteId = 'cccccccccccccccccccccccc';
      const { note, image } = noteAndImage(noteId);
      const service = {
        resolveLink: vi.fn(async () => ({
          noteId,
          xsecToken: '',
          xsecSource: '',
          url: note.url,
        })),
        downloadNoteImages: vi.fn(async () => ({ note, images: [image] })),
      } as unknown as Pick<GuideService, 'resolveLink' | 'downloadNoteImages'>;
      const feed = new GraphFeedService({
        config: configFor(fixture, true),
        service,
        llm: {
          completeJson: vi.fn(async () => {
            throw new Error('upstream echoed sk-test-fake-key-only');
          }),
        },
      });
      await feed.init();
      const submitted = await feed.submit(note.url);
      if (submitted.duplicate) throw new Error('预期创建新任务');
      await feed.idle();
      const job = await feed.getJob(submitted.job.id);
      expect(job.status).toBe('failed');
      expect(job.error?.message).not.toContain('sk-test-fake-key-only');
      expect(job.error?.message).toContain('[redacted]');
    } finally {
      fixture.cleanup();
    }
  });

  it('图库校验失败后带着错误反馈自动修正一轮', async () => {
    const fixture = createGraphFixture();
    try {
      const noteId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
      const { note, image } = noteAndImage(noteId);
      const service = {
        resolveLink: vi.fn(async () => ({
          noteId,
          xsecToken: '',
          xsecSource: '',
          url: note.url,
        })),
        downloadNoteImages: vi.fn(async () => ({ note, images: [image] })),
      } as unknown as Pick<GuideService, 'resolveLink' | 'downloadNoteImages'>;
      const broken = mockExtraction() as { claims: unknown[] };
      broken.claims = [
        { ref: 'spot:重庆:不存在', field: 'tip', value: '这条引用不存在的实体' },
      ];
      let calls = 0;
      const completeJson = vi.fn(async () => {
        calls += 1;
        return calls === 1 ? broken : mockExtraction();
      });
      const feed = new GraphFeedService({
        config: configFor(fixture, true),
        service,
        llm: { completeJson },
        now: () => Date.parse('2026-12-31T08:00:00.000Z'),
      });
      await feed.init();
      const submitted = await feed.submit(note.url);
      if (submitted.duplicate) throw new Error('预期创建新任务');
      await feed.idle();
      const job = await feed.getJob(submitted.job.id);
      expect(job.status).toBe('done');
      expect(job.routeCount).toBe(1);
      expect(completeJson).toHaveBeenCalledTimes(2);
      const secondPrompt = String((completeJson.mock.calls[1] as unknown[] | undefined)?.[0] ?? '');
      expect(secondPrompt).toContain('上次输出未通过校验');
      expect(secondPrompt).toContain('spot:重庆:不存在');
    } finally {
      fixture.cleanup();
    }
  }, 40_000);
});

function feedStub(): Pick<GraphFeedService, 'submit'> {
  const job: GraphFeedJob = {
    id: 'a'.repeat(32),
    status: 'queued',
    url: 'https://xhslink.com/o/test',
    noteId: null,
    articleId: null,
    title: null,
    routeCount: null,
    duplicate: false,
    error: null,
    createdAt: '2026-12-31T00:00:00.000Z',
    updatedAt: '2026-12-31T00:00:00.000Z',
  };
  return {
    submit: vi.fn(async () => ({ duplicate: false as const, job })),
  };
}

describe('graph chat', () => {
  it('从分享文案与无协议短链中识别小红书链接', () => {
    expect(extractXhsLinks('复制打开小红书 https://xhslink.com/o/abc123，看这篇')).toEqual([
      'https://xhslink.com/o/abc123',
    ]);
    expect(extractXhsLinks('看 xhslink.com/o/def456 这篇')).toEqual(['https://xhslink.com/o/def456']);
    expect(extractXhsLinks('普通问题：重庆三天怎么走')).toEqual([]);
    expect(extractXhsLinks('https://example.com/xhslink.com/o/fake')).toEqual([]);
  });

  it('消息里的链接自动走投喂，不进入路线规划', async () => {
    const fixture = createGraphFixture();
    try {
      const feed = feedStub();
      const chat = new GraphChatService({
        config: configFor(fixture, false),
        feed,
        loadModules: async () => {
          throw new Error('有链接时不应该加载图库规划器');
        },
      });
      const result = await chat.chat('看看这篇 https://xhslink.com/o/abc123 攻略');
      expect(result.type).toBe('feed');
      if (result.type !== 'feed') throw new Error('预期投喂结果');
      expect(result.duplicate).toBe(false);
      expect(feed.submit).toHaveBeenCalledWith('https://xhslink.com/o/abc123');
    } finally {
      fixture.cleanup();
    }
  });

  it('一次粘贴多篇链接时返回可读错误', async () => {
    const fixture = createGraphFixture();
    try {
      const chat = new GraphChatService({ config: configFor(fixture, false), feed: feedStub() });
      const error = await catchGuideErrorAsync(() =>
        chat.chat('https://xhslink.com/o/one 和 https://xhslink.com/o/two'),
      );
      expect(error.code).toBe('BAD_REQUEST');
      expect(error.message).toContain('一次请只投喂一篇');
    } finally {
      fixture.cleanup();
    }
  });

  it('自然语言路线咨询由图库规划器返回按天路线，不需要模型', async () => {
    const fixture = createGraphFixture();
    try {
      const chat = new GraphChatService({ config: configFor(fixture, false), feed: feedStub() });
      const result = await chat.chat('重庆3天，少走路，想吃火锅，住解放碑');
      expect(result.type).toBe('route-plan');
      if (result.type !== 'route-plan') throw new Error('预期路线方案');
      expect(result.spec.city).toBe('重庆');
      expect(result.spec.days).toBe(3);
      expect(result.plan.dayList).toHaveLength(3);
      expect(result.plan.dayList.every((day) => Boolean(day.routeId))).toBe(true);
      expect(result.answer).toContain('Day1');
      expect(Array.isArray(result.iterations)).toBe(true);
    } finally {
      fixture.cleanup();
    }
  });

  it('城市没有入库路线时明确提示先投喂，而不是错误返回重庆', async () => {
    const fixture = createGraphFixture();
    try {
      const chat = new GraphChatService({ config: configFor(fixture, false), feed: feedStub() });
      const result = await chat.chat('成都3天怎么玩');
      expect(result.type).toBe('text');
      if (result.type === 'text') {
        expect(result.answer).toContain('成都');
        expect(result.answer).toContain('投喂');
      }
    } finally {
      fixture.cleanup();
    }
  });
});
