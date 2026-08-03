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
   * '*' disables the check (dev only). Set MCP_ACCEPT_RESOURCE_AUDIENCE=1 to
   * additionally accept the resource identifier itself (RFC 8707 style). */
  allowedAudiences: [
    ...env('MCP_ALLOWED_AUDIENCES', 'craft-mcp')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    ...(process.env.MCP_ACCEPT_RESOURCE_AUDIENCE === '1'
      ? [env('PUBLIC_BASE_URL', 'https://preprod.mossworks.io/api/mcp')]
      : []),
  ],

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

  /** Max MCP request body. Scripts ride inside these, so it must comfortably
   * exceed the largest script we accept (see maxScriptChars). */
  maxBodySize: env('MAX_BODY_SIZE', '4mb'),
  /** Hard ceiling on a single script's characters (~330k words at 6 chars/word
   * — far beyond any real episode, and bounded so text processing stays fast). */
  maxScriptChars: envNum('MAX_SCRIPT_CHARS', 2_000_000),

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
  /** Mirror of the pipeline orchestrator's STAGE_CONFIG. budgetUsd is applied
   * PER ITERATION, not per stage, and each agent iteration also runs a
   * reviewer pass with its own budget — so a stage's worst case is
   * maxIterations × (budgetUsd + reviewerBudgetUsd). */
  stages: {
    research: { budgetUsd: 2.0, maxIterations: 2, agent: true },
    script: { budgetUsd: 3.0, maxIterations: 3, agent: true },
    storyboard: { budgetUsd: 2.0, maxIterations: 2, agent: true },
    assets: { budgetUsd: 3.0, maxIterations: 1, agent: true },
    compositing: { budgetUsd: 3.0, maxIterations: 1, agent: true },
    review: { budgetUsd: 1.0, maxIterations: 1, agent: false },
  } as Record<string, { budgetUsd: number; maxIterations: number; agent: boolean }>,
  /** Per-iteration producer review budget for agent stages (stage-executor). */
  reviewerBudgetUsd: envNum('EST_REVIEWER_USD', 0.5),
  platformFeeBps: envNum('PLATFORM_FEE_BPS', 1500),
  storageUsdPerGbMonth: envNum('EST_STORAGE_USD_PER_GB_MONTH', 0.015),
  videoGbPerMinute: envNum('EST_VIDEO_GB_PER_MINUTE', 0.08),
};
