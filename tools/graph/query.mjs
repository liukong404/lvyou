#!/usr/bin/env node
/**
 * 人用的图库 CLI。MCP 服务与规划 harness 复用 lib.mjs。
 *
 * 用法：
 *   node tools/graph/query.mjs stats
 *   node tools/graph/query.mjs search 火锅
 *   node tools/graph/query.mjs entity 解放碑
 *   node tools/graph/query.mjs area-foods 观音桥
 *   node tools/graph/query.mjs area-foods 解放碑
 *   node tools/graph/query.mjs district-places 渝中区
 *   node tools/graph/query.mjs routes-of 三峡博物馆
 *   node tools/graph/query.mjs around 解放碑
 *   node tools/graph/query.mjs routes 重庆
 *   node tools/graph/query.mjs route route:guide-c:day2
 *   node tools/graph/query.mjs route-foods route:guide-c:day1
 */
import {
  aroundPlace,
  areaFoods,
  districtPlaces,
  foodsForRoute,
  getRoute,
  listRoutes,
  nodeDetails,
  openGraph,
  routesOfPlace,
  searchNodes,
  stats,
} from './lib.mjs';

const MODE = {
  walk: '步行',
  bus: '公交',
  rail: '轻轨',
  subway: '地铁',
  taxi: '打车',
  car: '乘车',
  unspecified: '未标方式',
};

function transitText(transit) {
  if (!transit) return '';
  const mode = transit.mode ? MODE[transit.mode] ?? transit.mode : '';
  const mins = transit.minutes != null ? `${transit.minutes}分` : '';
  return [mode, mins].filter(Boolean).join(' ') || '未标';
}

function usage() {
  console.log(`用法：
  node tools/graph/query.mjs stats
  node tools/graph/query.mjs search <关键词>
  node tools/graph/query.mjs entity <名称>
  node tools/graph/query.mjs area-foods <片区/商圈>
  node tools/graph/query.mjs district-places <行政区>
  node tools/graph/query.mjs routes-of <地点>
  node tools/graph/query.mjs around <地点>
  node tools/graph/query.mjs routes [城市]
  node tools/graph/query.mjs route <routeId>
  node tools/graph/query.mjs route-foods <routeId>`);
}

function cmdStats(db) {
  const s = stats(db);
  console.log(
    `文章 ${s.totals.articles} 篇 / 图 ${s.totals.images} 张 / 节点 ${s.totals.nodes} / 关系 ${s.totals.edges} / 说法 ${s.totals.claims}`,
  );
  console.log('节点：' + s.nodeCounts.map((r) => `${r.type}=${r.c}`).join('  '));
  console.log('关系：' + s.edgeCounts.map((r) => `${r.type}=${r.c}`).join('  '));
}

function cmdSearch(db, q) {
  const rows = searchNodes(db, q);
  if (!rows.length) {
    console.log(`没有匹配：${q}`);
    return;
  }
  for (const r of rows) console.log(`- ${r.name}（${r.type}）${r.id}`);
}

function cmdEntity(db, q) {
  const d = nodeDetails(db, q);
  console.log(`${d.name}（${d.type}）${d.id}`);
  if (d.city) console.log(`城市：${d.city}${d.district ? `｜行政区：${d.district}` : ''}`);
  if (d.kinds.length) console.log(`类型：${d.kinds.join(', ')}`);
  if (d.aliases.length) console.log(`别名：${d.aliases.join('、')}`);
  if (d.claims.length) {
    console.log('说法：');
    for (const c of d.claims) console.log(`- [${c.articleId ?? 'curated'}] ${c.field}：${c.value}`);
  }
  const rels = d.relations.filter((r) => !['IN_DISTRICT', 'IN_CITY'].includes(r.type));
  if (rels.length) {
    console.log('关系：');
    for (const r of rels) {
      console.log(`- ${r.srcName} -[${r.type}]-> ${r.dstName}${r.articleId ? `（${r.articleId}）` : ''}`);
    }
  }
}

