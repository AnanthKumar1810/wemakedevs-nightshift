const el = (id) => document.getElementById(id);
const names = (list) => list.map((f) => f.split('/').at(-1)).join(' → ');
const comparison = new Map();
function visualize(data) {
  const key = data.fixtureDigest + data.victimFile;
  comparison.set(key + data.mode, data);
  el('cards').replaceChildren();
  for (const run of comparison.values()) {
    if (run.fixtureDigest + run.victimFile !== key) continue;
    const card = document.createElement('div');
    card.className = 'card';
    for (const label of [
      run.mode,
      run.probes.length + ' probes',
      run.elapsedMs + ' ms',
      run.diagnosis.verdict.replaceAll('_', ' '),
      run.fallbackStage ? 'Fallback at ' + run.fallbackStage : run.sourceMode,
    ]) {
      const line = document.createElement('p');
      line.textContent = label;
      card.append(line);
    }
    el('cards').append(card);
  }
  el('links').replaceChildren();
  const filter = (text, file) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(!file));
    if (file) {
      button.className = 'dependency';
      for (const [i, part] of text.split(' → ').entries()) {
        const line = document.createElement('strong');
        line.textContent = part;
        const label = document.createElement('small');
        label.textContent = ['Writer', '↓ Observed symbol', '↓ Victim'][i];
        button.append(label, line);
      }
    } else button.textContent = text;
    button.onclick = () => {
      for (const node of el('links').children)
        node.setAttribute('aria-pressed', String(node === button));
      for (const [i, row] of [...document.querySelectorAll('article details')].entries())
        row.hidden = !!file && !data.probes[i].sequence.includes(file);
    };
    el('links').append(button);
  };
  for (const { file, resources } of data.staticMatches) {
    if (!resources.length) continue;
    filter(
      names([file]) +
        ' → ' +
        resources.join(', ') +
        ' → ' +
        names([data.victimFile]) +
        ' · ' +
        (data.diagnosis.polluterFiles.includes(file) ? 'isolated' : 'unconfirmed'),
      file,
    );
  }
  filter('All probes');
}
fetch('/repair.json')
  .then((r) => r.json())
  .then((proof) => {
    el('attempts').textContent =
      proof.attempts.map((a) => a.expression + ' → ' + a.status).join('\n') +
      '\nTest edit → ' +
      proof.attemptedTestEdit.status;
    for (const line of proof.result.patchContent.split('\n')) {
      const row = document.createElement('code');
      row.textContent = line + '\n';
      if (line.startsWith('+')) row.className = 'plus';
      if (line.startsWith('-')) row.className = 'minus';
      el('diff').append(row);
    }
  })
  .catch(() => (el('attempts').textContent = 'Repair evidence unavailable.'));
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
    visualize(data);
    el('state').textContent = data.diagnosis.verdict.replaceAll('_', ' ');
    el('result').textContent = [
      data.fallbackStage
        ? 'Model unavailable or invalid at ' + data.fallbackStage + '. Deterministic fallback.'
        : 'Selection • ' + data.mode,
      data.triage.rationale,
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
async function investigate(mode) {
  el('links').replaceChildren();
  report = null;
  el('run').disabled = el('save').disabled = true;
  document.querySelector('article').replaceChildren();
  document.querySelector('progress').value = 0;
  el('count').textContent = '0 of 52 probes';
  el('state').textContent = 'Investigating…';
  el('result').textContent = el('stages').textContent = '';
  try {
    const response = await fetch(
      '/run/' + el('case').value + '/' + mode + '/' + (el('pause').checked ? 'yes' : 'no'),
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
    throw error;
  }
}
document.querySelector('form').onsubmit = async (e) => {
  e.preventDefault();
  const modes = e.submitter === el('compare') ? ['baseline', 'static'] : [el('mode').value];
  const inputs = [el('run'), el('case'), el('mode'), el('compare'), el('pause')];
  inputs.forEach((x) => (x.disabled = true));
  try {
    for (const mode of modes) await investigate(mode);
  } catch {
    el('save').disabled = true;
  } finally {
    inputs.forEach((x) => (x.disabled = false));
  }
};
el('case').onchange = () => {
  el('cards').replaceChildren();
  el('links').replaceChildren();
  el('save').disabled = true;
  document.querySelector('article').replaceChildren();
  el('state').textContent = 'Ready';
  el('result').textContent = el('stages').textContent = '';
  document.querySelector('progress').value = 0;
  el('count').textContent = '0 of 52 probes';
};
el('save').onclick = () => {
  const a = document.createElement('a');
  const runs = [...comparison.values()].filter(
    (x) => x.fixtureDigest === report.fixtureDigest && x.victimFile === report.victimFile,
  );
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify({ ...report, comparison: runs }, null, 2)], {
      type: 'application/json',
    }),
  );
  a.download = 'falsifyshift.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
