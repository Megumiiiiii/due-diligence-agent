// Number parsing + human formatting. Displays are what the memo shows, so they
// stay short without losing the value the evidence ledger holds.

export const n = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const x = Number(value);
  return Number.isFinite(x) ? x : null;
};

export function usd(value, { compact = true } = {}) {
  const v = n(value);
  if (v === null) return 'n/a';
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);

  if (compact && a >= 1e9) return `${sign}$${trim(a / 1e9)}B`;
  if (compact && a >= 1e6) return `${sign}$${trim(a / 1e6)}M`;
  if (compact && a >= 1e3) return `${sign}$${trim(a / 1e3)}K`;
  if (a >= 1) return `${sign}$${a.toFixed(2)}`;
  if (a === 0) return '$0';
  // Small prices are printed in decimal form, not exponent form, so the number
  // in the memo stays greppable against the API payload.
  if (a < 1e-3) return `${sign}$${a.toFixed(10).replace(/0+$/, '').replace(/\.$/, '')}`;
  return `${sign}$${a.toPrecision(4).replace(/0+$/, '').replace(/\.$/, '')}`;
}

export function num(value, digits = 2) {
  const v = n(value);
  if (v === null) return 'n/a';
  const a = Math.abs(v);
  if (a >= 1e9) return `${trim(v / 1e9)}B`;
  if (a >= 1e6) return `${trim(v / 1e6)}M`;
  if (a >= 1e3) return `${trim(v / 1e3)}K`;
  if (a >= 1) return v.toFixed(digits).replace(/\.0+$/, '');
  return String(Number(v.toPrecision(3)));
}

export function pct(value, digits = 2) {
  const v = n(value);
  if (v === null) return 'n/a';
  const rounded = Number(v.toFixed(digits));
  return `${rounded > 0 ? '+' : ''}${rounded}%`;
}

export function pctRaw(value, digits = 1) {
  const v = n(value);
  if (v === null) return 'n/a';
  return `${Number(v.toFixed(digits))}%`;
}

export function usdPlain(value) {
  const v = n(value);
  if (v === null) return 'n/a';
  return `${v < 0 ? '-' : ''}$${Math.round(Math.abs(v)).toLocaleString('en-US')}`;
}

export function trim(x) {
  return Number(x.toFixed(2)).toString();
}
