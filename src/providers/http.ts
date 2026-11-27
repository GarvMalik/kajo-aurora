/**
 * Small, dependency-free HTTP helpers for provider adapters: timeouts, bounded retries
 * with jittered backoff, and partial (streamed) reads of very large JSON arrays.
 */

export class UpstreamError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly url: string,
  ) {
    super(message);
    this.name = 'UpstreamError';
  }
}

export interface FetchOptions {
  timeoutMs?: number;
  retries?: number;
  headers?: Record<string, string>;
  /** Injected for tests. */
  fetchImpl?: typeof fetch;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function fetchWithRetry(url: string, opts: FetchOptions = {}): Promise<Response> {
  const { timeoutMs = 8000, retries = 1, headers = {}, fetchImpl = fetch } = opts;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { headers: { Accept: 'application/json, text/xml;q=0.9, */*;q=0.5', ...headers }, signal: ac.signal });
      if (res.ok) return res;
      // Retry only transient errors.
      if (res.status === 429 || res.status >= 500) {
        lastErr = new UpstreamError(`HTTP ${res.status}`, res.status, url);
        await res.body?.cancel();
      } else {
        await res.body?.cancel();
        throw new UpstreamError(`HTTP ${res.status}`, res.status, url);
      }
    } catch (e) {
      if (e instanceof UpstreamError && e.status !== null && e.status < 500 && e.status !== 429) throw e;
      lastErr = e instanceof Error && e.name === 'AbortError' ? new UpstreamError(`Timed out after ${timeoutMs} ms`, null, url) : e;
    } finally {
      clearTimeout(timer);
    }
    if (attempt < retries) await sleep(250 * 2 ** attempt + Math.random() * 200);
  }
  throw lastErr instanceof Error ? lastErr : new UpstreamError(String(lastErr), null, url);
}

export async function fetchJson<T = unknown>(url: string, opts: FetchOptions = {}): Promise<T> {
  const res = await fetchWithRetry(url, opts);
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new UpstreamError(`Invalid JSON (${text.slice(0, 80)})`, res.status, url);
  }
}

export async function fetchText(url: string, opts: FetchOptions = {}): Promise<{ text: string; headers: Headers }> {
  const res = await fetchWithRetry(url, opts);
  return { text: await res.text(), headers: res.headers };
}

/**
 * Read only the first `maxBytes` of a JSON array response and return the complete
 * objects within it. NOAA's real-time solar-wind files are newest-first and ~1.5–2.5 MB;
 * the last few hours fit in the first few hundred kB. Parsing only that part keeps CPU
 * use low enough for the Workers free plan.
 */
export async function fetchJsonArrayHead<T = unknown>(url: string, maxBytes: number, opts: FetchOptions = {}): Promise<T[]> {
  const res = await fetchWithRetry(url, opts);
  if (!res.body) return JSON.parse(await res.text()) as T[];
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let done = false;
  while (total < maxBytes) {
    const r = await reader.read();
    if (r.done) {
      done = true;
      break;
    }
    chunks.push(r.value);
    total += r.value.byteLength;
  }
  if (!done) await reader.cancel().catch(() => undefined);
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  const text = new TextDecoder().decode(buf);
  return parseArrayHead<T>(text, done);
}

/** Parse a possibly-truncated JSON array of objects, keeping only complete elements. */
export function parseArrayHead<T>(text: string, complete: boolean): T[] {
  const trimmed = text.trim();
  if (complete) return JSON.parse(trimmed) as T[];
  // Find the last top-level object boundary "}," and close the array after it.
  let depth = 0;
  let inStr = false;
  let esc = false;
  let lastEnd = -1;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed.charCodeAt(i);
    if (inStr) {
      if (esc) esc = false;
      else if (ch === 92) esc = true;
      else if (ch === 34) inStr = false;
      continue;
    }
    if (ch === 34) inStr = true;
    else if (ch === 123 || ch === 91) depth++;
    else if (ch === 125 || ch === 93) {
      depth--;
      if (depth === 1 && ch === 125) lastEnd = i;
    }
  }
  if (lastEnd < 0) return [];
  return JSON.parse(trimmed.slice(0, lastEnd + 1) + ']') as T[];
}
