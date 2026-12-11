# Fix log — ai-agents (Long Tail hackathon)

Reviewed against `../reviews/01-ai-agents-review.md`. Every "after" block below is
real output from this repo on 12 Dec 2026 (Node v22.22.1), not a transcription.

Baseline: `npm test` → **10 tests, 10 pass**. After: **15 tests, 15 pass**.
Commits (oldest first): `b72fea2` `b42c1b1` `4698b3c` `0012ef8` `ccc27ec` `1fd40f3` `03d7e36` `cd2dd62` `6686ad1`.

---

## P0-1 — wallet fact audit failed whenever the wallet held the token

**Before** (`analyze.mjs:337`, path `top`):

```bash
node src/cli.mjs --token DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263 \
  --wallet 51yZyDSnec4xnUv7XLRVYcDyV4x3wUtzrDcRaYbmQU5j --no-save --json --quiet
# facts 81 / 82 ok False
# { "fact": "wallet_token_value_usd", "ok": false,
#   "reason": "mismatch: summary has [object Object],[object Object],... memo claims 17558488.0530126",
#   "source": "c11.top" }
```

**After** (find the index, store `top.<idx>.value_usd`, guard `total_value_usd > 0`):

```
# same command
facts 83 / 83 ok True
prose 37 / 37 True
{ "key": "wallet_token_value_usd", "value": 17558488.0530126, "path": "top.3.value_usd" }
{ "key": "wallet_token_share_pct", "value": 5.22, "display": "5.2%" }
verdict B 74 4/4 components
```

Unit test: `wallet that really holds the token passes the fact audit`
(asserts the path is `top.1.value_usd` and the audit is clean).

## P0-2 — prose audit failed on $25K–$100K liquidity (`$10K` hardcoded)

**Before** (probe: `buildVerdict` + `auditProse` on the flag bullet, liquidity $50K):

```json
"bullets": ["HIGH — On-chain liquidity is only $50K, below the $100K floor a $10K order needs."],
"audit": { "total": 3, "passed": 2, "failures": ["Key risks b1: \"$10K\" is not backed by any fact in the paragraph"], "ok": false }
```

**After**: `RUBRIC.referenceOrderUsd = 10_000`, registered as the rubric fact
`rubric_reference_order` and cited by the flag. Live run on POPPY
(`6SjiDj8z9BrMdUCiYAYbJ4pqGM2ofpgWpKd8fuTG1qu8`, liquidity $27.75K):

```
_HIGH — On-chain liquidity is only $27.75K, below the $100K floor a $10K order needs. [c3]_
_10 API calls (10 ok, 0 failed) · composer: deterministic · claim audit: 73/73 facts, 34/34 numeric claims traced_
EXIT=0
```

Unit test: `thin liquidity ($50K) risk prose stays grounded`.

## P0-3 — Web UI overwrote the specific error with a generic one

**Before** (`public/app.js:293`): server sent
`{"type":"error","message":"Could not resolve \"ZZZQWERTY99999\" ...","code":"UNRESOLVED"}`
but the page always replaced it with `The agent stopped before writing a memo.`

**After** (`sawError` flag), driven in a real browser against `localhost:3000`
(`/?token=ZZZZNOPE999`):

```
{'hidden': False, 'text': 'Could not resolve "ZZZZNOPE999" to a Solana token address. Try pasting the mint address.'}
```

## P0-4 — composer crash at coverage 3/4, exit 0 with fallback memo

**Before** (KABOSU `8eCS3XYpXnzGvmjDbqC9bYKjbhao4sDiuAMMrEr5chni`):

```
**Grade F — 12/100 — Severe risk** · coverage 3/4 components
_7 API calls (7 ok, 0 failed) · composer: fallback (fell back: unknown fact: score_security)_
The memo could not be composed automatically (unknown fact: score_security).
EXIT=0
```

Minimal probe before the fix: `THREW: unknown fact: score_security`.

**After** (component access guarded, fallback sets exit code 1):

```
**Grade F — 12/100 — Severe risk** · coverage 3/4 components
_5 API calls (5 ok, 0 failed) · composer: deterministic · claim audit: 45/45 facts, 16/16 numeric claims traced_
EXIT=0
```

Unit test: `composer survives a 3/4 coverage verdict instead of throwing`
(asserts `contract control n/a`). The `process.exitCode = 1` branch in
`cli.mjs` is only reachable when the composer throws; it is verified by code
inspection plus the fact that the crash that produced it is now covered by the
test, not by a live fallback run.

