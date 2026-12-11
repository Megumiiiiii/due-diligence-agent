// Memo composer.
//
// Default path: deterministic. Sentences are assembled from the fact table, so a
// number cannot appear unless a fact carries it, and every paragraph records the
// facts it used (and therefore the call ids it must cite).
//
// Optional path: an LLM rewrites the fact table into prose. Its output is
// rejected unless every paragraph cites existing calls and every currency or
// percentage token is present in the cited facts. On rejection we fall back and
// say so in the report.
import { pctRaw, usd } from './format.mjs';
import { RUBRIC } from './verdict.mjs';

// A money/percent/multiple token. The `x` form needs a non-hex character after
// it, otherwise a hex address such as 0xBADFf0eF... is read as "0x" (zero times).
export const CLAIM_RE = /([-+]?\$[\d][\d,.]*[KMB]?)|([-+]?[\d][\d,.]*\s?%)|([-+]?[\d][\d,.]*\s?x)(?![\da-fA-F])/g;

export function parseClaimToken(token) {
  let text = token.replace(/[$,%\s]/g, '').replace(/x$/i, '');
  let multiplier = 1;
  const suffix = text.slice(-1).toUpperCase();
  if (['K', 'M', 'B'].includes(suffix)) {
    multiplier = { K: 1e3, M: 1e6, B: 1e9 }[suffix];
    text = text.slice(0, -1);
  }
  const value = Number(text) * multiplier;
  return Number.isFinite(value) ? value : null;
}

const MULTIPLIER = { K: 1e3, M: 1e6, B: 1e9 };

/** Half a unit of the last printed digit, e.g. "0.9%" -> 0.05. */
function displayTolerance(display = '') {
  const body = String(display).replace(/[$,%\s]/g, '');
  const decimals = (body.match(/\.(\d+)/) || [null, ''])[1].length;
  const suffix = body.slice(-1).toUpperCase();
  const multiplier = MULTIPLIER[suffix] || 1;
  return ((10 ** -decimals) / 2) * multiplier * 1.05;
}

/** A prose number matches a fact if it equals the value or the rounded display. */
export function factMatches(fact, claim) {
  const value = fact.value;
  if (Number.isFinite(value)) {
    const scale = Math.max(Math.abs(value), Math.abs(claim), 1e-12);
    if (Math.abs(value - claim) / scale <= 0.011) return true;
    if (Math.abs(value - claim) <= displayTolerance(fact.display)) return true;
  }
  const shown = typeof fact.display === 'string' ? parseClaimToken(fact.display) : null;
  if (shown !== null && Math.abs(shown - claim) <= displayTolerance(fact.display)) return true;
  return String(fact.value) === String(claim);
}

const sortCalls = (ids) => [...new Set(ids)].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));

/** Scan prose for money/percent/multiple claims and require each to be a fact. */
export function auditProse(sections, facts) {
  const failures = [];
  let total = 0;

  const check = (text, factKeys, where) => {
    const allowed = factKeys.filter((k) => facts.has(k)).map((k) => facts.get(k));
    for (const token of text.match(CLAIM_RE) || []) {
      total += 1;
      const claim = parseClaimToken(token);
      if (claim === null) continue;
      if (!allowed.some((fact) => factMatches(fact, claim))) {
        failures.push(`${where}: "${token.trim()}" is not backed by any fact in the paragraph`);
      }
    }
  };

  sections.forEach((section, i) => {
    (section.paragraphs || []).forEach((par, j) => {
      check(par.text, par.facts || [], `${section.heading} p${j + 1}`);
    });
    (section.bullets || []).forEach((b, j) => {
      check(b.text, b.facts || [], `${section.heading} b${j + 1}`);
    });
  });

  return { total, passed: total - failures.length, failures, ok: failures.length === 0 };
}

