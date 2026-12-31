/**
 * 图数据库查询层：CLI、MCP、规划 harness 共用。
 * 只读查询；写库只在 build.mjs（由 JSON 事实源重建）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, '..', '..');
export const graphDataDir = path.join(repoRoot, 'data', 'graph');
export const graphDbPath = path.join(graphDataDir, 'graph.db');

export function parseJson(text, fallback = {}) {
  try {
    return text ? JSON.parse(text) : fallback;
  } catch {
    return fallback;
  }
}

export function openGraph(dbPath = graphDbPath) {
  if (!fs.existsSync(dbPath)) {
    throw new Error(`找不到图库 ${dbPath}，请先运行：node tools/graph/build.mjs`);
  }
  return new DatabaseSync(dbPath);
}

export function resolveNode(db, query) {
  if (!query) return undefined;
  const q = String(query).trim();
  let row = db.prepare(`SELECT * FROM nodes WHERE name = ? LIMIT 1`).get(q);
  if (!row) {
    row = db
      .prepare(`SELECT n.* FROM aliases a JOIN nodes n ON n.id = a.node_id WHERE a.alias = ? LIMIT 1`)
      .get(q);
  }
  if (!row) row = db.prepare(`SELECT * FROM nodes WHERE id = ? LIMIT 1`).get(q);
  if (!row) row = db.prepare(`SELECT * FROM nodes WHERE id = ? LIMIT 1`).get(`route:${q}`);
  return row;
}

export function requireNode(db, query) {
  const row = resolveNode(db, query);
  if (!row) throw new Error(`找不到节点：${query}`);
  return row;
}

export function nodeView(db, row) {
  const aliases = db.prepare(`SELECT alias FROM aliases WHERE node_id = ?`).all(row.id).map((r) => r.alias);
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    city: row.city ?? null,
    district: row.district ?? null,
    kinds: parseJson(row.kinds_json, []),
    props: parseJson(row.props_json, {}),
    aliases,
  };
}

export function searchNodes(db, query, limit = 20) {
  const like = `%${String(query ?? '').trim()}%`;
  return db
    .prepare(
      `SELECT DISTINCT n.id, n.type, n.name, n.city, n.kinds_json FROM nodes n
       LEFT JOIN aliases a ON a.node_id = n.id
       WHERE (n.name LIKE ? OR a.alias LIKE ? OR n.kinds_json LIKE ? OR EXISTS (SELECT 1 FROM claims c WHERE c.node_id = n.id AND c.value LIKE ?))
         AND n.type NOT IN ('route', 'article')
       ORDER BY CASE n.type WHEN 'city' THEN 0 WHEN 'district' THEN 1 WHEN 'area' THEN 2 WHEN 'spot' THEN 3 WHEN 'food' THEN 4 ELSE 5 END, n.name
       LIMIT ?`,
    )
    .all(like, like, like, like, limit)
    .map((r) => ({ id: r.id, type: r.type, name: r.name, city: r.city, kinds: parseJson(r.kinds_json, []) }));
}

export function stats(db) {
  const totals = db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM articles) AS articles, (SELECT COUNT(*) FROM images) AS images, (SELECT COUNT(*) FROM nodes) AS nodes, (SELECT COUNT(*) FROM edges) AS edges, (SELECT COUNT(*) FROM claims) AS claims`,
    )
    .get();
  const nodeCounts = db.prepare(`SELECT type, COUNT(*) AS c FROM nodes GROUP BY type ORDER BY c DESC`).all();
  const edgeCounts = db.prepare(`SELECT type, COUNT(*) AS c FROM edges GROUP BY type ORDER BY c DESC`).all();
  return { totals, nodeCounts, edgeCounts };
}

export function nodeDetails(db, query) {
  const row = requireNode(db, query);
  const view = nodeView(db, row);
  const claims = db
    .prepare(
      `SELECT field, value, article_id, source_type, evidence_quote, evidence_image FROM claims WHERE node_id = ? ORDER BY id`,
    )
    .all(row.id)
    .map((c) => ({
      field: c.field,
      value: c.value,
      articleId: c.article_id || null,
      sourceType: c.source_type,
      evidenceQuote: c.evidence_quote,
      evidenceImage: c.evidence_image,
    }));
  const relations = db
    .prepare(
      `SELECT e.type, e.src, e.dst, ns.name AS src_name, nd.name AS dst_name, e.props_json, e.article_id, e.source_type, e.evidence_quote, e.evidence_image
       FROM edges e
       JOIN nodes ns ON ns.id = e.src
       JOIN nodes nd ON nd.id = e.dst
       WHERE e.src = ? OR e.dst = ?
       ORDER BY e.type, e.id
       LIMIT 250`,
    )
    .all(row.id, row.id)
    .map((e) => ({
      type: e.type,
      src: e.src,
      srcName: e.src_name,
      dst: e.dst,
      dstName: e.dst_name,
      props: parseJson(e.props_json, {}),
      articleId: e.article_id || null,
      sourceType: e.source_type,
      evidenceQuote: e.evidence_quote,
      evidenceImage: e.evidence_image,
    }));
  return { ...view, claims, relations };
}

export function areaScope(db, areaId) {
  return db
    .prepare(
      `WITH RECURSIVE sub(id) AS (
         SELECT ?
         UNION
         SELECT e.src FROM edges e JOIN sub s ON e.dst = s.id AND e.type = 'IN_AREA' JOIN nodes ax ON ax.id = e.src AND ax.type = 'area'
       )
       SELECT id FROM sub`,
    )
    .all(areaId)
    .map((r) => r.id);
}

export function areaChain(db, areaId) {
  const out = [];
  const seen = new Set();
  let cur = areaId ?? null;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    out.push(cur);
    cur = db.prepare(`SELECT dst FROM edges WHERE src = ? AND type = 'IN_AREA' LIMIT 1`).get(cur)?.dst ?? null;
  }
  return out;
}

function foodView(db, row) {
  const props = parseJson(row.props_json, {});
  const areas = db
    .prepare(`SELECT n.name FROM edges e JOIN nodes n ON n.id = e.dst WHERE e.src = ? AND e.type = 'IN_AREA'`)
    .all(row.id)
    .map((r) => r.name);
  const recommendedBy = db
    .prepare(`SELECT article_id, props_json FROM edges WHERE type = 'RECOMMENDS' AND dst = ? ORDER BY id`)
    .all(row.id)
    .map((r) => ({ articleId: r.article_id, ...parseJson(r.props_json, {}) }));
  return {
    id: row.id,
    name: row.name,
    role: props.role ?? null,
    brand: props.brand ?? null,
    branch: props.branch ?? null,
    kinds: parseJson(row.kinds_json, []),
    areas,
    recommendedBy,
  };
}

export function areaFoods(db, query) {
  const area = requireNode(db, query);
  const scope = areaScope(db, area.id);
  const scopeNames = scope
    .map((id) => db.prepare(`SELECT name FROM nodes WHERE id = ?`).get(id)?.name)
    .filter(Boolean);
  const foods = db
    .prepare(
      `WITH RECURSIVE sub(id) AS (
         SELECT ?
         UNION
         SELECT e.src FROM edges e JOIN sub s ON e.dst = s.id AND e.type = 'IN_AREA' JOIN nodes ax ON ax.id = e.src AND ax.type = 'area'
       )
       SELECT n.*,
         (SELECT COUNT(DISTINCT x.article_id) FROM edges x WHERE x.type = 'RECOMMENDS' AND x.dst = n.id AND x.article_id <> '') AS rec_count
       FROM nodes n
       WHERE n.type = 'food'
         AND EXISTS (
           SELECT 1 FROM edges e JOIN sub s ON e.dst = s.id
           WHERE e.src = n.id AND e.type = 'IN_AREA'
         )
       ORDER BY rec_count DESC, n.name`,
    )
    .all(area.id)
    .map((row) => ({ ...foodView(db, row), recCount: row.rec_count }));
  const claims = db
    .prepare(
      `WITH RECURSIVE sub(id) AS (
         SELECT ?
         UNION
         SELECT e.src FROM edges e JOIN sub s ON e.dst = s.id AND e.type = 'IN_AREA' JOIN nodes ax ON ax.id = e.src AND ax.type = 'area'
       )
       SELECT c.field, c.value, c.article_id, c.evidence_quote FROM claims c WHERE c.node_id IN (SELECT id FROM sub) ORDER BY c.id`,
    )
    .all(area.id)
    .map((c) => ({ field: c.field, value: c.value, articleId: c.article_id || null, evidenceQuote: c.evidence_quote }));
  return { area: nodeView(db, area), scope: scopeNames, foods, claims };
}

export function districtPlaces(db, query) {
  const district = requireNode(db, query);
  const places = db
    .prepare(
      `SELECT n.id, n.type, n.name, n.kinds_json FROM nodes n
       WHERE n.district = ? AND n.type IN ('spot', 'area')
         AND NOT EXISTS (SELECT 1 FROM edges e WHERE e.src = n.id AND e.type = 'IN_AREA')
       ORDER BY CASE n.type WHEN 'spot' THEN 0 ELSE 1 END, n.name`,
    )
    .all(district.id)
    .map((r) => ({ id: r.id, type: r.type, name: r.name, kinds: parseJson(r.kinds_json, []) }));
  return { district: nodeView(db, district), places };
}

export function routesOfPlace(db, query) {
  const node = requireNode(db, query);
  const routes = db
    .prepare(
      `SELECT a.id AS article_id, a.title, r.id AS route_id, r.name AS route_name, r.props_json AS route_props, e.props_json AS stop_props
       FROM edges e
       JOIN nodes r ON r.id = e.src AND r.type = 'route'
       JOIN edges hr ON hr.dst = r.id AND hr.type = 'HAS_ROUTE'
       JOIN articles a ON 'article:' || a.id = hr.src
       WHERE e.type = 'STOP' AND e.dst = ?
       ORDER BY a.id, json_extract(r.props_json, '$.day'), json_extract(e.props_json, '$.order')`,
    )
    .all(node.id)
    .map((r) => ({
      articleId: r.article_id,
      articleTitle: r.title,
      routeId: r.route_id,
      routeName: r.route_name,
      day: parseJson(r.route_props, {}).day ?? null,
      order: parseJson(r.stop_props, {}).order ?? null,
    }));
  return { node: nodeView(db, node), routes };
}

export function aroundPlace(db, query) {
  const node = requireNode(db, query);
  const rows = db
    .prepare(
      `SELECT a.id AS article_id, a.title AS article_title, r.id AS route_id, r.name AS route_name, r.props_json AS route_props,
              e_self.props_json AS self_props,
              n.id AS other_id, n.name AS other_name, n.type AS other_type, e_other.props_json AS other_props
       FROM edges e_self
       JOIN nodes r ON r.id = e_self.src AND r.type = 'route'
       JOIN edges hr ON hr.dst = r.id AND hr.type = 'HAS_ROUTE'
       JOIN articles a ON 'article:' || a.id = hr.src
       JOIN edges e_other ON e_other.src = e_self.src AND e_other.type = 'STOP' AND e_other.id <> e_self.id
         AND ABS(json_extract(e_other.props_json, '$.order') - json_extract(e_self.props_json, '$.order')) = 1
       JOIN nodes n ON n.id = e_other.dst
       WHERE e_self.type = 'STOP' AND e_self.dst = ?
       ORDER BY a.id, json_extract(r.props_json, '$.day'), json_extract(e_other.props_json, '$.order')`,
    )
    .all(node.id);
  const neighbors = rows.map((r) => {
    const self = parseJson(r.self_props, {});
    const other = parseJson(r.other_props, {});
    const isPrev = (other.order ?? 0) < (self.order ?? 0);
    const transit = isPrev ? self.transit : other.transit;
    return {
      direction: isPrev ? 'prev' : 'next',
      otherId: r.other_id,
      otherName: r.other_name,
      otherType: r.other_type,
      articleId: r.article_id,
      articleTitle: r.article_title,
      routeId: r.route_id,
      routeName: r.route_name,
      transit: transit ?? null,
    };
  });
  let foodsContext = null;
  if (node.type === 'area') {
    foodsContext = areaFoods(db, node.id);
  } else {
    const parent = db.prepare(`SELECT dst FROM edges WHERE src = ? AND type = 'IN_AREA' LIMIT 1`).get(node.id)?.dst;
    if (parent) foodsContext = areaFoods(db, parent);
  }
  return { node: nodeView(db, node), neighbors, foodsContext };
}

export function expandRoute(db, routeRow) {
  const routeProps = parseJson(routeRow.props_json, {});
  const article = db
    .prepare(
      `SELECT a.* FROM edges hr JOIN articles a ON 'article:' || a.id = hr.src WHERE hr.dst = ? AND hr.type = 'HAS_ROUTE' LIMIT 1`,
    )
    .get(routeRow.id);
  const stopRows = db
    .prepare(
      `SELECT e.props_json AS edge_props, e.evidence_quote, e.evidence_image, n.id, n.name, n.type, n.kinds_json, n.props_json AS node_props
       FROM edges e JOIN nodes n ON n.id = e.dst
       WHERE e.src = ? AND e.type = 'STOP'
       ORDER BY json_extract(e.props_json, '$.order')`,
    )
    .all(routeRow.id);
  return {
    id: routeRow.id,
    name: routeRow.name,
    day: routeProps.day ?? null,
    city: routeRow.city ?? null,
    note: routeProps.note ?? null,
    unresolvedStops: routeProps.unresolvedStops ?? null,
    articleId: article?.id ?? null,
    articleTitle: article?.title ?? null,
    stops: stopRows.map((r) => {
      const edgeProps = parseJson(r.edge_props, {});
      return {
        order: edgeProps.order ?? null,
        id: r.id,
        name: r.name,
        type: r.type,
        kinds: parseJson(r.kinds_json, []),
        arrive: edgeProps.arrive ?? null,
        transit: edgeProps.transit ?? null,
        note: edgeProps.note ?? null,
        evidenceQuote: r.evidence_quote,
        evidenceImage: r.evidence_image,
      };
    }),
  };
}

export function listRoutes(db, city = null) {
  const rows = city
    ? db.prepare(`SELECT * FROM nodes WHERE type = 'route' AND city = ? ORDER BY id`).all(city)
    : db.prepare(`SELECT * FROM nodes WHERE type = 'route' ORDER BY city, id`).all();
  return rows.map((row) => expandRoute(db, row));
}

export function getRoute(db, query) {
  const node = resolveNode(db, query);
  if (!node || node.type !== 'route') throw new Error(`找不到路线：${query}`);
  return expandRoute(db, node);
}

/**
 * 某条路线能挂上的美食（带理由与来源）：
 * 1) 原文在同一篇笔记、同一个 Day 的“吃什么”里点名；
 * 2) 店所在片区（含父级片区）在当天路线经过的片区里。
 */
