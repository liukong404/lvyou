/**
 * 图驱动的行程规划器 + 评估器。
 *
 * 思路：
 *   1) 把图里已有的每条“文章路线”当作候选日路线；
 *   2) 初始方案取“站点最多”的完整原始模板（朴素基线）；
 *   3) 评估器按 偏好覆盖 / 共识景点 / 美食覆盖 / 节奏 / 住宿片区 / 重复停留 打分并给出问题；
 *   4) harness 每轮尝试替换某一天的路线，接受更高分，直到没有改进或达到轮数上限。
 * 分数是启发式排序依据，不是“真实游玩质量”的保证；所有候选都来自图里的文章路线。
 */
import {
  areaFoods,
  areaChain,
  areaNames,
  areaScope,
  cityNames,
  foodsForRoute,
  listRoutes,
  resolveNode,
  stopHighlights,
} from './lib.mjs';

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

export const TAG_LABEL = {
  food: '美食',
  hotpot: '火锅',
  easy_pace: '少走路',
  family: '亲子',
  night_view: '夜景',
  photo_spot: '拍照',
  heritage_street: '老街',
  culture: '文化',
  park: '公园',
};

export function parseSpec(db, input = {}) {
  const prompt = input.prompt ?? '';
  let city = input.city ?? null;
  if (!city) {
    city = cityNames(db).find((c) => prompt.includes(c)) ?? '重庆';
  }
  let days = input.days ?? null;
  if (days == null) {
    const m = prompt.match(/(\d+)\s*天/);
    if (m) days = Number(m[1]);
  }
  if (!days) days = 3;
  days = clamp(Math.trunc(Number(days)), 1, 7);

  let base = input.base ?? null;
  const areas = areaNames(db, city);
  if (!base) {
    const idx = prompt.search(/住(?:在|宿)?/);
    if (idx >= 0) {
      const tail = prompt.slice(idx);
      base = areas.find((a) => tail.includes(a)) ?? null;
    }
    if (!base) base = areas.find((a) => prompt.includes(a)) ?? null;
  }
  if (base) {
    const node = resolveNode(db, base);
    if (node) base = node.name;
  }

  const wants = new Set((input.wants ?? []).map((s) => String(s).trim()).filter(Boolean));
  const rules = [
    [/美食|好吃|吃/, 'food'],
    [/火锅/, 'hotpot'],
    [/少走|不累|轻松|慢/, 'easy_pace'],
    [/亲子|带娃|孩子|动物园|熊猫/, 'family'],
    [/夜景|晚上|灯光/, 'night_view'],
    [/拍照|打卡|出片/, 'photo_spot'],
    [/老街|古镇|步道/, 'heritage_street'],
    [/文化|博物馆|历史|会馆/, 'culture'],
    [/公园|登高|俯瞰/, 'park'],
  ];
  for (const [re, tag] of rules) if (re.test(prompt)) wants.add(tag);
  if (wants.has('hotpot')) wants.add('food');
  return { city, days, base, preferences: [...wants] };
}

export function buildContext(db, city) {
  const routes = listRoutes(db, city).filter((r) => r.stops.length > 0);
  const totalArticles = Math.max(
    1,
    db.prepare(`SELECT COUNT(*) AS c FROM articles WHERE city = ?`).get(city)?.c ?? 0,
  );
  const consensusRows = db
    .prepare(
      `SELECT e.dst AS id, COUNT(DISTINCT hr.src) AS c
       FROM edges e
       JOIN edges hr ON hr.dst = e.src AND hr.type = 'HAS_ROUTE'
       JOIN nodes r ON r.id = e.src AND r.type = 'route'
       WHERE e.type = 'STOP' AND r.city = ?
       GROUP BY e.dst`,
    )
    .all(city);
  const stopConsensus = new Map(consensusRows.map((r) => [r.id, r.c / totalArticles]));
  const routeItems = routes.map((route) => ({
    id: route.id,
    name: route.name,
    day: route.day,
    articleId: route.articleId,
    articleTitle: route.articleTitle,
    city: route.city,
    note: route.note,
    unresolvedStops: route.unresolvedStops,
    stops: route.stops,
    foods: foodsForRoute(db, route),
  }));
  return { city, routes: routeItems, totalArticles, stopConsensus, areas: areaNames(db, city) };
}

