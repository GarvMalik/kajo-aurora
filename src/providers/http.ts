/**
 * Small, dependency-free HTTP helpers for provider adapters: timeouts, bounded retries
 * with jittered backoff, and partial (streamed) reads of very large JSON arrays.
 */

const SENSITIVE_PARAMS = /([?&](?:apikey|api_key|key|token|access_token)=)[^&#\s]*/gi;

/** Remove credentials from URLs and messages before they can reach logs or clients. */
export function redact(text: string): string {
  return text.replace(SENSITIVE_PARAMS, '$1REDACTED');
}

export class UpstreamError extends Error {
  readonly status: number | null;
  /** Upstream URL with credentials redacted. */
  readonly url: string;
  constructor(message: string, status: number | null, url: string) {
    super(redact(message));
    this.name = 'UpstreamError';
    this.status = status;
    this.url = redact(url);
  }
}

/** An intentional operator configuration state (e.g. a provider switched off). Safe to show. */
export class ConfigNotice extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigNotice';
  }
}

/** A message that is safe to show to clients: never contains URLs or credentials. */
export function publicErrorMessage(e: unknown): string {
  if (e instanceof UpstreamError || e instanceof ConfigNotice) return e.message;
  if (typeof e === 'string' && e.length < 120 && !/https?:|\?|=/.test(e)) return e;
  return 'Provider unreachable or returned invalid data.';
}

export interface FetchOptions {
  timeoutMs?: number;
  retries?: number;
  headers?: Record<string, string>;
  /** Injected for tests. */
  fetchImpl?: typeof fetch;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Fetch with timeout and bounded retries. The timeout also covers reading the body: the
 * returned Response's body is tied to the same AbortController, and the timer is cleared
 * only when the caller finishes reading (see readText / readJson) or the timer fires.
 */
export async function fetchWithRetry(url: string, opts: FetchOptions = {}): Promise<Response> {
  const { timeoutMs = 8000, retries = 1, headers = {}, fetchImpl = fetch } = opts;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    let keepTimer = false;
    try {
      const res = await fetchImpl(url, { headers: { Accept: 'application/json, text/xml;q=0.9, */*;q=0.5', ...headers }, signal: ac.signal });
      if (res.ok) {
        keepTimer = true;
        TIMERS.set(res, timer);
        return res;
      }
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
      lastErr =
        e instanceof Error && e.name === 'AbortError'
          ? new UpstreamError(`Timed out after ${timeoutMs} ms`, null, url)
          : e instanceof UpstreamError
            ? e
            : new UpstreamError('Network error', null, url);
    } finally {
      if (!keepTimer) clearTimeout(timer);
    }
    if (attempt < retries) await sleep(250 * 2 ** attempt + Math.random() * 200);
  }
  throw lastErr instanceof UpstreamError ? lastErr : new UpstreamError('Network error', null, url);
}

const TIMERS = new WeakMap<Response, ReturnType<typeof setTimeout>>();

/** Read the body as bytes under the same timeout as the request, then release the timer. */
export async function readBytes(res: Response, url: string): Promise<Uint8Array> {
  try {
    return new Uint8Array(await res.arrayBuffer());
  } catch (e) {
    throw new UpstreamError(e instanceof Error && e.name === 'AbortError' ? 'Timed out while reading the response' : 'Response body could not be read', res.status, url);
  } finally {
    const t = TIMERS.get(res);
    if (t !== undefined) clearTimeout(t);
  }
}

/** Read the body as text under the same timeout as the request, then release the timer. */
export async function readText(res: Response, url: string): Promise<string> {
  try {
    return await res.text();
  } catch (e) {
    throw new UpstreamError(e instanceof Error && e.name === 'AbortError' ? 'Timed out while reading the response' : 'Response body could not be read', res.status, url);
  } finally {
    const t = TIMERS.get(res);
    if (t !== undefined) clearTimeout(t);
  }
}

export async function fetchJson<T = unknown>(url: string, opts: FetchOptions = {}): Promise<T> {
  const res = await fetchWithRetry(url, opts);
  const text = await readText(res, url);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new UpstreamError(`Invalid JSON (${text.slice(0, 80)})`, res.status, url);
  }
}

export async function fetchText(url: string, opts: FetchOptions = {}): Promise<{ text: string; headers: Headers }> {
  const res = await fetchWithRetry(url, opts);
  return { text: await readText(res, url), headers: res.headers };
}

/**
 * Read only the first `maxBytes` of a JSON array response and return the complete
 * objects within it. NOAA's real-time solar-wind files are newest-first and ~1.5–2.5 MB;
 * the last few hours fit in the first few hundred kB. Parsing only that part keeps CPU
 * use low enough for the Workers free plan.
 */
export async function fetchJsonArrayHead<T = unknown>(url: string, maxBytes: number, opts: FetchOptions = {}): Promise<T[]> {
  const res = await fetchWithRetry(url, opts);
  if (!res.body) return parseJsonArray<T>(await readText(res, url), url);
  const timer = TIMERS.get(res);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let done = false;
  try {
    while (total < maxBytes) {
      const r = await reader.read();
      if (r.done) {
        done = true;
        break;
      }
      chunks.push(r.value);
      total += r.value.byteLength;
    }
  } catch (e) {
    throw new UpstreamError(e instanceof Error && e.name === 'AbortError' ? 'Timed out while reading the response' : 'Response body could not be read', res.status, url);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  if (!done) await reader.cancel().catch(() => undefined);
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  const text = new TextDecoder().decode(buf);
  try {
    return parseArrayHead<T>(text, done);
  } catch {
    throw new UpstreamError('Invalid JSON array', res.status, url);
  }
}

function parseJsonArray<T>(text: string, url: string): T[] {
  try {
    const v = JSON.parse(text) as unknown;
    if (!Array.isArray(v)) throw new Error('not an array');
    return v as T[];
  } catch {
    throw new UpstreamError('Invalid JSON array', null, url);
  }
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
