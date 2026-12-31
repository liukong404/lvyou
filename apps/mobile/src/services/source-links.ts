const XHS_ARTICLE_URL = /^https:\/\/(?:[a-z0-9-]+\.)?xiaohongshu\.com\//i;
const XHS_NOTE_ID = /^[0-9a-f]{24}$/i;

/** 只允许小红书原文域名；缺失 URL 时用笔记 ID 回退到原文页。 */
export function resolveXhsArticleUrl(
  url: string | null | undefined,
  articleId?: string | null,
): string | null {
  const value = typeof url === 'string' ? url.trim() : '';
  if (value && XHS_ARTICLE_URL.test(value)) return value;
  const id = typeof articleId === 'string' ? articleId.trim() : '';
  if (XHS_NOTE_ID.test(id)) {
    return `https://www.xiaohongshu.com/explore/${id}`;
  }
  return null;
}

export function hasXhsArticleLink(
  url: string | null | undefined,
  articleId?: string | null,
): boolean {
  return resolveXhsArticleUrl(url, articleId) !== null;
}

/** App 内用系统处理打开小红书原文；H5 走 window.open。 */
export function openXhsArticle(
  url: string | null | undefined,
  articleId?: string | null,
): void {
  const target = resolveXhsArticleUrl(url, articleId);
  if (!target) {
    uni.showToast({ title: '这篇攻略没有原文链接', icon: 'none' });
    return;
  }
  if (typeof plus !== 'undefined' && plus.runtime && typeof plus.runtime.openURL === 'function') {
    try {
      plus.runtime.openURL(target, () => {
        uni.showToast({ title: '无法打开小红书原文', icon: 'none' });
      });
      return;
    } catch {
      // 继续尝试 H5 兜底。
    }
  }
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(target, '_blank', 'noopener,noreferrer');
    return;
  }
  uni.showToast({ title: '当前环境无法打开链接', icon: 'none' });
}
