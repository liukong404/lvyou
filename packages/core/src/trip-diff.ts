import type { Food, GuideSection, Poi, Source, TripPack } from './schema.js';

export type TripPackDiffKind = 'trip' | 'city' | 'poi' | 'route' | 'food' | 'guide' | 'source';
export type TripPackDiffAction = 'added' | 'removed' | 'changed' | 'moved';

export interface TripPackDifference {
  kind: TripPackDiffKind;
  action: TripPackDiffAction;
  label: string;
  detail: string;
}

export interface TripPackDiff {
  changes: TripPackDifference[];
  counts: Record<TripPackDiffAction, number>;
}

function equal(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function changedFields<T extends object>(
  before: T,
  after: T,
  fields: Array<[keyof T, string]>,
): string[] {
  return fields
    .filter(([key]) => !equal(before[key], after[key]))
    .map(([, label]) => label);
}

function countBy(items: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
  return counts;
}

function occurrenceKeys(values: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return values.map((value) => {
    const occurrence = seen.get(value) ?? 0;
    seen.set(value, occurrence + 1);
    return `${value}\u0000${occurrence}`;
  });
}

function sourceLabel(source: Source): string {
  const shortRef = source.ref.length > 48 ? `${source.ref.slice(0, 48)}…` : source.ref;
  return `来源「${shortRef}」`;
}

function transitLabel(item: TripPack['days'][number]['items'][number]): string {
  if (!item.transit) return '';
  const mode = item.transit.mode === 'walk' ? '步行' : item.transit.mode === 'taxi' ? '打车' : '地铁';
  return `${mode} ${item.transit.minutes} 分钟`;
}

/**
 * 生成保存前的人工可读差异。只比较用户内容，不比较 revision、meta 与 status：
 * revision 由保存动作递增，status 由本地 store 保留，二者都不应被草稿覆盖。
 */
export function diffTripPacks(before: TripPack, after: TripPack): TripPackDiff {
  const changes: TripPackDifference[] = [];
  const push = (
    kind: TripPackDiffKind,
    action: TripPackDiffAction,
    label: string,
    detail: string,
  ): void => {
    changes.push({ kind, action, label, detail });
  };

  if (before.trip.title !== after.trip.title) {
    push('trip', 'changed', '行程标题', `「${before.trip.title}」→「${after.trip.title}」`);
  }
  if (before.trip.startDate !== after.trip.startDate || before.trip.endDate !== after.trip.endDate) {
    push(
      'trip',
      'changed',
      '行程日期',
      `${before.trip.startDate} 至 ${before.trip.endDate} → ${after.trip.startDate} 至 ${after.trip.endDate}`,
    );
  }

  if (
    before.city.adminCode !== after.city.adminCode ||
    before.city.name !== after.city.name ||
    before.city.province !== after.city.province
  ) {
    push(
      'city',
      'changed',
      '目的地',
      `「${before.city.name}」→「${after.city.name}」`,
    );
  }

  const beforePois = new Map(before.pois.map((poi) => [poi.id, poi]));
  const afterPois = new Map(after.pois.map((poi) => [poi.id, poi]));
  for (const [id, poi] of beforePois) {
    if (!afterPois.has(id)) push('poi', 'removed', `地点「${poi.name}」`, '已从攻略中移除');
  }
  for (const [id, poi] of afterPois) {
    if (!beforePois.has(id)) push('poi', 'added', `地点「${poi.name}」`, '新增地点');
  }
  const poiFields: Array<[keyof Poi, string]> = [
    ['name', '名称'],
    ['cat', '分类'],
    ['district', '区域'],
    ['geo', '坐标类型'],
    ['lng', '经度'],
    ['lat', '纬度'],
    ['ticket', '门票'],
    ['hours', '开放时间'],
    ['intro', '简介'],
    ['tips', '贴士'],
    ['photo', '图片'],
    ['tags', '标签'],
    ['sourceId', '来源'],
  ];
  for (const [id, afterPoi] of afterPois) {
    const beforePoi = beforePois.get(id);
    if (!beforePoi) continue;
    const fields = changedFields(beforePoi, afterPoi, poiFields);
    if (fields.length > 0) {
      push('poi', 'changed', `地点「${afterPoi.name}」`, `已修改：${fields.join('、')}`);
    }
  }

  const beforeDays = new Map(before.days.map((day) => [day.index, day]));
  const afterDays = new Map(after.days.map((day) => [day.index, day]));
  for (const day of before.days) {
    if (!afterDays.has(day.index)) {
      push('route', 'removed', `第 ${day.index} 天`, `移除 ${day.items.length} 个安排`);
    }
  }
  for (const day of after.days) {
    if (!beforeDays.has(day.index)) {
      push('route', 'added', `第 ${day.index} 天`, `新增 ${day.items.length} 个安排`);
    }
  }
  for (const [index, afterDay] of afterDays) {
    const beforeDay = beforeDays.get(index);
    if (!beforeDay) continue;
    const display = (pack: TripPack, item: TripPack['days'][number]['items'][number]) => {
      const name = pack.pois.find((poi) => poi.id === item.poiId)?.name ?? item.poiId;
      const timing = [
        item.time ?? (item.transit ? '时间待定' : ''),
        transitLabel(item),
      ].filter((part) => part.length > 0);
      return `${name}${timing.length > 0 ? `（${timing.join('，')}）` : ''}`;
    };
    const beforeItems = beforeDay.items.map((item) => ({
      key: JSON.stringify(item),
      label: display(before, item),
    }));
    const afterItems = afterDay.items.map((item) => ({
      key: JSON.stringify(item),
      label: display(after, item),
    }));
    const beforeCounts = countBy(beforeItems.map((item) => item.key));
    const afterCounts = countBy(afterItems.map((item) => item.key));
    const added: string[] = [];
    const removed: string[] = [];
    for (const [key, count] of afterCounts) {
      const delta = count - (beforeCounts.get(key) ?? 0);
      if (delta > 0) {
        const label = afterItems.find((item) => item.key === key)?.label ?? key;
        added.push(...Array.from({ length: delta }, () => label));
      }
    }
    for (const [key, count] of beforeCounts) {
      const delta = count - (afterCounts.get(key) ?? 0);
      if (delta > 0) {
        const label = beforeItems.find((item) => item.key === key)?.label ?? key;
        removed.push(...Array.from({ length: delta }, () => label));
      }
    }
    if (added.length > 0 || removed.length > 0) {
      const parts: string[] = [];
      if (added.length > 0) parts.push(`新增：${added.join('、')}`);
      if (removed.length > 0) parts.push(`移除：${removed.join('、')}`);
      push('route', 'changed', `第 ${index} 天`, parts.join('；'));
      continue;
    }
    const beforeOrder = beforeItems.map((item) => item.key);
    const afterOrder = afterItems.map((item) => item.key);
    if (!equal(beforeOrder, afterOrder)) {
      push('route', 'moved', `第 ${index} 天`, `顺序调整为：${afterItems.map((item) => item.label).join(' → ')}`);
    }
  }

  const foodKeys = (foods: readonly Food[]) =>
    occurrenceKeys(foods.map((food) => `${food.poiId ?? ''}\u0000${food.name}`));
  const beforeFoodKeys = foodKeys(before.foods);
  const afterFoodKeys = foodKeys(after.foods);
  const beforeFoods = new Map(before.foods.map((food, index) => [beforeFoodKeys[index]!, food]));
  const afterFoods = new Map(after.foods.map((food, index) => [afterFoodKeys[index]!, food]));
  for (const [key, food] of beforeFoods) {
    if (!afterFoods.has(key)) push('food', 'removed', `美食「${food.name}」`, '已从清单移除');
  }
  for (const [key, food] of afterFoods) {
    if (!beforeFoods.has(key)) push('food', 'added', `美食「${food.name}」`, '新增美食');
  }
  for (const [key, afterFood] of afterFoods) {
    const beforeFood = beforeFoods.get(key);
    if (!beforeFood) continue;
    const fields = changedFields(beforeFood, afterFood, [
      ['name', '名称'],
      ['poiId', '关联地点'],
      ['dishes', '推荐菜'],
      ['price', '人均/价格'],
      ['review', '短评'],
      ['photo', '图片'],
      ['sourceId', '来源'],
    ]);
    if (fields.length > 0) {
      push('food', 'changed', `美食「${afterFood.name}」`, `已修改：${fields.join('、')}`);
    }
  }

  const sectionKeys = (sections: readonly GuideSection[]) =>
    occurrenceKeys(sections.map((section) => section.section));
  const beforeSectionKeys = sectionKeys(before.guide);
  const afterSectionKeys = sectionKeys(after.guide);
  const beforeSections = new Map(
    before.guide.map((section, index) => [beforeSectionKeys[index]!, section]),
  );
  const afterSections = new Map(
    after.guide.map((section, index) => [afterSectionKeys[index]!, section]),
  );
  for (const [key, section] of beforeSections) {
    if (!afterSections.has(key)) push('guide', 'removed', `指南「${section.section}」`, '已移除');
  }
  for (const [key, section] of afterSections) {
    if (!beforeSections.has(key)) push('guide', 'added', `指南「${section.section}」`, '新增指南');
  }
  for (const [key, afterSection] of afterSections) {
    const beforeSection = beforeSections.get(key);
    if (beforeSection && !equal(beforeSection.blocks, afterSection.blocks)) {
      push('guide', 'changed', `指南「${afterSection.section}」`, '内容已更新');
    }
  }

  const beforeSources = new Map(before.sources.map((source) => [source.id, source]));
  const afterSources = new Map(after.sources.map((source) => [source.id, source]));
  for (const [id, source] of beforeSources) {
    if (!afterSources.has(id)) push('source', 'removed', sourceLabel(source), '来源已移除');
  }
  for (const [id, source] of afterSources) {
    if (!beforeSources.has(id)) push('source', 'added', sourceLabel(source), '新增来源');
  }
  for (const [id, afterSource] of afterSources) {
    const beforeSource = beforeSources.get(id);
    if (!beforeSource) continue;
    const fields = changedFields(beforeSource, afterSource, [
      ['type', '类型'],
      ['ref', '引用'],
      ['author', '作者'],
      ['capturedAt', '采集日期'],
      ['files', '图片'],
    ]);
    if (fields.length > 0) {
      push('source', 'changed', sourceLabel(afterSource), `已修改：${fields.join('、')}`);
    }
  }

  const counts: Record<TripPackDiffAction, number> = {
    added: 0,
    removed: 0,
    changed: 0,
    moved: 0,
  };
  for (const change of changes) counts[change.action] += 1;
  return { changes, counts };
}
