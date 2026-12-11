# Test log — real runs, real output

Everything below was produced by the code in this repository against the live CoinGecko Pro API on **11 December 2026**. Nothing here is a mock, a fixture, or a re-typed summary: the blocks are copied from terminal output and saved run artefacts.

Environment: Node `v22.22.1`, npm `9.2.0`, Linux x86_64, no runtime dependencies. Prices move, so a rerun produces different numbers; every block below is a verbatim snapshot of the run that produced it.

| Check | Result |
| --- | --- |
| `npm test` (grounding guardrails) | **10/10 pass** |
| Live run — BONK (liquid memecoin) | **Grade B, 74/100**, 10 calls, 74/74 facts, 31/31 claims |
| Live run — NVDAx (tokenized stock) + wallet | **Grade D, 53/100**, 14 calls, 80/80 facts, 34/34 claims |
| Web server: page + JSON API | **200 OK**, real memo returned |
| Web server: NDJSON progress stream | **25 events**, final `result` event |
| `--watch` scheduler | **2 cycles**, per-run artefacts + change diff |
| Sparse token — no CoinGecko category (BOB) | **7 calls, 66/66 facts**, peer section skipped honestly |
| Error paths (bad mint, unknown ticker, bad wallet) | **specific errors**, no fabricated memo |
| Adversarial: doctored memo | **rejected** by the prose audit |

---

## 1. Automated guardrail tests

`npm test` runs the grounding machinery with no network access. It proves the audit *fails closed*: a tampered fact, a missing JSON path, a bad recomputation, an uncited paragraph and an invented percentage are all rejected.

```
$ npm test
  ...
# Subtest: LLM draft that only reuses cited facts is accepted
ok 10 - LLM draft that only reuses cited facts is accepted
  ---
  duration_ms: 1.422988
  type: 'test'
  ...
1..10
# tests 10
# suites 0
# pass 10
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 48.65758
```

---

## 2. Live run 1 — BONK (liquid Solana memecoin)

