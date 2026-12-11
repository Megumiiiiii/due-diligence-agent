// Watch mode: the agent runs on its own schedule, writes one report per run,
// and reports what changed since the previous run for the same token.
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { analyze, saveRun } from './analyze.mjs';
import { pct, usd } from './format.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function loadConfig(configPath) {
  if (!existsSync(configPath)) throw new Error(`Config file not found: ${configPath}`);
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  if (!Array.isArray(config.tokens) || !config.tokens.length) {
    throw new Error('config.tokens must be a non-empty array of addresses or tickers');
  }
  return {
    intervalMinutes: Number(config.interval_minutes ?? 10),
    tokens: config.tokens,
    wallet: config.wallet || null,
    outputDir: config.output_dir || 'runs',
    minTradeUsd: Number(config.min_trade_usd ?? 1000),
    ohlcvHours: Number(config.ohlcv_hours ?? 168),
  };
}

function loadHistory(outputDir) {
  const file = path.join(outputDir, 'history.json');
  if (!existsSync(file)) return { file, entries: {} };
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return { file, entries: parsed.entries || {} };
  } catch {
    return { file, entries: {} };
  }
}

function snapshot(report) {
  const fact = (key) => report.facts.find((f) => f.key === key)?.value ?? null;
  return {
    at: report.started_at,
    run_id: report.run_id,
    address: report.token.address,
    symbol: report.token.symbol,
    score: report.verdict.score,
    grade: report.verdict.grade,
    band: report.verdict.band,
    price_usd: fact('price_usd'),
    liquidity_usd: fact('liquidity_total_usd'),
    holders: fact('holders_count'),
    top10_pct: fact('top10_pct'),
    flags: report.verdict.flags.map((f) => ({ code: f.code, severity: f.severity, message: f.message })),
  };
}

const changePct = (prev, next) =>
  prev && next && prev !== 0 ? ((next - prev) / prev) * 100 : null;

export function buildDiff(previous, current) {
  if (!previous) return { first_run: true, summary: 'first run for this token', changes: [] };
  const changes = [];

  const price = changePct(previous.price_usd, current.price_usd);
  if (price !== null && Math.abs(price) >= 0.01) {
    changes.push(`price ${pct(price)} (${usd(previous.price_usd)} → ${usd(current.price_usd)})`);
  }

  const liq = changePct(previous.liquidity_usd, current.liquidity_usd);
  if (liq !== null && Math.abs(liq) >= 0.01) {
    changes.push(`liquidity ${pct(liq)} (${usd(previous.liquidity_usd)} → ${usd(current.liquidity_usd)})`);
  }

  if (previous.holders !== null && current.holders !== null && previous.holders !== current.holders) {
    const delta = current.holders - previous.holders;
    changes.push(`holders ${delta > 0 ? '+' : ''}${delta.toLocaleString('en-US')}`);
  }

  if (previous.top10_pct !== null && current.top10_pct !== null) {
    const delta = current.top10_pct - previous.top10_pct;
    if (Math.abs(delta) >= 0.1) changes.push(`top-10 concentration ${delta > 0 ? '+' : ''}${delta.toFixed(2)}pp`);
  }

  if (previous.score !== current.score || previous.grade !== current.grade) {
    changes.push(`score ${previous.score} → ${current.score} (grade ${previous.grade} → ${current.grade})`);
  }

  const prevCodes = new Set(previous.flags.map((f) => f.code));
  const nextCodes = new Set(current.flags.map((f) => f.code));
  const added = [...nextCodes].filter((c) => !prevCodes.has(c));
  const cleared = [...prevCodes].filter((c) => !nextCodes.has(c));
  if (added.length) changes.push(`new flags: ${added.join(', ')}`);
  if (cleared.length) changes.push(`cleared flags: ${cleared.join(', ')}`);

  return {
    first_run: false,
    summary: changes.length ? changes.join(' · ') : 'no material change',
    changes,
    added_flags: added,
    cleared_flags: cleared,
  };
}

