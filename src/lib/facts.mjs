// Facts are the only numbers allowed into a memo. Each one is pinned to a call
// id and a JSON path inside that call's distilled summary, so the audit can
// re-read the source and confirm the value instead of trusting prose.
import { n } from './format.mjs';

const TOLERANCE = 0.005; // 0.5%: covers display rounding, nothing more

function closeEnough(claimed, actual) {
  const a = n(claimed);
  const b = n(actual);
  if (a === null || b === null) return String(claimed) === String(actual);
  if (a === b) return true;
  const scale = Math.max(Math.abs(a), Math.abs(b), 1e-12);
  return Math.abs(a - b) / scale <= TOLERANCE;
}

export class Facts {
  constructor(ledger) {
    this.ledger = ledger;
    this.items = new Map();
  }

  /** A value copied straight out of one call summary. */
  add(key, { label, value, display, callId, path, unit = null, note = null }) {
    this.items.set(key, {
      key,
      label,
      value: n(value) ?? value,
      display: display ?? String(value),
      callId,
      calls: [callId],
      path: path ?? key,
      unit,
      note,
      kind: 'source',
    });
    return this;
  }

  /** A value computed from other facts (e.g. a sum across pools). */
  derived(key, { label, value, display, inputs = [], calls = [], formula, verify, unit = null, note = null }) {
    this.items.set(key, {
      key,
      label,
      value: n(value) ?? value,
      display: display ?? String(value),
      callId: calls[0] ?? null,
      calls,
      inputs,
      formula,
      verify,
      unit,
      note,
      kind: 'derived',
    });
    return this;
  }

  /** A published rubric constant: ours, not API data, so it cites no call. */
  addRubric(key, { label, value, display, unit = null, note = null }) {
    this.items.set(key, {
      key,
      label,
      value: n(value) ?? value,
      display: display ?? String(value),
      callId: null,
      calls: [],
      unit,
      note,
      kind: 'rubric',
    });
    return this;
  }

  get(key) {
    const fact = this.items.get(key);
    if (!fact) throw new Error(`unknown fact: ${key}`);
    return fact;
  }

  has(key) {
    return this.items.has(key);
  }

  value(key) {
    return this.get(key).value;
  }

  list() {
    return [...this.items.values()];
  }

  /** Re-read every source call and confirm the fact still matches it. */
  audit() {
    const checks = [];
    for (const fact of this.items.values()) {
      if (fact.kind === 'rubric') {
        checks.push({ fact: fact.key, kind: 'rubric', ok: true, reason: 'rubric constant (published in README)', calls: [] });
        continue;
      }
      if (fact.kind === 'derived') {
        let ok = true;
        let reason = 'derived from verified facts';
        const missing = fact.calls.filter((id) => !this.ledger.byId(id));
        if (missing.length) {
          ok = false;
          reason = `missing call(s): ${missing.join(', ')}`;
        } else if (typeof fact.verify === 'function') {
          const expected = fact.verify();
          ok = closeEnough(fact.value, expected);
          reason = ok
            ? `recomputed from ${fact.formula}`
            : `recompute mismatch: ${expected} vs ${fact.value}`;
        }
        checks.push({ fact: fact.key, kind: 'derived', ok, reason, calls: fact.calls });
        continue;
      }

      const call = this.ledger.byId(fact.callId);
      if (!call) {
        checks.push({ fact: fact.key, kind: 'source', ok: false, reason: `missing call ${fact.callId}`, calls: [fact.callId] });
        continue;
      }
      if (!call.ok) {
        checks.push({ fact: fact.key, kind: 'source', ok: false, reason: `${fact.callId} failed (${call.error || call.http_status})`, calls: [fact.callId] });
        continue;
      }
      const actual = this.ledger.resolve(fact.callId, fact.path);
      if (actual === undefined) {
        checks.push({ fact: fact.key, kind: 'source', ok: false, reason: `path ${fact.path} not found in ${fact.callId}.summary`, calls: [fact.callId] });
        continue;
      }
      const ok = closeEnough(fact.value, actual);
      checks.push({
        fact: fact.key,
        kind: 'source',
        ok,
        reason: ok ? `${fact.callId}.${fact.path} = ${actual}` : `mismatch: summary has ${actual}, memo claims ${fact.value}`,
        calls: [fact.callId],
        source: `${fact.callId}.${fact.path}`,
      });
    }

    const passed = checks.filter((c) => c.ok).length;
    return {
      total: checks.length,
      passed,
      failed: checks.length - passed,
      ok: passed === checks.length,
      checks,
    };
  }
}
