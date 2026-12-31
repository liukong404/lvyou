import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAgentTools } from '../src/agent-tools.js';
import { loadConfig } from '../src/config.js';
import { GuideError } from '../src/errors.js';
import { createGatewayServer } from '../src/server.js';
import type { GuideService } from '../src/service.js';
import type { GuideConfig, XhsNote } from '../src/types.js';
import { UserSessionStore } from '../src/user-sessions.js';

const dirs: string[] = [];
let closeServer: (() => Promise<void>) | null = null;

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'lvyou-user-sessions-'));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await closeServer?.();
  closeServer = null;
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

function note(): XhsNote {
  return {
    noteId: '64f000000000000000000001',
    title: '重庆两天火锅路线',
    desc: '第一天解放碑，第二天洪崖洞。',
    author: { id: 'author-1', name: '旅行作者', avatar: null },
    stats: { liked: 1200, collected: 300, commented: 20, shared: 5 },
    cover: null,
    images: ['https://example.com/1.jpg'],
    tags: ['重庆', '火锅'],
    publishedAt: '2026-12-30T00:00:00.000Z',
    noteType: 'normal',
    xsecToken: 'xsec-token-1',
    xsecSource: 'pc_search',
    url: 'https://www.xiaohongshu.com/explore/64f000000000000000000001?xsec_token=xsec-token-1&xsec_source=pc_search',
    source: 'search',
  };
}

describe('UserSessionStore', () => {
  it('按用户隔离保存小红书登录态，落盘内容不包含 Cookie 明文', async () => {
    const dir = await tempDir();
    const store = new UserSessionStore(dir);
    await store.init();

    const savedA = await store.setCookie('user-aaaaaaaa', 'a1=aaa111; web_session=sessionA');
    expect(savedA).toMatchObject({
      configured: true,
      hasA1: true,
      hasWebSession: true,
      source: 'file',
    });
    await store.setCookie('user-bbbbbbbb', 'a1=bbb222; web_session=sessionB');

    expect(await store.getCookie('user-aaaaaaaa')).toBe('a1=aaa111; web_session=sessionA');
    expect(await store.getCookie('user-bbbbbbbb')).toBe('a1=bbb222; web_session=sessionB');

    const raw = await readFile(path.join(dir, 'user-sessions', 'user-aaaaaaaa.json'), 'utf8');
    expect(raw).not.toContain('sessionA');
    expect(raw).not.toContain('web_session');
    expect(raw).not.toContain('a1=aaa111');

    const reloaded = new UserSessionStore(dir);
    await reloaded.init();
    expect(await reloaded.getCookie('user-aaaaaaaa')).toBe('a1=aaa111; web_session=sessionA');

    const cleared = await reloaded.clear('user-aaaaaaaa');
    expect(cleared).toMatchObject({ configured: false, hasA1: false, hasWebSession: false, source: 'none' });
    expect(await reloaded.getCookie('user-aaaaaaaa')).toBeNull();
    expect(await reloaded.getCookie('user-bbbbbbbb')).toBe('a1=bbb222; web_session=sessionB');
    expect(await reloaded.status('user-aaaaaaaa')).toMatchObject({ configured: false });
  });

  it('拒绝非法用户标识，且 status 不返回 Cookie 内容', async () => {
    const dir = await tempDir();
    const store = new UserSessionStore(dir);
    await store.init();
    await expect(store.setCookie('../escape', 'a1=x; web_session=y')).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await store.setCookie('user-cccccccc', 'a1=ccc; web_session=sessionC');
    const status = await store.status('user-cccccccc');
    expect(JSON.stringify(status)).not.toContain('sessionC');
    expect(status.updatedAt).toBeTruthy();
  });
});

describe('用户小红书会话 HTTP 接口', () => {
  it('verify=true 时先校验再保存，失效 Cookie 不落盘', async () => {
    const dir = await tempDir();
    const store = new UserSessionStore(dir);
    await store.init();
    const verifySession = vi.fn(async (cookie?: string | null) => {
      if (cookie === 'a1=good; web_session=good-session') return { ok: true as const };
      throw new GuideError('UNAUTHENTICATED', '小红书登录态失效');
    });
    const config = loadConfig({
      XHS_GUIDE_DATA_DIR: dir,
      XHS_GUIDE_CONFIG_FILE: path.join(dir, 'missing-config.json'),
    });
    const server = createGatewayServer({
      service: { verifySession } as unknown as GuideService,
      config,
      token: 'test-session-token',
      log: () => {},
      userSessions: store,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    closeServer = () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const headers = {
      authorization: 'Bearer test-session-token',
      'content-type': 'application/json',
      'x-lvyou-user': 'user-http-test',
    };

    const rejected = await fetch(`${base}/v1/xhs/session`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ cookie: 'a1=bad; web_session=bad-session', verify: true }),
    });
    expect(rejected.status).toBe(401);
    expect(verifySession).toHaveBeenCalledWith('a1=bad; web_session=bad-session');
    expect(await store.status('user-http-test')).toMatchObject({ configured: false });

    const accepted = await fetch(`${base}/v1/xhs/session`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ cookie: 'a1=good; web_session=good-session', verify: true }),
    });
    expect(accepted.status).toBe(200);
    expect(await store.getCookie('user-http-test')).toBe('a1=good; web_session=good-session');
  });
});

