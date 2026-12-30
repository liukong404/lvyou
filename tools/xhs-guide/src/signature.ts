import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { GuideError } from './errors.js';

export interface SignInput {
  api: string;
  data: unknown;
  a1: string;
  method: 'POST' | 'GET';
}

export interface SignOutput {
  xs: string;
  xt: string;
  xsCommon: string;
  xrayTraceId: string | null;
}

export interface SignatureProvider {
  sign(input: SignInput): Promise<SignOutput>;
  close(): Promise<void>;
}

interface PendingSign {
  resolve: (value: SignOutput) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

interface ReadyWaiter {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

const WORKER_SOURCE = [
  "const { parentPort, workerData } = require('node:worker_threads');",
  "const saved = { log: console.log, warn: console.warn, error: console.error };",
  'console.log = () => {}; console.warn = () => {}; console.error = () => {};',
  'let signer = null;',
  'let trace = null;',
  'try {',
  '  require(workerData.xrayFile);',
  "  trace = typeof global.traceId === 'function' ? global.traceId : null;",
  '  signer = require(workerData.signFile);',
  '} catch (error) {',
  "  parentPort.postMessage({ type: 'fatal', message: error && error.message ? error.message : String(error) });",
  '} finally {',
  '  console.log = saved.log; console.warn = saved.warn; console.error = saved.error;',
  '}',
  'if (signer) {',
  "  parentPort.on('message', (request) => {",
  "    if (!request || request.type !== 'sign') return;",
  '    try {',
  '      const result = signer.get_request_headers_params(request.api, request.data, request.a1, request.method);',
  '      let xrayTraceId = null;',
  '      try { if (trace) xrayTraceId = trace(); } catch {}',
  "      parentPort.postMessage({ type: 'signed', id: request.id, result, xrayTraceId });",
  '    } catch (error) {',
  "      parentPort.postMessage({ type: 'failed', id: request.id, message: '签名生成失败' });",
  '    }',
  '  });',
  "  parentPort.postMessage({ type: 'ready' });",
  '}',
].join('\n');

function vendorFiles(): { signFile: string; xrayFile: string } {
  const vendorDir = fileURLToPath(new URL('../vendor/', import.meta.url));
  return {
    signFile: `${vendorDir}xhs_xs_xsc_56.cjs`,
    xrayFile: `${vendorDir}xhs_xray.cjs`,
  };
}

/**
 * 签名 JS 在 Worker 中运行：它会给 global/window 打补丁，放在主进程会污染网关。
 * 仅 Node 侧使用，绝不能打包进 App/WebView（ADR-0008）。
 */
export class WorkerSignatureProvider implements SignatureProvider {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingSign>();
  private readonly readyWaiters = new Set<ReadyWaiter>();
  private ready = false;
  private closed = false;

  constructor(private readonly timeoutMs = 10_000) {}

  async sign(input: SignInput): Promise<SignOutput> {
    if (this.closed) throw new GuideError('SIGNATURE_UNAVAILABLE', '签名服务已关闭');
    const worker = this.ensureWorker();
    await this.waitUntilReady(worker);
    const id = this.nextId;
    this.nextId += 1;
    return new Promise<SignOutput>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new GuideError('SIGNATURE_UNAVAILABLE', '小红书签名超时，请稍后重试'));
      }, this.timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      worker.postMessage({ type: 'sign', id, ...input });
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    const worker = this.worker;
    this.worker = null;
    this.ready = false;
    for (const waiter of this.readyWaiters) {
      clearTimeout(waiter.timer);
      waiter.reject(new GuideError('SIGNATURE_UNAVAILABLE', '签名服务已关闭'));
    }
    this.readyWaiters.clear();
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(new GuideError('SIGNATURE_UNAVAILABLE', '签名服务已关闭'));
    }
    this.pending.clear();
    if (worker) await worker.terminate().catch(() => undefined);
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: vendorFiles(),
      name: 'xhs-signature',
    });
    this.worker = worker;
    this.ready = false;
    worker.on('message', (message: unknown) => this.onMessage(message));
    worker.on('error', () => this.onExit(new Error('签名 Worker 异常退出')));
    worker.on('exit', () => this.onExit(new Error('签名 Worker 已退出')));
    worker.unref();
    return worker;
  }

  private waitUntilReady(worker: Worker): Promise<void> {
    if (this.ready && this.worker === worker) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.readyWaiters.delete(waiter);
        reject(new GuideError('SIGNATURE_UNAVAILABLE', '签名组件加载超时'));
      }, this.timeoutMs);
      timer.unref?.();
      const waiter: ReadyWaiter = {
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
        timer,
      };
      this.readyWaiters.add(waiter);
    });
  }

  private onMessage(message: unknown): void {
    if (typeof message !== 'object' || message === null) return;
    const record = message as Record<string, unknown>;
    if (record.type === 'ready') {
      this.ready = true;
      for (const waiter of this.readyWaiters) waiter.resolve();
      this.readyWaiters.clear();
      return;
    }
    if (record.type === 'fatal') {
      this.onExit(new GuideError('SIGNATURE_UNAVAILABLE', `签名组件加载失败：${String(record.message ?? '未知错误')}`));
      return;
    }
    if (typeof record.id !== 'number') return;
    const item = this.pending.get(record.id);
    if (!item) return;
    this.pending.delete(record.id);
    clearTimeout(item.timer);
    if (record.type === 'signed') {
      const result = record.result as { xs?: unknown; xt?: unknown; xs_common?: unknown } | undefined;
      const xt = typeof result?.xt === 'number' && Number.isFinite(result.xt) ? String(result.xt) : result?.xt;
      if (
        !result ||
        typeof result.xs !== 'string' ||
        result.xs.length === 0 ||
        typeof xt !== 'string' ||
        xt.length === 0 ||
        typeof result.xs_common !== 'string'
      ) {
        item.reject(new GuideError('SIGNATURE_UNAVAILABLE', '签名组件返回格式异常'));
        return;
      }
      item.resolve({
        xs: result.xs,
        xt,
        xsCommon: result.xs_common,
        xrayTraceId: typeof record.xrayTraceId === 'string' ? record.xrayTraceId : null,
      });
      return;
    }
    item.reject(new GuideError('SIGNATURE_UNAVAILABLE', String(record.message ?? '签名生成失败')));
  }

  private onExit(error: Error): void {
    const worker = this.worker;
    this.worker = null;
    this.ready = false;
    const failure = error instanceof GuideError ? error : new GuideError('SIGNATURE_UNAVAILABLE', error.message);
    for (const waiter of this.readyWaiters) waiter.reject(failure);
    this.readyWaiters.clear();
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(failure);
    }
    this.pending.clear();
    if (worker) void worker.terminate().catch(() => undefined);
  }
}
