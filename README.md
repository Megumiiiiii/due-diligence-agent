# Due Diligence Agent

An autonomous Solana token analyst. Give it a mint address or a ticker (optionally a wallet); it runs a fixed suite of CoinGecko calls, scores the token against a transparent rubric, and writes a short memo in which **every number is pinned to the one API call that produced it**.

Built for the CoinGecko × Superteam "Long Tail" hackathon, AI Agents track.

**Showcase page:** https://megumiiiiii.github.io/due-diligence-agent/
**Demo video (61s, narrated):** https://megumiiiiii.github.io/due-diligence-agent/#demo · [file](docs/demo.mp4)

![Verdict screen](docs/screens/verdict.png)

---

## The problem

Before you buy an unknown Solana token you want four answers: *can I get out* (liquidity), *who owns it* (holder concentration), *can it be changed under me* (mint/freeze authority), and *what is it actually doing* (price, flow, peers). Today that means five tabs and a lot of guessing.

LLM-written "research" makes this worse: it produces confident numbers that nobody can check. This agent takes the opposite position — **the memo is only allowed to contain numbers that exist in a logged API response**. If a call fails, the memo says so instead of filling the gap.

## What you get

- **A verdict**: grade A–F, score /100, risk band, and four component scores (liquidity, holders, contract control, tradability).
- **A memo**: 8–10 short sections — snapshot, liquidity and market structure, holder base, contract control, price behaviour, comparables, wallet context (optional), key risks, and what would change the verdict.
- **An evidence ledger**: one row per API call with endpoint, params, HTTP status, latency, and the distilled response the claim was read from. Citations like `[c4]` in the memo resolve to those rows — and in the web UI you can click a citation to jump to it.
- **A machine-checked grounding report**: `74/74 facts verified · 31/31 numeric claims traced`. It is computed, not asserted (see [How grounding is enforced](#how-grounding-is-enforced)).

---

## Quick start

```bash
git clone https://github.com/Megumiiiiii/due-diligence-agent due-diligence-agent
cd due-diligence-agent
npm install          # no runtime dependencies, nothing to download
cp .env.example .env # then put your CoinGecko Pro key in COINGECKO_API_KEY
npm start            # http://localhost:3000
```

Requirements: Node.js 20+ (built and tested on Node 22), a CoinGecko Pro API key (`x-cg-pro-api-key`).

`.env`:

```dotenv
COINGECKO_API_KEY=your_key_here
# optional, enables the LLM composer instead of the deterministic one:
# OPENAI_API_KEY=...
# ANTHROPIC_API_KEY=...
```

The key is read once into `process.env`, sent only in a request header, and never written to a run file, a URL, or a log line. `.env` is git-ignored.

### CLI

```bash
# one shot, prints the memo and writes runs/<id>/
node src/cli.mjs --token DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263
node src/cli.mjs --token NVDAx                     # ticker resolution works too
node src/cli.mjs --token BONK --wallet <solana-wallet> --json
node src/cli.mjs --token BONK --no-save --json | jq '.audit'
```

### Watch mode (the agent runs itself)

```bash
cp config.example.json config.json   # edit tokens + interval
node src/cli.mjs --watch config.json
node src/cli.mjs --watch config.json --once          # single cycle, good for cron
node src/cli.mjs --watch config.json --cycles 2 --interval 0.2
```

Every cycle writes `runs/<timestamp>-<symbol>/{memo.md,report.json,evidence.json}`, appends one line per token to `runs/runs.jsonl`, and writes `runs/diffs/<run>.md` with what changed since the previous run of that token (price, liquidity, holders, top-10 share, grade, flags added/cleared).

---

## How the agent works

```
input (mint | ticker) ─┬─ resolve ─→ /search, /coins/{id}
                       │
        fixed tool plan ├─ identity ─→ /onchain/.../info        (GT score, authorities, holders)
                       ├─ holders  ─→ /onchain/.../top_holders
                       ├─ market   ─→ /onchain/.../tokens/{addr}?include=top_pools
                       ├─ pools    ─→ /onchain/networks/solana/pools/multi/{ids}
                       ├─ price    ─→ /onchain/simple/.../token_price
                       ├─ flow     ─→ /onchain/.../trades
                       ├─ history  ─→ /onchain/.../pools/{pool}/ohlcv/hour
                       ├─ metadata ─→ /coins/{id}, /coins/categories, /coins/markets?category=
                       └─ wallet   ─→ /onchain/wallets/{addr}/balances, /pnl      (optional)
                       ↓
              fact table (value + call id + JSON path)
                       ↓
        rubric ─→ score, grade, flags        deterministic, no model
                       ↓
        composer ─→ memo paragraphs (each with the call ids it used)
                       ↓
        audit ─→ re-read every cited call, re-parse every $/% claim
```

The plan is fixed, not model-driven, so two runs on the same data produce the same memo. The only optional model step is prose rewriting, and it cannot introduce a number (see below).

---

## How CoinGecko API is used

Base URL `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`. All calls are logged to the evidence ledger before anything is written.

| Endpoint | What the agent takes | Why it matters |
| --- | --- | --- |
| `GET /search?query=` | best coin match by symbol, market-cap rank | turns a ticker into a coin id |
| `GET /coins/{id}` | categories, official links, `platforms.solana` | ticker → Solana mint; category for peers |
| `GET /coins/categories` | category name → category id | `/coins/markets` needs the id, not the name |
| `GET /coins/markets?category=&order=market_cap_desc` | 20 largest peers: market cap, 24h change | median peer market cap and median 24h move |
| `GET /onchain/networks/solana/tokens/{address}/info` | GT score + sub-scores, mint/freeze authority, holder count and top-10/11-20/21-40 distribution, socials | the security and holder sections |
| `GET /onchain/networks/solana/tokens/{address}/top_holders` | rank, address, label, % and USD value per holder | catches a single dominant wallet |
| `GET /onchain/networks/solana/tokens/{address}?include=top_pools` | price, market cap, FDV, 24h volume, total reserve, pool ids | market structure and the list of pools to inspect |
| `GET /onchain/networks/solana/pools/multi/{ids}` | reserve, 24h volume, 24h buys/sells, dex per pool | venue concentration, e.g. 74% of liquidity in one pool |
| `GET /onchain/networks/solana/tokens/{address}/trades?trade_volume_in_usd_greater_than=` | last ≤300 trades above a USD floor: kind, volume, wallet | real buy/sell pressure, not a proxy |
| `GET /onchain/simple/networks/solana/token_price/{address}?include_24hr_price_change=true` | spot price and 24h change | the price referenced in the memo |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/hour?aggregate=1&limit=168` | 7 days of hourly candles | range, drawdown from high, hourly volatility |
| `GET /onchain/wallets/{address}/balances?networks=solana` | total value, top holdings, exposure to this token | wallet context (optional) |
| `GET /onchain/wallets/{address}/pnl?networks=solana` | realized / unrealized PnL | wallet context (optional) |

One run is 10–14 calls, 3–9 seconds. The client throttles to one request every 140 ms (≈430 RPM, under the 500 RPM limit), retries 429/5xx with `Retry-After` backoff, and caches responses for 30–900 s depending on how fast the data moves.

## How Solana is used

The product is Solana-native, not chain-agnostic with a Solana label:

- **The mint address is the primary key.** Every on-chain call is `/onchain/networks/solana/tokens/{mint}`. Tickers are only a convenience; the memo always prints the resolved mint.
- **SPL authority model drives the security score.** `mint_authority` and `freeze_authority` are read from the token info endpoint. When authority is live the agent flags it — and distinguishes an anonymous memecoin (high severity) from an issued tokenized asset such as NVDAx, where mint authority is the issuer's issuance control (medium severity, with the reason stated).
- **Holder accounts, not "holders" as an abstraction.** Top-10 concentration comes from the actual holder accounts, with the largest single address and its USD value.
- **Liquidity is measured in Solana venues.** Pools are resolved to Raydium / Meteora / Orca and compared, so "one venue holds most of the exit route" is a visible fact rather than a guess.
- **Wallets are read-only.** `balances` and `pnl` answer "what does this wallet hold and how has it done"; the agent never asks for a signature, never connects a wallet, and never sends a transaction.
- Every token gets a GeckoTerminal deep link (and a CoinGecko link when a coin id is known), rendered on the verdict card so a reader can continue on-chain; the wallet's token accounts are the same ones any Solana explorer shows.

---

## The rubric (ours, published)

Weights: liquidity 0.30, holder concentration 0.25, contract control 0.30, tradability 0.15. Each component is 0–100; the score is the weighted mean over the components that could be computed. Grades: A ≥ 85, B ≥ 70, C ≥ 55, D ≥ 40, F < 40.

| Component | Rule |
| --- | --- |
| Liquidity | log scale between $10K (0) and $10M (100) of measured on-chain liquidity |
| Holder concentration | top-10 share: ≤15% → 100, ≤25% → 85, ≤40% → 65, ≤60% → 40, ≤80% → 20, else 5 |
| Contract control | 100 minus 35 for live mint authority, 25 for live freeze authority, 15 (and 10 more) for a GT score under 40 (under 20) |
| Tradability | base 60, +25 for daily turnover of 2–50% of liquidity, penalties for >20% daily move, one-sided flow (>4x either way), hourly volatility > 3% |

Flags (severity, not score): liquidity under $100K (high) or $25K (critical), top-10 over 35% (medium) or 60% (high), single holder over 15%, live authorities (high for memecoins, medium for issued assets), one pool over 85% of liquidity, turnover under 1%, |24h| over 20%, no website and no X account, GT score under 40. The thin-liquidity flag quotes the $10K reference order size as a rubric fact (`rubric_reference_order`), so the number is cited like any other.

These thresholds are constants in [`src/lib/verdict.mjs`](src/lib/verdict.mjs) and are surfaced in the memo as "rubric" facts, so they are never mistaken for API data.

## How grounding is enforced

Three layers, all in code:

1. **Facts are the only numbers allowed into prose.** A fact is `{value, display, callId, jsonPath}` — a value copied from one call summary. The composer builds sentences from facts; it has no other source of numbers.
2. **Fact audit.** Before the report is written, every fact is re-read from its call summary at its JSON path and compared to the value in the memo (0.5% tolerance for float noise). A fact whose call failed, whose path is missing, or whose value drifted is reported as a failure, not hidden. Derived facts (sums, ratios, scores) carry a `verify()` closure that recomputes them.
3. **Prose audit.** Every currency, percentage and multiple token in the memo is parsed and matched against the facts cited by that paragraph (including display rounding, e.g. `0.9%` vs `0.8849`). A hand-typed number with no fact behind it fails the audit.

The web UI and `report.json` show both audits. `npm test` proves the machinery fails closed: a tampered fact, a missing path, a bad recomputation, an uncited paragraph, and an invented percentage are all rejected by tests.

**Optional LLM composer.** If `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` is set, the model rewrites the fact table into prose (plain `fetch`, no SDK). Its draft is accepted only if every paragraph cites existing call ids *and* every numeric token appears in the cited facts. Otherwise the run falls back to the deterministic memo and records the rejection reason in `composer.fallback` — visible in the UI footer and the report. No key, no problem: the deterministic path is the default.

### What the audit does and does not prove

It proves the memo's numbers match the responses the agent received. It does not prove CoinGecko's data is correct, and it does not prove the rubric is right — the rubric is our opinion, published above so it can be argued with. Holder distribution is a periodic GeckoTerminal snapshot, trade pressure is a capped recent sample, and the score is not a CoinGecko field.

---

## Reliability

- **Rate limits**: request throttle + TTL cache shared by every request in the server, plus in-flight de-duplication on both `/api/analyze` and `/api/stream` (two judges clicking at once trigger one run).
- **Failures are recorded, not smoothed over**: a failed call is a red row in the ledger, its facts are absent, the memo omits those sentences, and coverage drops (e.g. `3/4 components`). A missing component prints `n/a` instead of aborting the memo.
- **Partial data is labelled**: a token with no CoinGecko metadata skips the peer comparison and says so.
- **Honest empty states**: an unindexed mint or a bad API key returns a specific error (`NOT_INDEXED`, `AUTH_ERROR`) with a hint, not a fabricated memo. A ticker is only accepted when the resolved token's symbol or name matches the query; a fuzzy search hit is listed as a candidate (`UNRESOLVED`) and never graded.
- **Exit codes**: `0` for a complete run, `1` for a hard error *and* for a degraded run where the composer fell back (the memo says so). `--watch`/cron can tell the difference.
- **Reproducible**: same inputs → same plan → same numbers; `evidence.json` contains the distilled response for every call.

---

## Project layout

```
src/
  cli.mjs              --token / --watch entry point
  server.mjs           zero-dependency HTTP server + NDJSON progress stream
  lib/
    cg.mjs             CoinGecko client: throttle, retry, TTL cache
    ledger.mjs         call ledger (c1, c2, ...) + evidence.json writer
    tools.mjs          the deterministic tool suite (one function per endpoint)
    analyze.mjs        orchestrator: resolve → tools → facts → verdict → memo → audit
    verdict.mjs        rubric, scoring, risk flags
    compose.mjs        deterministic composer, prose audit, optional LLM composer + validator
    facts.mjs          fact table and fact audit
    report.mjs         markdown rendering
    watch.mjs          scheduler, per-run persistence, change diff
    env.mjs            .env loader, no dependency
public/                single-page UI (vanilla JS, no build step)
test/                  grounding tests (node --test, no network)
config.example.json    watch-mode config
```

---

## Demo script (3 minutes)

| Time | Beat |
| --- | --- |
| 0:00 | Problem: four questions before buying an obscure Solana token, and why LLM research is untrustworthy. One sentence on the fix: numbers must trace to a call. |
| 0:20 | Paste the BONK mint, hit **Run the agent**. Point at the steps streaming in (`c1`…`c10`) — this is a fixed plan, not a chat. |
| 0:45 | Verdict card: grade B / 74, four components, the binding risk. Then scroll the memo and click a `[c4]` citation — it jumps to that call's row in the ledger and expands the distilled response. |
| 1:15 | Switch to NVDAx (xStock). Contrast: 65% top-10 concentration and live mint authority — but the flag reads as *issuer control*, not a rug, because the token is an issued asset. That nuance is the rubric working. |
| 1:45 | Add the wallet, rerun: wallet value, largest position, exposure to the token, realized/unrealized PnL. |
| 2:05 | Terminal: `--watch` two cycles. Show the per-run memo, the diff line (`price +0.03%`, `new flags: …`), and `runs/` on disk. This is the agent running itself. |
| 2:35 | Close on the grounding line: `74/74 facts verified · 31/31 claims traced`, `npm test` rejecting a fabricated number, and the note that the composer can be an LLM but the audit still gates it. |

**60-second judge check:** `npm install && npm start`, paste a mint, click a citation, open `runs/<id>/evidence.json`.

---

## Limitations

- Scores and flags are this project's rubric, not CoinGecko fields, and not investment advice.
- Holder distribution is a periodic snapshot; trades are a capped recent sample above a USD floor.
- Some Solana tokens are not indexed by GeckoTerminal; those return `NOT_INDEXED` rather than a partial guess.
- Market cap can exceed FDV for issued assets when supply accounting differs upstream; the agent reports both as returned.
- Wallet PnL depends on GeckoTerminal's indexing of that wallet; wallets with no indexed history show zeros.
- The LLM composer is optional and never enabled by default; when enabled, its output is still gated by the same audit.

## Attribution

Data provided by [CoinGecko](https://www.coingecko.com/en/api). On-chain data provided by [GeckoTerminal](https://www.geckoterminal.com/solana). Attribution is repeated in the UI footer, in every generated memo, and in `report.json`.