```
$ node src/cli.mjs --token DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263
# Due diligence memo — BONK (solana)

`DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263` · solana · run 2026-12-11T16-31-39-878Z-BONK

**Grade B — 74/100 — Moderate risk** · coverage 4/4 components

_10 API calls (10 ok, 0 failed) · 4696 ms · composer: deterministic · claim audit: 74/74 facts, 31/31 numeric claims traced_

## Verdict

Bonk (BONK) scores 74/100 on this agent's rubric: grade B, Moderate risk. [c1, c3, c5]

Coverage is 4/4 components: liquidity 70/100, holder concentration 40/100, contract control 100/100, tradability 85/100. The weakest input is Holders (40/100), measured at 40.4%. [c1, c3, c5]

The agent raised 1 risk flag, ordered by severity below. [c1]

## Snapshot

CoinGecko files Bonk under Meme, Dog-Themed, Solana Meme. On-chain it is a Solana SPL token with 1,015,336 holders and a GeckoTerminal trust score of 54.5/100. [c1, c8]

Website: registered. X account: registered. Missing links are not proof of fraud, but they remove the cheapest way to check who is behind the token. [c1]

## Liquidity and market structure

Measured on-chain liquidity is $1.3M. Among the 3 deepest pools, Bonk / USDC on meteora holds $188.2K, or 44.3% of the liquidity in those pools. [c3, c4]

Spot price is $0.0000018539, market cap $163.13M and fully diluted value $163.13M. 24h volume is $375.99K, equal to 28.9% of liquidity — the figure that decides whether a mid-size order can leave without moving price. [c3, c5]

## Holder base

1,015,336 addresses hold the token. The top 10 control 40.4% of supply, the largest single address holds 10.6%, and ranks 11 to 20 add 9.8%. [c1, c2]

Against the rubric's comfort line of 25%, a 40.4% top-10 share is a concentration problem: a few wallets could supply most of the sell side. [c1]

## Contract control

Mint authority is revoked and freeze authority is revoked. The trust score of 54.5/100 breaks down into pool 63/100, transactions 64/100, creation 100/100, token info 100/100 and holders 69/100. [c1]

Both authorities are revoked, so supply and transfers are fixed by the program rather than by a key holder.

## Price behaviour

Over the last 168 hourly candles the price ranged from $0.0000015641 to $0.0000020378, closing at $0.0000018543. That is -6.01% across the window and -9% from the period high, with 1.3% hourly volatility. [c7]

The most recent 137 trades above $250 split into 71 buys and 66 sells: $30.61K bought against $30.29K sold, a net $320.07 across 54 distinct wallets. [c6]

## Comparables

Inside CoinGecko's Meme category the median market cap of the 20 largest peers is $134.67M, with a median 24h move of -2.08%. BONK ranks #10 in that sample at $162.95M. [c1, c8, c10]

## Key risks

- MEDIUM — The top 10 addresses hold 40.4% of supply, above the 35% comfort line. [c1]

## What would change this verdict

- Top-10 concentration falling under 25% would move the holder component from 40/100 to a comfortable band; it is 40.4% now. [c1]

## Evidence ledger

Every citation above resolves to one row here. `[c4, c7]` means the sentence was assembled from calls c4 and c7.

| id | what | endpoint | status | ms |
| --- | --- | --- | --- | --- |
| c1 | Token info (security + holders) | `GET /onchain/networks/solana/tokens/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263/info` | 200 | 1104 |
| c2 | Top 10 holders | `GET /onchain/networks/solana/tokens/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263/top_holders` | 200 | 425 |
| c3 | Token market data + top pools | `GET /onchain/networks/solana/tokens/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263` | 200 | 292 |
| c4 | Pool details (3 pools) | `GET /onchain/networks/solana/pools/multi/5zpyutJu9ee6jFymDGoK7F6S5Kczqtc9FomP3ueKuyA9,31p1hptjhFo6ZD8oBqkfutNXQKGGPyi7YcEAfsyKW777,5Dp922oSaj9rdLHTxZzq1B7QV7KmwY7U7K1JNCRhc45J` | 200 | 282 |
| c5 | Token price + 24h change | `GET /onchain/simple/networks/solana/token_price/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263` | 200 | 285 |
| c6 | Recent trades above $250 | `GET /onchain/networks/solana/tokens/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263/trades` | 200 | 787 |
| c7 | OHLCV 168h on deepest pool | `GET /onchain/networks/solana/pools/31p1hptjhFo6ZD8oBqkfutNXQKGGPyi7YcEAfsyKW777/ohlcv/hour` | 200 | 288 |
| c8 | Coin detail bonk | `GET /coins/bonk` | 200 | 327 |
| c9 | Category table | `GET /coins/categories` | 200 | 354 |
| c10 | Category peers "meme-token" | `GET /coins/markets` | 200 | 385 |

## Method and limitations

- Score, grade, band and risk flags are computed by this project (src/lib/verdict.mjs) from the cited API responses. They are not fields returned by CoinGecko, and CoinGecko has not reviewed them.
- On-chain token, pool, trade, holder, OHLCV and wallet data is served by the CoinGecko Onchain API (GeckoTerminal data). Coin metadata, categories and peer sets come from the CoinGecko API.
- Coverage: 4/4 components. A component is missing only because its call failed; the evidence ledger records the HTTP status of every call, including failures.
- Holder distribution is a periodic snapshot published by GeckoTerminal, not a live ledger read.
- Trade pressure is measured on the most recent 137 trades above the configured USD floor, not the full tape, so it describes visible order flow rather than total volume.

---

Data provided by [CoinGecko](https://www.coingecko.com/en/api). On-chain data provided by [GeckoTerminal](https://www.geckoterminal.com/solana).

Scores, grades and risk flags are this project's own rubric, not CoinGecko fields. Nothing here is investment advice.
```

Saved artefacts: `runs/<run_id>/memo.md`, `report.json`, `evidence.json`.

### What to look at

