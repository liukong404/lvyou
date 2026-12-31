import type { NoteSource, XhsNote } from './types';

type JsonRecord = Record<string, unknown>;

export function asRecord(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : null;
}

function pick(record: JsonRecord, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return undefined;
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  return '';
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(textOf).filter(Boolean) : [];
}

export function decodeHtml(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      safeCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, decimal: string) =>
      safeCodePoint(Number.parseInt(decimal, 10)),
    )
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function safeCodePoint(code: number): string {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return '';
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

/** 小红书既可能返回数字，也可能返回 "1.2万" / "3k+"。 */
export function parseCount(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : 0;
  const raw = textOf(value).toLowerCase().replace(/,/g, '').replace(/\+$/, '');
  if (!raw) return 0;
  const match = /^(\d+(?:\.\d+)?)\s*(万|w|k)?$/.exec(raw);
  if (!match) return 0;
  const base = Number(match[1]);
  const unit = match[2];
  const scale = unit === '万' || unit === 'w' ? 10_000 : unit === 'k' ? 1_000 : 1;
  const result = base * scale;
  return Number.isFinite(result) && result > 0 ? result : 0;
}

function timestampToIso(value: unknown): string | null {
  let number = 0;
  if (typeof value === 'number') number = value;
  else if (typeof value === 'string' && /^\d+$/.test(value)) number = Number(value);
  else if (typeof value === 'string' && value) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }
  if (!Number.isFinite(number) || number <= 0) return null;
  if (number < 1_000_000_000_000) number *= 1_000;
  return new Date(number).toISOString();
}

