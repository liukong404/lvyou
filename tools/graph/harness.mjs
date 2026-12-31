#!/usr/bin/env node
/**
 * 可迭代的旅行规划 agent harness。
 *
 *   node tools/graph/harness.mjs --city 重庆 --prompt "3天，少走路，想吃火锅，住解放碑"
 *
 * 流程：图里的文章路线 → 初始方案（站点最多的原始模板）→ 评估器打分/提问题
 *       → 逐日替换路线、接受更高分 → 没有改进时停止 → 输出路线卡并落盘。
 * 可选 --llm：配置 OpenAI-compatible 模型后，让模型基于评估反馈继续修订。
 * 配置（至少三个）：
 *   GRAPH_LLM_BASE_URL / GRAPH_LLM_API_KEY / GRAPH_LLM_MODEL
 *   或复用 XHS_LLM_BASE_URL / XHS_LLM_API_KEY / XHS_LLM_MODEL
 */
import fs from 'node:fs';
import path from 'node:path';
import { graphDataDir, openGraph } from './lib.mjs';
import { expandPlan, evaluateSelections, parseSpec, planItinerary } from './planner.mjs';

const MODE_LABEL = {
  walk: '步行',
  bus: '公交',
  rail: '轻轨',
  subway: '地铁',
  taxi: '打车',
  car: '乘车',
  unspecified: '未标方式',
};

function transitLabel(t) {
  if (!t) return '';
  const mode = t.mode ? MODE_LABEL[t.mode] ?? t.mode : '';
  const mins = t.minutes != null ? `${t.minutes}分` : '';
  return [mode, mins].filter(Boolean).join(' ') || '未标';
}

function usage() {
  console.log(`用法：
  node tools/graph/harness.mjs --city 重庆 --prompt "3天，少走路，想吃火锅，住解放碑"

可选参数：
  --city <城市>            默认从 prompt 识别或 重庆
  --days <1-7>             不填时从 prompt 识别
  --prompt "<需求>"        自然语言需求
  --base <片区>            住宿片区（不填时从 prompt 识别）
  --wants a,b,c            偏好标签：food,hotpot,easy_pace,family,night_view,photo_spot,heritage_street,culture,park
  --max-iterations <n>     确定性迭代上限，默认 6
  --llm                    尝试用模型基于评估反馈继续修订（需环境变量）
  --llm-rounds <n>         LLM 修订轮数，默认 2
  --out <file>             输出 JSON 路径，默认 data/graph/plans/<时间>-<城市>.json
  --help                   显示帮助`);
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--llm') {
      out.llm = true;
      continue;
    }
    if (a === '--help' || a === '-h') {
      out.help = true;
      continue;
    }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const val = argv[++i];
      if (val === undefined) throw new Error(`参数 --${key} 缺少值`);
      out[key] = val;
    } else {
      out._.push(a);
    }
  }
  return out;
}

function extractJsonObject(text) {
  let t = String(text ?? '').trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  if (fence?.[1]) t = fence[1].trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('模型没有返回 JSON 对象');
  return JSON.parse(t.slice(start, end + 1));
}

function normalizeSelections(parsed, days, allowed) {
  const raw = Array.isArray(parsed?.selections) ? parsed.selections : Array.isArray(parsed) ? parsed : null;
  if (!raw) return null;
  const byDay = new Map();
  for (const item of raw) {
    const day = Number(item?.day);
    const routeId = item?.routeId;
    if (!Number.isInteger(day) || day < 1 || day > days) continue;
    if (typeof routeId !== 'string' || !allowed.has(routeId)) continue;
    byDay.set(day, { day, routeId });
  }
  if (byDay.size !== days) return null;
  return Array.from({ length: days }, (_, i) => byDay.get(i + 1));
}

