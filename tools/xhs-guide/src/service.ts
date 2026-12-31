import {
  getCityByAdminCode,
  hasCityAdminCode,
  listCities,
  validateTripPack,
} from '@lvyou/core';
import type { CityDictionaryEntry, TripPack, ValidationIssue } from '@lvyou/core';
import { cookieHasSession } from './cookie.js';
import type { XhsApiClient } from './client.js';
import { GuideError, isGuideError } from './errors.js';
import type { GeocodeProvider } from './geocode.js';
import { downloadImage } from './images.js';
import {
  importLibraryNote,
  listLibrary,
  readLibraryNote,
  setLibraryNoteHidden,
} from './library.js';
import type { LibraryCatalog, LibraryHideResult, LibraryImportResult } from './library.js';
import type { LlmClient } from './llm.js';
import { withLlmRetry } from './llm.js';
import { fetchPublicNote, resolveNoteUrl } from './link.js';
import { resolveDates, shanghaiDate, assembleTripPack, materialPlan } from './pack.js';
import {
  buildPlanPrompt,
  buildRepairPrompt,
  buildRevisionPrompt,
  buildRevisionRepairPrompt,
  guidePlanSchema,
  summarizeZodErrors,
} from './plan.js';
import type { GuidePlan } from './plan.js';
import type { DraftStore, SessionStore } from './store.js';
import type { GuideConfig, NoteRef, SessionStatus, XhsNote, XhsSearchResult, XhsSort } from './types.js';

export interface BuildPackRequest {
  cityAdminCode?: string;
  cityName?: string;
  startDate?: string;
  endDate?: string;
  title?: string;
  preference?: string;
  notes: NoteRef[];
  includeImages?: boolean;
  /** 仅测试/调用方显式覆盖时使用；正常请求由网关生成。 */
  tripId?: string;
}

export interface BuildPackResult {
  draftId: string;
  mode: 'ai' | 'material';
  pack: TripPack;
  issues: ValidationIssue[];
  warnings: string[];
  imagePaths: string[];
}

export interface AutoPlanRequest {
  cityAdminCode?: string;
  cityName?: string;
  startDate?: string;
  endDate?: string;
  title?: string;
  instruction?: string;
  includeImages?: boolean;
  tripId?: string;
}

export interface AutoPlanResult extends BuildPackResult {
  queries: string[];
  candidatesScanned: number;
  selectedNotes: Array<{
    noteId: string;
    title: string;
    author: string;
    stats: XhsNote['stats'];
    url: string;
  }>;
}

export interface RevisePackResult {
  pack: TripPack;
  issues: ValidationIssue[];
  warnings: string[];
}

export interface NoteImageFile {
  path: string;
  bytes: Uint8Array;
  contentType: string;
}

export interface GuideServiceDeps {
  config: GuideConfig;
  session: SessionStore;
  client: XhsApiClient;
  drafts: DraftStore;
  llm: LlmClient | null;
  geocoder?: GeocodeProvider | null;
  fetchImpl?: typeof fetch;
  closeSigner?: () => Promise<void>;
}

const MAX_NOTES = 12;

function normalizeName(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, '');
}