export function foodsForRoute(db, route) {
  const foods = new Map();
  const visited = new Set();
  for (const stop of route.stops) {
    if (stop.type === 'area') for (const id of areaChain(db, stop.id)) visited.add(id);
  }

  const recRows =
    route.articleId && route.day != null
      ? db
          .prepare(
            `SELECT n.*, e.props_json AS rec_props FROM edges e JOIN nodes n ON n.id = e.dst
             WHERE e.type = 'RECOMMENDS' AND e.article_id = ? AND json_extract(e.props_json, '$.dayPanel') = ?`,
          )
          .all(route.articleId, route.day)
      : [];

  for (const row of recRows) {
    const view = foodView(db, row);
    const rec = parseJson(row.rec_props, {});
    const directAreas = db
      .prepare(`SELECT dst FROM edges WHERE src = ? AND type = 'IN_AREA'`)
      .all(row.id)
      .map((r) => r.dst);
    const chainIds = new Set(directAreas.flatMap((id) => areaChain(db, id)));
    const inRouteArea = [...visited].some((id) => chainIds.has(id));
    foods.set(row.id, {
      ...view,
      reason: inRouteArea ? `原文 Day${route.day} 吃什么` : `原文 Day${route.day} 吃什么（位置不在当日路线经过的片区）`,
      inRouteArea,
      dayPanel: route.day,
      recNote: rec.note ?? null,
      priority: inRouteArea ? 0 : 1,
    });
  }

  const allFoods = db.prepare(`SELECT * FROM nodes WHERE type = 'food'`).all();
  for (const row of allFoods) {
    if (foods.has(row.id)) continue;
    const directAreas = db
      .prepare(`SELECT dst FROM edges WHERE src = ? AND type = 'IN_AREA'`)
      .all(row.id)
      .map((r) => r.dst);
    const chainIds = directAreas.flatMap((id) => areaChain(db, id));
    const hit = chainIds.find((id) => visited.has(id));
    if (!hit) continue;
    const areaName = db.prepare(`SELECT name FROM nodes WHERE id = ?`).get(hit)?.name ?? '';
    foods.set(row.id, {
      ...foodView(db, row),
      reason: `位于当日经过区域（${areaName}）`,
      inRouteArea: true,
      dayPanel: null,
      recNote: null,
      priority: 2,
    });
  }

  return [...foods.values()].sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name, 'zh-Hans-CN'));
}

