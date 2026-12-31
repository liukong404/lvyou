import { GuideError } from './errors.js';
import type {
  LlmChatClient,
  LlmClient,
  LlmImage,
} from './llm.js';

/**
 * 可热切换的模型客户端持有者。网关启动时可能还没配置模型；
 * 用户在 App 里保存模型配置后，通过 replace() 切换客户端，无需重启网关。
 */
export class LlmRuntime implements LlmClient {
  private inner: (LlmClient & Partial<LlmChatClient>) | null;

  constructor(initial: LlmClient | null = null) {
    this.inner = (initial as (LlmClient & Partial<LlmChatClient>) | null) ?? null;
  }

  get current(): (LlmClient & Partial<LlmChatClient>) | null {
    return this.inner;
  }

  get configured(): boolean {
    return this.inner !== null;
  }

  get chatAvailable(): boolean {
    return !!this.inner && typeof this.inner.chat === 'function';
  }

  replace(next: LlmClient | null): void {
    this.inner = (next as (LlmClient & Partial<LlmChatClient>) | null) ?? null;
  }

  async completeJson(prompt: string, images?: LlmImage[]): Promise<unknown> {
    if (!this.inner) throw new GuideError('LLM_NOT_CONFIGURED', '尚未配置 AI 模型');
    return this.inner.completeJson(prompt, images);
  }
}

/** 兼容直接传入 LlmClient 的旧调用方与测试替身。 */
export function activeLlm(
  llm: LlmClient | LlmRuntime | null | undefined,
): (LlmClient & Partial<LlmChatClient>) | null {
  if (!llm) return null;
  const candidate = llm instanceof LlmRuntime ? llm.current : llm;
  return (candidate as (LlmClient & Partial<LlmChatClient>) | null) ?? null;
}
