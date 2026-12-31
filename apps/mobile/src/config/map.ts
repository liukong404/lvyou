/**
 * 高德地图 Web 端（JS API）配置。
 * 在 apps/mobile/.env.local 中填写 VITE_AMAP_WEB_JS_KEY 与 VITE_AMAP_SECURITY_JS_CODE，
 * 构建时由 Vite 注入；未填写时地图页会提示未配置，不影响其它功能。
 */
export const AMAP_CONFIG = {
  jsKey: String(import.meta.env.VITE_AMAP_WEB_JS_KEY ?? '').trim(),
  securityJsCode: String(import.meta.env.VITE_AMAP_SECURITY_JS_CODE ?? '').trim(),
} as const;

export const AMAP_CONFIGURED = AMAP_CONFIG.jsKey.length > 0;
