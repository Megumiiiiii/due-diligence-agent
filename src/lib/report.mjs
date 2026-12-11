// Markdown rendering. The memo is the product; citations stay visible in plain
// text so they survive copy-paste into any judge's notes.

const cite = (calls = []) => (calls.length ? ` [${calls.join(', ')}]` : '');

export function renderMarkdown(report) {
  const { token, verdict, memo, audit, api, composer } = report;
  const lines = [];

  lines.push(`# ${memo.title}`);
  lines.push('');
  lines.push(`\`${token.address}\` · ${token.network} · run ${report.run_id}`);
  lines.push('');
  lines.push(
    `**Grade ${verdict.grade} — ${verdict.score}/100 — ${verdict.band}** · coverage ${verdict.coverage}`
  );
  lines.push('');
  lines.push(
    `_${api.calls} API calls (${api.ok} ok, ${api.failed} failed) · ${report.duration_ms} ms · composer: ${composer.mode}${composer.fallback ? ` (fell back: ${composer.fallback})` : ''} · claim audit: ${audit.facts.passed}/${audit.facts.total} facts, ${audit.prose.passed}/${audit.prose.total} numeric claims traced_`
  );
  lines.push('');

  for (const section of memo.sections) {
    lines.push(`## ${section.heading}`);
    lines.push('');
    for (const paragraph of section.paragraphs || []) {
      lines.push(`${paragraph.text}${cite(paragraph.calls)}`);
      lines.push('');
    }
    for (const bullet of section.bullets || []) {
      lines.push(`- ${bullet.text}${cite(bullet.calls)}`);
    }
    if (section.bullets?.length) lines.push('');
  }

  lines.push('## Evidence ledger');
  lines.push('');
  lines.push('Every citation above resolves to one row here. `[c4, c7]` means the sentence was assembled from calls c4 and c7.');
  lines.push('');
  lines.push('| id | what | endpoint | status | ms |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const call of report.evidence || []) {
    const status = call.ok ? call.http_status : `**${call.http_status || 'error'}**`;
    lines.push(
      `| ${call.id} | ${call.label} | \`${call.method} ${call.endpoint}\` | ${status} | ${call.latency_ms ?? '–'} |`
    );
  }
  lines.push('');

  lines.push('## Method and limitations');
  lines.push('');
  for (const line of memo.limitations) lines.push(`- ${line}`);
  lines.push('');

  lines.push('---');
  lines.push('');
  lines.push(
    'Data provided by [CoinGecko](https://www.coingecko.com/en/api). On-chain data provided by [GeckoTerminal](https://www.geckoterminal.com/solana).'
  );
  lines.push('');
  lines.push(
    'Scores, grades and risk flags are this project\'s own rubric, not CoinGecko fields. Nothing here is investment advice.'
  );
  lines.push('');

  return lines.join('\n');
}