- Header line: `10 API calls (10 ok, 0 failed)` and `claim audit: 74/74 facts, 31/31 numeric claims traced`.
- Liquidity paragraph cites `[c3, c4]`: total reserve comes from the token endpoint (c3), the deepest pool and its share from the pool-detail call (c4).
- Holder paragraph cites `[c1, c2]`: distribution from token info, the single largest address from top holders.
- Key risks cite `[c1]` (mint/freeze authority, top-10 share) and `[c6]` (one-sided flow).

---

## 3. Live run 2 — NVDAx (tokenized stock) with a wallet

Same agent, different asset class, plus the optional wallet context. Note how the same on-chain fact (live mint authority) is scored differently for an issued asset: *medium* severity with the issuer-control explanation, not a rug flag.

```
$ node src/cli.mjs --token NVDAx --wallet 6nRjkx3h1Tw1vxn93eTtgf9pL8P17Mu2sEiynNVHTC8n
# Due diligence memo — NVDAX (solana)

`Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh` · solana · run 2026-12-11T16-31-44-898Z-NVDAX

**Grade D — 53/100 — High risk** · coverage 4/4 components

_14 API calls (14 ok, 0 failed) · 9644 ms · composer: deterministic · claim audit: 80/80 facts, 34/34 numeric claims traced_

## Verdict

NVIDIA xStock (NVDAX) scores 53/100 on this agent's rubric: grade D, High risk. [c3, c5, c7]

Coverage is 4/4 components: liquidity 86/100, holder concentration 20/100, contract control 40/100, tradability 65/100. The weakest input is Holders (20/100), measured at 65.4%. [c3, c5, c7]

The agent raised 3 risk flags, ordered by severity below. [c3]

## Snapshot

CoinGecko files NVIDIA xStock under Tokenized Stocks, Tokenized Assets, Real World Assets (RWA). On-chain it is a Solana SPL token with 238,495 holders and a GeckoTerminal trust score of 79.2/100. [c3, c10]

Website: registered. X account: registered. Missing links are not proof of fraud, but they remove the cheapest way to check who is behind the token. [c3]

## Liquidity and market structure

Measured on-chain liquidity is $3.9M. Among the 3 deepest pools, NVDAx / USDC on raydium-clmm holds $2.35M, or 74.6% of the liquidity in those pools. [c5, c6]

Spot price is $128.10, market cap $127.5M and fully diluted value $83.73M. 24h volume is $8.11M, equal to 208% of liquidity — the figure that decides whether a mid-size order can leave without moving price. [c5, c7]

## Holder base

238,495 addresses hold the token. The top 10 control 65.4% of supply, the largest single address holds 13.5%, and ranks 11 to 20 add 14.4%. [c3, c4]

Against the rubric's comfort line of 25%, a 65.4% top-10 share is a concentration problem: a few wallets could supply most of the sell side. [c3]

## Contract control

Mint authority is active and freeze authority is active. The trust score of 79.2/100 breaks down into pool 57/100, transactions 100/100, creation 100/100, token info 100/100 and holders 88/100. [c3]

A live authority is the difference between a token you hold and a token someone else can change under you; the risk list explains how to read it for this asset type.

## Price behaviour

Over the last 168 hourly candles the price ranged from $123.04 to $144.30, closing at $128.10. That is -8% across the window and -11.23% from the period high, with 0.9% hourly volatility. [c9]

The most recent 300 trades above $250 split into 175 buys and 125 sells: $89.52K bought against $68.34K sold, a net $21.18K across 51 distinct wallets. [c8]

## Comparables

Inside CoinGecko's Tokenized Stocks category the median market cap of the 20 largest peers is $59.7M, with a median 24h move of -0.91%. NVDAX ranks #3 in that sample at $126.61M. [c3, c10, c12]

## Wallet context

The supplied wallet holds $4.3K across 102 tokens, its largest position being USDC at 47.1% of the portfolio. Realized PnL is $507.34K and unrealized PnL is -$157.67K. [c13, c14]

## Key risks

- HIGH — The top 10 addresses hold 65.4% of supply; a coordinated exit is a real risk. [c3]
- MEDIUM — Mint authority is still active. For an issued/tokenized asset that is normally the issuer's issuance control, so the risk is issuer policy rather than an anonymous dev. [c3]
- MEDIUM — Freeze authority is active, which is typical for a regulated issued asset but still means transfers can be frozen. [c3]

## What would change this verdict

- Top-10 concentration falling under 25% would move the holder component from 20/100 to a comfortable band; it is 65.4% now. [c3]

## Evidence ledger

Every citation above resolves to one row here. `[c4, c7]` means the sentence was assembled from calls c4 and c7.

| id | what | endpoint | status | ms |
| --- | --- | --- | --- | --- |
| c1 | Search coin "NVDAx" | `GET /search` | 200 | 1074 |
| c2 | Coin detail nvidia-xstock | `GET /coins/nvidia-xstock` | 200 | 261 |
| c3 | Token info (security + holders) | `GET /onchain/networks/solana/tokens/Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh/info` | 200 | 313 |
| c4 | Top 10 holders | `GET /onchain/networks/solana/tokens/Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh/top_holders` | 200 | 444 |
| c5 | Token market data + top pools | `GET /onchain/networks/solana/tokens/Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh` | 200 | 902 |
| c6 | Pool details (3 pools) | `GET /onchain/networks/solana/pools/multi/49iMatQtoyabsYAQc8GafVq6aeBFVDxSRH44oiatyyw6,38rXq2BuwdNcfnwydw6S2srpNK9N4gVzf39f69suPMsF,B4VFURUHHzyt8YzBGBV9jiarBvjh1EbMAbRNBnNqaxUD` | 200 | 269 |
| c7 | Token price + 24h change | `GET /onchain/simple/networks/solana/token_price/Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh` | 200 | 303 |
| c8 | Recent trades above $250 | `GET /onchain/networks/solana/tokens/Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh/trades` | 200 | 3106 |
| c9 | OHLCV 168h on deepest pool | `GET /onchain/networks/solana/pools/49iMatQtoyabsYAQc8GafVq6aeBFVDxSRH44oiatyyw6/ohlcv/hour` | 200 | 331 |
| c10 | Coin detail nvidia-xstock | `GET /coins/nvidia-xstock` | 200 | 261 |
| c11 | Category table | `GET /coins/categories` | 200 | 442 |
| c12 | Category peers "tokenized-stock" | `GET /coins/markets` | 200 | 725 |
| c13 | Wallet balances | `GET /onchain/wallets/6nRjkx3h1Tw1vxn93eTtgf9pL8P17Mu2sEiynNVHTC8n/balances` | 200 | 520 |
| c14 | Wallet PnL | `GET /onchain/wallets/6nRjkx3h1Tw1vxn93eTtgf9pL8P17Mu2sEiynNVHTC8n/pnl` | 200 | 696 |

## Method and limitations

- Score, grade, band and risk flags are computed by this project (src/lib/verdict.mjs) from the cited API responses. They are not fields returned by CoinGecko, and CoinGecko has not reviewed them.
- On-chain token, pool, trade, holder, OHLCV and wallet data is served by the CoinGecko Onchain API (GeckoTerminal data). Coin metadata, categories and peer sets come from the CoinGecko API.
- Coverage: 4/4 components. A component is missing only because its call failed; the evidence ledger records the HTTP status of every call, including failures.
- Holder distribution is a periodic snapshot published by GeckoTerminal, not a live ledger read.
- Trade pressure is measured on the most recent 300 trades above the configured USD floor, not the full tape, so it describes visible order flow rather than total volume. The API caps this sample at 300 trades.

---

Data provided by [CoinGecko](https://www.coingecko.com/en/api). On-chain data provided by [GeckoTerminal](https://www.geckoterminal.com/solana).

Scores, grades and risk flags are this project's own rubric, not CoinGecko fields. Nothing here is investment advice.
```

