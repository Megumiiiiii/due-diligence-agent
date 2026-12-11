// CoinGecko Pro client: throttled (500 RPM budget), retried, TTL-cached.
// The API key travels in a header and is never placed in a URL or a log line.
import { setTimeout as sleep } from 'node:timers/promises';

const BASE = 'https://pro-api.coingecko.com/api/v3';

export class CoingeckoClient {
  constructor({ apiKey, minIntervalMs = 140, timeoutMs = 25000, maxRetries = 2, defaultTtlMs = 60000 }) {
    if (!apiKey) throw new Error('CoingeckoClient requires an API key');
    this.apiKey = apiKey;
    this.minIntervalMs = minIntervalMs;
    this.timeoutMs = timeoutMs;
    this.maxRetries = maxRetries;
    this.defaultTtlMs = defaultTtlMs;
    this.cache = new Map();
    this.lastAt = 0;
    this.stats = { requests: 0, cacheHits: 0, retries: 0, errors: 0 };
  }

  async get(endpoint, { params = {}, ttlMs } = {}) {
    const query = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
    ).toString();
    const key = query ? `${endpoint}?${query}` : endpoint;

    const hit = this.cache.get(key);
    const ttl = ttlMs ?? this.defaultTtlMs;
    if (hit && Date.now() - hit.at < ttl) {
      this.stats.cacheHits += 1;
      return { ...hit.value, cached: true };
    }

    const result = await this.#request(key);
    if (result.status && result.status < 500) {
      this.cache.set(key, { at: Date.now(), value: result });
    }
    return result;
  }

  async #throttle() {
    // Single-threaded: read+write of lastAt cannot interleave across an await.
    const now = Date.now();
    const wait = Math.max(0, this.lastAt + this.minIntervalMs - now);
    this.lastAt = Math.max(now, this.lastAt + this.minIntervalMs);
    if (wait > 0) await sleep(wait);
  }

  async #request(key) {
    let attempt = 0;
    let lastError = null;

    while (attempt <= this.maxRetries) {
      await this.#throttle();
      const started = Date.now();
      try {
        const res = await fetch(BASE + key, {
          headers: { accept: 'application/json', 'x-cg-pro-api-key': this.apiKey },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        const text = await res.text();
        const ms = Date.now() - started;
        this.stats.requests += 1;

        let body = null;
        try {
          body = text ? JSON.parse(text) : null;
        } catch {
          body = { _unparsed: text.slice(0, 400) };
        }

        if (res.ok) return { ok: true, status: res.status, ms, body, error: null };

        const message =
          body?.status?.error_message || body?.error || `HTTP ${res.status}`;

        // Rate limited or transient upstream failure: back off and retry.
        if ((res.status === 429 || res.status >= 500) && attempt < this.maxRetries) {
          const retryAfter = Number(res.headers.get('retry-after'));
          const wait = Number.isFinite(retryAfter) && retryAfter > 0
            ? retryAfter * 1000
            : 1200 * (attempt + 1);
          this.stats.retries += 1;
          attempt += 1;
          await sleep(Math.min(wait, 15000));
          continue;
        }

        this.stats.errors += 1;
        return { ok: false, status: res.status, ms, body, error: message };
      } catch (err) {
        const ms = Date.now() - started;
        lastError = err?.name === 'TimeoutError'
          ? `request timed out after ${this.timeoutMs}ms`
          : String(err?.message || err);
        if (attempt < this.maxRetries) {
          this.stats.retries += 1;
          attempt += 1;
          await sleep(700 * attempt);
          continue;
        }
        this.stats.errors += 1;
        return { ok: false, status: 0, ms, body: null, error: lastError };
      }
    }

    return { ok: false, status: 0, ms: null, body: null, error: lastError || 'request failed' };
  }
}
