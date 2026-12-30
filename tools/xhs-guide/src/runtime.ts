import { XhsApiClient } from './client.js';
import { loadConfig } from './config.js';
import { AmapGeocoder } from './geocode.js';
import type { GeocodeProvider } from './geocode.js';
import { OpenAiCompatibleClient } from './llm.js';
import type { LlmClient } from './llm.js';
import { GuideService } from './service.js';
import { WorkerSignatureProvider } from './signature.js';
import type { SignatureProvider } from './signature.js';
import { DraftStore, SessionStore, loadGatewayToken } from './store.js';
import type { GuideConfig } from './types.js';

export interface GatewayRuntime {
  config: GuideConfig;
  service: GuideService;
  signer: SignatureProvider;
  token: string;
  fetchImpl: typeof fetch;
}

export interface RuntimeOptions {
  config?: GuideConfig;
  fetchImpl?: typeof fetch;
  signer?: SignatureProvider;
  llm?: LlmClient | null;
  geocoder?: GeocodeProvider | null;
}

export async function createRuntime(options: RuntimeOptions = {}): Promise<GatewayRuntime> {
  const config = options.config ?? loadConfig();
  const fetchImpl = options.fetchImpl ?? fetch;
  const signer = options.signer ?? new WorkerSignatureProvider();
  const session = new SessionStore(config.dataDir, config.envCookie);
  await session.init();
  const client = new XhsApiClient({
    getCookie: () => session.getCookie(),
    signer,
    fetchImpl,
    timeoutMs: config.requestTimeoutMs,
    minIntervalMs: config.minRequestIntervalMs,
    cacheTtlMs: config.cacheTtlMs,
  });
  const llm = options.llm === undefined ? (config.llm ? new OpenAiCompatibleClient(config.llm, fetchImpl) : null) : options.llm;
  const service = new GuideService({
    config,
    session,
    client,
    drafts: new DraftStore(config.dataDir),
    llm,
    geocoder: options.geocoder === undefined ? (config.amapKey ? new AmapGeocoder(config.amapKey, fetchImpl) : null) : options.geocoder,
    fetchImpl,
    closeSigner: () => signer.close(),
  });
  const token = await loadGatewayToken(config);
  return { config, service, signer, token, fetchImpl };
}
