import { randomBytes } from 'node:crypto';
import {
  hasCityAdminCode,
  isValidCalendarDate,
  validateTripPack,
} from '@lvyou/core';
import type {
  CityDictionaryEntry,
  Day,
  Food,
  GuideSection,
  Poi,
  Source,
  TripPack,
  ValidationIssue,
} from '@lvyou/core';
import { GuideError } from './errors.js';
import type { GuidePlan } from './plan.js';
import type { XhsNote } from './types.js';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function ulid(nowMs = Date.now()): string {
  let time = nowMs;
  let timePart = '';
  for (let index = 0; index < 10; index += 1) {
    timePart = CROCKFORD[time % 32]! + timePart;
    time = Math.floor(time / 32);
  }
  const random = randomBytes(16);
  let randomPart = '';
  for (let index = 0; index < 16; index += 1) {
    randomPart += CROCKFORD[random[index]! % 32]!;
  }
  return timePart + randomPart;
}

/** 以 Asia/Shanghai 为准的 YYYY-MM-DD，不受网关所在机器时区影响。 */
export function shanghaiDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const map = new Map(parts.map((part) => [part.type, part.value]));
  return `${map.get('year')}-${map.get('month')}-${map.get('day')}`;
}

export function addDaysIso(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const value = new Date(Date.UTC(year, month - 1, day + days));
  return value.toISOString().slice(0, 10);
}

export function inclusiveDayCount(startDate: string, endDate: string): number {
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  return Math.round((end - start) / 86_400_000) + 1;
}

export interface ResolvedDates {
  startDate: string;
  endDate: string;
  dayCount: number;
  adjusted: boolean;
}

export function resolveDates(
  input: { startDate?: string; endDate?: string },
  planDayCount: number,
  today: string,
): ResolvedDates {
  let adjusted = false;
  const fallbackNights = Math.max(2, planDayCount > 0 ? planDayCount - 1 : 2);
  let startDate = input.startDate?.trim() || '';
  let endDate = input.endDate?.trim() || '';
  if (startDate && !isValidCalendarDate(startDate)) throw new GuideError('BAD_REQUEST', 'startDate 必须是真实日期 YYYY-MM-DD');
  if (endDate && !isValidCalendarDate(endDate)) throw new GuideError('BAD_REQUEST', 'endDate 必须是真实日期 YYYY-MM-DD');
  if (!startDate && !endDate) {
    startDate = today;
    endDate = addDaysIso(today, fallbackNights);
    adjusted = true;
  } else if (!endDate) {
    endDate = addDaysIso(startDate, fallbackNights);
    adjusted = true;
  } else if (!startDate) {
    startDate = addDaysIso(endDate, -fallbackNights);
    adjusted = true;
  }
  if (endDate < startDate) throw new GuideError('BAD_REQUEST', 'endDate 不能早于 startDate');
  const dayCount = inclusiveDayCount(startDate, endDate);
  if (dayCount > 366) throw new GuideError('LIMIT', '单次行程不能超过 366 天');
  return { startDate, endDate, dayCount, adjusted };
}

function normalizeName(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, '');
}

export interface AssemblePackInput {
  city: CityDictionaryEntry;
  startDate: string;
  endDate: string;
  title?: string;
  plan: GuidePlan;
  notes: { ref: string; note: XhsNote }[];
  /** noteRef -> 已下载并命名好的包内图片路径（images/xxx.jpg）。 */
  sourceFiles?: Record<string, string[]>;
  /** 规范化名称 -> [GCJ-02 经度, 纬度]；只接受真实地理编码结果。 */
  coordinates?: Record<string, [number, number]>;
  today?: string;
  tripId?: string;
}

export interface AssembledPack {
  pack: TripPack;
  issues: ValidationIssue[];
  warnings: string[];
}

