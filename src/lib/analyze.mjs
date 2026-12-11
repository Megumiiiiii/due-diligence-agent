// Orchestrator: resolve the input, run the tool suite, turn the responses into
// a fact table, score it, write the memo, and audit every claim.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CoingeckoClient } from './cg.mjs';
import { Facts } from './facts.mjs';
import { Ledger } from './ledger.mjs';
import { createTools } from './tools.mjs';
import { buildVerdict, RUBRIC } from './verdict.mjs';
import { composeMemo } from './compose.mjs';
import { renderMarkdown } from './report.mjs';
import { n, pct, pctRaw, usd, usdPlain } from './format.mjs';

const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const NETWORK = 'solana';

const CATEGORY_PREFERENCE = [
  /tokeni[sz]ed stock/i,
  /tokeni[sz]ed asset/i,
  /^meme$/i,
  /meme/i,
  /rwa|real world asset/i,
  /stablecoin/i,
  /^defi$/i,
  /ai agent/i,
  /gaming/i,
];
const CATEGORY_NOISE = /ecosystem|index|portfolio|themed|made in|chain|fund$/i;

function pickCategory(categories = []) {
  const clean = categories.filter(Boolean);
  for (const pattern of CATEGORY_PREFERENCE) {
    const hit = clean.find((c) => pattern.test(c));
    if (hit) return hit;
  }
  return clean.find((c) => !CATEGORY_NOISE.test(c)) || clean[0] || null;
}

/**
 * Wallet facts, including the exposure to the token under review. The fact path
 * must point at the exact entry inside the call summary (`top.<idx>.value_usd`),
 * otherwise the audit re-reads an array and every wallet that really holds the
 * token fails verification. Exported so this path has a unit test.
 */
export function addWalletFacts(facts, balances, address, add) {
  const b = balances.summary || {};
  add('wallet_total_value_usd', 'Wallet value', b.total_value_usd, balances.callId, 'total_value_usd', usd(b.total_value_usd));
  add('wallet_holdings', 'Wallet token count', b.total_holdings, balances.callId, 'total_holdings', Number(b.total_holdings || 0).toLocaleString('en-US'));
  add('wallet_top_symbol', 'Largest wallet position', b.top?.[0]?.symbol, balances.callId, 'top.0.symbol', String(b.top?.[0]?.symbol || 'n/a'));
  add('wallet_top_share_pct', 'Largest position share', b.top?.[0]?.share_pct, balances.callId, 'top.0.share_pct', pctRaw(b.top?.[0]?.share_pct));

  const heldIdx = (b.top || []).findIndex((t) => t.address === address);
  if (heldIdx < 0) return;
  const held = b.top[heldIdx];
  add('wallet_token_value_usd', 'Wallet exposure to token', held.value_usd, balances.callId, `top.${heldIdx}.value_usd`, usd(held.value_usd));

  const total = n(b.total_value_usd);
  if (total > 0 && n(held.value_usd) !== null) {
    const share = (held.value_usd / total) * 100;
    facts.derived('wallet_token_share_pct', {
      label: 'Wallet exposure share',
      value: Number(share.toFixed(2)),
      display: pctRaw(share),
      inputs: ['wallet_token_value_usd', 'wallet_total_value_usd'],
      calls: [balances.callId],
      formula: 'token value / wallet value * 100',
      verify: () => (held.value_usd / total) * 100,
    });
  }
}