function buildRevisePrompt(spec, routes, best, round) {
  const pref = spec.preferences.length ? spec.preferences.join(', ') : '（无）';
  const routeLines = routes
    .map(
      (r) =>
        `- ${r.id}｜${r.name}｜文章：${r.articleTitle ?? '?'}（原始 Day${r.day ?? '?'}）｜站点：${r.stops.join(' → ')}｜可挂美食：${r.foods.length ? r.foods.join('、') : '无'}`,
    )
    .join('\n');
  const cur = best.selections.map((s) => `Day${s.day}: ${s.routeId}`).join('；');
  const issues = best.evaluation.issues.length
    ? best.evaluation.issues.map((i) => `- ${i}`).join('\n')
    : '- 无';
  return [
    `你是旅行路线规划 agent。第 ${round} 轮修订。只能从下面候选路线里选；不得编造路线、站点、距离、商家。`,
    `需求：城市=${spec.city}；天数=${spec.days}；住宿片区=${spec.base ?? '未指定'}；偏好=${pref}`,
    `当前方案（分数 ${best.evaluation.score}）：${cur}`,
    `当前问题：\n${issues}`,
    `请给出一个分数更高的方案：每天一条路线，尽量不重复站点，优先覆盖偏好与美食。`,
    `只输出 JSON：{"selections":[{"day":1,"routeId":"..."}],"notes":"一句话说明改了什么"}`,
    `候选路线：\n${routeLines}`,
  ].join('\n');
}

async function chat(env, prompt) {
  const url = `${env.baseUrl.replace(/\/$/, '')}/chat/completions`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.apiKey}`,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      model: env.model,
      messages: [
        {
          role: 'system',
          content:
            '你是严谨的旅行路线规划助手，只能使用用户给出的图数据库候选路线，不编造任何图里没有的路线、站点、距离或商家。只输出符合要求的 JSON。',
        },
        { role: 'user', content: prompt },
      ],
      temperature: 0.2,
      stream: false,
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error(`模型服务返回 HTTP ${response.status}`);
  const payload = await response.json();
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('模型返回内容为空');
  return content;
}

async function llmRevise(db, spec, result, roundsN) {
  const env = {
    baseUrl: process.env.GRAPH_LLM_BASE_URL || process.env.XHS_LLM_BASE_URL || '',
    apiKey: process.env.GRAPH_LLM_API_KEY || process.env.XHS_LLM_API_KEY || '',
    model: process.env.GRAPH_LLM_MODEL || process.env.XHS_LLM_MODEL || '',
  };
  if (!env.baseUrl || !env.apiKey || !env.model) {
    return { available: false, reason: '未配置 GRAPH_LLM_*（或 XHS_LLM_*）环境变量，跳过 LLM 迭代', rounds: [] };
  }
  const allowed = new Set(result.routes.map((r) => r.id));
  let best = { selections: result.best.selections, evaluation: result.best.evaluation };
  const rounds = [];
  for (let round = 1; round <= roundsN; round++) {
    const prompt = buildRevisePrompt(spec, result.routes, best, round);
    let content;
    try {
      content = await chat(env, prompt);
    } catch (error) {
      rounds.push({ round, error: error instanceof Error ? error.message : String(error) });
      break;
    }
    let parsed;
    try {
      parsed = extractJsonObject(content);
    } catch (error) {
      rounds.push({ round, error: error instanceof Error ? error.message : String(error) });
      continue;
    }
    const selections = normalizeSelections(parsed, spec.days, allowed);
    if (!selections) {
      rounds.push({ round, error: '模型输出缺少有效的 selections（必须是图里已有的路线 id，且覆盖每一天）' });
      continue;
    }
    const ev = evaluateSelections(db, spec, selections);
    const accepted = ev.score > best.evaluation.score + 0.0001;
    rounds.push({
      round,
      score: ev.score,
      accepted,
      selections,
      notes: typeof parsed.notes === 'string' ? parsed.notes : '',
      issues: ev.issues,
    });
    if (accepted) best = { selections, evaluation: ev };
  }
  if (rounds.some((r) => r.accepted)) {
    return { available: true, rounds, acceptedSelections: best.selections, bestEvaluation: best.evaluation };
  }
  return { available: true, rounds };
}

function printSummary(doc, outFile) {
  console.log(
    `城市：${doc.spec.city}｜天数：${doc.spec.days}｜住宿片区：${doc.spec.base ?? '未指定'}｜偏好：${doc.spec.preferences.join('、') || '无'}`,
  );
  console.log(`最终分数：${doc.best.evaluation.score}`);
  console.log('迭代：');
  for (const it of doc.iterations) {
    const delta = it.delta != null && it.delta !== 0 ? `（${it.delta > 0 ? '+' : ''}${it.delta}）` : '';
    console.log(`- #${it.iteration} ${it.action}${delta} → ${it.score}`);
  }
  if (doc.llm) {
    console.log(
      doc.llm.available
        ? `LLM：已配置；轮次：${doc.llm.rounds.map((r) => (r.error ? `#${r.round} 错误` : `#${r.round} ${r.score}${r.accepted ? ' 接受' : ' 未采用'}`)).join('；')}`
        : `LLM：${doc.llm.reason}`,
    );
  }
  for (const d of doc.plan.dayList) {
    console.log(`\nDay${d.day}｜${d.routeName}｜来源：${d.sourceArticleTitle}（原始 Day${d.sourceDay}）`);
    for (const s of d.stops) {
      const arrive = s.arrive ? ` @${s.arrive}` : '';
      const tr = s.transit ? `（${transitLabel(s.transit)}）` : '';
      const hl = s.highlights?.length ? `｜${s.highlights.join('；')}` : '';
      console.log(`  ${s.order}. ${s.name}${arrive}${tr}${hl}`);
    }
    if (d.foods.length) {
      console.log('  吃什么：');
      for (const f of d.foods) {
        console.log(`  - ${f.name}${f.branch ? `（${f.branch}）` : ''}｜${f.reason}${f.recNote ? `｜${f.recNote}` : ''}`);
      }
    } else {
      console.log('  吃什么：图里暂无');
    }
    if (d.note) console.log(`  备注：${d.note}`);
  }
  console.log('\n问题：');
  if (!doc.best.evaluation.issues.length) console.log('- 无');
  for (const i of doc.best.evaluation.issues) console.log(`- ${i}`);
  console.log(`\n已保存：${outFile}`);
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  usage();
  process.exit(0);
}