export function assembleTripPack(input: AssemblePackInput): AssembledPack {
  const { city, plan, notes } = input;
  const today = input.today ?? shanghaiDate();
  const dayCount = inclusiveDayCount(input.startDate, input.endDate);
  const warnings = [...plan.warnings];
  const sourceIdByRef = new Map<string, string>();
  const sources: Source[] = notes.map(({ ref, note }, index) => {
    const id = `s${index + 1}`;
    sourceIdByRef.set(ref, id);
    const files = input.sourceFiles?.[ref] ?? [];
    const title = note.title.slice(0, 120);
    return {
      id,
      type: 'link',
      ref: (note.url || `小红书笔记《${title}》`).slice(0, 300),
      author: note.author.name.slice(0, 80) || null,
      capturedAt: today,
      files,
    };
  });
  const defaultSourceId = sources[0]?.id;
  if (!defaultSourceId) throw new GuideError('BAD_REQUEST', '至少需要选择一篇小红书笔记作为攻略素材');

  function resolveSourceId(refs: readonly string[]): string {
    for (const ref of refs) {
      const id = sourceIdByRef.get(ref.trim());
      if (id) return id;
    }
    return defaultSourceId!;
  }

  const poiByName = new Map<string, string>();
  const pois: Poi[] = [];
  for (const item of plan.pois) {
    const key = normalizeName(item.name);
    if (poiByName.has(key)) {
      warnings.push(`攻略中重复地点“${item.name}”已合并，只保留第一次出现。`);
      continue;
    }
    const id = `p${pois.length + 1}`;
    poiByName.set(key, id);
    const point = input.coordinates?.[key];
    pois.push({
      id,
      name: item.name.slice(0, 80),
      cat: item.cat,
      district: item.district ? item.district.slice(0, 40) : null,
      geo: point ? 'gcj02' : 'unknown',
      lng: point ? point[0] : null,
      lat: point ? point[1] : null,
      ticket: item.ticket ? item.ticket.slice(0, 200) : null,
      hours: item.hours ? item.hours.slice(0, 200) : null,
      intro: item.intro ? item.intro.slice(0, 4000) : null,
      tips: item.tips ? item.tips.slice(0, 4000) : null,
      photo: null,
      tags: [...new Set(item.tags)].slice(0, 12),
      sourceId: resolveSourceId(item.sourceRefs),
    });
  }

  const dayByIndex = new Map<number, Day>();
  for (const plannedDay of plan.days) {
    if (plannedDay.index > dayCount) {
      warnings.push(`第 ${plannedDay.index} 天超出行程日期范围，已跳过。`);
      continue;
    }
    const existing = dayByIndex.get(plannedDay.index) ?? { index: plannedDay.index, items: [] };
    const seen = new Set(existing.items.map((item) => item.poiId));
    for (const plannedItem of plannedDay.items) {
      const poiId = poiByName.get(normalizeName(plannedItem.poiName));
      if (!poiId) {
        warnings.push(`路线中的“${plannedItem.poiName}”不在地点列表中，已跳过。`);
        continue;
      }
      if (seen.has(poiId)) continue;
      seen.add(poiId);
      existing.items.push({
        poiId,
        time: plannedItem.time,
        transit: plannedItem.transit
          ? {
              mode: plannedItem.transit.mode,
              minutes: plannedItem.transit.minutes,
              note: plannedItem.transit.note ? plannedItem.transit.note.slice(0, 200) : null,
              sourceId: resolveSourceId(plannedItem.sourceRefs),
            }
          : null,
      });
    }
    dayByIndex.set(plannedDay.index, existing);
  }
  const days = [...dayByIndex.values()].sort((a, b) => a.index - b.index);

  const foods: Food[] = plan.foods.map((plannedFood) => ({
    poiId: plannedFood.poiName ? poiByName.get(normalizeName(plannedFood.poiName)) ?? null : null,
    name: plannedFood.name.slice(0, 80),
    dishes: [...new Set(plannedFood.dishes)].slice(0, 30).map((dish) => dish.slice(0, 60)),
    price: plannedFood.price ? plannedFood.price.slice(0, 40) : null,
    review: plannedFood.review ? plannedFood.review.slice(0, 2000) : null,
    photo: null,
    sourceId: resolveSourceId(plannedFood.sourceRefs),
  }));

  const guide: GuideSection[] = [];
  if (plan.summary.trim()) {
    guide.push({ section: '攻略摘要', blocks: [{ type: 'text', content: plan.summary.trim().slice(0, 5000) }] });
  }
  for (const section of plan.guides) {
    guide.push({
      section: section.section.slice(0, 80),
      blocks: section.blocks.map((block) =>
        block.type === 'text'
          ? { type: 'text' as const, content: block.content.slice(0, 5000) }
          : { type: 'list' as const, content: block.content.slice(0, 100).map((item) => item.slice(0, 500)) },
      ),
    });
  }
  if (warnings.length > 0) {
    guide.push({
      section: '出发前核实',
      blocks: [
        {
          type: 'list',
          content: [...new Set(warnings)].slice(0, 100).map((item) => item.slice(0, 500)),
        },
      ],
    });
  }
  guide.push({
    section: '参考笔记',
    blocks: [
      {
        type: 'list',
        content: notes
          .map(({ ref, note }) => {
            const stat = `点赞 ${note.stats.liked} / 收藏 ${note.stats.collected}`;
            return `${ref} · ${note.title.slice(0, 100)} · ${note.author.name.slice(0, 40)} · ${stat}`.slice(0, 500);
          })
          .slice(0, 100),
      },
    ],
  });

  const title = (input.title?.trim() || plan.title.trim() || `${city.name}旅行攻略`).slice(0, 80);
  const pack: TripPack = {
    schemaVersion: 1,
    revision: 1,
    trip: {
      id: `trip-${input.tripId ?? ulid()}`,
      title,
      startDate: input.startDate,
      endDate: input.endDate,
      status: 'planning',
    },
    city: {
      adminCode: city.adminCode,
      name: city.name,
      province: city.province,
      center: [city.center[0], city.center[1]],
    },
    pois,
    days,
    foods,
    guide,
    sources,
    meta: {
      generatedBy: 'agent',
      generatedAt: today,
      license: 'personal-use',
    },
  };

  const imagePaths = new Set<string>(Object.values(input.sourceFiles ?? {}).flat());
  const validation = validateTripPack(pack, {
    cityExists: hasCityAdminCode,
    imageExists: (imagePath) => imagePaths.has(imagePath),
  });
  if (!validation.ok || !validation.pack) {
    const messages = validation.issues
      .filter((issue) => issue.severity === 'error')
      .slice(0, 8)
      .map((issue) => `${issue.code}：${issue.message}`);
    throw new GuideError('PACK_INVALID', `攻略草稿未通过 Trip Pack 校验：${messages.join('；')}`);
  }
  const normalized = validation.pack;
  return {
    pack: normalized,
    issues: validation.issues,
    warnings: [...new Set(warnings)],
  };
}

