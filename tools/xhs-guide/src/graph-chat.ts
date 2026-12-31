import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { listCities } from '@lvyou/core';
import { GuideError } from './errors.js';
import type { GraphFeedService, GraphFeedSubmitResult } from './graph-feed.js';
import type { GuideConfig } from './types.js';

interface PlannerSpec {
  city: string;
  days: number;
  base: string | null;
  preferences: string[];
}

interface PlannerPlan {
  city: string;
  days: number;
  base: string | null;
  preferences: string[];
  dayList: Array<{
    day: number;
    routeId: string;
    routeName: string;
    foods: Array<{ name: string; branch: string | null }>;
  }>;
}

interface PlannerResult {
  spec: PlannerSpec;
  iterations: unknown[];
  best: unknown;
  plan: PlannerPlan;
}

interface PlannerModules {
  lib: {
    openGraph(dbPath: string): { close(): void };
    cityNames(db: unknown): string[];
  };
  planner: {
    parseSpec(db: unknown, input: { prompt?: string; city?: string | null }): PlannerSpec;
    planItinerary(db: unknown, spec: PlannerSpec, options?: { maxIterations?: number }): PlannerResult;
  };
}

export interface GraphChatDeps {
  config: GuideConfig;
  feed: Pick<GraphFeedService, 'submit'>;
  loadModules?: (repoRoot: string) => Promise<PlannerModules>;
}

export type GraphChatResult =
  | {
      type: 'feed';
      answer: string;
      duplicate: boolean;
      job?: unknown;
      articleId?: string;
      routeCount?: number;
    }
  | {
      type: 'route-plan';
      answer: string;
      spec: PlannerSpec;
      iterations: unknown[];
      best: unknown;
      plan: PlannerPlan;
    }
  | { type: 'text'; answer: string };

async function defaultLoadModules(repoRoot: string): Promise<PlannerModules> {
  const libUrl = pathToFileURL(path.join(repoRoot, 'tools', 'graph', 'lib.mjs')).href;
  const plannerUrl = pathToFileURL(path.join(repoRoot, 'tools', 'graph', 'planner.mjs')).href;
  try {
    const [lib, planner] = (await Promise.all([import(libUrl), import(plannerUrl)])) as [
      PlannerModules['lib'],
      PlannerModules['planner'],
    ];
    return { lib, planner };
  } catch {
    throw new GuideError('CONFIG', '图库查询模块无法加载，请检查网关的 graph.repoRoot 配置');
  }
}

/**
 * 从自然语言里提取小红书链接。支持分享文案里的完整链接，也支持省略协议的 xhslink 短链。
 * 只识别小红书域名，避免把消息里的其他网址误当投喂。
 */
export function extractXhsLinks(text: string): string[] {
  const found = new Set<string>();
  const withScheme = /https?:\/\/[^\s"'<>，。！？；、）)】]+/gi;
  for (const match of text.matchAll(withScheme)) {
    const raw = match[0].replace(/[),.;!?，。；！？）】]+$/u, '');
    try {
      const url = new URL(raw);
      const host = url.hostname.toLowerCase();
      if (
        host === 'xhslink.com' ||
        host.endsWith('.xhslink.com') ||
        host === 'xiaohongshu.com' ||
        host.endsWith('.xiaohongshu.com')
      ) {
        found.add(url.toString());
      }
    } catch {
      // 忽略不完整的 URL。
    }
  }
  const bare = /(?:^|[^\w./-])(xhslink\.com\/[A-Za-z0-9/_-]+)/gi;
  for (const match of text.matchAll(bare)) {
    const value = match[1];
    if (value) found.add(`https://${value}`);
  }
  return [...found];
}

function detectGraphCity(prompt: string, dbCities: string[]): { mentioned: string | null; graphCity: boolean } {
  const candidates = new Set<string>();
  for (const city of dbCities) candidates.add(city);
  for (const city of listCities()) {
    candidates.add(city.name);
    candidates.add(city.fullName);
  }
  const matches = [...candidates].filter((name) => name && prompt.includes(name)).sort((a, b) => b.length - a.length);
  const mentioned = matches[0] ?? null;
  const graphCity = mentioned != null && dbCities.includes(mentioned);
  return { mentioned, graphCity };
}

function planAnswer(plan: PlannerPlan): string {
  const days = plan.dayList
    .map((day) => {
      const foods = day.foods
        .slice(0, 2)
        .map((food) => (food.branch ? `${food.name}（${food.branch}）` : food.name))
        .join('、');
      return `Day${day.day} ${day.routeName}${foods ? `，可吃${foods}` : ''}`;
    })
    .join('；');
  return `从图库路线里排了 ${plan.days} 天方案：${days}。`;
}