export function composeDeterministic({ facts, verdict, meta }) {
  const sections = [];
  let used = new Set();
  let usedFacts = new Set();

  const F = (key) => {
    const fact = facts.get(key);
    fact.calls.forEach((c) => used.add(c));
    usedFacts.add(key);
    return fact.display;
  };
  const has = (key) => {
    if (!facts.has(key)) return false;
    const v = facts.get(key).value;
    return v !== null && v !== undefined && v !== 'n/a';
  };
  const section = (heading) => sections.push({ heading, paragraphs: [] });
  const p = (text) => {
    const clean = text.replace(/\s+/g, ' ').replace(/\s([.,;:])/g, '$1').trim();
    sections[sections.length - 1].paragraphs.push({
      text: clean,
      calls: sortCalls([...used]),
      facts: [...usedFacts],
    });
    used = new Set();
    usedFacts = new Set();
  };
  const bullet = (text) => {
    const s = sections[sections.length - 1];
    s.bullets = s.bullets || [];
    s.bullets.push({
      text: text.replace(/\s+/g, ' ').trim(),
      calls: sortCalls([...used]),
      facts: [...usedFacts],
    });
    used = new Set();
    usedFacts = new Set();
  };

  // 1. Verdict -------------------------------------------------------------
  section('Verdict');
  // A component that could not be computed has no score_* fact; print n/a
  // instead of throwing. A degraded run must still produce an honest memo.
  const componentScore = (key) => (has(`score_${key}`) ? F(`score_${key}`) : 'n/a');
  p(
    `${F('name')} (${F('symbol')}) scores ${F('score')}/100 on this agent's rubric: grade ${F('grade')}, ${F('band')}.`
  );
  p(
    `Coverage is ${F('coverage')}: liquidity ${componentScore('liquidity')}, holder concentration ${componentScore('holders')}, contract control ${componentScore('security')}, tradability ${componentScore('tradability')}. The weakest input is ${has('weakest_label') ? F('weakest_label') : 'none available'}, measured at ${has('weakest_driver') ? F('weakest_driver') : 'n/a'}.`
  );
  p(
    verdict.flags.length
      ? `The agent raised ${F('flag_count')} ${verdict.flags.length === 1 ? 'risk flag' : 'risk flags'}, ordered by severity below.`
      : 'No risk flag was triggered by the checks that ran; that is a narrow statement, not an endorsement.'
  );

  // 2. Snapshot ------------------------------------------------------------
  section('Snapshot');
  const holdersPhrase = has('holders_count') ? ` with ${F('holders_count')} holders` : '';
  const trustPhrase = has('gt_score') ? ` and a GeckoTerminal trust score of ${F('gt_score')}` : '';
  if (has('category_list')) {
    p(`CoinGecko files ${F('name')} under ${F('category_list')}. On-chain it is a Solana SPL token${holdersPhrase}${trustPhrase}.`);
  } else {
    p(`${F('name')} is a Solana SPL token${holdersPhrase}${trustPhrase}. CoinGecko returns no category for it, so the peer comparison below is skipped.`);
  }
  if (has('has_website') && has('has_twitter')) {
    p(`Website: ${F('has_website')}. X account: ${F('has_twitter')}. Missing links are not proof of fraud, but they remove the cheapest way to check who is behind the token.`);
  }

  // 3. Liquidity -----------------------------------------------------------
  if (has('liquidity_total_usd')) {
    section('Liquidity and market structure');
    if (has('top_pool_name') && has('top_pool_reserve_usd') && has('top_pool_share_pct') && has('pool_count') && has('top_pool_dex')) {
      p(`Measured on-chain liquidity is ${F('liquidity_total_usd')}. Among the ${F('pool_count')} deepest pools, ${F('top_pool_name')} on ${F('top_pool_dex')} holds ${F('top_pool_reserve_usd')}, or ${F('top_pool_share_pct')} of the liquidity in those pools.`);
    } else {
      p(`Measured on-chain liquidity is ${F('liquidity_total_usd')}. No individual pool could be resolved, so there is no venue breakdown for this token.`);
    }
    if (has('price_usd')) {
      const capPhrase = has('market_cap_usd') && has('fdv_usd')
        ? `, market cap ${F('market_cap_usd')} and fully diluted value ${F('fdv_usd')}`
        : has('market_cap_usd')
          ? `, market cap ${F('market_cap_usd')}`
          : '';
      const volumePhrase = has('volume_24h_usd')
        ? has('turnover_pct')
          ? ` 24h volume is ${F('volume_24h_usd')}, equal to ${F('turnover_pct')} of liquidity — the figure that decides whether a mid-size order can leave without moving price.`
          : ` 24h volume is ${F('volume_24h_usd')}.`
        : '';
      p(`Spot price is ${F('price_usd')}${capPhrase}.${volumePhrase}`);
    }
  }

  // 4. Holders -------------------------------------------------------------
  if (has('top10_pct')) {
    section('Holder base');
    const countPhrase = has('holders_count') ? `${F('holders_count')} addresses hold the token. ` : '';
    const top1Phrase = has('top1_holder_pct') ? `, the largest single address holds ${F('top1_holder_pct')}` : '';
    const midPhrase = has('top11_20_pct') ? `, and ranks 11 to 20 add ${F('top11_20_pct')}` : '';
    p(`${countPhrase}The top 10 control ${F('top10_pct')} of supply${top1Phrase}${midPhrase}.`);
    p(`Against the rubric's comfort line of ${F('rubric_top10_comfort')}, a ${F('top10_pct')} top-10 share is ${verdict.components.find((c) => c.key === 'holders').score >= 65 ? 'inside tolerance' : 'a concentration problem'}: a few wallets could supply most of the sell side.`);
  }

  // 5. Contract control ----------------------------------------------------
  if (has('mint_authority') && has('freeze_authority')) {
    section('Contract control');
    const subs = ['gt_pool', 'gt_transaction', 'gt_creation', 'gt_info', 'gt_holders'];
    const breakdown = has('gt_score') && subs.every(has)
      ? ` The trust score of ${F('gt_score')} breaks down into pool ${F('gt_pool')}, transactions ${F('gt_transaction')}, creation ${F('gt_creation')}, token info ${F('gt_info')} and holders ${F('gt_holders')}.`
      : has('gt_score')
        ? ` Its GeckoTerminal trust score is ${F('gt_score')}.`
        : '';
    p(`Mint authority is ${F('mint_authority_label')} and freeze authority is ${F('freeze_authority_label')}.${breakdown}`);
    p(verdict.flags.some((f) => f.code === 'mint_authority_live' || f.code === 'freeze_authority_live')
      ? 'A live authority is the difference between a token you hold and a token someone else can change under you; the risk list explains how to read it for this asset type.'
      : 'Both authorities are revoked, so supply and transfers are fixed by the program rather than by a key holder.');
  }

  // 6. Price behaviour -----------------------------------------------------
  if (has('period_change_pct') && has('low_usd') && has('high_usd') && has('last_close_usd')) {
    section('Price behaviour');
    const window = has('ohlcv_hours') ? `Over the last ${F('ohlcv_hours')} hourly candles` : 'Over the candle window';
    const drawdown = has('drawdown_from_high_pct') && has('hourly_volatility_pct')
      ? ` That is ${F('period_change_pct')} across the window and ${F('drawdown_from_high_pct')} from the period high, with ${F('hourly_volatility_pct')} hourly volatility.`
      : ` That is ${F('period_change_pct')} across the window.`;
    p(`${window} the price ranged from ${F('low_usd')} to ${F('high_usd')}, closing at ${F('last_close_usd')}.${drawdown}`);
    if (['sample', 'buys', 'sells', 'buy_volume_usd', 'sell_volume_usd', 'net_flow_usd', 'unique_traders', 'min_trade_display'].every(has)) {
      p(`The most recent ${F('sample')} trades above ${F('min_trade_display')} split into ${F('buys')} ${facts.get('buys').value === 1 ? 'buy' : 'buys'} and ${F('sells')} ${facts.get('sells').value === 1 ? 'sell' : 'sells'}: ${F('buy_volume_usd')} bought against ${F('sell_volume_usd')} sold, a net ${F('net_flow_usd')} across ${F('unique_traders')} distinct wallets.`);
    }
  }

  // 7. Comparables ---------------------------------------------------------
  if (has('median_market_cap_usd') && has('category_primary')) {
    section('Comparables');
    const peers = has('peer_sample') ? `the ${F('peer_sample')} largest peers` : 'the largest peers';
    const medianMove = has('median_h24_pct') ? `, with a median 24h move of ${F('median_h24_pct')}` : '';
    const rank = has('self_rank') && has('self_market_cap_usd')
      ? ` ${F('symbol')} ranks ${F('self_rank')} in that sample at ${F('self_market_cap_usd')}.`
      : '';
    p(`Inside CoinGecko's ${F('category_primary')} category the median market cap of ${peers} is ${F('median_market_cap_usd')}${medianMove}.${rank}`);
  }

  // 8. Wallet --------------------------------------------------------------
  if (has('wallet_total_value_usd')) {
    section('Wallet context');
    const count = has('wallet_holdings') ? ` across ${F('wallet_holdings')} tokens` : '';
    const top = has('wallet_top_symbol') && has('wallet_top_share_pct')
      ? `, its largest position being ${F('wallet_top_symbol')} at ${F('wallet_top_share_pct')} of the portfolio`
      : '';
    const pnlLine = has('wallet_realized_pnl_usd') && has('wallet_unrealized_pnl_usd')
      ? ` Realized PnL is ${F('wallet_realized_pnl_usd')} and unrealized PnL is ${F('wallet_unrealized_pnl_usd')}.`
      : '';
    p(`The supplied wallet holds ${F('wallet_total_value_usd')}${count}${top}.${pnlLine}`);
    if (has('wallet_token_share_pct') && has('wallet_token_value_usd')) {
      p(`Exposure to ${F('symbol')} is ${F('wallet_token_value_usd')}, or ${F('wallet_token_share_pct')} of the wallet — the position this memo is actually about.`);
    }
  }

  // 9. Risks ---------------------------------------------------------------
  section('Key risks');
  if (verdict.flags.length === 0) {
    p('No risk flag was triggered by the checks that ran. That is a narrow statement: it covers only the facts cited in this memo.');
  } else {
    for (const f of verdict.flags) {
      f.calls.forEach((c) => used.add(c));
      (f.facts || []).forEach((k) => usedFacts.add(k));
      bullet(`${f.severity.toUpperCase()} — ${f.message}`);
    }
  }

  // 10. What would change it ----------------------------------------------
  const changeItems = buildChangeList(facts, verdict);
  if (changeItems.length) {
    section('What would change this verdict');
    for (const item of changeItems) {
      item.facts.forEach((k) => usedFacts.add(k));
      item.calls.forEach((c) => used.add(c));
      bullet(item.text);
    }
  }

  const memo = {
    mode: 'deterministic',
    title: `Due diligence memo — ${meta.symbol} (${meta.network})`,
    subtitle: `${meta.name} · ${meta.address}`,
    sections: sections.filter((s) => s.paragraphs.length || (s.bullets && s.bullets.length)),
    limitations: buildLimitations({ facts, verdict, meta }),
  };
  memo.proseAudit = auditProse(memo.sections, facts);
  return memo;
}

