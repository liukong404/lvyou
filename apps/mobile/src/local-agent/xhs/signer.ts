import './runtime-globals';
import { Buffer } from 'buffer';
import { LocalAgentError, redactSecrets } from '../errors';
import { Client } from './xhshow-js';

export interface XhsSignInput {
  api: string;
  data: Record<string, unknown>;
  a1: string;
  method: 'POST' | 'GET';
}

export interface XhsSignOutput {
  xs: string;
  xt: string;
  xsCommon: string;
  b3TraceId?: string;
  xrayTraceId?: string;
}

export interface XhsSigner {
  sign(input: XhsSignInput): Promise<XhsSignOutput>;
}

function installRuntimeGlobals(): void {
  const isAppRuntime = typeof plus !== 'undefined';
  const scope = globalThis as unknown as {
    Buffer?: typeof Buffer;
    btoa?: (binary: string) => string;
    atob?: (base64: string) => string;
  };
  if (typeof scope.Buffer === 'undefined') scope.Buffer = Buffer;
  // App 运行时可能提供不完整/不兼容的 base64 全局函数，统一换成 Buffer 实现。
  if (isAppRuntime || typeof scope.btoa !== 'function') {
    scope.btoa = (binary: string): string => Buffer.from(binary, 'binary').toString('base64');
  }
  if (isAppRuntime || typeof scope.atob !== 'function') {
    scope.atob = (base64: string): string => Buffer.from(base64, 'base64').toString('binary');
  }
}

type ClientInstance = InstanceType<typeof Client>;

let clientInstance: ClientInstance | null = null;

function loadClient(): ClientInstance {
  installRuntimeGlobals();
  clientInstance ??= new Client();
  return clientInstance;
}

function optionalTrace(read: () => string): string | undefined {
  try {
    const value = read();
    return typeof value === 'string' && value ? value : undefined;
  } catch {
    // traceId 不是签名的必要组成；生成失败时省略该请求头。
    return undefined;
  }
}

/**
 * App 内的纯 JS 小红书签名。算法来自 MIT 许可的 `xhshow-js`；
 * 不再依赖 Node Worker、浏览器补环境或混淆签名包。
 */
export class LocalXhsSigner implements XhsSigner {
  async sign(input: XhsSignInput): Promise<XhsSignOutput> {
    try {
      const client = loadClient();
      const timestamp = Date.now();
      const xs = client.signXS(
        input.method,
        input.api,
        input.a1,
        'xhs-pc-web',
        input.data as never,
        timestamp,
      );
      const xsCommon = client.signXSCommon({ a1: input.a1 });
      const b3TraceId = optionalTrace(() => client.getB3TraceId());
      const xrayTraceId = optionalTrace(() =>
        client.getXrayTraceId(timestamp, undefined),
      );
      return {
        xs,
        // xhshow-js 的 getXT 接收秒；本地直接使用与 x-s 相同的毫秒时间戳。
        xt: String(timestamp),
        xsCommon,
        ...(b3TraceId ? { b3TraceId } : {}),
        ...(xrayTraceId ? { xrayTraceId } : {}),
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      console.warn(
        '[lvyou] 小红书签名异常',
        redactSecrets(detail, [input.a1]).slice(0, 300),
      );
      throw new LocalAgentError('UPSTREAM', '小红书签名生成失败，请稍后重试');
    }
  }
}
