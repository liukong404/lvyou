import { GuideError } from '../src/errors.js';
import type { SignatureProvider, SignInput, SignOutput } from '../src/signature.js';
import type { XhsNote } from '../src/types.js';

/** 仅用于离线测试的假 Cookie，绝不是真实登录态。 */
export const TEST_COOKIE = 'a1=fake-a1-for-tests; web_session=fake-web-session-for-tests';

export const NOTE_ID = '64a1b2c3d4e5f60718293a4b';
export const NOTE_ID_2 = '64a1b2c3d4e5f60718293a4c';
export const TRIP_ULID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

export function makeNote(overrides: Partial<XhsNote> = {}): XhsNote {
  const noteId = overrides.noteId ?? NOTE_ID;
  return {
    noteId,
    title: '重庆三日游',
    desc: '解放碑、洪崖洞与火锅。',
    author: { id: 'user-1', name: '测试作者', avatar: null },
    stats: { liked: 1200, collected: 300, commented: 20, shared: 5 },
    cover: 'https://sns-webpic-qc.xhscdn.com/cover.jpg',
    images: ['https://sns-webpic-qc.xhscdn.com/cover.jpg'],
    tags: ['重庆', '攻略'],
    publishedAt: '2026-12-01T00:00:00.000Z',
    noteType: 'normal',
    xsecToken: 'token-1',
    xsecSource: 'pc_search',
    url: `https://www.xiaohongshu.com/explore/${noteId}?xsec_token=token-1&xsec_source=pc_search`,
    source: 'search',
    ...overrides,
  };
}

export function makeSignatureProvider(calls?: SignInput[]): SignatureProvider {
  return {
    async sign(input: SignInput): Promise<SignOutput> {
      calls?.push(input);
      return {
        xs: 'xs-from-fake-signer',
        xt: '1700000000',
        xsCommon: 'xs-common-from-fake-signer',
        xrayTraceId: 'trace-from-fake-signer',
      };
    },
    async close(): Promise<void> {},
  };
}

export interface FetchCall {
  url: string;
  init: RequestInit | undefined;
}

type FetchHandler = (url: string, init: RequestInit | undefined, callIndex: number) => Response | Promise<Response>;

export function createFetchMock(handler: FetchHandler): { fetchImpl: typeof fetch; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return handler(url, init, calls.length - 1);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export function catchGuideError(fn: () => unknown): GuideError {
  try {
    fn();
  } catch (error) {
    if (error instanceof GuideError) return error;
    throw error;
  }
  throw new Error('预期抛出 GuideError，但函数正常返回');
}

export async function catchGuideErrorAsync(fn: () => Promise<unknown>): Promise<GuideError> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof GuideError) return error;
    throw error;
  }
  throw new Error('预期抛出 GuideError，但 Promise 正常完成');
}
