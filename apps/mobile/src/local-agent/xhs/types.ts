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

export type NoteSource = 'search' | 'api';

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
