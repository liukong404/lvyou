import { isLocalAgentError, LocalAgentError } from './errors';
import type { AbortSignalLike } from './abort';
import type { LlmToolDefinition } from './llm';
import { planLocalRoutes } from './planning';
import type { SkillRegistry } from './skills';
import { cities, findRoute, routesForCity } from '../services/graph-search';
import type { XhsToolService } from './xhs/service';
import type { XhsSort } from './xhs/types';
import type { LocalGraphFeedService } from './feed';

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
    signal?: AbortSignalLike,
  ): Promise<AgentToolResult>;
}

function textArg(args: Record<string, unknown>, key: string, max: number): string {
  const value = args[key];
  if (typeof value !== 'string' || !value.trim()) {
    throw new LocalAgentError('BAD_REQUEST', `缺少参数 ${key}`);
  }
  const trimmed = value.trim();
  if (trimmed.length > max) {
    throw new LocalAgentError('LIMIT', `参数 ${key} 过长`);
  }
  return trimmed;
}

function optionalTextArg(
  args: Record<string, unknown>,
  key: string,
  max: number,
): string {
  const value = args[key];
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw new LocalAgentError('BAD_REQUEST', `参数 ${key} 必须是字符串`);
  }
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length > max) throw new LocalAgentError('LIMIT', `参数 ${key} 过长`);
  return trimmed;
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function verificationUrlFor(args: Record<string, unknown>): string {
  const rawUrl = typeof args.url === 'string' ? args.url.trim() : '';
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  const noteId = typeof args.noteId === 'string' ? args.noteId.trim() : '';
  if (/^[0-9a-fA-F]{24}$/.test(noteId)) {
    return `https://www.xiaohongshu.com/explore/${noteId}`;
  }
  const keyword = typeof args.keyword === 'string' ? args.keyword.trim() : '';
  if (keyword) {
    return `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword)}`;
  }
  return 'https://www.xiaohongshu.com/';
}

interface NodeRow {
  id: string;
  name: string;
  type: string;
  city: string;
  kinds: string[];
}

function searchNodes(query: string, limit: number): NodeRow[] {
  const needle = query.toLowerCase();
  const rows = new Map<string, NodeRow & { score: number }>();
  const add = (row: NodeRow, haystack: string): void => {
    const name = row.name.toLowerCase();
    if (!haystack.toLowerCase().includes(needle)) return;
    const score = name === needle ? 3 : name.startsWith(needle) ? 2 : 1;
    const existing = rows.get(row.id);
    if (!existing || score > existing.score) rows.set(row.id, { ...row, score });
  };
  for (const city of cities()) {
    for (const route of routesForCity(city.name)) {
      for (const stop of route.stops) {
        add(
          {
            id: stop.id,
            name: stop.name,
            type: stop.type,
            city: city.name,
            kinds: stop.kinds,
          },
          [stop.name, ...stop.kinds, ...stop.highlights, ...stop.foodsHere.map((food) => food.name)].join(' '),
        );
      }
      for (const food of route.foods) {
        add(
          {
            id: food.id,
            name: food.name,
            type: 'food',
            city: city.name,
            kinds: food.kinds,
          },
          [food.name, food.branch ?? '', ...food.kinds, ...food.areas].join(' '),
        );
      }
    }
  }
  return [...rows.values()]
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'zh-CN'))
    .slice(0, limit)
    .map(({ score: _score, ...row }) => row);
}

