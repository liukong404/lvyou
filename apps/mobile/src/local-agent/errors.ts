import type { AbortSignalLike } from './abort';

export type LocalAgentErrorCode =
  | 'BAD_REQUEST'
  | 'CONFLICT'
  | 'NOT_FOUND'
  | 'STORAGE'
  | 'CONFIG'
  | 'LIMIT'
  | 'NETWORK'
  | 'UPSTREAM'
  | 'LLM_NOT_CONFIGURED'
  | 'LLM_OUTPUT_INVALID'
  | 'PACK_INVALID'
  | 'LOGIN_REQUIRED'
  | 'RISK_CONTROL';

export interface LocalAgentErrorPayload {
  code: LocalAgentErrorCode;
  message: string;
  retryable: boolean;
}

const RETRYABLE_CODES: ReadonlySet<LocalAgentErrorCode> = new Set([
  'NETWORK',
  'UPSTREAM',
  'RISK_CONTROL',
]);

export class LocalAgentError extends Error {
  readonly code: LocalAgentErrorCode;
  readonly retryable: boolean;

  constructor(
    code: LocalAgentErrorCode,
    message: string,
    options: { retryable?: boolean } = {},
  ) {
    super(message);
    this.name = 'LocalAgentError';
    this.code = code;
    this.retryable = options.retryable ?? RETRYABLE_CODES.has(code);
  }
}

export function isLocalAgentError(error: unknown): error is LocalAgentError {
  return error instanceof LocalAgentError;
}

export function toLocalAgentError(error: unknown, fallbackMessage = '操作失败，请稍后重试'): LocalAgentError {
  if (error instanceof LocalAgentError) return error;
  if (error instanceof Error && error.name === 'AbortError') {
    return new LocalAgentError('CONFLICT', '操作已停止');
  }
  return new LocalAgentError('UPSTREAM', fallbackMessage);
}

export function publicAgentError(error: unknown): LocalAgentErrorPayload {
  const localError = toLocalAgentError(error);
  return {
    code: localError.code,
    message: localError.message,
    retryable: localError.retryable,
  };
}

/** 删除异常文本中的密钥，避免任何错误消息或日志泄露 API Key。 */
export function redactSecrets(text: string, secrets: readonly (string | null | undefined)[]): string {
  let output = text;
  for (const secret of secrets) {
    if (!secret) continue;
    if (secret.length >= 4) output = output.split(secret).join('[redacted]');
  }
  return output;
}

export function isAbortError(error: unknown, signal?: AbortSignalLike): boolean {
  return signal?.aborted === true || (error instanceof Error && error.name === 'AbortError');
}