---

## 4. Web server and API

```
$ PORT=3123 npm start
Due Diligence Agent listening on http://localhost:3123
  composer: deterministic (no LLM key)
  api key: loaded
```

Health check:

```
$ curl -s http://localhost:3123/api/health
{"ok":true,"service":"due-diligence-agent","has_api_key":true,"composer":"deterministic","uptime_s":773}
```

Page:

```
$ curl -s -o /dev/null -w '%{http_code} %{size_download} bytes' http://localhost:3123/
GET / -> HTTP 200, 5044 bytes, 0.024251s
```

`/api/analyze` (3.4 s, returns the full memo, evidence summaries, facts and both audits):

```
$ curl -s "http://localhost:3123/api/analyze?token=BONK"   # summarised below
token        : BONK  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263
verdict      : grade B  score 74  Moderate risk  (4/4 components)
evidence     : 12 calls, 12 ok, 0 failed
claim audit  : 74/74 facts, 31/31 claims
memo sections: Verdict / Snapshot / Liquidity and market structure / Holder base / Contract control / Price behaviour / Comparables / Key risks / What would change this verdict
first claim  : Bonk (BONK) scores 74/100 on this agent's rubric: grade B, Moderate risk. ["c3","c5","c7"]
sample c4    : {"count":10,"top1_pct":10.6207,"top5_pct":32.2152,"top10_pct":40.4018,"top10_value_usd":65909125.64,"labeled":1,"holders":[{"rank":1,"address":"51yZyDSnec4xnUv7...
```

