import { describe, expect, it } from 'vitest';
import { diffTripPacks, tripPackSchema } from '../src/index.js';
import { makeValidInput } from './fixtures.js';

function makePack() {
  return tripPackSchema.parse(makeValidInput());
}

describe('diffTripPacks', () => {
  it('内容完全相同时没有差异', () => {
    const diff = diffTripPacks(makePack(), makePack());
    expect(diff.changes).toEqual([]);
    expect(diff.counts).toEqual({ added: 0, removed: 0, changed: 0, moved: 0 });
  });

  it('忽略 revision、status 与 meta，只比较用户内容', () => {
    const before = makePack();
    const after = makePack();
    after.revision = 9;
    after.trip.status = 'completed';
    after.meta = { generatedBy: 'app', generatedAt: '2027-02-01', license: 'self-use' };

    const diff = diffTripPacks(before, after);
    expect(diff.changes).toEqual([]);
  });

  it('报告行程、地点、路线、美食、指南与来源的增删改', () => {
    const before = makePack();
    const after = makePack();
    before.pois.push({
      ...before.pois[1]!,
      id: 'p-old-cafe',
      name: '旧咖啡店',
      cat: 'other',
      sourceId: 's2',
    });
    after.trip.title = '重庆轻松五日';
    after.trip.endDate = '2027-01-03';
    after.pois[0]!.intro = '修改后的简介';
    after.pois.push({
      ...after.pois[0]!,
      id: 'p-museum',
      name: '重庆中国三峡博物馆',
      photo: null,
      tags: [],
    });
    after.pois = after.pois.filter((poi) => poi.id !== 'p-old-cafe');
    after.days[0]!.items[1]!.time = '13:00';
    after.foods[0]!.price = '¥90';
    after.guide[0]!.blocks[0] = { type: 'text', content: '带好身份证和充电宝。' };
    after.sources[1]!.ref = '用户补充的餐饮清单（已核对）';

    const diff = diffTripPacks(before, after);
    const find = (action: string, label: string) =>
      diff.changes.find((change) => change.action === action && change.label.includes(label));

    expect(find('changed', '行程标题')?.detail).toContain('重庆轻松五日');
    expect(find('changed', '行程日期')?.detail).toContain('2027-01-03');
    expect(find('changed', '洪崖洞')?.detail).toContain('简介');
    expect(find('added', '重庆中国三峡博物馆')?.detail).toContain('新增地点');
    expect(find('removed', '旧咖啡店')?.detail).toContain('已从攻略中移除');
    expect(find('changed', '第 1 天')?.detail).toContain('新增：某火锅店（13:00，打车 15 分钟）');
    expect(find('changed', '第 1 天')?.detail).toContain('移除：某火锅店（12:30，打车 15 分钟）');
    expect(find('changed', '某火锅店')?.detail).toContain('人均/价格');
    expect(find('changed', '出行准备')?.detail).toContain('内容已更新');
    expect(find('changed', '用户补充的餐饮清单')?.detail).toContain('引用');
  });

  it('同一天同一批安排仅改变顺序时标记为 moved', () => {
    const before = makePack();
    const after = makePack();
    after.days[0]!.items.reverse();

    const diff = diffTripPacks(before, after);
    const change = diff.changes.find((item) => item.kind === 'route');
    expect(change?.action).toBe('moved');
    expect(change?.detail).toContain('顺序调整为：某火锅店');
    expect(diff.counts.moved).toBe(1);
  });

  it('交通方式或时间变化会作为路线内容变化列出，而不是被顺序判断吞掉', () => {
    const before = makePack();
    const after = makePack();
    after.days[0]!.items[0]!.transit = { mode: 'taxi', minutes: 10, note: null, sourceId: 's1' };

    const diff = diffTripPacks(before, after);
    const change = diff.changes.find((item) => item.kind === 'route');
    expect(change?.action).toBe('changed');
    expect(change?.detail).toContain('洪崖洞（09:00，步行 20 分钟）');
    expect(change?.detail).toContain('洪崖洞（09:00，打车 10 分钟）');
  });

  it('指南小节改名表现为旧节移除与新节新增', () => {
    const before = makePack();
    const after = makePack();
    after.guide[0]!.section = '行前清单';

    const diff = diffTripPacks(before, after);
    expect(diff.changes.some((change) => change.kind === 'guide' && change.action === 'removed')).toBe(true);
    expect(diff.changes.some((change) => change.kind === 'guide' && change.action === 'added')).toBe(true);
  });
});
