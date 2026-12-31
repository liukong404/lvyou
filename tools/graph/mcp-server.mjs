#!/usr/bin/env node
/**
 * 图数据库 MCP stdio 服务：每行一个 JSON-RPC 请求；日志写 stderr，避免污染协议流。
 * 与 tools/xhs-guide 的 MCP 实现同一种最小做法，不引入额外依赖。
 *
 * 用 MCP 客户端加载：
 *   command: node
 *   args: ["D:/projects/lvyou/tools/graph/mcp-server.mjs"]
 */
import { createInterface } from 'node:readline';
import {
  areaFoods,
  aroundPlace,
  districtPlaces,
  foodsForRoute,
  getRoute,
  listRoutes,
  nodeDetails,
  openGraph,
  routeCard,
  routesOfPlace,
  searchNodes,
  stats,
} from './lib.mjs';
import { evaluateSelections, parseSpec, planItinerary } from './planner.mjs';

const VERSION = '0.1.0';

const TOOLS = [
  {
    name: 'graph_stats',
    description: '查看图库规模：文章、图片、节点、关系、说法数量与类型分布。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'graph_search',
    description: '按名称、别名、类型标签（kinds）或图内说法搜索地点/片区/美食，返回节点 id 与类型。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '关键词，例如 火锅、解放碑、老街' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'graph_entity',
    description: '读取一个节点：类型、标签、别名、图内说法（带来源文章）以及它的关系。',
    inputSchema: {
      type: 'object',
      properties: { name: { type: 'string', description: '节点名称、别名或 id' } },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'graph_area_foods',
    description: '查一个片区（商圈/街道/商场，含子片区）里来自文章的美食，以及图里对该片区的美食说法。',
    inputSchema: {
      type: 'object',
      properties: { area: { type: 'string', description: '片区名，例如 观音桥、解放碑、八一路好吃街' } },
      required: ['area'],
      additionalProperties: false,
    },
  },
  {
    name: 'graph_district_places',
    description: '查一个行政区下的景点/片区（不含子片区与美食）。',
    inputSchema: {
      type: 'object',
      properties: { district: { type: 'string', description: '行政区名，例如 渝中区' } },
      required: ['district'],
      additionalProperties: false,
    },
  },
  {
    name: 'graph_routes_of',
    description: '反查一个地点出现在哪些文章路线的哪一天、第几站。',
    inputSchema: {
      type: 'object',
      properties: { place: { type: 'string', description: '地点名，例如 三峡博物馆' } },
      required: ['place'],
      additionalProperties: false,
    },
  },
  {
    name: 'graph_around',
    description: '查一个地点的路线相邻站点（上一站/下一站，含交通方式与分钟），以及同片区美食。',
    inputSchema: {
      type: 'object',
      properties: { place: { type: 'string', description: '地点名' } },
      required: ['place'],
      additionalProperties: false,
    },
  },
  {
    name: 'graph_routes',
    description: '列出图里的路线（可按城市过滤），返回每条路线的站点顺序与来源文章。',
    inputSchema: {
      type: 'object',
      properties: { city: { type: 'string', description: '可选，城市名，例如 重庆' } },
      additionalProperties: false,
    },
  },
  {
    name: 'graph_route',
    description: '读取路线卡：站点顺序、到达时间、换乘、站点看点、附近美食与可挂美食（带理由）。',
    inputSchema: {
      type: 'object',
      properties: { routeId: { type: 'string', description: '路线 id，例如 route:guide-c:day2，或 guide-c:day2' } },
      required: ['routeId'],
      additionalProperties: false,
    },
  },
  {
    name: 'graph_route_foods',
    description: '查一条路线能挂上的美食：原文同一天“吃什么”点名 + 店位于当天经过片区的。',
    inputSchema: {
      type: 'object',
      properties: { routeId: { type: 'string', description: '路线 id' } },
      required: ['routeId'],
      additionalProperties: false,
    },
  },
  {
    name: 'graph_plan',
    description: '按城市/天数/偏好/住宿片区，从图里的文章路线组合一条行程；返回每轮迭代、评分、问题与最终路线卡。确定性模式，不需要 LLM。',
    inputSchema: {
      type: 'object',
      properties: {
        city: { type: 'string', description: '城市名；不填时从 prompt 识别或默认 重庆' },
        prompt: { type: 'string', description: '自然语言需求，例如 "3天，少走路，想吃火锅，住解放碑"' },
        days: { type: 'integer', minimum: 1, maximum: 7 },
        base: { type: 'string', description: '可选，住宿片区' },
        wants: { type: 'array', items: { type: 'string' }, description: '可选，偏好标签，如 food, hotpot, easy_pace, family, night_view' },
        maxIterations: { type: 'integer', minimum: 0, maximum: 20, default: 6 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'graph_evaluate',
    description: '评估一组路线选择（按天顺序）。返回偏好覆盖、共识、美食覆盖、节奏、住宿、重复停留等分数与问题。',
    inputSchema: {
      type: 'object',
      properties: {
        routeIds: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 7, description: '按天顺序排列的路线 id' },
        city: { type: 'string' },
        prompt: { type: 'string' },
        base: { type: 'string' },
        wants: { type: 'array', items: { type: 'string' } },
      },
      required: ['routeIds'],
      additionalProperties: false,
    },
  },
];

function textResult(value, isError = false) {
  return {
    content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

function asString(args, key) {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new Error(`${key} 必须是字符串`);
  return v;
}

function asOptionalInt(args, key, fallback) {
  const v = args[key];
  if (v === undefined || v === null) return fallback;
  if (typeof v !== 'number' || !Number.isInteger(v)) throw new Error(`${key} 必须是整数`);
  return v;
}

function asStringArray(args, key) {
  const v = args[key];
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new Error(`${key} 必须是字符串数组`);
  return v;
}

function callTool(db, name, args) {
  switch (name) {
    case 'graph_stats':
      return textResult(stats(db));
    case 'graph_search':
      return textResult(searchNodes(db, asString(args, 'query') ?? '', asOptionalInt(args, 'limit', 20)));
    case 'graph_entity':
      return textResult(nodeDetails(db, asString(args, 'name')));
    case 'graph_area_foods':
      return textResult(areaFoods(db, asString(args, 'area')));
    case 'graph_district_places':
      return textResult(districtPlaces(db, asString(args, 'district')));
    case 'graph_routes_of':
      return textResult(routesOfPlace(db, asString(args, 'place')));
    case 'graph_around':
      return textResult(aroundPlace(db, asString(args, 'place')));
    case 'graph_routes':
      return textResult(listRoutes(db, asString(args, 'city') ?? null));
    case 'graph_route':
      return textResult(routeCard(db, asString(args, 'routeId')));
    case 'graph_route_foods': {
      const route = getRoute(db, asString(args, 'routeId'));
      return textResult({ routeId: route.id, routeName: route.name, foods: foodsForRoute(db, route) });
    }
    case 'graph_plan': {
      const spec = parseSpec(db, {
        city: asString(args, 'city'),
        prompt: asString(args, 'prompt') ?? '',
        days: asOptionalInt(args, 'days', null),
        base: asString(args, 'base'),
        wants: asStringArray(args, 'wants'),
      });
      return textResult(planItinerary(db, spec, { maxIterations: asOptionalInt(args, 'maxIterations', 6) }));
    }
    case 'graph_evaluate': {
      const routeIds = asStringArray(args, 'routeIds');
      if (!routeIds.length) throw new Error('routeIds 不能为空');
      const spec = parseSpec(db, {
        city: asString(args, 'city'),
        prompt: asString(args, 'prompt') ?? '',
        days: routeIds.length,
        base: asString(args, 'base'),
        wants: asStringArray(args, 'wants'),
      });
      const selections = routeIds.map((routeId, i) => ({ day: i + 1, routeId }));
      return textResult(evaluateSelections(db, { ...spec, days: routeIds.length }, selections));
    }
    default:
      throw new Error(`未知工具：${name}`);
  }
}

async function runMcpServer(db) {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const send = (id, result) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
  const sendError = (id, code, message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })}\n`);
  for await (const line of lines) {
    if (!line.trim()) continue;
    let message;
    try {
      const parsed = JSON.parse(line);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not object');
      message = parsed;
    } catch {
      sendError(null, -32700, '无法解析 JSON-RPC 消息');
      continue;
    }
    const id = message.id;
    const method = typeof message.method === 'string' ? message.method : '';
    const params = typeof message.params === 'object' && message.params !== null ? message.params : {};
    if (id === undefined) continue;
    if (method === 'initialize') {
      send(id, {
        protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'lvyou-graph', version: VERSION },
        instructions:
          '这是 lvyou 的旅行图数据库。先用 graph_search / graph_routes 找候选路线，再用 graph_route 读路线卡；graph_plan 可按需求组合路线，graph_evaluate 可评估你改过的方案。所有结论以图内文章来源为准，不要编造图里没有的地点、时间或商家。',
      });
      continue;
    }
    if (method === 'ping') {
      send(id, {});
      continue;
    }
    if (method === 'tools/list') {
      send(id, { tools: TOOLS });
      continue;
    }
    if (method === 'tools/call') {
      const name = typeof params.name === 'string' ? params.name : '';
      const args = typeof params.arguments === 'object' && params.arguments !== null ? params.arguments : {};
      try {
        send(id, callTool(db, name, args));
      } catch (error) {
        send(id, textResult(error instanceof Error ? error.message : String(error), true));
      }
      continue;
    }
    sendError(id, -32601, `不支持的方法：${method}`);
  }
}

const db = openGraph();
try {
  await runMcpServer(db);
} finally {
  db.close();
}