export function selectFoods(routeItem, preferences = []) {
  const foods = [...routeItem.foods];
  const wantsHotpot = preferences.includes('hotpot');
  foods.sort((a, b) => {
    if (wantsHotpot) {
      const ah = a.kinds.includes('hotpot') || a.name.includes('火锅') ? 0 : 1;
      const bh = b.kinds.includes('hotpot') || b.name.includes('火锅') ? 0 : 1;
      if (ah !== bh) return ah - bh;
    }
    return (a.priority ?? 9) - (b.priority ?? 9) || a.name.localeCompare(b.name, 'zh-Hans-CN');
  });
  return foods.slice(0, 3);
}

function dayAreaIds(db, route) {
  const ids = new Set();
  for (const s of route.stops) {
    if (s.type === 'area') for (const id of areaChain(db, s.id)) ids.add(id);
  }
  return ids;
}

function matchTag(day, tag) {
  const stopKinds = new Set(day.route.stops.flatMap((s) => s.kinds));
  const foodKinds = new Set(day.foods.flatMap((f) => f.kinds));
  switch (tag) {
    case 'food':
      return day.foods.length > 0;
    case 'hotpot':
      return day.foods.some((f) => f.kinds.includes('hotpot') || f.name.includes('火锅'));
    case 'night_view':
      return stopKinds.has('night_view');
    case 'family':
      return stopKinds.has('family') || stopKinds.has('zoo');
    case 'photo_spot':
      return ['photo_spot', 'viewpoint', 'landmark', 'night_view', 'scenic_area', 'heritage_street', 'heritage_trail', 'heritage_architecture', 'riverside'].some((k) =>
        stopKinds.has(k),
      );
    case 'heritage_street':
      return ['heritage_street', 'heritage_trail', 'heritage_architecture'].some((k) => stopKinds.has(k));
    case 'culture':
      return ['culture', 'museum', 'heritage_architecture', 'heritage_street'].some((k) => stopKinds.has(k));
    case 'park':
      return stopKinds.has('park') || stopKinds.has('viewpoint');
    default:
      return stopKinds.has(tag) || foodKinds.has(tag);
  }
}

function baseScope(db, spec) {
  if (!spec.base) return null;
  const node = resolveNode(db, spec.base);
  if (!node) return null;
  return { node, areaIds: node.type === 'area' ? new Set(areaScope(db, node.id)) : new Set() };
}

