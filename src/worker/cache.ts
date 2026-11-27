import { publicErrorMessage } from '../providers/http.ts';

/**
 * Layered cache for upstream data:
 *   1. In-isolate memory (fast, free, best-effort — isolates are recycled).
 *   2. Cloudflare Cache API (per data centre; only functional on custom domains).
 * With request coalescing (one upstream fetch per key at a time) and stale-if-error:
 * if the provider fails, the last good value is served — explicitly marked stale — for up
 * to `staleSeconds`, so the client can label it instead of silently treating it as live.
 */

export interface CacheEntry<T> {
  value: T;
  storedAt: number;
}

export interface CachedResult<T> {
  value: T;
  storedAt: number;
  /** 'hit' fresh from cache, 'miss' fetched now, 'stale' served after an upstream failure. */
  status: 'hit' | 'miss' | 'stale';
  error?: string;
}

const memory = new Map<string, CacheEntry<unknown>>();
const inflight = new Map<string, Promise<CacheEntry<unknown>>>();
const MAX_MEMORY_ENTRIES = 500;

function cacheApi(): Cache | null {
  try {
    const c = (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default;
    return c ?? null;
  } catch {
    return null;
  }
}

const cacheUrl = (key: string) => `https://kajo-cache.internal/${encodeURIComponent(key)}`;

async function readCacheApi<T>(key: string): Promise<CacheEntry<T> | null> {
  const c = cacheApi();
  if (!c) return null;
  try {
    const res = await c.match(cacheUrl(key));
    if (!res) return null;
    return (await res.json()) as CacheEntry<T>;
  } catch {
    return null;
  }
}

async function writeCacheApi<T>(key: string, entry: CacheEntry<T>, maxAgeSeconds: number, ctx?: ExecutionContext): Promise<void> {
  const c = cacheApi();
  if (!c) return;
  const res = new Response(JSON.stringify(entry), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${Math.max(60, Math.round(maxAgeSeconds))}` },
  });
  const p = c.put(cacheUrl(key), res).catch(() => undefined);
  if (ctx) ctx.waitUntil(p);
  else await p;
}

/** Insert or refresh an entry (Map iteration order = least recently used first). */
function remember<T>(key: string, entry: CacheEntry<T>): void {
  if (!memory.has(key) && memory.size >= MAX_MEMORY_ENTRIES) {
    const oldest = memory.keys().next().value;
    if (oldest !== undefined) memory.delete(oldest);
  }
  memory.delete(key);
  memory.set(key, entry);
}

export async function cached<T>(
  key: string,
  ttlSeconds: number,
  staleSeconds: number,
  producer: () => Promise<T>,
  ctx?: ExecutionContext,
  now: () => number = Date.now,
): Promise<CachedResult<T>> {
  const t = now();
  const fresh = (e: CacheEntry<T> | undefined): boolean => !!e && t - e.storedAt < ttlSeconds * 1000;
  let entry = memory.get(key) as CacheEntry<T> | undefined;
  if (entry && fresh(entry)) {
    remember(key, entry); // refresh LRU position so hot global keys are not evicted
    return { value: entry.value, storedAt: entry.storedAt, status: 'hit' };
  }
  // Memory missing or expired: another isolate in this data centre may have a newer copy.
  const fromApi = await readCacheApi<T>(key);
  if (fromApi && (!entry || fromApi.storedAt > entry.storedAt)) {
    entry = fromApi;
    remember(key, fromApi);
  }
  if (entry && fresh(entry)) {
    return { value: entry.value, storedAt: entry.storedAt, status: 'hit' };
  }
  try {
    let p = inflight.get(key) as Promise<CacheEntry<T>> | undefined;
    if (!p) {
      p = producer().then((value) => {
        const e: CacheEntry<T> = { value, storedAt: now() };
        remember(key, e);
        void writeCacheApi(key, e, ttlSeconds + staleSeconds, ctx);
        return e;
      });
      inflight.set(key, p as Promise<CacheEntry<unknown>>);
      p.finally(() => inflight.delete(key)).catch(() => undefined);
    }
    const got = await p;
    return { value: got.value, storedAt: got.storedAt, status: 'miss' };
  } catch (err) {
    if (entry && t - entry.storedAt < (ttlSeconds + staleSeconds) * 1000) {
      return { value: entry.value, storedAt: entry.storedAt, status: 'stale', error: publicErrorMessage(err) };
    }
    throw err;
  }
}

/** Test helper. */
export function clearMemoryCache(): void {
  memory.clear();
  inflight.clear();
}