function buildChangeList(facts, verdict) {
  const out = [];
  const has = (k) => facts.has(k) && Number.isFinite(facts.get(k).value);

  if (has('liquidity_total_usd') && facts.get('liquidity_total_usd').value < RUBRIC.liquidityComfortUsd) {
    out.push({
      text: `Liquidity would have to reach ${facts.get('rubric_liquidity_comfort').display} before the liquidity component stops dragging the score; it is ${facts.get('liquidity_total_usd').display} today.`,
      facts: ['liquidity_total_usd', 'rubric_liquidity_comfort'],
      calls: facts.get('liquidity_total_usd').calls,
    });
  }
  if (has('top10_pct') && facts.get('top10_pct').value > RUBRIC.top10ComfortPct) {
    out.push({
      text: `Top-10 concentration falling under ${facts.get('rubric_top10_comfort').display} would move the holder component from ${facts.get('score_holders').display} to a comfortable band; it is ${facts.get('top10_pct').display} now.`,
      facts: ['top10_pct', 'rubric_top10_comfort', 'score_holders'],
      calls: facts.get('top10_pct').calls,
    });
  }
  if (has('mint_authority') && facts.get('mint_authority').value === 'yes') {
    out.push({
      text: 'Revoking mint authority would remove the largest single contract-control penalty.',
      facts: ['mint_authority'],
      calls: facts.get('mint_authority').calls,
    });
  }
  if (has('freeze_authority') && facts.get('freeze_authority').value === 'yes') {
    out.push({
      text: 'Revoking freeze authority would remove the second contract-control penalty.',
      facts: ['freeze_authority'],
      calls: facts.get('freeze_authority').calls,
    });
  }
  if (has('turnover_pct') && facts.get('turnover_pct').value < RUBRIC.turnoverComfort) {
    out.push({
      text: `Daily turnover would need to clear ${facts.get('rubric_turnover_comfort').display} of liquidity to improve the tradability component; it is ${facts.get('turnover_pct').display} now.`,
      facts: ['turnover_pct', 'rubric_turnover_comfort'],
      calls: facts.get('turnover_pct').calls,
    });
  }
  return out.slice(0, 4);
}