export function evaluateSelections(db, spec, selections, ctx = buildContext(db, spec.city)) {
  const routeById = new Map(ctx.routes.map((r) => [r.id, r]));
  const dayList = [];
  for (let i = 0; i < spec.days; i++) {
    const sel = selections[i] ?? null;
    const route = sel ? routeById.get(sel.routeId) ?? null : null;
    dayList.push({
      day: i + 1,
      route,
      foods: route ? selectFoods(route, spec.preferences) : [],
    });
  }

  const missingDays = dayList.filter((d) => !d.route).length;
  const prefTags = spec.preferences.filter((t) => t !== 'easy_pace');
  const prefDetail = {};
  for (const tag of prefTags) {
    const covered = dayList.filter((d) => d.route && matchTag(d, tag)).length;
    prefDetail[tag] = covered / spec.days;
  }
  const prefValues = Object.values(prefDetail);
  const prefScore = prefValues.length ? (prefValues.reduce((a, b) => a + b, 0) / prefValues.length) * 40 : 0;

  let consensusSum = 0;
  let stopCount = 0;
  const usage = new Map();
  for (const d of dayList) {
    for (const s of d.route?.stops ?? []) {
      consensusSum += ctx.stopConsensus.get(s.id) ?? 0;
      stopCount++;
      const u = usage.get(s.id) ?? { count: 0, name: s.name };
      u.count++;
      usage.set(s.id, u);
    }
  }
  const consensusScore = stopCount ? (consensusSum / stopCount) * 20 : 0;

  const foodDays = dayList.filter((d) => d.route && d.foods.length > 0).length;
  const foodScore = (foodDays / spec.days) * 15;

  let minutes = 0;
  let unknownTransitions = 0;
  for (const d of dayList) {
    for (const s of d.route?.stops ?? []) {
      if (s.order === 1) continue;
      if (s.transit && s.transit.minutes != null) minutes += s.transit.minutes;
      else unknownTransitions++;
    }
  }
  const paceScore = clamp(1 - minutes / 360, 0, 1) * 10;

  const b = baseScope(db, spec);
  let baseMatchedDays = 0;
  if (b) {
    for (const d of dayList) {
      if (!d.route) continue;
      let hit = d.route.stops.some((s) => s.id === b.node.id);
      if (!hit && b.node.type === 'area') {
        const areas = dayAreaIds(db, d.route);
        hit = [...areas].some((id) => b.areaIds.has(id));
      }
      if (hit) baseMatchedDays++;
    }
  }
  const baseScore = b ? (baseMatchedDays / spec.days) * 5 : 0;

  let overlapPenalty = 0;
  const duplicateNames = [];
  for (const u of usage.values()) {
    if (u.count > 1) {
      overlapPenalty += (u.count - 1) * 8;
      duplicateNames.push(u.name);
    }
  }
  const missingPenalty = missingDays * 15;

  const score = clamp(
    prefScore + consensusScore + foodScore + paceScore + baseScore - overlapPenalty - missingPenalty,
    0,
    100,
  );

  const issues = [];
  if (missingDays) {
    for (const d of dayList) if (!d.route) issues.push(`Day${d.day} 没有可用路线`);
  }
  if (duplicateNames.length) issues.push(`重复停留：${duplicateNames.join('、')} 在多天重复出现`);
  for (const [tag, fraction] of Object.entries(prefDetail)) {
    const label = TAG_LABEL[tag] ?? tag;
    if (fraction === 0) issues.push(`偏好「${label}」没有任何一天覆盖`);
    else if (fraction < 1) issues.push(`偏好「${label}」只覆盖 ${Math.round(fraction * spec.days)}/${spec.days} 天`);
  }
  for (const d of dayList) {
    if (!d.route) continue;
    if (!d.foods.length) issues.push(`Day${d.day}（${d.route.name}）没有可挂的美食`);
    for (const f of d.foods) {
      if (f.dayPanel != null && f.priority === 1) {
        issues.push(
          `Day${d.day} 原文推荐的 ${f.name}${f.branch ? `（${f.branch}）` : ''} 位于 ${f.areas.join('/') || '未标区域'}，不在当日路线经过的片区`,
        );
      }
    }
    if (d.route.unresolvedStops?.length) {
      issues.push(`Day${d.day}（${d.route.name}）有 ${d.route.unresolvedStops.length} 个原文被遮挡、未入库的站点`);
    }
  }
  if (b && baseMatchedDays === 0) issues.push(`住宿片区「${b.node.name}」没有出现在所选路线里`);
  if (unknownTransitions > 0) issues.push(`有 ${unknownTransitions} 段换乘时间未标注（不计入节奏分）`);

  return {
    score: Math.round(score * 100) / 100,
    breakdown: {
      preferenceScore: Math.round(prefScore * 100) / 100,
      preferences: prefDetail,
      consensusScore: Math.round(consensusScore * 100) / 100,
      foodDays,
      foodScore: Math.round(foodScore * 100) / 100,
      paceMinutes: minutes,
      paceScore: Math.round(paceScore * 100) / 100,
      baseMatchedDays,
      baseScore: Math.round(baseScore * 100) / 100,
      overlapPenalty,
      missingPenalty,
    },
    issues,
    days: dayList.map((d) => ({
      day: d.day,
      routeId: d.route?.id ?? null,
      routeName: d.route?.name ?? null,
      foods: d.foods.map((f) => ({
        id: f.id,
        name: f.name,
        branch: f.branch ?? null,
        reason: f.reason,
        areas: f.areas,
        inRouteArea: f.inRouteArea,
      })),
    })),
  };
}

function beamSelections(db, spec, ctx, width = 80) {
  let states = [{ selections: [], score: -1 }];
  for (let day = 1; day <= spec.days; day++) {
    const next = [];
    for (const st of states) {
      for (const r of ctx.routes) {
        const selections = [...st.selections, { day, routeId: r.id }];
        const ev = evaluateSelections(db, { ...spec, days: day }, selections, ctx);
        next.push({ selections, score: ev.score });
      }
    }
    next.sort((a, b) => b.score - a.score);
    states = next.slice(0, width);
  }
  return states[0].selections;
}

