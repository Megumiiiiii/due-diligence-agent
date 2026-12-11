#!/usr/bin/env node
// Zero-dependency web server: one page, two JSON endpoints, no build step.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './lib/env.mjs';
import { analyze } from './lib/analyze.mjs';
import { CoingeckoClient } from './lib/cg.mjs';
import { llmConfig } from './lib/compose.mjs';

loadEnv(process.cwd());

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, '..', 'public');
const PORT = Number(process.env.PORT || 3000);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const inflight = new Map();
const recent = new Map();
const RESULT_TTL = 90_000;
const RATE_LIMIT = { windowMs: 60_000, max: 40, hits: new Map() };
// One client per server process: the throttle and the TTL cache are shared by
// every request instead of being rebuilt per run.
const sharedCg = process.env.COINGECKO_API_KEY
  ? new CoingeckoClient({ apiKey: process.env.COINGECKO_API_KEY })
  : null;

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function rateLimited(ip) {
  const now = Date.now();
  const entry = RATE_LIMIT.hits.get(ip) || { count: 0, reset: now + RATE_LIMIT.windowMs };
  if (now > entry.reset) {
    entry.count = 0;
    entry.reset = now + RATE_LIMIT.windowMs;
  }
  entry.count += 1;
  RATE_LIMIT.hits.set(ip, entry);
  return entry.count > RATE_LIMIT.max;
}

async function readJsonBody(req, limit = 10_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('body too large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function normaliseInput(token, wallet, minTrade, hours) {
  const t = String(token || '').trim();
  if (!t) throw new Error('token is required');
  if (t.length > 120) throw new Error('token is too long');
  const w = wallet ? String(wallet).trim() : null;
  if (w && (w.length < 32 || w.length > 44)) throw new Error('wallet must be a Solana address');
  return {
    token: t,
    wallet: w,
    minTradeUsd: minTrade ? Math.max(0, Number(minTrade)) : 250,
    ohlcvHours: hours ? Math.min(1000, Math.max(24, Number(hours))) : 168,
  };
}

async function getReport(input) {
  const key = `${input.token}|${input.wallet || ''}|${input.minTradeUsd}`;
  const cached = recent.get(key);
  if (cached && Date.now() - cached.at < RESULT_TTL) return { report: cached.report, cached: true };

  const running = inflight.get(key);
  if (running) return { report: await running, cached: true };

  const promise = analyze(input.token, {
    wallet: input.wallet,
    minTradeUsd: input.minTradeUsd,
    ohlcvHours: input.ohlcvHours,
    env: process.env,
    cg: sharedCg,
  }).then(({ report }) => {
    recent.set(key, { at: Date.now(), report });
    if (recent.size > 30) {
      const oldest = [...recent.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) recent.delete(oldest[0]);
    }
    return report;
  }).finally(() => inflight.delete(key));

  inflight.set(key, promise);
  return { report: await promise, cached: false };
}

async function serveStatic(req, res, pathname) {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.join(PUBLIC_DIR, relative);
  if (!file.startsWith(PUBLIC_DIR)) {
    json(res, 403, { error: 'forbidden' });
    return;
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const ip = req.socket.remoteAddress || 'unknown';

  if (req.method === 'GET' && url.pathname === '/api/health') {
    const composer = llmConfig(process.env);
    json(res, 200, {
      ok: true,
      service: 'due-diligence-agent',
      has_api_key: Boolean(process.env.COINGECKO_API_KEY),
      composer: composer ? `llm:${composer.provider}/${composer.model}` : 'deterministic',
      uptime_s: Math.round(process.uptime()),
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/runs') {
    // The watch loop appends one JSON line per run; the UI shows the latest.
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 20));
    try {
      const text = await readFile(path.join(process.cwd(), 'runs', 'runs.jsonl'), 'utf8');
      const runs = text
        .split('\n')
        .filter(Boolean)
        .slice(-limit)
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .reverse();
      json(res, 200, { runs });
    } catch {
      json(res, 200, { runs: [] });
    }
    return;
  }

  if (url.pathname === '/api/analyze' || url.pathname === '/api/stream') {
    if (rateLimited(ip)) {
      json(res, 429, { error: 'Too many requests, wait a minute.' });
      return;
    }

    try {
      const body = req.method === 'POST' ? await readJsonBody(req) : {};
      const params = new URLSearchParams(url.search);
      const token = body.token ?? params.get('token');
      const input = normaliseInput(
        token,
        body.wallet ?? params.get('wallet'),
        body.min_trade ?? params.get('min_trade'),
        body.hours ?? params.get('hours')
      );

      if (url.pathname === '/api/stream') {
        res.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-store',
          'x-accel-buffering': 'no',
        });
        const write = (obj) => res.write(`${JSON.stringify(obj)}\n`);
        const key = `${input.token}|${input.wallet || ''}|${input.minTradeUsd}`;
        const cached = recent.get(key);
        if (cached && Date.now() - cached.at < RESULT_TTL) {
          write({ type: 'result', report: cached.report, cached: true });
          res.end();
          return;
        }
        const running = inflight.get(key);
        if (running) {
          try {
            write({ type: 'result', report: await running, cached: true });
          } catch (err) {
            write({ type: 'error', message: err.message, code: err.code || null });
          }
          res.end();
          return;
        }
        const run = analyze(input.token, {
          wallet: input.wallet,
          minTradeUsd: input.minTradeUsd,
          ohlcvHours: input.ohlcvHours,
          env: process.env,
          cg: sharedCg,
          onStep: write,
        }).then(({ report }) => {
          recent.set(key, { at: Date.now(), report });
          if (recent.size > 30) {
            const oldest = [...recent.entries()].sort((a, b) => a[1].at - b[1].at)[0];
            if (oldest) recent.delete(oldest[0]);
          }
          return report;
        }).finally(() => inflight.delete(key));
        inflight.set(key, run);
        try {
          write({ type: 'result', report: await run });
        } catch (err) {
          write({ type: 'error', message: err.message, code: err.code || null });
        }
        res.end();
        return;
      }

      const { report, cached } = await getReport(input);
      res.setHeader('x-cache', cached ? 'hit' : 'miss');
      json(res, 200, { report });
    } catch (err) {
      json(res, 400, { error: err.message, code: err.code || null });
    }
    return;
  }

  if (req.method === 'GET') {
    await serveStatic(req, res, url.pathname);
    return;
  }

  json(res, 405, { error: 'method not allowed' });
});

server.listen(PORT, () => {
  const composer = llmConfig(process.env);
  process.stdout.write(
    `Due Diligence Agent listening on http://localhost:${PORT}\n` +
    `  composer: ${composer ? `llm:${composer.provider}/${composer.model}` : 'deterministic (no LLM key)'}\n` +
    `  api key: ${process.env.COINGECKO_API_KEY ? 'loaded' : 'MISSING — copy .env.example to .env'}\n`
  );
});

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
