#!/usr/bin/env node
/**
 * 由 data/graph/registry.json + data/graph/articles/*.json 重建 graph.db。
 * 数据文件是可读的事实源；graph.db 是派生文件，可随时重建。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = process.env.LVYOU_GRAPH_ROOT
  ? path.resolve(process.env.LVYOU_GRAPH_ROOT)
  : path.resolve(here, '..', '..');
const dataDir = path.join(repo, 'data', 'graph');
const dbFile = path.join(dataDir, 'graph.db');

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

const registry = readJson(path.join(dataDir, 'registry.json'));
const articlesDir = path.join(dataDir, 'articles');
const articles = fs
  .readdirSync(articlesDir)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => readJson(path.join(articlesDir, f)));

if (fs.existsSync(dbFile)) fs.rmSync(dbFile);
const db = new DatabaseSync(dbFile);
db.exec(fs.readFileSync(path.join(here, 'schema.sql'), 'utf8'));

const stmt = {
  article: db.prepare(
    `INSERT INTO articles (id, source_type, note_id, url, title, author, published_at, city, captured_at, stats_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ),
  image: db.prepare(`INSERT INTO images (article_id, idx, label, text) VALUES (?, ?, ?, ?)`),
  node: db.prepare(
    `INSERT INTO nodes (id, type, name, city, district, kinds_json, props_json) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ),
  kind: db.prepare(`INSERT OR IGNORE INTO node_kinds (node_id, kind) VALUES (?, ?)`),
  alias: db.prepare(`INSERT OR IGNORE INTO aliases (alias, node_id) VALUES (?, ?)`),
  edge: db.prepare(
    `INSERT OR IGNORE INTO edges (src, dst, type, props_json, article_id, source_type, evidence_quote, evidence_image) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ),
  claim: db.prepare(
    `INSERT INTO claims (node_id, field, value, article_id, source_type, evidence_quote, evidence_image) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ),
};

const nodeIds = new Set();

function addNode({ id, type, name, city = null, district = null, kinds = [], props = {} }) {
  if (nodeIds.has(id)) return;
  stmt.node.run(id, type, name, city, district, JSON.stringify(kinds), JSON.stringify(props));
  for (const kind of kinds) stmt.kind.run(id, kind);
  nodeIds.add(id);
}

function addEdge(src, dst, type, opts = {}) {
  const { props = {}, articleId = '', sourceType = 'curated', quote = null, image = null } = opts;
  stmt.edge.run(src, dst, type, JSON.stringify(props), articleId, sourceType, quote, image);
}

for (const e of registry.entities) {
  addNode({
    id: e.id,
    type: e.type,
    name: e.name,
    city: e.city ?? null,
    district: e.district ?? null,
    kinds: e.kinds ?? [],
    props: {
      ...(e.props ?? {}),
      ...(e.brand ? { brand: e.brand } : {}),
      ...(e.branch ? { branch: e.branch } : {}),
      ...(e.role ? { role: e.role } : {}),
    },
  });
  for (const alias of e.aliases ?? []) stmt.alias.run(alias, e.id);
}

for (const e of registry.entities) {
  if (e.type === 'city') continue;
  if (e.city) addEdge(e.id, `city:${e.city}`, 'IN_CITY', { quote: '城市归属' });
  if (e.district) addEdge(e.id, e.district, 'IN_DISTRICT', { quote: '行政区划归属（常识，待高德地理编码核验）' });
}

for (const h of registry.hierarchy ?? []) {
  const ev = h.evidence;
  addEdge(
    h.child,
    h.parent,
    h.relation ?? 'IN_AREA',
    ev
      ? { articleId: ev.article ?? '', sourceType: ev.article ? 'article' : 'curated', quote: ev.quote ?? null, image: ev.image ?? null }
      : { quote: '未见原文，待补' },
  );
}

for (const doc of articles) {
  const a = doc.article;
  stmt.article.run(
    a.id,
    a.sourceType,
    a.noteId ?? null,
    a.url ?? null,
    a.title,
    a.author ?? null,
    a.publishedAt ?? null,
    a.city ?? null,
    a.capturedAt ?? null,
    JSON.stringify(a.stats ?? null),
  );
  for (const img of doc.images ?? []) stmt.image.run(a.id, img.index, img.label ?? null, img.text ?? null);

  const articleNodeId = `article:${a.id}`;
  addNode({ id: articleNodeId, type: 'article', name: a.title, city: a.city ?? null, props: { sourceType: a.sourceType } });

  for (const r of doc.routes ?? []) {
    const routeNodeId = `route:${a.id}:${r.id}`;
    addNode({
      id: routeNodeId,
      type: 'route',
      name: r.name ?? r.id,
      city: a.city ?? null,
      props: { day: r.day ?? null, note: r.note ?? null, unresolvedStops: r.unresolvedStops ?? null },
    });
    addEdge(articleNodeId, routeNodeId, 'HAS_ROUTE', {
      props: { day: r.day ?? null },
      articleId: a.id,
      sourceType: 'article',
      quote: r.evidence?.quote ?? null,
      image: r.evidence?.image ?? null,
    });
    for (const s of r.stops ?? []) {
      addEdge(routeNodeId, s.ref, 'STOP', {
        props: { order: s.order, arrive: s.arrive ?? null, transit: s.transit ?? null, note: s.note ?? null },
        articleId: a.id,
        sourceType: 'article',
        quote: s.evidence?.quote ?? r.evidence?.quote ?? null,
        image: s.evidence?.image ?? r.evidence?.image ?? null,
      });
    }
  }

  for (const rec of doc.recommendations ?? []) {
    addEdge(articleNodeId, rec.ref, 'RECOMMENDS', {
      props: { dayPanel: rec.dayPanel ?? null, note: rec.note ?? null },
      articleId: a.id,
      sourceType: 'article',
      quote: rec.evidence?.quote ?? null,
      image: rec.evidence?.image ?? null,
    });
  }

  for (const rel of doc.relations ?? []) {
    addEdge(rel.src, rel.dst, rel.type, {
      props: rel.props ?? {},
      articleId: a.id,
      sourceType: 'article',
      quote: rel.evidence?.quote ?? null,
      image: rel.evidence?.image ?? null,
    });
  }

  for (const c of doc.claims ?? []) {
    stmt.claim.run(c.ref, c.field, c.value, a.id, 'article', c.evidence?.quote ?? null, c.evidence?.image ?? null);
  }
}

const dangling = db
  .prepare(
    `SELECT e.src, e.dst, e.type FROM edges e WHERE NOT EXISTS (SELECT 1 FROM nodes n WHERE n.id = e.src) OR NOT EXISTS (SELECT 1 FROM nodes n WHERE n.id = e.dst)`,
  )
  .all();
if (dangling.length) {
  console.error('存在悬空关系：');
  for (const d of dangling) console.error(d);
  process.exitCode = 1;
}

const nodeCounts = db.prepare(`SELECT type, COUNT(*) AS c FROM nodes GROUP BY type ORDER BY c DESC`).all();
const edgeCounts = db.prepare(`SELECT type, COUNT(*) AS c FROM edges GROUP BY type ORDER BY c DESC`).all();
const totals = db
  .prepare(
    `SELECT (SELECT COUNT(*) FROM nodes) AS nodes, (SELECT COUNT(*) FROM edges) AS edges, (SELECT COUNT(*) FROM claims) AS claims, (SELECT COUNT(*) FROM articles) AS articles`,
  )
  .get();

console.log(`graph.db 已生成：${path.relative(repo, dbFile)}`);
console.log(`文章 ${totals.articles} 篇，节点 ${totals.nodes} 个，关系 ${totals.edges} 条，说法 ${totals.claims} 条`);
console.log('节点：' + nodeCounts.map((r) => `${r.type}=${r.c}`).join('  '));
console.log('关系：' + edgeCounts.map((r) => `${r.type}=${r.c}`).join('  '));
db.close();
