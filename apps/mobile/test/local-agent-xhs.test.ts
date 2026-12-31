import { describe, expect, it, vi } from 'vitest';
import { LocalAgentError } from '../src/local-agent/errors';
import { LocalXhsClient } from '../src/local-agent/xhs/client';
import type { XhsSigner } from '../src/local-agent/xhs/signer';
import { LocalXhsSigner } from '../src/local-agent/xhs/signer';
import { LocalXhsService } from '../src/local-agent/xhs/service';
import type { XhsTransport, XhsHttpRequest } from '../src/local-agent/xhs/transport';
import type { XhsNote } from '../src/local-agent/xhs/types';
import { loadSkillRegistry } from '../src/local-agent/skills';
import { createLocalAgentTools } from '../src/local-agent/tools';

const cookie = 'a1=test-a1-value; web_session=test-web-session';
const noteId = '000000000000000000000001';

function fakeSigner(): XhsSigner & { sign: ReturnType<typeof vi.fn> } {
  return {
    sign: vi.fn(async () => ({
      xs: 'XYS_test',
      xt: '1234567890123',
      xsCommon: 'XS_COMMON_TEST',
      b3TraceId: 'b3-test',
      xrayTraceId: 'xray-test',
    })),
  };
}

function jsonTransport(
  body: unknown,
  statusCode = 200,
): XhsTransport & { requests: XhsHttpRequest[] } {
  const requests: XhsHttpRequest[] = [];
  return {
    requests,
    async request(request) {
      requests.push(request);
      return {
        statusCode,
        data: typeof body === 'string' ? body : JSON.stringify(body),
      };
    },
  };
}

function searchNotes(count: number): unknown[] {
  return Array.from({ length: count }, (_, index) => ({
    model_type: 'note',
    id: (index + 1).toString(16).padStart(24, '0'),
    xsec_token: `token-${index + 1}`,
    note_card: {
      title: `笔记 ${index + 1}`,
      user: { nickname: `作者 ${index + 1}` },
      interact_info: { liked_count: '1.2万', collected_count: '88' },
      image_list: [{ url_default: `https://example.com/${index + 1}.jpg` }],
    },
  }));
}

function makeClient(
  transport: XhsTransport,
  getCookie: () => string | null = () => cookie,
) {
  return new LocalXhsClient({
    getCookie,
    signer: fakeSigner(),
    transport,
    minIntervalMs: 0,
    cacheTtlMs: 0,
    timeoutMs: 1000,
    now: () => 0,
    sleep: async () => undefined,
  });
}

describe('小红书本地签名', () => {
  it('纯 JS 算法生成 x-s、x-t 与 x-s-common', async () => {
    const originalBtoa = globalThis.btoa;
    vi.stubGlobal('btoa', undefined);
    try {
      const result = await new LocalXhsSigner().sign({
        api: '/api/sns/web/v1/feed',
        data: {
          source_note_id: noteId,
          image_formats: ['jpg', 'webp'],
          xsec_source: 'pc_search',
          xsec_token: 'token',
        },
        a1: '1908d1a0b6eb13b5egsm8ggm97q17yfuv92n4l0g850000266761',
        method: 'POST',
      });
      expect(result.xs.startsWith('XYS_')).toBe(true);
      expect(result.xs.length).toBeGreaterThan(150);
      expect(result.xt).toMatch(/^\d{13}$/);
      expect(result.xsCommon.length).toBeGreaterThan(100);
      expect(typeof globalThis.btoa).toBe('function');
    } finally {
      vi.stubGlobal('btoa', originalBtoa);
    }
  });
});