export class GuideService {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly deps: GuideServiceDeps) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
  }

  sessionStatus(): SessionStatus {
    return this.deps.session.status();
  }

  async setCookie(input: string): Promise<SessionStatus> {
    return this.deps.session.setCookie(input);
  }

  async clearCookie(): Promise<SessionStatus> {
    return this.deps.session.clear();
  }

  async verifySession(cookieOverride?: string | null): Promise<{ ok: true; session: SessionStatus }> {
    if (cookieOverride === undefined) await this.deps.client.verifySession();
    else await this.deps.client.verifySession(cookieOverride);
    return { ok: true, session: this.sessionStatus() };
  }

  async search(
    keyword: string,
    sort: XhsSort,
    page: number,
    pageSize: number,
    cookieOverride?: string | null,
  ): Promise<XhsSearchResult> {
    return cookieOverride === undefined
      ? this.deps.client.search(keyword, sort, page, pageSize)
      : this.deps.client.search(keyword, sort, page, pageSize, cookieOverride);
  }

  async resolveLink(input: string) {
    return resolveNoteUrl(input, { fetchImpl: this.fetchImpl, timeoutMs: this.deps.config.requestTimeoutMs });
  }

  async getNote(ref: NoteRef, cookieOverride?: string | null): Promise<XhsNote> {
    if (ref.library) {
      const root = this.requireLibraryDir();
      const noteId = ref.noteId?.trim() ?? '';
      if (!noteId) throw new GuideError('BAD_REQUEST', '本地素材引用需要 noteId');
      return readLibraryNote(root, ref.batchId, noteId);
    }
    const link = await this.resolveRef(ref);
    const cookie = cookieOverride === undefined ? this.deps.session.getCookie() : cookieOverride;
    if (cookie && cookieHasSession(cookie)) {
      try {
        return cookieOverride === undefined
          ? await this.deps.client.getNote(link.noteId, link.xsecToken, link.xsecSource || 'pc_search')
          : await this.deps.client.getNote(
              link.noteId,
              link.xsecToken,
              link.xsecSource || 'pc_search',
              cookieOverride,
            );
      } catch (error) {
        if (!isGuideError(error)) throw error;
        try {
          return await fetchPublicNote(link, {
            fetchImpl: this.fetchImpl,
            timeoutMs: this.deps.config.requestTimeoutMs,
            cookie,
          });
        } catch (pageError) {
          if (isGuideError(pageError) && pageError.code === 'PARSE_FAILED') {
            throw new GuideError(pageError.code, `${pageError.message}（接口错误：${error.message}）`, { cause: pageError });
          }
          throw pageError;
        }
      }
    }
    return fetchPublicNote(link, {
      fetchImpl: this.fetchImpl,
      timeoutMs: this.deps.config.requestTimeoutMs,
    });
  }

  async downloadNoteImages(
    ref: NoteRef,
    limit = 20,
    cookieOverride?: string | null,
  ): Promise<{ note: XhsNote; images: NoteImageFile[] }> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw new GuideError('BAD_REQUEST', 'limit 必须是 1-50 的整数');
    }
    const note = await this.getNote(ref, cookieOverride);
    const images: NoteImageFile[] = [];
    const cache = new Map<string, string>();
    let lastError: unknown;
    for (const [index, url] of note.images.slice(0, limit).entries()) {
      try {
        const downloaded = await downloadImage(url, {
          fetchImpl: this.fetchImpl,
          timeoutMs: this.deps.config.requestTimeoutMs,
        });
        const baseName = `${note.noteId}-${String(index + 1).padStart(2, '0')}.${downloaded.extension}`;
        const cacheKey = `${url}|${downloaded.extension}`;
        const path = cache.get(cacheKey) ?? `images/${baseName}`;
        cache.set(cacheKey, path);
        images.push({ path, bytes: new Uint8Array(downloaded.bytes), contentType: downloaded.contentType });
      } catch (error) {
        lastError = error;
      }
    }
    if (images.length === 0 && note.images.length > 0) {
      if (isGuideError(lastError)) throw lastError;
      throw new GuideError('NETWORK', '笔记图片下载失败', { cause: lastError });
    }
    return { note, images };
  }

  /** 读取本地素材库目录（正式素材 + 手动收藏，自动过滤已下架）。 */
  async libraryCatalog(): Promise<LibraryCatalog> {
    return listLibrary(this.requireLibraryDir());
  }

  /**
   * 用户手动粘贴小红书链接加入本地素材库。按 noteId 去重：
   * 已存在正式/手动条目时直接返回既有状态；原始抓取文件一旦存在不覆盖。
   */
  async importLibraryLink(input: {
    url: string;
    category?: string[] | string;
    batchId?: string;
  }): Promise<LibraryImportResult> {
    const root = this.requireLibraryDir();
    const url = input.url.trim();
    if (!url) throw new GuideError('BAD_REQUEST', '请粘贴小红书分享文案或链接');
    const link = await this.resolveLink(url);
    const note = await this.getNote({
      noteId: link.noteId,
      xsecToken: link.xsecToken,
      xsecSource: link.xsecSource,
      url: link.url,
    });
    return importLibraryNote(root, note, {
      ...(input.batchId ? { batchId: input.batchId } : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
    });
  }

  /** 下架/恢复素材库条目：只改 hidden 清单，不删除 notes、manifest 或原始抓取。 */
  async setLibraryNoteHidden(
    batchId: string,
    noteId: string,
    hidden: boolean,
    reason?: string,
  ): Promise<LibraryHideResult> {
    return setLibraryNoteHidden(this.requireLibraryDir(), batchId, noteId, hidden, reason);
  }

  private requireLibraryDir(): string {
    const root = this.deps.config.libraryDir;
    if (!root) {
      throw new GuideError(
        'NOT_FOUND',
        '网关未配置本地素材库。请设置 XHS_LIBRARY_DIR 指向 research/xhs-notes 后重启网关。',
      );
    }
    return root;
  }

  async buildPack(request: BuildPackRequest): Promise<BuildPackResult> {
    if (!Array.isArray(request.notes) || request.notes.length === 0) {
      throw new GuideError('BAD_REQUEST', '请至少选择一篇小红书笔记');
    }
    if (request.notes.length > MAX_NOTES) {
      throw new GuideError('LIMIT', `一次最多选择 ${MAX_NOTES} 篇笔记，避免素材超出模型上下文`);
    }
    const city = this.resolveCity(request.cityAdminCode, request.cityName);
    const unique: Array<{ note: XhsNote; ref: string }> = [];
    const seen = new Set<string>();
    const warnings: string[] = [];
    for (const ref of request.notes) {
      const note = await this.getNote(ref);
      if (seen.has(note.noteId)) {
        warnings.push(`重复笔记《${note.title.slice(0, 40)}》已合并。`);
        continue;
      }
      seen.add(note.noteId);
      unique.push({ note, ref: `n${unique.length + 1}` });
    }
    if (unique.length === 0) throw new GuideError('BAD_REQUEST', '没有可用的笔记素材');

    const today = shanghaiDate();
    const provisionalDates = resolveDates(
      { startDate: request.startDate, endDate: request.endDate },
      0,
      today,
    );
    const dayHint = provisionalDates.dayCount;
    const prompt = buildPlanPrompt({
      cityName: city.name,
      province: city.province,
      startDate: provisionalDates.startDate,
      endDate: provisionalDates.endDate,
      dayCount: Math.min(dayHint, 30),
      preference: (request.preference ?? '').trim().slice(0, 1000),
      notes: unique,
    });

    let plan: GuidePlan;
    let mode: BuildPackResult['mode'];
    if (!this.deps.llm) {
      plan = materialPlan(city.name, unique);
      mode = 'material';
      warnings.push('未配置 AI 模型：当前仅生成素材草稿，没有路线、景点和美食。');
    } else {
      mode = 'ai';
      plan = await this.generatePlan(prompt);
    }

    const finalDates = resolveDates(
      { startDate: request.startDate, endDate: request.endDate },
      plan.days.length,
      today,
    );
    if (finalDates.adjusted) {
      warnings.push(`未指定完整日期，已默认 ${finalDates.startDate} 至 ${finalDates.endDate}；可在 App 中修改。`);
    }
    if (finalDates.startDate !== provisionalDates.startDate || finalDates.endDate !== provisionalDates.endDate) {
      warnings.push(`日期范围根据攻略天数调整为 ${finalDates.startDate} 至 ${finalDates.endDate}。`);
    }

    const sourceFiles: Record<string, string[]> = {};
    const downloadedImages: Record<string, Uint8Array> = {};
    const imagePaths: string[] = [];
    if (request.includeImages !== false) {
      for (const [index, entry] of unique.entries()) {
        const url = entry.note.cover ?? entry.note.images[0];
        if (!url) continue;
        try {
          const downloaded = await downloadImage(url, {
            fetchImpl: this.fetchImpl,
            timeoutMs: this.deps.config.requestTimeoutMs,
          });
          const imagePath = `images/xhs-source-${index + 1}.${downloaded.extension}`;
          sourceFiles[entry.ref] = [imagePath];
          imagePaths.push(imagePath);
          downloadedImages[imagePath] = new Uint8Array(downloaded.bytes);
        } catch {
          warnings.push(`《${entry.note.title.slice(0, 40)}》的封面未能下载，草稿仍会保留文字与来源链接。`);
        }
      }
    } else {
      warnings.push('本次未下载来源图片，草稿仅包含文字与链接。');
    }
    const coordinates: Record<string, [number, number]> = {};
    if (this.deps.geocoder) {
      for (const poi of plan.pois) {
        const point = await this.deps.geocoder.lookup(poi.name, city.name).catch(() => null);
        if (point) coordinates[poi.name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, '')] = [point.lng, point.lat];
      }
    }
    if (plan.pois.length > 0) {
      if (!this.deps.geocoder) {
        warnings.push('地点坐标为待补充状态（未配置高德地理编码，不虚构坐标）；可在 App 中补充。');
      } else {
        const missing = plan.pois.filter(
          (poi) => !coordinates[poi.name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, '')],
        ).length;
        if (missing > 0) warnings.push(`${missing} 个地点未找到可靠坐标，保持待补充状态；可在 App 中补充。`);
      }
    }

    const assembled = assembleTripPack({
      city,
      startDate: finalDates.startDate,
      endDate: finalDates.endDate,
      title: request.title,
      plan,
      notes: unique,
      sourceFiles,
      coordinates,
      today,
      tripId: request.tripId,
    });
    const allWarnings = [...new Set([...warnings, ...assembled.warnings])];
    await this.deps.drafts.save(assembled.pack, downloadedImages);
    return {
      draftId: assembled.pack.trip.id,
      mode,
      pack: assembled.pack,
      issues: assembled.issues,
      warnings: allWarnings,
      imagePaths,
    };
  }

  /**
   * “只下指令，AI 自己去查”：按城市与诉求生成有限查询，组合最新/最热结果，
   * 做相关性与类型均衡筛选，再把选中的（最多 10 篇）交给规划模型。
   */
  async autoPlan(request: AutoPlanRequest): Promise<AutoPlanResult> {
    if (!this.deps.llm) {
      throw new GuideError('LLM_NOT_CONFIGURED', '自动做攻略需要先在网关配置 AI 模型（XHS_LLM_*）');
    }
    if (!this.deps.client.hasSession()) {
      throw new GuideError('UNAUTHENTICATED', '自动查小红书需要先登录小红书；也可以手动粘贴笔记链接。');
    }
    const city = this.resolveCity(request.cityAdminCode, request.cityName);
    const instruction = (request.instruction ?? '').trim().slice(0, 500);
    const today = shanghaiDate();
    const provisional = resolveDates({ startDate: request.startDate, endDate: request.endDate }, 0, today);
    const days = Math.max(1, Math.min(provisional.dayCount, 15));
    const queries: Array<{ query: string; sort: XhsSort; kind: 'route' | 'food' | 'spot' | 'planning' | 'intent' }> = [
      { query: `${city.name} ${days}天 路线`, sort: 'latest', kind: 'route' },
      { query: `${city.name} 美食 推荐`, sort: 'popular', kind: 'food' },
      { query: `${city.name} 景点 攻略`, sort: 'popular', kind: 'spot' },
      { query: `${city.name} 交通 住宿 避坑`, sort: 'latest', kind: 'planning' },
    ];
    if (instruction) {
      queries.push({
        query: `${city.name} ${instruction}`.slice(0, 78),
        sort: 'popular',
        kind: 'intent',
      });
    }

    interface Candidate {
      note: XhsNote;
      kinds: Set<typeof queries[number]['kind']>;
      score: number;
    }
    const candidates = new Map<string, Candidate>();
    const warnings: string[] = [];
    let succeeded = 0;
    let lastError: unknown;
    for (const item of queries) {
      try {
        const result = await this.deps.client.search(item.query, item.sort, 1, 10);
        succeeded += 1;
        for (const note of result.notes) {
          const current = candidates.get(note.noteId) ?? { note, kinds: new Set(), score: 0 };
          current.kinds.add(item.kind);
          current.note = current.note.stats.liked + current.note.stats.collected >= note.stats.liked + note.stats.collected ? current.note : note;
          candidates.set(note.noteId, current);
        }
      } catch (error) {
        lastError = error;
        if (isGuideError(error) && (error.code === 'UNAUTHENTICATED' || error.code === 'RISK_CONTROL')) throw error;
        warnings.push(`搜索“${item.query}”失败，已跳过该组结果。`);
      }
    }
    if (succeeded === 0) {
      if (isGuideError(lastError)) throw lastError;
      throw new GuideError('NETWORK', '自动搜索没有成功，请检查网关网络后重试', { cause: lastError });
    }
    if (candidates.size === 0) throw new GuideError('NOT_FOUND', '没有搜到相关笔记，可以换一种说法或手动粘贴链接');

    const intentWords = instruction
      .split(/[\s，。,.!?！？;；:：、]+/u)
      .map((word) => word.trim())
      .filter((word) => word.length >= 2 && word.length <= 12)
      .slice(0, 8);
    const now = Date.now();
    for (const candidate of candidates.values()) {
      const haystack = `${candidate.note.title} ${candidate.note.desc} ${candidate.note.tags.join(' ')}`.toLowerCase();
      let score = 0;
      if (haystack.includes(city.name.toLowerCase())) score += 2;
      for (const word of intentWords) if (haystack.includes(word.toLowerCase())) score += 1.2;
      if (/路线|行程|\d+\s*天|几日/.test(haystack)) score += 0.8;
      if (/美食|火锅|小面|小吃|吃什么|探店|餐厅/.test(haystack)) score += 0.8;
      if (/避坑|预约|交通|住宿|地铁/.test(haystack)) score += 0.4;
      score += Math.min(2.5, Math.log10(1 + candidate.note.stats.liked + candidate.note.stats.collected * 1.5) / 2);
      if (candidate.note.publishedAt) {
        const ageDays = (now - Date.parse(candidate.note.publishedAt)) / 86_400_000;
        if (ageDays >= 0 && ageDays <= 180) score += 0.7 * (1 - ageDays / 240);
      }
      if (/拼团|低价团|旅行社|导游/.test(haystack) && !/自由行|亲测|攻略/.test(haystack)) score -= 2;
      candidate.score = score;
    }

    const cityMatched = [...candidates.values()].filter((candidate) =>
      `${candidate.note.title} ${candidate.note.desc} ${candidate.note.tags.join(' ')}`.includes(city.name),
    );
    const pool = cityMatched.length >= 3 ? cityMatched : [...candidates.values()];
    const quotas: Array<{ kind: typeof queries[number]['kind']; count: number }> = [
      { kind: 'route', count: 3 },
      { kind: 'food', count: 3 },
      { kind: 'planning', count: 2 },
      { kind: 'spot', count: 2 },
      { kind: 'intent', count: 1 },
    ];
    const selected: Candidate[] = [];
    const selectedIds = new Set<string>();
    const take = (candidate: Candidate) => {
      if (selected.length >= 10 || selectedIds.has(candidate.note.noteId)) return;
      selected.push(candidate);
      selectedIds.add(candidate.note.noteId);
    };
    for (const { kind, count } of quotas) {
      const bucket = pool
        .filter((candidate) => candidate.kinds.has(kind))
        .sort((a, b) => b.score - a.score || b.note.stats.liked - a.note.stats.liked);
      for (const candidate of bucket.slice(0, count)) take(candidate);
    }
    for (const candidate of [...pool].sort((a, b) => b.score - a.score)) {
      if (selected.length >= 10) break;
      take(candidate);
    }

    const result = await this.buildPack({
      cityAdminCode: city.adminCode,
      ...(request.startDate ? { startDate: request.startDate } : {}),
      ...(request.endDate ? { endDate: request.endDate } : {}),
      ...(request.title ? { title: request.title } : {}),
      ...(instruction ? { preference: instruction } : {}),
      ...(request.includeImages === false ? { includeImages: false } : {}),
      ...(request.tripId ? { tripId: request.tripId } : {}),
      notes: selected.map((candidate) => ({
        noteId: candidate.note.noteId,
        xsecToken: candidate.note.xsecToken,
        xsecSource: candidate.note.xsecSource,
      })),
    });
    return {
      ...result,
      warnings: [...new Set([...warnings, ...result.warnings])],
      queries: queries.map((item) => item.query),
      candidatesScanned: candidates.size,
      selectedNotes: selected.map((candidate) => ({
        noteId: candidate.note.noteId,
        title: candidate.note.title,
        author: candidate.note.author.name,
        stats: candidate.note.stats,
        url: candidate.note.url,
      })),
    };
  }

  /**
   * 对已有攻略生成 AI 修改提案。这里不保存草稿、不改本地数据；
   * 手机端拿到提案后先展示 diff，用户确认后才应用到草稿。
   */
  async revisePack(input: unknown, instructionInput: string): Promise<RevisePackResult> {
    if (!this.deps.llm) {
      throw new GuideError('LLM_NOT_CONFIGURED', 'AI 修改攻略需要先在网关配置 AI 模型（XHS_LLM_*）');
    }
    const instruction = instructionInput.trim().slice(0, 1000);
    if (!instruction) throw new GuideError('BAD_REQUEST', '请填写希望 AI 如何修改这份攻略');
    const inputValidation = validateTripPack(input, { cityExists: hasCityAdminCode });
    if (!inputValidation.ok || !inputValidation.pack) {
      const messages = inputValidation.issues
        .filter((issue) => issue.severity === 'error')
        .map((issue) => `${issue.path}: ${issue.message}`)
        .slice(0, 8);
      throw new GuideError('PACK_INVALID', `当前攻略未通过 Trip Pack 校验，无法交给 AI 修改：${messages.join('；')}`);
    }
    const original = inputValidation.pack;
    const prompt = buildRevisionPrompt(original, instruction);
    const first = await this.completeRevisionJson(prompt, '模型服务调用失败');
    const firstCheck = this.validateRevisionProposal(first, original);
    if (firstCheck.pack) {
      return {
        pack: firstCheck.pack,
        issues: firstCheck.issues,
        warnings: ['AI 修改目前只是提案，尚未写入本机；请核对差异后再应用或保存。'],
      };
    }
    let repaired: unknown;
    try {
      repaired = await withLlmRetry(() =>
        this.deps.llm!.completeJson(
          buildRevisionRepairPrompt(prompt, JSON.stringify(first), firstCheck.errors),
        ),
      );
    } catch (error) {
      if (isGuideError(error)) throw error;
      throw new GuideError('LLM_OUTPUT_INVALID', '模型修正 Trip Pack JSON 失败', { cause: error });
    }
    const secondCheck = this.validateRevisionProposal(repaired, original);
    if (!secondCheck.pack) {
      throw new GuideError(
        'LLM_OUTPUT_INVALID',
        `模型两次返回的 Trip Pack 都不符合约定：${secondCheck.errors.join('；')}`,
      );
    }
    return {
      pack: secondCheck.pack,
      issues: secondCheck.issues,
      warnings: ['AI 修改目前只是提案，尚未写入本机；请核对差异后再应用或保存。'],
    };
  }

  private async completeRevisionJson(prompt: string, failureMessage: string): Promise<unknown> {
    try {
      return await withLlmRetry(() => this.deps.llm!.completeJson(prompt));
    } catch (error) {
      if (isGuideError(error)) throw error;
      throw new GuideError('LLM_OUTPUT_INVALID', failureMessage, { cause: error });
    }
  }

  private validateRevisionProposal(
    output: unknown,
    original: TripPack,
  ): { pack?: TripPack; issues: ValidationIssue[]; errors: string[] } {
    const validation = validateTripPack(output, { cityExists: hasCityAdminCode });
    const errors = validation.issues
      .filter((issue) => issue.severity === 'error')
      .map((issue) => `${issue.code} ${issue.path}: ${issue.message}`);
    if (!validation.ok || !validation.pack) return { issues: validation.issues, errors };

    const candidate = validation.pack;
    candidate.schemaVersion = original.schemaVersion;
    candidate.revision = original.revision;
    candidate.trip.id = original.trip.id;
    candidate.trip.status = original.trip.status;
    candidate.city = original.city;
    candidate.meta = original.meta;

    const availableImages = new Set<string>();
    for (const source of original.sources) for (const file of source.files) availableImages.add(file);
    for (const poi of original.pois) if (poi.photo) availableImages.add(poi.photo);
    for (const food of original.foods) if (food.photo) availableImages.add(food.photo);
    const originalPois = new Map(original.pois.map((poi) => [poi.id, poi]));
    const originalFoods = new Map(original.foods.map((food) => [food.poiId ?? '', food]));
    const originalSources = new Map(original.sources.map((source) => [source.id, source]));
    for (const source of candidate.sources) {
      const before = originalSources.get(source.id);
      source.files = before ? [...before.files] : source.files.filter((file) => availableImages.has(file));
    }
    for (const poi of candidate.pois) {
      const before = originalPois.get(poi.id);
      if (before) poi.photo = before.photo;
      else if (poi.photo && !availableImages.has(poi.photo)) poi.photo = null;
    }
    for (const food of candidate.foods) {
      const before = food.poiId ? originalFoods.get(food.poiId) : undefined;
      if (before) food.photo = before.photo;
      else if (food.photo && !availableImages.has(food.photo)) food.photo = null;
    }

    const checked = validateTripPack(candidate, { cityExists: hasCityAdminCode });
    const finalErrors = checked.issues
      .filter((issue) => issue.severity === 'error')
      .map((issue) => `${issue.code} ${issue.path}: ${issue.message}`);
    if (!checked.ok || !checked.pack) return { issues: checked.issues, errors: finalErrors };
    return { pack: checked.pack, issues: checked.issues, errors: [] };
  }

  private async generatePlan(prompt: string): Promise<GuidePlan> {
    const llm = this.deps.llm;
    if (!llm) throw new GuideError('LLM_NOT_CONFIGURED', '尚未配置 AI 模型');
    let output: unknown;
    try {
      output = await withLlmRetry(() => llm.completeJson(prompt));
    } catch (error) {
      if (isGuideError(error)) throw error;
      throw new GuideError('LLM_OUTPUT_INVALID', '模型服务调用失败', { cause: error });
    }
    const first = guidePlanSchema.safeParse(output);
    if (first.success) return first.data;
    const errors = summarizeZodErrors(first.error);
    let repaired: unknown;
    try {
      repaired = await withLlmRetry(() =>
        llm.completeJson(buildRepairPrompt(prompt, JSON.stringify(output), errors)),
      );
    } catch (error) {
      if (isGuideError(error)) throw error;
      throw new GuideError('LLM_OUTPUT_INVALID', '模型修正 JSON 失败', { cause: error });
    }
    const second = guidePlanSchema.safeParse(repaired);
    if (second.success) return second.data;
    throw new GuideError(
      'LLM_OUTPUT_INVALID',
      `模型两次返回的攻略结构都不符合约定：${summarizeZodErrors(second.error).join('；')}`,
    );
  }

  private resolveCity(adminCode: string | undefined, cityName: string | undefined): CityDictionaryEntry {
    const code = adminCode?.trim();
    if (code) {
      const city = getCityByAdminCode(code);
      if (city) return city;
      throw new GuideError('BAD_REQUEST', `城市代码 ${code} 不在内地地级及以上城市字典中`);
    }
    const keyword = normalizeName(cityName ?? '');
    if (!keyword) throw new GuideError('BAD_REQUEST', '请提供目的地城市');
    const matches = listCities().filter(
      (item) => normalizeName(item.name) === keyword || normalizeName(item.fullName) === keyword,
    );
    if (matches.length === 1) return matches[0]!;
    if (matches.length === 0) throw new GuideError('BAD_REQUEST', `未找到城市“${cityName}”，请从城市字典选择`);
    throw new GuideError('BAD_REQUEST', `城市名“${cityName}”对应多个行政区，请提供 cityAdminCode`);
  }

  private async resolveRef(ref: NoteRef) {
    if (ref.url) {
      return resolveNoteUrl(ref.url, { fetchImpl: this.fetchImpl, timeoutMs: this.deps.config.requestTimeoutMs });
    }
    const noteId = ref.noteId?.trim() ?? '';
    if (!/^[0-9a-fA-F]{24}$/.test(noteId)) {
      throw new GuideError('BAD_REQUEST', '笔记引用需要 url 或 24 位 noteId');
    }
    const xsecToken = ref.xsecToken ?? '';
    const xsecSource = ref.xsecSource ?? (xsecToken ? 'pc_search' : '');
    const params = new URLSearchParams();
    if (xsecToken) params.set('xsec_token', xsecToken);
    if (xsecSource) params.set('xsec_source', xsecSource);
    const query = params.toString();
    return {
      noteId,
      xsecToken,
      xsecSource,
      url: `https://www.xiaohongshu.com/explore/${noteId}${query ? `?${query}` : ''}`,
    };
  }

  async getDraft(id: string) {
    return this.deps.drafts.read(id);
  }

  async getDraftZip(id: string): Promise<Uint8Array> {
    return this.deps.drafts.zip(id);
  }

  async deleteDraft(id: string): Promise<void> {
    await this.deps.drafts.delete(id);
  }

  async close(): Promise<void> {
    await this.deps.closeSigner?.();
  }
}