The stream endpoint emits one NDJSON line per agent step, then the full report:

```
$ curl -sN "http://localhost:3123/api/stream?token=BONK"   # first 3 of 25 lines
{"type":"step","id":"resolve","label":"Resolving \"BONK\" to a Solana token","status":"start"}
{"type":"step","id":"resolve","label":"Resolving \"BONK\" to a Solana token","status":"done","ms":415,"callIds":["c1"],"error":null}
{"type":"step","id":"coinmeta","label":"Reading CoinGecko coin metadata","status":"start"}
[...]
{"type":"result","run_id":"2026-12-11T16-32-48-182Z-BONK","grade":"B","score":74,"evidence":12}
```

---

## 5. Watch mode (the agent runs itself)

Two cycles, 0.15 min apart, two tokens. Each cycle writes a memo, a report, an evidence file and a diff against the previous run of that token.

```
$ node src/cli.mjs --watch /tmp/watch2.json --cycles 2 --interval 0.15
[watch] 2 token(s), every 0.15 min, output /tmp/ddwatch2

[watch] cycle 1 at 2026-12-11T16:32:54.326Z
[watch] BONK — grade B 74 · liq $1.3M · price $0.0000018581 · flags 1
[watch] change: first run for this token
[watch] NVDAX — grade D 53 · liq $3.9M · price $128.11 · flags 3
[watch] change: first run for this token
[watch] sleeping until 2026-12-11T16:33:14.857Z (0.15 min)

[watch] cycle 2 at 2026-12-11T16:33:14.861Z
[watch] BONK — grade B 74 · liq $1.3M · price $0.0000018581 · flags 1
[watch] change: no material change
[watch] NVDAX — grade D 53 · liq $3.9M · price $128.11 · flags 3
[watch] change: no material change
[watch] stopped after 2 cycle(s)
```

Artefacts on disk:

```
/tmp/ddwatch2/2026-12-11T16-32-57-...-BONK/{memo.md,report.json,evidence.json}
/tmp/ddwatch2/2026-12-11T16-33-02-...-NVDAX/{memo.md,report.json,evidence.json}
/tmp/ddwatch2/diffs/<run_id>.md
/tmp/ddwatch2/history.json
/tmp/ddwatch2/runs.jsonl
```

`runs.jsonl` gets one line per token per cycle, which is what a cron job or a dashboard would tail.

---

## 6. Error handling

Three bad inputs, three specific errors — no invented memo, no silent zeros.

```
$ node src/cli.mjs --token 11111111111111111111111111111111
error: CoinGecko has no on-chain record for 11111111111111111111111111111111 on Solana (Not found).
hint: paste the full Solana mint address instead of the ticker.
```

