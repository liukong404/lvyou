/**
 * 测试夹具：一个语义完整、校验通过的 Trip Pack v1。
 * 每次调用返回全新对象，测试可自由改写字段。
 */
export const VALID_TRIP_ID = 'trip-01J9F2K3M4N5P6Q7R8S9T0ABCD';
export const VALID_IMAGES = ['images/hongyadong.webp'];

// 使用宽松类型便于测试构造非法输入；生产类型由 schema 推导。
export function makeValidInput(): Record<string, any> {
  return {
    schemaVersion: 1,
    revision: 1,
    trip: {
      id: VALID_TRIP_ID,
      title: '重庆4日游',
      startDate: '2026-12-30',
      endDate: '2027-01-02',
      status: 'planning',
    },
    city: {
      adminCode: '500000',
      name: '重庆',
      province: '重庆市',
      center: [106.5516, 29.563],
    },
    pois: [
      {
        id: 'p-hongyadong',
        name: '洪崖洞',
        cat: 'spot',
        district: '渝中区',
        geo: 'gcj02',
        lng: 106.579,
        lat: 29.563,
        ticket: '免费',
        hours: '全天',
        intro: null,
        tips: null,
        photo: 'images/hongyadong.webp',
        tags: ['地标', '夜景'],
        sourceId: 's1',
      },
      {
        id: 'p-hotpot',
        name: '某火锅店',
        cat: 'food',
        district: '渝中区',
        geo: 'unknown',
        lng: null,
        lat: null,
        ticket: null,
        hours: null,
        intro: null,
        tips: null,
        photo: null,
        tags: [],
        sourceId: 's2',
      },
    ],
    days: [
      {
        index: 1,
        items: [
          {
            poiId: 'p-hongyadong',
            time: '09:00',
            transit: { mode: 'walk', minutes: 20, note: '山城步道→解放碑', sourceId: 's1' },
          },
          {
            poiId: 'p-hotpot',
            time: '12:30',
            transit: { mode: 'taxi', minutes: 15, note: null, sourceId: 's1' },
          },
        ],
      },
      {
        index: 2,
        items: [
          {
            poiId: 'p-hongyadong',
            time: '10:00',
            transit: null,
          },
        ],
      },
    ],
    foods: [
      {
        poiId: 'p-hotpot',
        name: '某火锅店',
        dishes: ['毛肚'],
        price: '¥80',
        review: null,
        photo: null,
        sourceId: 's2',
      },
    ],
    guide: [
      {
        section: '出行准备',
        blocks: [
          { type: 'list', content: ['身份证', '充电宝'] },
          { type: 'text', content: '山地步行多，穿舒适的鞋。' },
        ],
      },
    ],
    sources: [
      {
        id: 's1',
        type: 'screenshot',
        ref: '小红书笔记《重庆4日游》',
        author: null,
        capturedAt: '2026-12-30',
        files: ['images/hongyadong.webp'],
      },
      {
        id: 's2',
        type: 'text',
        ref: '用户补充的餐饮清单',
        author: null,
        capturedAt: '2026-12-30',
        files: [],
      },
    ],
    meta: {
      generatedBy: 'pc-ai',
      generatedAt: '2026-12-30',
      license: 'self-use',
    },
  };
}
