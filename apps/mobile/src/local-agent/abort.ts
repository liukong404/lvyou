/**
 * App 端 JS 引擎（非浏览器）没有全局 AbortController。
 * 本地 Agent 只用到“标记已中止 + 同步通知监听器”，这里提供等价的最小实现，
 * 避免在运行时直接 new AbortController() 时崩溃。Node/H5 测试仍走同一实现。
 */
export interface AbortSignalLike {
  readonly aborted: boolean;
  readonly reason?: unknown;
  addEventListener(
    type: 'abort',
    listener: () => void,
    options?: { once?: boolean },
  ): void;
  removeEventListener(type: 'abort', listener: () => void): void;
  throwIfAborted(): void;
}

type Listener = () => void;

export class LocalAbortSignal implements AbortSignalLike {
  private readonly listeners = new Set<Listener>();
  private isAborted = false;
  reason: unknown;

  get aborted(): boolean {
    return this.isAborted;
  }

  addEventListener(
    type: 'abort',
    listener: Listener,
    _options?: { once?: boolean },
  ): void {
    if (type !== 'abort') return;
    this.listeners.add(listener);
  }

  removeEventListener(type: 'abort', listener: Listener): void {
    if (type !== 'abort') return;
    this.listeners.delete(listener);
  }

  throwIfAborted(): void {
    if (this.isAborted) {
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    }
  }

  /** 由控制器调用；只生效一次，同步触发全部监听器。 */
  markAborted(reason?: unknown): void {
    if (this.isAborted) return;
    this.isAborted = true;
    this.reason = reason;
    // 中止信号只触发一次；触发后清除全部监听器（等价于 once 语义）。
    const entries = [...this.listeners];
    this.listeners.clear();
    for (const listener of entries) {
      try {
        listener();
      } catch {
        // 中止通知不能影响其他监听器或运行收尾。
      }
    }
  }
}

export class LocalAbortController {
  readonly signal = new LocalAbortSignal();

  abort(reason?: unknown): void {
    this.signal.markAborted(reason);
  }
}

/** 仅当宿主缺少标准实现时兜底；已有实现的 H5/Node 保持原生行为。 */
export function installAbortControllerPolyfill(): void {
  const scope = globalThis as unknown as {
    AbortController?: typeof AbortController;
    AbortSignal?: typeof AbortSignal;
  };
  if (typeof scope.AbortController === 'undefined') {
    scope.AbortController = LocalAbortController as unknown as typeof AbortController;
  }
  if (typeof scope.AbortSignal === 'undefined') {
    scope.AbortSignal = LocalAbortSignal as unknown as typeof AbortSignal;
  }
}