export function stopHighlights(db, nodeId, limit = 3) {
  const rows = db.prepare(`SELECT value FROM claims WHERE node_id = ? ORDER BY id`).all(nodeId);
  const seen = new Set();
  const out = [];
  for (const r of rows) {
    if (seen.has(r.value)) continue;
    seen.add(r.value);
    out.push(r.value);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * 路线卡：一条路线的站点顺序、每站到达时间/换乘、看点、附近吃什么。
 * 这是“用户搜到一条路线后一眼看清”的查询视图，所有字段都带图里的来源。
 */
export function routeCard(db, query) {
  const route = getRoute(db, query);
  const stops = route.stops.map((s) => ({
    ...s,
    highlights: stopHighlights(db, s.id, 3),
    foodsHere:
      s.type === 'area'
        ? areaFoods(db, s.id).foods.map((f) => ({ id: f.id, name: f.name, branch: f.branch ?? null, areas: f.areas }))
        : [],
  }));
  return { ...route, stops, foods: foodsForRoute(db, route) };
}

export function cityNames(db) {
  return db.prepare(`SELECT name FROM nodes WHERE type = 'city' ORDER BY name`).all().map((r) => r.name);
}

export function areaNames(db, city = null) {
  const rows = city
    ? db.prepare(`SELECT name FROM nodes WHERE type = 'area' AND city = ? ORDER BY LENGTH(name) DESC`).all(city)
    : db.prepare(`SELECT name FROM nodes WHERE type = 'area' ORDER BY LENGTH(name) DESC`).all();
  return rows.map((r) => r.name);
}

export function articleRows(db, city = null) {
  return city ? db.prepare(`SELECT * FROM articles WHERE city = ? ORDER BY id`).all(city) : db.prepare(`SELECT * FROM articles ORDER BY id`).all();
}
