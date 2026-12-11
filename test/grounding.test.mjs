// Guardrail tests. These do not touch the network: they prove that the
// grounding machinery fails closed when a number cannot be traced.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Ledger } from '../src/lib/ledger.mjs';
import { Facts } from '../src/lib/facts.mjs';
import { addWalletFacts } from '../src/lib/analyze.mjs';
import { buildVerdict, RUBRIC } from '../src/lib/verdict.mjs';
import { auditProse, CLAIM_RE, composeDeterministic, parseClaimToken, validateLlmMemo } from '../src/lib/compose.mjs';

function fixture() {
  const ledger = new Ledger();
  const call = ledger.record({
    label: 'Token info',
    path: '/onchain/networks/solana/tokens/abc/info',
    params: {},
    status: 200,
    ok: true,
    ms: 120,
    raw: { data: {} },
  });
  call.summary = { gt_score: 58.88, top10_pct: 40.4018, holders_count: 1015336 };
  const facts = new Facts(ledger);
  facts.add('gt_score', { label: 'Trust score', value: 58.88, display: '58.9/100', callId: call.id, path: 'gt_score' });
  facts.add('top10_pct', { label: 'Top 10', value: 40.4018, display: '40.4%', callId: call.id, path: 'top10_pct' });
  facts.derived('score', {
    label: 'Score',
    value: 72,
    display: '72',
    calls: [call.id],
    formula: 'test',
    verify: () => 72,
  });
  return { ledger, facts, call };
}

test('claim tokens parse currency, percent, multiple and suffix forms', () => {
  assert.equal(parseClaimToken('$1.3M'), 1_300_000);
  assert.equal(parseClaimToken('-$3.39K'), -3390);
  assert.equal(parseClaimToken('40.4%'), 40.4);
  assert.equal(parseClaimToken('0.24x'), 0.24);
  assert.equal(parseClaimToken('$1,234.50'), 1234.5);
});

test('a hex address is not read as a numeric claim', () => {
  assert.deepEqual('0xBADFf0eF41D2A68F22De21EAbca8A59Aaf495cF0'.match(CLAIM_RE), null);
  assert.deepEqual('0.24x sell volume'.match(CLAIM_RE), ['0.24x']);
  assert.deepEqual('2x and 40.4%'.match(CLAIM_RE), ['2x', '40.4%']);
});

test('every source fact re-reads its call summary', () => {
  const { facts } = fixture();
  const audit = facts.audit();
  assert.equal(audit.total, 3);
  assert.equal(audit.failed, 0, JSON.stringify(audit.checks.filter((c) => !c.ok)));
});

test('a tampered fact is caught, not waved through', () => {
  const { facts, call } = fixture();
  facts.add('fake', { label: 'Invented TVL', value: 9_000_000, display: '$9M', callId: call.id, path: 'gt_score' });
  const audit = facts.audit();
  assert.equal(audit.ok, false);
  const failure = audit.checks.find((c) => c.fact === 'fake');
  assert.match(failure.reason, /mismatch/);
});

test('a fact pointing at a missing path fails', () => {
  const { facts, call } = fixture();
  facts.add('ghost', { label: 'Missing', value: 1, display: '1', callId: call.id, path: 'not.there' });
  const audit = facts.audit();
  assert.equal(audit.ok, false);
  assert.match(audit.checks.find((c) => c.fact === 'ghost').reason, /not found/);
});

test('a derived fact whose recomputation disagrees fails', () => {
  const { facts, call } = fixture();
  facts.derived('bad_sum', {
    label: 'Bad sum',
    value: 100,
    display: '100',
    calls: [call.id],
    formula: 'sum',
    verify: () => 90,
  });
  const audit = facts.audit();
  assert.equal(audit.ok, false);
  assert.match(audit.checks.find((c) => c.fact === 'bad_sum').reason, /recompute mismatch/);
});

test('prose audit catches a number with no backing fact', () => {
  const { facts } = fixture();
  const good = auditProse(
    [{ heading: 'Test', paragraphs: [{ text: 'Top 10 hold 40.4% of supply.', facts: ['top10_pct'], calls: ['c1'] }] }],
    facts
  );
  assert.equal(good.ok, true, JSON.stringify(good.failures));

  const bad = auditProse(
    [{ heading: 'Test', paragraphs: [{ text: 'Top 10 hold 12.7% of supply.', facts: ['top10_pct'], calls: ['c1'] }] }],
    facts
  );
  assert.equal(bad.ok, false);
  assert.match(bad.failures[0], /12\.7%/);
});

test('rounding is tolerated but a different magnitude is not', () => {
  const { facts } = fixture();
  const rounded = auditProse(
    [{ heading: 'Test', paragraphs: [{ text: 'The score is 58.9/100 and 0.6 x turnover.', facts: ['gt_score'], calls: ['c1'] }] }],
    facts
  );
  // 58.9/100 prints without a % or $, so nothing is flagged; 0.6x is flagged.
  assert.equal(rounded.ok, false);
  assert.match(rounded.failures[0], /0\.6\s?x/);
});

test('LLM draft with an uncited paragraph is rejected', () => {
  const { facts } = fixture();
  const result = validateLlmMemo(
    { summary: 'ok', sections: [{ heading: 'Verdict', paragraphs: [{ text: 'Top 10 hold 40.4%.', calls: [] }] }] },
    facts
  );
  assert.equal(result.ok, false);
  assert.match(result.problems.join(' '), /no citations/);
});

