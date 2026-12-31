export type GuideErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHENTICATED'
  | 'CONFLICT'
  | 'RISK_CONTROL'
  | 'NETWORK'
  | 'UPSTREAM'
  | 'NOT_FOUND'
  | 'PARSE_FAILED'
  | 'UNSUPPORTED_URL'
  | 'LIMIT'
  | 'CONFIG'
  | 'LLM_NOT_CONFIGURED'
  | 'LLM_OUTPUT_INVALID'
  | 'SIGNATURE_UNAVAILABLE'
  | 'PACK_INVALID'
  | 'DRAFT_NOT_FOUND';

const STATUS_BY_CODE: Record<GuideErrorCode, number> = {
  BAD_REQUEST: 400,
  UNAUTHENTICATED: 401,
  CONFLICT: 409,
  RISK_CONTROL: 429,
  NETWORK: 502,
  UPSTREAM: 502,
  NOT_FOUND: 404,
  PARSE_FAILED: 422,
  UNSUPPORTED_URL: 400,
  LIMIT: 400,
  CONFIG: 500,
  LLM_NOT_CONFIGURED: 503,
  LLM_OUTPUT_INVALID: 502,
  SIGNATURE_UNAVAILABLE: 503,
  PACK_INVALID: 422,
  DRAFT_NOT_FOUND: 404,
};

export class GuideError extends Error {
  readonly code: GuideErrorCode;
  readonly status: number;
  readonly retryable: boolean;

  constructor(code: GuideErrorCode, message: string, options: { retryable?: boolean; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'GuideError';
    this.code = code;
    this.status = STATUS_BY_CODE[code];
    this.retryable = options.retryable ?? (code === 'NETWORK' || code === 'UPSTREAM' || code === 'RISK_CONTROL');
  }
}

export function isGuideError(error: unknown): error is GuideError {
  return error instanceof GuideError;
}

export function toGuideError(error: unknown, fallbackMessage = '操作失败'): GuideError {
  if (error instanceof GuideError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new GuideError('UPSTREAM', message || fallbackMessage, { cause: error });
}

export function publicError(error: unknown): { code: GuideErrorCode; message: string; retryable: boolean } {
  const guideError = toGuideError(error);
  return { code: guideError.code, message: guideError.message, retryable: guideError.retryable };
}

/** 对日志里的任意文本做暴力脱敏，确保 Cookie/Token 不会因异常信息写进日志。 */
export function redactSecrets(text: string, secrets: readonly (string | undefined | null)[]): string {
  let output = text;
  for (const secret of secrets) {
    if (!secret) continue;
    if (secret.length >= 4) output = output.split(secret).join('[redacted]');
    const values = secret
      .split(';')
      .map((pair) => pair.trim().split('=')[1]?.trim())
      .filter((value): value is string => Boolean(value && value.length >= 6));
    for (const value of values) output = output.split(value).join('[redacted]');
  }
  return output;
}
