import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cookieHasSession } from './cookie.js';
import { GuideError, isGuideError } from './errors.js';
import type { GraphChatService } from './graph-chat.js';
import type { GraphFeedService } from './graph-feed.js';
import type { LlmToolDefinition } from './llm.js';
import type { GuideConfig, NoteRef, XhsNote, XhsSearchResult, XhsSort } from './types.js';

export interface SkillInfo {
  name: string;
  description: string;
  when: string;
  content: string;
}

export interface SkillRegistry {
  list(): SkillInfo[];
  get(name: string): SkillInfo | null;
}

function parseFrontmatter(text: string): { meta: Record<string, string>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) return { meta: {}, body: text.trim() };
  const meta: Record<string, string> = {};
  for (const line of (match[1] ?? '').split(/\r?\n/)) {
    const index = line.indexOf(':');
    if (index <= 0) continue;
    const key = line.slice(0, index).trim();
    const value = line.slice(index + 1).trim();
    if (key) meta[key] = value;
  }
  return { meta, body: (match[2] ?? '').trim() };
}

/** 技能 = 按需加载的说明文档；system prompt 只放名称与描述。 */
export function loadSkillRegistry(dir?: string): SkillRegistry {
  const skillsDir =
    dir ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills');
  const skills: SkillInfo[] = [];
  if (existsSync(skillsDir)) {
    for (const file of readdirSync(skillsDir).filter((name) => name.endsWith('.md')).sort()) {
      try {
        const raw = readFileSync(path.join(skillsDir, file), 'utf8');
        const { meta, body } = parseFrontmatter(raw);
        const name = meta.name || file.replace(/\.md$/, '');
        const firstLine = body.split(/\r?\n/).find((line) => line.trim()) ?? '';
        skills.push({
          name,
          description: meta.description || firstLine.replace(/^#+\s*/, ''),
          when: meta.when || '',
          content: body,
        });
      } catch {
        // 单个技能读取失败不阻塞其余技能。
      }
    }
  }
  return {
    list: () => skills.slice(),
    get: (name: string) => skills.find((skill) => skill.name === name) ?? null,
  };
}

export interface AgentToolResult {
  ok: boolean;
  summary: string;
  data?: unknown;
}

export interface AgentTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  execute(
    args: Record<string, unknown>,
    signal?: AbortSignal,
    context?: AgentToolContext,
  ): Promise<AgentToolResult>;
}

export interface AgentToolContext {
  /** 当前会话所属的用户标识；用于取该用户自己的小红书登录态。 */
  userId?: string;
}

export interface AgentXhsDeps {
  search(
    keyword: string,
    sort: XhsSort,
    page: number,
    pageSize: number,
    cookie: string | null,
  ): Promise<XhsSearchResult>;
  getNote(ref: NoteRef, cookie: string | null): Promise<XhsNote>;
  cookieFor(userId?: string): Promise<string | null>;
}

export interface AgentToolDeps {
  config: GuideConfig;
  feed: Pick<GraphFeedService, 'submit' | 'getJob'>;
  chat: Pick<GraphChatService, 'planRoutes'>;
  skills: SkillRegistry;
  xhs?: AgentXhsDeps;
}

interface GraphDb {
  close(): void;
}

interface GraphLib {
  openGraph(dbPath?: string): GraphDb;
  cityNames(db: GraphDb): string[];
  listRoutes(db: GraphDb, city?: string | null): Array<{ city?: string; route?: string; name?: string }>;
  searchNodes(db: GraphDb, query: string, limit?: number): unknown[];
  routeCard(db: GraphDb, query: string): { name?: string; stops?: unknown[]; [key: string]: unknown };
}

async function loadGraphLib(config: GuideConfig): Promise<GraphLib> {
  const file = path.join(config.graphRepoRoot, 'tools', 'graph', 'lib.mjs');
  try {
    return (await import(pathToFileURL(file).href)) as GraphLib;
  } catch {
    throw new GuideError('CONFIG', '图库查询模块无法加载，请检查网关的 graph.repoRoot 配置');
  }
}