/**
 * 路线咨询与投喂的统一入口：含小红书链接走投喂队列，其余问题用图库确定性规划器回答。
 * 模型只用于投喂抽取；路线咨询不依赖模型，也不向 App 暴露任何模型配置。
 */
export class GraphChatService {
  private readonly loadModules: (repoRoot: string) => Promise<PlannerModules>;
  private modules: Promise<PlannerModules> | null = null;

  constructor(private readonly deps: GraphChatDeps) {
    this.loadModules = deps.loadModules ?? defaultLoadModules;
  }

  async chat(input: string): Promise<GraphChatResult> {
    const message = input.trim();
    if (!message) throw new GuideError('BAD_REQUEST', '请输入路线需求或粘贴小红书链接');
    if (message.length > 4000) throw new GuideError('LIMIT', '消息过长，请缩短后重试');
    const links = extractXhsLinks(message);
    if (links.length > 1) throw new GuideError('BAD_REQUEST', '一次请只投喂一篇小红书攻略');
    if (links.length === 1) {
      const submitted = await this.deps.feed.submit(links[0]!);
      return this.feedResult(submitted);
    }
    return this.plan(message);
  }

  /** 只要确定性路线规划，不识别/不提交链接；供 Agent 工具 search_routes 使用。 */
  async planRoutes(input: string): Promise<GraphChatResult> {
    const message = input.trim();
    if (!message) throw new GuideError('BAD_REQUEST', '请输入路线需求');
    if (message.length > 4000) throw new GuideError('LIMIT', '消息过长，请缩短后重试');
    return this.plan(message);
  }

  private feedResult(result: GraphFeedSubmitResult): GraphChatResult {
    if (!result.duplicate) {
      return {
        type: 'feed',
        answer: '已收到，正在读取正文和图片，完成后会更新路线库。',
        duplicate: false,
        job: result.job,
      };
    }
    if ('articleId' in result) {
      return {
        type: 'feed',
        answer: '这篇攻略已经在图库里，可直接搜索它的路线。',
        duplicate: true,
        articleId: result.articleId,
        routeCount: result.routeCount,
      };
    }
    return {
      type: 'feed',
      answer: '这篇攻略正在处理中，稍候会更新结果。',
      duplicate: true,
      job: result.job,
    };
  }

  private async plan(message: string): Promise<GraphChatResult> {
    const repoRoot = this.deps.config.graphRepoRoot;
    this.modules ??= this.loadModules(repoRoot);
    const { lib, planner } = await this.modules;
    const dbPath = path.join(repoRoot, 'data', 'graph', 'graph.db');
    let db: ReturnType<PlannerModules['lib']['openGraph']>;
    try {
      db = lib.openGraph(dbPath);
    } catch {
      return {
        type: 'text',
        answer: '图库还没有初始化，先投喂一篇小红书攻略吧。',
      };
    }
    try {
      const dbCities = lib.cityNames(db);
      if (dbCities.length === 0) {
        return { type: 'text', answer: '图库里还没有路线，先投喂一篇小红书攻略吧。' };
      }
      const detected = detectGraphCity(message, dbCities);
      if (detected.mentioned && !detected.graphCity) {
        return {
          type: 'text',
          answer: `图库还没有「${detected.mentioned}」的路线。可以先投喂一篇这个城市的小红书攻略。`,
        };
      }
      const fallback = dbCities.includes('重庆') ? '重庆' : dbCities[0]!;
      const specInput = {
        prompt: message,
        ...(detected.mentioned && detected.graphCity ? { city: detected.mentioned } : { city: fallback }),
      };
      const spec = planner.parseSpec(db, specInput);
      if (!dbCities.includes(spec.city)) {
        return { type: 'text', answer: `图库还没有「${spec.city}」的路线，先投喂一篇这个城市的攻略吧。` };
      }
      let result: PlannerResult;
      try {
        result = planner.planItinerary(db, spec, { maxIterations: 6 });
      } catch {
        return { type: 'text', answer: `图库暂时没有可用的「${spec.city}」路线，先再投喂几篇攻略吧。` };
      }
      return {
        type: 'route-plan',
        answer: planAnswer(result.plan),
        spec: result.spec,
        iterations: result.iterations,
        best: result.best,
        plan: result.plan,
      };
    } finally {
      db.close();
    }
  }
}
