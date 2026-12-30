export type XhsSort = 'general' | 'latest' | 'popular';

export const XHS_SORT_LABELS: Record<XhsSort, string> = {
  general: '综合',
  latest: '最新',
  popular: '最多点赞',
};

export interface XhsAuthor {
  id: string | null;
  name: string;
  avatar: string | null;
}

export interface XhsStats {
  liked: number;
  collected: number;
  commented: number;
  shared: number;
}

export type NoteSource = 'search' | 'api' | 'page';

export interface XhsNote {
  noteId: string;
  title: string;
  desc: string;
  author: XhsAuthor;
  stats: XhsStats;
  cover: string | null;
  images: string[];
  tags: string[];
  publishedAt: string | null;
  noteType: string;
  xsecToken: string;
  xsecSource: string;
  url: string;
  source: NoteSource;
}

export interface XhsSearchResult {
  keyword: string;
  sort: XhsSort;
  page: number;
  pageSize: number;
  hasMore: boolean;
  notes: XhsNote[];
}

export interface ResolvedNoteLink {
  noteId: string;
  xsecToken: string;
  xsecSource: string;
  url: string;
}

export interface SessionStatus {
  configured: boolean;
  hasA1: boolean;
  hasWebSession: boolean;
  source: 'env' | 'file' | 'none';
  updatedAt: string | null;
}

export interface GuideLlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

export interface GuideConfig {
  host: string;
  port: number;
  dataDir: string;
  /** 本地素材库根目录（research/xhs-notes）；null 表示未配置/不存在。 */
  libraryDir: string | null;
  token: string | null;
  envCookie: string | null;
  llm: GuideLlmConfig | null;
  amapKey: string | null;
  allowedOrigins: string[];
  requestTimeoutMs: number;
  minRequestIntervalMs: number;
  cacheTtlMs: number;
  imageProxyTtlMs: number;
}

export interface NoteRef {
  noteId?: string;
  url?: string;
  xsecToken?: string;
  xsecSource?: string;
  /** 为 true 时从本地素材库读取，不访问小红书。 */
  library?: boolean;
  /** 本地素材库批次；未提供时仅在唯一批次中查找。 */
  batchId?: string;
}