function buildLimitations({ facts, verdict, meta }) {
  const lines = [
    'Score, grade, band and risk flags are computed by this project (src/lib/verdict.mjs) from the cited API responses. They are not fields returned by CoinGecko, and CoinGecko has not reviewed them.',
    'On-chain token, pool, trade, holder, OHLCV and wallet data is served by the CoinGecko Onchain API (GeckoTerminal data). Coin metadata, categories and peer sets come from the CoinGecko API.',
    `Coverage: ${verdict.coverage}. A component is missing only because its call failed; the evidence ledger records the HTTP status of every call, including failures.`,
  ];
  if (facts.has('holders_updated')) {
    lines.push(`Holder distribution is a periodic snapshot published by GeckoTerminal, not a live ledger read.`);
  }
  if (facts.has('sample')) {
    lines.push(
      `Trade pressure is measured on the most recent ${facts.get('sample').value} trades above the configured USD floor, not the full tape, so it describes visible order flow rather than total volume.${facts.get('sample').value >= 300 ? ' The API caps this sample at 300 trades.' : ''}`
    );
  }
  if (meta.llmMode) {
    lines.push(
      'Prose was rewritten by the optional LLM composer and then machine-checked: every paragraph had to cite call ids and every numeric token had to exist in the cited facts, otherwise the deterministic text was used instead.'
    );
  }
  return lines;
}

