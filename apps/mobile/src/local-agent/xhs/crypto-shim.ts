import './runtime-globals';
import MD5 from 'crypto-js/md5.js';
import Utf8 from 'crypto-js/enc-utf8.js';
import Latin1 from 'crypto-js/enc-latin1.js';

type BinaryInput = string | Uint8Array | ArrayBuffer;

function bytesToBinaryString(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return binary;
}

/**
 * `xhshow-js` 只用到 Node crypto 的 MD5 与随机字节。
 * App 的 JS 引擎没有 node:crypto，这里用纯 JS 的 crypto-js 等价实现替代。
 */
export function createHash(algorithm: string): {
  update(value: BinaryInput, encoding?: string): ReturnType<typeof createHash>;
  digest(encoding?: string): string;
} {
  if (algorithm.toLowerCase() !== 'md5') {
    throw new Error(`unsupported hash: ${algorithm}`);
  }
  let words = Utf8.parse('');
  const hash = {
    update(value: BinaryInput, _encoding?: string): ReturnType<typeof createHash> {
      if (typeof value === 'string') {
        // 签名库只按 UTF-8 传入字符串；CryptoJS 默认采用 UTF-8 编码。
        words = words.concat(Utf8.parse(value));
      } else {
        const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
        words = words.concat(Latin1.parse(bytesToBinaryString(bytes)));
      }
      return hash;
    },
    digest(_encoding?: string): string {
      return MD5(words).toString();
    },
  };
  return hash;
}

export function randomBytes(size: number): Uint8Array {
  const bytes = new Uint8Array(Math.max(0, Math.floor(size)));
  const cryptoApi = (globalThis as {
    crypto?: { getRandomValues?: (target: Uint8Array) => Uint8Array };
  }).crypto;
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    try {
      cryptoApi.getRandomValues(bytes);
      return bytes;
    } catch {
      // App 运行时的 crypto 对象可能不可用，回退到 Math.random。
    }
  }
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Math.floor(Math.random() * 256);
  }
  return bytes;
}