describe('LocalXhsClient', () => {
  it('搜索固定请求上游 20 条，再按页面大小切片，并携带签名头', async () => {
    const transport = jsonTransport({
      success: true,
      data: { has_more: true, items: searchNotes(20) },
    });
    const client = makeClient(transport);
    const result = await client.search('重庆 火锅', 'latest', 1, 6);

    expect(transport.requests).toHaveLength(1);
    const sent = JSON.parse(transport.requests[0]!.body) as {
      page: number;
      page_size: number;
      sort: string;
    };
    expect(sent.page).toBe(1);
    expect(sent.page_size).toBe(20);
    expect(sent.sort).toBe('general');
    expect(transport.requests[0]!.headers['x-s']).toBe('XYS_test');
    expect(transport.requests[0]!.headers['x-t']).toBe('1234567890123');
    expect(transport.requests[0]!.headers['x-s-common']).toBe('XS_COMMON_TEST');
    expect(transport.requests[0]!.headers.cookie).toBe(cookie);
    expect(result.notes).toHaveLength(6);
    expect(result.notes[0]).toMatchObject({
      noteId: '000000000000000000000001',
      title: '笔记 1',
      author: { name: '作者 1' },
      stats: { liked: 12000, collected: 88 },
    });
    expect(result.notes[0]?.url).toContain('xsec_token=token-1');
    expect(result.hasMore).toBe(true);
  });

  it('读取笔记正文并解析作者、互动与来源', async () => {
    const transport = jsonTransport({
      success: true,
      data: {
        items: [
          {
            id: noteId,
            note_card: {
              title: '重庆两天怎么玩',
              desc: '解放碑到洪崖洞，步行即可。',
              user: { nickname: '山城走读' },
              interact_info: { liked_count: 12, collected_count: 3, comment_count: 1 },
              image_list: [{ url_default: 'https://example.com/cover.jpg' }],
              tag_list: [{ name: '重庆' }, { name: '路线' }],
            },
          },
        ],
      },
    });
    const client = makeClient(transport);
    const note = await client.getNote(noteId, 'token-1', 'pc_search');
    expect(note).toMatchObject({
      noteId,
      title: '重庆两天怎么玩',
      desc: '解放碑到洪崖洞，步行即可。',
      author: { name: '山城走读' },
      stats: { liked: 12, collected: 3, commented: 1 },
      source: 'api',
    });
    expect(note.images).toEqual(['https://example.com/cover.jpg']);
    const sent = JSON.parse(transport.requests[0]!.body) as {
      source_note_id: string;
      xsec_token: string;
      xsec_source: string;
    };
    expect(sent).toMatchObject({
      source_note_id: noteId,
      xsec_token: 'token-1',
      xsec_source: 'pc_search',
    });
  });

  it('未登录时在发请求前返回 LOGIN_REQUIRED', async () => {
    const transport = jsonTransport({ success: true, data: { items: [] } });
    const client = makeClient(transport, () => null);
    await expect(client.search('重庆', 'general', 1, 6)).rejects.toMatchObject({
      code: 'LOGIN_REQUIRED',
    });
    expect(transport.requests).toHaveLength(0);
  });

  it('小红书返回 461 时映射为 RISK_CONTROL', async () => {
    const client = makeClient(jsonTransport('', 461));
    await expect(client.search('重庆', 'general', 1, 6)).rejects.toMatchObject({
      code: 'RISK_CONTROL',
    });
  });

  it('认证接口失败时映射为 LOGIN_REQUIRED', async () => {
    const client = makeClient(
      jsonTransport({ success: false, code: '-100', msg: '请先登录' }),
    );
    await expect(client.search('重庆', 'general', 1, 6)).rejects.toMatchObject({
      code: 'LOGIN_REQUIRED',
    });
  });
});

describe('小红书本地工具与服务', () => {
  const sampleNote: XhsNote = {
    noteId,
    title: '重庆两天怎么玩',
    desc: '解放碑到洪崖洞，步行即可。',
    author: { id: null, name: '山城走读', avatar: null },
    stats: { liked: 12, collected: 3, commented: 1, shared: 0 },
    cover: null,
    images: [],
    tags: ['重庆'],
    publishedAt: null,
    noteType: 'normal',
    xsecToken: 'token-1',
    xsecSource: 'pc_search',
    url: `https://www.xiaohongshu.com/explore/${noteId}?xsec_token=token-1`,
    source: 'api',
  };

  it('未登录时工具返回 loginRequired，而不是伪造搜索结果', async () => {
    const xhs = {
      search: vi.fn(async () => {
        throw new LocalAgentError('LOGIN_REQUIRED', '需要先登录小红书');
      }),
      readNote: vi.fn(async () => sampleNote),
    };
    const tools = createLocalAgentTools(loadSkillRegistry(), xhs);
    expect(tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['search_xhs', 'read_xhs_note']),
    );
    const result = await tools.find((tool) => tool.name === 'search_xhs')!.execute({
      keyword: '重庆 火锅',
    });
    expect(result).toMatchObject({
      ok: false,
      data: { loginRequired: true },
    });
    expect(result.summary).toContain('登录小红书');
  });

  it('读取工具返回标题、作者、来源与正文', async () => {
    const xhs = {
      search: vi.fn(async () => ({
        keyword: '重庆',
        sort: 'general' as const,
        page: 1,
        pageSize: 6,
        hasMore: false,
        notes: [],
      })),
      readNote: vi.fn(async () => sampleNote),
    };
    const tools = createLocalAgentTools(loadSkillRegistry(), xhs);
    const result = await tools.find((tool) => tool.name === 'read_xhs_note')!.execute({
      url: sampleNote.url,
    });
    expect(result.ok).toBe(true);
    expect(result.summary).toContain('标题：重庆两天怎么玩');
    expect(result.summary).toContain('作者：山城走读');
    expect(result.summary).toContain('解放碑到洪崖洞');
    expect(xhs.readNote).toHaveBeenCalledWith(
      expect.objectContaining({ url: sampleNote.url }),
      undefined,
    );
  });

  it('从完整链接提取 noteId、xsec_token 与 xsec_source', async () => {
    const getNote = vi.fn(async () => sampleNote);
    const service = new LocalXhsService({
      client: {
        search: vi.fn(),
        getNote,
        verifySession: vi.fn(),
        clearCache: vi.fn(),
      },
    });
    await service.readNote({
      url: `https://www.xiaohongshu.com/explore/${noteId}?xsec_token=abc%3D&xsec_source=pc_search`,
    });
    expect(getNote).toHaveBeenCalledWith(noteId, 'abc=', 'pc_search', {});
    await expect(
      service.readNote({ url: 'https://example.com/not-xhs' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});