/** 未配置模型时的素材草稿：保留原文与来源，不伪装成已经规划好的路线。 */
export function materialPlan(cityName: string, notes: { ref: string; note: XhsNote }[]): GuidePlan {
  const items = notes.slice(0, 100).map(({ ref, note }) => {
    const intro = note.desc.replace(/\s+/g, ' ').trim().slice(0, 380);
    return `[${ref}] 《${note.title.slice(0, 80)}》 · ${note.author.name} · 点赞 ${note.stats.liked} / 收藏 ${note.stats.collected}${intro ? `：${intro}` : ''}`.slice(0, 500);
  });
  return {
    title: `${cityName}攻略素材草稿`,
    summary:
      '这是未经 AI 整理的素材草稿：已保留所选小红书笔记的标题、作者、互动数据与正文摘录，但尚未生成路线、景点和美食清单。配置模型后重新生成，即可得到可执行的每日路线。',
    pois: [],
    days: [],
    foods: [],
    guides: [
      {
        section: '已选小红书素材',
        blocks: [{ type: 'list', content: items.length > 0 ? items : ['所选笔记没有可摘录的正文，请打开原文查看。'] }],
      },
    ],
    warnings: ['尚未配置 AI 模型，本稿只有素材，没有路线、景点与美食规划。'],
  };
}
