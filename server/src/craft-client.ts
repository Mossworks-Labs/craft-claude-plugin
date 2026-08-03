/** Thin authenticated REST client for the CRAFT BFFs.
 *
 * Every call forwards the end user's own Bearer token — authorization
 * decisions stay in the BFFs (channel access, roles), and this server adds no
 * privileges of its own.
 */
import { config } from './config.js';

export class UpstreamError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: string,
    /** Kept for server-side logging only — never put this in a message that
     * reaches the client; it names internal cluster services. */
    public readonly url: string,
  ) {
    super(`Upstream ${status}: ${body.slice(0, 500)}`);
  }
}

/** Opaque-id shape accepted in URL path positions. Ids in CRAFT are uuids or
 * slugs; anything outside this set could escape the path (`../`), start a
 * query (`?`) or truncate it (`#`). */
export const ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;

function assertId(value: string, what: string): string {
  if (!ID_PATTERN.test(value) || value.includes('..')) {
    throw new Error(`Invalid ${what}: must match ${ID_PATTERN} and contain no dot-segments`);
  }
  return value;
}

/** Build a path from literal segments; every interpolated id is validated and
 * encoded, so no caller-supplied value can alter the request's shape. */
export function path(strings: TemplateStringsArray, ...ids: string[]): string {
  return strings.reduce((acc, lit, i) => {
    if (i === 0) return lit;
    return acc + encodeURIComponent(assertId(ids[i - 1]!, 'id')) + lit;
  }, '');
}

export class CraftClient {
  constructor(private readonly token: string) {}

  private async request<T>(
    base: string,
    reqPath: string,
    init?: { method?: string; body?: unknown; query?: Record<string, string | undefined> },
  ): Promise<T> {
    const baseUrl = new URL(base.replace(/\/$/, '') + '/');
    const url = new URL(baseUrl.pathname.replace(/\/$/, '') + reqPath, baseUrl);
    // Defence in depth: even with validated ids, never let a constructed URL
    // leave the configured origin + base path.
    if (url.origin !== baseUrl.origin || !url.pathname.startsWith(baseUrl.pathname.replace(/\/$/, ''))) {
      throw new Error('Refusing to call outside the configured upstream base');
    }
    for (const [k, v] of Object.entries(init?.query ?? {})) {
      if (v !== undefined) url.searchParams.set(k, v);
    }
    const res = await fetch(url, {
      method: init?.method ?? 'GET',
      headers: {
        authorization: `Bearer ${this.token}`,
        ...(init?.body !== undefined ? { 'content-type': 'application/json' } : {}),
        accept: 'application/json',
      },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(config.upstreamTimeoutMs),
    });
    const text = await res.text();
    if (!res.ok) throw new UpstreamError(res.status, text, url.toString());
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      return text as unknown as T;
    }
  }

  studio<T>(p: string, init?: Parameters<CraftClient['request']>[2]): Promise<T> {
    return this.request<T>(config.studioBaseUrl, p, init);
  }

  marketplace<T>(p: string, init?: Parameters<CraftClient['request']>[2]): Promise<T> {
    return this.request<T>(config.marketplaceBaseUrl, p, init);
  }
}

/** Spoken-word count — a port of the Studio script editor's live counter
 * (craft-studio ScriptEditor.tsx), so the number we quote matches what the
 * user sees in the editor. Note this is NOT the naive `word_count` the API
 * stores on the script row, which counts every token including directions.
 *
 * Deliberately bug-compatible with the editor: only h1-h3 are stripped, the
 * markers must sit at column 0, and the replacement order is preserved.
 *
 * One safe deviation: [^:\n] and [ \t] replace the editor's [^:] and \s,
 * which match newlines and turn these patterns quadratic on adversarial
 * input. A speaker prefix is single-line, so real counts are unaffected. */
export function spokenWordCount(content: string): number {
  const cleaned = content
    .replace(/\*\*?\([^)]*\)\*\*?/g, '')
    .replace(/\*\[[^\]]*\]\*/g, '')
    .replace(/\*\*\[[^\]]*\]\*\*/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/^#{1,3}[ \t]+.*/gm, '')
    .replace(/^---$/gm, '')
    .replace(/^\*\*[^:\n]+:\*\*[ \t]*/gm, '');
  return cleaned.trim().split(/\s+/).filter(Boolean).length;
}