test('LLM draft with an invented percentage is rejected', () => {
  const { facts } = fixture();
  const result = validateLlmMemo(
    { summary: 'ok', sections: [{ heading: 'Verdict', paragraphs: [{ text: 'Top 10 hold 91.2%.', calls: ['c1'] }] }] },
    facts
  );
  assert.equal(result.ok, false);
  assert.match(result.problems.join(' '), /91\.2%/);
});

test('LLM draft that only reuses cited facts is accepted', () => {
  const { facts } = fixture();
  const result = validateLlmMemo(
    {
      summary: 'Bonk is concentrated.',
      sections: [
        { heading: 'Verdict', paragraphs: [{ text: 'Top 10 hold 40.4% and the trust score is 58.9/100.', calls: ['c1'] }] },
      ],
      risks: [{ text: 'Concentration at 40.4% is elevated.', calls: ['c1'] }],
    },
    facts
  );
  assert.equal(result.ok, true, JSON.stringify(result.problems));
});

test('wallet that really holds the token passes the fact audit', () => {
  const ledger = new Ledger();
  const call = ledger.record({
    label: 'Wallet balances',
    path: '/onchain/wallets/W/balances',
    params: {},
    status: 200,
    ok: true,
    ms: 10,
    raw: {},
  });
  call.summary = {
    wallet_address: 'W',
    total_value_usd: 2000,
    total_holdings: 2,
    top: [
      { symbol: 'SOL', name: 'Solana', address: 'So11111111111111111111111111111111111111112', value_usd: 500, share_pct: 25 },
      { symbol: 'BONK', name: 'Bonk', address: 'TOKENmint', value_usd: 1500, share_pct: 75 },
    ],
  };
  const facts = new Facts(ledger);
  const add = (key, label, value, callId, factPath, display) => {
    if (value === null || value === undefined) return;
    facts.add(key, { label, value, display, callId, path: factPath });
  };
  addWalletFacts(facts, { callId: call.id, summary: call.summary }, 'TOKENmint', add);

  assert.equal(facts.get('wallet_token_value_usd').path, 'top.1.value_usd');
  assert.equal(facts.get('wallet_token_share_pct').value, 75);
  const audit = facts.audit();
  assert.equal(audit.ok, true, JSON.stringify(audit.checks.filter((c) => !c.ok)));
});

test('a zero-value wallet does not produce a NaN exposure share', () => {
  const ledger = new Ledger();
  const call = ledger.record({ label: 'Wallet balances', path: '/x', params: {}, status: 200, ok: true, ms: 1, raw: {} });
  call.summary = { total_value_usd: 0, total_holdings: 1, top: [{ symbol: 'BONK', address: 'TOKENmint', value_usd: 0, share_pct: null }] };
  const facts = new Facts(ledger);
  const add = (key, label, value, callId, factPath, display) => {
    if (value === null || value === undefined) return;
    facts.add(key, { label, value, display, callId, path: factPath });
  };
  addWalletFacts(facts, { callId: call.id, summary: call.summary }, 'TOKENmint', add);
  assert.equal(facts.has('wallet_token_share_pct'), false);
});

test('thin liquidity ($50K) risk prose stays grounded', () => {
  const ledger = new Ledger();
  const call = ledger.record({ label: 'market', path: '/x', params: {}, status: 200, ok: true, ms: 1, raw: {} });
  call.summary = { liquidity: 50_000 };
  const facts = new Facts(ledger);
  facts.add('liquidity_total_usd', { label: 'Measured liquidity', value: 50_000, display: '$50K', callId: call.id, path: 'liquidity' });
  facts.addRubric('rubric_liquidity_floor', { label: 'Liquidity floor', value: RUBRIC.liquidityFloorUsd, display: '$100K' });
  facts.addRubric('rubric_reference_order', { label: 'Reference order size', value: RUBRIC.referenceOrderUsd, display: '$10K' });

  const verdict = buildVerdict({ facts, categories: [], symbol: 'THIN' });
  const thin = verdict.flags.find((f) => f.code === 'liquidity_thin');
  assert.ok(thin, 'expected a liquidity_thin flag at $50K');
  const audit = auditProse(
    [{ heading: 'Key risks', bullets: [{ text: `HIGH — ${thin.message}`, facts: thin.facts, calls: thin.calls }] }],
    facts
  );
  assert.equal(audit.ok, true, JSON.stringify(audit.failures));
});

test('composer survives a 3/4 coverage verdict instead of throwing', () => {
  const ledger = new Ledger();
  const call = ledger.record({ label: 'x', path: '/x', params: {}, status: 200, ok: true, ms: 1, raw: {} });
  call.summary = { v: 1 };
  const facts = new Facts(ledger);
  const add = (key, value, display) => facts.add(key, { label: key, value, display, callId: call.id, path: 'v' });
  add('name', 'Thin Token', 'Thin Token');
  add('symbol', 'THIN', 'THIN');
  add('score', 42, '42');
  add('grade', 'D', 'D');
  add('band', 'High risk', 'High risk');
  add('coverage', '3/4 components', '3/4 components');
  add('score_liquidity', 30, '30/100');
  add('score_holders', 40, '40/100');
  add('score_tradability', 55, '55/100');
  // score_security is absent: the security component could not be computed
  facts.derived('weakest_label', { label: 'w', value: 'Liquidity', display: 'Liquidity (30/100)', calls: [call.id], formula: 'x', verify: () => 'Liquidity' });

  const verdict = { score: 42, grade: 'D', band: 'High risk', coverage: '3/4 components', components: [], flags: [], weakest: null };
  const memo = composeDeterministic({ facts, verdict, meta: { symbol: 'THIN', name: 'Thin Token', address: 'addr', network: 'solana' } });
  assert.match(memo.sections[0].paragraphs[1].text, /contract control n\/a/);
});
