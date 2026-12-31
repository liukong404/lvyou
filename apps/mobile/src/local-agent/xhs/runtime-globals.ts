import { Buffer } from 'buffer';

/**
 * 必须在 crypto-js / xhshow-js 之前执行。
 * 某些 App 运行时暴露了不可用的 crypto 对象，crypto-js 在导入时会捕获它，
 * 之后调用随机数才抛错，届时再替换已经来不及，所以这里提前修正全局对象。
 */
const scope = globalThis as unknown as {
  Buffer?: typeof Buffer;
  btoa?: (binary: string) => string;
  atob?: (base64: string) => string;
  crypto?: {
    getRandomValues?: (target: ArrayBufferView) => ArrayBufferView;
    randomBytes?: (size: number) => Uint8Array;
  };
};

const isAppRuntime = typeof plus !== 'undefined';

if (typeof scope.Buffer === 'undefined') scope.Buffer = Buffer;
if (isAppRuntime || typeof scope.btoa !== 'function') {
  scope.btoa = (binary: string): string => Buffer.from(binary, 'binary').toString('base64');
}
if (isAppRuntime || typeof scope.atob !== 'function') {
  scope.atob = (base64: string): string => Buffer.from(base64, 'base64').toString('binary');
}

function fillRandomBytes(target: ArrayBufferView): ArrayBufferView {
  const bytes = new Uint8Array(target.buffer, target.byteOffset, target.byteLength);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Math.floor(Math.random() * 256);
  }
  return target;
}

let cryptoUsable = false;
if (scope.crypto && typeof scope.crypto.getRandomValues === 'function') {
  try {
    scope.crypto.getRandomValues(new Uint32Array(1));
    cryptoUsable = true;
  } catch {
    cryptoUsable = false;
  }
}

const needsCryptoPatch = !cryptoUsable;

if (!cryptoUsable) {
  const cryptoPolyfill = { getRandomValues: fillRandomBytes };
  // 优先原地修补，保留运行时 crypto 上的其他方法。
  if (scope.crypto) {
    try {
      scope.crypto.getRandomValues = fillRandomBytes;
      scope.crypto.getRandomValues(new Uint32Array(1));
      cryptoUsable = true;
    } catch {
      cryptoUsable = false;
    }
  }
  if (!cryptoUsable) {
    try {
      Object.defineProperty(scope, 'crypto', {
        value: cryptoPolyfill,
        configurable: true,
        writable: true,
      });
    } catch {
      try {
        scope.crypto = cryptoPolyfill;
      } catch {
        // 运行时若完全拒绝替换，签名会给出可读失败并在日志中记录原因。
      }
    }
  }
}

if (needsCryptoPatch) {
  try {
    scope.crypto?.getRandomValues?.(new Uint32Array(1));
    cryptoUsable = true;
  } catch {
    cryptoUsable = false;
  }
  console.warn(
    cryptoUsable
      ? '[lvyou] crypto.getRandomValues 不可用，已启用本地随机数兜底'
      : '[lvyou] 无法启用 crypto.getRandomValues，签名随机数可能失败',
  );
}
