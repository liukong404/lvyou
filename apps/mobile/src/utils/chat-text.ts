/**
 * 对话文本展示工具：安全解析轻量 Markdown、过滤 emoji。
 * 不渲染模型返回的 HTML；所有内容都以文本节点交给 Vue 插值。
 * 不使用 `\p{...}` Unicode 属性正则，兼容旧版 Android System WebView。
 */

export type InlineToken =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'code'; text: string }
  | { type: 'link'; text: string; href: string };

export interface MarkdownListItem {
  marker: string;
  tokens: InlineToken[];
}

export type MarkdownBlock =
  | { type: 'paragraph'; tokens: InlineToken[] }
  | { type: 'heading'; level: number; tokens: InlineToken[] }
  | { type: 'list'; ordered: boolean; items: MarkdownListItem[] }
  | { type: 'code'; text: string };

/** 按码点手工过滤 emoji，避免依赖 Unicode 属性转义。 */
export function stripEmoji(input: string | null | undefined): string {
  const text = input ?? '';
  const out: string[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        const codePoint = (code - 0xd800) * 0x400 + (next - 0xdc00) + 0x10000;
        if (codePoint >= 0x1f000 && codePoint <= 0x1faff) {
          i += 1;
          continue;
        }
        out.push(text[i] ?? '', text[i + 1] ?? '');
        i += 1;
        continue;
      }
    }
    const inBmpEmojiRange =
      (code >= 0x2300 && code <= 0x23ff) ||
      (code >= 0x2600 && code <= 0x27bf) ||
      (code >= 0x2b00 && code <= 0x2bff) ||
      code === 0x200d ||
      code === 0x20e3 ||
      code === 0xfe0f;
    if (inBmpEmojiRange) continue;
    out.push(text[i] ?? '');
  }
  return out.join('');
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

/** 解析加粗、行内代码、Markdown 链接与裸链接；未知语法按普通文本保留。 */
export function parseInline(input: string): InlineToken[] {
  const text = input;
  const tokens: InlineToken[] = [];
  let buffer = '';
  const flush = (): void => {
    if (!buffer) return;
    tokens.push({ type: 'text', text: buffer });
    buffer = '';
  };
  const push = (token: InlineToken): void => {
    flush();
    tokens.push(token);
  };
  let i = 0;
  while (i < text.length) {
    const char = text[i] ?? '';
    if (char === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) {
        push({ type: 'code', text: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (char === '*' && text[i + 1] === '*') {
      const end = text.indexOf('**', i + 2);
      if (end > i + 2) {
        const inner = text.slice(i + 2, end).trim();
        if (inner) {
          push({ type: 'bold', text: inner });
          i = end + 2;
          continue;
        }
      }
    }
    if (char === '[') {
      const labelEnd = text.indexOf('](', i + 1);
      const urlEnd = labelEnd > i ? text.indexOf(')', labelEnd + 2) : -1;
      if (labelEnd > i && urlEnd > labelEnd + 2) {
        const label = text.slice(i + 1, labelEnd).trim();
        const href = text.slice(labelEnd + 2, urlEnd).trim();
        if (isHttpUrl(href)) {
          push({ type: 'link', text: label || href, href });
          i = urlEnd + 1;
          continue;
        }
      }
    }
    if ((char === 'h' || char === 'H') && isHttpUrl(text.slice(i, i + 8))) {
      let end = i;
      while (end < text.length && !/\s/.test(text[end] ?? '')) end += 1;
      let href = text.slice(i, end);
      while (/[),.;!?，。；！？）]$/.test(href)) {
        href = href.slice(0, -1);
        end -= 1;
      }
      if (isHttpUrl(href)) {
        push({ type: 'link', text: href, href });
        i = end;
        continue;
      }
    }
    buffer += char;
    i += 1;
  }
  flush();
  return tokens;
}

interface PendingList {
  ordered: boolean;
  items: MarkdownListItem[];
}

export function parseMarkdownBlocks(input: string | null | undefined): MarkdownBlock[] {
  const text = stripEmoji(input).replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];
  let list: PendingList | null = null;

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return;
    blocks.push({ type: 'paragraph', tokens: parseInline(paragraph.join('\n')) });
    paragraph = [];
  };
  const flushList = (): void => {
    if (!list) return;
    blocks.push({ type: 'list', ordered: list.ordered, items: list.items });
    list = null;
  };

  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (/^\s*```/.test(line)) {
      flushParagraph();
      flushList();
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```/.test(lines[index] ?? '')) {
        code.push(lines[index] ?? '');
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: 'code', text: code.join('\n') });
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      flushList();
      index += 1;
      continue;
    }
    const heading = /^\s{0,3}(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({
        type: 'heading',
        level: Math.min(3, Math.max(1, (heading[1] ?? '#').length)),
        tokens: parseInline(heading[2] ?? ''),
      });
      index += 1;
      continue;
    }
    const unordered = /^\s*[-*+]\s+(.+)$/.exec(line);
    const ordered = /^\s*(\d+)[.)]\s+(.+)$/.exec(line);
    if (unordered || ordered) {
      flushParagraph();
      const isOrdered = Boolean(ordered);
      if (!list || list.ordered !== isOrdered) {
        flushList();
        list = { ordered: isOrdered, items: [] };
      }
      const body = isOrdered ? ordered?.[2] ?? '' : unordered?.[1] ?? '';
      list.items.push({
        marker: isOrdered ? ordered?.[1] ?? '' : '•',
        tokens: parseInline(body),
      });
      index += 1;
      continue;
    }
    flushList();
    paragraph.push(line.trimEnd());
    index += 1;
  }
  flushParagraph();
  flushList();
  return blocks;
}

/** 会话列表的纯文本摘要：去掉 emoji 与常见 Markdown 标记。 */
export function plainPreview(input: string | null | undefined): string {
  return stripEmoji(input)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
