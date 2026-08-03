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
    public readonly url: string,
  ) {
    super(`Upstream ${status} from ${url}: ${body.slice(0, 500)}`);
  }
}

export class CraftClient {
  constructor(private readonly token: string) {}

  private async request<T>(
    base: string,
    path: string,
    init?: { method?: string; body?: unknown; query?: Record<string, string | undefined> },
  ): Promise<T> {
    const url = new URL(base.replace(/\/$/, '') + path);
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

  studio<T>(path: string, init?: Parameters<CraftClient['request']>[2]): Promise<T> {
    return this.request<T>(config.studioBaseUrl, path, init);
  }

  marketplace<T>(path: string, init?: Parameters<CraftClient['request']>[2]): Promise<T> {
    return this.request<T>(config.marketplaceBaseUrl, path, init);
  }
}

/** Slug rule mirrored from the Studio UI's Discover handoff. */
export function slugify(title: string): string {
  const s = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return s || `ep-${Date.now()}`;
}

/** Spoken-word count mirrored from the Studio script editor: stage directions,
 * speaker prefixes, headers and dividers don't count. */
export function spokenWordCount(content: string): number {
  const cleaned = content
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/^\s*#{1,6}\s.*$/gm, ' ')
    .replace(/^\s*---\s*$/gm, ' ')
    .replace(/^\s*\*\*[^*\n]{1,40}:\*\*\s*/gm, '')
    .replace(/\*\*\([^)]*\)\*\*/g, ' ');
  return cleaned.split(/\s+/).filter(Boolean).length;
}