export async function runWatch(configPath, options = {}) {
  const config = loadConfig(configPath);
  const outputDir = options.outputDir || config.outputDir;
  const cycles = options.cycles ?? (options.once ? 1 : Infinity);
  const intervalMs = (options.intervalMinutes ?? config.intervalMinutes) * 60_000;
  const log = options.log || ((line) => console.log(line));

  mkdirSync(outputDir, { recursive: true });
  const history = loadHistory(outputDir);
  const diffDir = path.join(outputDir, 'diffs');
  mkdirSync(diffDir, { recursive: true });

  log(`[watch] ${config.tokens.length} token(s), every ${config.intervalMinutes} min, output ${outputDir}`);

  let cycle = 0;
  let stopping = false;
  const stop = () => { stopping = true; };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  try {
    while (!stopping && cycle < cycles) {
      cycle += 1;
      const cycleStart = new Date();
      log(`\n[watch] cycle ${cycle} at ${cycleStart.toISOString()}`);

      for (const token of config.tokens) {
        if (stopping) break;
        try {
          const { report, ledger } = await analyze(token, {
            wallet: config.wallet,
            minTradeUsd: config.minTradeUsd,
            ohlcvHours: config.ohlcvHours,
            env: options.env || process.env,
          });
          const saved = saveRun({ report, ledger }, outputDir);
          const current = snapshot(report);
          const previous = history.entries[current.address];
          const diff = buildDiff(previous, current);
          history.entries[current.address] = current;

          const diffLine = [
            `grade ${current.grade} ${current.score}`,
            `liq ${usd(current.liquidity_usd)}`,
            `price ${usd(current.price_usd)}`,
            `flags ${current.flags.length}`,
          ].join(' · ');

          log(`[watch] ${current.symbol} — ${diffLine}`);
          log(`[watch] change: ${diff.summary}`);

          const diffFile = path.join(diffDir, `${current.run_id}.md`);
          writeFileSync(
            diffFile,
            [
              `# Change since previous run — ${current.symbol}`,
              '',
              `- run: ${current.run_id}`,
              `- previous: ${previous?.run_id || 'none'}`,
              `- summary: ${diff.summary}`,
              '',
              '## Current',
              '',
              `- grade ${current.grade} (${current.score}/100, ${current.band})`,
              `- liquidity ${usd(current.liquidity_usd)}`,
              `- price ${usd(current.price_usd)}`,
              `- holders ${current.holders}`,
              `- top-10 ${current.top10_pct}%`,
              `- flags: ${current.flags.map((f) => `${f.severity}:${f.code}`).join(', ') || 'none'}`,
              '',
              '## Report',
              '',
              `- memo: ${saved.memo}`,
              `- evidence: ${saved.evidence}`,
            ].join('\n')
          );

          appendFileSync(
            path.join(outputDir, 'runs.jsonl'),
            `${JSON.stringify({ ...current, diff: diff.summary, run_dir: saved.dir })}\n`
          );

          writeFileSync(history.file, JSON.stringify({ updated_at: new Date().toISOString(), entries: history.entries }, null, 2));
        } catch (err) {
          log(`[watch] ${token} FAILED: ${err.message}`);
          appendFileSync(
            path.join(outputDir, 'runs.jsonl'),
            `${JSON.stringify({ at: new Date().toISOString(), token, error: err.message })}\n`
          );
        }
      }

      if (cycle >= cycles || stopping) break;
      const waitUntil = Date.now() + intervalMs;
      log(`[watch] sleeping until ${new Date(waitUntil).toISOString()} (${config.intervalMinutes} min)`);
      while (!stopping && Date.now() < waitUntil) {
        await sleep(Math.min(1000, Math.max(0, waitUntil - Date.now())));
      }
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }

  log(`[watch] stopped after ${cycle} cycle(s)`);
  return { cycles: cycle };
}
