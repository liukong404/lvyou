#!/usr/bin/env node
/**
 * 把 graph.db 导出成 App 端可打包的搜索快照：
 *   apps/mobile/src/data/graph-snapshot.json
 * 手机端只做“路线搜索 + 路线卡展示”，不需要带 SQLite 引擎也能先跑起来；
 * 后台重新喂文章 → build → 本脚本 → 重新构建 App，即完成一次图库更新。
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  areaFoods,
  cityNames,
  foodsForRoute,
  listRoutes,
  openGraph,
  repoRoot,
  stats,
  stopHighlights,
} from './lib.mjs';

const targetRoot = process.env.LVYOU_GRAPH_ROOT ? path.resolve(process.env.LVYOU_GRAPH_ROOT) : repoRoot;
const db = openGraph(path.join(targetRoot, 'data', 'graph', 'graph.db'));
try {
  const cities = [];
  const routesByCity = {};
  const baseAreasByCity = {};
  const totalStats = stats(db).totals;

  for (const city of cityNames(db)) {
    const routes = listRoutes(db, city);
    if (!routes.length) continue;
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
    const consensusMap = new Map(consensusRows.map((r) => [r.id, r.c / totalArticles]));
    const articleUrlById = new Map(
      db
        .prepare(`SELECT id, url FROM articles WHERE city = ?`)
        .all(city)
        .map((row) => [row.id, row.url ?? null]),
    );

    const routeOut = routes.map((route) => {
      const foods = foodsForRoute(db, route);
      const stops = route.stops.map((s) => ({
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
        consensus: Math.round((consensusMap.get(s.id) ?? 0) * 100) / 100,
      }));
      const consensus = stops.length ? stops.reduce((sum, s) => sum + s.consensus, 0) / stops.length : 0;
      const transitMinutes = route.stops.reduce((sum, s) => sum + (s.transit?.minutes ?? 0), 0);
      return {
        id: route.id,
        name: route.name,
        day: route.day,
        city: route.city,
        articleId: route.articleId,
        articleTitle: route.articleTitle,
        articleUrl: route.articleId ? articleUrlById.get(route.articleId) ?? null : null,
        note: route.note ?? null,
        unresolvedStops: route.unresolvedStops ?? null,
        stops,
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
          priority: f.priority,
        })),
        consensus: Math.round(consensus * 100) / 100,
        transitMinutes,
      };
    });
    routesByCity[city] = routeOut;

    const stopNames = new Set(routes.flatMap((r) => r.stops.map((s) => s.name)));
    const areaRows = db.prepare(`SELECT name FROM nodes WHERE type = 'area' AND city = ?`).all(city);
    const baseAreas = areaRows
      .map((r) => ({ name: r.name, foodCount: areaFoods(db, r.name).foods.length }))
      .filter((a) => a.foodCount > 0 && stopNames.has(a.name))
      .sort((a, b) => b.foodCount - a.foodCount || a.name.localeCompare(b.name, 'zh-Hans-CN'))
      .slice(0, 6);
    baseAreasByCity[city] = baseAreas;

    cities.push({
      name: city,
      routeCount: routeOut.length,
      articleCount: totalArticles,
    });
  }

  const snapshot = {
    generatedAt: new Date().toISOString(),
    stats: totalStats,
    cities,
    routes: routesByCity,
    baseAreas: baseAreasByCity,
  };
  const out = path.join(targetRoot, 'apps', 'mobile', 'src', 'data', 'graph-snapshot.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(snapshot, null, 2));
  const routeCountByArticle = new Map();
  for (const list of Object.values(routesByCity)) {
    for (const route of list) {
      if (route.articleId) {
        routeCountByArticle.set(route.articleId, (routeCountByArticle.get(route.articleId) ?? 0) + 1);
      }
    }
  }
  const safeParse = (text, fallback) => {
    try {
      return text ? JSON.parse(text) : fallback;
    } catch {
      return fallback;
    }
  };
  const aliasesByNode = new Map();
  for (const row of db.prepare(`SELECT alias, node_id FROM aliases ORDER BY node_id, alias`).all()) {
    const list = aliasesByNode.get(row.node_id) ?? [];
    list.push(row.alias);
    aliasesByNode.set(row.node_id, list);
  }
  const articles = db
    .prepare(`SELECT id, note_id, title, url, city FROM articles ORDER BY id`)
    .all()
    .map((row) => ({
      id: row.id,
      noteId: row.note_id ?? null,
      title: row.title,
      url: row.url ?? null,
      city: row.city ?? null,
      routeCount: routeCountByArticle.get(row.id) ?? 0,
    }));
  const entities = db
    .prepare(
      `SELECT id, type, name, city, district, kinds_json, props_json
       FROM nodes WHERE type NOT IN ('route', 'article') ORDER BY type, id`,
    )
    .all()
    .map((row) => {
      const props = safeParse(row.props_json, {});
      return {
        id: row.id,
        type: row.type,
        name: row.name,
        city: row.city ?? null,
        district: row.district ?? null,
        kinds: safeParse(row.kinds_json, []),
        aliases: aliasesByNode.get(row.id) ?? [],
        branch: props.branch ?? null,
        role: props.role ?? null,
        brand: props.brand ?? null,
      };
    });
  const hierarchy = db
    .prepare(`SELECT DISTINCT src, dst FROM edges WHERE type = 'IN_AREA' ORDER BY src, dst`)
    .all()
    .map((row) => ({ child: row.src, parent: row.dst }));
  const claims = db
    .prepare(`SELECT node_id AS ref, value FROM claims ORDER BY id`)
    .all();
  const index = {
    generatedAt: snapshot.generatedAt,
    articles,
    entities,
    hierarchy,
    claims,
  };
  const indexPath = path.join(targetRoot, 'apps', 'mobile', 'src', 'data', 'graph-index.json');
  fs.writeFileSync(indexPath, JSON.stringify(index, null, 2));
  const routeCount = Object.values(routesByCity).reduce((sum, list) => sum + list.length, 0);
  console.log(`App 图快照已导出：${path.relative(targetRoot, out)}`);
  console.log(
    `App 图库索引已导出：${path.relative(targetRoot, indexPath)}（文章 ${articles.length} / 实体 ${entities.length} / 层级 ${hierarchy.length} / claims ${claims.length}）`,
  );
  console.log(`城市 ${cities.length} 个 / 路线 ${routeCount} 条 / 文章 ${totalStats.articles} 篇 / 节点 ${totalStats.nodes} 个 / 关系 ${totalStats.edges} 条`);
} finally {
  db.close();
}
