import { describe, expect, it } from 'vitest';
import { displaySourceTitle } from '../src/services/graph-search.js';

describe('displaySourceTitle', () => {
  it('去掉标题里的 emoji 与变体选择符，保留中文和数字', () => {
    expect(displaySourceTitle('🏃这个假期，必须要去一趟重庆！')).toBe('这个假期，必须要去一趟重庆！');
    expect(displaySourceTitle('重庆两天行程｜夜景地道小吃全打卡')).toBe('重庆两天行程｜夜景地道小吃全打卡');
    expect(displaySourceTitle('Day 2：鹅岭二厂 ➊')).toBe('Day 2：鹅岭二厂');
  });

  it('只含空白或空值的标题返回空串', () => {
    expect(displaySourceTitle(null)).toBe('');
    expect(displaySourceTitle(undefined)).toBe('');
    expect(displaySourceTitle('   \n\t ')).toBe('');
  });

  it('保留非 emoji 的增补平面字符（如生僻字）', () => {
    expect(displaySourceTitle('𠀀山')).toBe('𠀀山');
  });
});