describe('小红书 Agent 工具', () => {
  function setup(cookie: string | null) {
    const search = vi.fn(async () => ({
      keyword: '重庆 火锅',
      sort: 'latest' as const,
      page: 1,
      pageSize: 3,
      hasMore: false,
      notes: [note()],
    }));
    const getNote = vi.fn(async () => note());
    const cookieFor = vi.fn(async (userId?: string) =>
      userId === 'user-aaaaaaaa' ? cookie : null,
    );
    const submit = vi.fn(async (_url: string, _options?: { cookie?: string | null }) => ({
      duplicate: false as const,
      job: {
        id: 'a'.repeat(32),
        status: 'queued' as const,
        url: 'https://www.xiaohongshu.com/explore/64f000000000000000000001',
        noteId: '64f000000000000000000001',
        articleId: null,
        title: null,
        routeCount: null,
        duplicate: false,
        error: null,
        createdAt: '2026-12-31T00:00:00.000Z',
        updatedAt: '2026-12-31T00:00:00.000Z',
      },
    }));
    const tools = createAgentTools({
      config: { graphRepoRoot: '' } as unknown as GuideConfig,
      feed: { submit, getJob: vi.fn() } as never,
      chat: { planRoutes: vi.fn() } as never,
      skills: { list: () => [], get: () => null },
      xhs: { search, getNote, cookieFor },
    });
    return { search, getNote, submit, tools };
  }

  it('未登录时 search_xhs 返回 loginRequired，不发起搜索', async () => {
    const { search, tools } = setup(null);
    const tool = tools.find((item) => item.name === 'search_xhs')!;
    const result = await tool.execute({ keyword: '重庆 火锅' }, undefined, { userId: 'user-aaaaaaaa' });
    expect(result.ok).toBe(false);
    expect(result.data).toEqual({ loginRequired: true });
    expect(search).not.toHaveBeenCalled();
  });

  it('登录后 search_xhs 使用当前用户的 Cookie，并返回精简候选列表', async () => {
    const cookie = 'a1=aaa111; web_session=sessionA';
    const { search, tools } = setup(cookie);
    const tool = tools.find((item) => item.name === 'search_xhs')!;
    const result = await tool.execute({ keyword: '重庆 火锅', sort: 'latest', limit: 3 }, undefined, {
      userId: 'user-aaaaaaaa',
    });
    expect(result.ok).toBe(true);
    expect(search).toHaveBeenCalledWith('重庆 火锅', 'latest', 1, 3, cookie);
    const data = result.data as { loginRequired: boolean; notes: Array<{ noteId: string }> };
    expect(data.loginRequired).toBe(false);
    expect(data.notes[0]?.noteId).toBe('64f000000000000000000001');
    expect(result.summary).toContain(note().url);
  });

  it('read_xhs_note 与 feed_xhs_note 都使用当前用户的 Cookie', async () => {
    const cookie = 'a1=aaa111; web_session=sessionA';
    const { getNote, submit, tools } = setup(cookie);
    const readTool = tools.find((item) => item.name === 'read_xhs_note')!;
    const readResult = await readTool.execute({ url: 'https://www.xiaohongshu.com/explore/abc' }, undefined, {
      userId: 'user-aaaaaaaa',
    });
    expect(readResult.ok).toBe(true);
    expect(getNote).toHaveBeenCalledWith({ url: 'https://www.xiaohongshu.com/explore/abc' }, cookie);

    const feedTool = tools.find((item) => item.name === 'feed_xhs_note')!;
    const feedResult = await feedTool.execute(
      { url: 'https://www.xiaohongshu.com/explore/64f000000000000000000001' },
      undefined,
      { userId: 'user-aaaaaaaa' },
    );
    expect(feedResult.ok).toBe(true);
    expect(submit).toHaveBeenCalledWith('https://www.xiaohongshu.com/explore/64f000000000000000000001', {
      cookie,
    });
  });
});
