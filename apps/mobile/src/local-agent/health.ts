export interface LocalAgentHealth {
  ok: boolean;
  llmConfigured: boolean;
  llmModel: string | null;
  provider: string | null;
}
