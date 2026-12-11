// The deterministic tool suite. Each function is one CoinGecko call, distilled
// into a small summary. No model is involved here: same input, same numbers.
import { n, usdPlain } from './format.mjs';

const NETWORK = 'solana';

export function createTools(ctx) {
  async function call({ label, endpoint, params, ttlMs, summarize }) {
    const res = await ctx.cg.get(endpoint, { params, ttlMs });
    const record = ctx.ledger.record({
      label,
      method: 'GET',
      path: endpoint,
      params: params || {},
      status: res.status,
      ok: res.ok,
      ms: res.ms,
      cached: res.cached,
      error: res.error,
      raw: res.body,
    });

    let summary;
    if (res.ok) {
      try {
        summary = summarize(res.body) || {};
      } catch (err) {
        summary = { unavailable: true, reason: `unexpected response shape: ${err.message}` };
        record.ok = false;
        record.error = summary.reason;
      }
    } else {
      summary = { unavailable: true, reason: res.error || `HTTP ${res.status}` };
    }

    record.summary = summary;
    return { callId: record.id, ok: record.ok, summary, body: res.body };
  }

  return {
    /** Ticker -> CoinGecko coin id. */
    searchCoins(query) {
      return call({
        label: `Search coin "${query}"`,
        endpoint: '/search',
        params: { query },
        ttlMs: 300000,
        summarize: (body) => {
          const coins = (body?.coins || []).slice(0, 8).map((c) => ({
            id: c.id,
            symbol: c.symbol,
            name: c.name,
            market_cap_rank: c.market_cap_rank ?? null,
          }));
          return { query, count: body?.coins?.length ?? 0, matches: coins };
        },
      });
    },

    /** Coin metadata: categories, platforms, official links. */
    coinDetail(coinId) {
      return call({
        label: `Coin detail ${coinId}`,
        endpoint: `/coins/${encodeURIComponent(coinId)}`,
        params: {
          localization: 'false',
          tickers: 'false',
          market_data: 'false',
          community_data: 'false',
          developer_data: 'false',
          sparkline: 'false',
        },
        ttlMs: 600000,
        summarize: (body) => ({
          id: body?.id ?? coinId,
          name: body?.name ?? null,
          symbol: (body?.symbol || '').toUpperCase() || null,
          market_cap_rank: body?.market_cap_rank ?? null,
          categories: body?.categories ?? [],
          categories_text: (body?.categories || []).slice(0, 3).join(', '),
          solana_address: body?.platforms?.solana ?? body?.detail_platforms?.solana?.contract_address ?? null,
          homepage: body?.links?.homepage?.[0] || null,
          twitter: body?.links?.twitter_screen_name || null,
          genesis_date: body?.genesis_date ?? null,
        }),
      });
    },

    /** Address -> token, for tickers that only exist on-chain. */
    searchPools(query) {
      return call({
        label: `On-chain pool search "${query}"`,
        endpoint: '/onchain/search/pools',
        params: { query, network: NETWORK, page: 1 },
        ttlMs: 300000,
        summarize: (body) => {
          const rows = body?.data || [];
          const pools = rows.slice(0, 5).map((p) => {
            const baseId = p?.relationships?.base_token?.data?.id || '';
            return {
              name: p?.attributes?.name ?? null,
              address: p?.attributes?.address ?? null,
              base_token_address: baseId.startsWith(`${NETWORK}_`) ? baseId.slice(NETWORK.length + 1) : null,
              reserve_usd: n(p?.attributes?.reserve_in_usd),
              volume_usd_24h: n(p?.attributes?.volume_usd?.h24),
            };
          });
          return {
            query,
            count: rows.length,
            pools,
            top_base_token: pools.find((p) => p.base_token_address)?.base_token_address ?? null,
            top_pool_name: pools[0]?.name ?? null,
          };
        },
      });
    },

    /** GT score, authorities, holder distribution, socials. */
    tokenInfo(address) {
      return call({
        label: 'Token info (security + holders)',
        endpoint: `/onchain/networks/${NETWORK}/tokens/${address}/info`,
        ttlMs: 120000,
        summarize: (body) => {
          const a = body?.data?.attributes || {};
          const dist = a.holders?.distribution_percentage || {};
          return {
            address: a.address ?? address,
            name: a.name ?? null,
            symbol: (a.symbol || '').toUpperCase() || null,
            decimals: a.decimals ?? null,
            coingecko_coin_id: a.coingecko_coin_id ?? null,
            gt_score: n(a.gt_score),
            gt_score_details: a.gt_score_details ?? null,
            mint_authority: a.mint_authority ?? null,
            freeze_authority: a.freeze_authority ?? null,
            holders_count: a.holders?.count ?? null,
            top10_pct: n(dist.top_10),
            top11_20_pct: n(dist['11_20']),
            top21_40_pct: n(dist['21_40']),
            rest_pct: n(dist.rest),
            holders_updated: a.holders?.last_updated ?? null,
            websites: a.websites ?? [],
            has_website: Boolean((a.websites || []).length),
            twitter: a.twitter_handle ?? null,
            has_twitter: Boolean(a.twitter_handle),
            telegram: a.telegram_handle ?? null,
            discord: a.discord_url ?? null,
            description_chars: (a.description || '').length,
          };
        },
      });
    },

    /** Individual top holders, used to spot a single dominant wallet. */
    topHolders(address, limit = 10) {
      return call({
        label: `Top ${limit} holders`,
        endpoint: `/onchain/networks/${NETWORK}/tokens/${address}/top_holders`,
        ttlMs: 180000,
        summarize: (body) => {
          const rows = (body?.data?.attributes?.holders || []).slice(0, limit);
          const holders = rows.map((h) => ({
            rank: h.rank,
            address: h.address,
            label: h.label ?? null,
            percentage: n(h.percentage),
            value_usd: n(h.value),
          }));
          const sum = (k) => holders.reduce((acc, h) => acc + (h[k] || 0), 0);
          return {
            count: holders.length,
            top1_pct: holders[0]?.percentage ?? null,
            top5_pct: Number(holders.slice(0, 5).reduce((a, h) => a + (h.percentage || 0), 0).toFixed(4)),
            top10_pct: Number(sum('percentage').toFixed(4)),
            top10_value_usd: Number(sum('value_usd').toFixed(2)),
            labeled: holders.filter((h) => h.label).length,
            holders,
            last_updated_at: body?.data?.attributes?.last_updated_at ?? null,
          };
        },
      });
    },

    /** Supply, price, FDV, and the ids of the deepest pools. */
    tokenMarket(address) {
      return call({
        label: 'Token market data + top pools',
        endpoint: `/onchain/networks/${NETWORK}/tokens/${address}`,
        params: { include: 'top_pools' },
        ttlMs: 60000,
        summarize: (body) => {
          const a = body?.data?.attributes || {};
          const poolIds = (body?.data?.relationships?.top_pools?.data || []).map((p) => p.id.split('_')[1]);
          return {
            address: a.address ?? address,
            name: a.name ?? null,
            symbol: a.symbol ?? null,
            price_usd: n(a.price_usd),
            market_cap_usd: n(a.market_cap_usd),
            fdv_usd: n(a.fdv_usd),
            total_reserve_usd: n(a.total_reserve_in_usd),
            volume_usd_24h: n(a.volume_usd?.h24),
            total_supply: n(a.total_supply),
            pool_count: poolIds.length,
            pool_ids: poolIds,
          };
        },
      });
    },

    /** Per-pool liquidity and venue, so one pool cannot hide the picture. */
    poolDetails(poolIds) {
      const ids = poolIds.slice(0, 5).join(',');
      return call({
        label: `Pool details (${Math.min(poolIds.length, 5)} pools)`,
        endpoint: `/onchain/networks/${NETWORK}/pools/multi/${ids}`,
        ttlMs: 60000,
        summarize: (body) => {
          const pools = (body?.data || []).map((p) => {
            const a = p?.attributes || {};
            return {
              name: a.name ?? null,
              address: a.address ?? null,
              dex: p?.relationships?.dex?.data?.id ?? null,
              reserve_usd: n(a.reserve_in_usd),
              volume_usd_24h: n(a.volume_usd?.h24),
              price_change_h24: n(a.price_change_percentage?.h24),
              buys_24h: a.transactions?.h24?.buys ?? null,
              sells_24h: a.transactions?.h24?.sells ?? null,
            };
          });
          const total = pools.reduce((acc, p) => acc + (p.reserve_usd || 0), 0);
          const top = [...pools].sort((a, b) => (b.reserve_usd || 0) - (a.reserve_usd || 0))[0] || null;
          return {
            pool_count: pools.length,
            pools,
            total_reserve_usd: Number(total.toFixed(2)),
            top_pool_name: top?.name ?? null,
            top_pool_dex: top?.dex ?? null,
            top_pool_reserve_usd: top?.reserve_usd ?? null,
            top_pool_share_pct: top && total > 0 ? Number(((top.reserve_usd / total) * 100).toFixed(2)) : null,
            dexes: [...new Set(pools.map((p) => p.dex).filter(Boolean))],
          };
        },
      });
    },

    /** Last N trades above a USD floor: real buy/sell pressure, not a proxy. */
    tokenTrades(address, minUsd = 1000) {
      return call({
        label: `Recent trades above ${usdPlain(minUsd)}`,
        endpoint: `/onchain/networks/${NETWORK}/tokens/${address}/trades`,
        params: { trade_volume_in_usd_greater_than: minUsd },
        ttlMs: 45000,
        summarize: (body) => {
          const rows = body?.data || [];
          const buys = rows.filter((t) => t?.attributes?.kind === 'buy');
          const sells = rows.filter((t) => t?.attributes?.kind === 'sell');
          const vol = (list) => list.reduce((acc, t) => acc + (n(t?.attributes?.volume_in_usd) || 0), 0);
          const buyVol = vol(buys);
          const sellVol = vol(sells);
          const traded = [...rows].sort(
            (a, b) => new Date(a.attributes.block_timestamp) - new Date(b.attributes.block_timestamp)
          );
          return {
            sample: rows.length,
            min_trade_usd: minUsd,
            buys: buys.length,
            sells: sells.length,
            buy_volume_usd: Number(buyVol.toFixed(2)),
            sell_volume_usd: Number(sellVol.toFixed(2)),
            net_flow_usd: Number((buyVol - sellVol).toFixed(2)),
            imbalance_ratio: sellVol > 0 ? Number((buyVol / sellVol).toFixed(2)) : null,
            unique_traders: new Set(rows.map((t) => t?.attributes?.tx_from_address).filter(Boolean)).size,
            largest_trade_usd: Number(
              Math.max(0, ...rows.map((t) => n(t?.attributes?.volume_in_usd) || 0)).toFixed(2)
            ),
            window_from: traded[0]?.attributes?.block_timestamp ?? null,
            window_to: traded[traded.length - 1]?.attributes?.block_timestamp ?? null,
            dexes: [...new Set(rows.map((t) => t?.attributes?.pool_dex).filter(Boolean))],
          };
        },
      });
    },

    /** Spot price + 24h change, the canonical price reference. */
    tokenPrice(address) {
      return call({
        label: 'Token price + 24h change',
        endpoint: `/onchain/simple/networks/${NETWORK}/token_price/${address}`,
        params: { include_24hr_price_change: 'true' },
        ttlMs: 30000,
        summarize: (body) => {
          const attrs = body?.data?.attributes || {};
          return {
            address,
            price_usd: n(attrs.token_prices?.[address]),
            h24_change_pct: n(attrs.h24_price_change_percentage?.[address]),
          };
        },
      });
    },

    /** Hourly candles on the deepest pool: range, drawdown, volatility. */
    poolOhlcv(poolAddress, hours = 168) {
      return call({
        label: `OHLCV ${hours}h on deepest pool`,
        endpoint: `/onchain/networks/${NETWORK}/pools/${poolAddress}/ohlcv/hour`,
        params: { aggregate: 1, limit: hours, currency: 'usd', token: 'base' },
        ttlMs: 60000,
        summarize: (body) => {
          const rows = (body?.data?.attributes?.ohlcv_list || [])
            .slice()
            .sort((a, b) => a[0] - b[0]);
          if (!rows.length) return { points: 0, unavailable: true, reason: 'no candles returned' };
          const closes = rows.map((r) => n(r[4])).filter((v) => v !== null);
          const highs = rows.map((r) => n(r[2])).filter((v) => v !== null);
          const lows = rows.map((r) => n(r[3])).filter((v) => v !== null);
          const high = Math.max(...highs);
          const low = Math.min(...lows);
          const first = closes[0];
          const last = closes[closes.length - 1];
          const returns = [];
          for (let i = 1; i < closes.length; i += 1) {
            if (closes[i - 1] > 0) returns.push(closes[i] / closes[i - 1] - 1);
          }
          const mean = returns.reduce((a, b) => a + b, 0) / (returns.length || 1);
          const variance = returns.reduce((a, b) => a + (b - mean) ** 2, 0) / (returns.length || 1);
          return {
            points: rows.length,
            hours: rows.length,
            from: new Date(rows[0][0] * 1000).toISOString(),
            to: new Date(rows[rows.length - 1][0] * 1000).toISOString(),
            high_usd: high,
            low_usd: low,
            last_close_usd: last,
            period_change_pct: first > 0 ? Number(((last / first - 1) * 100).toFixed(2)) : null,
            drawdown_from_high_pct: high > 0 ? Number(((last / high - 1) * 100).toFixed(2)) : null,
            hourly_volatility_pct: Number((Math.sqrt(variance) * 100).toFixed(2)),
            range_pct: low > 0 ? Number(((high / low - 1) * 100).toFixed(2)) : null,
          };
        },
      });
    },

    /** Category peer set, for a comparable rather than an isolated number. */
    categoryMarkets(category, tokenId) {
      return call({
        label: `Category peers "${category}"`,
        endpoint: '/coins/markets',
        params: {
          vs_currency: 'usd',
          category,
          order: 'market_cap_desc',
          per_page: 20,
          page: 1,
          price_change_percentage: '24h',
        },
        ttlMs: 180000,
        summarize: (body) => {
          const rows = Array.isArray(body) ? body : [];
          const others = rows.filter((r) => r.id !== tokenId);
          const median = (arr) => {
            const v = arr.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
            if (!v.length) return null;
            const mid = Math.floor(v.length / 2);
            return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
          };
          const self = rows.find((r) => r.id === tokenId) || null;
          const rank = self ? rows.findIndex((r) => r.id === tokenId) + 1 : null;
          return {
            category,
            sample: rows.length,
            median_market_cap_usd: median(others.map((r) => n(r.market_cap))),
            median_h24_pct: median(others.map((r) => n(r.price_change_percentage_24h))),
            self_market_cap_usd: self ? n(self.market_cap) : null,
            self_rank_in_sample: rank,
            leaders: rows.slice(0, 3).map((r) => ({
              symbol: (r.symbol || '').toUpperCase(),
              market_cap_usd: n(r.market_cap),
              h24_pct: n(r.price_change_percentage_24h),
            })),
          };
        },
      });
    },

    /** Category table: name -> id, so peers can be requested by id. */
    categories() {
      return call({
        label: 'Category table',
        endpoint: '/coins/categories',
        params: { order: 'market_cap_desc' },
        ttlMs: 900000,
        summarize: (body) => {
          const rows = (Array.isArray(body) ? body : []).map((c) => ({
            id: c.id,
            name: c.name,
            market_cap_usd: n(c.market_cap),
            market_cap_change_24h_pct: n(c.market_cap_change_24h),
          }));
          return { count: rows.length, rows };
        },
      });
    },

    walletBalances(wallet) {
      return call({
        label: 'Wallet balances',
        endpoint: `/onchain/wallets/${wallet}/balances`,
        params: { networks: NETWORK },
        ttlMs: 60000,
        summarize: (body) => {
          const a = body?.data?.attributes || {};
          const rows = (a.balances || []).slice(0, 6).map((b) => ({
            symbol: b.symbol,
            name: b.name,
            address: b.address,
            value_usd: n(b.value_usd),
            balance: n(b.balance),
            price_usd: n(b.price_usd),
          }));
          const total = n(a.total_value_usd) || 0;
          return {
            wallet_address: a.wallet_address ?? wallet,
            total_value_usd: total,
            total_holdings: a.total_holdings ?? null,
            top: rows.map((r) => ({ ...r, share_pct: total > 0 ? Number(((r.value_usd / total) * 100).toFixed(2)) : null })),
          };
        },
      });
    },

    walletPnl(wallet) {
      return call({
        label: 'Wallet PnL',
        endpoint: `/onchain/wallets/${wallet}/pnl`,
        params: { networks: NETWORK },
        ttlMs: 120000,
        summarize: (body) => {
          const a = body?.data?.attributes || {};
          const stats = (a.token_stats || []).slice(0, 5).map((s) => ({
            symbol: s.symbol,
            address: s.address,
            realized_pnl_usd: n(s.realized_pnl_usd),
            unrealized_pnl_usd: n(s.unrealized_pnl_usd),
          }));
          return {
            wallet_address: a.wallet_address ?? wallet,
            total_realized_pnl_usd: n(a.total_realized_pnl_usd),
            total_unrealized_pnl_usd: n(a.total_unrealized_pnl_usd),
            total_tokens: a.total_tokens ?? null,
            top_stats: stats,
          };
        },
      });
    },
  };
}
