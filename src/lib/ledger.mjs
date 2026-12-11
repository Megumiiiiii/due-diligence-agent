// Evidence ledger: every external call becomes a numbered artefact (c1, c2, ...).
// A memo can only cite ids that exist here, and a fact can only point at one.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const RAW_LIMIT = 16000;

// Keep evidence.json readable: big payloads are replaced by a pointer, the
// distilled `summary` is what facts are verified against.
function trimRaw(value) {
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    return { _note: 'unserializable payload' };
  }
  if (text.length <= RAW_LIMIT) return value;
  return {
    _note: 'raw payload truncated, summary holds the values used in the memo',
    _bytes: Buffer.byteLength(text),
    _preview: text.slice(0, 2000),
  };
}

export class Ledger {
  constructor() {
    this.calls = [];
    this.seq = 0;
  }

  record({ label, method = 'GET', path: urlPath, params, status, ok, ms, cached, error, raw }) {
    const call = {
      id: `c${++this.seq}`,
      label,
      method,
      endpoint: urlPath,
      params: params || {},
      http_status: status ?? 0,
      ok: Boolean(ok),
      latency_ms: ms ?? null,
      cached: Boolean(cached),
      timestamp: new Date().toISOString(),
      error: error || null,
      summary: null,
      raw: null,
    };
    this.calls.push(call);
    if (raw !== undefined) call.raw = trimRaw(raw);
    return call;
  }

  byId(id) {
    return this.calls.find((c) => c.id === id) || null;
  }

  /** Resolve "a.b.0.c" inside a call summary. */
  resolve(id, dottedPath) {
    const call = this.byId(id);
    if (!call || !dottedPath) return undefined;
    let node = call.summary;
    for (const part of String(dottedPath).split('.')) {
      if (node === null || node === undefined) return undefined;
      node = node[part];
    }
    return node;
  }

  okCount() {
    return this.calls.filter((c) => c.ok).length;
  }

  toJSON() {
    return {
      generated_at: new Date().toISOString(),
      calls_total: this.calls.length,
      calls_ok: this.okCount(),
      calls: this.calls,
    };
  }

  save(dir) {
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'evidence.json');
    writeFileSync(file, JSON.stringify(this.toJSON(), null, 2));
    return file;
  }
}
