import { describe, expect, it } from 'vitest';
import { planLocalRoutes } from '../src/local-agent/planning';
import { loadSkillRegistry } from '../src/local-agent/skills';
import { createLocalAgentTools, toLlmToolDefinitions } from '../src/local-agent/tools';
import { cities, routesForCity } from '../src/services/graph-search';

const hasGraph = cities().length > 0;

describe.skipIf(!hasGraph)('本地图库工具与路线规划', () => {
  it('从自然语言解析城市、天数、住宿和偏好，返回 route-plan', () => {
    const result = planLocalRoutes('重庆 2天 火锅 少走路 住解放碑');
    expect(result.type).toBe('route-plan');
    if (result.type !== 'route-plan') return;
    expect(result.plan.city).toBe('重庆');
    expect(result.plan.days).toBe(2);
    expect(result.plan.dayList).toHaveLength(2);
    expect(result.plan.base).toBe('解放碑');
    expect(result.plan.preferences).toEqual(
      expect.arrayContaining(['food', 'hotpot', 'easy_pace']),
    );
    expect(result.plan.dayList[0]?.stops.length).toBeGreaterThan(0);
    expect(result.answer).toContain('从图库路线里排了 2 天方案');
  });

  it('不支持的图库城市如实返回说明，不拿其他城市冒充', () => {
    const result = planLocalRoutes('成都 3天 火锅');
    expect(result).toEqual({ type: 'text', answer: expect.stringContaining('图库还没有「成都」的路线') });
  });

  it('提供五个本地工具，且只暴露给模型的工具定义不含小红书能力', async () => {
    const tools = createLocalAgentTools(loadSkillRegistry());
    expect(tools.map((tool) => tool.name)).toEqual([
      'list_cities',
      'search_routes',
      'search_graph',
      'get_route',
      'load_skill',
    ]);
    const definitions = toLlmToolDefinitions(tools);
    expect(definitions.map((item) => item.function.name)).not.toContain('search_xhs');

    const list = await tools.find((tool) => tool.name === 'list_cities')!.execute({});
    expect(list.summary).toContain('重庆');
    expect(list.ok).toBe(true);

    const search = await tools.find((tool) => tool.name === 'search_routes')!.execute({
      query: '重庆3天 火锅',
    });
    expect(search.ok).toBe(true);
    expect((search.data as { type: string }).type).toBe('route-plan');

    const nodes = await tools.find((tool) => tool.name === 'search_graph')!.execute({
      query: '洪崖洞',
    });
    expect(nodes.ok).toBe(true);
    expect(nodes.summary).toContain('洪崖洞');

    const route = routesForCity('重庆')[0]!;
    const card = await tools.find((tool) => tool.name === 'get_route')!.execute({
      routeId: route.id,
    });
    expect(card.ok).toBe(true);
    expect((card.data as { route: { id: string } }).route.id).toBe(route.id);

    const skill = await tools.find((tool) => tool.name === 'load_skill')!.execute({
      name: 'route-planning',
    });
    expect(skill.ok).toBe(true);
    expect(skill.summary).toContain('search_routes');
  });
});
