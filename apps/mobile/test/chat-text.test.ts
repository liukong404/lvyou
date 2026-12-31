import { describe, expect, it } from 'vitest';
import {
  parseInline,
  parseMarkdownBlocks,
  plainPreview,
  stripEmoji,
} from '../src/utils/chat-text.js';

describe('chat-text', () => {
  it('过滤 emoji，同时保留中英文、数字与普通符号', () => {
    expect(stripEmoji('你好👋 **重庆** 两天 1.5 天 → 出发')).toBe('你好 **重庆** 两天 1.5 天 → 出发');
    expect(stripEmoji('🏃重庆🇨🇳')).toBe('重庆');
  });

  it('解析加粗、行内代码、Markdown 链接与裸链接', () => {
    expect(
      parseInline('**重点** 和 `code`，看 [攻略](https://example.com/a) 或 https://xhslink.com/o/abc。'),
    ).toEqual([
      { type: 'bold', text: '重点' },
      { type: 'text', text: ' 和 ' },
      { type: 'code', text: 'code' },
      { type: 'text', text: '，看 ' },
      { type: 'link', text: '攻略', href: 'https://example.com/a' },
      { type: 'text', text: ' 或 ' },
      { type: 'link', text: 'https://xhslink.com/o/abc', href: 'https://xhslink.com/o/abc' },
      { type: 'text', text: '。' },
    ]);
  });

  it('解析段落、标题、无序/有序列表与代码块', () => {
    const blocks = parseMarkdownBlocks(
      '**结论**：可以\n\n## 路线\n- 解放碑\n- 洪崖洞\n\n1. 火锅\n2. 小面\n\n```\n早餐\n```',
    );
    expect(blocks.map((block) => block.type)).toEqual([
      'paragraph',
      'heading',
      'list',
      'list',
      'code',
    ]);
    const firstHeading = blocks[1];
    expect(firstHeading).toMatchObject({ type: 'heading', level: 2 });
    const firstList = blocks[2];
    expect(firstList).toMatchObject({ type: 'list', ordered: false });
    if (firstList?.type === 'list') expect(firstList.items).toHaveLength(2);
    const ordered = blocks[3];
    if (ordered?.type === 'list') expect(ordered.items[0]?.marker).toBe('1');
    const code = blocks[4];
    expect(code).toEqual({ type: 'code', text: '早餐' });
  });

  it('HTML 只作为普通文本，不会变成可执行标记', () => {
    const blocks = parseMarkdownBlocks('<script>alert(1)</script> **安全**');
    const paragraph = blocks[0];
    expect(paragraph?.type).toBe('paragraph');
    if (paragraph?.type === 'paragraph') {
      expect(paragraph.tokens[0]).toEqual({ type: 'text', text: '<script>alert(1)</script> ' });
      expect(paragraph.tokens[1]).toEqual({ type: 'bold', text: '安全' });
    }
  });

  it('会话摘要去掉 emoji 与 Markdown 标记', () => {
    expect(plainPreview('👋 你好！**规划行程**：\n1. 解放碑\n- 洪崖洞')).toBe(
      '你好！规划行程： 解放碑 洪崖洞',
    );
  });
});
