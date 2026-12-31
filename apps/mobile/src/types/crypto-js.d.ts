declare module 'crypto-js/md5.js' {
  const md5: (message: unknown) => { toString(encoder?: unknown): string };
  export default md5;
}

declare module 'crypto-js/enc-utf8.js' {
  interface CryptoWordArray {
    concat(other: CryptoWordArray): CryptoWordArray;
    toString(encoder?: unknown): string;
  }
  const Utf8: { parse(value: string): CryptoWordArray };
  export default Utf8;
}

declare module 'crypto-js/enc-latin1.js' {
  interface CryptoWordArray {
    concat(other: CryptoWordArray): CryptoWordArray;
    toString(encoder?: unknown): string;
  }
  const Latin1: { parse(value: string): CryptoWordArray };
  export default Latin1;
}