const db = openGraph();
try {
  const spec = parseSpec(db, {
    city: args.city,
    prompt: args.prompt ?? '',
    days: args.days ? Number(args.days) : null,
    base: args.base,
    wants: args.wants ? String(args.wants).split(',').map((s) => s.trim()).filter(Boolean) : [],
  });
  const maxIterations = args['max-iterations'] ? Number(args['max-iterations']) : 6;
  const result = planItinerary(db, spec, { maxIterations });

  if (args.llm) {
    const roundsN = args['llm-rounds'] ? Number(args['llm-rounds']) : 2;
    const llm = await llmRevise(db, spec, result, roundsN);
    result.llm = llm;
    if (llm.acceptedSelections) {
      result.best = { selections: llm.acceptedSelections, evaluation: llm.bestEvaluation };
      result.plan = expandPlan(db, spec, llm.acceptedSelections);
      const prev = result.iterations[result.iterations.length - 1]?.score ?? 0;
      result.iterations.push({
        iteration: result.iterations.length,
        action: 'LLM 修订被评估器接受',
        score: llm.bestEvaluation.score,
        delta: Math.round((llm.bestEvaluation.score - prev) * 100) / 100,
      });
    }
  }

  const outFile = args.out
    ? path.resolve(args.out)
    : path.join(graphDataDir, 'plans', `${new Date().toISOString().replace(/[:.]/g, '-')}-${spec.city}.json`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const doc = {
    generatedAt: new Date().toISOString(),
    spec,
    iterations: result.iterations,
    best: result.best,
    plan: result.plan,
    routes: result.routes,
    ...(result.llm ? { llm: result.llm } : {}),
  };
  fs.writeFileSync(outFile, JSON.stringify(doc, null, 2));
  printSummary(doc, outFile);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  db.close();
}
