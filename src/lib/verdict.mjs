// Deterministic risk model. The score is OURS, not a CoinGecko field: a
// transparent weighted sum of four components, each computed from cited facts.
// Thresholds live in RUBRIC and are printed in the README so the rubric can be
// argued with.
import { pctRaw, usd } from './format.mjs';

const clamp = (v, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));

export const logScore = (value, min, max) => {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const t = (Math.log10(value) - Math.log10(min)) / (Math.log10(max) - Math.log10(min));
  return clamp(t * 100);
};

export const RUBRIC = {
  liquidityFloorUsd: 100_000,
  liquidityComfortUsd: 500_000,
  liquidityScale: [10_000, 10_000_000],
  referenceOrderUsd: 10_000,
  top10ComfortPct: 25,
  top10HighPct: 60,
  top10ElevatedPct: 35,
  singleHolderPct: 15,
  turnoverComfort: 2,
  turnoverStale: 1,
  volatilityAlertPct: 20,
  weights: { liquidity: 0.3, holders: 0.25, security: 0.3, tradability: 0.15 },
};

export function buildVerdict({ facts, categories = [], symbol }) {
  const tags = categories.map((c) => String(c).toLowerCase());
  const isIssuedAsset = tags.some((t) =>
    ['tokenized', 'rwa', 'real world assets', 'stablecoin', 'treasury'].some((k) => t.includes(k))
  );

  const get = (key) => (facts.has(key) ? facts.get(key) : null);
  const val = (key) => (get(key) ? get(key).value : null);
  const calls = (...keys) => [...new Set(keys.flatMap((k) => (get(k) ? get(k).calls : [])))];

  const flags = [];
  const flag = (severity, code, message, factKeys = []) => {
    flags.push({ code, severity, message, facts: factKeys, calls: calls(...factKeys) });
  };

  // ---- 1. Liquidity -------------------------------------------------------
  const liquidity = val('liquidity_total_usd');
  const liquidityScore = liquidity === null ? null : Math.round(logScore(liquidity, ...RUBRIC.liquidityScale));
  if (liquidity !== null) {
    if (liquidity < 25_000) {
      flag('critical', 'liquidity_critical', `On-chain liquidity is ${usd(liquidity)}: exiting a meaningful position would move price hard.`, ['liquidity_total_usd']);
    } else if (liquidity < RUBRIC.liquidityFloorUsd) {
      flag('high', 'liquidity_thin', `On-chain liquidity is only ${usd(liquidity)}, below the ${usd(RUBRIC.liquidityFloorUsd)} floor a ${usd(RUBRIC.referenceOrderUsd)} order needs.`, ['liquidity_total_usd', 'rubric_liquidity_floor', 'rubric_reference_order']);
    }
  } else {
    flag('medium', 'liquidity_unknown', 'Liquidity could not be measured because the pool data call failed.', []);
  }

  const topPoolShare = val('top_pool_share_pct');
  if (topPoolShare !== null && topPoolShare > 85) {
    flag('medium', 'single_venue', `${pctRaw(topPoolShare)} of tracked liquidity sits in one pool (${facts.get('top_pool_name').value}), so one venue outage removes most of the exit route.`, ['top_pool_share_pct', 'top_pool_name']);
  }

  const turnover = val('turnover_pct');
  if (turnover !== null && turnover < RUBRIC.turnoverStale) {
    flag('low', 'stale_volume', `24h volume is only ${pctRaw(turnover)} of liquidity: the pool is present but barely traded.`, ['turnover_pct']);
  }

  // ---- 2. Holder concentration -------------------------------------------
  const top10 = val('top10_pct');
  let holdersScore = null;
  if (top10 !== null) {
    if (top10 <= 15) holdersScore = 100;
    else if (top10 <= RUBRIC.top10ComfortPct) holdersScore = 85;
    else if (top10 <= 40) holdersScore = 65;
    else if (top10 <= RUBRIC.top10HighPct) holdersScore = 40;
    else if (top10 <= 80) holdersScore = 20;
    else holdersScore = 5;

    if (top10 > RUBRIC.top10HighPct) {
      flag('high', 'holders_concentrated', `The top 10 addresses hold ${pctRaw(top10)} of supply; a coordinated exit is a real risk.`, ['top10_pct']);
    } else if (top10 > RUBRIC.top10ElevatedPct) {
      flag('medium', 'holders_elevated', `The top 10 addresses hold ${pctRaw(top10)} of supply, above the ${pctRaw(RUBRIC.top10ElevatedPct, 0)} comfort line.`, ['top10_pct', 'rubric_top10_elevated']);
    }
  }

  const top1 = val('top1_holder_pct');
  if (top1 !== null && top1 > RUBRIC.singleHolderPct) {
    flag('medium', 'single_holder', `One address holds ${pctRaw(top1)} of supply.`, ['top1_holder_pct']);
  }

  // ---- 3. Contract control -----------------------------------------------
  const mint = val('mint_authority');
  const freeze = val('freeze_authority');
  const gtScore = val('gt_score');
  let securityScore = null;
  if (mint !== null && freeze !== null) {
    securityScore = 100;
    if (mint === 'yes') {
      securityScore -= 35;
      flag(
        isIssuedAsset ? 'medium' : 'high',
        'mint_authority_live',
        isIssuedAsset
          ? "Mint authority is still active. For an issued/tokenized asset that is normally the issuer's issuance control, so the risk is issuer policy rather than an anonymous dev."
          : 'Mint authority is still active: the deployer can inflate supply at will.',
        ['mint_authority']
      );
    }
    if (freeze === 'yes') {
      securityScore -= 25;
      flag(
        isIssuedAsset ? 'medium' : 'high',
        'freeze_authority_live',
        isIssuedAsset
          ? 'Freeze authority is active, which is typical for a regulated issued asset but still means transfers can be frozen.'
          : "Freeze authority is active: holders' token accounts can be frozen.",
        ['freeze_authority']
      );
    }
    if (gtScore !== null && gtScore < 40) {
      securityScore -= 15;
      flag('medium', 'low_gt_score', `GeckoTerminal trust score is ${gtScore.toFixed(1)}/100.`, ['gt_score']);
    }
    if (gtScore !== null && gtScore < 20) securityScore -= 10;
    securityScore = clamp(securityScore);
  }

  if (val('has_website') === false && val('has_twitter') === false) {
    flag('low', 'no_official_links', 'No website or X account is registered for this token.', ['has_website', 'has_twitter']);
  }

  // ---- 4. Tradability ----------------------------------------------------
  const h24 = val('h24_change_pct');
  const imbalance = val('imbalance_ratio');
  const hourlyVol = val('hourly_volatility_pct');
  let tradabilityScore = null;
  if (turnover !== null || h24 !== null) {
    tradabilityScore = 60;
    if (turnover !== null) {
      if (turnover >= RUBRIC.turnoverComfort && turnover <= 50) tradabilityScore += 25;
      else if (turnover > 50 && turnover <= 150) tradabilityScore += 15;
      else if (turnover > 150) tradabilityScore += 5;
      else tradabilityScore -= 10;
    }
    if (h24 !== null && Math.abs(h24) > RUBRIC.volatilityAlertPct) {
      tradabilityScore -= 15;
      flag('medium', 'volatile_24h', `Price moved ${pctRaw(h24)} in 24h; entry timing matters more than usual.`, ['h24_change_pct', 'rubric_volatility']);
    }
    if (imbalance !== null && (imbalance > 4 || imbalance < 0.25)) {
      tradabilityScore -= 10;
      flag('low', 'one_sided_flow', `Recent flow is one-sided: buy volume is ${imbalance.toFixed(2)}x sell volume.`, ['imbalance_ratio']);
    }
    if (hourlyVol !== null && hourlyVol > 3) tradabilityScore -= 5;
    tradabilityScore = clamp(tradabilityScore);
  }

  // ---- Weighted score ----------------------------------------------------
  const components = [
    { key: 'liquidity', label: 'Liquidity', score: liquidityScore, weight: RUBRIC.weights.liquidity, value: liquidity, display: liquidity === null ? 'n/a' : usd(liquidity), calls: calls('liquidity_total_usd') },
    { key: 'holders', label: 'Holders', score: holdersScore, weight: RUBRIC.weights.holders, value: top10, display: top10 === null ? 'n/a' : `top 10 ${pctRaw(top10)}`, calls: calls('top10_pct') },
    { key: 'security', label: 'Contract control', score: securityScore, weight: RUBRIC.weights.security, value: gtScore, display: securityScore === null ? 'n/a' : `GT ${gtScore === null ? 'n/a' : gtScore.toFixed(0)}/100`, calls: calls('mint_authority', 'freeze_authority', 'gt_score') },
    { key: 'tradability', label: 'Tradability', score: tradabilityScore, weight: RUBRIC.weights.tradability, value: turnover, display: turnover === null ? 'n/a' : pctRaw(turnover), calls: calls('turnover_pct', 'h24_change_pct') },
  ];

  const available = components.filter((c) => c.score !== null);
  const weightSum = available.reduce((acc, c) => acc + c.weight, 0);
  const score = weightSum > 0
    ? Math.round(available.reduce((acc, c) => acc + c.score * c.weight, 0) / weightSum)
    : null;

  const grade =
    score === null ? 'n/a'
      : score >= 85 ? 'A'
        : score >= 70 ? 'B'
          : score >= 55 ? 'C'
            : score >= 40 ? 'D'
              : 'F';

  const band =
    score === null ? 'Incomplete data'
      : score >= 85 ? 'Low risk'
        : score >= 70 ? 'Moderate risk'
          : score >= 55 ? 'Elevated risk'
            : score >= 40 ? 'High risk'
              : 'Severe risk';

  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  flags.sort((a, b) => order[a.severity] - order[b.severity]);

  const weakest = available.slice().sort((a, b) => a.score - b.score)[0] || null;

  return {
    symbol,
    score,
    grade,
    band,
    coverage: `${available.length}/${components.length} components`,
    components,
    weakest,
    flags,
  };
}
