#!/usr/bin/env node
/**
 * 把一篇“抽取草稿”校验收进 data/graph。
 *
 * 用法：node tools/graph/ingest.mjs --article <draft.json> [--repo <仓库根>] [--json]
 *
 * 草稿格式：{ article, images, entities, hierarchy, routes, recommendations, relations, claims }
 * 写入顺序：校验 → 备份 → 写文章 + 合并 registry → build → export-app。
 * 任何一步失败都恢复事实源并尽力重建旧数据库，避免出现“文件写了一半”的图库。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const here = path.dirname(fileURLToPath(import.meta.url));

export class IngestError extends Error {
  constructor(message, code = 'INGEST_INVALID') {
    super(message);
    this.name = 'IngestError';
    this.code = code;
  }
}

function fail(message, code) {
  throw new IngestError(message, code);
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(value, label, { allowEmpty = false } = {}) {
  if (typeof value !== 'string') fail(`${label} 必须是字符串`);
  const trimmed = value.trim();
  if (!allowEmpty && !trimmed) fail(`${label} 不能为空`);
  return trimmed;
}

function optionalString(value, label) {
  if (value === undefined || value === null) return value === null ? null : undefined;
  return requireString(value, label, { allowEmpty: true });
}

function optionalEvidence(value, label) {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) fail(`${label} 必须是对象`);
  const evidence = {};
  if (value.quote !== undefined && value.quote !== null) {
    evidence.quote = requireString(value.quote, `${label}.quote`);
  }
  if (value.image !== undefined && value.image !== null) {
    if (!Number.isInteger(value.image) || value.image < 1) fail(`${label}.image 必须是正整数`);
    evidence.image = value.image;
  }
  return Object.keys(evidence).length ? evidence : null;
}

function readJsonFile(file, label) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    fail(`${label}不是合法的 JSON`);
  }
}

function listArticleFiles(articlesDir) {
  if (!fs.existsSync(articlesDir)) return [];
  return fs
    .readdirSync(articlesDir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => path.join(articlesDir, name));
}

function readRegistry(dataDir) {
  const registry = readJsonFile(path.join(dataDir, 'registry.json'), '图库 registry.json ');
  if (!isRecord(registry) || !Array.isArray(registry.entities)) fail('registry.json 缺少 entities 数组');
  if (registry.hierarchy != null && !Array.isArray(registry.hierarchy)) fail('registry.json 的 hierarchy 必须是数组');
  return { ...registry, hierarchy: registry.hierarchy ?? [] };
}

function readStats(dbPath) {
  const db = new DatabaseSync(dbPath);
  try {
    const totals = db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM articles) AS articles, (SELECT COUNT(*) FROM images) AS images,
                (SELECT COUNT(*) FROM nodes) AS nodes, (SELECT COUNT(*) FROM edges) AS edges,
                (SELECT COUNT(*) FROM claims) AS claims`,
      )
      .get();
    return { ...totals, routes: totals.nodes ? countRoutes(db) : 0 };
  } finally {
    db.close();
  }
}

function countRoutes(db) {
  return db.prepare(`SELECT COUNT(*) AS c FROM nodes WHERE type = 'route'`).get().c;
}

function runScript(repoRoot, scriptName) {
  const script = path.join(repoRoot, 'tools', 'graph', scriptName);
  if (!fs.existsSync(script)) fail(`目标图库缺少 tools/graph/${scriptName}`, 'INGEST_CONFIG');
  try {
    return execFileSync(process.execPath, [script], {
      cwd: repoRoot,
      env: { ...process.env, LVYOU_GRAPH_ROOT: repoRoot },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
  } catch (error) {
    const stderr = typeof error?.stderr === 'string' ? error.stderr.trim() : '';
    const stdout = typeof error?.stdout === 'string' ? error.stdout.trim() : '';
    const detail = [stderr, stdout].filter(Boolean).join(' ').slice(0, 800);
    fail(`图库重建失败（tools/graph/${scriptName}）${detail ? `：${detail}` : ''}`, 'INGEST_REBUILD');
  }
}

function writeAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporary, content, 'utf8');
  fs.renameSync(temporary, file);
}

function acquireLock(dataDir) {
  const lock = path.join(dataDir, '.ingest.lock');
  fs.mkdirSync(dataDir, { recursive: true });
  try {
    if (fs.existsSync(lock) && Date.now() - fs.statSync(lock).mtimeMs > 5 * 60_000) {
      fs.rmSync(lock, { force: true });
    }
    const handle = fs.openSync(lock, 'wx');
    fs.writeSync(handle, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    fs.closeSync(handle);
  } catch {
    fail('图库正在被另一个入库任务写入，请稍后重试', 'INGEST_BUSY');
  }
  return { release: () => fs.rmSync(lock, { force: true }) };
}

/**
 * 校验并写入一份草稿。导出的纯函数方便离线测试；不读取任何模型密钥。
 */