async function withDb<T>(config: GuideConfig, task: (lib: GraphLib, db: GraphDb) => T): Promise<T> {
  const lib = await loadGraphLib(config);
  const dbPath = path.join(config.graphRepoRoot, 'data', 'graph', 'graph.db');
  let db: GraphDb;
  try {
    db = lib.openGraph(dbPath);
  } catch {
    throw new GuideError('NOT_FOUND', '图库还没有初始化，请先投喂一篇攻略');
  }
  try {
    return task(lib, db);
  } finally {
    db.close();
  }
}

function textArg(args: Record<string, unknown>, key: string, max: number): string {
  const value = args[key];
  if (typeof value !== 'string' || !value.trim()) throw new GuideError('BAD_REQUEST', `缺少参数 ${key}`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new GuideError('LIMIT', `参数 ${key} 过长`);
  return trimmed;
}

function errorMessage(error: unknown): string {
  if (isGuideError(error)) return error.message;
  return '工具执行失败，请稍后重试';
}

function cut(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function optionalTextArg(args: Record<string, unknown>, key: string, max: number): string {
  const value = args[key];
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new GuideError('BAD_REQUEST', `参数 ${key} 必须是字符串`);
  return value.trim().slice(0, max);
}

/**
 * 旅行 Agent 工具注册表。工具只读写网关图库/投喂队列；
 * 写图库只能通过 feed → ingest 管线，不能绕过。
 */
export function createAgentTools(deps: AgentToolDeps): AgentTool[] {
  const tools: AgentTool[] = [
    {
      name: 'list_cities',
      description: '列出图库中已有路线的城市及路线数量。用户提到城市时先用它确认图库是否覆盖。',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      async execute() {
        return withDb(deps.config, (lib, db) => {
          const cities = lib.cityNames(db);
          const counts = new Map<string, number>();
          for (const route of lib.listRoutes(db)) {
            const city = typeof route.city === 'string' ? route.city : '';
            if (city) counts.set(city, (counts.get(city) ?? 0) + 1);
          }
          const rows = cities.map((city) => ({ city, routeCount: counts.get(city) ?? 0 }));
          return {
            ok: true,
            summary: rows.length
              ? rows.map((row) => `${row.city}（${row.routeCount} 条路线）`).join('、')
              : '图库中还没有任何城市的路线',
            data: { cities: rows },
          };
        });
      },
    },
    {
      name: 'search_routes',
      description:
        '根据自然语言路线需求规划按天方案。query 写清城市、天数、住宿、偏好；返回 route-plan 结构化方案。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '例如：重庆3天，少走路，想吃火锅，住解放碑' },
        },
        required: ['query'],
        additionalProperties: false,
      },
      async execute(args) {
        const query = textArg(args, 'query', 2000);
        const result = await deps.chat.planRoutes(query);
        return { ok: true, summary: result.answer, data: result };
      },
    },
    {
      name: 'search_graph',
      description: '按关键词搜索图库里的地点/美食/区域节点，返回名称、类型、城市与标签。',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: '地点、美食或区域关键词' } },
        required: ['query'],
        additionalProperties: false,
      },
      async execute(args) {
        const query = textArg(args, 'query', 100);
        return withDb(deps.config, (lib, db) => {
          const rows = lib.searchNodes(db, query, 8);
          return {
            ok: true,
            summary: rows.length
              ? `匹配 ${rows.length} 个节点：${rows
                  .map((row) => {
                    const item = row as { name?: string; type?: string };
                    return `${item.name ?? ''}（${item.type ?? ''}）`;
                  })
                  .join('、')}`
              : `图库中没有匹配「${query}」的地点`,
            data: { nodes: rows },
          };
        });
      },
    },
    {
      name: 'search_xhs',
      description:
        '用关键词搜索小红书旅行攻略/美食/路线笔记，返回标题、作者、互动数据、链接与 noteId。用户想找小红书上的最新攻略、热门攻略或让你“搜小红书”时调用；搜索需要用户已登录小红书，未登录时工具会返回 loginRequired。',
      parameters: {
        type: 'object',
        properties: {
          keyword: { type: 'string', description: '搜索关键词，例如：重庆 火锅 两天 攻略' },
          sort: { type: 'string', enum: ['general', 'latest', 'popular'], description: '排序：综合/最新/最多点赞' },
          limit: { type: 'integer', minimum: 1, maximum: 10, description: '返回条数，默认 6，最多 10' },
        },
        required: ['keyword'],
        additionalProperties: false,
      },
      async execute(args, _signal, context) {
        if (!deps.xhs) return { ok: false, summary: '小红书搜索暂不可用' };
        try {
          const keyword = textArg(args, 'keyword', 80);
          const sort: XhsSort =
            args.sort === 'latest' || args.sort === 'popular' || args.sort === 'general' ? args.sort : 'general';
          const rawLimit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.floor(args.limit) : 6;
          const limit = Math.max(1, Math.min(10, rawLimit));
          const cookie = await deps.xhs.cookieFor(context?.userId);
          if (!cookie || !cookieHasSession(cookie)) {
            return {
              ok: false,
              summary: '需要先登录小红书才能搜索。请告诉用户打开小红书登录入口完成登录后再试。',
              data: { loginRequired: true },
            };
          }
          const result = await deps.xhs.search(keyword, sort, 1, limit, cookie);
          const notes = result.notes.slice(0, limit).map((note) => ({
            noteId: note.noteId,
            title: note.title,
            author: note.author.name,
            liked: note.stats.liked,
            collected: note.stats.collected,
            commented: note.stats.commented,
            publishedAt: note.publishedAt,
            tags: note.tags.slice(0, 6),
            url: note.url,
            xsecToken: note.xsecToken,
            xsecSource: note.xsecSource,
          }));
          const list = notes
            .map(
              (note, index) =>
                `${index + 1}. ${note.title || '（无标题）'}（${note.author || '未知作者'}，赞 ${note.liked}，藏 ${note.collected}）\n   ${note.url}`,
            )
            .join('\n');
          return {
            ok: true,
            summary: notes.length
              ? `在小红书搜索「${keyword}」找到 ${notes.length} 篇：\n${list}\n需要正文与细节时，对选中的笔记调用 read_xhs_note。`
              : `小红书没有返回「${keyword}」的搜索结果。`,
            data: { loginRequired: false, keyword, sort, notes },
          };
        } catch (error) {
          return {
            ok: false,
            summary: errorMessage(error),
            ...(isGuideError(error) && error.code === 'UNAUTHENTICATED' ? { data: { loginRequired: true } } : {}),
          };
        }
      },
    },
    {
      name: 'read_xhs_note',
      description:
        '读取一篇小红书笔记的标题、正文、互动数据与来源链接。参数传搜索结果里的 url（推荐）或 noteId；需要登录态才能稳定读取完整正文。',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '小红书笔记链接（可使用 search_xhs 返回的 url）' },
          noteId: { type: 'string', description: '笔记 noteId；与 url 二选一' },
          xsecToken: { type: 'string', description: '可选，搜索结果的 xsecToken' },
          xsecSource: { type: 'string', description: '可选，xsec 来源，默认 pc_search' },
        },
        additionalProperties: false,
      },
      async execute(args, _signal, context) {
        if (!deps.xhs) return { ok: false, summary: '小红书读取暂不可用' };
        try {
          const url = optionalTextArg(args, 'url', 1000);
          const noteId = optionalTextArg(args, 'noteId', 80);
          if (!url && !noteId) return { ok: false, summary: '需要提供小红书链接或 noteId' };
          const xsecToken = optionalTextArg(args, 'xsecToken', 500);
          const xsecSource = optionalTextArg(args, 'xsecSource', 40);
          const ref: NoteRef = {
            ...(url ? { url } : {}),
            ...(noteId ? { noteId } : {}),
            ...(xsecToken ? { xsecToken } : {}),
            ...(xsecSource ? { xsecSource } : {}),
          };
          const cookie = await deps.xhs.cookieFor(context?.userId);
          const note = await deps.xhs.getNote(ref, cookie);
          return {
            ok: true,
            summary: [
              `标题：${note.title || '（无标题）'}`,
              `作者：${note.author.name || '未知作者'}`,
              `来源：${note.url}`,
              `互动：赞 ${note.stats.liked} / 藏 ${note.stats.collected} / 评 ${note.stats.commented}`,
              `正文：`,
              cut(note.desc, 3000) || '（无正文）',
            ].join('\n'),
            data: {
              note: {
                noteId: note.noteId,
                title: note.title,
                author: note.author.name,
                stats: note.stats,
                url: note.url,
                publishedAt: note.publishedAt,
                tags: note.tags,
                imageCount: note.images.length,
              },
            },
          };
        } catch (error) {
          return {
            ok: false,
            summary: errorMessage(error),
            ...(isGuideError(error) && error.code === 'UNAUTHENTICATED' ? { data: { loginRequired: true } } : {}),
          };
        }
      },
    },
    {
      name: 'get_route',
      description: '按路线 id 或名称获取完整路线卡（站点、时间、交通、看点、美食）。',
      parameters: {
        type: 'object',
        properties: { routeId: { type: 'string', description: '路线 id 或路线名称' } },
        required: ['routeId'],
        additionalProperties: false,
      },
      async execute(args) {
        const routeId = textArg(args, 'routeId', 200);
        return withDb(deps.config, (lib, db) => {
          let route: { name?: string; stops?: unknown[] };
          try {
            route = lib.routeCard(db, routeId);
          } catch {
            throw new GuideError('NOT_FOUND', `找不到路线：${routeId}`);
          }
          return {
            ok: true,
            summary: `${route.name ?? routeId}，共 ${route.stops?.length ?? 0} 站`,
            data: { route },
          };
        });
      },
    },
    {
      name: 'feed_xhs_note',
      description:
        '把一篇小红书攻略链接提交到投喂队列（去重；需要网关配置支持图片的模型）。只在用户提供小红书链接时调用，一次一篇。',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string', description: '小红书完整链接或 xhslink 短链' } },
        required: ['url'],
        additionalProperties: false,
      },
      async execute(args, _signal, context) {
        const url = textArg(args, 'url', 1000);
        try {
          /* 有小红书会话依赖时，投喂必须使用当前用户自己的登录态（无登录则为 null，走免登录兜底）。 */
          const submitOptions = deps.xhs
            ? { cookie: await deps.xhs.cookieFor(context?.userId).catch(() => null) }
            : undefined;
          const result = submitOptions
            ? await deps.feed.submit(url, submitOptions)
            : await deps.feed.submit(url);
          if (!result.duplicate) {
            return {
              ok: true,
              summary: `已进入投喂队列，任务 ${result.job.id}，正在读取正文与图片。`,
              data: { feed: result },
            };
          }
          if ('articleId' in result) {
            return {
              ok: true,
              summary: `这篇攻略已在图库里，共 ${result.routeCount} 条路线，可直接搜索。`,
              data: { feed: result },
            };
          }
          return {
            ok: true,
            summary: `这篇攻略正在处理中（任务 ${result.job.id}）。`,
            data: { feed: result },
          };
        } catch (error) {
          return { ok: false, summary: errorMessage(error) };
        }
      },
    },
    {
      name: 'get_feed_job',
      description: '查询小红书投喂任务的状态（queued/reading/extracting/storing/done/failed）。',
      parameters: {
        type: 'object',
        properties: { jobId: { type: 'string', description: '投喂任务 id' } },
        required: ['jobId'],
        additionalProperties: false,
      },
      async execute(args) {
        const jobId = textArg(args, 'jobId', 100);
        try {
          const job = await deps.feed.getJob(jobId);
          return {
            ok: true,
            summary: `投喂任务状态：${job.status}${job.error?.message ? `（${job.error.message}）` : ''}`,
            data: { job },
          };
        } catch (error) {
          return { ok: false, summary: errorMessage(error) };
        }
      },
    },
    {
      name: 'load_skill',
      description: '按名称加载技能说明全文。可用技能见系统提示中的技能列表。',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string', description: '技能名称，例如 route-planning' } },
        required: ['name'],
        additionalProperties: false,
      },
      async execute(args) {
        const name = textArg(args, 'name', 80);
        const skill = deps.skills.get(name);
        if (!skill) return { ok: false, summary: `没有名为 ${name} 的技能` };
        return { ok: true, summary: skill.content, data: { name: skill.name } };
      },
    },
  ];
  return tools;
}

export function toLlmToolDefinitions(tools: readonly AgentTool[]): LlmToolDefinition[] {
  return tools.map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }));
}
