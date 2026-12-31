import { LocalAgentError } from './errors';

/** 同步键值存储接口；App 默认落到 uni 本地存储，单测可注入内存实现。 */
export interface KeyValueStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export class UniKeyValueStorage implements KeyValueStorage {
  get(key: string): string | null {
    try {
      const value = uni.getStorageSync(key) as unknown;
      if (value === undefined || value === null || value === '') return null;
      return typeof value === 'string' ? value : JSON.stringify(value);
    } catch {
      throw new LocalAgentError('STORAGE', '读取本地数据失败，请稍后重试。');
    }
  }

  set(key: string, value: string): void {
    try {
      uni.setStorageSync(key, value);
    } catch {
      throw new LocalAgentError('STORAGE', '本地存储空间不足或写入失败，请清理部分会话后重试。');
    }
  }

  remove(key: string): void {
    try {
      uni.removeStorageSync(key);
    } catch {
      throw new LocalAgentError('STORAGE', '清除本地数据失败，请稍后重试。');
    }
  }
}

export class MemoryKeyValueStorage implements KeyValueStorage {
  private readonly values = new Map<string, string>();

  get(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  set(key: string, value: string): void {
    this.values.set(key, value);
  }

  remove(key: string): void {
    this.values.delete(key);
  }

  clear(): void {
    this.values.clear();
  }
}
