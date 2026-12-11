// Single-page client. Streams the agent run as NDJSON so the user watches the
// tool calls happen, then renders the memo with inline citation chips.

const $ = (sel) => document.querySelector(sel);
const EXAMPLES = [
  { label: 'BONK', value: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' },
  { label: 'NVDAx', value: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh' },
  { label: 'JUP', value: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' },
];

const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const cites = (calls = []) =>
  calls.length
    ? `<span class="cites">${calls
      .map((c) => `<span class="cite" data-call="${esc(c)}" role="button" tabindex="0" title="Jump to ${esc(c)} in the evidence ledger">${esc(c)}</span>`)
      .join('')}</span>`
    : '';

const el = (tag, cls, html) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (html !== undefined) node.innerHTML = html;
  return node;
};

/* ---------------- examples & URL state ---------------- */

function renderExamples() {
  const box = $('#example-chips');
  const recent = JSON.parse(localStorage.getItem('dd:recent') || '[]');
  const list = [...recent.map((r) => ({ label: r.label, value: r.value })), ...EXAMPLES];
  const seen = new Set();
  box.innerHTML = '';
  for (const item of list) {
    if (seen.has(item.value)) continue;
    seen.add(item.value);
    const chip = el('button', 'chip', esc(item.label));
    chip.type = 'button';
    chip.addEventListener('click', () => {
      $('#token').value = item.value;
      run(item.value, $('#wallet').value.trim() || null);
    });
    box.append(chip);
  }
  $('#examples').hidden = !box.children.length;
}

function remember(report) {
  const entry = {
    label: report.token.symbol || report.token.name,
    value: report.token.address,
  };
  const recent = JSON.parse(localStorage.getItem('dd:recent') || '[]').filter((r) => r.value !== entry.value);
  recent.unshift(entry);
  localStorage.setItem('dd:recent', JSON.stringify(recent.slice(0, 3)));
}

/* ---------------- progress ---------------- */

const steps = new Map();

function resetProgress() {
  steps.clear();
  $('#steps').innerHTML = '';
  $('#progress-count').textContent = '';
  $('#progress').hidden = false;
  $('#result').hidden = true;
  $('#error').hidden = true;
}

function applyStep(event) {
  let row = steps.get(event.id);
  if (!row) {
    row = el('li', 'step');
    row.dataset.status = 'start';
    row.innerHTML = `<span class="step-dot"></span><span><span class="step-text">${esc(event.label)}</span><span class="step-ref"></span></span>`;
    steps.set(event.id, row);
    $('#steps').append(row);
  }
  row.dataset.status = event.status;
  const ref = row.querySelector('.step-ref');
  if (event.status === 'done') {
    ref.textContent = event.callIds?.length ? event.callIds.map((c) => `[${c}]`).join(' ') : '';
  }
  if (event.status === 'error') {
    ref.textContent = event.error ? esc(event.error) : '';
  }
  const done = [...steps.values()].filter((r) => r.dataset.status === 'done').length;
  $('#progress-count').textContent = `${done}/${steps.size}`;
}

/* ---------------- memo rendering ---------------- */

function paragraph(text, calls) {
  return el('p', 'memo-p', `${esc(text)}${cites(calls)}`);
}

function riskList(bullets) {
  const ul = el('ul', 'risks');
  for (const bullet of bullets) {
    const match = bullet.text.match(/^(CRITICAL|HIGH|MEDIUM|LOW)\s+—\s+(.*)$/s);
    const severity = match ? match[1].toLowerCase() : 'low';
    const text = match ? match[2] : bullet.text;
    ul.append(
      el('li', '', `<span class="sev" data-sev="${severity}"></span><span><span class="risk-sev">${severity}</span>${esc(text)}${cites(bullet.calls)}</span>`)
    );
  }
  return ul;
}

function plainList(bullets) {
  const ul = el('ul', 'bullets');
  for (const bullet of bullets) {
    ul.append(el('li', '', `${esc(bullet.text)}${cites(bullet.calls)}`));
  }
  return ul;
}

function renderMemo(memo) {
  const host = $('#memo');
  host.innerHTML = '';
  for (const section of memo.sections || []) {
    host.append(el('h4', 'memo-h', esc(section.heading)));
    for (const p of section.paragraphs || []) host.append(paragraph(p.text, p.calls));
    if (section.bullets?.length) {
      host.append(section.heading === 'Key risks' ? riskList(section.bullets) : plainList(section.bullets));
    }
  }
  $('#method-list').innerHTML = '';
  for (const line of memo.limitations || []) {
    $('#method-list').append(el('li', '', esc(line)));
  }
}

/* ---------------- verdict + evidence ---------------- */

function toneFor(score) {
  if (score === null) return 'ok';
  if (score >= 70) return 'good';
  if (score >= 55) return 'ok';
  return 'bad';
}

function renderVerdict(report) {
  const { verdict, token, memo } = report;
  $('#grade').textContent = verdict.grade;
  $('#score').textContent = verdict.score === null ? '' : `· ${verdict.score}/100`;
  $('#asset-name').textContent = `${token.name || token.symbol}`;
  $('#asset-meta').textContent = `${token.symbol} · ${token.address.slice(0, 6)}…${token.address.slice(-4)} · ${token.network}`;

  const links = $('#asset-links');
  links.innerHTML = '';
  const addLink = (href, text) => {
    if (!href) return;
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = text;
    links.append(a);
  };
  addLink(token.geckoterminal_url, 'GeckoTerminal ↗');
  addLink(token.coingecko_url, 'CoinGecko ↗');

  const band = $('#band');
  band.textContent = verdict.band;
  band.dataset.tone = toneFor(verdict.score);
  $('#coverage').textContent = `${verdict.coverage} scored`;

  const topRisk = verdict.flags?.[0];
  const line = topRisk ? topRisk.message : 'No blocking risk flag was triggered by the checks that ran.';
  $('#verdict-line').innerHTML = `${esc(line)}${cites(topRisk?.calls || [])}`;

  const host = $('#metrics');
  host.innerHTML = '';
  for (const component of verdict.components || []) {
    const score = component.score;
    host.append(
      el('div', 'metric', `
        <span class="metric-label">${esc(component.label)}</span>
        <span class="metric-value">${esc(component.display)}</span>
        <span class="metric-sub">${score === null ? 'not computed' : `${score}/100`}</span>
        <span class="metric-cites">${cites(component.calls)}</span>
        <span class="metric-bar"><i style="width:${score === null ? 0 : score}%"></i></span>
      `)
    );
  }
}

function renderEvidence(report) {
  const host = $('#evidence-list');
  host.innerHTML = '';
  $('#evidence-count').textContent = `${report.evidence.length} calls · ${report.api.ok} ok`;

  for (const call of report.evidence) {
    const row = el('div', 'ev');
    row.dataset.call = call.id;
    const head = el('button', 'ev-head', `
      <span class="ev-id">${call.id}</span>
      <span class="ev-main">
        <span class="ev-label">${esc(call.label)}</span>
        <span class="ev-endpoint">${esc(call.method)} ${esc(call.endpoint)}</span>
      </span>
      <span class="ev-status" data-ok="${call.ok}">${call.ok ? call.http_status : call.http_status || 'ERR'}</span>
    `);
    head.type = 'button';
    head.setAttribute('aria-expanded', 'false');
    const body = el('div', 'ev-body');
    body.hidden = true;

    const params = Object.entries(call.params || {});
    body.append(el('div', '', `<h4>params</h4><pre>${esc(params.length ? JSON.stringify(call.params, null, 2) : '{}')}</pre>`));
    body.append(el('div', '', `<h4>distilled response${call.cached ? ' (cached)' : ''}</h4><pre>${esc(JSON.stringify(call.summary, null, 2))}</pre>`));
    if (call.error) body.append(el('div', '', `<h4>error</h4><pre>${esc(call.error)}</pre>`));

    head.addEventListener('click', () => {
      body.hidden = !body.hidden;
      head.setAttribute('aria-expanded', String(!body.hidden));
      row.dataset.open = String(!body.hidden);
    });
    row.append(head, body);
    host.append(row);
  }
}

function renderGrounding(report) {
  const node = $('#grounding');
  const facts = report.audit?.facts || { passed: 0, total: 0 };
  const prose = report.audit?.prose || { passed: 0, total: 0 };
  const ok = facts.passed === facts.total && prose.passed === prose.total;
  node.dataset.tone = ok ? 'good' : 'bad';
  const detail = ok
    ? 'Every figure in the memo was re-read from the API response it cites.'
    : 'Some claims failed verification — open the evidence ledger to see which.';
  node.innerHTML = `<span><strong>${facts.passed}/${facts.total}</strong> facts verified against source calls · <strong>${prose.passed}/${prose.total}</strong> numeric claims traced. ${esc(detail)}</span>`;

  const api = report.api;
  const composer = report.composer || {};
  const composed = composer.fallback
    ? `deterministic (LLM rejected: ${composer.fallback})`
    : composer.mode;
  $('#run-meta').textContent =
    `${api.calls} API calls · ${api.failed} failed · ${report.duration_ms} ms · composer ${composed}`;
}

function renderReport(report) {
  renderVerdict(report);
  renderMemo(report.memo);
  renderEvidence(report);
  renderGrounding(report);
  remember(report);
  $('#result').hidden = false;
  $('#progress').hidden = true;
  $('#result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  renderExamples();
}

/* ---------------- run ---------------- */

function showError(message) {
  $('#error').textContent = message;
  $('#error').hidden = false;
  $('#progress').hidden = true;
}

async function run(token, wallet) {
  if (!token) return;
  const submit = $('#submit');
  submit.disabled = true;
  submit.querySelector('.primary-label').textContent = 'Working…';
  submit.querySelector('.spinner').hidden = false;
  resetProgress();

  try {
    const url = new URL('/api/stream', window.location.origin);
    url.searchParams.set('token', token);
    if (wallet) url.searchParams.set('wallet', wallet);

    const res = await fetch(url);
    if (!res.ok || !res.body) {
      const payload = await res.json().catch(() => ({}));
      throw new Error(payload.error || `Server returned ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let sawResult = false;
    let sawError = false;

    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line) continue;
        const event = JSON.parse(line);
        if (event.type === 'step') applyStep(event);
        else if (event.type === 'result') { sawResult = true; renderReport(event.report); }
        else if (event.type === 'error') { sawError = true; showError(event.message); }
      }
    }
    // Never overwrite a specific UNRESOLVED/NOT_INDEXED message with a generic one.
    if (!sawResult && !sawError) showError('The agent stopped before writing a memo.');
  } catch (err) {
    showError(err.message || 'Request failed');
  } finally {
    submit.disabled = false;
    submit.querySelector('.primary-label').textContent = 'Run the agent';
    submit.querySelector('.spinner').hidden = true;
  }
}

/* ---------------- autonomous watch runs ---------------- */

async function loadRuns() {
  try {
    const res = await fetch('/api/runs');
    if (!res.ok) return;
    const { runs } = await res.json();
    if (!runs?.length) return;
    const host = $('#runs-list');
    host.innerHTML = '';
    for (const run of runs) {
      const when = String(run.at || '').replace('T', ' ').slice(0, 16);
      const diff = run.error ? `failed: ${run.error}` : (run.diff || 'first run');
      host.append(
        el('div', 'run-row', `
          <span class="run-sym">${esc(run.symbol || run.token || '?')}</span>
          <span class="run-grade">${esc(run.grade || '–')}${run.score !== undefined && run.score !== null ? ` ${esc(String(run.score))}` : ''}</span>
          <span class="run-diff">${esc(diff)}</span>
          <span class="run-time mono-xs">${esc(when)}</span>
        `)
      );
    }
    $('#runs-block').hidden = false;
  } catch {
    // The panel is optional: a missing runs.jsonl simply hides it.
  }
}

/* ---------------- wiring ---------------- */

$('#check-form').addEventListener('submit', (event) => {
  event.preventDefault();
  run($('#token').value.trim(), $('#wallet').value.trim() || null);
});

$('#wallet-toggle').addEventListener('click', () => {
  const row = $('#wallet-row');
  row.hidden = !row.hidden;
  $('#wallet-toggle').setAttribute('aria-expanded', String(!row.hidden));
  if (!row.hidden) $('#wallet').focus();
});

// Click a citation anywhere in the memo to jump to its ledger row.
document.addEventListener('click', (event) => {
  const chip = event.target.closest('.cite');
  if (!chip) return;
  const id = chip.dataset.call;
  const row = document.querySelector(`.ev[data-call="${id}"]`);
  if (!row) return;
  document.getElementById('evidence').open = true;
  const body = row.querySelector('.ev-body');
  const head = row.querySelector('.ev-head');
  if (body?.hidden && head) head.click();
  requestAnimationFrame(() => {
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row.classList.remove('ev-flash');
    void row.offsetWidth;
    row.classList.add('ev-flash');
    setTimeout(() => row.classList.remove('ev-flash'), 1800);
  });
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const chip = event.target.closest('.cite');
  if (chip) { event.preventDefault(); chip.click(); }
});

const tokenInput = $('#token');
const fitInput = () => tokenInput.classList.toggle('compact', tokenInput.value.trim().length > 30);
tokenInput.addEventListener('input', fitInput);
fitInput();

renderExamples();
loadRuns();

const params = new URLSearchParams(window.location.search);
if (params.get('token')) {
  $('#token').value = params.get('token');
  fitInput();
  if (params.get('wallet')) {
    $('#wallet-row').hidden = false;
    $('#wallet').value = params.get('wallet');
  }
  run(params.get('token'), params.get('wallet'));
}