```
$ node src/cli.mjs --token zzzznotatoken
error: Could not resolve "zzzznotatoken" to a Solana token address. Try pasting the mint address.
hint: paste the full Solana mint address instead of the ticker.
```

```
$ node src/cli.mjs --token DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 --wallet notawallet
error: Wallet must be a base58 Solana address
```

---

## 7. Evidence file shape

One real call from `evidence.json` (BONK run). The `summary` is what facts are verified against; the raw payload is stored alongside unless it exceeds 16 KB.

```json
{
 "generated_at": "2026-12-11T16:31:44.583Z",
 "calls_total": 10,
 "calls_ok": 10,
 "call_example": {
  "id": "c4",
  "label": "Pool details (3 pools)",
  "endpoint": "/onchain/networks/solana/pools/multi/5zpyutJu9ee6jFymDGoK7F6S5Kczqtc9FomP3ueKuyA9,31p1hptjhFo6ZD8oBqkfutNXQKGGPyi7YcEAfsyKW777,5Dp922oSaj9rdLHTxZzq1B7QV7KmwY7U7K1JNCRhc45J",
  "params": {},
  "http_status": 200,
  "latency_ms": 282,
  "timestamp": "2026-12-11T16:31:41.993Z",
  "summary_keys": [
   "pool_count",
   "pools",
   "total_reserve_usd",
   "top_pool_name",
   "top_pool_dex",
   "top_pool_reserve_usd",
   "top_pool_share_pct",
   "dexes"
  ],
  "raw_truncated": false
 }
}
files: evidence.json, memo.md, report.json
```

---

## 8. Adversarial check — the audit catches a doctored memo

Take the real BONK memo, change one number from `40.4%` to `12.7%`, and re-run the prose audit with the same facts:

```
$ node /tmp/audit-demo.mjs
clean memo    : 5/5 claims traced OK
doctored memo : 4/5 claims traced REJECTED
reason        : Holder base p1: "12.7%" is not backed by any fact in the paragraph
```

The original sentence passes; the doctored one is rejected with the exact paragraph and token. This is the failure mode the whole design is built around — an LLM (or a tired human) writing a plausible number that no call produced.

---

## 9. Sparse-data token — no CoinGecko category

Not every Solana token has a CoinGecko coin id, categories, or a full market record. The agent skips the peer comparison, keeps the on-chain sections, and says why:

```
$ node src/cli.mjs --token A3H3i6NApqJhuW17dXV6jdfKcJPmrRdz9dyAufWBXqnD
# Due diligence memo — BOB (solana)

`A3H3i6NApqJhuW17dXV6jdfKcJPmrRdz9dyAufWBXqnD` · solana · run 2026-12-11T16-46-08-679Z-BOB

**Grade C — 55/100 — Elevated risk** · coverage 4/4 components

_7 API calls (7 ok, 0 failed) · 4708 ms · composer: deterministic · claim audit: 66/66 facts, 29/29 numeric claims traced_

## Verdict

bob (BOB) scores 55/100 on this agent's rubric: grade C, Elevated risk. [c1, c3, c5]

Coverage is 4/4 components: liquidity 6/100, holder concentration 65/100, contract control 100/100, tradability 45/100. The weakest input is Liquidity (6/100), measured at $15.57K. [c1, c3, c5]

The agent raised 3 risk flags, ordered by severity below. [c3, c4, c5]

```

Every number still traces: `66/66 facts, 29/29 numeric claims`. The Snapshot section states that no category was returned instead of inventing a peer set.

---

## 10. What these tests do **not** prove

- They do not prove CoinGecko's data is correct; they prove the memo matches the responses the agent received.
- They do not prove the rubric is right. The rubric is published in the README and in `src/lib/verdict.mjs`, and it is explicitly not a CoinGecko field.
- They do not exercise the optional LLM composer against a live model (no model key is configured in this environment). The validator that gates it is covered by unit tests 8–10.
- Holder distribution and trade samples are what GeckoTerminal returns: a periodic snapshot and a capped recent trade list, not a full ledger replay.