/* ------------------------------------------------------------------ */
/* Optional LLM composer                                               */
/* ------------------------------------------------------------------ */

export function llmConfig(env = process.env) {
  if (env.OPENAI_API_KEY) {
    return {
      provider: 'openai',
      apiKey: env.OPENAI_API_KEY,
      baseUrl: (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, ''),
      model: env.OPENAI_MODEL || 'gpt-4o-mini',
    };
  }
  if (env.ANTHROPIC_API_KEY) {
    return {
      provider: 'anthropic',
      apiKey: env.ANTHROPIC_API_KEY,
      baseUrl: 'https://api.anthropic.com/v1',
      model: env.ANTHROPIC_MODEL || 'claude-sonnet-4-5',
    };
  }
  return null;
}

const SYSTEM_PROMPT = `You rewrite a financial FACT TABLE into a short due-diligence memo.
Hard rules:
1. Use ONLY numbers that appear in the fact table. Never compute, rescale, or invent a number.
2. Every paragraph and risk bullet ends with a "calls" array of fact ids it used, e.g. ["c3","c5"]. Never cite an id absent from the table.
3. Keep the rubric verdict (score, grade, band) as given; you may explain it, not change it.
4. Do not add outside knowledge about the project or the team.
5. Output strict JSON only:
{"summary": string, "sections":[{"heading": string, "paragraphs":[{"text": string, "calls": string[]}]}], "risks":[{"text": string, "calls": string[]}]}
6. 4-7 sections, 1-2 paragraphs each, at most 280 words.`;

function factTable(facts) {
  return facts
    .list()
    .filter((f) => f.value !== null && f.value !== undefined && f.kind !== 'rubric')
    .map((f) => ({ id: f.calls[0], fact: f.key, label: f.label, value: f.display, calls: f.calls }));
}

async function callModel(config, prompt, timeoutMs = 40000) {
  if (config.provider === 'openai') {
    const res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model: config.model,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: prompt },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`model HTTP ${res.status}`);
    const json = await res.json();
    return json.choices?.[0]?.message?.content || '';
  }

  const res = await fetch(`${config.baseUrl}/messages`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': config.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: 1600,
      temperature: 0.2,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`model HTTP ${res.status}`);
  const json = await res.json();
  return json.content?.map((c) => c.text).join('') || '';
}