export function ingestDraft(draft, options = {}) {
  const repoRoot = path.resolve(options.repoRoot ?? process.env.LVYOU_GRAPH_ROOT ?? path.resolve(here, '..', '..'));
  const dataDir = path.join(repoRoot, 'data', 'graph');
  const registryFile = path.join(dataDir, 'registry.json');
  const articlesDir = path.join(dataDir, 'articles');
  if (!fs.existsSync(path.join(dataDir, 'graph.db')) && !fs.existsSync(registryFile)) {
    fail('目标位置不是 lvyou 图库（缺少 data/graph/registry.json）', 'INGEST_CONFIG');
  }
  if (!isRecord(draft)) fail('草稿必须是 JSON 对象');
  const registry = readRegistry(dataDir);
  const existingArticles = listArticleFiles(articlesDir).map((file) => readJsonFile(file, '已有文章'));
  const existingByNote = new Map();
  const existingById = new Map();
  for (const doc of existingArticles) {
    if (!isRecord(doc) || !isRecord(doc.article)) continue;
    if (doc.article.noteId) existingByNote.set(doc.article.noteId, doc.article.id);
    if (doc.article.id) existingById.set(doc.article.id, doc.article);
  }

  const article = draft.article;
  if (!isRecord(article)) fail('article 必须是对象');
  const articleId = requireString(article.id, 'article.id');
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,100}$/.test(articleId)) {
    fail('article.id 只能包含字母、数字、下划线和连字符，长度 2-101');
  }
  const title = requireString(article.title, 'article.title');
  const sourceType = requireString(article.sourceType, 'article.sourceType');
  const cityName = requireString(article.city, 'article.city');
  const noteId = article.noteId == null ? null : requireString(article.noteId, 'article.noteId');
  const url = optionalString(article.url, 'article.url') ?? null;
  const author = optionalString(article.author, 'article.author') ?? null;
  const publishedAt = optionalString(article.publishedAt, 'article.publishedAt') ?? null;
  const capturedAt = optionalString(article.capturedAt, 'article.capturedAt') ?? null;
  if (article.stats != null && !isRecord(article.stats)) fail('article.stats 必须是对象');

  if (noteId && existingByNote.has(noteId)) {
    const duplicateId = existingByNote.get(noteId);
    const existingDoc = existingArticles.find((doc) => doc?.article?.id === duplicateId);
    return {
      ok: true,
      duplicate: true,
      articleId: duplicateId,
      routeCount: Array.isArray(existingDoc?.routes) ? existingDoc.routes.length : 0,
      message: '这篇笔记已经入库，未重复写入',
    };
  }
  if (existingById.has(articleId)) fail(`文章 id 已存在：${articleId}`, 'INGEST_CONFLICT');

  const images = draft.images ?? [];
  if (!Array.isArray(images)) fail('images 必须是数组');
  const imageIndexes = new Set();
  const normalizedImages = images.map((image, index) => {
    if (!isRecord(image)) fail(`images[${index}] 必须是对象`);
    if (!Number.isInteger(image.index) || image.index < 1) fail(`images[${index}].index 必须是正整数`);
    if (imageIndexes.has(image.index)) fail(`images 的 index 重复：${image.index}`);
    imageIndexes.add(image.index);
    return {
      index: image.index,
      ...(image.label != null ? { label: requireString(image.label, `images[${index}].label`, { allowEmpty: true }) } : {}),
      ...(image.text != null ? { text: requireString(image.text, `images[${index}].text`, { allowEmpty: true }) } : {}),
    };
  });
  const assertEvidenceImage = (evidence, label) => {
    if (evidence?.image != null && !imageIndexes.has(evidence.image)) {
      fail(`${label}.image 引用了不存在的图片序号：${evidence.image}`);
    }
  };

  const rawEntities = draft.entities ?? [];
  if (!Array.isArray(rawEntities)) fail('entities 必须是数组');
  const registryIds = new Set(registry.entities.map((entity) => entity?.id).filter(Boolean));
  const newEntities = [];
  const newIds = new Set();
  const allowedEntityTypes = new Set(['city', 'district', 'area', 'spot', 'food']);
  for (const [index, raw] of rawEntities.entries()) {
    if (!isRecord(raw)) fail(`entities[${index}] 必须是对象`);
    const id = requireString(raw.id, `entities[${index}].id`);
    const type = requireString(raw.type, `entities[${index}].type`);
    if (!allowedEntityTypes.has(type)) fail(`entities[${index}].type 不支持：${type}`);
    if (!id.startsWith(`${type}:`)) fail(`实体 id 必须以 ${type}: 开头：${id}`);
    if (registryIds.has(id) || newIds.has(id)) fail(`实体 id 冲突：${id}`, 'INGEST_CONFLICT');
    const name = requireString(raw.name, `entities[${index}].name`);
    if (raw.aliases != null && (!Array.isArray(raw.aliases) || raw.aliases.some((alias) => typeof alias !== 'string'))) {
      fail(`entities[${index}].aliases 必须是字符串数组`);
    }
    if (raw.kinds != null && (!Array.isArray(raw.kinds) || raw.kinds.some((kind) => typeof kind !== 'string'))) {
      fail(`entities[${index}].kinds 必须是字符串数组`);
    }
    newIds.add(id);
    newEntities.push({
      ...raw,
      id,
      type,
      name,
      ...(raw.city != null ? { city: requireString(raw.city, `entities[${index}].city`) } : {}),
      ...(raw.aliases ? { aliases: raw.aliases.map((alias) => alias.trim()).filter(Boolean) } : {}),
    });
  }

  const knownIds = new Set([...registryIds, ...newIds]);
  const checkRef = (value, label) => {
    const id = requireString(value, label);
    if (!knownIds.has(id)) fail(`${label} 引用了不存在的实体：${id}`);
    return id;
  };
  const registryCityNames = new Set(
    registry.entities.filter((entity) => entity?.type === 'city').map((entity) => entity.name),
  );
  for (const entity of newEntities) {
    if (entity.type === 'city') {
      if (!registryCityNames.has(entity.name)) registryCityNames.add(entity.name);
      continue;
    }
    if (!entity.city) fail(`新实体 ${entity.id} 缺少 city`);
    if (!registryCityNames.has(entity.city)) fail(`新实体 ${entity.id} 的城市不存在：${entity.city}`);
    if (entity.district != null) checkRef(entity.district, `entities.${entity.id}.district`);
  }
  if (!registryCityNames.has(cityName)) fail(`article.city 不是已注册城市：${cityName}`);

  const rawHierarchy = draft.hierarchy ?? [];
  if (!Array.isArray(rawHierarchy)) fail('hierarchy 必须是数组');
  const hierarchyKeys = new Set(
    registry.hierarchy.map((item) => `${item?.child}|${item?.parent}|${item?.relation ?? 'IN_AREA'}`),
  );
  const newHierarchy = [];
  for (const [index, raw] of rawHierarchy.entries()) {
    if (!isRecord(raw)) fail(`hierarchy[${index}] 必须是对象`);
    const child = checkRef(raw.child, `hierarchy[${index}].child`);
    const parent = checkRef(raw.parent, `hierarchy[${index}].parent`);
    if (child === parent) fail(`hierarchy[${index}] 不能指向自身`);
    const relation = raw.relation == null ? 'IN_AREA' : requireString(raw.relation, `hierarchy[${index}].relation`);
    if (relation !== 'IN_AREA') fail(`hierarchy[${index}].relation 只支持 IN_AREA`);
    const key = `${child}|${parent}|${relation}`;
    if (hierarchyKeys.has(key)) continue;
    hierarchyKeys.add(key);
    const evidence = optionalEvidence(raw.evidence, `hierarchy[${index}].evidence`);
    assertEvidenceImage(evidence, `hierarchy[${index}].evidence`);
    newHierarchy.push({
      child,
      parent,
      relation,
      evidence: { ...(evidence ?? {}), article: articleId },
    });
  }

  const routes = draft.routes;
  if (!Array.isArray(routes) || routes.length === 0) fail('routes 至少需要 1 条路线');
  const days = new Set();
  const normalizedRoutes = routes.map((rawRoute, routeIndex) => {
    if (!isRecord(rawRoute)) fail(`routes[${routeIndex}] 必须是对象`);
    const routeId = requireString(rawRoute.id, `routes[${routeIndex}].id`);
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$/.test(routeId)) fail(`routes[${routeIndex}].id 不合法`);
    if (!Number.isInteger(rawRoute.day) || rawRoute.day < 1) fail(`routes[${routeIndex}].day 必须是正整数`);
    if (days.has(rawRoute.day)) fail(`routes 的 day 重复：${rawRoute.day}`);
    days.add(rawRoute.day);
    if (!Array.isArray(rawRoute.stops) || rawRoute.stops.length === 0) fail(`routes[${routeIndex}].stops 不能为空`);
    const orders = new Set();
    const stops = rawRoute.stops.map((stop, stopIndex) => {
      if (!isRecord(stop)) fail(`routes[${routeIndex}].stops[${stopIndex}] 必须是对象`);
      const ref = checkRef(stop.ref, `routes[${routeIndex}].stops[${stopIndex}].ref`);
      if (!Number.isInteger(stop.order) || stop.order < 1) {
        fail(`routes[${routeIndex}].stops[${stopIndex}].order 必须是正整数`);
      }
      if (orders.has(stop.order)) fail(`routes[${routeIndex}] 的 stop.order 重复：${stop.order}`);
      orders.add(stop.order);
      if (stop.transit != null) {
        if (!isRecord(stop.transit)) fail(`routes[${routeIndex}].stops[${stopIndex}].transit 必须是对象`);
        if (stop.transit.mode != null && typeof stop.transit.mode !== 'string') fail('transit.mode 必须是字符串');
        if (stop.transit.minutes != null && (typeof stop.transit.minutes !== 'number' || !Number.isFinite(stop.transit.minutes) || stop.transit.minutes < 0)) {
          fail('transit.minutes 必须是非负数');
        }
      }
      if (stop.arrive != null && typeof stop.arrive !== 'string') fail('stop.arrive 必须是字符串');
      if (stop.note != null && typeof stop.note !== 'string') fail('stop.note 必须是字符串');
      return {
        ...stop,
        ref,
        ...(stop.arrive != null ? { arrive: stop.arrive } : {}),
        ...(stop.transit != null ? { transit: stop.transit } : {}),
        ...(stop.note != null ? { note: stop.note } : {}),
        ...(stop.evidence != null ? { evidence: optionalEvidence(stop.evidence, 'stop.evidence') } : {}),
      };
    });
    for (const [stopIndex, stop] of stops.entries()) {
      assertEvidenceImage(stop.evidence, `routes[${routeIndex}].stops[${stopIndex}].evidence`);
    }
    const routeEvidence =
      rawRoute.evidence != null ? optionalEvidence(rawRoute.evidence, `routes[${routeIndex}].evidence`) : null;
    assertEvidenceImage(routeEvidence, `routes[${routeIndex}].evidence`);
    return {
      ...rawRoute,
      id: routeId,
      day: rawRoute.day,
      ...(rawRoute.name != null ? { name: requireString(rawRoute.name, `routes[${routeIndex}].name`) } : {}),
      stops,
      ...(rawRoute.note != null ? { note: requireString(rawRoute.note, `routes[${routeIndex}].note`, { allowEmpty: true }) } : {}),
      ...(rawRoute.unresolvedStops != null && !Array.isArray(rawRoute.unresolvedStops)
        ? fail(`routes[${routeIndex}].unresolvedStops 必须是数组`)
        : {}),
      ...(routeEvidence != null ? { evidence: routeEvidence } : {}),
    };
  });

  const recommendations = draft.recommendations ?? [];
  if (!Array.isArray(recommendations)) fail('recommendations 必须是数组');
  const normalizedRecommendations = recommendations.map((rec, index) => {
    if (!isRecord(rec)) fail(`recommendations[${index}] 必须是对象`);
    const ref = checkRef(rec.ref, `recommendations[${index}].ref`);
    if (rec.dayPanel != null && (!Number.isInteger(rec.dayPanel) || rec.dayPanel < 1)) {
      fail(`recommendations[${index}].dayPanel 必须是正整数`);
    }
    const evidence = rec.evidence != null ? optionalEvidence(rec.evidence, `recommendations[${index}].evidence`) : null;
    assertEvidenceImage(evidence, `recommendations[${index}].evidence`);
    return {
      ref,
      ...(rec.dayPanel != null ? { dayPanel: rec.dayPanel } : {}),
      ...(rec.note != null ? { note: requireString(rec.note, `recommendations[${index}].note`, { allowEmpty: true }) } : {}),
      ...(evidence != null ? { evidence } : {}),
    };
  });

  const relations = draft.relations ?? [];
  if (!Array.isArray(relations)) fail('relations 必须是数组');
  const relationTypes = new Set(['VIEWPOINT_OF', 'IN_AREA', 'IN_CITY', 'IN_DISTRICT']);
  const normalizedRelations = relations.map((relation, index) => {
    if (!isRecord(relation)) fail(`relations[${index}] 必须是对象`);
    const src = checkRef(relation.src, `relations[${index}].src`);
    const dst = checkRef(relation.dst, `relations[${index}].dst`);
    const type = requireString(relation.type, `relations[${index}].type`);
    if (!relationTypes.has(type)) fail(`relations[${index}].type 不支持：${type}`);
    if (src === dst) fail(`relations[${index}] 不能指向自身`);
    if (relation.props != null && !isRecord(relation.props)) fail(`relations[${index}].props 必须是对象`);
    const evidence = relation.evidence != null ? optionalEvidence(relation.evidence, `relations[${index}].evidence`) : null;
    assertEvidenceImage(evidence, `relations[${index}].evidence`);
    return {
      src,
      dst,
      type,
      ...(relation.props != null ? { props: relation.props } : {}),
      ...(evidence != null ? { evidence } : {}),
    };
  });

  const claims = draft.claims ?? [];
  if (!Array.isArray(claims)) fail('claims 必须是数组');
  const normalizedClaims = claims.map((claim, index) => {
    if (!isRecord(claim)) fail(`claims[${index}] 必须是对象`);
    const ref = checkRef(claim.ref, `claims[${index}].ref`);
    const field = requireString(claim.field, `claims[${index}].field`);
    const value = requireString(claim.value, `claims[${index}].value`);
    if (value.length > 500) fail(`claims[${index}].value 超过 500 字`);
    const evidence = claim.evidence != null ? optionalEvidence(claim.evidence, `claims[${index}].evidence`) : null;
    assertEvidenceImage(evidence, `claims[${index}].evidence`);
    return {
      ref,
      field,
      value,
      ...(evidence != null ? { evidence } : {}),
    };
  });

  const newArticle = {
    schemaVersion: 1,
    article: {
      ...article,
      id: articleId,
      sourceType,
      title,
      city: cityName,
      ...(noteId != null ? { noteId } : {}),
      ...(url != null ? { url } : {}),
      ...(author != null ? { author } : {}),
      ...(publishedAt != null ? { publishedAt } : {}),
      ...(capturedAt != null ? { capturedAt } : {}),
      ...(article.stats != null ? { stats: article.stats } : {}),
    },
    images: normalizedImages,
    routes: normalizedRoutes,
    ...(normalizedRecommendations.length ? { recommendations: normalizedRecommendations } : {}),
    ...(normalizedClaims.length ? { claims: normalizedClaims } : {}),
    ...(normalizedRelations.length ? { relations: normalizedRelations } : {}),
  };

  const mergedRegistry = {
    ...registry,
    entities: [...registry.entities, ...newEntities],
    hierarchy: [...registry.hierarchy, ...newHierarchy],
  };

  const lock = acquireLock(dataDir);
  const articleFile = path.join(articlesDir, `${articleId}.json`);
  const backups = {
    registry: fs.existsSync(registryFile) ? fs.readFileSync(registryFile) : null,
    article: fs.existsSync(articleFile) ? fs.readFileSync(articleFile) : null,
  };
  let touched = false;
  try {
    writeAtomic(articleFile, `${JSON.stringify(newArticle, null, 2)}\n`);
    writeAtomic(registryFile, `${JSON.stringify(mergedRegistry, null, 2)}\n`);
    touched = true;
    runScript(repoRoot, 'build.mjs');
    runScript(repoRoot, 'export-app.mjs');
    const dbPath = path.join(dataDir, 'graph.db');
    const stats = fs.existsSync(dbPath) ? readStats(dbPath) : null;
    return {
      ok: true,
      duplicate: false,
      articleId,
      routeCount: normalizedRoutes.length,
      stats,
    };
  } catch (error) {
    if (touched) {
      try {
        if (backups.article === null) fs.rmSync(articleFile, { force: true });
        else writeAtomic(articleFile, backups.article);
        if (backups.registry !== null) writeAtomic(registryFile, backups.registry);
        runScript(repoRoot, 'build.mjs');
        runScript(repoRoot, 'export-app.mjs');
      } catch {
        const wrapped = new IngestError(
          `${error instanceof Error ? error.message : String(error)}；回滚旧事实源后重建失败，请手动运行 build/export`,
          'INGEST_ROLLBACK_FAILED',
        );
        throw wrapped;
      }
    }
    throw error;
  } finally {
    lock.release();
  }
}

function parseArgs(argv) {
  const out = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') {
      out.json = true;
      continue;
    }
    if (arg === '--article' || arg === '--repo') {
      const value = argv[++index];
      if (!value) throw new IngestError(`${arg} 缺少值`);
      out[arg.slice(2)] = value;
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      out.help = true;
      continue;
    }
    throw new IngestError(`未知参数：${arg}`);
  }
  return out;
}

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) return { help: true };
  if (!args.article) throw new IngestError('缺少 --article <draft.json>');
  const file = path.resolve(args.article);
  if (!fs.existsSync(file)) throw new IngestError(`找不到草稿文件：${file}`);
  const draft = readJsonFile(file, '草稿');
  return ingestDraft(draft, { ...(args.repo ? { repoRoot: args.repo } : {}) });
}

const invokedDirectly =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  try {
    const result = main();
    if (result?.help) {
      console.log('用法：node tools/graph/ingest.mjs --article <draft.json> [--repo <仓库根>] [--json]');
    } else {
      console.log(JSON.stringify(result, null, 2));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(JSON.stringify({ ok: false, error: message }, null, 2));
    process.exitCode = 1;
  }
}
