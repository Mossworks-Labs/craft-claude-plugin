/** All deployment knobs in one place. Every value has a preprod-shaped default
 * so a bare `docker run` against preprod works; override per environment. */

function env(name: string, fallback: string): string {
  return process.env[name] ?? fallback;
}

function envNum(name: string, fallback: number): number {
  const raw = process.env[name];
  const n = raw === undefined ? NaN : Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  port: envNum('PORT', 8090),

  /** Public URL this server is reachable at (used in OAuth resource metadata
   * and WWW-Authenticate hints). Must match what users paste into claude.ai. */
  publicBaseUrl: env('PUBLIC_BASE_URL', 'https://preprod.mossworks.io/api/mcp'),

  /** Keycloak realm issuer. JWKS + OAuth metadata derive from this. */
  keycloakIssuerUrl: env(
    'KEYCLOAK_ISSUER_URL',
    'https://login-preprod.mossworks.io/realms/mossworks',
  ),

  /** Comma-separated client ids accepted in the token's aud/azp.
   * '*' disables the check (dev only). */
  allowedAudiences: env('MCP_ALLOWED_AUDIENCES', 'craft-mcp')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  /** Studio BFF base. In-cluster: http://craft-studio:8080 (no path prefix —
   * the apex ingress strips /api/studio before the BFF sees requests). */
  studioBaseUrl: env('STUDIO_BASE_URL', 'https://preprod.mossworks.io/api/studio'),

  /** Marketplace BFF API base (BFF mounts its API under /api; through the apex
   * that is /api/marketplace/api). In-cluster: http://craft-marketplace:8084/api. */
  marketplaceBaseUrl: env(
    'MARKETPLACE_BASE_URL',
    'https://preprod.mossworks.io/api/marketplace/api',
  ),

  upstreamTimeoutMs: envNum('UPSTREAM_TIMEOUT_MS', 30_000),

  // ---- cost model constants (see plugins/craft/skills/estimate/SKILL.md) ----
  wordsPerMinute: envNum('EST_WORDS_PER_MINUTE', 150),
  charsPerWord: envNum('EST_CHARS_PER_WORD', 6),
  ttsUsdPer1kChars: {
    edge: envNum('EST_TTS_EDGE_USD_PER_1K', 0),
    openedai: envNum('EST_TTS_OPENEDAI_USD_PER_1K', 0),
    qwen: envNum('EST_TTS_QWEN_USD_PER_1K', 0),
    openai: envNum('EST_TTS_OPENAI_USD_PER_1K', 0.015),
    elevenlabs: envNum('EST_TTS_ELEVENLABS_USD_PER_1K', 0.15),
  } as Record<string, number>,
  /** Orchestrator per-stage budget ceilings (USD) — mirror of the pipeline's
   * STAGE_CONFIG. Update here if the pipeline's budgets change. */
  stageBudgetsUsd: {
    research: 2.0,
    script: 3.0,
    storyboard: 2.0,
    assets: 3.0,
    compositing: 3.0,
    review: 1.0,
  } as Record<string, number>,
  polishBudgetUsd: envNum('EST_POLISH_USD', 0.5),
  platformFeeBps: envNum('PLATFORM_FEE_BPS', 1500),
  storageUsdPerGbMonth: envNum('EST_STORAGE_USD_PER_GB_MONTH', 0.015),
  videoGbPerMinute: envNum('EST_VIDEO_GB_PER_MINUTE', 0.08),
};
