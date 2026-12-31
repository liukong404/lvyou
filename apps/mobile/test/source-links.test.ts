import { describe, expect, it } from 'vitest';
import {
  hasXhsArticleLink,
  resolveXhsArticleUrl,
} from '../src/services/source-links';

describe('resolveXhsArticleUrl', () => {
  const noteId = '6868962a000000001001282b';

  it('保留小红书原文链接', () => {
    const url = `https://www.xiaohongshu.com/explore/${noteId}?xsec_token=abc`;
    expect(resolveXhsArticleUrl(url, noteId)).toBe(url);
  });

  it('拒绝非小红书域名并使用笔记 ID 回退', () => {
    expect(
      resolveXhsArticleUrl('https://example.com/explore/x', noteId),
    ).toBe(`https://www.xiaohongshu.com/explore/${noteId}`);
    expect(resolveXhsArticleUrl('javascript:alert(1)', noteId)).toBe(
      `https://www.xiaohongshu.com/explore/${noteId}`,
    );
  });

  it('没有原文 URL 且 ID 无效时返回 null', () => {
    expect(resolveXhsArticleUrl(null, 'not-a-note-id')).toBeNull();
    expect(resolveXhsArticleUrl('', null)).toBeNull();
    expect(hasXhsArticleLink(null, 'not-a-note-id')).toBe(false);
    expect(hasXhsArticleLink('', noteId)).toBe(true);
  });
});