Bonus found while verifying this: KABOSU's name contains a hex address
(`0xBADFf0…`), which `CLAIM_RE` read as `0x` and flagged as an unbacked number
(16/18). Fixed in `0012ef8` (an `x` form needs a non-hex character after it);
the same run is now 16/16. Unit test: `a hex address is not read as a numeric claim`.

## P0-5 — garbage query `0xBAD` was graded as KABOSU

**Before**: memo titled KABOSU, Grade F 12/100, 7 API calls, exit 0.

**After**:

```bash
node src/cli.mjs --token 0xBAD --no-save --quiet; echo "EXIT=$?"
# error: Could not resolve "0xBAD" to a Solana token address: best on-chain match was KABOSU.
#        Closest matches: Kabosu / SOL, 0xBADFf0eF41D2A68F22De21EAbca8A59Aaf495cF0 / SOL. Try pasting the mint address.
# hint: paste the full Solana mint address instead of the ticker.
# EXIT=1   (no memo on stdout)
```

A ticker is accepted only when the resolved token's symbol or name matches the
query; a fuzzy hit is a candidate, never an answer. `--token BONK` still
resolves (BONK, Grade B 74, 75/75 facts).

## P1-3 — bad API key reported as NOT_INDEXED

**Before**: `CoinGecko has no on-chain record for … (API Key Missing…)` +
`hint: paste the full Solana mint address instead of the ticker.`

**After** (`COINGECKO_API_KEY=invalid node src/cli.mjs --token <mint> --no-save`):

```
error: CoinGecko rejected the request as unauthenticated (API Key Missing). Check COINGECKO_API_KEY: this agent needs a CoinGecko Pro API key.
hint: check COINGECKO_API_KEY in .env (CoinGecko Pro key, sent as x-cg-pro-api-key).
EXIT=1
```

## P1-2 — cache / in-flight dedup not used by `/api/stream`

Shared `CoingeckoClient` (throttle + TTL cache) and the same `recent`/`inflight`
bookkeeping on both endpoints. Two concurrent identical `/api/stream` requests:

```
{'b': ('result', None, '2026-12-11T19-11-53-089Z-BONK', 10),
 'a': ('result', True, '2026-12-11T19-11-53-089Z-BONK', 10)}
```

Same run id; the second request was served from the in-flight run (`cached: true`).

## P1-4 / P1-5 — deep links and watch runs are visible in the UI

After a BONK run in the browser:

```
['GeckoTerminal ↗ -> https://www.geckoterminal.com/solana/tokens/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
 'CoinGecko ↗ -> https://www.coingecko.com/en/coins/bonk']
```

After `node src/cli.mjs --watch config.json --once`, the panel reads
`/api/runs` (backed by `runs/runs.jsonl`):

```
panel shown: True
BONK B 74 first run for this token 2026-12-11 19:10
```

---

## Final smoke runs

| Run | Result |
| --- | --- |
| BONK mint (UI) | Grade B 74 · 10 calls, 0 failed · **75/75 facts, 31/31 claims** |
| BONK ticker | Grade B 74 · **75/75 facts, 31/31 claims** |
| NVDAx xStock `Xsc9qv…qEh` | Grade D 53 · 10 calls, 0 failed · **75/75 facts, 30/30 claims** |
| POPPY (thin, $27.75K) | Grade C 58 · **73/73 facts, 34/34 claims** · no prose-audit failure |
| KABOSU (coverage 3/4) | Grade F 12 · **45/45 facts, 16/16 claims** · composer deterministic |
| `--token 0xBAD` | `UNRESOLVED` + candidates, exit 1, no memo |
| `--watch config.json --once` | 1 cycle, run saved, diff written, exit 0 |

`npm test`: **15/15 pass** (was 10/10).

## Still open

- **P1-1**: `CLAIM_RE` still only matches `$`, `%` and `x` forms; plain numbers
  (`1,015,312 holders`, `74/100`, `#10`) and the LLM `summary` field are not audited.
- **P2**: duplicate `coinDetail` on ticker resolution (12 calls for BONK ticker vs 10
  for the mint), `minTradeUsd` defaults still differ between CLI help/watch (1000)
  and the rest (250), `esc()` double-escape in `app.js`, README clone URL.
- **P1-5 webhook** (`--webhook <url>` on watch) and MCP exposure were not done.

## Submission TODOs

- [ ] Replace the clone URL placeholder in README.
- [ ] Record the 3-minute demo (citation click → ledger, BONK vs NVDAx, watch diff).
- [ ] Publish the repo and verify no `.env` is in the archive.
