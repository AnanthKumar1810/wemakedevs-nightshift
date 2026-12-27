const el = (id) => document.getElementById(id);
const names = (list) => list.map((f) => f.split('/').at(-1)).join(' → ');
let report;
function show({ error, stage, probe, report: data }) {
  if (error) throw Error(error);
  if (stage) el('stages').textContent += stage + ' · ';
  if (probe) {
    const row = document.createElement('details'),
      title = document.createElement('summary');
    title.textContent = [
      probe.probeType,
      probe.victimStatus,
      names(probe.sequence),
      Math.round(probe.durationMs) + ' ms',
    ].join('  /  ');
    row.append(title, 'SHA-256 ' + probe.stdoutHash);
    document.querySelector('article').append(row);
    el('count').textContent = ++document.querySelector('progress').value + ' of 52 probes';
  }
  if (data) {
    report = data;
    el('state').textContent = data.diagnosis.verdict.replaceAll('_', ' ');
    el('result').textContent = [
      data.fallbackStage
        ? 'Model unavailable or invalid at ' + data.fallbackStage + '. Deterministic fallback.'
        : 'Selection • ' + data.mode,
      'Initial request • ' + names(data.triage.selectedPredecessors),
      data.revisedTriage ? 'Revised • ' + names(data.revisedTriage.selectedPredecessors) : '',
      'Isolated • ' + (names(data.diagnosis.polluterFiles) || 'none'),
      data.diagnosis.evidenceSummary,
      data.recovery.resumed
        ? 'Resumed from SQLite. Skipped ' + data.recovery.skippedStages.join(', ') + '.'
        : '',
      'Repair • ' + data.verificationVerdict.status,
    ]
      .filter(Boolean)
      .join('\n');
    el('save').disabled = false;
  }
}
document.querySelector('form').onsubmit = async (e) => {
  e.preventDefault();
  report = null;
  el('run').disabled = el('save').disabled = true;
  document.querySelector('article').replaceChildren();
  document.querySelector('progress').value = 0;
  el('count').textContent = '0 of 52 probes';
  el('state').textContent = 'Investigating…';
  el('result').textContent = el('stages').textContent = '';
  try {
    const response = await fetch(
      '/run/' +
        el('case').value +
        '/' +
        el('mode').value +
        '/' +
        (el('pause').checked ? 'yes' : 'no'),
      { method: 'POST', headers: { 'X-FalsifyShift': 'inspect' } },
    );
    if (!response.ok)
      throw Error(
        response.status === 409 ? 'Another investigation is running.' : 'Request rejected.',
      );
    const stream = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '';
    while (true) {
      const { done, value } = await stream.read();
      if (done) break;
      const lines = (pending + value).split('\n');
      pending = lines.pop();
      for (const line of lines) show(JSON.parse(line));
    }
    if (!report) throw Error('Incomplete run.');
  } catch (error) {
    el('state').textContent = error.message;
  } finally {
    el('run').disabled = false;
  }
};
el('save').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }),
  );
  a.download = 'falsifyshift.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