function cmdAreaFoods(db, q) {
  const res = areaFoods(db, q);
  console.log(`${res.area.name}（${res.area.type}）范围：${res.scope.join('、')}`);
  if (!res.foods.length) {
    console.log('没有来自文章的美食节点。');
  } else {
    console.log(`美食 ${res.foods.length} 家/样：`);
    for (const f of res.foods) {
      const branch = f.branch ? `（${f.branch}）` : '';
      const role = f.role === 'snack' ? '小吃' : '店';
      const where = f.areas.length ? f.areas.join('、') : '位置未标';
      const recs = f.recommendedBy
        .map((r) => `${r.articleId}${r.dayPanel != null ? ` Day${r.dayPanel}` : ''}${r.note ? `：${r.note}` : ''}`)
        .join('；');
      console.log(`- ${f.name}${branch}｜${role}｜${where}｜${f.recCount} 篇推荐${recs ? `｜${recs}` : ''}`);
    }
  }
  if (res.claims.length) {
    console.log('区域说法：');
    for (const c of res.claims) console.log(`- [${c.articleId ?? 'curated'}] ${c.field}：${c.value}`);
  }
}

function cmdDistrictPlaces(db, q) {
  const res = districtPlaces(db, q);
  console.log(`${res.district.name}（${res.district.type}）景点/片区：`);
  for (const p of res.places) console.log(`- ${p.name}（${p.type}｜${p.kinds.join(', ')}）`);
}

function cmdRoutesOf(db, q) {
  const res = routesOfPlace(db, q);
  console.log(`${res.node.name}（${res.node.type}）出现在 ${res.routes.length} 条路线：`);
  for (const r of res.routes) console.log(`- ${r.articleTitle}｜${r.routeName}（Day${r.day ?? '?'}）｜第 ${r.order} 站`);
}

function cmdAround(db, q) {
  const res = aroundPlace(db, q);
  console.log(`${res.node.name}（${res.node.type}）路线相邻 ${res.neighbors.length} 条：`);
  for (const n of res.neighbors) {
    const relation = n.direction === 'prev' ? '上一站' : '下一站';
    console.log(`- ${relation} ${n.otherName}（${n.articleTitle}｜${n.routeName}）${transitText(n.transit)}`);
  }
  if (res.foodsContext) {
    console.log(`同区域美食：`);
    for (const f of res.foodsContext.foods) {
      console.log(`- ${f.name}${f.branch ? `（${f.branch}）` : ''}｜${f.areas.join('、') || '位置未标'}`);
    }
  }
}

function cmdRoutes(db, city) {
  const routes = listRoutes(db, city || null);
  for (const r of routes) {
    const stops = r.stops.map((s) => s.name).join(' → ');
    console.log(`${r.id}｜${r.name}｜${r.stops.length} 站：${stops}`);
  }
}

function cmdRoute(db, q) {
  const r = getRoute(db, q);
  console.log(`${r.id}｜${r.name}｜${r.articleTitle ?? ''}`);
  if (r.note) console.log(`备注：${r.note}`);
  for (const s of r.stops) {
    const arrive = s.arrive ? ` @${s.arrive}` : '';
    const transit = s.transit ? `（${transitText(s.transit)}）` : '';
    console.log(`${s.order}. ${s.name}${arrive}${transit}`);
  }
}

function cmdRouteFoods(db, q) {
  const r = getRoute(db, q);
  const foods = foodsForRoute(db, r);
  console.log(`${r.id}｜${r.name}｜可挂美食 ${foods.length}：`);
  for (const f of foods) console.log(`- ${f.name}${f.branch ? `（${f.branch}）` : ''}｜${f.reason}｜${f.areas.join('、') || '位置未标'}`);
}

const [cmd, ...rest] = process.argv.slice(2);
if (!cmd) {
  usage();
  process.exit(1);
}

let db;
try {
  db = openGraph();
  switch (cmd) {
    case 'stats':
      cmdStats(db);
      break;
    case 'search':
      cmdSearch(db, rest[0] ?? '');
      break;
    case 'entity':
      cmdEntity(db, rest[0]);
      break;
    case 'area-foods':
      cmdAreaFoods(db, rest[0]);
      break;
    case 'district-places':
      cmdDistrictPlaces(db, rest[0]);
      break;
    case 'routes-of':
      cmdRoutesOf(db, rest[0]);
      break;
    case 'around':
      cmdAround(db, rest[0]);
      break;
    case 'routes':
      cmdRoutes(db, rest[0]);
      break;
    case 'route':
      cmdRoute(db, rest[0]);
      break;
    case 'route-foods':
      cmdRouteFoods(db, rest[0]);
      break;
    default:
      usage();
      process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  db?.close();
}