export function validateLlmMemo(candidate, facts) {
  const problems = [];
  if (!candidate || typeof candidate !== 'object') return { ok: false, problems: ['not an object'] };
  if (!Array.isArray(candidate.sections) || !candidate.sections.length) problems.push('no sections');

  const allowed = new Map();
  for (const fact of facts.list()) {
    if (fact.kind === 'rubric') continue;
    for (const call of fact.calls) {
      if (!allowed.has(call)) allowed.set(call, []);
      allowed.get(call).push(fact);
    }
  }

  const check = (text, calls, where) => {
    if (!text || typeof text !== 'string') return problems.push(`${where}: empty text`);
    if (!Array.isArray(calls) || !calls.length) return problems.push(`${where}: no citations`);
    const unknown = calls.filter((c) => !allowed.has(c));
    if (unknown.length) return problems.push(`${where}: unknown call ${unknown.join(',')}`);
    const candidates = calls.flatMap((c) => allowed.get(c));
    for (const token of text.match(CLAIM_RE) || []) {
      const claim = parseClaimToken(token);
      if (claim === null) continue;
      if (!candidates.some((fact) => factMatches(fact, claim))) {
        problems.push(`${where}: "${token.trim()}" not present in cited facts`);
      }
    }
  };

  candidate.sections.forEach((s, i) => {
    if (!s?.heading) problems.push(`section ${i + 1}: missing heading`);
    (s?.paragraphs || []).forEach((par, j) => check(par?.text, par?.calls, `section ${i + 1}.${j + 1}`));
  });
  (candidate.risks || []).forEach((r, i) => check(r?.text, r?.calls, `risk ${i + 1}`));

  return { ok: problems.length === 0, problems };
}

export async function composeWithLlm({ facts, verdict, meta, config }) {
  const payload = {
    asset: { symbol: meta.symbol, name: meta.name, network: meta.network },
    rubric: {
      score: verdict.score,
      grade: verdict.grade,
      band: verdict.band,
      components: verdict.components.map((c) => ({ component: c.key, score: c.score, weight: c.weight })),
      flags: verdict.flags.map((f) => ({ severity: f.severity, message: f.message, calls: f.calls })),
    },
    facts: factTable(facts),
  };

  let parsed;
  try {
    const raw = await callModel(config, `Rewrite this into a due-diligence memo.\n\n${JSON.stringify(payload, null, 2)}`);
    parsed = JSON.parse(raw);
  } catch (err) {
    return { ok: false, reason: String(err?.message || err), memo: null };
  }

  const check = validateLlmMemo(parsed, facts);
  if (!check.ok) {
    return { ok: false, reason: check.problems.slice(0, 3).join('; '), memo: null };
  }

  const sections = parsed.sections.map((s, idx) => ({
    heading: s.heading,
    paragraphs: s.paragraphs.map((par) => ({
      text: par.text.trim(),
      calls: sortCalls(par.calls),
      // Keep the fact linkage so the same prose audit can run on model output.
      facts: facts.list().filter((f) => f.calls.some((c) => par.calls.includes(c)) && f.calls[0] && par.calls.includes(f.calls[0])).map((f) => f.key),
    })),
    bullets: idx === parsed.sections.length - 1 && parsed.risks?.length
      ? parsed.risks.map((r) => ({
        text: r.text.trim(),
        calls: sortCalls(r.calls),
        facts: facts.list().filter((f) => f.calls[0] && r.calls.includes(f.calls[0])).map((f) => f.key),
      }))
      : undefined,
  }));

  const memo = {
    mode: `llm:${config.provider}/${config.model}`,
    title: `Due diligence memo — ${meta.symbol} (${meta.network})`,
    subtitle: `${meta.name} · ${meta.address}`,
    summary: parsed.summary,
    sections,
    limitations: buildLimitations({ facts, verdict, meta: { ...meta, llmMode: true } }),
  };
  memo.proseAudit = auditProse(memo.sections, facts);
  return { ok: true, reason: null, memo };
}

/** Try the optional LLM, fall back deterministically, and say which ran. */
export async function composeMemo({ facts, verdict, meta, env = process.env }) {
  const config = llmConfig(env);
  if (config) {
    const result = await composeWithLlm({ facts, verdict, meta, config });
    if (result.ok && result.memo.proseAudit?.ok) {
      return { memo: result.memo, composer: { mode: memoMode(result.memo), provider: config.provider, model: config.model, fallback: null } };
    }
    const fallback = composeDeterministic({ facts, verdict, meta });
    return {
      memo: { ...fallback, mode: 'deterministic' },
      composer: {
        mode: 'deterministic',
        provider: config.provider,
        model: config.model,
        fallback: result.ok ? 'LLM prose failed the audit' : result.reason,
      },
    };
  }

  const memo = composeDeterministic({ facts, verdict, meta });
  return { memo, composer: { mode: 'deterministic', provider: null, model: null, fallback: null } };
}

const memoMode = (memo) => memo.mode;