export async function analyze(input, options = {}) {
  const {
    wallet = null,
    minTradeUsd = 250,
    ohlcvHours = 168,
    env = process.env,
    onStep = () => {},
    apiKey = env.COINGECKO_API_KEY,
    cg: sharedCg = null,
  } = options;

  if (!apiKey && !sharedCg) throw new Error('COINGECKO_API_KEY is not set');
  const query = String(input || '').trim();
  if (!query) throw new Error('Token address or ticker is required');

  const startedAt = Date.now();
  const ledger = new Ledger();
  const cg = sharedCg || new CoingeckoClient({ apiKey });
  const tools = createTools({ cg, ledger });

  const steps = [];
  const step = async (id, label, fn) => {
    onStep({ type: 'step', id, label, status: 'start' });
    const t0 = Date.now();
    let result;
    let error = null;
    try {
      result = await fn();
    } catch (err) {
      error = String(err?.message || err);
    }
    const ms = Date.now() - t0;
    const callIds = result && result.callId ? [result.callId] : [];
    steps.push({ id, label, ms, ok: !error && (!result || result.ok !== false), callIds, error });
    onStep({ type: 'step', id, label, status: error ? 'error' : 'done', ms, callIds, error });
    return result;
  };

  // ---- 1. Resolve input ---------------------------------------------------
  // A ticker is only accepted when the resolved token's symbol (or name)
  // actually matches the query. A fuzzy search hit is a candidate, never an
  // answer: grading an asset the user did not ask for is the worst failure
  // mode this agent can have.
  const isAddress = SOLANA_ADDRESS.test(query);
  let address = isAddress ? query : null;
  let symbol = null;
  let name = null;
  let coinId = null;
  let resolution = { kind: isAddress ? 'address' : 'ticker', query, calls: [] };
  const candidates = [];
  const unresolvedError = () => {
    const list = [...new Set(candidates)].slice(0, 3);
    const err = new Error(
      `Could not resolve "${query}" to a Solana token address.${
        list.length ? ` Closest matches: ${list.join(', ')}.` : ''
      } Try pasting the mint address.`
    );
    err.code = 'UNRESOLVED';
    err.candidates = list;
    return err;
  };

  if (isAddress) {
    resolution.address = address;
  } else {
    const search = await step('resolve', `Resolving "${query}" to a Solana token`, () => tools.searchCoins(query));
    if (search?.ok) {
      const matches = search.summary.matches || [];
      for (const m of matches.slice(0, 3)) candidates.push(`${m.symbol} (${m.name})`);
      const exact = matches.filter(
        (m) => String(m.symbol).toLowerCase() === query.toLowerCase()
      );
      const pool = (exact.length ? exact : matches)
        .slice()
        .sort((a, b) => (a.market_cap_rank ?? 1e9) - (b.market_cap_rank ?? 1e9))[0];
      if (pool) {
        coinId = pool.id;
        symbol = String(pool.symbol).toUpperCase();
        name = pool.name;
        resolution.calls.push(search.callId);

        if (pool.id) {
          const detail = await step('coinmeta', 'Reading CoinGecko coin metadata', () => tools.coinDetail(pool.id));
          if (detail?.ok) {
            resolution.calls.push(detail.callId);
            address = detail.summary.solana_address || null;
            name = detail.summary.name || name;
            symbol = detail.summary.symbol || symbol;
          }
        }
      }
    }

    if (!address) {
      const poolSearch = await step('poolresolve', `Looking up "${query}" in Solana pools`, () => tools.searchPools(query));
      if (poolSearch?.ok) {
        resolution.calls.push(poolSearch.callId);
        address = poolSearch.summary.top_base_token || null;
        resolution.pool_name = poolSearch.summary.top_pool_name;
        for (const p of (poolSearch.summary.pools || []).slice(0, 3)) if (p.name) candidates.push(p.name);
      }
    }

    if (!address) throw unresolvedError();
    resolution.address = address;
    resolution.candidates = [...new Set(candidates)].slice(0, 3);
  }

  // ---- 2. On-chain identity ----------------------------------------------
  const info = await step('info', 'Token identity, security flags, holder distribution', () => tools.tokenInfo(address));
  if (!info?.ok) {
    const call = ledger.byId(info?.callId);
    const status = call?.http_status;
    const reason = info?.summary?.reason || call?.error || 'call failed';
    if (status === 401 || status === 403 || /api key|api_key|authentication/i.test(String(reason))) {
      const err = new Error(
        `CoinGecko rejected the request as unauthenticated (${reason}). Check COINGECKO_API_KEY: this agent needs a CoinGecko Pro API key.`
      );
      err.code = 'AUTH_ERROR';
      err.evidence = ledger.toJSON();
      throw err;
    }
    const err = new Error(
      `CoinGecko has no on-chain record for ${address} on Solana (${reason}).`
    );
    err.code = 'NOT_INDEXED';
    err.evidence = ledger.toJSON();
    throw err;
  }
  const infoS = info.summary;
  if (!isAddress) {
    const q = query.toLowerCase();
    const resolvedSymbol = String(infoS.symbol || '').toLowerCase();
    const resolvedName = String(infoS.name || '').toLowerCase();
    if (resolvedSymbol !== q && resolvedName !== q) {
      const err = unresolvedError();
      err.message = `Could not resolve "${query}" to a Solana token address: best on-chain match was ${infoS.symbol || infoS.name || address}.${
        err.candidates.length ? ` Closest matches: ${err.candidates.join(', ')}.` : ''
      } Try pasting the mint address.`;
      err.evidence = ledger.toJSON();
      throw err;
    }
  }
  symbol = symbol || String(infoS.symbol || '').toUpperCase();
  name = name || infoS.name;
  coinId = coinId || infoS.coingecko_coin_id || null;

  const holders = await step('holders', 'Reading the largest holder accounts', () => tools.topHolders(address, 10));
  const holdersS = holders?.summary || {};

  const market = await step('market', 'Supply, price and the deepest pools', () => tools.tokenMarket(address));
  const marketS = market?.summary || {};
  const poolIds = marketS.pool_ids || [];

  const pools = poolIds.length
    ? await step('pools', `Liquidity across ${Math.min(poolIds.length, 5)} pools`, () => tools.poolDetails(poolIds))
    : { ok: false, summary: { unavailable: true, reason: 'no pools listed' }, callId: null };
  const poolsS = pools.summary || {};

  const price = await step('price', 'Spot price and 24h change', () => tools.tokenPrice(address));
  const priceS = price?.summary || {};

  const trades = await step('trades', `Recent trades above $${minTradeUsd}`, () => tools.tokenTrades(address, minTradeUsd));
  const tradesS = trades?.summary || {};

  const deepestPool = poolsS.pools
    ? [...poolsS.pools].sort((a, b) => (b.reserve_usd || 0) - (a.reserve_usd || 0))[0]?.address
    : marketS.pool_ids?.[0];

  const ohlcv = deepestPool
    ? await step('ohlcv', `${ohlcvHours}h of hourly candles on the deepest pool`, () => tools.poolOhlcv(deepestPool, ohlcvHours))
    : null;
  const ohlcvS = ohlcv?.summary || {};

  // ---- 3. Coin metadata + category peers ---------------------------------
  let coin = null;
  if (coinId) {
    coin = await step('coin', 'CoinGecko metadata and categories', () => tools.coinDetail(coinId));
  }
  const categories = coin?.ok ? coin.summary.categories || [] : [];
  const categoryName = pickCategory(categories);

  let categoryList = null;
  let categoryMarkets = null;
  if (categoryName) {
    categoryList = await step('categories', 'Category table (name to id)', () => tools.categories());
    const match = categoryList?.ok
      ? (categoryList.summary.rows || []).find((r) => r.name === categoryName)
      : null;
    if (match) {
      categoryMarkets = await step('peers', `Peer set for "${categoryName}"`, () =>
        tools.categoryMarkets(match.id, coinId)
      );
    }
  }
  const peersS = categoryMarkets?.summary || {};

  // ---- 4. Wallet (optional) ----------------------------------------------
  let balances = null;
  let pnl = null;
  if (wallet) {
    if (!SOLANA_ADDRESS.test(wallet)) {
      const err = new Error('Wallet must be a base58 Solana address');
      err.code = 'BAD_WALLET';
      throw err;
    }
    balances = await step('wallet', 'Wallet balances', () => tools.walletBalances(wallet));
    pnl = await step('pnl', 'Wallet PnL', () => tools.walletPnl(wallet));
  }

  // ---- 5. Facts ----------------------------------------------------------
  const facts = new Facts(ledger);
  const add = (key, label, value, callId, factPath, display) => {
    if (value === null || value === undefined) return;
    facts.add(key, { label, value, display, callId, path: factPath });
  };
  const addRubric = (key, label, value, display) =>
    facts.addRubric(key, { label, value, display });

  add('name', 'Token name', name, info.callId, 'name', name);
  add('symbol', 'Symbol', symbol, info.callId, 'symbol', symbol);

  // rubric constants made explicit so prose can reference them
  addRubric('rubric_liquidity_floor', 'Liquidity floor', RUBRIC.liquidityFloorUsd, usdPlain(RUBRIC.liquidityFloorUsd));
  addRubric('rubric_reference_order', 'Reference order size', RUBRIC.referenceOrderUsd, usd(RUBRIC.referenceOrderUsd));
  addRubric('rubric_liquidity_comfort', 'Liquidity comfort level', RUBRIC.liquidityComfortUsd, usdPlain(RUBRIC.liquidityComfortUsd));
  addRubric('rubric_top10_comfort', 'Top-10 comfort line', RUBRIC.top10ComfortPct, pctRaw(RUBRIC.top10ComfortPct, 0));
  addRubric('rubric_top10_elevated', 'Top-10 elevated line', RUBRIC.top10ElevatedPct, pctRaw(RUBRIC.top10ElevatedPct, 0));
  addRubric('rubric_turnover_comfort', 'Turnover comfort level', RUBRIC.turnoverComfort, pctRaw(RUBRIC.turnoverComfort, 0));
  addRubric('rubric_volatility', 'Volatility alert level', RUBRIC.volatilityAlertPct, pctRaw(RUBRIC.volatilityAlertPct, 0));

  add('gt_score', 'GeckoTerminal trust score', infoS.gt_score, info.callId, 'gt_score', `${n(infoS.gt_score)?.toFixed(1)}/100`);
  if (infoS.gt_score_details) {
    for (const k of ['pool', 'transaction', 'creation', 'info', 'holders']) {
      const v = n(infoS.gt_score_details[k]);
      add(`gt_${k}`, `Trust sub-score: ${k}`, v, info.callId, `gt_score_details.${k}`, `${v?.toFixed(0)}/100`);
    }
  }
  add('mint_authority', 'Mint authority', infoS.mint_authority, info.callId, 'mint_authority', infoS.mint_authority === 'yes' ? 'active' : 'revoked');
  add('freeze_authority', 'Freeze authority', infoS.freeze_authority, info.callId, 'freeze_authority', infoS.freeze_authority === 'yes' ? 'active' : 'revoked');
  add('mint_authority_label', 'Mint authority (label)', infoS.mint_authority, info.callId, 'mint_authority', infoS.mint_authority === 'yes' ? 'active' : 'revoked');
  add('freeze_authority_label', 'Freeze authority (label)', infoS.freeze_authority, info.callId, 'freeze_authority', infoS.freeze_authority === 'yes' ? 'active' : 'revoked');
  add('holders_count', 'Holder count', infoS.holders_count, info.callId, 'holders_count', Number(infoS.holders_count || 0).toLocaleString('en-US'));
  add('holders_updated', 'Holder snapshot time', infoS.holders_updated, info.callId, 'holders_updated', String(infoS.holders_updated || 'n/a'));
  add('top10_pct', 'Top-10 holder share', infoS.top10_pct, info.callId, 'top10_pct', pctRaw(infoS.top10_pct));
  add('top11_20_pct', 'Ranks 11-20 share', infoS.top11_20_pct, info.callId, 'top11_20_pct', pctRaw(infoS.top11_20_pct));
  add('has_website', 'Website registered', infoS.has_website, info.callId, 'has_website', infoS.has_website ? 'registered' : 'missing');
  add('has_twitter', 'X account registered', infoS.has_twitter, info.callId, 'has_twitter', infoS.has_twitter ? 'registered' : 'missing');

  add('top1_holder_pct', 'Largest holder share', holdersS.top1_pct, holders.callId, 'top1_pct', pctRaw(holdersS.top1_pct));
  add('top10_holders_value_usd', 'Top-10 holder value', holdersS.top10_value_usd, holders.callId, 'top10_value_usd', usd(holdersS.top10_value_usd));

  add('pool_count', 'Tracked pool count', marketS.pool_count, market.callId, 'pool_count', String(marketS.pool_count ?? 'n/a'));
  add('market_price_usd', 'Price (token endpoint)', marketS.price_usd, market.callId, 'price_usd', usd(marketS.price_usd));
  add('market_cap_usd', 'Market cap', marketS.market_cap_usd, market.callId, 'market_cap_usd', usd(marketS.market_cap_usd));
  add('fdv_usd', 'Fully diluted value', marketS.fdv_usd, market.callId, 'fdv_usd', usd(marketS.fdv_usd));
  add('volume_24h_usd', '24h volume', marketS.volume_usd_24h, market.callId, 'volume_usd_24h', usd(marketS.volume_usd_24h));

  const liquidityValue = n(marketS.total_reserve_usd) ?? n(poolsS.total_reserve_usd) ?? null;
  const liquidityCall = n(marketS.total_reserve_usd) ? market.callId : pools.callId;
  const liquidityPath = n(marketS.total_reserve_usd) ? 'total_reserve_usd' : 'total_reserve_usd';
  if (liquidityValue !== null) {
    add('liquidity_total_usd', 'Measured liquidity', liquidityValue, liquidityCall, liquidityPath, usd(liquidityValue));
  }

  add('top_pool_name', 'Deepest pool', poolsS.top_pool_name, pools.callId, 'top_pool_name', String(poolsS.top_pool_name ?? 'n/a'));
  add('top_pool_dex', 'Deepest pool venue', poolsS.top_pool_dex, pools.callId, 'top_pool_dex', String(poolsS.top_pool_dex ?? 'n/a'));
  add('top_pool_reserve_usd', 'Deepest pool liquidity', poolsS.top_pool_reserve_usd, pools.callId, 'top_pool_reserve_usd', usd(poolsS.top_pool_reserve_usd));
  add('top_pool_share_pct', 'Deepest pool share', poolsS.top_pool_share_pct, pools.callId, 'top_pool_share_pct', pctRaw(poolsS.top_pool_share_pct));

  const priceValue = n(priceS.price_usd) ?? n(marketS.price_usd);
  const priceCall = n(priceS.price_usd) ? price.callId : market.callId;
  const pricePath = n(priceS.price_usd) ? 'price_usd' : 'price_usd';
  if (priceValue !== null) add('price_usd', 'Spot price', priceValue, priceCall, pricePath, usd(priceValue));
  const h24 = n(priceS.h24_change_pct) ?? n(poolsS.pools?.[0]?.price_change_h24);
  if (h24 !== null) {
    add('h24_change_pct', '24h price change', h24, n(priceS.h24_change_pct) ? price.callId : pools.callId, n(priceS.h24_change_pct) ? 'h24_change_pct' : 'pools.0.price_change_h24', pct(h24));
  }

  if (liquidityValue && liquidityValue > 0 && n(marketS.volume_usd_24h) !== null) {
    const turnoverPct = (marketS.volume_usd_24h / liquidityValue) * 100;
    facts.derived('turnover_pct', {
      label: '24h turnover as % of liquidity',
      value: Number(turnoverPct.toFixed(4)),
      display: `${Number(turnoverPct.toFixed(1))}%`,
      inputs: ['volume_24h_usd', 'liquidity_total_usd'],
      calls: [market.callId, liquidityCall],
      formula: 'volume_usd_24h / liquidity_total_usd * 100',
      verify: () => (marketS.volume_usd_24h / liquidityValue) * 100,
    });
  }

  add('sample', 'Trades in sample', tradesS.sample, trades.callId, 'sample', String(tradesS.sample ?? 'n/a'));
  add('min_trade_usd', 'Minimum trade size in sample', tradesS.min_trade_usd, trades.callId, 'min_trade_usd', usdPlain(tradesS.min_trade_usd));
  add('min_trade_display', 'Minimum trade size (display)', tradesS.min_trade_usd, trades.callId, 'min_trade_usd', usdPlain(tradesS.min_trade_usd));
  add('buys', 'Buy count in sample', tradesS.buys, trades.callId, 'buys', String(tradesS.buys ?? 'n/a'));
  add('sells', 'Sell count in sample', tradesS.sells, trades.callId, 'sells', String(tradesS.sells ?? 'n/a'));
  add('buy_volume_usd', 'Buy volume in sample', tradesS.buy_volume_usd, trades.callId, 'buy_volume_usd', usd(tradesS.buy_volume_usd));
  add('sell_volume_usd', 'Sell volume in sample', tradesS.sell_volume_usd, trades.callId, 'sell_volume_usd', usd(tradesS.sell_volume_usd));
  add('net_flow_usd', 'Net flow in sample', tradesS.net_flow_usd, trades.callId, 'net_flow_usd', usd(tradesS.net_flow_usd));
  add('imbalance_ratio', 'Buy/sell volume ratio', tradesS.imbalance_ratio, trades.callId, 'imbalance_ratio', `${Number(tradesS.imbalance_ratio ?? 0).toFixed(2)}x`);
  add('unique_traders', 'Distinct wallets in sample', tradesS.unique_traders, trades.callId, 'unique_traders', String(tradesS.unique_traders ?? 'n/a'));

  add('ohlcv_hours', 'Candle window (hours)', ohlcvS.hours, ohlcv?.callId, 'hours', String(ohlcvS.hours ?? ohlcvHours));
  add('low_usd', 'Period low', ohlcvS.low_usd, ohlcv?.callId, 'low_usd', usd(ohlcvS.low_usd));
  add('high_usd', 'Period high', ohlcvS.high_usd, ohlcv?.callId, 'high_usd', usd(ohlcvS.high_usd));
  add('last_close_usd', 'Last close', ohlcvS.last_close_usd, ohlcv?.callId, 'last_close_usd', usd(ohlcvS.last_close_usd));
  add('period_change_pct', 'Change over candle window', ohlcvS.period_change_pct, ohlcv?.callId, 'period_change_pct', pct(ohlcvS.period_change_pct));
  add('drawdown_from_high_pct', 'Drawdown from period high', ohlcvS.drawdown_from_high_pct, ohlcv?.callId, 'drawdown_from_high_pct', pct(ohlcvS.drawdown_from_high_pct));
  add('hourly_volatility_pct', 'Hourly volatility (stdev)', ohlcvS.hourly_volatility_pct, ohlcv?.callId, 'hourly_volatility_pct', pctRaw(ohlcvS.hourly_volatility_pct));

  if (categoryName) {
    const categoryIndex = categories.indexOf(categoryName);
    add('category_primary', 'Primary category', categoryName, coin.callId, `categories.${categoryIndex}`, categoryName);
    const listing = [categoryName, ...categories.filter((c) => c !== categoryName && !/ecosystem/i.test(c))].slice(0, 3);
    facts.derived('category_list', {
      label: 'Categories',
      value: listing.join(', '),
      display: listing.join(', '),
      inputs: [],
      calls: [coin.callId],
      formula: 'primary category plus the next two non-ecosystem categories',
      verify: () => listing.join(', '),
    });
  }
  const catRow = categoryList?.ok
    ? (categoryList.summary.rows || []).find((r) => r.name === categoryName)
    : null;
  add('median_market_cap_usd', 'Median peer market cap', peersS.median_market_cap_usd, categoryMarkets?.callId, 'median_market_cap_usd', usd(peersS.median_market_cap_usd));
  add('median_h24_pct', 'Median peer 24h move', peersS.median_h24_pct, categoryMarkets?.callId, 'median_h24_pct', pct(peersS.median_h24_pct));
  add('peer_sample', 'Peer sample size', peersS.sample, categoryMarkets?.callId, 'sample', String(peersS.sample ?? 'n/a'));
  add('self_rank', 'Rank in peer sample', peersS.self_rank_in_sample, categoryMarkets?.callId, 'self_rank_in_sample', `#${peersS.self_rank_in_sample ?? 'n/a'}`);
  add('self_market_cap_usd', 'Market cap in peer sample', peersS.self_market_cap_usd, categoryMarkets?.callId, 'self_market_cap_usd', usd(peersS.self_market_cap_usd));

  if (balances?.ok) addWalletFacts(facts, balances, address, add);
  if (pnl?.ok) {
    add('wallet_realized_pnl_usd', 'Realized PnL', pnl.summary.total_realized_pnl_usd, pnl.callId, 'total_realized_pnl_usd', usd(pnl.summary.total_realized_pnl_usd));
    add('wallet_unrealized_pnl_usd', 'Unrealized PnL', pnl.summary.total_unrealized_pnl_usd, pnl.callId, 'total_unrealized_pnl_usd', usd(pnl.summary.total_unrealized_pnl_usd));
  }

  // ---- 6. Verdict --------------------------------------------------------
  const verdict = buildVerdict({ facts, categories, symbol });
  const derivedFact = (key, spec) => {
    if (spec.value === null || spec.value === undefined) return;
    facts.derived(key, {
      inputs: [],
      formula: spec.formula || key,
      calls: [],
      ...spec,
      verify: spec.verify || (() => spec.value),
    });
  };

  derivedFact('score', {
    label: 'Weighted score',
    value: verdict.score,
    display: String(verdict.score),
    calls: [...new Set(verdict.components.flatMap((c) => c.calls))],
    formula: 'weighted sum of the four component scores (weights 0.30 / 0.25 / 0.30 / 0.15)',
  });
  derivedFact('grade', {
    label: 'Grade',
    value: verdict.grade,
    display: verdict.grade,
    calls: [...new Set(verdict.components.flatMap((c) => c.calls))],
    formula: 'letter band derived from the weighted score',
  });
  derivedFact('band', {
    label: 'Risk band',
    value: verdict.band,
    display: verdict.band,
    calls: [...new Set(verdict.components.flatMap((c) => c.calls))],
    formula: 'risk band derived from the weighted score',
  });
  derivedFact('coverage', {
    label: 'Component coverage',
    value: verdict.coverage,
    display: verdict.coverage,
    calls: [...new Set(verdict.components.flatMap((c) => c.calls))],
    formula: 'computed components / total components',
  });
  derivedFact('flag_count', {
    label: 'Risk flag count',
    value: verdict.flags.length,
    display: String(verdict.flags.length),
    calls: [...new Set(verdict.flags.flatMap((f) => f.calls))],
    formula: 'number of triggered risk flags',
  });

  for (const component of verdict.components) {
    if (component.score === null) continue;
    facts.derived(`score_${component.key}`, {
      label: `Component score: ${component.label}`,
      value: component.score,
      display: `${component.score}/100`,
      inputs: [],
      calls: component.calls,
      formula: `rule-based score for ${component.key}`,
      verify: () => component.score,
    });
  }

  if (verdict.weakest) {
    const driverKey = {
      liquidity: 'liquidity_total_usd',
      holders: 'top10_pct',
      security: 'gt_score',
      tradability: 'turnover_pct',
    }[verdict.weakest.key];
    derivedFact('weakest_label', {
      label: 'Weakest component',
      value: verdict.weakest.label,
      display: `${verdict.weakest.label} (${verdict.weakest.score}/100)`,
      calls: verdict.weakest.calls,
      formula: 'lowest scoring component',
    });
    if (driverKey && facts.has(driverKey)) {
      const driver = facts.get(driverKey);
      derivedFact('weakest_driver', {
        label: 'Weakest component measurement',
        value: driver.value,
        display: driver.display,
        calls: driver.calls,
        formula: `value of ${driverKey}`,
      });
    }
  }

  // ---- 7. Memo + audits --------------------------------------------------
  const meta = { symbol, name, address, network: NETWORK, coinId };
  let memo;
  let composer;
  try {
    ({ memo, composer } = await composeMemo({ facts, verdict, meta, env }));
  } catch (err) {
    // A composer bug must not lose a completed investigation: fall back to a
    // minimal memo that still carries the verdict and the evidence ledger.
    composer = { mode: 'fallback', provider: null, model: null, fallback: String(err?.message || err) };
    memo = {
      mode: 'fallback',
      title: `Due diligence memo — ${symbol} (${NETWORK})`,
      subtitle: `${name} · ${address}`,
      sections: [{
        heading: 'Verdict',
        paragraphs: [{
          text: `The memo could not be composed automatically (${err?.message || 'composer error'}). The verdict, the fact table and the evidence ledger below are complete, so the run is still auditable.`,
          calls: [],
          facts: [],
        }],
      }],
      limitations: ['Composer failed; the deterministic text could not be produced for this run. The raw facts and calls are still listed.'],
      proseAudit: { total: 0, passed: 0, failures: [], ok: true },
    };
  }
  const factAudit = facts.audit();

  const report = {
    run_id: `${new Date(startedAt).toISOString().replace(/[:.]/g, '-')}-${symbol || 'token'}`,
    started_at: new Date(startedAt).toISOString(),
    duration_ms: Date.now() - startedAt,
    input: { query, wallet: wallet || null, min_trade_usd: minTradeUsd, ohlcv_hours: ohlcvHours },
    resolution,
    token: {
      address,
      name,
      symbol,
      network: NETWORK,
      coingecko_coin_id: coinId,
      coingecko_url: coinId ? `https://www.coingecko.com/en/coins/${coinId}` : null,
      geckoterminal_url: `https://www.geckoterminal.com/solana/tokens/${address}`,
      categories,
      category_used: categoryName,
    },
    verdict: {
      score: verdict.score,
      grade: verdict.grade,
      band: verdict.band,
      coverage: verdict.coverage,
      components: verdict.components,
      flags: verdict.flags,
    },
    memo,
    composer,
    facts: facts.list().map((f) => ({
      key: f.key,
      label: f.label,
      value: f.value,
      display: f.display,
      kind: f.kind,
      calls: f.calls,
      formula: f.formula || null,
      path: f.path || null,
    })),
    audit: { facts: factAudit, prose: memo.proseAudit },
    steps,
    api: {
      calls: ledger.calls.length,
      ok: ledger.okCount(),
      failed: ledger.calls.length - ledger.okCount(),
      cache_hits: cg.stats.cacheHits,
      retries: cg.stats.retries,
    },
    attribution: {
      market_data: 'Data provided by CoinGecko',
      onchain_data: 'On-chain data provided by GeckoTerminal',
      disclaimer:
        'Scores, grades and flags are this project\'s own rubric, not CoinGecko fields. Nothing here is investment advice.',
    },
  };

  report.evidence = ledger.calls.map((c) => ({
    id: c.id,
    label: c.label,
    method: c.method,
    endpoint: c.endpoint,
    params: c.params,
    http_status: c.http_status,
    ok: c.ok,
    latency_ms: c.latency_ms,
    cached: c.cached,
    error: c.error,
    timestamp: c.timestamp,
    summary: c.summary,
  }));

  report.markdown = renderMarkdown(report);

  return {
    report,
    ledger,
    facts,
    calls: ledger.calls.map((c) => ({
      id: c.id,
      label: c.label,
      endpoint: c.endpoint,
      params: c.params,
      http_status: c.http_status,
      ok: c.ok,
      latency_ms: c.latency_ms,
      cached: c.cached,
      timestamp: c.timestamp,
      error: c.error,
      summary: c.summary,
      raw: c.raw,
    })),
  };
}

export function saveRun({ report, ledger }, outputDir = 'runs') {
  const dir = path.join(outputDir, report.run_id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'memo.md'), report.markdown);
  writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
  const evidenceFile = ledger.save(dir);
  return { dir, memo: path.join(dir, 'memo.md'), report: path.join(dir, 'report.json'), evidence: evidenceFile };
}
