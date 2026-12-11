#!/usr/bin/env node
// CLI entry point.
//   node src/cli.mjs --token BONK
//   node src/cli.mjs --token <mint> --wallet <address> --json
//   node src/cli.mjs --watch config.json
import path from 'node:path';
import { loadEnv } from './lib/env.mjs';
import { analyze, saveRun } from './lib/analyze.mjs';
import { runWatch } from './lib/watch.mjs';

loadEnv(process.cwd());

const HELP = `Due Diligence Agent — every number in the memo traces to one CoinGecko call.

Usage
  node src/cli.mjs --token <ticker|mint> [--wallet <solana address>] [--json]
  node src/cli.mjs --watch config.json [--once] [--interval <minutes>]
  npm start                      # web UI on http://localhost:3000

Options
  --token <value>     Solana mint address or a ticker (BONK, NVDAx, ...)
  --wallet <address>  Optional wallet, adds balances + PnL context
  --watch <file>      Run on a schedule from a JSON config
  --once              With --watch: run a single cycle and exit
  --interval <min>    With --watch: override config interval
  --cycles <n>        With --watch: stop after n cycles (default: run forever)
  --min-trade <usd>   Trade sample floor (default 1000)
  --hours <n>         OHLCV window in hours (default 168)
  --out <dir>         Where to write runs (default runs/)
  --json              Print the full report JSON instead of the markdown memo
  --quiet             Skip the progress steps
  --no-save           Do not write a run directory
`;

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      args._.push(arg);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (['json', 'once', 'quiet', 'save'].includes(key) || key === 'no-save') {
      args[key === 'no-save' ? 'noSave' : key] = true;
      continue;
    }
    if (key === 'help') {
      args.help = true;
      continue;
    }
    if (next && !next.startsWith('--')) {
      args[key] = next;
      i += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);

  if (args.help || (!args.token && !args.watch)) {
    process.stdout.write(HELP);
    return;
  }

  if (args.watch) {
    await runWatch(args.watch, {
      once: Boolean(args.once),
      cycles: args.cycles ? Number(args.cycles) : undefined,
      intervalMinutes: args.interval ? Number(args.interval) : undefined,
      outputDir: args.out,
      log: (line) => process.stdout.write(`${line}\n`),
    });
    return;
  }

  const onStep = args.quiet
    ? () => {}
    : (event) => {
      if (event.status === 'start') process.stderr.write(`  … ${event.label}\n`);
      else if (event.status === 'error') process.stderr.write(`  ! ${event.label}: ${event.error}\n`);
      else process.stderr.write(`  ✓ ${event.label}${event.callIds?.length ? ` [${event.callIds.join(',')}]` : ''} (${event.ms}ms)\n`);
    };

  const { report, ledger } = await analyze(args.token, {
    wallet: args.wallet || null,
    minTradeUsd: args['min-trade'] ? Number(args['min-trade']) : undefined,
    ohlcvHours: args.hours ? Number(args.hours) : undefined,
    env: process.env,
    onStep,
  });

  // A fallback memo still carries the verdict and the ledger, but the run is
  // degraded: say so on stderr and in the exit code so cron/watch can tell.
  if (report.composer?.mode === 'fallback') {
    process.stderr.write(`\n  degraded: the composer fell back (${report.composer.fallback}). The memo is incomplete.\n`);
    process.exitCode = 1;
  }

  if (!args.noSave) {
    const saved = saveRun({ report, ledger }, args.out || 'runs');
    process.stderr.write(`\n  saved: ${path.relative(process.cwd(), saved.memo)}\n`);
  }

  if (args.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${report.markdown}\n`);
  }
}

main().catch((err) => {
  process.stderr.write(`\nerror: ${err.message}\n`);
  if (err.code === 'UNRESOLVED' || err.code === 'NOT_INDEXED') {
    process.stderr.write('hint: paste the full Solana mint address instead of the ticker.\n');
  } else if (err.code === 'AUTH_ERROR') {
    process.stderr.write('hint: check COINGECKO_API_KEY in .env (CoinGecko Pro key, sent as x-cg-pro-api-key).\n');
  }
  process.exit(1);
});
