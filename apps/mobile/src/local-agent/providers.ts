/**
 * 主流大模型供应商预设（OpenAI Chat Completions 兼容）。
 *
 * 迁入来源：`tools/xhs-guide/src/providers.ts`（T34 一期，2026-12-31）。
 * 原实现参考 `cc-switch-main`（只读参考，未引入其代码/依赖）：
 * - `src/config/piProviderPresets.ts` 的各官方供应商 baseUrl 与模型清单；
 * - `src/config/piModelCatalog.ts` 的模型显示名与输入模态（vision）。
 * 供应商端点/模型会变化，用户可在 App 里改为自定义模型 ID。
 */

export interface ProviderModelOption {
  id: string;
  name: string;
  /** 是否支持图片输入（后续投喂小红书攻略需要读图）。 */
  vision: boolean;
}

export interface ModelProviderPreset {
  id: string;
  name: string;
  group: 'cn' | 'intl' | 'custom';
  baseUrl: string;
  websiteUrl: string;
  apiKeyUrl: string;
  models: ProviderModelOption[];
  defaultModel: string;
  note?: string;
}

export const MODEL_PROVIDERS: readonly ModelProviderPreset[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    group: 'cn',
    baseUrl: 'https://api.deepseek.com/v1',
    websiteUrl: 'https://platform.deepseek.com',
    apiKeyUrl: 'https://platform.deepseek.com/api_keys',
    models: [{ id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash', vision: true }],
    defaultModel: 'deepseek-flash',
    note: '思考模式多轮工具调用会回传 reasoning_content',
  },
  {
    id: 'minimax',
    name: 'MiniMax',
    group: 'cn',
    baseUrl: 'https://api.minimax.cn/v1',
    websiteUrl: 'https://platform.minimax.cn',
    apiKeyUrl: 'https://platform.minimax.cn/user-center/basic-information/interface-key',
    models: [
      { id: 'MiniMax-M4', name: 'MiniMax-M4', vision: true },
      { id: 'MiniMax-M3.1-Flash', name: 'MiniMax-M3.1-Flash', vision: true },
    ],
    defaultModel: 'MiniMax-M4',
  },
  {
    id: 'minimax-intl',
    name: 'MiniMax 国际',
    group: 'intl',
    baseUrl: 'https://api.minimax.io/v1',
    websiteUrl: 'https://platform.minimax.io',
    apiKeyUrl: 'https://platform.minimax.io/user-center/basic-information/interface-key',
    models: [
      { id: 'MiniMax-M4', name: 'MiniMax-M4', vision: true },
      { id: 'MiniMax-M3.1-Flash', name: 'MiniMax-M3.1-Flash', vision: true },
    ],
    defaultModel: 'MiniMax-M4',
  },
  {
    id: 'mimo',
    name: '小米 MiMo',
    group: 'cn',
    baseUrl: 'https://api.xiaomimimo.com/v1',
    websiteUrl: 'https://platform.xiaomimimo.com',
    apiKeyUrl: 'https://platform.xiaomimimo.com/#/console/api-keys',
    models: [
      { id: 'mimo-v2.6-pro', name: 'MiMo V2.6 Pro', vision: true },
      { id: 'mimo-v2.6-flash', name: 'MiMo V2.6 Flash', vision: true },
      { id: 'mimo-v2.6-pro-ultraspeed', name: 'MiMo V2.6 Pro UltraSpeed', vision: true },
    ],
    defaultModel: 'mimo-v2.6-pro',
    note: '思考模式多轮工具调用会回传 reasoning_content',
  },
  {
    id: 'mimo-token',
    name: '小米 MiMo Token Plan',
    group: 'cn',
    baseUrl: 'https://token-plan-cn.xiaomimimo.com/v1',
    websiteUrl: 'https://platform.xiaomimimo.com/#/token-plan',
    apiKeyUrl: 'https://platform.xiaomimimo.com/#/console/plan-manage',
    models: [
      { id: 'mimo-v2.6-pro', name: 'MiMo V2.6 Pro', vision: true },
      { id: 'mimo-v2.6-flash', name: 'MiMo V2.6 Flash', vision: true },
    ],
    defaultModel: 'mimo-v2.6-pro',
    note: 'Token Plan 端点与按量计费 Key 不通用',
  },
  {
    id: 'zhipu',
    name: '智谱 GLM',
    group: 'cn',
    baseUrl: 'https://open.bigmodel.cn/api/coding/paas/v4',
    websiteUrl: 'https://open.bigmodel.cn',
    apiKeyUrl: 'https://www.bigmodel.cn/claude-code',
    models: [
      { id: 'glm-5.4', name: 'GLM-5.4', vision: true },
      { id: 'glm-5.3', name: 'GLM-5.3', vision: false },
      { id: 'glm-5.3-flash', name: 'GLM-5.3 Flash', vision: true },
    ],
    defaultModel: 'glm-5.4',
  },
  {
    id: 'qianwen',
    name: '千问 AI 平台',
    group: 'cn',
    baseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1',
    websiteUrl: 'https://platform.qianwenai.com',
    apiKeyUrl: 'https://platform.qianwenai.com/home/api-keys',
    models: [{ id: 'qwen3.8-max', name: 'Qwen3.8 Max', vision: true }],
    defaultModel: 'qwen3.8-max',
  },
  {
    id: 'kimi',
    name: 'Kimi',
    group: 'cn',
    baseUrl: 'https://api.moonshot.cn/v1',
    websiteUrl: 'https://platform.kimi.com',
    apiKeyUrl: 'https://platform.kimi.com/console/api-keys',
    models: [
      { id: 'kimi-k3.1-pro', name: 'Kimi K3.1 Pro', vision: true },
      { id: 'kimi-k3.1-pro-highspeed', name: 'Kimi K3.1 Pro HighSpeed', vision: true },
      { id: 'kimi-k3.2-flash', name: 'Kimi K3.2 Flash', vision: true },
    ],
    defaultModel: 'kimi-k3.1-pro',
    note: '思考模式多轮工具调用会回传 reasoning_content',
  },
  {
    id: 'doubao',
    name: '豆包（火山方舟）',
    group: 'cn',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    websiteUrl: 'https://console.volcengine.com/ark',
    apiKeyUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    models: [{ id: 'doubao-seed-2-1-pro-260915', name: 'Doubao Seed 2.1 Pro', vision: true }],
    defaultModel: 'doubao-seed-2-1-pro-260915',
    note: '需使用方舟控制台的 API Key',
  },
  {
    id: 'custom',
    name: '自定义（OpenAI 兼容）',
    group: 'custom',
    baseUrl: '',
    websiteUrl: '',
    apiKeyUrl: '',
    models: [],
    defaultModel: '',
  },
];

export function findProvider(id: string | null | undefined): ModelProviderPreset | undefined {
  if (!id) return undefined;
  return MODEL_PROVIDERS.find((provider) => provider.id === id);
}

/** 可从 baseUrl 反推供应商（旧配置没有 provider 字段时用于展示）。 */
export function providerIdForBaseUrl(baseUrl: string | null | undefined): string | null {
  if (!baseUrl) return null;
  const normalized = baseUrl.replace(/\/+$/, '').toLowerCase();
  const found = MODEL_PROVIDERS.find(
    (provider) =>
      provider.baseUrl &&
      provider.baseUrl.replace(/\/+$/, '').toLowerCase() === normalized,
  );
  return found?.id ?? null;
}