export function expandPlan(db, spec, selections, ctx = buildContext(db, spec.city)) {
  const routeById = new Map(ctx.routes.map((r) => [r.id, r]));
  const dayList = selections.map((sel, idx) => {
    const route = routeById.get(sel.routeId);
    const foods = selectFoods(route, spec.preferences);
    return {
      day: idx + 1,
      routeId: route.id,
      routeName: route.name,
      sourceArticleId: route.articleId,
      sourceArticleTitle: route.articleTitle,
      sourceDay: route.day,
      note: route.note ?? null,
      unresolvedStops: route.unresolvedStops ?? null,
      stops: route.stops.map((s) => ({
        order: s.order,
        id: s.id,
        name: s.name,
        type: s.type,
        kinds: s.kinds,
        arrive: s.arrive ?? null,
        transit: s.transit ?? null,
        note: s.note ?? null,
        highlights: stopHighlights(db, s.id, 2),
        foodsHere:
          s.type === 'area'
            ? areaFoods(db, s.id).foods.map((f) => ({ name: f.name, branch: f.branch ?? null, areas: f.areas }))
            : [],
      })),
      foods: foods.map((f) => ({
        id: f.id,
        name: f.name,
        branch: f.branch ?? null,
        role: f.role ?? null,
        kinds: f.kinds,
        areas: f.areas,
        reason: f.reason,
        inRouteArea: f.inRouteArea,
        dayPanel: f.dayPanel ?? null,
        recNote: f.recNote ?? null,
      })),
    };
  });
  return { city: spec.city, days: spec.days, base: spec.base, preferences: spec.preferences, dayList };
}

export function planItinerary(db, specInput, options = {}) {
  const { maxIterations = 6 } = options;
  const spec = { ...specInput };
  const ctx = buildContext(db, spec.city);
  if (!ctx.routes.length) throw new Error(`图库里还没有 ${spec.city} 的路线，先喂这个城市的文章`);
  spec.days = clamp(Math.trunc(Number(spec.days) || 3), 1, 7);

  const byArticle = new Map();
  for (const r of ctx.routes) {
    if (!r.articleId) continue;
    if (!byArticle.has(r.articleId)) byArticle.set(r.articleId, []);
    byArticle.get(r.articleId).push(r);
  }
  const templates = [];
  for (const [articleId, list] of byArticle) {
    list.sort((a, b) => (a.day ?? 99) - (b.day ?? 99) || a.id.localeCompare(b.id));
    if (list.length < spec.days) continue;
    const selections = list.slice(0, spec.days).map((r, i) => ({ day: i + 1, routeId: r.id }));
    templates.push({
      articleId,
      articleTitle: list[0].articleTitle,
      selections,
      stopCount: list.slice(0, spec.days).reduce((sum, r) => sum + r.stops.length, 0),
    });
  }

  let initial;
  if (templates.length) {
    templates.sort((a, b) => b.stopCount - a.stopCount || a.articleId.localeCompare(b.articleId));
    const t = templates[0];
    initial = {
      selections: t.selections,
      label: `初始：站点最多的完整原始模板「${t.articleTitle}」（${t.stopCount} 站）`,
    };
  } else {
    const selections = beamSelections(db, spec, ctx, 80);
    initial = { selections, label: '初始：beam search 组合' };
  }

  let best = { selections: initial.selections, eval: evaluateSelections(db, spec, initial.selections, ctx) };
  const iterations = [{ iteration: 0, action: initial.label, score: best.eval.score, delta: null }];

  for (let it = 1; it <= maxIterations; it++) {
    let improved = null;
    for (let dayIdx = 0; dayIdx < spec.days; dayIdx++) {
      const oldRouteId = best.selections[dayIdx].routeId;
      for (const route of ctx.routes) {
        if (route.id === oldRouteId) continue;
        const selections = best.selections.map((s, i) => (i === dayIdx ? { ...s, routeId: route.id } : s));
        const ev = evaluateSelections(db, spec, selections, ctx);
        if (ev.score > best.eval.score + 0.0001 && (!improved || ev.score > improved.eval.score)) {
          const oldName = ctx.routes.find((r) => r.id === oldRouteId)?.name ?? oldRouteId;
          improved = {
            selections,
            eval: ev,
            action: `Day${dayIdx + 1} 路线：${oldName} → ${route.name}`,
          };
        }
      }
    }
    if (!improved) {
      iterations.push({ iteration: it, action: '没有更优的单日替换，停止', score: best.eval.score, delta: 0 });
      break;
    }
    const prev = best.eval.score;
    best = { selections: improved.selections, eval: improved.eval };
    iterations.push({
      iteration: it,
      action: improved.action,
      score: best.eval.score,
      delta: Math.round((best.eval.score - prev) * 100) / 100,
    });
  }

  const plan = expandPlan(db, spec, best.selections, ctx);
  return {
    spec,
    iterations,
    best: { selections: best.selections, evaluation: best.eval },
    plan,
    routes: ctx.routes.map((r) => ({
      id: r.id,
      name: r.name,
      articleId: r.articleId,
      articleTitle: r.articleTitle,
      day: r.day,
      stops: r.stops.map((s) => s.name),
      foods: r.foods.map((f) => `${f.name}${f.branch ? `（${f.branch}）` : ''}`),
    })),
  };
}
