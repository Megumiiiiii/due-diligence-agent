// Minimal .env loader: no dependency, never overrides an existing environment
// variable, never logs values.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export function loadEnv(root = process.cwd()) {
  const file = path.join(root, '.env');
  if (!existsSync(file)) return;

  for (const rawLine of readFileSync(file, 'utf8').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!match) continue;

    const key = match[1];
    if (process.env[key] !== undefined) continue;

    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

export function requireApiKey() {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) {
    throw new Error(
      'COINGECKO_API_KEY is not set. Copy .env.example to .env and add your key.'
    );
  }
  return key;
}
