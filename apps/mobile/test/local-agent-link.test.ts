import { describe, expect, it, vi } from 'vitest';
import { LocalAgentError } from '../src/local-agent/errors';
import { loadSkillRegistry } from '../src/local-agent/skills';
import { createLocalAgentTools } from '../src/local-agent/tools';
import {
  extractFirstXhsUrl,
  parseNoteFromXhsString,
  resolveXhsLink,
} from '../src/local-agent/xhs/link';
import type { XhsRedirectResolver } from '../src/local-agent/xhs/link';
import type { XhsToolService } from '../src/local-agent/xhs/service';

const noteId = '6b33b5a000000000040195e5';
const shortUrl = 'https://xhslink.com/o/4DbLposiHdZ';

function fakeResolver(
  replies: Array<{ status?: number; location?: string; finalUrl?: string }>,
): XhsRedirectResolver & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async resolve(url: string) {
      calls.push(url);
      const reply = replies[Math.min(calls.length - 1, replies.length - 1)] ?? {};
      return reply;
    },
  };
}

describe('小红书链接解析', () => {
  it('从完整链接/分享文案提取 noteId、xsec_token 和 xsec_source', () => {
    const parsed = parseNoteFromXhsString(
      `https://www.xiaohongshu.com/explore/${noteId}?xsec_token=ABC%3D&xsec_source=app_share`,
    );
    expect(parsed).toMatchObject({
      noteId,
      xsecToken: 'ABC=',
      xsecSource: 'app_share',
    });
    const url = `https://www.xiaohongshu.com/explore/${noteId}?xsec_token=ABC%3D&xsec_source=app_share`;
    expect(parsed?.url).toBe(url);
    expect(extractFirstXhsUrl(`重庆攻略 ${shortUrl} 复制后打开`)).toBe(shortUrl);
  });

  it('从登录页 redirectPath（URL 编码）找回被隐藏的笔记参数', () => {
    const inner = `http://www.xiaohongshu.com/discovery/item/${noteId}?xsec_token=abc%3D&xsec_source=app_share`;
    const login = `https://www.xiaohongshu.com/login?redirectPath=${encodeURIComponent(inner)}`;
    expect(parseNoteFromXhsString(login)).toMatchObject({
      noteId,
      xsecToken: 'abc=',
      xsecSource: 'app_share',
    });
  });

  it('解析分享文案里的短链，并跟随 302 Location', async () => {
    const resolver = fakeResolver([
      {
        status: 302,
        location: `https://www.xiaohongshu.com/discovery/item/${noteId}?xsec_token=tok%3D&xsec_source=app_share`,
      },
    ]);
    const result = await resolveXhsLink(`重庆旅行回来感觉 ${shortUrl} 复制后打开`, {
      resolver,
    });
    expect(result).toMatchObject({
      noteId,
      xsecToken: 'tok=',
      xsecSource: 'app_share',
    });
    expect(resolver.calls).toEqual([shortUrl]);
  });

  it('支持多次短链跳转与相对 Location', async () => {
    const login = `https://www.xiaohongshu.com/login?redirectPath=${encodeURIComponent(
      `https://www.xiaohongshu.com/discovery/item/${noteId}?xsec_token=tok&xsec_source=app_share`,
    )}`;
    const resolver = fakeResolver([
      { status: 302, location: '/o/second' },
      { status: 302, location: login },
    ]);
    const result = await resolveXhsLink(shortUrl, { resolver });
    expect(result.noteId).toBe(noteId);
    expect(result.xsecToken).toBe('tok');
    expect(resolver.calls).toHaveLength(2);
    expect(resolver.calls[1]).toBe('https://xhslink.com/o/second');
  });

  it('拒绝跳转到非小红书域名，并限制最多 5 跳', async () => {
    const evil = fakeResolver([{ status: 302, location: 'https://evil.example/x' }]);
    await expect(resolveXhsLink(shortUrl, { resolver: evil })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });

    const loop = fakeResolver([{ status: 302, location: 'https://xhslink.com/o/loop' }]);
    await expect(resolveXhsLink(shortUrl, { resolver: loop })).rejects.toMatchObject({
      code: 'LIMIT',
    });
  });

  it('read_xhs_note 遇风控时返回人工验证地址', async () => {
    const xhs = {
      search: vi.fn(),
      readNote: vi.fn(async () => {
        throw new LocalAgentError('RISK_CONTROL', '小红书触发了人机校验');
      }),
    } as unknown as XhsToolService;
    const tools = createLocalAgentTools(loadSkillRegistry(), xhs);
    const result = await tools.find((tool) => tool.name === 'read_xhs_note')!.execute({
      url: shortUrl,
    });
    expect(result.ok).toBe(false);
    expect(result.data).toMatchObject({
      riskControl: true,
      verificationUrl: shortUrl,
    });
  });
});