/** 从 image_list / cover 条目中取最合适的展示地址。 */
export function imageUrlOf(image: unknown): string | null {
  if (typeof image === 'string') return /^https?:\/\//i.test(image) ? image : null;
  const record = asRecord(image);
  if (!record) return null;
  const variants = Array.isArray(record.info_list)
    ? record.info_list
    : Array.isArray(record.infoList)
      ? record.infoList
      : [];
  const records = variants.map(asRecord).filter((item): item is JsonRecord => item !== null);
  const preferred = records.find(
    (item) => item.image_scene === 'WB_DFT' || item.imageScene === 'WB_DFT',
  );
  const direct = pick(record, ['url_default', 'urlDefault', 'url', 'url_pre', 'urlPre']);
  const candidates = [
    textOf(preferred ? (preferred.url ?? preferred.urlDefault) : undefined),
    textOf(direct),
    ...records.map((item) => textOf(item.url)),
  ];
  return candidates.find((candidate) => /^https?:\/\//i.test(candidate)) ?? null;
}

export function noteUrl(noteId: string, xsecToken: string, xsecSource: string): string {
  const params: string[] = [];
  if (xsecToken) params.push(`xsec_token=${encodeURIComponent(xsecToken)}`);
  if (xsecSource) params.push(`xsec_source=${encodeURIComponent(xsecSource)}`);
  return `https://www.xiaohongshu.com/explore/${noteId}${params.length ? `?${params.join('&')}` : ''}`;
}

export interface CardContext {
  noteId?: string;
  xsecToken?: string;
  xsecSource?: string;
  url?: string;
  source: NoteSource;
  titleFallback?: string;
  descFallback?: string;
  statsOverride?: Partial<XhsNote['stats']>;
  coverFallback?: string | null;
  imageFallbacks?: string[];
}

/**
 * 解析搜索结果 / feed API 中形状相近的笔记对象。
 * 这里只做字段兼容与截断，不改写内容。
 */
export function parseNoteCard(card: unknown, context: CardContext): XhsNote | null {
  const record = asRecord(card);
  if (!record) return null;
  const noteId =
    textOf(pick(record, ['noteId', 'note_id', 'id'])) || context.noteId || '';
  if (!noteId) return null;

  const user = asRecord(pick(record, ['user', 'userInfo', 'author']));
  const stats = asRecord(pick(record, ['interact_info', 'interactInfo', 'interact']));
  const imagesRaw = pick(record, ['image_list', 'imageList']);
  const imageList = Array.isArray(imagesRaw) ? imagesRaw : [];
  const tagsRaw = pick(record, ['tag_list', 'tagList', 'tags']);
  const tags = Array.isArray(tagsRaw)
    ? tagsRaw
        .map((tag) => {
          const tagRecord = asRecord(tag);
          return tagRecord
            ? textOf(pick(tagRecord, ['name', 'tag_name']))
            : textOf(tag);
        })
        .filter(Boolean)
    : stringArray(tagsRaw);

  const images = [
    ...new Set(
      [...imageList.map(imageUrlOf), ...(context.imageFallbacks ?? [])].filter(
        (url): url is string => Boolean(url),
      ),
    ),
  ];
  const cover =
    imageUrlOf(pick(record, ['cover', 'cover_url', 'coverUrl'])) ??
    context.coverFallback ??
    images[0] ??
    null;
  const title =
    textOf(pick(record, ['title', 'display_title', 'displayTitle'])) ||
    context.titleFallback ||
    textOf(pick(record, ['desc', 'description'])).slice(0, 40);
  const desc =
    textOf(pick(record, ['desc', 'description', 'content', 'body'])) ||
    context.descFallback ||
    '';
  const xsecToken =
    textOf(pick(record, ['xsec_token', 'xsecToken'])) || context.xsecToken || '';
  const xsecSource = context.xsecSource || 'pc_search';
  const statsOverride = context.statsOverride ?? {};

  return {
    noteId,
    title,
    desc,
    author: {
      id: user ? textOf(pick(user, ['user_id', 'userId', 'id'])) || null : null,
      name: user
        ? textOf(pick(user, ['nickname', 'nickName', 'name'])) || '小红书用户'
        : '小红书用户',
      avatar: user ? imageUrlOf(pick(user, ['avatar', 'images', 'image'])) : null,
    },
    stats: {
      liked:
        statsOverride.liked ??
        parseCount(
          stats ? pick(stats, ['liked_count', 'likedCount', 'likeCount']) : undefined,
        ),
      collected:
        statsOverride.collected ??
        parseCount(
          stats
            ? pick(stats, ['collected_count', 'collectedCount', 'collectCount'])
            : undefined,
        ),
      commented:
        statsOverride.commented ??
        parseCount(stats ? pick(stats, ['comment_count', 'commentCount']) : undefined),
      shared:
        statsOverride.shared ??
        parseCount(stats ? pick(stats, ['share_count', 'shareCount']) : undefined),
    },
    cover,
    images: images.length > 0 ? images : cover ? [cover] : [],
    tags: [...new Set(tags)].slice(0, 20),
    publishedAt: timestampToIso(
      pick(record, ['time', 'publishTime', 'publish_time', 'createdAt']),
    ),
    noteType: textOf(pick(record, ['type', 'noteType'])) || 'normal',
    xsecToken,
    xsecSource,
    url: context.url || noteUrl(noteId, xsecToken, xsecSource),
    source: context.source,
  };
}

export function parseSearchItems(
  items: unknown,
  context: { xsecSource?: string } = {},
): XhsNote[] {
  if (!Array.isArray(items)) return [];
  const notes: XhsNote[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const item = asRecord(raw);
    if (!item) continue;
    const modelType = textOf(item.model_type);
    if (modelType && modelType !== 'note') continue;
    const id = textOf(item.id);
    if (!id || seen.has(id)) continue;
    const card =
      asRecord(item.note_card) ?? asRecord(item.noteCard) ?? asRecord(item.note);
    if (!card) continue;
    const note = parseNoteCard(card, {
      noteId: id,
      xsecToken: textOf(item.xsec_token) || textOf(item.xsecToken),
      xsecSource:
        context.xsecSource ?? (textOf(item.xsec_source) || 'pc_search'),
      source: 'search',
    });
    if (!note) continue;
    seen.add(id);
    notes.push(note);
  }
  return notes;
}

export function parseFeedItems(
  items: unknown,
  context: { noteId: string; xsecToken?: string; xsecSource?: string },
): XhsNote | null {
  if (!Array.isArray(items)) return null;
  const candidates: XhsNote[] = [];
  for (const raw of items) {
    const item = asRecord(raw);
    if (!item) continue;
    const card =
      asRecord(item.note_card) ?? asRecord(item.noteCard) ?? asRecord(item.note);
    if (!card) continue;
    const note = parseNoteCard(card, {
      noteId: textOf(item.id) || context.noteId,
      xsecToken: context.xsecToken ?? textOf(item.xsec_token),
      xsecSource: context.xsecSource ?? 'pc_feed',
      source: 'api',
    });
    if (note) candidates.push(note);
  }
  return candidates.find((note) => note.noteId === context.noteId) ?? candidates[0] ?? null;
}
