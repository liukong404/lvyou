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
  /** 供应商预设 id（deepseek/minimax/mimo/...）；旧配置可能没有。 */
  provider?: string;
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
  /** 手动配置的本地 JSON 文件；仅用于读取模型配置，不对外返回内容。 */
  configFile: string | null;
  /** 模型配置文件的固定路径（即使文件尚不存在），供 App 内保存模型配置使用。 */
  configFilePath?: string;
  /** 图库事实源仓库根目录；App 投喂与路线咨询写入/读取此处。 */
  graphRepoRoot: string;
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
