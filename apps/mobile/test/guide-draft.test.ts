import { describe, expect, it } from 'vitest';
import type { TripPack } from '@lvyou/core';
import {
  addDraftDayItem,
  addDraftFood,
  addDraftPoi,
  moveDraftDayItem,
  removeDraftDayItem,
  removeDraftFood,
  removeDraftPoi,
  setDraftDayItemTime,
  updateDraftFood,
  updateDraftPoi,
  updateDraftTripMeta,
} from '../src/utils/guide-draft.js';

function makePack(): TripPack {
  return {
    schemaVersion: 1,
    revision: 3,
    trip: {
      id: 'trip-01J9F2K3M4N5P6Q7R8S9T0ABCD',
      title: '重庆两日',
      startDate: '2027-01-01',
      endDate: '2027-01-02',
      status: 'completed',
    },
    city: { adminCode: '500000', name: '重庆', province: '重庆市', center: [106.5516, 29.563] },
    pois: [
      {
        id: 'p1',
        name: '解放碑',
        cat: 'spot',
        district: '渝中区',
        geo: 'unknown',
        lng: null,
        lat: null,
        ticket: null,
        hours: null,
        intro: '城市地标',
        tips: null,
        photo: null,
        tags: [],
        sourceId: 's1',
      },
      {
        id: 'p2',
        name: '某火锅店',
        cat: 'food',
        district: null,
        geo: 'unknown',
        lng: null,
        lat: null,
        ticket: null,
        hours: null,
        intro: null,
        tips: null,
        photo: null,
        tags: [],
        sourceId: 's1',
      },
    ],
    days: [
      { index: 1, items: [{ poiId: 'p1', time: '09:00', transit: null }] },
      { index: 2, items: [{ poiId: 'p2', time: '12:00', transit: null }] },
    ],
    foods: [
      {
        poiId: 'p2',
        name: '某火锅店',
        dishes: ['毛肚'],
        price: '¥80',
        review: null,
        photo: null,
        sourceId: 's1',
      },
    ],
    guide: [{ section: '路线总览', blocks: [{ type: 'text', content: '第一天渝中。' }] }],
    sources: [
      {
        id: 's1',
        type: 'link',
        ref: 'https://example.com/note',
        author: '作者',
        capturedAt: '2027-01-01',
        files: [],
      },
    ],
    meta: { generatedBy: 'agent', generatedAt: '2027-01-01', license: 'personal-use' },
  };
}

describe('guide-draft 草稿编辑工具', () => {
  it('新增地点与路线安排时不修改原草稿，并保留已完成状态与 revision', () => {
    const before = makePack();
    const withPoi = addDraftPoi(before, { name: '三峡博物馆', cat: 'spot' });
    const withItem = addDraftDayItem(withPoi, 1, 'p3');

    expect(before.pois).toHaveLength(2);
    expect(before.days[0]!.items).toHaveLength(1);
    expect(withItem.pois[2]).toMatchObject({
      id: 'p3',
      name: '三峡博物馆',
      geo: 'unknown',
      lng: null,
      lat: null,
      sourceId: 's1',
    });
    expect(withItem.days[0]!.items[1]).toEqual({ poiId: 'p3', time: null, transit: null });
    expect(withItem.revision).toBe(3);
    expect(withItem.trip.status).toBe('completed');
  });

  it('没有来源时新增地点会创建明确标注的本地补充来源', () => {
    const before = makePack();
    before.sources = [];
    before.pois = [];
    before.days = [];
    before.foods = [];
    const next = addDraftPoi(before, { name: '手工补充点', cat: 'other' });

    expect(next.sources).toHaveLength(1);
    expect(next.sources[0]).toMatchObject({ id: 's-local-1', ref: 'App 内手动补充', files: [] });
    expect(next.pois[0]!.sourceId).toBe('s-local-1');
  });

  it('支持路线条目改时间、上下移动与删除', () => {
    const before = makePack();
    const withPoi = addDraftPoi(before, { name: '三峡博物馆', cat: 'spot' });
    const withSecond = addDraftDayItem(withPoi, 1, 'p3');
    const timed = setDraftDayItemTime(withSecond, 1, 1, '14:30');
    const moved = moveDraftDayItem(timed, 1, 1, -1);
    const removed = removeDraftDayItem(moved, 1, 0);

    expect(timed.days[0]!.items[1]!.time).toBe('14:30');
    expect(moved.days[0]!.items.map((item) => item.poiId)).toEqual(['p3', 'p1']);
    expect(removed.days[0]!.items.map((item) => item.poiId)).toEqual(['p1']);
    expect(timed.days[0]!.items.map((item) => item.poiId)).toEqual(['p1', 'p3']);
  });

  it('移除地点会清理路线引用，并把美食保留为未关联条目', () => {
    const next = removeDraftPoi(makePack(), 'p2');
    expect(next.pois.map((poi) => poi.id)).toEqual(['p1']);
    expect(next.days[1]!.items).toEqual([]);
    expect(next.foods[0]!.poiId).toBeNull();
    expect(next.foods[0]!.name).toBe('某火锅店');
  });

  it('可修改地点与行程信息，空名称交给保存前校验拦截', () => {
    const changed = updateDraftPoi(makePack(), 'p1', {
      name: '解放碑步行街',
      intro: '适合傍晚散步',
    });
    const renamed = updateDraftTripMeta(changed, { title: '重庆慢行两日', endDate: '2027-01-03' });
    const empty = updateDraftPoi(makePack(), 'p1', { name: '' });

    expect(renamed.pois[0]).toMatchObject({ name: '解放碑步行街', intro: '适合傍晚散步' });
    expect(renamed.trip).toMatchObject({ title: '重庆慢行两日', endDate: '2027-01-03' });
    expect(renamed.revision).toBe(3);
    expect(empty.pois[0]!.name).toBe('');
  });

  it('从美食地点补充、编辑与移除美食条目', () => {
    const before = makePack();
    before.foods = [];
    const added = addDraftFood(before, 'p2');
    const duplicate = addDraftFood(added, 'p2');
    const edited = updateDraftFood(added, 0, { name: '江边火锅', price: '¥95', review: '提前排队' });
    const removed = removeDraftFood(edited, 0);

    expect(added.foods).toHaveLength(1);
    expect(added.foods[0]).toMatchObject({ poiId: 'p2', name: '某火锅店', dishes: [] });
    expect(duplicate.foods).toHaveLength(1);
    expect(edited.foods[0]).toMatchObject({ name: '江边火锅', price: '¥95', review: '提前排队' });
    expect(removed.foods).toEqual([]);
  });
});