export function createLocalAgentTools(
  skills: SkillRegistry,
  xhs?: XhsToolService,
  feed?: LocalGraphFeedService,
): AgentTool[] {
  const tools: AgentTool[] = [
    {
      name: 'list_cities',
      description: '列出图库中已有路线的城市及路线数量。用户提到城市时先用它确认图库是否覆盖。',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      async execute() {
        const rows = cities().map((city) => ({
          city: city.name,
          routeCount: city.routeCount,
          articleCount: city.articleCount,
        }));
        return {
          ok: true,
          summary: rows.length
            ? rows.map((row) => `${row.city}（${row.routeCount} 条路线）`).join('、')
            : '图库中还没有任何城市的路线',
          data: { cities: rows },
        };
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
        const result = planLocalRoutes(query);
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
        const rows = searchNodes(query, 8);
        return {
          ok: true,
          summary: rows.length
            ? `匹配 ${rows.length} 个节点：${rows.map((row) => `${row.name}（${row.type}）`).join('、')}`
            : `图库中没有匹配「${query}」的地点`,
          data: { nodes: rows },
        };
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
        const needle = routeId.toLowerCase();
        const routes = cities().flatMap((city) => routesForCity(city.name));
        const route =
          findRoute(routeId) ??
          routes.find(
            (item) =>
              item.id.toLowerCase() === needle ||
              item.name.toLowerCase() === needle ||
              item.name.toLowerCase().includes(needle),
          );
        if (!route) {
          throw new LocalAgentError('NOT_FOUND', `找不到路线：${routeId}`);
        }
        return {
          ok: true,
          summary: `${route.name}，共 ${route.stops.length} 站`,
          data: { route },
        };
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
        const skill = skills.get(name);
        if (!skill) return { ok: false, summary: `没有名为 ${name} 的技能` };
        return { ok: true, summary: skill.content, data: { name: skill.name } };
      },
    },
  ];

  if (xhs) {
    tools.push(
      {
        name: 'search_xhs',
        description:
          '用关键词搜索小红书旅行攻略/美食/路线笔记，返回标题、作者、互动数据、链接与 noteId。用户想找小红书上的最新攻略、热门攻略或让你“搜小红书”时调用。搜索需要用户已登录小红书；未登录时返回 loginRequired，应提示用户到「我的」登录，不能编造内容。',
        parameters: {
          type: 'object',
          properties: {
            keyword: {
              type: 'string',
              description: '搜索关键词，例如：重庆 火锅 两天 攻略',
            },
            sort: {
              type: 'string',
              enum: ['general', 'latest', 'popular'],
              description: '排序：综合/最新/最多点赞',
            },
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: 10,
              description: '返回条数，默认 6，最多 10',
            },
          },
          required: ['keyword'],
          additionalProperties: false,
        },
        async execute(args, signal) {
          try {
            const keyword = textArg(args, 'keyword', 80);
            const sort: XhsSort =
              args.sort === 'latest' || args.sort === 'popular'
                ? args.sort
                : 'general';
            const rawLimit =
              typeof args.limit === 'number' && Number.isFinite(args.limit)
                ? Math.floor(args.limit)
                : 6;
            const limit = Math.max(1, Math.min(10, rawLimit));
            const result = await xhs.search(keyword, sort, limit, signal);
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
            const loginRequired =
              isLocalAgentError(error) && error.code === 'LOGIN_REQUIRED';
            const riskControl =
              isLocalAgentError(error) && error.code === 'RISK_CONTROL';
            return {
              ok: false,
              summary: isLocalAgentError(error)
                ? error.message
                : '小红书搜索失败，请稍后重试',
              ...(loginRequired || riskControl
                ? {
                    data: {
                      ...(loginRequired ? { loginRequired: true } : {}),
                      ...(riskControl
                        ? { riskControl: true, verificationUrl: verificationUrlFor(args) }
                        : {}),
                    },
                  }
                : {}),
            };
          }
        },
      },
      {
        name: 'read_xhs_note',
        description:
          '读取一篇小红书笔记的标题、正文、互动数据与来源链接。参数传搜索结果里的 url（推荐）、完整链接、xhslink.com 短链或 noteId；需要登录态才能稳定读取完整正文。未登录时返回 loginRequired；遇人机校验返回 riskControl 与人工验证地址。',
        parameters: {
          type: 'object',
          properties: {
            url: {
              type: 'string',
              description: '小红书完整链接、xhslink.com 短链或分享文案（可使用 search_xhs 返回的 url）',
            },
            noteId: { type: 'string', description: '笔记 noteId；与 url 二选一' },
            xsecToken: { type: 'string', description: '可选，搜索结果的 xsecToken' },
            xsecSource: {
              type: 'string',
              description: '可选，xsec 来源，默认 pc_search',
            },
          },
          additionalProperties: false,
        },
        async execute(args, signal) {
          try {
            const url = optionalTextArg(args, 'url', 1000);
            const noteId = optionalTextArg(args, 'noteId', 80);
            if (!url && !noteId) {
              return { ok: false, summary: '需要提供小红书链接或 noteId' };
            }
            const note = await xhs.readNote(
              {
                ...(url ? { url } : {}),
                ...(noteId ? { noteId } : {}),
                ...(optionalTextArg(args, 'xsecToken', 500)
                  ? { xsecToken: optionalTextArg(args, 'xsecToken', 500) }
                  : {}),
                ...(optionalTextArg(args, 'xsecSource', 40)
                  ? { xsecSource: optionalTextArg(args, 'xsecSource', 40) }
                  : {}),
              },
              signal,
            );
            return {
              ok: true,
              summary: [
                `标题：${note.title || '（无标题）'}`,
                `作者：${note.author.name || '未知作者'}`,
                `来源：${note.url}`,
                `互动：赞 ${note.stats.liked} / 藏 ${note.stats.collected} / 评 ${note.stats.commented}`,
                '正文：',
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
            const loginRequired =
              isLocalAgentError(error) && error.code === 'LOGIN_REQUIRED';
            const riskControl =
              isLocalAgentError(error) && error.code === 'RISK_CONTROL';
            return {
              ok: false,
              summary: isLocalAgentError(error)
                ? error.message
                : '小红书笔记读取失败，请稍后重试',
              ...(loginRequired || riskControl
                ? {
                    data: {
                      ...(loginRequired ? { loginRequired: true } : {}),
                      ...(riskControl
                        ? { riskControl: true, verificationUrl: verificationUrlFor(args) }
                        : {}),
                    },
                  }
                : {}),
            };
          }
        },
      },
    );
  }

  if (xhs && feed) {
    tools.push({
      name: 'feed_xhs_note',
      description:
        '把一篇小红书攻略笔记投喂进图库：支持完整链接、分享文案与 xhslink.com 短链（工具在本机解析跳转并保留 xsec_token），读取正文和逐图，使用视觉模型抽取路线、地点、美食与原文依据，校验后写入本机图库并重建搜索快照。用户发来小红书笔记链接、分享文案，或明确要求“投喂/入库/收进图库”时调用；一次只处理一篇。未登录返回 loginRequired；遇人机校验返回 riskControl 与人工验证地址；没有模型或笔记已在图库时会如实返回。',
      parameters: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: '小红书完整链接、xhslink.com 短链或分享文案（或来自 search_xhs 的链接）',
          },
          noteId: {
            type: 'string',
            description: '小红书笔记 ID；与 url 二选一',
          },
          xsecToken: {
            type: 'string',
            description: '可选，搜索结果的 xsecToken',
          },
          xsecSource: {
            type: 'string',
            description: '可选，xsec 来源，默认 pc_search',
          },
        },
        additionalProperties: false,
      },
      async execute(args, signal) {
        try {
          const url = optionalTextArg(args, 'url', 1000);
          const noteId = optionalTextArg(args, 'noteId', 80);
          if (!url && !noteId) {
            return { ok: false, summary: '需要提供一篇小红书笔记链接或 noteId' };
          }
          const xsecToken = optionalTextArg(args, 'xsecToken', 500);
          const xsecSource = optionalTextArg(args, 'xsecSource', 40);
          const result = await feed.feed(
            {
              ...(url ? { url } : {}),
              ...(noteId ? { noteId } : {}),
              ...(xsecToken ? { xsecToken } : {}),
              ...(xsecSource ? { xsecSource } : {}),
            },
            signal,
          );
          return {
            ok: true,
            summary: result.summary,
            data: {
              job: result.job,
              duplicate: result.duplicate,
              articleId: result.articleId,
              routeCount: result.routeCount,
              ...(result.warnings.length ? { warnings: result.warnings } : {}),
            },
          };
        } catch (error) {
          const loginRequired =
            isLocalAgentError(error) && error.code === 'LOGIN_REQUIRED';
          const riskControl =
            isLocalAgentError(error) && error.code === 'RISK_CONTROL';
          return {
            ok: false,
            summary: isLocalAgentError(error)
              ? error.message
              : `投喂小红书笔记失败${
                  error instanceof Error && error.message
                    ? `：${error.message.slice(0, 300)}`
                    : '，请稍后重试'
                }`,
            ...(loginRequired || riskControl
              ? {
                  data: {
                    ...(loginRequired ? { loginRequired: true } : {}),
                    ...(riskControl
                      ? { riskControl: true, verificationUrl: verificationUrlFor(args) }
                      : {}),
                  },
                }
              : {}),
          };
        }
      },
    });
  }

  return tools;
}

export function toLlmToolDefinitions(tools: readonly AgentTool[]): LlmToolDefinition[] {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}
